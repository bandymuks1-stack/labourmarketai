import { describe, expect, it } from "vitest";

import { companyRosterPeople, peopleOutsideTeams } from "@/lib/company/people-outside-teams";

const worker = (profileId: string, displayName: string | null, status = "active", email: string | null = null) => ({
  profileId,
  status,
  displayName,
  email,
});
const member = (profileId: string | null, name: string, role = "employee", isRegisteredOwner = false) => ({
  profileId,
  name,
  role,
  isRegisteredOwner,
});
const ok = (rows: ReturnType<typeof worker>[]) => ({ kind: "ok", rows });

describe("the company's people, from its own roster reads", () => {
  it("joins the legacy roster and the engagement-only members, once each, active only", () => {
    const roster = companyRosterPeople(
      ok([worker("pa", "Ana"), worker("pb", "Ben", "ended"), worker("pc", null, "active", "cy@x.lt")]),
      [member("pa", "Ana (member)"), member("pd", "Dora"), member("pe", "Eve", "manager"), member("po", "Owner", "owner", true)],
      50,
    );
    expect(roster).toEqual({
      people: [
        { profileId: "pa", name: "Ana" },
        { profileId: "pc", name: "cy" },
        { profileId: "pd", name: "Dora" },
      ],
      capped: false,
      incomplete: false,
    });
  });

  it("a failed engagement-members read keeps the legacy half and says the list is incomplete", () => {
    // getOrgMembersData answers members: [] when its read failed; that is
    // UNKNOWN, not "nobody joined by invitation".
    const roster = companyRosterPeople(ok([worker("pa", "Ana")]), [], 50, { membersReadFailed: true });
    expect(roster).toEqual({ people: [{ profileId: "pa", name: "Ana" }], capped: false, incomplete: true });
    expect(peopleOutsideTeams(roster, [])?.incomplete).toBe(true);
    expect(companyRosterPeople(ok([worker("pa", "Ana")]), [], 50)?.incomplete).toBe(false);
  });

  it("an unreadable roster is UNKNOWN, never an empty company", () => {
    expect(companyRosterPeople({ kind: "error" }, [member("pd", "Dora")], 50)).toBeNull();
    expect(companyRosterPeople(null, [], 50)).toBeNull();
  });

  it("a roster read that returned its whole bound says so", () => {
    const rows = Array.from({ length: 3 }, (_, i) => worker(`p${i}`, `P${i}`));
    expect(companyRosterPeople(ok(rows), null, 3)?.capped).toBe(true);
    expect(companyRosterPeople(ok(rows), null, 4)?.capped).toBe(false);
  });
});

describe("people outside every team", () => {
  const roster = companyRosterPeople(
    ok([worker("pa", "Ana"), worker("pb", "Ben"), worker("pc", "Cy")]),
    [member("pz", "Zed")],
    50,
  );

  it("is the roster minus every team member, by name", () => {
    expect(
      peopleOutsideTeams(roster, [{ members: [{ profileId: "pa" }] }, { members: [{ profileId: "pb" }] }]),
    ).toEqual({ people: [{ profileId: "pc", name: "Cy" }, { profileId: "pz", name: "Zed" }], capped: false, incomplete: false });
  });

  it("includes a person no invite picker held (joined by link, beyond the picker's bound)", () => {
    // Zed has only the canonical engagement; the teams' bounded pickers never named him.
    const out = peopleOutsideTeams(roster, [{ members: [{ profileId: "pa" }] }]);
    expect(out?.people.map((p) => p.profileId)).toContain("pz");
  });

  it("exists before the first team is created", () => {
    expect(peopleOutsideTeams(roster, [])?.people).toHaveLength(4);
  });

  it("an unreadable roster is UNKNOWN, never 'everyone is in a team'", () => {
    expect(peopleOutsideTeams(null, [{ members: [] }])).toBeNull();
  });

  it("carries the roster's bound", () => {
    expect(peopleOutsideTeams({ people: [], capped: true, incomplete: false }, [])).toEqual({ people: [], capped: true, incomplete: false });
  });
});
