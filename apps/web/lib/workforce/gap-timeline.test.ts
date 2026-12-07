import { describe, expect, it } from "vitest";

import type {
  FutureWorkEntry,
  WorkforceRequirement,
} from "@/lib/workforce/future-work-model";
import {
  assessCapacity,
  matchConcurrentSlots,
  type RequirementCapacity,
  type WorkerCapacityInput,
  type WorkforceSupply,
} from "@/lib/workforce/capacity-model";
import {
  AGENCY_SHORTFALL_THRESHOLD,
  CRITICAL_SHORTFALL_RATIO,
  buildGapTimeline,
  recommendActions,
  requirementProvenShortfall,
} from "@/lib/workforce/gap-timeline";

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
    startDate: "2026-08-05", // Wednesday
    endDate: "2026-08-18",
    location: { country: "DE", city: null },
    hoursPerWeek: 40,
    shifts: [],
    teamSize: 2,
    teamSizeSource: "payload_stated",
    teamShape: "team",
    requiredSkills: ["concrete-pouring"],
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
    skills: ["concrete-pouring"],
    certificates: [],
    languages: [],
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
    skills: ["concrete-pouring"],
    professions: ["concrete_worker"],
    certificates: [],
    languages: [],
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
    confirmedWorkHistoryCount: 0,
    ...overrides,
  };
}

function supply(overrides?: Partial<WorkforceSupply>): WorkforceSupply {
  return { workers: [], assignments: [], brigades: [], ...overrides };
}

/* ------------------------------------------------------------------ */
/* buildGapTimeline                                                     */
/* ------------------------------------------------------------------ */

