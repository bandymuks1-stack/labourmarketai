import { describe, expect, it } from "vitest";

import type {
  FutureWorkEntry,
  WorkforceRequirement,
} from "@/lib/workforce/future-work-model";
import {
  assessCapacity,
  certificateMatches,
  workerCanSupervise,
  workerFitsRequirement,
  type CapacityGap,
  type HoursGap,
  type RequirementCapacity,
  type WorkerCapacityInput,
  type WorkforceSupply,
} from "@/lib/workforce/capacity-model";
import { recommendActions } from "@/lib/workforce/gap-timeline";

/* ------------------------------------------------------------------ */
/* Fixtures                                                             */
/* ------------------------------------------------------------------ */

function entry(overrides?: Partial<FutureWorkEntry>): FutureWorkEntry {
  return {
    id: "demand:d1",
    source: "demand",
    sourceId: "d1",
    title: "Concrete crew",
    status: "submitted",
    startDate: "2026-08-03",
    endDate: "2026-08-16",
    location: { country: "DE", city: null },
    hoursPerWeek: 40,
    shifts: [],
    teamSize: 2,
    teamSizeSource: "payload_stated",
    teamShape: "team",
    requiredSkills: ["concrete-pouring", "formwork"],
    requiredCertificates: [],
    requiredLanguages: [],
    minExperienceYears: null,
    partnerSupplyExpected: false,
    structuredCaptured: true,
    ...overrides,
  };
}

function requirement(
  overrides?: Partial<WorkforceRequirement>,
): WorkforceRequirement {
  return {
    id: "demand:d1#crew#concrete_worker",
    entryId: "demand:d1",
    kind: "crew",
    professionSlug: "concrete_worker",
    roleTitle: "Concrete crew",
    headcount: 2,
    hoursPerWeek: 40,
    totalHours: 160,
    skills: ["concrete-pouring", "formwork"],
    certificates: ["SCC certificate"],
    languages: [{ lang: "de", level: "B1", onePerTeamSufficient: true }],
    teamShape: "team",
    equipmentNeeded: false,
    partnerNeeded: false,
    undeterminedFields: [],
    source: "deterministic:crew-from-structured-demand",
    explanation: "test",
    confidence: "high",
    status: "suggested",
    ...overrides,
  };
}

function worker(overrides?: Partial<WorkerCapacityInput>): WorkerCapacityInput {
  return {
    workerId: "w1",
    availabilityStatus: "available",
    availableFrom: null,
    plannedCommitments: [],
    skills: ["concrete-pouring", "formwork"],
    professions: ["concrete_worker"],
    certificates: ["SCC certificate"],
    languages: [{ lang: "de", level: "B2" }],
    locationCountry: "DE",
    preferences: {
      willingToRelocate: null,
      needsAccommodation: null,
      hasTransport: null,
      maxTripDays: null,
      teamAvailable: null,
      soloAvailable: null,
    },
    brigadeIds: [],
    confirmedWorkHistoryCount: 1,
    ...overrides,
  };
}

function supply(overrides?: Partial<WorkforceSupply>): WorkforceSupply {
  return { workers: [], assignments: [], brigades: [], ...overrides };
}

function assess(
  reqs: readonly WorkforceRequirement[],
  s: WorkforceSupply,
  entries: readonly FutureWorkEntry[] = [entry()],
) {
  return assessCapacity(reqs, s, { entries });
}

/* ------------------------------------------------------------------ */
/* Deterministic helpers                                                */
/* ------------------------------------------------------------------ */

