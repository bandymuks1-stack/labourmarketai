import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * ops/vps/lm-cron-install.sh schedules billing-recovery only while payments are
 * on. The REAL script runs here against a temporary root with a stub curl: no
 * /etc/cron.d, no app, no network.
 */
const VPS = join(__dirname, "../../../../ops/vps");
const LINE = "*/30 * * * * root sh /root/lm-prod/bin/lm-cron.sh billing-recovery";
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lm-cron-"));
  mkdirSync(join(dir, "root/bin"), { recursive: true });
  mkdirSync(join(dir, "stub"));
  copyFileSync(join(VPS, "labourmarket.cron"), join(dir, "root/bin/labourmarket.cron"));
  writeFileSync(join(dir, "root/bin/lm-cron.sh"), `#!/bin/sh\necho "$1" >> "${dir}/runs"\necho run > "${dir}/root/cron.log"\n`);
  // Health answers 200; every cron route refuses a call without the secret.
  writeFileSync(join(dir, "stub/curl"), '#!/bin/sh\ncase "$*" in *api/health*) printf 200;; *) printf 401;; esac\n');
  chmodSync(join(dir, "stub/curl"), 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(env: string[], ...args: string[]) {
  writeFileSync(join(dir, "root/env"), [`CRON_SECRET=${"x".repeat(40)}`, ...env, ""].join("\n"));
  chmodSync(join(dir, "root/env"), 0o600);
  const options = {
    encoding: "utf8" as const,
    stdio: "pipe" as const,
    env: { ...process.env, PATH: `${join(dir, "stub")}:${process.env.PATH}`, LM_ROOT: join(dir, "root"), CRON_DST: join(dir, "cron.d") },
  };
  try {
    return { code: 0, out: execFileSync("sh", [join(VPS, "lm-cron-install.sh"), ...args], options) };
  } catch (e) {
    const err = e as { status: number; stdout: string };
    return { code: err.status, out: err.stdout };
  }
}
const installed = () => readFileSync(join(dir, "cron.d"), "utf8").split("\n");
const ON = ["PAYMENTS_ENABLED=true", "BILLING_RECOVERY_ENABLED=true"];

describe.skipIf(process.platform === "win32")("billing-recovery in the VPS cron", () => {
  it("payments off: installed without it, every other route kept", () => {
    for (const env of [[], ["PAYMENTS_ENABLED=false", "BILLING_RECOVERY_ENABLED=true"], ["PAYMENTS_ENABLED=true"]]) {
      expect(run(env).code, env.join()).toBe(0);
      expect(installed()).not.toContain(LINE);
      expect(installed()).toContain("17 6 * * * root sh /root/lm-prod/bin/lm-cron.sh job-alerts");
    }
    expect(readFileSync(join(dir, "runs"), "utf8")).not.toContain("billing-recovery");
  });

  it("payments on: installed once as an active line and run once", () => {
    expect(run(ON).code).toBe(0);
    expect(installed().filter((l) => l === LINE)).toHaveLength(1);
    expect(readFileSync(join(dir, "runs"), "utf8").match(/billing-recovery/g)).toHaveLength(1);
  });

  it("switched off again: the next install takes it out", () => {
    run(ON);
    expect(run(["PAYMENTS_ENABLED=false", "BILLING_RECOVERY_ENABLED=true"]).code).toBe(0);
    expect(installed()).not.toContain(LINE);
  });

  it("an active line in the source is still refused while payments are off", () => {
    writeFileSync(join(dir, "root/bin/labourmarket.cron"), `${readFileSync(join(VPS, "labourmarket.cron"), "utf8")}${LINE}\n`);
    const res = run([]);
    expect(res.code).toBe(1);
    expect(res.out).toContain("STOP: billing-recovery must not be scheduled while payments are off");
    expect(existsSync(join(dir, "cron.d"))).toBe(false);
  });

  it("a dry run installs nothing", () => {
    const res = run(ON, "--dry-run");
    expect(res.out).toContain("billing-recovery: scheduled");
    expect(existsSync(join(dir, "cron.d"))).toBe(false);
  });
});
