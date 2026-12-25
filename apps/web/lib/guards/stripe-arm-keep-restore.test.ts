import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ops/vps/lm-stripe-arm.sh keeps what is already on the VPS (owner 2026-10-21):
 * Enter keeps a valid current value, every arm/off run snapshots the whole env
 * first (never pruned), and `restore` puts that snapshot back.
 */
const SRC = readFileSync(join(__dirname, "..", "..", "..", "..", "ops", "vps", "lm-stripe-arm.sh"), "utf8");
const ENV_SET = readFileSync(join(__dirname, "..", "..", "..", "..", "ops", "vps", "lm-env-set.sh"), "utf8");

describe("the three sold plans", () => {
  it("the prices are found in Stripe by the approved figures, never typed, before the first write", () => {
    const firstPut = SRC.indexOf('put BILLING_PILOT_ORGANIZATION_IDS "$PILOT"');
    for (const [plan, eur, slot] of [["START", 95, "PILOT"], ["BUSINESS", 495, "BUSINESS"], ["PREMIUM", 995, "PREMIUM"]]) {
      const at = SRC.indexOf(`find_price ${plan} ${eur} STRIPE_PRICE_COMPANY_${slot};`);
      expect(at, `${plan}`).toBeGreaterThan(0);
      expect(at, `${plan}`).toBeLessThan(firstPut);
    }
    expect(SRC).not.toMatch(/read -r PRICE|EUR 99\b/);
    expect(SRC).toMatch(/sh "\$SET" "\$1" --unset/);
  });

  it("ALL_ORGANIZATIONS is refused in test mode, and lm-env-set.sh validates every price slot", () => {
    expect(SRC).toContain('[ "$MODE:$PILOT" != live:ALL_ORGANIZATIONS ] || EVERYONE=1');
    expect(SRC).toContain('""|ALL_ORGANIZATIONS) echo "STOP: say who may pay');
    for (const slot of ["STRIPE_PRICE_COMPANY_PILOT", "STRIPE_PRICE_COMPANY_BUSINESS", "STRIPE_PRICE_COMPANY_PREMIUM"]) {
      expect(ENV_SET).toMatch(new RegExp(`\\b${slot}\\b[^)]*\\) case "\\$VALUE" in price_\\*`));
    }
  });
});

describe("switching off and restoring never depend on the validations of arming", () => {
  it("the lm-env-set.sh version checks run for test|live only", () => {
    const gate = SRC.indexOf('case "$MODE" in test|live)');
    const end = SRC.indexOf(";; esac", gate);
    expect(gate).toBeGreaterThan(0);
    for (const check of ['grep -q STRIPE_PRICE_COMPANY_PREMIUM "$SET"', 'grep -q BILLING_PILOT_ORGANIZATION_IDS "$SET"']) {
      const at = SRC.indexOf(check);
      expect(at).toBeGreaterThan(gate);
      expect(at).toBeLessThan(end);
      expect(SRC.lastIndexOf(check)).toBe(at);
    }
  });
});

describe("lm-stripe-arm.sh keeps, snapshots and restores", () => {
  it("snapshots the env before the first change of an arm/off run", () => {
    const snap = SRC.indexOf('cp -p "$ENVF" "$SNAP"');
    expect(snap).toBeGreaterThan(0);
    expect(snap).toBeLessThan(SRC.indexOf("put PAYMENTS_ENABLED false"));
    expect(snap).toBeLessThan(SRC.indexOf('put BILLING_PILOT_ORGANIZATION_IDS "$PILOT"'));
    expect(SRC).toContain("env.prearm-");
  });

  it("Enter keeps only a value valid for the mode being armed", () => {
    expect(SRC).toMatch(/if \[ -z "\$SK" \]; then SK=\$\(cur STRIPE_SECRET_KEY\); KEPT_SK=1/);
    expect(SRC).toMatch(/\[ "\$OLDMODE" = "\$MODE" \] \|\| \{ echo "STOP: the current webhook secret/);
    expect(SRC).toContain('[ "$MODE" = live ] || case "$SK" in rk_live_*) echo "STOP: a live key in test mode"');
  });

  it("every check runs before the first write", () => {
    const firstPut = SRC.indexOf('put BILLING_PILOT_ORGANIZATION_IDS "$PILOT"');
    for (const check of ['echo "STOP: no valid webhook signing secret', 'echo "STOP: no valid price id', "not a $MODE secret key"]) {
      expect(SRC.indexOf(check), check).toBeLessThan(firstPut);
    }
  });

  it("restore asks for RESTORE, saves the current env first and never prints a value", () => {
    expect(SRC).toContain('[ "$OK" = RESTORE ]');
    expect(SRC.indexOf('cp -p "$ENVF" "$KEEP"')).toBeLessThan(SRC.indexOf('mv "$ENVF.new" "$ENVF"'));
    expect(SRC).not.toMatch(/(echo|printf) "[^"\n]*\$\{?(SK|WH)\b/);
  });
});
