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
  it("prompts name the approved figures, never the former EUR 99", () => {
    expect(SRC).toContain("START EUR 95/month");
    expect(SRC).toContain("optional_price BUSINESS 495 STRIPE_PRICE_COMPANY_BUSINESS");
    expect(SRC).toContain("optional_price PREMIUM 995 STRIPE_PRICE_COMPANY_PREMIUM");
    expect(SRC).not.toMatch(/EUR 99\b/);
  });

  it("an optional price is kept only in the same mode, is price_..., and an empty one is unset", () => {
    expect(SRC).toMatch(/\[ "\$OLDMODE" != "\$MODE" \] \|\| KEEP=\$\(cur "\$3"\)/);
    expect(SRC).toMatch(/""\|price_\*\) printf '%s' "\$v";; \*\) return 1/);
    expect(SRC).toMatch(/sh "\$SET" "\$1" --unset/);
  });

  it("the BUSINESS / PREMIUM checks and the same-price check run before the first write", () => {
    const firstPut = SRC.indexOf('put BILLING_PILOT_ORGANIZATION_IDS "$PILOT"');
    for (const check of ["STOP: no valid BUSINESS price id", "STOP: no valid PREMIUM price id", "STOP: two plans have the same price id"]) {
      const at = SRC.indexOf(check);
      expect(at, check).toBeGreaterThan(0);
      expect(at, check).toBeLessThan(firstPut);
    }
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
    expect(SRC).toMatch(/\[ "\$OLDMODE" = "\$MODE" \] \|\| \{ echo "STOP: the current price/);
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
