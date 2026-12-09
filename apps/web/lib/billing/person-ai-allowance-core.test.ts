import { describe, expect, it } from "vitest";
import { AI_TASK_TYPES } from "@/lib/ai/runtime/task-routing";
import type { PersonAddOnGrant } from "@/lib/commercial/plan-catalogue";
import {
  AI_PLUS_GRANT,
  PERSON_AI_ALLOWANCE,
  PERSON_METERED_AI_TASKS,
  PERSON_NEVER_METERED_AI_TASKS,
  assessPersonAiAllowance,
  isPersonMeteredAiTask,
  personMonthlyAllowanceCents,
  resolvePersonAiAllowanceFigures,
  sumPersonMeteredCents,
} from "./person-ai-allowance-core";

const FIGURES = { baseMonthlyCents: 50, plusExtraMonthlyCents: 450 };
const NONE = new Set<PersonAddOnGrant>();
const PLUS = new Set<PersonAddOnGrant>([AI_PLUS_GRANT]);

describe("per-person AI allowance meter (OI-197)", () => {
  it("every AI task is classified exactly once: metered (optional help) or never metered", () => {
    const metered = new Set<string>(PERSON_METERED_AI_TASKS);
    const never = new Set<string>(PERSON_NEVER_METERED_AI_TASKS);
    for (const t of AI_TASK_TYPES) {
      expect(metered.has(t) !== never.has(t), `task ${t} must be in exactly one list`).toBe(true);
    }
    expect(metered.size + never.size).toBe(AI_TASK_TYPES.length);
  });

  it("record-building and understanding tasks are never metered", () => {
    for (const t of ["extract_cv", "normalize_work_scope", "translate_message", "translate_vacancy"]) {
      expect(isPersonMeteredAiTask(t)).toBe(false);
    }
    expect(isPersonMeteredAiTask("explain_match")).toBe(true);
  });

  it("decided figures (2026-12-09): free base 50 cents, AI Plus +60 cents (110 total)", () => {
    expect(PERSON_AI_ALLOWANCE).toEqual({ baseMonthlyCents: 50, plusExtraMonthlyCents: 60 });
    const real = resolvePersonAiAllowanceFigures();
    expect(real).toEqual({ baseMonthlyCents: 50, plusExtraMonthlyCents: 60 });
    expect(personMonthlyAllowanceCents(real!, NONE)).toBe(50);
    expect(personMonthlyAllowanceCents(real!, PLUS)).toBe(110);
  });

  it("an open or invalid figure leaves the meter unconfigured", () => {
    expect(resolvePersonAiAllowanceFigures(FIGURES)).toEqual(FIGURES);
    expect(
      resolvePersonAiAllowanceFigures({ baseMonthlyCents: 50, plusExtraMonthlyCents: { status: "open", decision: "x" } }),
    ).toBeNull();
    expect(resolvePersonAiAllowanceFigures({ baseMonthlyCents: -1, plusExtraMonthlyCents: 1 })).toBeNull();
  });

  it("switch off: never enforced, always allowed (whatever the spend)", () => {
    const a = assessPersonAiAllowance({ personBillingActive: false, figures: FIGURES, grants: NONE, usedCents: 10_000 });
    expect(a).toMatchObject({ enforced: false, allowed: true, reason: "person_billing_disabled" });
  });

  it("figures open: counted but never a new limit", () => {
    const a = assessPersonAiAllowance({ personBillingActive: true, figures: null, grants: NONE, usedCents: 10_000 });
    expect(a).toMatchObject({ enforced: false, allowed: true, allowanceCents: null, reason: "unconfigured" });
  });

  it("AI Plus raises the person's monthly allowance", () => {
    expect(personMonthlyAllowanceCents(FIGURES, NONE)).toBe(50);
    expect(personMonthlyAllowanceCents(FIGURES, PLUS)).toBe(500);
    const base = assessPersonAiAllowance({ personBillingActive: true, figures: FIGURES, grants: NONE, usedCents: 60 });
    expect(base).toMatchObject({ enforced: true, allowed: false, allowanceCents: 50, remainingCents: 0, reason: "allowance_reached" });
    const plus = assessPersonAiAllowance({ personBillingActive: true, figures: FIGURES, grants: PLUS, usedCents: 60 });
    expect(plus).toMatchObject({ enforced: true, allowed: true, aiPlus: true, allowanceCents: 500, remainingCents: 440 });
  });

  it("an unreadable spend fails OPEN (never refuses a person on a ledger hiccup)", () => {
    const a = assessPersonAiAllowance({ personBillingActive: true, figures: FIGURES, grants: NONE, usedCents: null });
    expect(a).toMatchObject({ allowed: true, usedCents: null, remainingCents: null, reason: "spend_unreadable" });
  });

  it("sums only the person's own metered, non-rejected spend (org runs are the organization's)", () => {
    const cents = sumPersonMeteredCents([
      { cost: { actualCents: 10 }, status: "success", feature_code: "explain_match", organization_id: null },
      { cost: { estimatedCents: 5 }, status: "error", feature_code: "draft_follow_up", organization_id: null },
      { cost: { actualCents: 100 }, status: "rejected", feature_code: "explain_match", organization_id: null },
      { cost: { actualCents: 100 }, status: "success", feature_code: "explain_match", organization_id: "org-1" },
      { cost: { actualCents: 100 }, status: "success", feature_code: "extract_cv", organization_id: null },
      { cost: { actualCents: 100 }, status: "success", feature_code: "translate_message", organization_id: null },
      { cost: null, status: "success", feature_code: "explain_market_demand", organization_id: null },
    ]);
    expect(cents).toBe(15);
  });
});
