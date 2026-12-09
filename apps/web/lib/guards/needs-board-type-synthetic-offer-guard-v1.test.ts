import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ENGAGEMENT_FORMS, OPPORTUNITY_TYPES, TARGET_SUPPLIES } from "@/lib/demand/structured-demand-v2";
import { CANONICAL_APP_RPCS } from "@/lib/security/canonical-authenticated-rpcs";

/**
 * OI-195 F4 + F8 (commercial-flow audit 2026-12-09), migration 20261209150000.
 *
 * F4: the open-needs board says WHAT KIND of need a row is (opportunity_type,
 * target_supply, engagement_form), each a closed vocabulary, so an
 * organization offering itself can tell a subcontract need from a hiring
 * need. Never whose need it is: no client, title, note, address or free text.
 * F8: a synthetic (QA fixture) offerer may offer only on a synthetic need.
 *
 * The live proof is scripts/db-proof/needs-board-type-synthetic-offer-guard-v1.sh.
 * These pin the shape it depends on, and that both bodies are the production
 * bodies (read 2026-12-09) plus the reviewed lines only.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const WEB = join(ROOT, "apps", "web");
const read = (p: string) => readFileSync(p, "utf8").replace(/\r/g, "");
const NAME = "20261209150000_needs_board_type_synthetic_offer_guard_v1";
const UP = read(join(ROOT, "supabase/migrations", `${NAME}.sql`));
const DOWN = read(join(ROOT, "supabase/rollbacks", `${NAME}.down.sql`));
const V2_BASE = read(join(ROOT, "supabase/migrations/20261122170000_open_need_board_no_client_identity_v1.sql"));
const OFFER_BASE = read(join(ROOT, "supabase/migrations/20261020010000_demand_company_one_rule_v1.sql"));
const PROOF = join(ROOT, "scripts/db-proof/needs-board-type-synthetic-offer-guard-v1.sh");

function fnBlock(sql: string, name: string): string {
  const re = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$function\\$;\\n`);
  const m = sql.match(re);
  expect(m, `${name} not found`).toBeTruthy();
  return m![0];
}
const code = (s: string) => s.replace(/--[^\n]*/g, "");
/** The values of one `case when ... ->> '<key>' in (...)` list of v3. */
function vocab(body: string, key: string): string[] {
  const m = body.match(new RegExp(`->> '${key}' in\\s*\\(([^)]*)\\)`));
  expect(m, key).toBeTruthy();
  return m![1]!.split(",").map((v) => v.trim().replace(/^'|'$/g, ""));
}

const V3 = fnBlock(UP, "list_open_needs_for_offer_v3");
const V2 = fnBlock(V2_BASE, "list_open_needs_for_offer_v2");
const OFFER = fnBlock(UP, "offer_team_to_demand_v1");
const OFFER_PROD = fnBlock(OFFER_BASE, "offer_team_to_demand_v1");
const RULE_OLD = "and o.organization_type in ('team', 'company', 'agency'))";
const RULE_NEW = "and o.organization_type in ('team', 'company', 'agency', 'other'))";

