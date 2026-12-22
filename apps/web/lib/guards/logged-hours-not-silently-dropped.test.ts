import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { correctFragmentTime, entryTimeFragment } from "@/lib/journal/entry-time-fragment";
import { fragmentMetricRows, parseFragments } from "@/lib/journal/journal-write-core";
import { reviewUnconfirmedWorkTime } from "@/lib/journal/unconfirmed-work-time";
import { deriveEntryWorkTime } from "@/lib/journal/work-time";

/**
 * GUARD — the hours a worker wrote must never be discarded silently.
 *
 * Measured in production 2026-08-20 across the 26 live journal entries:
 * SIXTEEN stated hours in the worker's own words; FOUR reached a time metric;
 * FOURTEEN were lost, every one of them with not a single confirmed fragment.
 * Two entries in the entire database had ever had confirmed fragments.
 *
 * The cause was not parsing. The composer posts fragments only when their
 * status is `confirmed`, and the entry-level duration only when its status is
 * `confirmed` — so anything still `pending` was dropped while the entry saved
 * and looked successful. One real worker logged twelve entries in the correct
 * organization context and their August timesheet computed 0.00.
 *
 * The fix must never become "confirm it for them" (doctrine §7: inferred data
 * is not a human assertion). It must stay "refuse to lose it quietly".
 */

const APP = join(__dirname, "..", "..");
const COMPOSER = readFileSync(
  join(APP, "components/app/journal-entry-composer.tsx"),
  "utf8",
);
const MESSAGES = join(APP, "messages");
const LOCALES = ["en", "lt", "lv", "et", "pl", "ru", "de", "nl", "da", "no", "sv"];

