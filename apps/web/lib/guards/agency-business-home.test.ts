import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE AGENCY SEES ITS BUSINESS ON SIGN-IN (owner priority 2026-12-14).
 *
 * The agency home led with one "Offer workers" link and the generic doors; its
 * open client needs, its proposals' state and its money lived two screens away
 * (or nowhere). The home now carries the agency's business card. This guard
 * pins the parts that keep it honest:
 *
 *  - mounted on the agency home only, in its own Suspense boundary;
 *  - built from the EXISTING reads (bridge, placements, roster, finance) —
 *    no service key, no new RPC, no write in the read;
 *  - the one write is the existing `submitOfferAction`, behind a confirm step;
 *  - money comes only from the finance register, formatted by currency;
 *  - every locale carries every string, with the same placeholders.
 */
const WEB = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
const LOCALES = ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"] as const;

function flat(node: unknown, prefix = "", out: Record<string, string> = {}): Record<string, string> {
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) flat(v, prefix ? `${prefix}.${k}` : k, out);
  } else if (typeof node === "string") out[prefix] = node;
  return out;
}
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("the agency home shows the agency's business", () => {
  it("is mounted under the agency's primary, only for an agency, in its own boundary", () => {
    const screen = read("components/app/organization/company-model-screen.tsx");
    expect(screen).toMatch(/\{agency && !learnerInviteOrganizationId \? \(\s*<Suspense[\s\S]*?>\s*<AgencyBusinessCard \/>/);
    expect(screen.indexOf('data-primary="agency-offer"')).toBeLessThan(screen.indexOf("<AgencyBusinessCard />"));
  });

  it("reads only through the existing canonical reads, under the person's own session", () => {
    const reader = read("lib/agency/agency-business-read.ts");
    for (const fn of [
      "listAgencyConnections",
      "listSharedRequestsForAgency",
      "listAgencyOfferProgress",
      "listAgencyPlacements",
      "listActiveCompanyWorkers",
      "listMyFinanceRecords",
      "readActsAsAgency",
    ]) {
      expect(reader, fn).toContain(fn);
    }
    expect(reader).not.toMatch(/service[_-]?role|createAdminClient|\.rpc\(|\.insert\(|\.update\(|\.delete\(/i);
    const model = read("lib/agency/agency-business-model.ts");
    expect(model).not.toMatch(/from "@\/lib\/supabase|"server-only"/);
  });

  it("the one write is the existing offer action, prepared first and confirmed second", () => {
    const confirm = read("components/app/organization/agency-propose-confirm.tsx");
    expect(confirm).toContain('import { submitOfferAction, type BridgeActionState } from "@/lib/agency/bridge-actions"');
    expect(confirm).toMatch(/!prepared \?[\s\S]*type="button"[\s\S]*setPrepared\(true\)[\s\S]*<form action=\{action\}/);
    // The follow-up opens the existing, server-verified connection conversation.
    expect(confirm).toContain("<form action={openAgencyConnectionConversationAction}>");
    expect(read("components/app/organization/agency-business-card.tsx")).not.toMatch(/submitOfferAction|<form\b/);
  });

  it("states money only from the finance register, per currency", () => {
    const card = read("components/app/organization/agency-business-card.tsx");
    expect(card).toContain("formatMinor(c.earnedCents, c.currency, locale)");
    expect(card).not.toMatch(/toFixed|parseFloat|\/ ?100\b/);
    expect(read("lib/agency/agency-business-model.ts")).toMatch(/r\.recordType !== "invoice_issued" \|\| r\.companyId !== agencyCompanyId/);
  });

  it("every locale carries every string with the same placeholders", () => {
    const en = flat(JSON.parse(read("messages/en.json")).agencyBusiness);
    expect(Object.keys(en).length).toBeGreaterThan(40);
    for (const locale of LOCALES) {
      const tr = flat(JSON.parse(read(`messages/${locale}.json`)).agencyBusiness ?? {});
      expect(Object.keys(tr).sort(), locale).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(en)) {
        expect(tr[k]!.trim().length, `${locale} ${k}`).toBeGreaterThan(0);
        expect(placeholders(tr[k]!), `${locale} ${k}`).toEqual(placeholders(v));
      }
    }
  });

  it("is on the ONE map: the section links to it, and the map's demand layer draws the agency's shared needs", () => {
    const card = read("components/app/organization/agency-business-card.tsx");
    expect(card).toContain('map: "/dashboard/market-map"');
    expect(card).toContain("AGENCY_BUSINESS_HREFS.map");
    // The own-demand leg reads customer_requests under RLS with no profile
    // filter, so the agency-share SELECT policy puts shared needs on the map.
    const world = read("lib/market-map/world-read.ts");
    const leg = world.slice(world.indexOf('.from("customer_requests")'), world.indexOf('.limit(WORLD_ROW_LIMIT + 1);', world.indexOf('.from("customer_requests")')));
    expect(leg).toContain('.eq("status", "submitted")');
    // The organization is READ (each link names it), never filtered on.
    expect(leg.replace(/\.select\([^)]*\)/, "")).not.toMatch(/profile_id|organization_id/);
    expect(leg.match(/\.select\([^)]*\)/)?.[0]).not.toContain("profile_id");
    const policy = readFileSync(join(WEB, "..", "..", "supabase", "migrations", "20260928190000_agency_delegated_demand_and_placement_v1.sql"), "utf8");
    expect(policy).toMatch(/create policy customer_requests_select_agency_share on public\.customer_requests\s+for select to authenticated\s+using \(public\.agency_can_read_shared_request\(id\)\);/);
  });
});
