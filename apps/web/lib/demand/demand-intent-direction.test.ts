import { describe, expect, it, vi } from "vitest";

/**
 * OI-194 — THE DIRECTION OF A NEED IS NEVER GUESSED.
 *
 * `intent: "partner"` files a row as `agency_offer` (supply: an organization
 * OFFERING its own people, shown to employers). An MCP client read "partner"
 * as "looking for a partner / subcontractor" and sent subcontracting NEEDS
 * with it, together with `opportunity_type: "subcontract"` — a field only a
 * need carries. The canonical core (reached by the web form, the chat
 * executor and the MCP confirm alike) now refuses that contradiction BEFORE
 * any RPC, and nothing is written.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/company/employer-company-context", () => ({ requireEmployerCompany: async () => ({ ok: false }) }));
vi.mock("@/lib/billing/open-needs-gate", () => ({ gateOpenNeeds: async () => ({ allowed: true }) }));
vi.mock("@/lib/telemetry/actions", () => ({ recordTelemetryEvent: async () => undefined }));
vi.mock("@/lib/telemetry/server-locale", () => ({ serverEventLocale: async () => "en" }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: () => undefined }));
vi.mock("@/lib/demand/demand-written-language", () => ({ demandWrittenLanguage: async () => "en" }));
vi.mock("@/lib/scouting/auto-match", () => ({ runAutoMatchForDemand: async () => undefined }));

import { submitDemandRequestCore } from "./demand-request";
import { isIntentDirectionConflict, statedOpportunityType } from "./structured-demand-v2";
import { companyCreateDemandFields } from "@/lib/conversation/company-schemas";
import { supplyOfferFormSpec } from "@/lib/conversation/company-forms";

function fakeCaller() {
  const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: null }>>(
    async () => ({ data: "req-1", error: null }),
  );
  const update = vi.fn(() => ({ eq: () => ({ eq: async () => ({ error: null }) }) }));
  const from = vi.fn(() => ({ update }));
  const supabase = { rpc, from };
  return { caller: { supabase, userId: "u-1" } as never, rpc, update, from };
}
const EMPLOYER = { organizationId: "org-1" };
const NEED = {
  description: "Subcontractor crew for facade works, two teams of four",
  role: "Facade installer",
  country: "SE",
  teamSize: 8,
};

describe("OI-194: the canonical core refuses an offer that carries a demand-only field", () => {
  it.each(["subcontract", "employment", "project_work", "not-a-type"])(
    "partner + opportunity_type %j → intent_direction_conflict, no RPC, no write",
    async (opportunityType) => {
      const { caller, rpc, update, from } = fakeCaller();
      const r = await submitDemandRequestCore(caller, EMPLOYER, "partner", {
        ...NEED,
        structuredV2: { opportunity_type: opportunityType },
      });
      expect(r).toEqual({ ok: false, code: "intent_direction_conflict" });
      expect(rpc).not.toHaveBeenCalled();
      expect(from).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    },
  );

  it("partner WITHOUT an opportunity type still submits as an agency_offer", async () => {
    const { caller, rpc } = fakeCaller();
    const r = await submitDemandRequestCore(caller, EMPLOYER, "partner", {
      description: "We offer a crew of four welders",
      country: "SE",
      // Other structured facts of an offer stay allowed.
      structuredV2: { time: { start_earliest: "2027-01-10" } },
    });
    expect(r).toMatchObject({ ok: true, requestId: "req-1" });
    expect(rpc).toHaveBeenCalledWith(
      "submit_demand_request_v2",
      expect.objectContaining({ p_kind: "agency_offer" }),
    );
    const payload = rpc.mock.calls[0][1].p_payload as Record<string, unknown>;
    expect(payload.intent).toBe("partner");
    expect((payload.structured_v2 as Record<string, unknown> | undefined)?.opportunity_type).toBeUndefined();
  });

  it("hire_workers + subcontract still maps to company_request (demand) with the type kept", async () => {
    const { caller, rpc } = fakeCaller();
    const r = await submitDemandRequestCore(caller, EMPLOYER, "hire_workers", {
      ...NEED,
      structuredV2: { opportunity_type: "subcontract" },
    });
    expect(r).toMatchObject({ ok: true, requestId: "req-1" });
    const args = rpc.mock.calls[0][1];
    expect(args.p_kind).toBe("company_request");
    const payload = args.p_payload as Record<string, unknown>;
    expect(payload.intent).toBe("hire_workers");
    expect(payload.structured_v2).toMatchObject({ opportunity_type: "subcontract" });
  });
});

describe("OI-194: the direction rule itself", () => {
  it("only partner + a stated type conflicts; empty / null / absent is not stated", () => {
    expect(isIntentDirectionConflict("partner", "subcontract")).toBe(true);
    expect(isIntentDirectionConflict("partner", null)).toBe(false);
    expect(isIntentDirectionConflict("partner", undefined)).toBe(false);
    expect(isIntentDirectionConflict("partner", "  ")).toBe(false);
    expect(isIntentDirectionConflict("hire_workers", "subcontract")).toBe(false);
    expect(statedOpportunityType({ opportunity_type: "subcontract" })).toBe("subcontract");
    expect(statedOpportunityType(undefined)).toBeNull();
    expect(statedOpportunityType(["subcontract"])).toBeNull();
  });

  it("the intent field describes both directions for MCP clients", () => {
    const description = companyCreateDemandFields.shape.intent.description ?? "";
    expect(description).toContain("hire_workers (default) = this organization NEEDS people, a team or a subcontractor");
    expect(description).toContain("partner = this organization OFFERS its own people or teams");
    // The default is unchanged: an absent intent is a need.
    expect(companyCreateDemandFields.parse({ description: "abc" }).intent).toBe("hire_workers");
  });

  it("the chat offer form neither shows nor sends an opportunity type", () => {
    const spec = supplyOfferFormSpec();
    expect(spec.fields.map((f) => f.name)).not.toContain("opportunityType");
    const built = spec.build({ description: "We offer a crew", opportunityType: "subcontract" } as never) as Record<string, unknown>;
    expect(built.intent).toBe("partner");
    expect(built.opportunityType).toBeNull();
  });
});