describe("buildGapTimeline", () => {
  it("buckets by Monday weeks covering the need band", () => {
    const entries = [entry()];
    const assessment = assessCapacity([requirement()], supply(), { entries });
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.granularity).toBe("week");
    // 2026-08-05 (Wed) → week of Mon 2026-08-03; band ends 2026-08-18 →
    // week of Mon 2026-08-17.
    expect(timeline.buckets.map((b) => b.bucketStart)).toEqual([
      "2026-08-03",
      "2026-08-10",
      "2026-08-17",
    ]);
    expect(timeline.buckets[0].bucketEnd).toBe("2026-08-09");
  });

  it("month buckets when asked", () => {
    const entries = [entry({ startDate: "2026-08-20", endDate: "2026-09-10" })];
    const assessment = assessCapacity([requirement()], supply(), { entries });
    const timeline = buildGapTimeline(entries, assessment, { granularity: "month" });
    expect(timeline.buckets.map((b) => b.bucketStart)).toEqual([
      "2026-08-01",
      "2026-09-01",
    ]);
  });

  it("reports per-bucket required/matched/shortfall + missing skills", () => {
    const entries = [entry()];
    const assessment = assessCapacity(
      [requirement()],
      supply({ workers: [worker({ skills: [] })] }), // fits by profession, lacks skill
      { entries },
    );
    const timeline = buildGapTimeline(entries, assessment);
    const bucket = timeline.buckets[0];
    expect(bucket.entryIds).toEqual(["demand:d1"]);
    expect(bucket.requiredHeadcount).toBe(2);
    expect(bucket.matchedHeadcount).toBe(1);
    expect(bucket.shortfall).toBe(1);
    expect(bucket.missingSkills).toEqual(["concrete-pouring"]);
  });

  it("riskDate = the need start inside the first shortfall bucket (never before the need)", () => {
    const entries = [entry()]; // starts Wed 2026-08-05, bucket starts Mon 08-03
    const assessment = assessCapacity([requirement()], supply(), { entries });
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBe("2026-08-05");
  });

  it("riskDate is null when capacity always suffices", () => {
    const entries = [entry()];
    const assessment = assessCapacity(
      [requirement()],
      supply({ workers: [worker(), worker({ workerId: "w2" })] }),
      { entries },
    );
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBeNull();
    expect(timeline.buckets.every((b) => b.riskLevel === "ok")).toBe(true);
  });

  it("risk levels: ok / tight / critical with the documented thresholds", () => {
    // 1 short of 10 = 10% → tight (<= CRITICAL_SHORTFALL_RATIO of 20%)
    const entries = [entry()];
    const nineWorkers = Array.from({ length: 9 }, (_, i) =>
      worker({ workerId: `w${i}` }),
    );
    const tight = buildGapTimeline(
      entries,
      assessCapacity([requirement({ headcount: 10 })], supply({ workers: nineWorkers }), {
        entries,
      }),
    );
    expect(tight.buckets[0].riskLevel).toBe("tight");

    // 5 short of 10 = 50% > 20% → critical
    const critical = buildGapTimeline(
      entries,
      assessCapacity(
        [requirement({ headcount: 10 })],
        supply({ workers: nineWorkers.slice(0, 5) }),
        { entries },
      ),
    );
    expect(critical.buckets[0].riskLevel).toBe("critical");
    expect(CRITICAL_SHORTFALL_RATIO).toBe(0.2);
  });

  it("a supervisor shortfall escalates the bucket to critical", () => {
    const entries = [entry()];
    const assessment = assessCapacity(
      [
        requirement({ headcount: 1 }),
        requirement({
          id: "demand:d1#supervisor",
          kind: "supervisor",
          professionSlug: "foreman",
          headcount: 1,
          skills: [],
        }),
      ],
      supply({ workers: [worker()] }), // covers crew, cannot supervise
      { entries },
    );
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.buckets[0].riskLevel).toBe("critical");
  });

  it("undated needs are reported honestly outside the timeline", () => {
    const undatedEntry = entry({ id: "demand:d2", sourceId: "d2", startDate: null, endDate: null });
    const entries = [entry(), undatedEntry];
    const assessment = assessCapacity(
      [requirement(), requirement({ id: "r2", entryId: "demand:d2" })],
      supply(),
      { entries },
    );
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.undatedEntryIds).toEqual(["demand:d2"]);
    expect(timeline.buckets.every((b) => !b.entryIds.includes("demand:d2"))).toBe(true);
  });

  it("no dated requirements → empty timeline, null riskDate", () => {
    const undatedEntry = entry({ startDate: null, endDate: null });
    const assessment = assessCapacity([requirement()], supply(), {
      entries: [undatedEntry],
    });
    const timeline = buildGapTimeline([undatedEntry], assessment);
    expect(timeline.buckets).toEqual([]);
    expect(timeline.riskDate).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* recommendActions                                                     */
/* ------------------------------------------------------------------ */

describe("recommendActions", () => {
  const entries = [entry()];

  it("assign_existing_worker when eligible capacity exists", () => {
    const assessment = assessCapacity(
      [requirement()],
      supply({ workers: [worker()] }),
      { entries },
    );
    const actions = recommendActions(assessment);
    const assign = actions.find((a) => a.type === "assign_existing_worker");
    expect(assign).toBeTruthy();
    expect(assign!.evidence.workerIds).toEqual(["w1"]);
    expect(assign!.evidence.gapKind).toBe("headcount");
  });

  it("transfer_from_project when fitting workers are committed elsewhere", () => {
    const assessment = assessCapacity(
      [requirement()],
      supply({
        workers: [
          worker({
            plannedCommitments: [{ startDate: "2026-08-01", endDate: "2026-08-30" }],
          }),
        ],
      }),
      { entries },
    );
    const actions = recommendActions(assessment);
    const transfer = actions.find((a) => a.type === "transfer_from_project");
    expect(transfer).toBeTruthy();
    expect(transfer!.evidence.workerIds).toEqual(["w1"]);
  });

  it("form_brigade for brigade-shaped needs with a partial brigade", () => {
    const assessment = assessCapacity(
      [requirement({ headcount: 3, teamShape: "brigade" })],
      supply({
        workers: [worker({ workerId: "a", brigadeIds: ["b1"] })],
        brigades: [{ brigadeId: "b1", memberWorkerIds: ["a"] }],
      }),
      { entries },
    );
    const actions = recommendActions(assessment);
    expect(actions.some((a) => a.type === "form_brigade")).toBe(true);
  });

  it("train_existing_worker when a skill gap has near-miss workers", () => {
    const assessment = assessCapacity(
      [
        requirement({
          professionSlug: null,
          skills: ["concrete-pouring", "formwork", "waterproofing", "precast-install"],
        }),
      ],
      supply({
        workers: [worker({ workerId: "learner", professions: [], skills: ["concrete-pouring"] })],
      }),
      { entries },
    );
    const actions = recommendActions(assessment);
    const train = actions.find((a) => a.type === "train_existing_worker");
    expect(train).toBeTruthy();
    expect(train!.evidence.gapKind).toBe("skill");
    expect(train!.evidence.workerIds).toEqual(["learner"]);
  });

  it("HARD RULE: create_position ONLY from a human-confirmed gap", () => {
    // Same shortfall, unconfirmed → NO create_position.
    const suggested = assessCapacity(
      [requirement({ status: "suggested" })],
      supply(),
      { entries },
    );
    expect(
      recommendActions(suggested).some((a) => a.type === "create_position"),
    ).toBe(false);

    const edited = assessCapacity([requirement({ status: "edited" })], supply(), {
      entries,
    });
    expect(
      recommendActions(edited).some((a) => a.type === "create_position"),
    ).toBe(false);

    // Confirmed + shortfall → create_position with evidence.
    const confirmed = assessCapacity(
      [requirement({ status: "confirmed" })],
      supply(),
      { entries },
    );
    const create = recommendActions(confirmed).find(
      (a) => a.type === "create_position",
    );
    expect(create).toBeTruthy();
    expect(create!.evidence.shortfall).toBe(2);

    // Confirmed but NO shortfall → no create_position either.
    const covered = assessCapacity(
      [requirement({ status: "confirmed" })],
      supply({ workers: [worker(), worker({ workerId: "w2" })] }),
      { entries },
    );
    expect(
      recommendActions(covered).some((a) => a.type === "create_position"),
    ).toBe(false);
  });

  it(`engage_staffing_agency on big shortfalls (>= ${AGENCY_SHORTFALL_THRESHOLD} or >= half)`, () => {
    const big = assessCapacity([requirement({ headcount: 6 })], supply(), { entries });
    expect(
      recommendActions(big).some((a) => a.type === "engage_staffing_agency"),
    ).toBe(true);

    // 1 short of 4 (25%, < 5 heads and < half) → no agency suggestion.
    const small = assessCapacity(
      [requirement({ headcount: 4 })],
      supply({
        workers: [worker(), worker({ workerId: "w2" }), worker({ workerId: "w3" })],
      }),
      { entries },
    );
    expect(
      recommendActions(small).some((a) => a.type === "engage_staffing_agency"),
    ).toBe(false);
  });

  it("engage_partner when the demand itself expects an external partner", () => {
    const assessment = assessCapacity(
      [requirement({ partnerNeeded: true })],
      supply({ workers: [worker(), worker({ workerId: "w2" })] }),
      { entries },
    );
    expect(
      recommendActions(assessment).some((a) => a.type === "engage_partner"),
    ).toBe(true);
  });

  it("every action carries a reason and evidencing gap", () => {
    const assessment = assessCapacity(
      [requirement({ status: "confirmed", headcount: 6, partnerNeeded: true })],
      supply({ workers: [worker()] }),
      { entries },
    );
    for (const action of recommendActions(assessment)) {
      expect(action.reason.length).toBeGreaterThan(0);
      expect(action.requirementId).toBe("demand:d1#crew#concrete_worker");
      expect(action.entryId).toBe("demand:d1");
      expect(action.evidence.gapKind).toBeTruthy();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Proven vs unknown shortfall (SEP-7)                                  */
/* ------------------------------------------------------------------ */

describe("an unknown-only shortfall is never a dated, critical risk", () => {
  const entries = [entry()];
  const unknownWorker = (id: string) =>
    worker({ workerId: id, availabilityStatus: null });

  it("every missing head is an unknown worker → ok, no riskDate, no hiring", () => {
    const assessment = assessCapacity(
      [requirement({ headcount: 2, status: "confirmed" })],
      supply({ workers: [unknownWorker("u1"), unknownWorker("u2")] }),
      { entries },
    );
    expect(assessment.requirements[0].headcountGap.shortfall).toBe(2);
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBeNull();
    expect(timeline.buckets.every((b) => b.riskLevel === "ok")).toBe(true);
    // What was read is still reported: the bucket shortfall stays.
    expect(timeline.buckets[0].shortfall).toBe(2);
    expect(timeline.buckets[0].missingSkills).toEqual([]);
    const types = recommendActions(assessment).map((a) => a.type);
    expect(types).not.toContain("create_position");
    expect(types).not.toContain("engage_staffing_agency");
  });

  it("a proven part of the shortfall still dates the risk and sets severity", () => {
    const assessment = assessCapacity(
      [requirement({ headcount: 3 })],
      supply({ workers: [unknownWorker("u1")] }),
      { entries },
    );
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBe("2026-08-05");
    // 2 of 3 proven short → ratio above the critical threshold.
    expect(timeline.buckets[0].riskLevel).toBe("critical");
  });

  it("no supply at all is still critical from the need start", () => {
    const assessment = assessCapacity([requirement()], supply(), { entries });
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBe("2026-08-05");
    expect(timeline.buckets[0].riskLevel).toBe("critical");
  });

  it("a transfer is not suggested for an unknown-only shortfall", () => {
    const assessment = assessCapacity(
      [requirement({ headcount: 2 })],
      supply({
        workers: [
          unknownWorker("u1"),
          worker({
            workerId: "busy",
            plannedCommitments: [{ startDate: "2026-08-01", endDate: "2026-08-30" }],
          }),
        ],
      }),
      { entries },
    );
    // Shortfall 2 on what was read, 1 unknown → proven 1: transfer stays.
    expect(
      recommendActions(assessment).some((a) => a.type === "transfer_from_project"),
    ).toBe(true);
    const onlyUnknown = assessCapacity(
      [requirement({ headcount: 1 })],
      supply({
        workers: [
          unknownWorker("u1"),
          worker({
            workerId: "busy",
            plannedCommitments: [{ startDate: "2026-08-01", endDate: "2026-08-30" }],
          }),
        ],
      }),
      { entries },
    );
    expect(
      recommendActions(onlyUnknown).some((a) => a.type === "transfer_from_project"),
    ).toBe(false);
  });
});

describe("brigade gaps follow the same unknown rule", () => {
  const entries = [entry()];

  it("members whose availability is unknown are unknown brigade capacity, not a reason to complete it", () => {
    const assessment = assessCapacity(
      [requirement({ headcount: 2, teamShape: "brigade" })],
      supply({
        workers: [
          worker({ workerId: "a", brigadeIds: ["b1"] }),
          worker({ workerId: "u", availabilityStatus: null, brigadeIds: ["b1"] }),
        ],
        brigades: [{ brigadeId: "b1", memberWorkerIds: ["a", "u"] }],
      }),
      { entries },
    );
    const gap = assessment.requirements[0].brigadeGap!;
    expect(gap.matchedWorkerIds).toEqual(["a"]);
    expect(gap.unknownWorkerIds).toEqual(["u"]);
    expect(recommendActions(assessment).some((a) => a.type === "form_brigade")).toBe(
      false,
    );
  });

  it("members whose fit is unknown (skills source did not answer) are unknown too", () => {
    const assessment = assessCapacity(
      [requirement({ headcount: 2, teamShape: "brigade", professionSlug: null })],
      supply({
        workers: [
          worker({ workerId: "a", brigadeIds: ["b1"] }),
          worker({
            workerId: "f",
            skills: [],
            professions: [],
            skillsKnown: false,
            brigadeIds: ["b1"],
          }),
        ],
        brigades: [{ brigadeId: "b1", memberWorkerIds: ["a", "f"] }],
      }),
      { entries },
    );
    expect(assessment.requirements[0].brigadeGap!.unknownWorkerIds).toEqual(["f"]);
    expect(recommendActions(assessment).some((a) => a.type === "form_brigade")).toBe(
      false,
    );
  });

  it("a brigade still short after counting unknown members is still a reason", () => {
    const assessment = assessCapacity(
      [requirement({ headcount: 3, teamShape: "brigade" })],
      supply({
        workers: [
          worker({ workerId: "a", brigadeIds: ["b1"] }),
          worker({ workerId: "u", availabilityStatus: null, brigadeIds: ["b1"] }),
        ],
        brigades: [{ brigadeId: "b1", memberWorkerIds: ["a", "u"] }],
      }),
      { entries },
    );
    expect(recommendActions(assessment).some((a) => a.type === "form_brigade")).toBe(
      true,
    );
  });
});

describe("a worker already on the assessed project is not a transfer candidate", () => {
  const projectEntry = entry({ id: "project:p1", source: "project", sourceId: "p1" });
  const projectRequirement = requirement({
    id: "project:p1#crew#concrete_worker",
    entryId: "project:p1",
    headcount: 2,
  });
  const committed = (projectId: string) =>
    worker({
      plannedCommitments: [
        { startDate: "2026-08-01", endDate: "2026-08-30", projectId },
      ],
    });

  it("commitment on THIS project → covers it, no transfer", () => {
    const assessment = assessCapacity(
      [projectRequirement],
      supply({ workers: [committed("p1")] }),
      { entries: [projectEntry] },
    );
    const rc = assessment.requirements[0];
    expect(rc.matchedWorkerIds).toEqual(["w1"]);
    expect(rc.busyMatchedWorkerIds).toEqual([]);
    expect(
      recommendActions(assessment).some((a) => a.type === "transfer_from_project"),
    ).toBe(false);
  });

  it("the same via a supply assignment carrying the project id", () => {
    const assessment = assessCapacity(
      [projectRequirement],
      supply({
        workers: [worker()],
        assignments: [
          { workerId: "w1", startDate: "2026-08-01", endDate: "2026-08-30", projectId: "p1" },
        ],
      }),
      { entries: [projectEntry] },
    );
    expect(assessment.requirements[0].busyMatchedWorkerIds).toEqual([]);
  });

  it("commitment on ANOTHER project → transfer is suggested", () => {
    const assessment = assessCapacity(
      [projectRequirement],
      supply({ workers: [committed("p2")] }),
      { entries: [projectEntry] },
    );
    expect(assessment.requirements[0].busyMatchedWorkerIds).toEqual(["w1"]);
    expect(
      recommendActions(assessment).some((a) => a.type === "transfer_from_project"),
    ).toBe(true);
  });

  it("unknown availability + commitment only on THIS project → unknown, not busy", () => {
    const assessment = assessCapacity(
      [projectRequirement],
      supply({
        workers: [
          worker({
            availabilityStatus: null,
            plannedCommitments: [
              { startDate: "2026-08-01", endDate: "2026-08-30", projectId: "p1" },
            ],
          }),
        ],
      }),
      { entries: [projectEntry] },
    );
    const rc = assessment.requirements[0];
    expect(rc.busyMatchedWorkerIds).toEqual([]);
    expect(rc.unknownAvailabilityWorkerIds).toEqual(["w1"]);
  });
});

describe("review round 5: one worker per slot, every proven shortage counts", () => {
  const projectEntry = entry({ id: "project:p1", source: "project", sourceId: "p1" });
  const crew = requirement({
    id: "project:p1#crew#concrete_worker",
    entryId: "project:p1",
    headcount: 1,
  });
  const supervisor = requirement({
    id: "project:p1#supervisor",
    entryId: "project:p1",
    kind: "supervisor",
    professionSlug: "foreman",
    headcount: 1,
    skills: [],
  });
  // On the assessed project already, fits the crew line AND can supervise.
  const both = (id: string) =>
    worker({
      workerId: id,
      professions: ["concrete_worker", "foreman"],
      plannedCommitments: [{ startDate: "2026-08-01", endDate: "2026-08-30", projectId: "p1" }],
    });

  it("one worker qualifying for crew and supervisor covers one of the two slots", () => {
    const a = assessCapacity([crew, supervisor], supply({ workers: [both("w1")] }), {
      entries: [projectEntry],
    });
    const covered = a.requirements.reduce(
      (n, r) => n + (r.headcountRequired - r.headcountGap.shortfall),
      0,
    );
    expect(covered).toBe(1);
    expect(a.totalHeadcountShortfall).toBe(1);
    // The scarcer supervisor slot takes them; the crew line is short.
    const sup = a.requirements.find((r) => r.requirementKind === "supervisor")!;
    expect(sup.supervisorGap!.matchedWorkerIds).toEqual(["w1"]);
    expect(a.requirements.find((r) => r.requirementKind === "crew")!.matchedWorkerIds).toEqual([]);
  });

  it("two such workers cover both slots; needs that do not overlap may share one worker", () => {
    const two = assessCapacity([crew, supervisor], supply({ workers: [both("w1"), both("w2")] }), {
      entries: [projectEntry],
    });
    expect(two.totalHeadcountShortfall).toBe(0);
    const later = entry({ id: "demand:later", startDate: "2026-10-05", endDate: "2026-10-09" });
    const apart = assessCapacity(
      [crew, requirement({ id: "demand:later#crew", entryId: "demand:later", headcount: 1 })],
      supply({ workers: [worker({ workerId: "w1" })] }),
      { entries: [projectEntry, later] },
    );
    expect(apart.totalHeadcountShortfall).toBe(0);
  });

  it("a proven certificate shortage still dates the risk and is critical", () => {
    const entries = [entry()];
    const assessment = assessCapacity(
      [requirement({ headcount: 1, certificates: ["SCC certificate"] })],
      supply({ workers: [worker({ certificates: [] })] }),
      { entries },
    );
    // The certificate is per-slot mandatory (`slotQualification`): a worker
    // without it fills no slot, so the headcount is short as well.
    expect(assessment.requirements[0].headcountGap.shortfall).toBe(1);
    expect(assessment.requirements[0].certificateGaps[0].shortfall).toBe(1);
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBe("2026-08-05");
    expect(timeline.buckets[0].riskLevel).toBe("critical");
  });

  it("an unknown-only certificate shortage stays ok and undated", () => {
    const entries = [entry()];
    const assessment = assessCapacity(
      [requirement({ headcount: 1, certificates: ["SCC certificate"] })],
      supply({ workers: [worker({ certificates: [], certificatesKnown: false })] }),
      { entries },
    );
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBeNull();
    expect(timeline.buckets[0].riskLevel).toBe("ok");
  });

  it("the brigade chosen is the one that could cover the need with its unknown members", () => {
    const assessment = assessCapacity(
      [requirement({ headcount: 3, teamShape: "brigade" })],
      supply({
        workers: [
          worker({ workerId: "a1", brigadeIds: ["b-a"] }),
          worker({ workerId: "a2", brigadeIds: ["b-a"] }),
          worker({ workerId: "z1", brigadeIds: ["b-z"] }),
          worker({ workerId: "z2", availabilityStatus: null, brigadeIds: ["b-z"] }),
          worker({ workerId: "z3", availabilityStatus: null, brigadeIds: ["b-z"] }),
        ],
        brigades: [
          { brigadeId: "b-a", memberWorkerIds: ["a1", "a2"] },
          { brigadeId: "b-z", memberWorkerIds: ["z1", "z2", "z3"] },
        ],
      }),
      { entries: [entry()] },
    );
    const gap = assessment.requirements[0].brigadeGap!;
    expect(gap.subject).toBe("b-z");
    expect(gap.matchedWorkerIds).toEqual(["z1"]);
    expect(gap.unknownWorkerIds).toEqual(["z2", "z3"]);
    expect(recommendActions(assessment).some((a) => a.type === "form_brigade")).toBe(false);
  });

  it("on equal potential, the brigade with more confirmed members wins", () => {
    const assessment = assessCapacity(
      [requirement({ headcount: 2, teamShape: "brigade" })],
      supply({
        workers: [
          worker({ workerId: "a1", availabilityStatus: null, brigadeIds: ["b-a"] }),
          worker({ workerId: "a2", availabilityStatus: null, brigadeIds: ["b-a"] }),
          worker({ workerId: "z1", brigadeIds: ["b-z"] }),
          worker({ workerId: "z2", availabilityStatus: null, brigadeIds: ["b-z"] }),
        ],
        brigades: [
          { brigadeId: "b-a", memberWorkerIds: ["a1", "a2"] },
          { brigadeId: "b-z", memberWorkerIds: ["z1", "z2"] },
        ],
      }),
      { entries: [entry()] },
    );
    expect(assessment.requirements[0].brigadeGap!.subject).toBe("b-z");
  });

  it("a fitting worker with unknown availability committed elsewhere is not a transfer candidate", () => {
    const assessment = assessCapacity(
      [requirement({ id: "project:p1#crew", entryId: "project:p1", headcount: 1, status: "confirmed" })],
      supply({
        workers: [
          worker({
            availabilityStatus: null,
            plannedCommitments: [{ startDate: "2026-08-01", endDate: "2026-08-30", projectId: "p2" }],
          }),
        ],
      }),
      { entries: [projectEntry] },
    );
    const rc = assessment.requirements[0];
    expect(rc.busyMatchedWorkerIds).toEqual([]);
    expect(recommendActions(assessment).some((a) => a.type === "transfer_from_project")).toBe(false);
  });
});

describe("review round 6: a maximum matching per concurrency group", () => {
  const e = entry();
  const line = (id: string, over?: Partial<WorkforceRequirement>) =>
    requirement({ id, headcount: 1, certificates: [], languages: [], skills: [], ...over });
  const proven = (r: RequirementCapacity) => requirementProvenShortfall(r);

  it("A={1,3}, B={2,3}, C={1,2} is fully covered (the greedy order no longer invents a gap)", () => {
    const a = line("A", { professionSlug: "p-a" });
    const b = line("B", { professionSlug: "p-b" });
    const c = line("C", { professionSlug: "p-c" });
    const w = (id: string, professions: string[]) =>
      worker({ workerId: id, professions, skills: [] });
    const assessment = assessCapacity(
      [a, b, c],
      supply({ workers: [w("1", ["p-a", "p-c"]), w("2", ["p-b", "p-c"]), w("3", ["p-a", "p-b"])] }),
      { entries: [e] },
    );
    expect(assessment.totalHeadcountShortfall).toBe(0);
    expect(recommendActions(assessment).some((x) => x.type === "create_position")).toBe(false);
  });

  it("a certified worker goes to the line that needs the certificate", () => {
    const certLine = line("cert", { certificates: ["SCC certificate"], status: "confirmed" });
    const plain = line("plain", { status: "confirmed" });
    const assessment = assessCapacity(
      [plain, certLine],
      supply({
        workers: [
          worker({ workerId: "certified", certificates: ["SCC certificate"] }),
          worker({ workerId: "plain-worker", certificates: [] }),
        ],
      }),
      { entries: [e] },
    );
    expect(assessment.totalHeadcountShortfall).toBe(0);
    const byId = new Map(assessment.requirements.map((r) => [r.requirementId, r]));
    expect(byId.get("cert")!.matchedWorkerIds).toEqual(["certified"]);
    expect(byId.get("cert")!.certificateGaps[0].shortfall).toBe(0);
    expect(byId.get("plain")!.matchedWorkerIds).toEqual(["plain-worker"]);
  });

  it("supervisor + crew: the headcount and the supervisor gap read one predicate", () => {
    const crew = line("crew", { headcount: 2 });
    const sup = line("sup", { kind: "supervisor", professionSlug: "foreman" });
    const assessment = assessCapacity(
      [crew, sup],
      supply({
        workers: [
          worker({ workerId: "c1" }),
          worker({ workerId: "c2" }),
          // Supervises by skill only — not the foreman profession.
          worker({ workerId: "s1", professions: [], skills: ["site-supervision"] }),
        ],
      }),
      { entries: [e] },
    );
    expect(assessment.totalHeadcountShortfall).toBe(0);
    const s = assessment.requirements.find((r) => r.requirementId === "sup")!;
    expect(s.matchedWorkerIds).toEqual(["s1"]);
    expect(s.supervisorGap!.matchedWorkerIds).toEqual(s.headcountGap.matchedWorkerIds);
    expect(s.supervisorGap!.shortfall).toBe(s.headcountGap.shortfall);
  });

  it("one unknown worker and two concurrent one-person crews → one proven shortfall", () => {
    const assessment = assessCapacity(
      [line("x"), line("y")],
      supply({ workers: [worker({ workerId: "u", availabilityStatus: null })] }),
      { entries: [e] },
    );
    const total = assessment.requirements.reduce((n, r) => n + proven(r), 0);
    expect(total).toBe(1);
    const timeline = buildGapTimeline([e], assessment);
    expect(timeline.riskDate).not.toBeNull();
  });

  it("a confirmed line keeps its only worker over a suggested line", () => {
    const assessment = assessCapacity(
      // The suggested line is a supervisor line, which would otherwise go first.
      [
        line("confirmed-crew", { status: "confirmed", professionSlug: "foreman" }),
        line("suggested-sup", { kind: "supervisor", professionSlug: "foreman" }),
      ],
      supply({ workers: [worker({ workerId: "only", professions: ["foreman"] })] }),
      { entries: [e] },
    );
    const byId = new Map(assessment.requirements.map((r) => [r.requirementId, r]));
    expect(byId.get("confirmed-crew")!.matchedWorkerIds).toEqual(["only"]);
    expect(byId.get("confirmed-crew")!.headcountGap.shortfall).toBe(0);
    expect(byId.get("suggested-sup")!.headcountGap.shortfall).toBe(1);
    expect(recommendActions(assessment).some((x) => x.type === "create_position")).toBe(false);
  });

  it("matchConcurrentSlots: confirmed first in both runs; unknown capacity is never negative", () => {
    const m = matchConcurrentSlots([
      { requirementId: "r1", kind: "crew", status: "confirmed", headcount: 2, start: null, end: null, proven: ["a"], unknown: ["b", "c"] },
      { requirementId: "r2", kind: "crew", status: "suggested", headcount: 1, start: null, end: null, proven: ["b"], unknown: ["a"] },
    ]);
    const r1 = m.lines.get("r1")!;
    const r2 = m.lines.get("r2")!;
    expect(r1.provenMatched).toEqual(["a"]);
    expect(r1.provenRunShortfall).toBe(1);
    // With the unknown workers, r1 takes a and c, and r2 keeps b.
    expect(r1.potentialShortfall).toBe(0);
    expect(r2.provenMatched).toEqual(["b"]);
    expect(r2.provenRunShortfall).toBe(0);
    expect(r2.potentialShortfall).toBe(0);
    // One segment of undated lines.
    expect(m.segments).toEqual([{ start: null, end: null, requirementIds: ["r1", "r2"] }]);
  });
});

describe("review round 7: headcount over elementary time segments", () => {
  const dated = (id: string, startDate: string, endDate: string) =>
    entry({ id: `demand:${id}`, sourceId: id, startDate, endDate });
  const line = (id: string, over?: Partial<WorkforceRequirement>) =>
    requirement({
      id,
      entryId: `demand:${id}`,
      headcount: 1,
      certificates: [],
      languages: [],
      skills: [],
      ...over,
    });

  it("a chain Aug 1–5 / 4–10 / 9–15 with one specialist and one other worker has no false gap", () => {
    const entries = [
      dated("a", "2026-08-01", "2026-08-05"),
      dated("b", "2026-08-04", "2026-08-10"),
      dated("c", "2026-08-09", "2026-08-15"),
    ];
    const assessment = assessCapacity(
      [
        line("a", { professionSlug: "rigger", status: "confirmed" }),
        line("b", { professionSlug: "helper", status: "confirmed" }),
        line("c", { professionSlug: "rigger", status: "confirmed" }),
      ],
      supply({
        workers: [
          worker({ workerId: "specialist", professions: ["rigger", "helper"], skills: [] }),
          worker({ workerId: "other", professions: ["helper"], skills: [] }),
        ],
      }),
      { entries },
    );
    // A and C never overlap, so the specialist serves both; B overlaps each
    // of them only where the other worker is free to take it.
    expect(assessment.totalHeadcountShortfall).toBe(0);
    expect(assessment.requirements.every((r) => requirementProvenShortfall(r) === 0)).toBe(true);
    expect(buildGapTimeline(entries, assessment).riskDate).toBeNull();
    expect(recommendActions(assessment).some((x) => x.type === "create_position")).toBe(false);
  });

  it("the segments are elementary: boundaries at every start and the day after every end", () => {
    const m = matchConcurrentSlots([
      { requirementId: "a", kind: "crew", status: "confirmed", headcount: 1, start: "2026-08-01", end: "2026-08-05", proven: ["s"], unknown: [] },
      { requirementId: "b", kind: "crew", status: "confirmed", headcount: 1, start: "2026-08-04", end: "2026-08-10", proven: ["s", "o"], unknown: [] },
      { requirementId: "c", kind: "crew", status: "confirmed", headcount: 1, start: "2026-08-09", end: "2026-08-15", proven: ["s"], unknown: [] },
    ]);
    expect(m.segments.map((x) => [x.start, x.end, x.requirementIds.join("+")])).toEqual([
      ["2026-08-01", "2026-08-03", "a"],
      ["2026-08-04", "2026-08-05", "a+b"],
      ["2026-08-06", "2026-08-08", "b"],
      ["2026-08-09", "2026-08-10", "b+c"],
      ["2026-08-11", "2026-08-15", "c"],
    ]);
    for (const id of ["a", "b", "c"]) expect(m.lines.get(id)!.provenRunShortfall).toBe(0);
  });

  it("a real overlap is still one worker, one slot", () => {
    const m = matchConcurrentSlots([
      { requirementId: "a", kind: "crew", status: "confirmed", headcount: 1, start: "2026-08-01", end: "2026-08-05", proven: ["s"], unknown: [] },
      { requirementId: "b", kind: "crew", status: "confirmed", headcount: 1, start: "2026-08-05", end: "2026-08-07", proven: ["s"], unknown: [] },
    ]);
    // Aug 5 is shared: one of the two lines is short there.
    expect(m.lines.get("a")!.provenRunShortfall + m.lines.get("b")!.provenRunShortfall).toBe(1);
  });

  it("a suggested line cannot take a confirmed line's only potential worker", () => {
    const e = dated("x", "2026-08-03", "2026-08-07");
    const assessment = assessCapacity(
      [
        // Confirmed: the worker's certificate source did not answer → unknown.
        line("confirmed-cert", { entryId: "demand:x", certificates: ["SCC certificate"], status: "confirmed" }),
        // Suggested: no certificate needed → the same worker is proven here.
        line("suggested-plain", { entryId: "demand:x", status: "suggested" }),
      ],
      supply({ workers: [worker({ workerId: "only", certificates: [], certificatesKnown: false })] }),
      { entries: [e] },
    );
    const byId = new Map(assessment.requirements.map((r) => [r.requirementId, r]));
    const confirmed = byId.get("confirmed-cert")!;
    const suggested = byId.get("suggested-plain")!;
    // The confirmed line keeps the worker as its potential capacity: no proven gap.
    expect(confirmed.headcountGap.shortfall).toBe(1);
    expect(confirmed.headcountGap.unknownCoverable).toBe(1);
    expect(requirementProvenShortfall(confirmed)).toBe(0);
    // The suggested line does not count that worker as covering it.
    expect(suggested.matchedWorkerIds).toEqual([]);
    expect(suggested.headcountGap.shortfall).toBe(1);
    expect(suggested.headcountGap.unknownCoverable).toBe(0);
  });

  it("placing the certified worker on another line does not create a certificate warning", () => {
    const entries = [
      dated("a", "2026-08-01", "2026-08-05"),
      dated("b", "2026-08-04", "2026-08-10"),
      dated("c", "2026-08-09", "2026-08-15"),
    ];
    const assessment = assessCapacity(
      [
        line("a", { certificates: ["SCC certificate"], status: "confirmed" }),
        line("b", { status: "confirmed" }),
        line("c", { certificates: ["SCC certificate"], status: "confirmed" }),
      ],
      supply({
        workers: [
          worker({ workerId: "certified", certificates: ["SCC certificate"] }),
          worker({ workerId: "plain", certificates: [] }),
        ],
      }),
      { entries },
    );
    // The certified worker serves A, then C (they never overlap); placing
    // them on A must not leave C "without the certificate".
    expect(assessment.totalHeadcountShortfall).toBe(0);
    for (const r of assessment.requirements) {
      for (const g of r.certificateGaps) {
        expect(g.shortfall).toBe(0);
        expect(g.matchedWorkerIds).toEqual(["certified"]);
      }
      expect(requirementProvenShortfall(r)).toBe(0);
    }
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBeNull();
    expect(timeline.buckets.every((x) => x.riskLevel === "ok")).toBe(true);
  });

  it("a rigging skill shortage is not manufactured by where the matching puts the rigger", () => {
    const e = dated("x", "2026-08-03", "2026-08-07");
    const assessment = assessCapacity(
      [
        // Only the rigger can do the helper line, so the matching gives them
        // to it; the rigging line is staffed by the second rigger.
        line("g-helper", { entryId: "demand:x", professionSlug: "helper" }),
        line("r-rigging", { entryId: "demand:x", professionSlug: "rigger", skills: ["rigging", "welding"] }),
      ],
      supply({
        workers: [
          worker({ workerId: "rigger", professions: ["rigger", "helper"], skills: ["rigging"] }),
          worker({ workerId: "welder", professions: ["rigger"], skills: ["welding"] }),
        ],
      }),
      { entries: [e] },
    );
    const byId = new Map(assessment.requirements.map((r) => [r.requirementId, r]));
    expect(byId.get("g-helper")!.matchedWorkerIds).toEqual(["rigger"]);
    expect(byId.get("r-rigging")!.matchedWorkerIds).toEqual(["welder"]);
    const rigging = byId.get("r-rigging")!.skillGaps.find((g) => g.subject === "rigging")!;
    expect(rigging.shortfall).toBe(0);
    expect(assessment.totalHeadcountShortfall).toBe(0);
    expect(buildGapTimeline([e], assessment).buckets.flatMap((b) => b.missingSkills)).toEqual([]);
  });

  it("an undated line competes with every dated segment and with the other undated lines", () => {
    const m = matchConcurrentSlots([
      { requirementId: "dated", kind: "crew", status: "confirmed", headcount: 1, start: "2026-08-01", end: "2026-08-02", proven: ["w"], unknown: [] },
      { requirementId: "undated", kind: "crew", status: "suggested", headcount: 1, start: null, end: null, proven: ["w"], unknown: [] },
    ]);
    expect(m.lines.get("dated")!.provenRunShortfall).toBe(0);
    // Short where the dated line holds the worker.
    expect(m.lines.get("undated")!.provenRunShortfall).toBe(1);
  });
});

describe("a skill-only gap is training advice, not a dated critical risk (review P2)", () => {
  // The fit rule accepts profession OR half the skills, so a skill is not
  // mandatory per head the way a certificate or supervision is. A line fully
  // staffed by a worker who fits by profession but lacks the line's skill is
  // staffed: the skill stays in missingSkills and training advice only.
  const entries = [entry()];
  const staffedByProfession = () =>
    assessCapacity(
      [requirement({ headcount: 1, status: "confirmed" })],
      supply({ workers: [worker({ skills: [] })] }),
      { entries },
    );

  it("a fully staffed line missing only a skill is ok and undated", () => {
    const assessment = staffedByProfession();
    const [r] = assessment.requirements;
    expect(r.headcountGap.shortfall).toBe(0);
    expect(r.skillGaps.find((g) => g.subject === "concrete-pouring")!.shortfall).toBe(1);
    expect(requirementProvenShortfall(r)).toBe(0);

    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBeNull();
    expect(timeline.buckets.every((b) => b.riskLevel === "ok")).toBe(true);
    // The missing skill is still reported.
    expect(timeline.buckets[0].missingSkills).toEqual(["concrete-pouring"]);
    // Nothing to hire for a staffed line.
    const types = recommendActions(assessment).map((a) => a.type);
    expect(types).not.toContain("create_position");
    expect(types).not.toContain("engage_staffing_agency");
  });

  it("the same skill gap still yields training advice for a near-miss worker", () => {
    const assessment = assessCapacity(
      [
        requirement({
          headcount: 1,
          status: "confirmed",
          skills: ["concrete-pouring", "formwork", "waterproofing", "precast-install"],
        }),
      ],
      supply({
        workers: [
          worker({ workerId: "w1", skills: [] }), // fits by profession
          worker({ workerId: "learner", professions: [], skills: ["formwork"] }), // 1 of 4: near miss
        ],
      }),
      { entries },
    );
    const [r] = assessment.requirements;
    expect(r.headcountGap.shortfall).toBe(0);
    expect(r.nearMissWorkerIds).toEqual(["learner"]);
    const timeline = buildGapTimeline(entries, assessment);
    expect(timeline.riskDate).toBeNull();
    expect(timeline.buckets.every((b) => b.riskLevel === "ok")).toBe(true);
    const train = recommendActions(assessment).find((a) => a.type === "train_existing_worker");
    expect(train?.evidence.gapKind).toBe("skill");
    expect(train?.evidence.workerIds).toEqual(["learner"]);
  });
});
