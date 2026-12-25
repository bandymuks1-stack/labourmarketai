import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * ops/vps/lm-prod-run.sh swaps the live container. The REAL script runs here with only its two
 * paths changed, against a stub docker that keeps state: containers have a name, a port, a release
 * and a status, and two running ones cannot hold one port. The site is up when the port nginx
 * was last told to serve belongs to a running container. The real lm-deploy-receive.sh runs on top.
 */
const VPS = join(__dirname, "../../../../ops/vps");
const [OLD, NEW, NEXT] = ["aaa1", "bbb2", "ccc3"];

let dir: string;
const root = (...p: string[]) => join(dir, "root", ...p);
const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8").trim() : "");
const flag = (name: string, body = "") => writeFileSync(join(dir, name), body);
const stub = (name: string, body: string) => {
  writeFileSync(join(dir, "stub", name), `#!/bin/sh\nT="${dir}"\n${body}\n`);
  chmodSync(join(dir, "stub", name), 0o755);
};
function container(name: string, port: number, release: string, status = "running") {
  const c = join(dir, "c", name);
  mkdirSync(c, { recursive: true });
  writeFileSync(join(c, "port"), String(port));
  writeFileSync(join(c, "mount"), root("releases", release));
  writeFileSync(join(c, "status"), status);
}
/** What visitors get: the release behind the port nginx serves, or DOWN. */
function site(): string {
  const port = read(join(dir, "nginx-port"));
  for (const n of readdirSync(join(dir, "c"))) {
    if (read(join(dir, "c", n, "port")) === port && read(join(dir, "c", n, "status")) === "running") return read(join(dir, "c", n, "mount")).split("/").pop()!;
  }
  return "DOWN";
}
const containers = () => readdirSync(join(dir, "c")).sort();
const portOf = (name: string) => read(join(dir, "c", name, "port"));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lm-swap-"));
  mkdirSync(join(dir, "stub"));
  mkdirSync(join(dir, "c"));
  for (const r of [OLD, NEW, NEXT]) {
    mkdirSync(root("releases", r, "apps/web"), { recursive: true });
    writeFileSync(root("releases", r, "apps/web/server.js"), "");
  }
  writeFileSync(root("env"), ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "CONVERSATION_TOKEN_SECRET", "VERCEL_ENV"].map((k) => `${k}=x\n`).join(""));
  chmodSync(root("env"), 0o600);
  const src = readFileSync(join(VPS, "lm-prod-run.sh"), "utf8");
  const copy = src.replace(/^D=\/root\/lm-prod$/m, `D=${root()}`).replace(/^INC=.*$/m, `INC=${join(dir, "upstream.inc")}`);
  expect(copy).not.toMatch(/^(D|INC)=\/(root|etc)/m);
  writeFileSync(join(dir, "run.sh"), copy);
  // `hit <point>`: when the test armed this point, signal the whole process group once, as a terminal does.
  const hit = `hit() { [ -f "$T/at-$1" ] || return 0; s=$(cat "$T/at-$1"); rm "$T/at-$1"; kill -s "$s" 0; }`;
  stub("docker", `${hit}
C="$T/c"; echo "$*" >> "$T/docker.log"
case "$1" in
  inspect)
    [ "$2" = --format ] || { [ -d "$C/$2" ]; exit $?; }
    [ -d "$C/$4" ] || exit 1
    case "$3" in *PortBindings*) cat "$C/$4/port";; *Mounts*) cat "$C/$4/mount";; *State.Status*) cat "$C/$4/status";; *) echo healthy;; esac; echo;;
  network) [ "$2" != connect ] || hit network-connect;;
  run)
    shift; while [ $# -gt 0 ]; do case "$1" in --name) N=$2;; -p) P=\${2#127.0.0.1:}; P=\${P%%:*};; -v) M=\${2%%:*};; esac; shift; done
    [ ! -d "$C/$N" ] || { echo "Conflict: $N" >&2; exit 125; }
    for o in "$C"/*; do
      [ -d "$o" ] || continue
      if [ "$(cat "$o/status")" = running ] && [ "$(cat "$o/port")" = "$P" ]; then BUSY=1; fi
    done
    mkdir "$C/$N"; printf %s "$P" > "$C/$N/port"; printf %s "$M" > "$C/$N/mount"; printf created > "$C/$N/status"
    [ -z "\${BUSY:-}" ] || { echo "Bind for 127.0.0.1:$P failed: port is already allocated" >&2; exit 125; }
    printf running > "$C/$N/status";;
  stop) for n; do :; done; [ -d "$C/$n" ] || exit 1; printf exited > "$C/$n/status";;
  rm) [ -d "$C/$3" ] || exit 1; rm -r "$C/$3";;
  rename) hit rename; [ ! -d "$C/$3" ] || { echo "Conflict: $3" >&2; exit 1; }; mv "$C/$2" "$C/$3";;
  logs) echo log;;
esac`);
  stub("nginx", `[ "$1" != -s ] || sed -n 's/.*:\\([0-9]*\\);$/\\1/p' "$T/upstream.inc" > "$T/nginx-port"`);
  stub("curl", `for u; do :; done; [ ! -f "$T/unhealthy" ] || { printf 503; exit 0; }
P=\${u#http://127.0.0.1:}; P=\${P%%/*}
for o in "$T"/c/*; do if [ "$(cat "$o/status")" = running ] && [ "$(cat "$o/port")" = "$P" ]; then printf 200; exit 0; fi; done; printf 000`);
  stub("ss", `${hit}\nhit drain`);
  stub("sleep", ":");
  container("labourmarket-prod", 3200, OLD);
  writeFileSync(root("active-port"), "3200\n");
  writeFileSync(join(dir, "upstream.inc"), "proxy_pass http://127.0.0.1:3200;\n");
  writeFileSync(join(dir, "nginx-port"), "3200");
  expect(site()).toBe(OLD);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ENV = () => ({ ...process.env, PATH: `${join(dir, "stub")}:${process.env.PATH}` });
