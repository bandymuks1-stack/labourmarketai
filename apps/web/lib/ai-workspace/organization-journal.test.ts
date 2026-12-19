import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { JournalWindowEntryRow } from "@/lib/journal/journal-window-report";

/**
 * "Kiek valandų komanda dirbo šią savaitę?" in a company space — BEHAVIOUR
 * tests of `runOrganizationJournal` over the REAL roll-up and the REAL
 * catalogues (FN-3.43, owner walk 2026-12-19).
 *
 * The answer said "the team recorded 0 h (45 entries …); manager-confirmed
 * 0 h" and "— Name: 0 h (5 entries)" for entries nobody had timed, and
 * dropped work recorded in days. Every figure below is the roll-up's own:
 * the rows go through `rollUpJournalWindow`, nothing is stubbed in between.
 */

const state = vi.hoisted(() => ({ locale: "lt", report: null as unknown }));

vi.mock("next-intl/server", () => ({
  getLocale: vi.fn(async () => state.locale),
  getTranslations: vi.fn(async (namespace: string) => {
    const { createTranslator } = await import("next-intl");
    return createTranslator({
      locale: state.locale,
      messages: JSON.parse(readFileSync(`messages/${state.locale}.json`, "utf8")),
      namespace: namespace as never,
      onError: (e) => {
        throw e;
      },
    });
  }),
}));

vi.mock("@/lib/journal/journal-window-report", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/journal/journal-window-report")>()),
  getJournalWindowReport: vi.fn(async () => state.report),
}));

vi.mock("@/lib/journal/work-intelligence-read", () => ({
  loadOwnWorkIntelligence: async () => null,
  loadOwnPrimaryProfessionSlug: async () => null,
}));