describe("the CEFR ladder has ONE implementation", () => {
  /**
   * This module used to export its own `languageLevelSatisfies`, and this
   * block used to assert `("weird", "B1") === false`. That was the DEFECT
   * written down as an expectation: the canonical implementation in
   * `match-criteria-v2` answers `null` for a level it cannot rank, and the
   * copy's `false` turned "we cannot read this level" into "this worker does
   * not speak it" — an employer-visible headcount shortfall that may not
   * exist. The copy is gone; the ladder's own behaviour is pinned where it
   * lives (lib/guards/matching-dimensions-v2-1.test.ts).
   */
  it("capacity-model no longer exports a second ladder", async () => {
    const mod = await import("@/lib/workforce/capacity-model");
    expect(Object.keys(mod)).not.toContain("languageLevelSatisfies");
  });

  it("the canonical ladder ranks an unreadable level UNKNOWN, not failed", async () => {
    const { languageLevelSatisfies } = await import("@/lib/market/match-criteria-v2");
    expect(languageLevelSatisfies("B2", "B1")).toBe(true);
    expect(languageLevelSatisfies("A2", "B1")).toBe(false);
    expect(languageLevelSatisfies("native", "C2")).toBe(true);
    expect(languageLevelSatisfies("weird", "B1")).toBeNull();
  });
});

describe("an unreadable language level is UNKNOWN, never a proven miss", () => {
  /**
   * THE DEFECT THIS PINS. `assessCapacity` used the module's own ladder, which
   * answered `false` for any level string it could not rank. The worker then
   * vanished from `matchedWorkerIds` exactly as if they had been checked and
   * found wanting, and the employer read a headcount shortfall that the data
   * never supported. The three workers below are the three real answers.
   */
  const need = requirement({
    headcount: 3,
    languages: [{ lang: "de", level: "B1", onePerTeamSufficient: false }],
  });

  const covers = worker({ workerId: "w-covers", languages: [{ lang: "de", level: "B2" }] });
  const misses = worker({ workerId: "w-misses", languages: [{ lang: "de", level: "A1" }] });
  const unreadable = worker({
    workerId: "w-unreadable",
    // Not in the closed CEFR set. Real rows reach this shape from imports and
    // from older free-text capture.
    languages: [{ lang: "de", level: "fluent" }],
  });

  const gap = assess([need], supply({ workers: [covers, misses, unreadable] }))
    .requirements[0].languageGaps[0];

  it("separates covered, missed and unreadable into three buckets", () => {
    expect(gap.matchedWorkerIds).toEqual(["w-covers"]);
    expect(gap.unknownWorkerIds).toEqual(["w-unreadable"]);
  });

  it("does NOT report the unreadable worker as a proven miss", () => {
    expect(
      gap.unknownWorkerIds,
      "the whole point: an unrankable level must not read as 'does not speak it'",
    ).not.toContain("w-misses");
    expect(gap.matchedWorkerIds).not.toContain("w-unreadable");
  });

  it("still counts the unknown cautiously in the shortfall, and says so", () => {
    // 3 needed, 1 proven cover → 2 short. One of those 2 is unknown, not
    // missing; the field is what lets a surface say that instead of guessing.
    expect(gap.shortfall).toBe(2);
    expect(gap.unknownWorkerIds.length).toBe(1);
  });

  it("a worker with several stated levels is judged by their best", () => {
    const both = worker({
      workerId: "w-both",
      languages: [
        { lang: "de", level: "fluent" },
        { lang: "de", level: "C1" },
      ],
    });
    const g = assess([requirement({ headcount: 1, languages: need.languages })],
      supply({ workers: [both] })).requirements[0].languageGaps[0];
    expect(g.matchedWorkerIds).toEqual(["w-both"]);
    expect(g.unknownWorkerIds).toEqual([]);
  });
});