describe("the save path refuses to drop reviewed-pending durations", () => {
  it("submit is blocked while a written duration is unreviewed", () => {
    expect(COMPOSER).toMatch(/if \(unconfirmedTime\.wouldSilentlyDiscard\) \{/);
    // It must RETURN — a warning that still saves is the same bug with a label.
    const at = COMPOSER.indexOf("if (unconfirmedTime.wouldSilentlyDiscard) {");
    const block = COMPOSER.slice(at, at + 400);
    expect(block).toContain("return;");
    expect(block).toContain("unconfirmedTimeBlocked");
  });

  it("the block sits BEFORE the request is built", () => {
    const guard = COMPOSER.indexOf("unconfirmedTime.wouldSilentlyDiscard");
    const build = COMPOSER.indexOf('fd.set("fragments_json"');
    expect(guard).toBeGreaterThan(-1);
    expect(build).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(build);
  });

  it("nothing auto-confirms on save — the worker still decides", () => {
    // `confirmAllPending` exists as a one-tap CONTROL. It must never be called
    // from the save path, which would manufacture assertions nobody made.
    const submitAt = COMPOSER.indexOf("async function submit() {");
    const submitEnd = COMPOSER.indexOf("\n  function ", submitAt);
    const submitBody = COMPOSER.slice(submitAt, submitEnd > 0 ? submitEnd : undefined);
    expect(submitBody).not.toContain("confirmAllPending(");
    // Clearing state AFTER a successful save is fine; promoting a pending
    // suggestion to `confirmed` inside the save path is not.
    expect(submitBody).not.toMatch(/status:\s*"confirmed"/);
    expect(submitBody).not.toMatch(/setTimeStatus\(\s*"confirmed"/);
  });

  it("a quick save that states a duration opens the review step first (full form = chat = quick-record)", () => {
    const submitAt = COMPOSER.indexOf("async function submit() {");
    const body = COMPOSER.slice(submitAt, COMPOSER.indexOf("\n  function ", submitAt));
    const at = body.indexOf('stage === "compose" && !editingEntry');
    expect(at).toBeGreaterThan(-1);
    const block = body.slice(at, at + 420);
    // the ONE recognizer (read through reviewTimeSuggestion, so a stated span
    // counts and a break does not — P0-A 2026-10-30), the existing review
    // step, and an early return
    expect(block).toContain("statedDurationCount(reviewedSuggestions(text))");
    const helperAt = COMPOSER.indexOf("function reviewedSuggestions(raw: string)");
    expect(helperAt).toBeGreaterThan(-1);
    const helper = COMPOSER.slice(helperAt, helperAt + 300);
    expect(helper).toContain("extractJournalSuggestions(raw)");
    expect(helper).toContain("reviewTimeSuggestion(raw,");
    expect(block).toContain("analyse(text);");
    expect(block).toContain("return;");
    // …and it sits before the request is built
    expect(at).toBeLessThan(body.indexOf('fd.set("fragments_json"'));
  });

  it("only work the worker confirmed or wrote themselves ships, never an unanswered reading", () => {
    // A fragment ships when confirmed; a pending one only for the worker's own
    // typed clarification of a phrase the parser could not read (with a
    // duration it is stopped before this point).
    expect(COMPOSER).toContain(
      '.filter((f) => f.status === "confirmed" || (f.status === "pending" && f.isUnknown && f.userLabel.trim() !== ""))',
    );
    // An edited value is the worker's own; `pending` and `discarded` are not.
    expect(COMPOSER).toContain('const stands = (s: SuggestionStatus) => s === "confirmed" || s === "edited";');
    for (const status of ["timeStatus", "qtyStatus", "siteStatus", "dirStatus", "institutionStatus", "topicStatus"]) {
      expect(COMPOSER, status).toContain(`stands(${status})`);
      expect(COMPOSER, status).not.toContain(`${status} === "confirmed"`);
    }
  });

  it("an edited time corrects the work item it was read from, or stops the save", () => {
    const items = [
      { timeValue: 4, timeUnit: "hours", source: "ai_extracted" },
      { timeValue: 3, timeUnit: "hours", source: "ai_extracted" },
    ];
    expect(correctFragmentTime(items, 4, { value: 5.5, unit: "hours" })).toEqual([
      { timeValue: 5.5, timeUnit: "hours", source: "worker_input" },
      items[1],
    ]);
    expect(correctFragmentTime(items, 6, { value: 5.5, unit: "hours" })).toBeNull();
    expect(correctFragmentTime(items, null, { value: 5.5, unit: "hours" })).toBeNull();
    expect(COMPOSER).toMatch(
      /savesQty && fragmentsCarryTime && !corrected\) \{\s+setError\(t\("unconfirmedTimeBlocked", \{ count: 1 \}\)\);/,
    );
  });

  it("hours beside a measured quantity are kept as the entry's own work item, counted once", () => {
    const text = "Klijavau plyteles 8 val., 20 m2\nantra eilutė";
    const fragments = parseFragments(JSON.stringify([entryTimeFragment(text, 7.5, "hours")]));
    expect(fragmentMetricRows(fragments).map((r) => r.metric_slug)).toEqual(["parsed_fragment", "fragment_time"]);
    const day = deriveEntryWorkTime({
      entryId: "e",
      createdAt: "2026-12-01T10:00:00Z",
      originalText: text,
      metrics: [
        ...fragmentMetricRows(fragments),
        { metric_slug: "quantity", value_numeric: 20, unit_slug: "square_meters", source: "worker_input" },
      ],
    } as never);
    expect(day.totalHours).toBe(7.5);
    expect(day.conflict).toBeNull();
    expect(day.lines[0]!.title).toBe("Klijavau plyteles 8 val., 20 m2");
  });

  it("the message exists in all 11 locales and names the count", () => {
    for (const loc of LOCALES) {
      const raw = JSON.parse(
        readFileSync(join(MESSAGES, loc, "journal.json"), "utf8"),
      ) as Record<string, Record<string, string>>;
      const node = raw.journal ?? (raw as unknown as Record<string, string>);
      const msg = (node as Record<string, string>).unconfirmedTimeBlocked;
      expect(msg, `${loc} unconfirmedTimeBlocked`).toBeTruthy();
      expect(msg, `${loc} must name the count`).toMatch(/\{count[,}]/);
      expect(msg, `${loc} must not be a placeholder`).not.toMatch(/^\[EN\]/);
    }
  });
});

describe("the rule itself", () => {
  it("blocks on a pending duration, and only on a REAL one", () => {
    expect(
      reviewUnconfirmedWorkTime({
        fragments: [{ status: "pending", timeValue: 6.5 }],
        entryTimeStatus: "confirmed",
        entryTimeValue: "",
      }).wouldSilentlyDiscard,
    ).toBe(true);
    // A pending fragment the pipeline could not time is not a lost duration.
    expect(
      reviewUnconfirmedWorkTime({
        fragments: [{ status: "pending", timeValue: null }],
        entryTimeStatus: "confirmed",
        entryTimeValue: "",
      }).wouldSilentlyDiscard,
    ).toBe(false);
  });

  it("DISCARD stays a real answer — deciding to drop is not a defect", () => {
    expect(
      reviewUnconfirmedWorkTime({
        fragments: [{ status: "discarded", timeValue: 8 }],
        entryTimeStatus: "discarded",
        entryTimeValue: "9",
      }).wouldSilentlyDiscard,
    ).toBe(false);
  });
});
