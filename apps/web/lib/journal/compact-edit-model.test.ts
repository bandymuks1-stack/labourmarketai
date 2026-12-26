import { describe, expect, it } from "vitest";
import {
  buildCompactSaveFields,
  compactStateFingerprint,
  computeTotalTime,
  deriveCompactRows,
  type CompactActivityRow,
  type CompactSaveInput,
} from "./compact-edit-model";
import type { JournalEditingEntry } from "./edit-entry";

/**
 * Journal compact edit UX (P0) — the pure model behind the compact editor.
 * Pins:
 *   • rows derive from the entry's PERSISTED state (fragments + links),
 *     each activity keeping ITS OWN time;
 *   • the ONE batch-save field map re-submits untouched state unchanged and
 *     ships per-row times as index-paired fragments;
 *   • removed linked-skill rows ride the rejected-slugs lane;
 *   • no payload anywhere can carry fake verification.
 */

const baseEntry: JournalEditingEntry = {
  id: "e1",
  originalText: "1 val vairavau, 3 val kasoje",
  engagementContextId: null,
  workDate: "2026-07-01",
  time: null,
  quantity: null,
  workDirectionSlug: null,
  siteName: null,
  institutionName: null,
  topic: null,
  skillSlugs: [],
  activities: [],
  moduleFields: {},
};

const skills = [
  { slug: "driving", name: "Vairavimas" },
  { slug: "tiling", name: "Plytelių klojimas" },
];

describe("deriveCompactRows", () => {
  it("one row per persisted fragment, each with its OWN time", () => {
    const { rows } = deriveCompactRows(
      {
        ...baseEntry,
        activities: [
          {
            index: 1,
            rawPhrase: "1 val vairavau",
            activityLabel: "vairavimas",
            time: { value: 1, unitSlug: "hours" },
            userLabel: null,
            source: null,
          },
          {
            index: 2,
            rawPhrase: "3 val kasoje",
            activityLabel: "kasininko darbas",
            time: { value: 3, unitSlug: "hours" },
            userLabel: null,
            source: null,
          },
        ],
      },
      skills,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].label).toBe("vairavimas");
    expect(rows[0].timeValue).toBe("1");
    expect(rows[1].label).toBe("kasininko darbas");
    expect(rows[1].timeValue).toBe("3");
  });

  it("adds linked skills as rows and merges same-label links into fragments", () => {
    const { rows } = deriveCompactRows(
      {
        ...baseEntry,
        skillSlugs: ["driving", "tiling"],
        activities: [
          {
            index: 1,
            rawPhrase: "klojau",
            activityLabel: "Plytelių klojimas",
            time: { value: 2, unitSlug: "hours" },
            userLabel: null,
            source: null,
          },
        ],
      },
      skills,
    );
    // tiling merged into the fragment row; driving got its own row.
    expect(rows).toHaveLength(2);
    expect(rows[0].skillSlug).toBe("tiling");
    expect(rows[0].timeValue).toBe("2");
    expect(rows[1].skillSlug).toBe("driving");
    expect(rows[1].label).toBe("Vairavimas");
    expect(rows[1].timeValue).toBe("");
  });

  it("a reloaded taxonomy selection keeps slug + human name on ONE row (P1-A)", () => {
    // After save, `fragment_activity` stores the SLUG and the durable
    // journal_entry_skills link exists — reload must reunite them into one
    // row with the slug preserved and the human name displayed.
    const { rows } = deriveCompactRows(
      {
        ...baseEntry,
        skillSlugs: ["driving"],
        activities: [
          {
            index: 1,
            rawPhrase: "Vairavimas",
            activityLabel: "driving",
            time: { value: 2, unitSlug: "hours" },
            userLabel: null,
            source: null,
          },
        ],
      },
      skills,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].skillSlug).toBe("driving");
    expect(rows[0].label).toBe("Vairavimas");
    expect(rows[0].timeValue).toBe("2");
  });

  it("global entry time surfaces as looseTime ONLY when no row has its own", () => {
    const withGlobal = deriveCompactRows(
      { ...baseEntry, time: { value: 6, unitSlug: "hours" } },
      skills,
    );
    expect(withGlobal.looseTime).toEqual({ value: 6, unitSlug: "hours" });

    const withRowTimes = deriveCompactRows(
      {
        ...baseEntry,
        time: { value: 6, unitSlug: "hours" },
        activities: [
          {
            index: 1,
            rawPhrase: "a",
            activityLabel: "a",
            time: { value: 6, unitSlug: "hours" },
            userLabel: null,
            source: null,
          },
        ],
      },
      skills,
    );
    expect(withRowTimes.looseTime).toBeNull();
  });

  it("uses the worker clarification label for unknown fragments", () => {
    const { rows } = deriveCompactRows(
      {
        ...baseEntry,
        activities: [
          {
            index: 1,
            rawPhrase: "2 val prie stendo",
            activityLabel: null,
            time: { value: 2, unitSlug: "hours" },
            userLabel: "stendo montavimas",
            source: null,
          },
        ],
      },
      skills,
    );
    expect(rows[0].label).toBe("stendo montavimas");
  });
});