describe("a detail source that did not answer is UNKNOWN, never a proven miss (CAL-4)", () => {
  /**
   * The capacity read fills each worker's skills, professions, certificates
   * and languages from separate sources. When one of them errors (or is cut
   * off at its bound) every worker arrives with an EMPTY list for it, and
   * before this fix that emptiness read as "nobody holds the certificate":
   * a confident shortfall built on a read that never happened.
   */
  const need = requirement({
    headcount: 2,
    certificates: ["SCC certificate"],
    languages: [{ lang: "de", level: "B1", onePerTeamSufficient: false }],
  });

  it("certificate: unread source → unknown; read source without it → miss", () => {
    const unread = worker({ workerId: "w-unread", certificates: [], certificatesKnown: false });
    const read = worker({ workerId: "w-read", certificates: [] });
    const gap = assess([need], supply({ workers: [unread, read] }))
      .requirements[0].certificateGaps[0];
    expect(gap.matchedWorkerIds).toEqual([]);
    expect(gap.unknownWorkerIds).toEqual(["w-unread"]);
    expect(gap.shortfall).toBe(2);
  });

  it("certificate: a holder found by a partial read still matches", () => {
    const holder = worker({ workerId: "w-holder", certificatesKnown: false });
    const gap = assess([need], supply({ workers: [holder] }))
      .requirements[0].certificateGaps[0];
    expect(gap.matchedWorkerIds).toEqual(["w-holder"]);
    expect(gap.unknownWorkerIds).toEqual([]);
  });

  it("skill: unread source → unknown on the skill it lacks", () => {
    // Fits by profession, so eligible; the formwork skill is not in the list.
    const w = worker({
      workerId: "w-skills-unread",
      skills: ["concrete-pouring"],
      skillsKnown: false,
    });
    const r = assess([need], supply({ workers: [w] })).requirements[0];
    const formwork = r.skillGaps.find((g) => g.subject === "formwork")!;
    const pouring = r.skillGaps.find((g) => g.subject === "concrete-pouring")!;
    expect(formwork.unknownWorkerIds).toEqual(["w-skills-unread"]);
    expect(pouring.matchedWorkerIds).toEqual(["w-skills-unread"]);
    expect(pouring.unknownWorkerIds).toEqual([]);
  });

  it("language: nothing stated with an unread source → unknown", () => {
    const w = worker({ workerId: "w-lang-unread", languages: [], languagesKnown: false });
    const g = assess([need], supply({ workers: [w] })).requirements[0].languageGaps[0];
    expect(g.matchedWorkerIds).toEqual([]);
    expect(g.unknownWorkerIds).toEqual(["w-lang-unread"]);
  });

  it("headcount: fit that cannot be decided is unknown, never capacity", () => {
    const undecided = worker({
      workerId: "w-fit-unknown",
      professions: [],
      skills: [],
      skillsKnown: false,
      professionsKnown: false,
    });
    const proven = worker({ workerId: "w-no-fit", professions: [], skills: [] });
    const r = assess([need], supply({ workers: [undecided, proven] })).requirements[0];
    expect(r.matchedWorkerIds).toEqual([]);
    expect(r.headcountGap.unknownWorkerIds).toEqual(["w-fit-unknown"]);
    expect(r.headcountGap.shortfall).toBe(2);
  });

  it("headcount: an unavailable worker stays out even when fit is undecided", () => {
    const w = worker({
      workerId: "w-away",
      availabilityStatus: "unavailable",
      professions: [],
      skills: [],
      skillsKnown: false,
    });
    const r = assess([need], supply({ workers: [w] })).requirements[0];
    expect(r.headcountGap.unknownWorkerIds).toEqual([]);
  });

  it("supervisor: cannot-supervise on an unread source → unknown", () => {
    const sup = requirement({ kind: "supervisor", headcount: 1, professionSlug: null, skills: [] });
    const w = worker({ workerId: "w-sup-unread", professions: [], skills: [], professionsKnown: false });
    const g = assess([sup], supply({ workers: [w] })).requirements[0].supervisorGap!;
    expect(g.matchedWorkerIds).toEqual([]);
    expect(g.unknownWorkerIds).toEqual(["w-sup-unread"]);
  });

  it("supervisor: a committed worker is not unknown supervision capacity", () => {
    const sup = requirement({ kind: "supervisor", headcount: 1, professionSlug: null, skills: [] });
    const w = worker({
      workerId: "w-sup-busy",
      professions: [],
      skills: [],
      professionsKnown: false,
      plannedCommitments: [{ startDate: "2026-08-05", endDate: "2026-08-07" }],
    });
    const g = assess([sup], supply({ workers: [w] })).requirements[0].supervisorGap!;
    expect(g.unknownWorkerIds).toEqual([]);
  });

  it("skill: a worker UNKNOWN on headcount (fit undecided) is unknown on the skill too", () => {
    const undecided = worker({
      workerId: "w-fit-unknown",
      professions: [],
      skills: [],
      skillsKnown: false,
      professionsKnown: false,
    });
    const r = assess([need], supply({ workers: [undecided] })).requirements[0];
    expect(r.headcountGap.unknownWorkerIds).toEqual(["w-fit-unknown"]);
    for (const g of r.skillGaps) {
      expect(g.matchedWorkerIds).toEqual([]);
      expect(g.unknownWorkerIds).toEqual(["w-fit-unknown"]);
    }
  });

  it("skill: a headcount-unknown worker whose skills WERE read and lack it is not unknown on it", () => {
    // Professions unread (fit undecided), skills read: holds pouring only.
    const w = worker({
      workerId: "w-prof-unread",
      professions: [],
      skills: ["concrete-pouring"],
      professionsKnown: false,
    });
    const one = requirement({ headcount: 1, skills: ["formwork", "concrete-pouring", "rebar"] });
    const r = assess([one], supply({ workers: [w] })).requirements[0];
    expect(r.headcountGap.unknownWorkerIds).toEqual(["w-prof-unread"]);
    expect(r.skillGaps.find((g) => g.subject === "formwork")!.unknownWorkerIds).toEqual([]);
    expect(r.skillGaps.find((g) => g.subject === "concrete-pouring")!.unknownWorkerIds).toEqual([
      "w-prof-unread",
    ]);
  });

  it("absent flags keep the earlier answers exactly", () => {
    const w = worker({ workerId: "w-plain", certificates: [], languages: [] });
    const r = assess([need], supply({ workers: [w] })).requirements[0];
    expect(r.certificateGaps[0].unknownWorkerIds).toEqual([]);
    expect(r.languageGaps[0].unknownWorkerIds).toEqual([]);
    expect(r.headcountGap.unknownWorkerIds).toEqual([]);
  });
});

