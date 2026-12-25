import { describe, expect, it } from "vitest";

import type { JoinableCohort } from "@/lib/education/cohort-join-model";
import { professionsForSkill } from "@/lib/taxonomy/profession-skills";

import {
  HOME_LEARNING_GROUPS_NAMED,
  LEARNING_GROUPS_HREF,
  deriveSkillLearning,
  learningGroupHref,
} from "./skill-learning";

const cohort = (over: Partial<JoinableCohort> & { cohortId: string }): JoinableCohort => ({
  cohortName: `Group ${over.cohortId}`,
  programName: `Programme ${over.cohortId}`,
  institutionName: "Institution",
  targetProfessionSlug: "welder",
  startsOn: "2027-02-01",
  endsOn: null,
  open: true,
  myStatus: "none",
  ...over,
});

const ok = (cohorts: JoinableCohort[]) => ({ status: "ok" as const, cohorts });

describe("where a person can learn the next missing skill", () => {
  it("the fixture skill really is carried by the fixture professions (taxonomy mirror)", () => {
    expect(professionsForSkill("tig-welding")).toContain("welder");
    expect(professionsForSkill("tig-welding")).not.toContain("cook");
  });

  it("lists open groups whose programme prepares for a profession that uses the skill", () => {
    const out = deriveSkillLearning("tig-welding", ok([cohort({ cohortId: "a" }), cohort({ cohortId: "b", targetProfessionSlug: "cook" })]));
    expect(out).toEqual({
      kind: "groups",
      groups: [
        {
          cohortId: "a",
          cohortName: "Group a",
          programName: "Programme a",
          institutionName: "Institution",
          startsOn: "2027-02-01",
          professionSlug: "welder",
          requested: false,
          href: learningGroupHref("a"),
        },
      ],
      total: 1,
      allHref: LEARNING_GROUPS_HREF,
    });
  });

  it("each group opens the EXISTING join request on the profile, at that group", () => {
    expect(learningGroupHref("abc")).toBe("/dashboard/profile?joinCohort=abc#learner-cohort-abc");
    expect(LEARNING_GROUPS_HREF).toBe("/dashboard/profile#learner-cohort-join");
  });

  it("keeps the person's own pending request even when the group has closed, and marks it", () => {
    const out = deriveSkillLearning("tig-welding", ok([cohort({ cohortId: "p", open: false, myStatus: "requested" })]));
    expect(out?.kind).toBe("groups");
    if (out?.kind !== "groups") return;
    expect(out.groups[0].requested).toBe(true);
  });

  it("never offers a closed group the person cannot ask to join", () => {
    const out = deriveSkillLearning(
      "tig-welding",
      ok([cohort({ cohortId: "c", open: false, myStatus: "declined" }), cohort({ cohortId: "d", open: false })]),
    );
    expect(out).toEqual({ kind: "none" });
  });

  it("never offers an OPEN group that already declined this person (a new request may be refused)", () => {
    const out = deriveSkillLearning(
      "tig-welding",
      ok([cohort({ cohortId: "dec", open: true, myStatus: "declined" }), cohort({ cohortId: "fresh" })]),
    );
    expect(out?.kind).toBe("groups");
    if (out?.kind !== "groups") return;
    expect(out.groups.map((g) => g.cohortId)).toEqual(["fresh"]);
    expect(out.total).toBe(1);
    expect(deriveSkillLearning("tig-welding", ok([cohort({ cohortId: "dec", myStatus: "declined" })]))).toEqual({ kind: "none" });
  });

  it("a programme without a declared profession is not guessed into the list", () => {
    expect(deriveSkillLearning("tig-welding", ok([cohort({ cohortId: "x", targetProfessionSlug: null })]))).toEqual({ kind: "none" });
  });

  it("names at most a few groups in the reader's order and counts every match", () => {
    const many = ["1", "2", "3", "4"].map((id) => cohort({ cohortId: id }));
    const out = deriveSkillLearning("tig-welding", ok(many));
    expect(out?.kind).toBe("groups");
    if (out?.kind !== "groups") return;
    expect(out.groups.map((g) => g.cohortId)).toEqual(["1", "2", "3", "4"].slice(0, HOME_LEARNING_GROUPS_NAMED));
    expect(out.total).toBe(4);
  });

  it("an unknown skill (no profession carries it) honestly has no group", () => {
    expect(deriveSkillLearning("not-a-skill", ok([cohort({ cohortId: "a" })]))).toEqual({ kind: "none" });
  });

  it("a failed read is UNKNOWN, never 'no groups' (SEP-7)", () => {
    expect(deriveSkillLearning("tig-welding", { status: "unavailable" })).toEqual({ kind: "unknown" });
    expect(deriveSkillLearning("tig-welding", null)).toEqual({ kind: "unknown" });
  });

  it("a database without the join flow says nothing", () => {
    expect(deriveSkillLearning("tig-welding", { status: "not_available" })).toBeNull();
    expect(deriveSkillLearning("", ok([cohort({ cohortId: "a" })]))).toBeNull();
  });
});