describe("computeTotalTime", () => {
  it("sums mixed units to whole hours when they divide evenly", () => {
    expect(
      computeTotalTime([
        { timeValue: "1", timeUnit: "hours" },
        { timeValue: "120", timeUnit: "minutes" },
      ]),
    ).toEqual({ value: 3, unitSlug: "hours" });
  });
  it("keeps minutes when the total is not whole hours", () => {
    expect(
      computeTotalTime([
        { timeValue: "1", timeUnit: "hours" },
        { timeValue: "20", timeUnit: "minutes" },
      ]),
    ).toEqual({ value: 80, unitSlug: "minutes" });
  });
  it("null when no row has a time", () => {
    expect(computeTotalTime([{ timeValue: "", timeUnit: "hours" }])).toBeNull();
  });
});

function input(overrides: Partial<CompactSaveInput>): CompactSaveInput {
  return {
    text: "tekstas",
    workDate: "2026-07-01",
    engagementContextId: "",
    rows: [],
    removedSkillSlugs: [],
    looseTimeValue: "",
    looseTimeUnit: "hours",
    quantityValue: "",
    quantityUnit: "square_meters",
    directionSlug: "",
    siteName: "",
    institutionName: "",
    topic: "",
    moduleFields: {},
    ...overrides,
  };
}

describe("archetype module fields (owner §12)", () => {
  it("ships non-empty module values as ONE json field, trimmed", () => {
    const fields = buildCompactSaveFields(
      input({
        moduleFields: {
          supervision_level: "  meistras Jonas, šalia visą dieną ",
          learning_outcome: "",
        },
      }),
    );
    expect(JSON.parse(fields.module_metrics_json!)).toEqual({
      supervision_level: "meistras Jonas, šalia visą dieną",
    });
  });
  it("omits the field entirely when every value is empty", () => {
    const fields = buildCompactSaveFields(
      input({ moduleFields: { supervision_level: "   " } }),
    );
    expect("module_metrics_json" in fields).toBe(false);
  });
  it("a changed module value makes the edit dirty; an untouched preload does not", () => {
    const base = input({ moduleFields: { crew: "3 žmonės" } });
    expect(compactStateFingerprint(base)).toBe(
      compactStateFingerprint(input({ moduleFields: { crew: "3 žmonės" } })),
    );
    expect(compactStateFingerprint(base)).not.toBe(
      compactStateFingerprint(input({ moduleFields: { crew: "4 žmonės" } })),
    );
  });
});

function row(overrides: Partial<CompactActivityRow>): CompactActivityRow {
  return {
    key: "k",
    label: "vairavimas",
    skillSlug: null,
    rawPhrase: null,
    timeValue: "",
    timeUnit: "hours",
    origin: "persisted",
    ...overrides,
  };
}