describe("certificateMatches (bounded free-text, honest)", () => {
  it("matches normalized equality and containment, not empty strings", () => {
    expect(certificateMatches("SCC Certificate", "scc certificate")).toBe(true);
    expect(certificateMatches("SCC certificate 2026", "SCC certificate")).toBe(true);
    expect(certificateMatches("SCC", "VCA")).toBe(false);
    expect(certificateMatches("", "SCC")).toBe(false);
  });
});

describe("workerFitsRequirement", () => {
  it("profession match fits regardless of skills", () => {
    expect(
      workerFitsRequirement(worker({ skills: [] }), requirement()),
    ).toBe(true);
  });

  it("covering >= half the skills fits without the profession", () => {
    const w = worker({ professions: [], skills: ["concrete-pouring"] });
    expect(workerFitsRequirement(w, requirement())).toBe(true); // 1 of 2
    const w2 = worker({ professions: [], skills: ["other"] });
    expect(workerFitsRequirement(w2, requirement())).toBe(false);
  });

  it("no profession + no skills on the requirement never fits (honest)", () => {
    expect(
      workerFitsRequirement(
        worker(),
        requirement({ professionSlug: null, skills: [] }),
      ),
    ).toBe(false);
  });
});

describe("workerCanSupervise", () => {
  it("accepts coordinating professions and supervision skills", () => {
    expect(workerCanSupervise(worker({ professions: ["foreman"] }))).toBe(true);
    expect(
      workerCanSupervise(worker({ professions: [], skills: ["site-supervision"] })),
    ).toBe(true);
    expect(workerCanSupervise(worker({ professions: [], skills: [] }))).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* assessCapacity — every gap type                                      */
/* ------------------------------------------------------------------ */

describe("assessCapacity", () => {
  it("computes a zero-shortfall headcount gap when capacity covers the need", () => {
    const result = assess(
      [requirement()],
      supply({ workers: [worker(), worker({ workerId: "w2" })] }),
    );
    const rc = result.requirements[0];
    expect(rc.matchedWorkerIds).toEqual(["w1", "w2"]);
    expect(rc.headcountGap.shortfall).toBe(0);
    expect(result.totalHeadcountShortfall).toBe(0);
  });

  it("computes headcount shortfall with matched ids listed", () => {
    const result = assess([requirement({ headcount: 3 })], supply({ workers: [worker()] }));
    const rc = result.requirements[0];
    expect(rc.headcountGap).toMatchObject<Partial<CapacityGap>>({
      kind: "headcount",
      required: 3,
      matchedWorkerIds: ["w1"],
      shortfall: 2,
    });
  });

  it("excludes unavailable workers and workers available too late", () => {
    const result = assess(
      [requirement()],
      supply({
        workers: [
          worker({ workerId: "sick", availabilityStatus: "unavailable" }),
          worker({ workerId: "late", availableFrom: "2026-09-01" }),
          worker({ workerId: "ok", availableFrom: "2026-08-01" }),
        ],
      }),
    );
    expect(result.requirements[0].matchedWorkerIds).toEqual(["ok"]);
  });

  it("UNKNOWN availability (null status) is neither capacity nor a miss — reported, never eligible", () => {
    // Before 2026-09-20 a null status counted as available, so every
    // unmeasured person on the roster was free capacity while match-v1
    // mapped the same null to `unknown`.
    const result = assess(
      [requirement()],
      supply({
        workers: [
          worker({ workerId: "unmeasured", availabilityStatus: null }),
          worker({ workerId: "blank", availabilityStatus: "  " }),
          worker({ workerId: "ok" }),
        ],
      }),
    );
    const r = result.requirements[0];
    expect(r.matchedWorkerIds).toEqual(["ok"]);
    expect(r.busyMatchedWorkerIds).toEqual([]);
    expect(r.unknownAvailabilityWorkerIds).toEqual(["unmeasured", "blank"]);
    expect(r.headcountGap.unknownWorkerIds).toEqual(["unmeasured", "blank"]);
    // Cautious shortfall: 2 needed, 1 proven — the unknowns do not cover it.
    expect(r.headcountGap.shortfall).toBe(1);
    // A worker who does NOT fit is not "unknown" either — capability first.
    const unfit = assess(
      [requirement()],
      supply({
        workers: [worker({ workerId: "nofit", availabilityStatus: null, skills: [], professions: [] })],
      }),
    );
    expect(unfit.requirements[0].unknownAvailabilityWorkerIds).toEqual([]);
  });

  it("committed workers in the window are busy-fit, not capacity (inclusive overlap)", () => {
    const result = assess(
      [requirement()],
      supply({
        workers: [
          worker({
            workerId: "busy",
            plannedCommitments: [{ startDate: "2026-08-10", endDate: "2026-08-20" }],
          }),
          worker({
            workerId: "edge", // ends exactly on need start — inclusive overlap
            plannedCommitments: [{ startDate: "2026-07-20", endDate: "2026-08-03" }],
          }),
          worker({
            workerId: "before",
            plannedCommitments: [{ startDate: "2026-07-01", endDate: "2026-08-02" }],
          }),
        ],
      }),
    );
    const rc = result.requirements[0];
    expect(rc.matchedWorkerIds).toEqual(["before"]);
    expect(rc.busyMatchedWorkerIds).toEqual(["busy", "edge"]);
  });

  it("merges explicit assignment ranges into commitments", () => {
    const result = assess(
      [requirement()],
      supply({
        workers: [worker()],
        assignments: [{ workerId: "w1", startDate: "2026-08-05", endDate: "2026-08-06" }],
      }),
    );
    expect(result.requirements[0].matchedWorkerIds).toEqual([]);
    expect(result.requirements[0].busyMatchedWorkerIds).toEqual(["w1"]);
  });

  it("computes hours gaps proportionally (documented approximation)", () => {
    const result = assess(
      [requirement({ headcount: 2, totalHours: 160 })],
      supply({ workers: [worker()] }),
    );
    expect(result.requirements[0].hoursGap).toEqual<HoursGap>({
      requirementId: "demand:d1#crew#concrete_worker",
      requiredHours: 160,
      coverableHours: 80,
      shortfallHours: 80,
    });
  });

  it("hours gap is an honest null without a derivable volume", () => {
    const result = assess([requirement({ totalHours: null })], supply({ workers: [worker()] }));
    expect(result.requirements[0].hoursGap.requiredHours).toBeNull();
    expect(result.requirements[0].hoursGap.shortfallHours).toBeNull();
  });

  it("computes per-skill gaps over the eligible workers", () => {
    const result = assess(
      [requirement()],
      supply({
        workers: [
          worker({ workerId: "full" }),
          worker({ workerId: "half", skills: ["concrete-pouring"] }),
        ],
      }),
    );
    const gaps = result.requirements[0].skillGaps;
    expect(gaps.find((g) => g.subject === "concrete-pouring")).toMatchObject({
      matchedWorkerIds: ["full", "half"],
      shortfall: 0,
    });
    expect(gaps.find((g) => g.subject === "formwork")).toMatchObject({
      matchedWorkerIds: ["full"],
      shortfall: 1,
    });
  });

  it("computes certificate gaps (normalized matching)", () => {
    const result = assess(
      [requirement({ headcount: 2 })],
      supply({
        workers: [
          worker({ workerId: "certified" }),
          worker({ workerId: "uncertified", certificates: [] }),
        ],
      }),
    );
    const [gap] = result.requirements[0].certificateGaps;
    expect(gap.subject).toBe("SCC certificate");
    expect(gap.matchedWorkerIds).toEqual(["certified"]);
    expect(gap.shortfall).toBe(1);
  });

  it("language gap honours one_per_team_sufficient and CEFR levels", () => {
    const result = assess(
      [requirement({ headcount: 3 })],
      supply({
        workers: [
          worker({ workerId: "speaks" }),
          worker({ workerId: "tooLow", languages: [{ lang: "de", level: "A2" }] }),
          worker({ workerId: "none", languages: [] }),
        ],
      }),
    );
    const [gap] = result.requirements[0].languageGaps;
    expect(gap.required).toBe(1); // one per team sufficient
    expect(gap.matchedWorkerIds).toEqual(["speaks"]);
    expect(gap.shortfall).toBe(0);

    const strict = assess(
      [
        requirement({
          headcount: 3,
          languages: [{ lang: "de", level: "B1", onePerTeamSufficient: false }],
        }),
      ],
      supply({ workers: [worker({ workerId: "speaks" })] }),
    );
    expect(strict.requirements[0].languageGaps[0].required).toBe(3);
    expect(strict.requirements[0].languageGaps[0].shortfall).toBe(2);
  });

  it("supervisor gap only on supervisor-kind lines, matched by capability", () => {
    const crew = assess([requirement()], supply({ workers: [worker()] }));
    expect(crew.requirements[0].supervisorGap).toBeNull();

    const result = assess(
      [
        requirement({
          id: "demand:d1#supervisor",
          kind: "supervisor",
          professionSlug: "foreman",
          headcount: 1,
          skills: [],
          certificates: [],
          languages: [],
          teamShape: null,
        }),
      ],
      supply({
        workers: [
          worker({ workerId: "boss", professions: ["foreman"] }),
          worker({ workerId: "hands", professions: ["concrete_worker"] }),
        ],
      }),
    );
    const gap = result.requirements[0].supervisorGap!;
    expect(gap.kind).toBe("supervisor");
    expect(gap.matchedWorkerIds).toEqual(["boss"]);
    expect(gap.shortfall).toBe(0);
  });

  it("location gap counts country matches and willing relocators; unknown never matches", () => {
    const result = assess(
      [requirement({ headcount: 3 })],
      supply({
        workers: [
          worker({ workerId: "local" }),
          worker({
            workerId: "mover",
            locationCountry: "LT",
            preferences: { ...worker().preferences, willingToRelocate: true },
          }),
          worker({ workerId: "unknown", locationCountry: null }),
        ],
      }),
    );
    const gap = result.requirements[0].locationGap!;
    expect(gap.subject).toBe("DE");
    expect(gap.matchedWorkerIds).toEqual(["local", "mover"]);
    expect(gap.shortfall).toBe(1);
  });

  it("no location gap axis when the entry states no country", () => {
    const result = assess(
      [requirement()],
      supply({ workers: [worker()] }),
      [entry({ location: { country: null, city: null } })],
    );
    expect(result.requirements[0].locationGap).toBeNull();
  });

  it("brigade gap: the best brigade's eligible members vs the required headcount", () => {
    const result = assess(
      [requirement({ headcount: 3, teamShape: "brigade" })],
      supply({
        workers: [
          worker({ workerId: "a", brigadeIds: ["b1"] }),
          worker({ workerId: "b", brigadeIds: ["b1"] }),
          worker({ workerId: "c", brigadeIds: ["b2"] }),
        ],
        brigades: [
          { brigadeId: "b1", memberWorkerIds: ["a", "b"] },
          { brigadeId: "b2", memberWorkerIds: ["c"] },
        ],
      }),
    );
    const gap = result.requirements[0].brigadeGap!;
    expect(gap.subject).toBe("b1");
    expect(gap.matchedWorkerIds).toEqual(["a", "b"]);
    expect(gap.shortfall).toBe(1);
  });

  it("rejected requirements are excluded; statuses travel with the result", () => {
    const result = assess(
      [
        requirement({ id: "r-ok", status: "confirmed" }),
        requirement({ id: "r-no", status: "rejected" }),
      ],
      supply({ workers: [worker()] }),
    );
    expect(result.requirements.map((r) => r.requirementId)).toEqual(["r-ok"]);
    expect(result.requirements[0].requirementStatus).toBe("confirmed");
  });

  it("without a need window the commitment check degrades to availability only", () => {
    const result = assessCapacity(
      [requirement()],
      supply({
        workers: [
          worker({
            plannedCommitments: [{ startDate: "2026-08-10", endDate: "2026-08-20" }],
          }),
        ],
      }),
      { entries: [entry({ startDate: null, endDate: null })] },
    );
    expect(result.requirements[0].matchedWorkerIds).toEqual(["w1"]);
  });

  it("near-miss workers (partial skill coverage) are listed for training", () => {
    const result = assess(
      [requirement({ professionSlug: null, skills: ["concrete-pouring", "formwork", "waterproofing", "precast-install"] })],
      supply({
        workers: [worker({ workerId: "learner", professions: [], skills: ["concrete-pouring"] })],
      }),
    );
    const rc = result.requirements[0];
    expect(rc.matchedWorkerIds).toEqual([]); // 1 of 4 < half
    expect(rc.nearMissWorkerIds).toEqual(["learner"]);
  });
});

/* ------------------------------------------------------------------ */
/* Privacy: NO contact data in the capacity boundary (type-level)       */
/* ------------------------------------------------------------------ */

type ForbiddenContactKeys =
  | "email"
  | "phone"
  | "phoneNumber"
  | "fullName"
  | "name"
  | "displayName"
  | "contact"
  | "address";

type AssertNoPII<T> = Extract<keyof T, ForbiddenContactKeys> extends never
  ? true
  : never;

describe("privacy: capacity types carry opaque ids only", () => {
  it("WorkerCapacityInput / outputs have no contact fields (compile-time pin)", () => {
    const inputOk: AssertNoPII<WorkerCapacityInput> = true;
    const prefsOk: AssertNoPII<WorkerCapacityInput["preferences"]> = true;
    const reqOk: AssertNoPII<RequirementCapacity> = true;
    const gapOk: AssertNoPII<CapacityGap> = true;
    const hoursOk: AssertNoPII<HoursGap> = true;
    expect([inputOk, prefsOk, reqOk, gapOk, hoursOk]).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it("runtime outputs never contain contact-shaped keys", () => {
    const result = assess([requirement()], supply({ workers: [worker()] }));
    const seen = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (v && typeof v === "object") {
        for (const [k, val] of Object.entries(v)) {
          seen.add(k);
          walk(val);
        }
      }
    };
    walk(result);
    for (const bad of ["email", "phone", "fullName", "name", "displayName", "address"]) {
      expect(seen.has(bad), `output leaks "${bad}"`).toBe(false);
    }
  });
});

describe("unknown capacity never hides a proven gap (review round 3)", () => {
  it("a fitting worker with no availability status but booked for the whole window is busy, not unknown", () => {
    const need = requirement({ headcount: 2, status: "confirmed", certificates: [], languages: [] });
    const w = worker({
      workerId: "w-booked",
      availabilityStatus: null,
      plannedCommitments: [{ startDate: "2026-08-01", endDate: "2026-08-20" }],
    });
    const a = assess([need], supply({ workers: [w] }));
    const r = a.requirements[0];
    expect(r.headcountGap.unknownWorkerIds).toEqual([]);
    // Nor a transfer candidate: nobody recorded that they are available once
    // released from the other work.
    expect(r.busyMatchedWorkerIds).toEqual([]);
    const types = recommendActions(a).map((x) => x.type);
    expect(types).toContain("create_position");
    expect(types).toContain("engage_staffing_agency");
  });

  it("training is recommended only for a skill PROVEN missing, not one whose coverage is unknown", () => {
    const need = requirement({
      headcount: 1,
      skills: ["formwork", "concrete-pouring", "rebar", "scaffold"],
      certificates: [],
      languages: [],
    });
    const near = worker({ workerId: "w-near", professions: [], skills: ["formwork"] });
    const undecided = worker({
      workerId: "w-fit-unknown",
      professions: [],
      skills: [],
      skillsKnown: false,
      professionsKnown: false,
    });
    const unknownOnly = recommendActions(assess([need], supply({ workers: [near, undecided] })));
    expect(unknownOnly.map((x) => x.type)).not.toContain("train_existing_worker");
    const proven = recommendActions(assess([need], supply({ workers: [near] })));
    expect(proven.map((x) => x.type)).toContain("train_existing_worker");
  });

  it("language: a headcount-unknown worker is unknown on the language unless what was read proves the miss", () => {
    const need = requirement({
      headcount: 2,
      certificates: [],
      languages: [{ lang: "de", level: "B1", onePerTeamSufficient: false }],
    });
    const speaks = worker({
      workerId: "w-speaks",
      professions: [],
      skills: [],
      skillsKnown: false,
      professionsKnown: false,
    });
    const silent = worker({
      workerId: "w-silent",
      professions: [],
      skills: [],
      skillsKnown: false,
      professionsKnown: false,
      languages: [],
    });
    const r = assess([need], supply({ workers: [speaks, silent] })).requirements[0];
    expect(r.headcountGap.unknownWorkerIds).toEqual(["w-speaks", "w-silent"]);
    expect(r.languageGaps[0].matchedWorkerIds).toEqual([]);
    expect(r.languageGaps[0].unknownWorkerIds).toEqual(["w-speaks"]);
  });
});
