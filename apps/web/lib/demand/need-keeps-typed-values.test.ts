import { describe, expect, it, vi } from "vitest";

/**
 * NOTHING TYPED INTO A NEED IS LOST WITHOUT AN ANSWER (2026-12-22). A minimum
 * pay above the maximum cost the need its whole structured part on send, and
 * "save as draft" kept only the text, the place and the country.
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

import { EMPTY_ESTIMATE_INPUTS } from "@/lib/estimate/estimate";
import { sanitizeDemandDraftPayload } from "./demand-drafts";
import { submitDemandRequestCore, toDemandPrefill, type DemandFields } from "./demand-request";
import {
  EMPTY_ADVANCED_DEMAND_STATE,
  buildStructuredV2Input,
  firstWrongDemandField,
  storedV2ToFormState,
  type AdvancedDemandFormState,
} from "./structured-demand-form";
import { readStructuredDemandInput } from "./structured-demand-v2";

const state = (patch: Partial<AdvancedDemandFormState>): AdvancedDemandFormState => ({ ...EMPTY_ADVANCED_DEMAND_STATE, ...patch });

/** Figures and dates that contradict each other, and the cluster to correct. */
const CONTRADICTIONS: [string, Partial<AdvancedDemandFormState>, string][] = [
  ["pay from 205 to 105", { compMin: "205", compMax: "105" }, "compensation"],
  ["pay from 20,50 to 20,4", { compMin: "20,50", compMax: "20,4" }, "compensation"],
  ["a guaranteed base above the minimum", { compMin: "15", guaranteedBase: "16" }, "compensation"],
  ["a latest start before the earliest", { startEarliest: "2027-02-01", startLatest: "2027-01-01" }, "time"],
  ["an end before the start", { startEarliest: "2027-02-01", endDate: "2027-01-31" }, "time"],
  ["a year of five digits", { applicationDeadline: "20266-01-01" }, "time"],
];

describe("a need whose figures contradict each other", () => {
  it.each(CONTRADICTIONS)("%s: the form stops at it, and the server refuses before any write", async (_name, patch, section) => {
    expect(firstWrongDemandField(state(patch))).toBe(section);
    const rpc = vi.fn();
    const from = vi.fn();
    const send = (structuredV2: DemandFields["structuredV2"]) =>
      submitDemandRequestCore({ supabase: { rpc, from }, userId: "u" } as never, { organizationId: "o" }, "hire_workers", {
        description: "Two tilers",
        country: "LT",
        structuredV2,
      });
    expect(await send(buildStructuredV2Input(state(patch)))).toEqual({ ok: false, code: "invalid_details" });
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("equal limits and one side alone are fine", () => {
    for (const patch of [
      { compMin: "20,4", compMax: "20.40", guaranteedBase: "20,4" },
      { compMax: "20" },
      { guaranteedBase: "20", compMax: "10" },
      { startEarliest: "2027-02-01", startLatest: "2027-02-01", endDate: "2027-02-01" },
      { endDate: "2027-02-01" },
    ]) {
      expect(firstWrongDemandField(state(patch)), JSON.stringify(patch)).toBeNull();
      expect(readStructuredDemandInput(buildStructuredV2Input(state(patch))), JSON.stringify(patch)).toMatchObject({});
    }
  });

  it("nothing stated is not a refusal", () => {
    for (const nothing of [undefined, null, {}, { time: {} }]) expect(readStructuredDemandInput(nothing)).toBeNull();
    for (const wrong of ["pay", { pay: 5 }, { opportunity_type: "gig" }]) expect(readStructuredDemandInput(wrong)).toBe("refused");
  });
});

describe("a draft of a need", () => {
  const reopen = (payload: Record<string, unknown>) => {
    const res = toDemandPrefill({ id: "d", status: "draft", title: "Plytelininkai", payload: JSON.parse(JSON.stringify(payload)) });
    if (!res.found) throw new Error("no draft");
    return res;
  };
  const advanced = state({
    opportunityType: "project_work",
    startEarliest: "2027-02-01",
    hoursPerWeek: "40",
    shifts: ["day"],
    compMin: "20.40",
    compMax: "25",
    currency: "SEK",
    unit: "hour",
    deductions: [{ kind: "transport", amount: "5.50", period: "week" }],
    accommodationState: "offered",
    distanceKm: "2.5",
    languages: [{ lang: "lt", level: "B1", onePerTeam: true }],
    certificates: ["VCA"],
    responseDeadlineDays: "5",
  });
  const typed = {
    title: "Plytelininkai",
    capabilities: `${"Klijuoti plyteles. ".repeat(80)}Pabaiga.`,
    location: "Kaunas",
    skills: "plytelės",
    timing: "urgent",
    workType: "tiler",
    teamSize: "12",
    country: "SE",
    accommodation: "provided_paid",
    transport: "compensated",
    required_tools: ["scaffolding", "hand-tools"],
    structured_v2: { ...buildStructuredV2Input(advanced), team: { count: 3, per_team: 4 } },
    estimate: { ...EMPTY_ESTIMATE_INPUTS, rate: 20.4 },
    notes: "Skambinti po pietų",
  };

  it("hands back everything that was typed", () => {
    const res = reopen(sanitizeDemandDraftPayload("company_request", typed));
    expect(res.fields).toEqual({
      role: "Plytelininkai",
      description: typed.capabilities,
      location: "Kaunas",
      skills: "plytelės",
      urgency: "urgent",
      notes: "Skambinti po pietų",
      workType: "tiler",
      country: "SE",
      teamSize: 12,
      accommodation: "provided_paid",
      transport: "compensated",
      requiredTools: ["hand-tools", "scaffolding"],
    });
    expect(storedV2ToFormState(res.structuredV2)).toEqual(advanced);
    expect(res.structuredV2?.team).toEqual({ count: 3, per_team: 4 });
    // An estimate on the way: a rate, no hours yet.
    expect(res.estimate).toEqual(typed.estimate);
  });

  it("puts nothing into a field the person left empty", () => {
    const res = reopen(sanitizeDemandDraftPayload("company_request", { title: "x", capabilities: "Reikia 4 betonuotojų", timing: "this_week" }));
    expect(res.fields).toMatchObject({ skills: "", notes: "", urgency: "this_week", teamSize: null });
    expect(res.structuredV2).toBeNull();
    expect(res.estimate).toBeNull();
  });

  it("keeps words that have no field of their own in the notes", () => {
    const res = reopen({ capabilities: "x", timing: "2027-03; 3 months", languages: "lt, en", notes: "Skubu" });
    expect(res.fields).toMatchObject({ urgency: null, notes: "Skubu\n2027-03; 3 months\nlt, en" });
  });

  it("is not called saved without details it cannot store", () => {
    const structured_v2 = buildStructuredV2Input(state({ compMin: "205", compMax: "105" }));
    expect(() => sanitizeDemandDraftPayload("company_request", { ...typed, structured_v2 })).toThrow();
  });
});