vi.mock("@/lib/planning/planning", () => ({
  getPlanning: async () => ({ status: "unavailable" }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));

vi.mock("@/lib/marketplace/worker-opportunities", () => ({
  loadWorkerOpportunityBoard: async () => {
    throw new Error("board not read");
  },
}));

const { rollUpJournalWindow, getJournalWindowReport } = await import("@/lib/journal/journal-window-report");
const { runOrganizationJournal } = await import("./workflows");

const TODAY = "2026-09-11";
const NAMES = { ona: "Ona", jonas: "Jonas" } as const;
type Metric = NonNullable<JournalWindowEntryRow["journal_entry_metrics"]>[number];
type Amount = { readonly hours: number } | { readonly days: number } | null;

let seq = 0;
/** One journal entry: hours, days, or no stated duration at all. */
function entry(who: keyof typeof NAMES, day: string, amount: Amount, approved = false): JournalWindowEntryRow {
  seq += 1;
  const metrics: Metric[] =
    amount === null
      ? []
      : [
          { metric_slug: "work_date", value_text: day, value_numeric: null, unit_slug: null, source: "worker_input" },
          "hours" in amount
            ? { metric_slug: "quantity", value_text: null, value_numeric: amount.hours, unit_slug: "hours", source: "worker_input" }
            : { metric_slug: "quantity", value_text: null, value_numeric: amount.days, unit_slug: "days", source: "worker_input" },
        ];
  return {
    id: `e${seq}`,
    worker_id: `worker-${who}`,
    created_at: `${day}T08:00:00.000Z`,
    engagement_context_id: "ctx-1",
    workers: { display_name: NAMES[who], profiles: null },
    journal_entry_confirmations: approved
      ? [{ confirmation_scope: { decision: "approved" }, created_at: `${day}T12:00:00.000Z`, confirmer_role: "manager" }]
      : [],
    journal_entry_metrics: metrics,
  };
}

/** The answer for these rows, in this locale: the rows through the real roll-up. */
async function answer(locale: string, rows: readonly JournalWindowEntryRow[]): Promise<string[]> {
  state.locale = locale;
  state.report = {
    applied: true,
    window: { key: "week", startIso: "2026-09-05", endIso: TODAY },
    ...rollUpJournalWindow(rows, { workTime: true, todayIso: TODAY }),
    organizationLedger: null,
  };
  const result = await runOrganizationJournal();
  if (result.kind !== "answer") throw new Error(`not an answer: ${result.kind}`);
  return result.text.split("\n");
}

const UNTIMED_ONLY = () => [
  entry("ona", "2026-09-08", null, true),
  entry("ona", "2026-09-09", null),
  entry("ona", "2026-09-10", null),
  entry("jonas", "2026-09-09", null),
  entry("jonas", "2026-09-10", null),
];
const MIXED = () => [
  entry("ona", "2026-09-08", { hours: 8 }, true),
  entry("ona", "2026-09-09", { hours: 4.5 }),
  entry("ona", "2026-09-10", null),
  entry("jonas", "2026-09-09", null),
  entry("jonas", "2026-09-10", null, true),
];
const DAYS = () => [
  entry("ona", "2026-09-08", { hours: 8 }),
  entry("ona", "2026-09-09", { days: 2 }),
  entry("jonas", "2026-09-09", { days: 1 }),
  entry("jonas", "2026-09-10", { days: 2 }),
];
const DAYS_AND_UNTIMED = () => [entry("jonas", "2026-09-09", null), entry("jonas", "2026-09-10", { days: 2 })];
const TIMED = () => [entry("ona", "2026-09-08", { hours: 8 }, true), entry("ona", "2026-09-09", { hours: 4 })];

beforeEach(() => {
  seq = 0;
});

describe("the organization's journal answer: work nobody timed is not zero hours", () => {
  it("asks the reports page's own read, with work time", async () => {
    await answer("lt", TIMED());
    expect(getJournalWindowReport).toHaveBeenLastCalledWith("week", undefined, { workTime: true });
  });

  it("only entries without a duration: entries are said, no hours figure, confirmed entries instead of confirmed hours", async () => {
    expect(await answer("lt", UNTIMED_ONLY())).toEqual([
      "Per 7 dienas komanda užfiksavo 5 įrašus (žmonių: 2); vadovo patvirtinta įrašų: 1; laukia peržiūros įrašų: 4. 5 įrašai šiame lange neturi trukmės – jie suskaičiuoti, bet ne valandomis.",
      "— Jonas: 2 įrašai be trukmės",
      "— Ona: 3 įrašai be trukmės",
    ]);
    expect(await answer("en", UNTIMED_ONLY())).toEqual([
      "Over 7 days the team recorded 5 entries (people: 2); manager-confirmed entries: 1; entries awaiting review: 4. 5 entries in this window record no duration — they are counted, not timed.",
      "— Jonas: 2 entries without a duration",
      "— Ona: 3 entries without a duration",
    ]);
  });

  it("only entries without a duration: no zero figure in any catalogue that carries the answer", async () => {
    for (const locale of ["lt", "en", "ru", "nl", "de", "pl", "sv", "da", "uk"]) {
      const lines = await answer(locale, UNTIMED_ONLY());
      expect(lines).toHaveLength(3);
      // 5 entries, 2 people, 1 confirmed, 4 awaiting, 3 and 2 per member: no 0.
      expect(lines.join("\n"), locale).not.toMatch(/(^|\D)0(\D|$)/);
    }
  });

  it("mixed: the stated hours stay, the entries without a duration are named beside them", async () => {
    expect(await answer("lt", MIXED())).toEqual([
      "Per 7 dienas komanda užfiksavo 12,5 val. (5 įrašai, žmonių: 2); vadovo patvirtinta 8 val.; laukia peržiūros įrašų: 3. 3 įrašai šiame lange neturi trukmės – jie suskaičiuoti, bet ne valandomis.",
      "— Ona: 12,5 val. (3 įr.) · 1 įrašas be trukmės",
      "— Jonas: 2 įrašai be trukmės",
    ]);
    expect(await answer("en", MIXED())).toEqual([
      "Over 7 days the team recorded 12.5 h (5 entries, people: 2); manager-confirmed 8 h; entries awaiting review: 3. 3 entries in this window record no duration — they are counted, not timed.",
      "— Ona: 12.5 h (3 entries) · 1 entry without a duration",
      "— Jonas: 2 entries without a duration",
    ]);
  });

  it("days: work recorded in days is said in days, for the team and per member, never as hours", async () => {
    expect(await answer("lt", DAYS())).toEqual([
      "Per 7 dienas komanda užfiksavo 8 val. (4 įrašai, žmonių: 2); vadovo patvirtinta 0 val.; laukia peržiūros įrašų: 4. Dar 5 d. užfiksuota dienomis — į valandas neverčiama.",
      "— Ona: 8 val. (2 įr.) + 2 d. užfiksuota dienomis",
      "— Jonas: 0 val. (2 įr.) + 3 d. užfiksuota dienomis",
    ]);
    expect(await answer("en", DAYS())).toEqual([
      "Over 7 days the team recorded 8 h (4 entries, people: 2); manager-confirmed 0 h; entries awaiting review: 4. A further 5 d recorded in days — not converted to hours.",
      "— Ona: 8 h (2 entries) + 2 d recorded in days",
      "— Jonas: 0 h (2 entries) + 3 d recorded in days",
    ]);
  });

  it("days beside entries without a duration, no hours anywhere: both are said, no hours figure", async () => {
    expect(await answer("lt", DAYS_AND_UNTIMED())).toEqual([
      "Per 7 dienas komanda užfiksavo 2 įrašus (žmonių: 1); vadovo patvirtinta įrašų: 0; laukia peržiūros įrašų: 2. Dar 2 d. užfiksuota dienomis — į valandas neverčiama. 1 įrašas šiame lange neturi trukmės – jis suskaičiuotas, bet ne valandomis.",
      "— Jonas: 1 įrašas be trukmės + 2 d. užfiksuota dienomis",
    ]);
    expect(await answer("en", DAYS_AND_UNTIMED())).toEqual([
      "Over 7 days the team recorded 2 entries (people: 1); manager-confirmed entries: 0; entries awaiting review: 2. A further 2 d recorded in days — not converted to hours. 1 entry in this window records no duration — it is counted, not timed.",
      "— Jonas: 1 entry without a duration + 2 d recorded in days",
    ]);
  });

  it("none: an empty window and a fully timed one read exactly as before", async () => {
    expect(await answer("lt", [])).toEqual(["Per 7 dienas komandos darbo žurnale įrašų nėra."]);
    expect(await answer("en", [])).toEqual(["Over 7 days there are no entries in the team's work journal."]);
    expect(await answer("lt", TIMED())).toEqual([
      "Per 7 dienas komanda užfiksavo 12 val. (2 įrašai, žmonių: 1); vadovo patvirtinta 8 val.; laukia peržiūros įrašų: 1.",
      "— Ona: 12 val. (2 įr.)",
    ]);
    expect(await answer("en", TIMED())).toEqual([
      "Over 7 days the team recorded 12 h (2 entries, people: 1); manager-confirmed 8 h; entries awaiting review: 1.",
      "— Ona: 12 h (2 entries)",
    ]);
  });
});