describe("buildCompactSaveFields — the ONE batch save payload", () => {
  it("several activities keep their OWN times as paired fragment entries", () => {
    const fields = buildCompactSaveFields(
      input({
        rows: [
          row({ key: "a", label: "vairavimas", timeValue: "1", timeUnit: "hours" }),
          row({
            key: "b",
            label: "kasininko darbas",
            timeValue: "30",
            timeUnit: "minutes",
          }),
        ],
      }),
    );
    const fragments = JSON.parse(fields.fragments_json) as Array<{
      rawPhrase: string;
      timeValue: number | null;
      timeUnit: string | null;
      activityLabel: string;
    }>;
    expect(fragments).toHaveLength(2);
    expect(fragments[0]).toMatchObject({
      activityLabel: "vairavimas",
      timeValue: 1,
      timeUnit: "hours",
    });
    expect(fragments[1]).toMatchObject({
      activityLabel: "kasininko darbas",
      timeValue: 30,
      timeUnit: "minutes",
    });
    // The entry-level quantity metric stays the honest total of the rows.
    expect(fields.quantity).toBe("90");
    expect(fields.unit_slug).toBe("minutes");
  });

  it("an added skill lands in the payload (fragments_json)", () => {
    const fields = buildCompactSaveFields(
      input({
        rows: [row({ key: "new", label: "Suvirinimas", origin: "added" })],
      }),
    );
    expect(fields.fragments_json).toContain("Suvirinimas");
  });

  it("a removed linked skill ships via rejected_slugs_json", () => {
    const fields = buildCompactSaveFields(
      input({ removedSkillSlugs: ["tiling", "tiling"] }),
    );
    expect(JSON.parse(fields.rejected_slugs_json)).toEqual(["tiling"]);
  });

  it("a taxonomy-selected row keeps ITS slug as the fragment activitySlug (P1-A)", () => {
    const fields = buildCompactSaveFields(
      input({
        rows: [
          row({
            key: "tax",
            label: "Suvirinimas",
            skillSlug: "welding",
            origin: "added",
          }),
          row({ key: "free", label: "kita veikla", origin: "added" }),
        ],
      }),
    );
    const fragments = JSON.parse(fields.fragments_json) as Array<{
      activitySlug: string | null;
      activityLabel: string;
      selected: boolean;
    }>;
    // The slug rides the EXACT row it belongs to — never every row, never null.
    expect(fragments[0].activitySlug).toBe("welding");
    expect(fragments[0].activityLabel).toBe("Suvirinimas");
    // Only EXPLICIT selections carry the selected flag the server links on.
    expect(fragments[0].selected).toBe(true);
    // A free-text row stays an honest label — no fabricated taxonomy claim.
    expect(fragments[1].activitySlug).toBeNull();
    expect(fragments[1].selected).toBe(false);
  });

  it("the durable link merges into the SLUG-labelled row, not a same-named free-text row", () => {
    const { rows } = deriveCompactRows(
      {
        ...baseEntry,
        skillSlugs: ["driving"],
        activities: [
          // Free-text row that coincidentally spells the skill's display name.
          {
            index: 1,
            rawPhrase: "Vairavimas",
            activityLabel: "Vairavimas",
            time: null,
            userLabel: null,
            source: null,
          },
          // The actual saved taxonomy selection (fragment_activity = slug).
          {
            index: 2,
            rawPhrase: "vežiau krovinį",
            activityLabel: "driving",
            time: { value: 2, unitSlug: "hours" },
            userLabel: null,
            source: null,
          },
        ],
      },
      skills,
    );
    expect(rows).toHaveLength(2);
    // The slug-labelled fragment won the link; the free-text row kept its lane.
    expect(rows[1].skillSlug).toBe("driving");
    expect(rows[1].label).toBe("Vairavimas");
    expect(rows[0].skillSlug).toBeNull();
  });

  it("a slug removed then re-added in the same session is NOT rejected (P1-A)", () => {
    const fields = buildCompactSaveFields(
      input({
        rows: [row({ key: "re", label: "Vairavimas", skillSlug: "driving" })],
        removedSkillSlugs: ["driving", "tiling"],
      }),
    );
    // The row present in the save wins over the earlier removal.
    expect(JSON.parse(fields.rejected_slugs_json)).toEqual(["tiling"]);
  });

  it("text-only edit re-submits untouched metrics unchanged", () => {
    const fields = buildCompactSaveFields(
      input({
        text: "naujas tekstas",
        looseTimeValue: "6",
        looseTimeUnit: "hours",
        directionSlug: "tiler",
        siteName: "Vilnius",
        institutionName: "VDU",
        topic: "renovacija",
      }),
    );
    expect(fields).toMatchObject({
      notes: "naujas tekstas",
      work_date: "2026-07-01",
      quantity: "6",
      unit_slug: "hours",
      work_direction: "tiler",
      site_name: "Vilnius",
      institution_name: "VDU",
      topic: "renovacija",
    });
  });

  it("the entry's time beside a quantity is kept as its own fragment", () => {
    const fields = buildCompactSaveFields(
      input({ text: "Klijavau plyteles", looseTimeValue: "7,5", quantityValue: "20", quantityUnit: "square_meters", rows: [] }),
    );
    expect(fields).toMatchObject({ quantity: "20", unit_slug: "square_meters" });
    expect(JSON.parse(fields.fragments_json)).toMatchObject([
      { rawPhrase: "Klijavau plyteles", timeValue: 7.5, timeUnit: "hours", activityLabel: null },
    ]);
  });

  it("an explicit non-time quantity wins the quantity metric slot", () => {
    const fields = buildCompactSaveFields(
      input({
        quantityValue: "12",
        quantityUnit: "square_meters",
        rows: [row({ timeValue: "2", timeUnit: "hours" })],
      }),
    );
    expect(fields.quantity).toBe("12");
    expect(fields.unit_slug).toBe("square_meters");
    // Row time still persists per-activity via fragments_json.
    expect(JSON.parse(fields.fragments_json)[0].timeValue).toBe(2);
  });

  it("unit change flows into the payload", () => {
    const fields = buildCompactSaveFields(
      input({ rows: [row({ timeValue: "90", timeUnit: "minutes" })] }),
    );
    expect(JSON.parse(fields.fragments_json)[0].timeUnit).toBe("minutes");
  });

  it("removing a time clears it from the row's fragment entry", () => {
    const fields = buildCompactSaveFields(
      input({ rows: [row({ timeValue: "" })] }),
    );
    expect(JSON.parse(fields.fragments_json)[0].timeValue).toBeNull();
    expect(fields.quantity).toBeUndefined();
  });

  it("never emits verification fields anywhere", () => {
    const fields = buildCompactSaveFields(
      input({
        rows: [row({ timeValue: "2" }), row({ key: "b", origin: "added" })],
        removedSkillSlugs: ["x"],
      }),
    );
    const s = JSON.stringify(fields);
    expect(s).not.toMatch(/verified/i);
    expect(s).not.toMatch(/manager_confirmed/i);
  });

  it("re-sends the entry's engagement so an edit never reassigns the org", () => {
    const fields = buildCompactSaveFields(
      input({ engagementContextId: "eng-agency-b" }),
    );
    expect(fields.engagement_context_id).toBe("eng-agency-b");
  });

  it("omits engagement only when there is none (legacy entry)", () => {
    const fields = buildCompactSaveFields(input({ engagementContextId: "" }));
    expect(fields.engagement_context_id).toBeUndefined();
  });
});