/** Runs the script in its own process group, so a signal to the group reaches nothing else. */
function run(sha: string, shell = `sh "${join(dir, "run.sh")}" ${sha}`) {
  const r = spawnSync("setsid", ["-w", "sh", "-c", shell], { encoding: "utf8", env: ENV(), timeout: 30_000 });
  return { code: r.status, out: r.stdout + r.stderr };
}
function expectServing(release: string) {
  expect(site()).toBe(release);
  expect(containers()).toEqual(["labourmarket-prod"]);
  expect(read(root("active-port"))).toBe(portOf("labourmarket-prod"));
  expect(readlinkSync(root("current"))).toBe(`releases/${release}`);
}

describe.skipIf(process.platform === "win32")("lm-prod-run.sh: the swap", () => {
  it("a normal deploy moves the site to the new release on the other port, and back again", () => {
    const res = run(NEW);
    expect(res.code, res.out).toBe(0);
    expect(res.out.trim().split("\n")).toEqual([
      "old port 3200 drained after 0s",
      `started labourmarket-prod @ ${NEW} on 127.0.0.1:3201 (previous port 3200 retired)`,
    ]);
    expectServing(NEW);
    expect(run(OLD).code).toBe(0);
    expectServing(OLD);
    expect(portOf("labourmarket-prod")).toBe("3200");
  });

  it("a release that never becomes healthy is removed and the old one keeps serving", () => {
    flag("unhealthy");
    const res = run(NEW);
    expect(res.code).toBe(1);
    expect(res.out).toContain("did not become healthy");
    expect(site()).toBe(OLD);
    expect(containers()).toEqual(["labourmarket-prod"]);
  });

  it("a leftover that never went live is removed, as before", () => {
    container("labourmarket-prod-next", 3201, NEXT, "exited");
    expect(run(NEW).code).toBe(0);
    expectServing(NEW);
  });

  it.each(["HUP", "INT"])("%s while old connections drain does not stop the swap", (signal) => {
    flag("at-drain", signal);
    run(NEW);
    expect(existsSync(join(dir, "at-drain"))).toBe(false);
    expectServing(NEW);
    const again = run(NEW);
    expect(again.code, again.out).toBe(0);
    expectServing(NEW);
  });

  it("a terminal or connection that is gone does not stop the swap", () => {
    run(NEW, `sh "${join(dir, "run.sh")}" ${NEW} 2>&1 | :`); // the reader is gone before the first line
    expectServing(NEW);
  });

  it.each(["network-connect", "drain", "rename"])("killed at %s: running again keeps the site up and finishes the swap", (point) => {
    flag(`at-${point}`, "KILL");
    run(NEW);
    expect(containers()).toContain("labourmarket-prod-next");
    expect(site()).toBe(NEW);
    // The next release fails: the live one must have survived the clean-up.
    flag("unhealthy");
    const failed = run(NEXT);
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("did not become healthy");
    expect(failed.out, "a killed run leaves no lock behind").not.toContain("waiting for it");
    expectServing(NEW);
    rmSync(join(dir, "unhealthy"));
    const again = run(NEXT);
    expect(again.code, again.out).toBe(0);
    expectServing(NEXT);
  });

  it("cut off before nginx was told and the new one died: the old one keeps serving", () => {
    container("labourmarket-prod-next", 3201, NEXT, "exited");
    writeFileSync(join(dir, "upstream.inc"), "proxy_pass http://127.0.0.1:3201;\n");
    rmSync(root("current"), { force: true });
    symlinkSync(`releases/${NEXT}`, root("current"));
    expect(site()).toBe(OLD);
    // A new release that cannot start must not cost the old one.
    stub("curl", readFileSync(join(dir, "stub", "curl"), "utf8").replace("printf 200", `case "$(cat "$o/mount")" in *${NEW}) printf 503;; *) printf 200;; esac`));
    const failed = run(NEW);
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("undoing an interrupted swap");
    expect(site()).toBe(OLD);
    expect(containers()).toEqual(["labourmarket-prod"]);
    expect(read(root("active-port"))).toBe("3200");
    expect(readlinkSync(root("current")), "a restart starts the release that serves").toBe(`releases/${OLD}`);
    expect(run(NEXT).code).toBe(0);
    expectServing(NEXT);
  });

  it("a site that is already down comes back: the new release starts on the port that is free", () => {
    // What the old script left after an interrupted swap and a rerun: nginx on 3201, the only container on 3200.
    writeFileSync(join(dir, "upstream.inc"), "proxy_pass http://127.0.0.1:3201;\n");
    writeFileSync(join(dir, "nginx-port"), "3201");
    writeFileSync(root("active-port"), "3201\n");
    expect(site()).toBe("DOWN");
    const res = run(NEW);
    expect(res.code, res.out).toBe(0);
    expectServing(NEW);
  });
});

