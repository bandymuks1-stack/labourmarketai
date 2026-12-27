import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * DEPLOY SSH RETRY (owner order 2026-11-24, run 45406594897: "ssh: connect to
 * host … port 22: Connection timed out"). A connection that never reached the
 * VPS is tried again, bounded; a deploy the receiver has started is never sent
 * twice, because the receiver switches builds and rolls back by itself.
 */
const wf = readFileSync(join(__dirname, "..", "..", "..", "..", ".github/workflows/deploy-vps.yml"), "utf8");
const ship = wf.slice(wf.indexOf("- name: Ship + activate on the VPS"), wf.indexOf("- name: Public verification through Cloudflare"));

describe("the ship step retries only a connection that never started the receiver", () => {
  it("at most 3 tries, 60 s then 120 s apart", () => {
    expect(ship).toMatch(/for try in 1 2 3; do/);
    expect(ship).toMatch(/if \[ "\$try" -lt 3 \]; then sleep \$\(\(try \* 60\)\); continue; fi/);
  });

  it("retries only on ssh exit 255 with no `previous=` line (the receiver prints it first)", () => {
    expect(ship).toMatch(/if \[ "\$code" -eq 255 \] && ! grep -q '\^previous=' deploy\.log; then/);
    const receiver = readFileSync(join(__dirname, "..", "..", "..", "..", "ops/vps/lm-deploy-receive.sh"), "utf8");
    const deploy = receiver.slice(receiver.indexOf("  deploy)"));
    // `previous=` is the receiver's first output line for a deploy, before it reads the tarball.
    expect(deploy.indexOf('echo "previous=')).toBeGreaterThan(-1);
    expect(deploy.indexOf('echo "previous=')).toBeLessThan(deploy.indexOf('cat > "$T/release.tgz"'));
  });

  it("bounds the connection, never the started session", () => {
    expect(ship).toContain("-o ConnectTimeout=30");
    expect(ship).not.toMatch(/ServerAlive/);
  });

  it("names the VPS network when every try fails, and still requires DEPLOY_OK otherwise", () => {
    expect(ship).toContain("::error::VPS NETWORK:");
    expect(ship).toMatch(/grep -q '\^DEPLOY_OK ' deploy\.log \|\| \{/);
  });
});

/**
 * All three tries leave from one runner. When none connected, the same run is
 * re-run on new runners, at most twice; the workflow ships nothing itself.
 */
describe("a deploy that never reached the VPS is re-run on new runners", () => {
  const rerun = readFileSync(join(__dirname, "..", "..", "..", "..", ".github/workflows/deploy-vps-rerun.yml"), "utf8").replace(/\r/g, "");
  const script = rerun
    .slice(rerun.indexOf("        run: |\n") + "        run: |\n".length)
    .split("\n")
    .map((l) => l.slice(10))
    .join("\n");

  const NETWORK = "VPS NETWORK: three SSH connections to the VPS on port 22 failed";
  type Job = { id: number; name: string; conclusion: string | null };
  const ok = ["gate", "build", "docs-only"].map((name, i): Job => ({ id: i + 1, name, conclusion: "success" }));
  const deployFailed: Job[] = [...ok, { id: 5, name: "deploy", conclusion: "failure" }, { id: 6, name: "checks", conclusion: "skipped" }];

  /**
   * Runs the step against the API's own shapes: the stand-in `gh` applies the
   * step's real `--jq` filter to them. Returns the re-run calls it made.
   */
  function run({
    jobs = deployFailed,
    messages = [NETWORK],
    others = [] as { id: number; status: string }[],
    attempt = 1,
    live = undefined as { run_attempt: number; status: string } | undefined,
  } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "deploy-rerun-"));
    writeFileSync(
      join(dir, "gh"),
      `#!/bin/bash
set -eu
case "$*" in
  *"-X POST"*) echo "$*" >> "${dir}/calls"; exit 0 ;;
  "api repos/o/r/actions/runs/77/jobs"*) f=jobs ;;
  "api repos/o/r/actions/runs/77 "*) f=live ;;
  "api repos/o/r/check-runs/5/annotations"*) f=notes ;;
  "api repos/o/r/actions/workflows/deploy-vps.yml/runs"*) f=runs ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
while [ "$1" != "--jq" ]; do shift; done
jq -r "$2" "${dir}/$f.json"
`,
    );
    chmodSync(join(dir, "gh"), 0o755);
    const put = (name: string, value: unknown) => writeFileSync(join(dir, `${name}.json`), JSON.stringify(value));
    put("jobs", { jobs });
    put("live", live ?? { run_attempt: attempt, status: "completed" });
    put("notes", messages.map((message) => ({ message })));
    put("runs", { workflow_runs: [{ id: 77, status: "completed" }, { id: 70, status: "completed" }, ...others] });
    writeFileSync(join(dir, "calls"), "");
    const r = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", RUN: "77", ATTEMPT: String(attempt), GITHUB_STEP_SUMMARY: join(dir, "summary") },
    });
    expect(r.status, r.stderr).toBe(0);
    return readFileSync(join(dir, "calls"), "utf8").trim().split("\n").filter(Boolean);
  }

  it("re-runs the whole run, so the freeze is asked again, when no try connected", () => {
    const again = ["api -X POST repos/o/r/actions/runs/77/rerun"];
    expect(run()).toEqual(again);
    expect(run({ attempt: 2 })).toEqual(again);
    expect(rerun).not.toContain("rerun-failed-jobs");
  });

  it("leaves every other failure alone", () => {
    const failing = (...names: string[]) => [...ok.filter((j) => !names.includes(j.name)), ...names.map((name, i): Job => ({ id: 5 + i, name, conclusion: "failure" }))];
    expect(run({ messages: [] })).toEqual([]);
    expect(run({ messages: ["DEPLOY_FAIL the receiver rolled back", "Process completed with exit code 1."] })).toEqual([]);
    for (const jobs of [failing("build"), failing("gate"), failing("checks / smoke"), failing("deploy", "checks / smoke"), ok]) {
      expect(run({ jobs })).toEqual([]);
    }
  });

  it.each(["in_progress", "queued", "requested", "pending", "waiting"])("never pushes out a deploy that is %s", (status) => {
    expect(run({ others: [{ id: 80, status }] })).toEqual([]);
  });

  it("does nothing when the run has already started again", () => {
    expect(run({ live: { run_attempt: 2, status: "completed" } })).toEqual([]);
    expect(run({ live: { run_attempt: 1, status: "in_progress" } })).toEqual([]);
  });

  it("follows the real deploy workflow and its real error line", () => {
    expect(rerun).toContain(`workflows: ["${/^name: (.+)$/m.exec(wf)?.[1]}"]`);
    expect(ship).toContain(`::error::${NETWORK}`);
  });

  it("at most twice, only an automatic deploy of main, and holds no deploy secret", () => {
    expect(rerun).toContain(
      "if: github.event.workflow_run.conclusion == 'failure' && github.event.workflow_run.event == 'workflow_run' && github.event.workflow_run.run_attempt < 3\n",
    );
    expect(rerun).toMatch(/branches: \[main\]/);
    expect(rerun).not.toMatch(/secrets\.|lmdeploy@/);
  });
});