describe("compactStateFingerprint — dirty detection", () => {
  it("changing the engagement flips the fingerprint (dirty)", () => {
    expect(
      compactStateFingerprint(input({ engagementContextId: "a" })),
    ).not.toBe(compactStateFingerprint(input({ engagementContextId: "b" })));
  });
  it("identical state → identical fingerprint (cancel changes nothing)", () => {
    expect(compactStateFingerprint(input({}))).toBe(
      compactStateFingerprint(input({})),
    );
  });
  it("a row time change flips the fingerprint", () => {
    expect(
      compactStateFingerprint(input({ rows: [row({ timeValue: "2" })] })),
    ).not.toBe(compactStateFingerprint(input({ rows: [row({})] })));
  });
});

describe("provenance survives a re-save (#1689, observed 2026-09-12)", () => {
  const entry: JournalEditingEntry = {
    ...baseEntry,
    activities: [
      {
        index: 1,
        rawPhrase: "5 val. programavau",
        activityLabel: "programavimas",
        time: { value: 5, unitSlug: "hours" },
        userLabel: null,
        source: "ai_extracted",
      },
      {
        index: 2,
        rawPhrase: "2 val. testavau",
        activityLabel: "testavimas",
        time: { value: 2, unitSlug: "hours" },
        userLabel: null,
        source: "worker_input",
      },
      {
        index: 3,
        rawPhrase: "1 val. susirinkimas",
        activityLabel: "susirinkimas",
        time: { value: 1, unitSlug: "hours" },
        userLabel: null,
        source: null,
      },
    ],
  };

  it("derived rows carry the persisted provenance and a fingerprint of what was persisted", () => {
    const { rows } = deriveCompactRows(entry, skills);
    expect(rows.map((r) => [r.source, r.persistedFingerprint])).toEqual([
      ["ai_extracted", "programavimas|5|hours"],
      ["worker_input", "testavimas|2|hours"],
      [null, "susirinkimas|1|hours"],
    ]);
  });

  it("an untouched ai_extracted fragment is re-sent as ai_extracted; an edited one, an added one, and one of unknown provenance are the worker's input", () => {
    const { rows } = deriveCompactRows(entry, skills);
    const edited: CompactActivityRow = { ...rows[0], timeValue: "6" }; // the worker changed the hours
    const added: CompactActivityRow = {
      key: "added-1",
      label: "dokumentacija",
      skillSlug: null,
      rawPhrase: null,
      timeValue: "1",
      timeUnit: "hours",
      origin: "added",
    };
    const untouched = buildCompactSaveFields(input({ rows }));
    expect(JSON.parse(untouched.fragments_json!).map((f: { source: string }) => f.source)).toEqual([
      "ai_extracted",
      "worker_input",
      "worker_input",
    ]);
    const changed = buildCompactSaveFields(input({ rows: [edited, rows[1], added] }));
    expect(JSON.parse(changed.fragments_json!).map((f: { source: string }) => f.source)).toEqual([
      "worker_input",
      "worker_input",
      "worker_input",
    ]);
  });

  it("a label change alone is the worker's input too — provenance follows the words as well as the hours", () => {
    const { rows } = deriveCompactRows(entry, skills);
    const relabelled: CompactActivityRow = { ...rows[0], label: "Programavimas (backend)" };
    const fields = buildCompactSaveFields(input({ rows: [relabelled] }));
    expect(JSON.parse(fields.fragments_json!)[0].source).toBe("worker_input");
  });
});