describe.skipIf(process.platform === "win32")("one lock for every deploy and restart", () => {
  const lock = () => root(".prod.lock");
  const block = (file: string) => /# >>> prod lock[\s\S]*?# <<< prod lock/.exec(readFileSync(join(VPS, file), "utf8"))?.[0];

  it("the four scripts carry the same lock", () => {
    expect(block("lm-prod-run.sh")).toContain("flock -w 600 9");
    for (const file of ["lm-deploy-receive.sh", "lm-stripe-arm.sh", "lm-env-set.sh"]) expect(block(file), file).toBe(block("lm-prod-run.sh"));
  });

  it("a second run waits for the first and then swaps on top of it", () => {
    const both = run(NEW, `sh "${join(dir, "run.sh")}" ${NEW} & sh "${join(dir, "run.sh")}" ${NEXT} && wait $!`);
    expect(both.code, both.out).toBe(0);
    expect(both.out.match(/^started labourmarket-prod/gm)).toHaveLength(2);
    expect(containers()).toEqual(["labourmarket-prod"]);
    expect([NEW, NEXT]).toContain(site());
  });

  it("waits while another one holds the lock; a lock that is never released ends in STOP with nothing changed", () => {
    const waited = run(NEW, `flock "${lock()}" /bin/sleep 1 & while flock -n "${lock()}" true; do :; done; sh "${join(dir, "run.sh")}" ${NEW}`);
    expect(waited.code, waited.out).toBe(0);
    expect(waited.out).toContain("another deploy or restart is running; waiting for it");
    expectServing(NEW);
    stub("flock", "exit 1");
    const refused = run(NEXT);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("STOP: another deploy or restart is still running; nothing was changed");
    expectServing(NEW);
  });

  it("a caller that holds the lock runs it without waiting for itself and keeps the lock", () => {
    const res = run(NEW, `set -eu\n${block("lm-stripe-arm.sh")}\nprod_lock "${root()}"; sh "${join(dir, "run.sh")}" ${NEW}; flock -n "${lock()}" true || echo still held`);
    expect(res.out).not.toContain("waiting for it");
    expect(res.out).toContain("still held");
    expectServing(NEW);
  });

  describe("lm-deploy-receive.sh", () => {
    const [A, B] = ["a".repeat(40), "b".repeat(40)];
    let sum: string;
    beforeEach(() => {
      const src = readFileSync(join(VPS, "lm-deploy-receive.sh"), "utf8");
      mkdirSync(root("bin"));
      writeFileSync(root("bin/lm-prod-run.sh"), readFileSync(join(dir, "run.sh")));
      writeFileSync(join(dir, "receive.sh"), src.replace(/^D=\/root\/lm-prod;/m, `D=${root()};`).replace("/root/lm-prod/active-port", root("active-port")));
      stub("chown", ":"); // the test need not run as root
      const tgz = spawnSync("tar", ["-czf", join(dir, "release.tgz"), "-C", root("releases", OLD), "."]);
      expect(tgz.status).toBe(0);
      sum = createHash("sha256").update(readFileSync(join(dir, "release.tgz"))).digest("hex");
    });
    const receive = (command: string, before = "") => run("", `${before}SSH_ORIGINAL_COMMAND="${command}" sh "${join(dir, "receive.sh")}" < "${join(dir, "release.tgz")}"`);

    it("deploys, deploys again and rolls back, holding the lock without waiting for itself", () => {
      const first = receive(`deploy ${A} ${sum}`);
      expect(first.code, first.out).toBe(0);
      expect(first.out).toMatch(/^previous=none\n/);
      expect(first.out).toContain(`DEPLOY_OK ${A}`);
      expectServing(A);
      const second = receive(`deploy ${B} ${sum}`);
      expect(second.out).toMatch(new RegExp(`^previous=${A}\n`));
      expect(second.out).toContain(`DEPLOY_OK ${B}`);
      const back = receive(`rollback ${A}`);
      expect(back.out).toContain(`ROLLBACK_OK ${A}`);
      expect(first.out + second.out + back.out).not.toContain("waiting for it");
      expectServing(A);
    });

    it("waits for a restart that is running", () => {
      const res = receive(`deploy ${A} ${sum}`, `flock "${lock()}" /bin/sleep 1 & while flock -n "${lock()}" true; do :; done; `);
      expect(res.out).toContain("waiting for it");
      expect(res.out).toContain(`DEPLOY_OK ${A}`);
      expectServing(A);
    });
  });
});
