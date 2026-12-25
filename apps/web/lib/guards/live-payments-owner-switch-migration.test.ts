import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * OI-63 - static guard over 20261221230000 (the owner's live-payments switch) and
 * 20261221231000 (a plan for an organization that pays by invoice). The real
 * PostgreSQL proof is scripts/db-proof/live-payments-owner-switch-v1.sh (59
 * checks). This pins the shape that proof ran.
 */
const ROOT = join(__dirname, "../../../../supabase");
const read = (dir: string, name: string) => readFileSync(join(ROOT, dir, name), "utf8").replace(/\r\n/g, "\n");
const strip = (sql: string) => sql.replace(/--[^\n]*/g, "");
const SWITCH = "20261221230000_live_payments_owner_switch_v1";
const PLAN = "20261221231000_organization_invoice_plan_v1";
const up = read("migrations", `${SWITCH}.sql`);
const down = read("rollbacks", `${SWITCH}.down.sql`);
const plan = strip(read("migrations", `${PLAN}.sql`));
const foundation = read("migrations", "20260720190000_lmc_ledger_foundation_v1.sql");

function body(sql: string, name: string) {
  const at = sql.indexOf(`create or replace function public.${name}(`);
  const from = sql.indexOf("$$", at) + 2;
  return sql.slice(from, sql.indexOf("$$", from));
}
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const guard = "lmc_settings_update_guard";

describe("the owner's live-payments switch", () => {
  it("replaces only the guard it knows, and the rollback restores it byte for byte", () => {
    expect(up).toContain(`is distinct from '${md5(body(foundation, guard))}'`);
    expect(down).toContain(`is distinct from '${md5(body(up, guard))}'`);
    expect(body(down, guard)).toBe(body(foundation, guard));
    expect(down).toMatch(/ROLLBACK REFUSED: live payments are on/);
  });

  it("the guard changes in one condition only: this flag, inside the switch's own transaction", () => {
    const flat = (s: string) => strip(s).replace(/\s+/g, " ");
    const exception =
      " and not (new.key = 'live_payments_enabled' and coalesce(current_setting('labourmarket.live_payments_owner_switch', true), '') = pg_current_xact_id()::text)";
    expect(flat(body(up, guard)).split(exception).join("")).toBe(flat(body(foundation, guard)));
    expect(strip(up)).not.toMatch(/function public\.(lmc_set_flag_v1|lmc_flag_policy_v1)\(/);
  });

  it("nobody but the database owner may execute it; it runs with the caller's rights and switches nothing on by itself", () => {
    const code = strip(up);
    expect(code).toMatch(/revoke all on function public\.live_payments_owner_switch_v1\(boolean, uuid, text\)\s+from public, anon, authenticated, service_role;/);
    expect(code).not.toMatch(/\bgrant\b/i);
    expect(code).not.toMatch(/security definer/i);
    expect(code).not.toMatch(/^\s*(select|perform) public\.live_payments_owner_switch_v1/m);
  });

  it("records who and why", () => {
    const f = body(up, "live_payments_owner_switch_v1");
    expect(f).toMatch(/live_payments_reason_required/);
    expect(f).toMatch(/live_payments_actor_not_admin/);
    expect(f).toMatch(/insert into public\.audit_logs[\s\S]*'reason', v_reason[\s\S]*'actor_profile_id', p_actor_profile_id/);
  });

  it("no application code calls it", () => {
    for (const f of ["lib/commercial/live-payments-flag.ts", "lib/admin/billing-actions.ts"]) {
      expect(readFileSync(join(__dirname, "../..", f), "utf8")).not.toContain("live_payments_owner_switch");
    }
  });
});

describe("the plan of an organization that pays by invoice", () => {
  const f = body(plan, "set_organization_invoice_plan_v1");
  it("no new table; executable by service_role only", () => {
    expect(plan).not.toMatch(/create table|alter table|policy/i);
    expect(plan).toMatch(/from public, anon, authenticated;\s+grant execute on function public\.set_organization_invoice_plan_v1\(uuid, text, timestamptz, text, uuid\)\s+to service_role;/);
  });
  it("a LIVE row of the organization with an end date, and an audit row for a grant and for an end", () => {
    expect(f).toMatch(/'active', now\(\), p_until, true, false\)/);
    expect(f.match(/insert into public\.audit_logs/g)).toHaveLength(2);
    expect(f).toMatch(/'invoice_reference', v_invoice/);
  });
  it("never beside a card subscription, and never deletes a row", () => {
    expect(f).toMatch(/provider_subscription_id like 'sub\\_%'\s+and s\.status not in \('cancelled', 'expired'\)\) then\s+raise exception 'organization_has_subscription'/);
    // Nor beside a card checkout that can still be paid; none may start before the commit.
    expect(f).toMatch(/lock table public\.billing_checkout_operations in share mode;\s+if exists[\s\S]*c\.status in \('open', 'superseded'\)[\s\S]*raise exception 'organization_has_open_checkout'[\s\S]*raise exception 'organization_has_subscription'/);
    expect(f).not.toMatch(/\bdelete\b/i);
  });
});