describe("the migration is an acknowledged RED draft, checked against production", () => {
  it("carries the @human-gate-approved acknowledgement (not owner approval)", () => {
    expect(UP.split("\n")[0]).toMatch(/^-- @human-gate-approved — acknowledgement ONLY/);
    expect(UP).toMatch(/It is NOT the owner's approval/);
    expect(UP).toMatch(/NOT applied/);
  });

  it("refuses to apply unless production still holds the reviewed bodies and v3 is absent", () => {
    expect(UP).toContain("is distinct from 'ad4df9beb12eb4307761a453f07fc806'");
    expect(UP).toContain("is distinct from '05deea94896a7c98270de9a8df54ad05'");
    expect(UP).toMatch(/to_regprocedure\('public\.list_open_needs_for_offer_v3\(uuid\)'\) is not null then\s+raise exception/);
    expect(UP.indexOf("do $check$")).toBeLessThan(UP.indexOf("FUNCTION public.list_open_needs_for_offer_v3("));
  });

  it("writes no row, changes no table, policy or grant beyond the two functions", () => {
    const outside = code(UP.replace(V3, "").replace(OFFER, ""));
    expect(outside).not.toMatch(/\b(insert into|update public\.|delete from|alter table|create policy|drop policy|grant select|drop function)\b/i);
  });
});

describe("F4: v3 says what kind of need, never whose", () => {
  it("v2 is left as it is (running callers keep working)", () => {
    expect(UP).not.toMatch(/FUNCTION public\.list_open_needs_for_offer_v2\(/);
  });

  it("returns v2's columns plus exactly opportunity_type, target_supply, engagement_form", () => {
    const cols = (b: string) => b.match(/RETURNS TABLE\(([^)]*)\)/)![1]!.split(",").map((c) => c.trim());
    expect(cols(V3)).toEqual([...cols(V2), "opportunity_type text", "target_supply text", "engagement_form text"]);
    const ret = cols(V3).join(" ");
    for (const banned of ["company", "client", "profile", "name", "title", "summary", "notes", "description", "location", "address", "city"]) {
      expect(ret, banned).not.toMatch(new RegExp(banned, "i"));
    }
  });

  it("is v2's production body plus the three closed-vocabulary columns and nothing else", () => {
    const stripped = V3
      .replace("public.list_open_needs_for_offer_v3(", "public.list_open_needs_for_offer_v2(")
      .replace(RULE_NEW, RULE_OLD)
      .replace(
        "  -- The caller rule of list_open_demand_for_team_offer_v1 plus 'other'\n  -- (owner decision 2026-12-09): a manager or the owner of the team /\n  -- company / agency / other organization that would make the offer.\n",
        "  -- The same caller rule as list_open_demand_for_team_offer_v1: a manager or\n  -- the owner of the team / company / agency that would make the offer.\n",
      )
      .replace(", opportunity_type text, target_supply text, engagement_form text)", ")")
      .replace(/\n {2}-- v3 \(20261209150000\)[^\n]*\n(?: {2}--[^\n]*\n){3}/, "\n")
      .replace(/o\.status,\n\s+case when[\s\S]*?\n\s+end,\n\s+case when[\s\S]*?\n\s+end,\n\s+case when[\s\S]*?\n\s+end\n/, "o.status\n");
    expect(stripped).toBe(V2);
  });

  it("each column is restricted to the app's closed vocabulary; anything else is NULL", () => {
    expect(vocab(V3, "opportunity_type")).toEqual([...OPPORTUNITY_TYPES]);
    expect(vocab(V3, "target_supply")).toEqual([...TARGET_SUPPLIES]);
    expect(vocab(V3, "engagement_form")).toEqual([...ENGAGEMENT_FORMS]);
    // a value is returned only from inside its own `in (...)` guard (no else branch)
    expect(code(V3)).not.toMatch(/\belse\s+cr\.payload/);
    expect((code(V3).match(/cr\.payload -> 'structured_v2' ->> '(\w+)'/g) ?? []).length).toBe(6);
  });

  it("reads no client identity or free text", () => {
    expect(code(V3)).not.toMatch(/c\.display_name|c\.legal_name|cr\.title|cr\.notes|need_summary|cr\.location|address_text|company_demand_locations/);
  });

  it("keeps v2's caller rule, trust gate and fixture filter", () => {
    expect(V3).toMatch(/\bSTABLE SECURITY DEFINER\b/);
    expect(V3).toMatch(/SET search_path TO 'public'/);
    expect(V3).toContain("public.manages_organization(p_team_org_id)");
    expect(V3).toContain("c.verification_status = 'verified'");
    expect(V3).toContain("public.demand_is_synthetic_fixture_v1(cr.organization_id, cr.profile_id)");
    expect(V3).toContain("cr.organization_id is distinct from p_team_org_id");
  });

  it("v3 is for signed-in callers only, and is in the canonical RPC inventory", () => {
    expect(UP).toContain("revoke all on function public.list_open_needs_for_offer_v3(uuid) from public;");
    expect(UP).toContain("revoke all on function public.list_open_needs_for_offer_v3(uuid) from anon;");
    expect(UP).toContain("grant execute on function public.list_open_needs_for_offer_v3(uuid) to authenticated;");
    expect(CANONICAL_APP_RPCS).toContain("list_open_needs_for_offer_v3");
  });
});

describe("F8: a synthetic offerer offers only on a synthetic need", () => {
  it("is the production body plus the synthetic-offerer lines only", () => {
    const stripped = OFFER
      .replace(RULE_NEW, RULE_OLD)
      .replace("  v_synthetic_offerer boolean;\n", "")
      .replace(/\n {2}-- QA WRITE SAFETY[\s\S]*?is_synthetic_fixture_label_v1\(o\.display_name, o\.legal_name\)\);\n/, "")
      .replace(
        "\n       and (not v_synthetic_offerer\n            or public.demand_is_synthetic_fixture_v1(cr.organization_id, cr.profile_id))",
        "",
      );
    expect(stripped).toBe(OFFER_PROD);
  });

  it("a synthetic offerer = a QA identity or a fixture-labelled offering organization", () => {
    expect(OFFER).toMatch(
      /v_synthetic_offerer := public\.is_synthetic_viewer_v1\(\)\s+or exists \(select 1 from public\.organizations o\s+where o\.id = p_team_org_id\s+and public\.is_synthetic_fixture_label_v1\(o\.display_name, o\.legal_name\)\);/,
    );
  });

  it("is decided before the offerability check and answers with the same single word", () => {
    const set = OFFER.indexOf("v_synthetic_offerer :=");
    const gate = OFFER.indexOf("and (not v_synthetic_offerer");
    const refuse = OFFER.indexOf("raise exception 'demand_not_offerable'");
    expect(set).toBeGreaterThan(OFFER.indexOf("raise exception 'Not authorized to offer this team'"));
    expect(set).toBeLessThan(gate);
    expect(gate).toBeLessThan(refuse);
    expect(code(OFFER).match(/raise exception '(\w+)'/g)).toEqual(code(OFFER_PROD).match(/raise exception '(\w+)'/g));
  });

  it("keeps the signature and grants", () => {
    expect(OFFER).toMatch(/^CREATE OR REPLACE FUNCTION public\.offer_team_to_demand_v1\(p_team_org_id uuid, p_request_id uuid, p_note text DEFAULT NULL::text\)\n RETURNS jsonb/);
    expect(UP).toContain("revoke all on function public.offer_team_to_demand_v1(uuid, uuid, text) from public, anon;");
    expect(UP).toContain("grant execute on function public.offer_team_to_demand_v1(uuid, uuid, text) to authenticated;");
  });
});

