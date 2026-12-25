import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * OI-194 — a B2B subcontracting NEED must travel as demand.
 *
 * STATIC PROOF, NOT A LIVE ONE. No harness in this repository runs real SQL
 * in CI (scripts/db-proof/* are local, throwaway-cluster scripts no workflow
 * calls), so this reads the repository's LATEST definitions of the board
 * functions and the customer_requests SELECT policies and pins the chain the
 * fix relies on:
 *
 *   1. a company submits a subcontract need → the app writes kind
 *      company_request (lib/demand/demand-intent-direction.test.ts) and the
 *      repair migration below moves the already-written rows there, status
 *      untouched;
 *   2. an eligible agency / subcontractor finds a SUBMITTED company_request on
 *      list_open_demand_for_agencies, and does NOT find an agency_offer there;
 *   3. list_open_supply_for_employers lists agency_offer only — a reclassified
 *      need leaves it;
 *   4. a non-member cannot read the need's row (title, need_summary, payload):
 *      no SELECT policy on customer_requests opens a row by status or kind,
 *      and the agency board returns only non-identifying columns.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const MIGRATIONS = join(ROOT, "supabase", "migrations");
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const NAME = "20261209120000_reclassify_subcontract_needs_v1";
const up = read(join(MIGRATIONS, `${NAME}.sql`));
const down = read(join(ROOT, "supabase", "rollbacks", `${NAME}.down.sql`));

const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();

/** The `create or replace function public.<name>(` … `$tag$;` block of the
 *  NEWEST migration that defines it. */
function latestFunction(name: string): { file: string; block: string } {
  const re = new RegExp(`create or replace function public\\.${name}\\(`, "i");
  for (const file of [...files].reverse()) {
    const sql = read(join(MIGRATIONS, file));
    const m = re.exec(sql);
    if (!m) continue;
    const tag = /\n\s*as (\$[a-z]*\$)/i.exec(sql.slice(m.index))![1];
    const bodyOpen = sql.indexOf(tag, m.index) + tag.length;
    const end = sql.indexOf(`${tag};`, bodyOpen) + tag.length + 1;
    return { file, block: sql.slice(m.index, end) };
  }
  throw new Error(`no definition of ${name}`);
}

/** Every `create policy … on public.customer_requests` statement, in order. */
function customerRequestPolicies(): { file: string; name: string; text: string }[] {
  const out: { file: string; name: string; text: string }[] = [];
  for (const file of files) {
    const sql = read(join(MIGRATIONS, file));
    const re = /create policy\s+(\w+)\s+on\s+public\.customer_requests\b[\s\S]*?;/gi;
    for (const m of sql.matchAll(re)) out.push({ file, name: m[1], text: m[0] });
  }
  return out;
}

describe("OI-194: the agency / subcontractor board admits demand, never supply", () => {
  const { block } = latestFunction("list_open_demand_for_agencies");

  it("a SUBMITTED company_request is admitted; agency_offer is not", () => {
    expect(block).toMatch(/where cr\.status = 'submitted'/);
    const kindFilter = /and \(cr\.kind is null or cr\.kind in \(([^)]*)\)\)/.exec(block);
    expect(kindFilter, "kind filter").not.toBeNull();
    const kinds = kindFilter![1].split(",").map((k) => k.trim().replace(/'/g, ""));
    expect(kinds).toContain("company_request");
    expect(kinds).not.toContain("agency_offer");
  });

  it("returns only non-identifying columns (no payload, summary, title, profile or organization)", () => {
    const returns = /returns table \(([\s\S]*?)\)\s*\n\s*language/i.exec(block)![1];
    const cols = returns.split(",").map((c) => c.trim().split(/\s+/)[0]);
    expect(cols).toEqual([
      "id",
      "role_text",
      "country",
      "team_size",
      "start_period",
      "duration",
      "created_at",
      "can_offer_marked",
    ]);
    expect(block).toMatch(/security definer/i);
    expect(block).toMatch(/v_company := public\.caller_agency_company_id\(\);\s*if v_company is null then\s*return;/);
  });
});

describe("OI-194: the employer supply board lists agency_offer only", () => {
  it("a reclassified company_request leaves list_open_supply_for_employers", () => {
    const { block } = latestFunction("list_open_supply_for_employers");
    expect(block).toMatch(/cr\.status = 'submitted'/);
    expect(block).toMatch(/and cr\.kind in \('agency_offer'\)/);
    expect(block).not.toMatch(/company_request/);
  });
});

describe("OI-194: a non-member cannot read the need's row", () => {
  const policies = customerRequestPolicies();

  it("no customer_requests policy opens a row by status, kind or to everyone", () => {
    expect(policies.length).toBeGreaterThan(0);
    for (const p of policies) {
      expect(p.text, `${p.file}:${p.name}`).not.toMatch(/\bstatus\b|\bkind\b|using\s*\(\s*true\s*\)|\bto\s+(anon|public)\b/i);
    }
  });

  it("the latest SELECT policies are the member / owner / admin rule and the explicit agency share", () => {
    const latest = new Map<string, string>();
    for (const p of policies) if (/for select/i.test(p.text)) latest.set(p.name, p.text);
    expect([...latest.keys()].sort()).toEqual(["customer_requests_select", "customer_requests_select_agency_share"]);
    const own = latest.get("customer_requests_select")!.replace(/\s+/g, " ");
    expect(own).toContain("profile_id = auth.uid()");
    expect(own).toContain("public.is_admin()");
    expect(own).toContain("public.has_org_demand_access(organization_id)");
    expect(latest.get("customer_requests_select_agency_share")).toMatch(/using \(public\.agency_can_read_shared_request\(id\)\)/);
  });
});

describe("OI-194: the repair migration (RED; applied 2026-12-09 as ledger version 20261209083254)", () => {
  const REFERENCE = read(join(MIGRATIONS, "20261208190000_signup_completed_once_per_account.sql"));

  it("carries the exact human-gate acknowledgement header of 20261208190000", () => {
    const head = (s: string) => s.split("\n").slice(0, 3).join("\n");
    expect(head(up)).toBe(head(REFERENCE));
    expect(down).not.toMatch(/(^|\n)[ \t]*--[ \t]*@human-gate-approved\b/i);
  });

  it("matches ONLY the traced shape, twice (count and update), and requires exactly 10 rows", () => {
    const shape = [
      "cr.kind = 'agency_offer'",
      "cr.payload->>'source' = 'dashboard_demand'",
      "cr.payload->>'intent' = 'partner'",
      "cr.payload->'structured_v2'->>'opportunity_type' = 'subcontract'",
      "cr.created_at >= timestamptz '2026-12-09 00:00:00+00'",
      "cr.created_at <  timestamptz '2026-12-10 00:00:00+00'",
    ];
    for (const s of shape) expect(up.split(s).length - 1, s).toBe(4); // count, fingerprint, update, read-back
    expect(up).toMatch(/if v_matching <> 10 then\s*raise exception/);
    // 0 rows (fresh-database replay, or a re-run after the apply): a notice, then return before any write.
    expect(up).toMatch(/if v_matching = 0 then\s*raise notice '[^']*';\s*return;\s*end if;/);
    expect(up.indexOf("if v_matching = 0 then")).toBeLessThan(up.indexOf("if v_matching <> 10 then"));
    expect(up.indexOf("if v_matching = 0 then")).toBeLessThan(up.indexOf("update public.customer_requests"));
    expect(up).toMatch(/if v_updated <> 10 or v_after <> 10 or v_left <> 0 then\s*raise exception/);
  });

  it("changes kind and payload only — never status, and keeps the originals", () => {
    const set = /update public\.customer_requests cr\s+set([\s\S]*?)\s+where/.exec(up)![1];
    expect(set).toMatch(/^\s*kind\s+= 'company_request',/);
    expect(set).toContain("jsonb_set(cr.payload, '{intent}', to_jsonb('hire_workers'::text))");
    expect(set).toContain("'reclassified_from'");
    expect(set).toContain("'reason', 'OI-194'");
    expect(set).not.toMatch(/\bstatus\b|updated_at|organization_id|profile_id/);
    expect(up).not.toMatch(/\b(insert into|delete from)\b/i);
  });

  it("proves every other value is unchanged: a before/after fingerprint without kind, intent and the marker", () => {
    const fp =
      "md5(((to_jsonb(cr) - 'kind' - 'payload')\n              || jsonb_build_object('payload_rest', cr.payload - 'intent' - 'reclassified_from'))::text)";
    expect(up.split(fp).length - 1).toBe(2);
    expect(up).toMatch(/if v_unchanged <> 10 then\s*raise exception/);
    expect(down.split(fp).length - 1).toBe(2);
    expect(down).toMatch(/v_unchanged <> v_marked then\s*raise exception/);
  });

  it("names no row, organization or place (no uuid literal)", () => {
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    expect(up).not.toMatch(uuid);
    expect(down).not.toMatch(uuid);
  });

  it("records the production ledger version in its header (match on name, never re-apply by filename)", () => {
    expect(up).toContain("version 20261209083254");
    expect(up).toContain("reclassify_subcontract_needs_v1");
  });

  it("the rollback with 0 marked rows raises a notice and changes nothing", () => {
    expect(down).toMatch(/if v_marked = 0 then\s*raise notice '[^']*';\s*return;\s*end if;/);
    expect(down.indexOf("if v_marked = 0 then")).toBeLessThan(down.indexOf("update public.customer_requests"));
  });

  it("the rollback reverses ONLY rows marked OI-194, from the stored originals", () => {
    const update = /update public\.customer_requests cr([\s\S]*?);/.exec(down)![1];
    expect(update).toContain("kind    = cr.payload->'reclassified_from'->>'kind'");
    expect(update).toContain("cr.payload - 'reclassified_from'");
    expect(update).toMatch(/where cr\.payload->'reclassified_from'->>'reason' = 'OI-194'$/);
    expect(update).not.toMatch(/\bstatus\b/);
  });
});
