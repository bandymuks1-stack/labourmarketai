import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  derivePersonRosterModel,
  derivePersonSelfModel,
  type PersonRosterFacts,
} from "./person-context-model";

/**
 * The `person` entity's pure projection.
 *
 * Pinned: a link that is not active is never presented without its status;
 * an active one adds nothing; the name follows the person page's own rule;
 * unknown counts stay unknown (never 0); recorded work is kept, a failed read
 * is kept apart from "none"; and the projection has no field that could carry
 * an e-mail, a profile id or a photo.
 */

const ID = "5a0e9c2b-1d3f-4e6a-8b7c-9d0e1f2a3b4c";

function row(over: Partial<PersonRosterFacts> = {}): PersonRosterFacts {
  return {
    status: "active",
    displayName: "Rasa Petrauskienė",
    operationsTitle: null,
    availabilityStatus: "available",
    availableFrom: null,
    locationCountry: "LT",
    currentProjects: ["Vilnius school", "Vilnius school", " "],
    professions: [{ slug: "tiler", label: null }],
    ...over,
  };
}

const ready = {
  journalEntries: 4,
  declaredSkills: 3,
  confirmedSkills: 1,
  openReviewItems: 0,
  lastActivity: "2026-12-01T08:00:00Z",
};

describe("a roster person", () => {
  it("a link that is not active always carries its status", () => {
    for (const status of ["ended", "inactive", "pending", "cancelled", "expired", "something_new"]) {
      const m = derivePersonRosterModel({
        workerId: ID,
        row: row({ status }),
        nameVisible: true,
        readiness: ready,
        recordedWork: null,
        experienceHours: null,
      });
      expect(m.rosterStatus, status).toBe(status);
    }
  });

  it("an active link adds no status — no noise", () => {
    const m = derivePersonRosterModel({
      workerId: ID,
      row: row({ status: "active" }),
      nameVisible: true,
      readiness: ready,
      recordedWork: null,
      experienceHours: null,
    });
    expect(m.rosterStatus).toBeNull();
  });

  it("the name follows the relationship rule; without it there is no name", () => {
    const named = derivePersonRosterModel({
      workerId: ID,
      row: row(),
      nameVisible: true,
      readiness: ready,
      recordedWork: null,
      experienceHours: null,
    });
    expect(named.name).toBe("Rasa Petrauskienė");
    const hidden = derivePersonRosterModel({
      workerId: ID,
      row: row(),
      nameVisible: false,
      readiness: ready,
      recordedWork: null,
      experienceHours: null,
    });
    expect(hidden.name).toBeNull();
  });

  it("an unanswered readiness read is unknown, never zero", () => {
    const m = derivePersonRosterModel({
      workerId: ID,
      row: row(),
      nameVisible: true,
      readiness: null,
      recordedWork: null,
      experienceHours: null,
    });
    expect(m.journalEntries).toBeNull();
    expect(m.declaredSkills).toBeNull();
    expect(m.confirmedSkills).toBeNull();
    expect(m.openReviewItems).toBeNull();
    const partial = derivePersonRosterModel({
      workerId: ID,
      row: row(),
      nameVisible: true,
      readiness: { ...ready, declaredSkills: null, confirmedSkills: null },
      recordedWork: null,
      experienceHours: null,
    });
    expect(partial.declaredSkills).toBeNull();
    expect(partial.journalEntries).toBe(4);
  });

  it("recorded work is kept in order; a failed read is not an empty history", () => {
    const m = derivePersonRosterModel({
      workerId: ID,
      row: row(),
      nameVisible: true,
      readiness: ready,
      recordedWork: {
        status: "ok",
        entries: [
          {
            id: "e1",
            title: "Tiler",
            organizationName: "Statyba UAB",
            relationshipSlug: "employee",
            kind: "employment",
            startedAt: "2025-03-01",
            endedAt: null,
            current: true,
            countryCode: "LT",
          },
          {
            id: "e2",
            title: null,
            organizationName: "Mokykla",
            relationshipSlug: "intern",
            kind: "practice",
            startedAt: "2024-01-01",
            endedAt: "2024-06-01",
            current: false,
            countryCode: null,
          },
        ],
      },
      experienceHours: 812.5,
    });
    expect(m.history).toEqual([
      {
        title: "Tiler",
        organizationName: "Statyba UAB",
        kind: "employment",
        startedAt: "2025-03-01",
        endedAt: null,
        current: true,
      },
      {
        title: "Mokykla",
        organizationName: null,
        kind: "practice",
        startedAt: "2024-01-01",
        endedAt: "2024-06-01",
        current: false,
      },
    ]);
    expect(m.experienceHours).toBe(812.5);

    const failed = derivePersonRosterModel({
      workerId: ID,
      row: row(),
      nameVisible: true,
      readiness: ready,
      recordedWork: { status: "unavailable" },
      experienceHours: null,
    });
    expect(failed.history).toBeNull();
  });

  it("names each current project once and drops blanks", () => {
    const m = derivePersonRosterModel({
      workerId: ID,
      row: row(),
      nameVisible: true,
      readiness: ready,
      recordedWork: null,
      experienceHours: null,
    });
    expect(m.currentProjects).toEqual(["Vilnius school"]);
  });
});

describe("the viewer themself", () => {
  it("reads their own card, with no roster status and no manager facts", () => {
    const m = derivePersonSelfModel({
      workerId: ID,
      card: {
        displayName: "Jonas",
        professions: [],
        availabilityStatus: null,
        availableFrom: null,
        locationCountry: null,
        evidenceEntries: 0,
        skillsDeclared: 2,
        confirmedSkills: 0,
      },
      recordedWork: { status: "ok", entries: [] },
    });
    expect(m.standing).toBe("self");
    expect(m.rosterStatus).toBeNull();
    expect(m.openReviewItems).toBeNull();
    // A real zero from the person's own card is a real zero.
    expect(m.journalEntries).toBe(0);
    expect(m.history).toEqual([]);
  });
});

describe("the projection is closed", () => {
  it("names no e-mail, no profile id and no photo", () => {
    const src = readFileSync(join(process.cwd(), "lib/world-state/person-context-model.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/.*$/gm, "$1");
    expect(src).not.toMatch(/email|profileId|avatar/i);
  });
});