describe("a row that is only its own phrase names no kind of work (#1689, production 2026-09-12)", () => {
  it("a persisted fragment whose label is its phrase ships no activityLabel; a named activity and a typed label do", () => {
    const { rows } = deriveCompactRows(
      {
        ...baseEntry,
        activities: [
          { index: 1, rawPhrase: "2 val. testavau", activityLabel: null, time: { value: 2, unitSlug: "hours" }, userLabel: null, source: "ai_extracted" },
          { index: 2, rawPhrase: "3 val. vairavau", activityLabel: "vairavimas", time: { value: 3, unitSlug: "hours" }, userLabel: null, source: "ai_extracted" },
        ],
      },
      skills,
    );
    const typed: CompactActivityRow = { key: "added-1", label: "dokumentacija", skillSlug: null, rawPhrase: null, timeValue: "1", timeUnit: "hours", origin: "added" };
    const fields = buildCompactSaveFields(input({ rows: [...rows, typed] }));
    const fragments = JSON.parse(fields.fragments_json!) as { rawPhrase: string; activityLabel: string | null }[];
    expect(fragments.map((f) => [f.rawPhrase, f.activityLabel])).toEqual([
      ["2 val. testavau", null],
      ["3 val. vairavau", "vairavimas"],
      ["dokumentacija", "dokumentacija"],
    ]);
  });
});

describe("only a skill the person adds or re-ticks may supersede a dispute (#2885)", () => {
  it("an untouched re-save carries the persisted skill as selected but NOT re-selected", () => {
    const fields = buildCompactSaveFields(
      input({
        rows: [
          row({ key: "p", label: "Flooring", skillSlug: "flooring", origin: "persisted", timeValue: "3" }),
        ],
      }),
    );
    const [f] = JSON.parse(fields.fragments_json) as Array<{ selected?: boolean; reselected?: boolean }>;
    expect(f.selected).toBe(true);
    expect(f.reselected).toBe(false);
  });

  it("a skill added (or re-ticked) in this session is re-selected", () => {
    const fields = buildCompactSaveFields(
      input({ rows: [row({ key: "n", label: "Flooring", skillSlug: "flooring", origin: "added" })] }),
    );
    const [f] = JSON.parse(fields.fragments_json) as Array<{ reselected?: boolean }>;
    expect(f.reselected).toBe(true);
  });

  it("the supersede writes the superseding decision only for re-selected slugs", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "actions.ts"), "utf8");
    expect(src).toMatch(/f\.selected === true && f\.reselected === true/);
    expect(src).toMatch(/for \(const slug of reselectedSlugs\)/);
    expect(src).not.toMatch(/for \(const slug of selectedSlugs\)/);
  });
});