describe("'other' organizations reach the board and may offer (owner decision 2026-12-09)", () => {
  it("v3 and the offer door admit organization_type 'other'; v2 keeps its rule", () => {
    expect(V3.split(RULE_NEW).length - 1).toBe(1);
    expect(OFFER.split(RULE_NEW).length - 1).toBe(1);
    expect(V3).not.toContain(RULE_OLD);
    expect(OFFER).not.toContain(RULE_OLD);
    expect(V2).toContain(RULE_OLD);
    expect(UP).not.toMatch(/FUNCTION public\.list_open_needs_for_offer_v2\(/);
  });

  it("the rest of the caller rule is unchanged: manager or owner of the offering organization", () => {
    for (const [name, b] of [["v3", V3], ["offer", OFFER]] as const) {
      expect(b, name).toMatch(
        /and \(public\.manages_organization\(p_team_org_id\)\s+or exists \(select 1 from public\.organizations o\s+where o\.id = p_team_org_id and o\.owner_profile_id = uid\)\)/,
      );
    }
    // the need rule is untouched (verified company, submitted, not the caller's own)
    expect(OFFER).toContain("c.verification_status = 'verified'");
    expect(OFFER).toContain("cr.status = 'submitted'");
    expect(OFFER).toContain("cr.organization_id is distinct from p_team_org_id");
  });

  it("an 'other' organization offers as an organization, never as a brigade", () => {
    expect(OFFER).toContain("select case when o.organization_type = 'team' then 'team' else 'organization' end");
  });

  it("the db-proof covers 'other' admitted and a non-manager refused", () => {
    const proof = read(PROOF);
    expect(proof).toMatch(/an 'other' organization's owner sees the subcontract need/);
    expect(proof).toMatch(/an 'other' organization offers \(organization kind\)/);
    expect(proof).toMatch(/a non-manager cannot offer for the 'other' organization/);
    expect(proof).toMatch(/a non-manager gets zero rows for the 'other' organization/);
  });
});

describe("rollback and proof", () => {
  it("drops v3 and restores the production offer body verbatim; touches no data", () => {
    expect(DOWN).toContain("drop function if exists public.list_open_needs_for_offer_v3(uuid);");
    expect(DOWN).toContain(OFFER_PROD);
    expect(DOWN).not.toMatch(/FUNCTION public\.list_open_needs_for_offer_v2\(/);
    expect(code(DOWN.replace(OFFER_PROD, ""))).not.toMatch(/\b(insert into|update public\.|delete from|alter table)\b/i);
  });

  it("the db-proof exists, refuses a non-local host and covers both items", () => {
    expect(existsSync(PROOF)).toBe(true);
    const proof = read(PROOF);
    expect(proof).toMatch(/refusing non-local host/);
    expect(proof).toMatch(/a fixture-labelled organization cannot offer on a real need/);
    expect(proof).toMatch(/a real organization still offers on a real need/);
    expect(proof).toMatch(/values outside the vocabularies read as NULL/);
  });
});

describe("the app reads v3 and shows the kind", () => {
  const svc = read(join(WEB, "lib/company/team-offer.ts"));
  const model = read(join(WEB, "lib/market/team-offer-model.ts"));
  const form = read(join(WEB, "components/app/team-demand-offer-form.tsx"));

  it("reads v3, then v2, then v1, each only while the newer one is missing", () => {
    expect(svc).toMatch(
      /readRows\("list_open_needs_for_offer_v3"[\s\S]*?if \(v3\.status !== "needs_migration"\) return v3;[\s\S]*?readRows\("list_open_needs_for_offer_v2"[\s\S]*?if \(v2\.status !== "needs_migration"\) return v2;[\s\S]*?readRows\("list_open_demand_for_team_offer_v1"/,
    );
  });

  it("the model takes the kind only from the closed vocabularies", () => {
    const parse = model.match(/export function parseOfferableDemand[\s\S]*?\n\}/)![0];
    expect(parse).toContain("oneOf(OPPORTUNITY_TYPES, raw.opportunity_type)");
    expect(parse).toContain("oneOf(TARGET_SUPPLIES, raw.target_supply)");
    expect(parse).toContain("oneOf(ENGAGEMENT_FORMS, raw.engagement_form)");
  });

  it("the form labels the kind with the existing structured-demand vocabulary", () => {
    expect(form).toContain('useTranslations("structuredDemand")');
    expect(form).toContain("tKind(`opportunityType.${d.opportunityType}`)");
  });
});
