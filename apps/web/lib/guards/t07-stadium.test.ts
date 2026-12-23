import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * TASK 07 slice 3 guard — STADIONAS honesty.
 *
 * The live project visualization may show ONLY real data or honest empty
 * states (handoff T07.3): real assignments on the field, real primary
 * professions as positions, a day pulse counted from RLS-readable journal
 * rows, F5 checklist roll-ups as document signals — and NO fake liveliness,
 * no decorative pulse pretending to be activity.
 */

const root = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const lib = read("lib/projects/stadium.ts");
const page = read("app/[locale]/dashboard/projects/[id]/page.tsx");
const mapComp = read("components/app/arena/project-map.tsx");

const LOCALES = ["en", "lt", "lv", "et", "nl", "de", "da", "no", "sv", "pl", "ru"];

describe("stadium read service is real-data-only", () => {
  it("composes the manager-gated operations read (no second gate system)", () => {
    expect(lib).toMatch(/getProjectOperations/);
    expect(lib).toMatch(/if \(!ops\) return null;/);
  });
  it("positions come from real primary worker_professions rows", () => {
    expect(lib).toMatch(/worker_professions/);
    expect(lib).toMatch(/\.eq\("is_primary", true\)/);
  });
  it("today's pulse counts only live RLS-readable journal rows", () => {
    expect(lib).toMatch(/journal_entries/);
    // "live" now means both lifecycle columns, through the shared rule —
    // the inline `deleted_at`-only filter this used to pin counted a
    // correction and the entry it replaced as two days of work.
    expect(lib).toMatch(/liveJournalEntriesOnly\(/);
    // Audit 2026-10-16 (C-3): "today" is the VIEWER's day (lm_tz), not the
    // server's UTC midnight — the same rule as the journal and planning.
    expect(lib).toMatch(/\.gte\("created_at", dayStart\)/);
    expect(lib).toMatch(/const \[supabase, dayStart\] = await Promise\.all\(\[createClient\(\), viewerDayStartIso\(\)\]\);/);
    expect(lib).toMatch(/dayStartInstantIso\(today\.todayIso, today\.timeZone\)/);
  });
  it("degrades to nulls/0 on error — never fabricates", () => {
    expect(lib).toMatch(/catch \{/);
    // A count that could not be read is null, never 0 (SEP-7, audit 2026-10-16).
    expect(lib).toMatch(/let entriesToday: number \| null = workerIds\.length > 0 \? null : 0;/);
    expect(lib).toMatch(/return !res\.error && typeof res\.count === "number" \? res\.count : null;/);
    expect(lib).toMatch(/return report\.applied \? report\.totals\.entries : null;/);
    expect(lib).toMatch(/entriesListed = inActiveOrganization && today !== null;/);
  });
});

describe("the stadium page shows real states with honest emptiness", () => {
  it("is role-aware: manager stadium, assigned-worker view, honest no-access (F11)", () => {
    expect(page).toMatch(/const managesProject = await callerManagesProject\(id\);/);
    expect(page).toMatch(/getWorkerProjectView/);
    expect(page).toMatch(/WorkerProjectPanel/);
    expect(page).toMatch(/stadium-not-authorized/);
  });
  it("today pulse renders the count ONLY when entries really exist", () => {
    expect(page).toMatch(/entriesToday > 0 \?/);
    expect(page).toMatch(/todayZero/);
  });
  it("an empty team is an invitation to the draft, not fake players", () => {
    expect(page).toMatch(/stadium-empty-team/);
    expect(page).toMatch(/emptyTeamCta/);
  });
  it("unknown positions say so; the needs model honestly does not exist yet", () => {
    expect(page).toMatch(/positionUnknown/);
    expect(page).toMatch(/positionsEmpty/);
  });
  it("no decorative liveliness — every signal is a real count", () => {
    expect(page).not.toMatch(/live-dot|signal-dot|ticker|map-drift/);
  });
  it("integrates the real confirm pulse and links the management arena", () => {
    expect(page).toMatch(/<ConfirmPulse \/>/);
    expect(page).toMatch(/stadium-open-operations/);
  });
});

describe("the MAP opens the stadium and keeps the arena door", () => {
  it("card body links the stadium; the pinned operations link remains", () => {
    expect(mapComp).toMatch(/project-stadium-link/);
    expect(mapComp).toMatch(/project-operations-link/);
  });
});

describe("stadium copy exists in all 10 locales", () => {
  it("key set present everywhere", () => {
    for (const locale of LOCALES) {
      const j = JSON.parse(read(`messages/${locale}.json`));
      const s = j.projectOps?.stadium;
      for (const k of [
        "eyebrow", "fieldCount", "todayCount", "todayZero", "fieldTitle",
        "positionUnknown", "emptyTeam", "emptyTeamCta", "positionsTitle",
        "positionsEmpty", "openOps",
      ]) {
        expect(s?.[k], `${locale} stadium.${k}`).toBeTruthy();
      }
    }
  });
});
