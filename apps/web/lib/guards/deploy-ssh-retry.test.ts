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
 * All three tries leave from one runner. When none connected, the same run's
 * failed job is re-run once on a new runner; the workflow ships nothing itself.
 */
describe("a deploy that never reached the VPS is re-run once on a new runner", () => {
  const rerun = readFileSync(join(__dirname, "..", "..", "..", "..", ".github/workflows/deploy-vps-rerun.yml"), "utf8").replace(/\r/g, "");
  const script = rerun
    .slice(rerun.indexOf("        run: |\n") + "        run: |\n".length)
    .split("\n")
    .map((l) => l.slice(10))
    .join("\n");

  /** Runs the step with a `gh` that answers from fixtures; returns the re-run calls it made. */
  function run(jobs: string, network: string, busy: string | null) {
    const dir = mkdtempSync(join(tmpdir(), "deploy-rerun-"));
    writeFileSync(
      join(dir, "gh"),
      `#!/bin/bash
all="$*"
case "$all" in
  *rerun-failed-jobs*) echo "$all" >> "${dir}/calls" ;;
  */jobs*) printf '%s\\n' "$JOBS" ;;
  */annotations*) echo "$NETWORK" ;;
  *"status=$BUSY&"*) echo 1 ;;
  *) echo 0 ;;
esac
`,
    );
    chmodSync(join(dir, "gh"), 0o755);
    writeFileSync(join(dir, "calls"), "");
    const r = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", RUN: "77", GITHUB_STEP_SUMMARY: join(dir, "summary"), JOBS: jobs, NETWORK: network, BUSY: busy ?? "none" },
    });
    expect(r.status, r.stderr).toBe(0);
    return readFileSync(join(dir, "calls"), "utf8").trim().split("\n").filter(Boolean);
  }

  it("re-runs that run's failed job when no try connected", () => {
    expect(run("5 deploy", "1", null)).toEqual(["api -X POST repos/o/r/actions/runs/77/rerun-failed-jobs"]);
  });

  it("leaves every other failure alone", () => {
    expect(run("5 deploy", "0", null)).toEqual([]); // the receiver was reached
    expect(run("5 build", "1", null)).toEqual([]);
    expect(run("5 gate", "1", null)).toEqual([]);
    expect(run("6 checks / smoke", "1", null)).toEqual([]);
    expect(run("5 deploy\n6 checks / smoke", "1", null)).toEqual([]);
    expect(run("", "1", null)).toEqual([]);
  });

  it.each(["in_progress", "queued", "pending", "waiting"])("never pushes out a deploy that is %s", (s) => {
    expect(run("5 deploy", "1", s)).toEqual([]);
  });

  it("only once, only for a failed run on main, and holds no deploy secret", () => {
    expect(rerun).toContain("github.event.workflow_run.conclusion == 'failure' && github.event.workflow_run.run_attempt == 1");
    expect(rerun).toMatch(/branches: \[main\]/);
    expect(rerun).not.toMatch(/secrets\.|lmdeploy@|emergency/);
  });
});
