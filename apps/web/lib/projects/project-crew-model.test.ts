import { describe, expect, it } from "vitest";

import { CREW_PIN_FACES, crewPinHtml } from "@/components/app/market-map/crew-pin";
import { crewRequests, parseCrewRequest, WORLD_CREW_PROJECTS_MAX } from "@/lib/market-map/world-model";
import { crewAtPlace, crewOf } from "@/lib/projects/project-crew-model";
import type { TeamAssignmentRow } from "@/lib/projects/team-assignment-model";

const team = (id: string, members: string[]): TeamAssignmentRow => ({
  id, teamOrgId: `org-${id}`, teamName: `Team ${id}`, projectId: "p1", workObjectId: null, taskId: null, assignedAt: "",
  members: members.map((m) => ({ profileId: m, workerId: `w-${m}`, name: m })),
});
const single = (id: string) => ({ workerProfileId: id, workerId: `w-${id}`, name: id });
const photo = (workerId: string) => (workerId === "w-a" ? "https://x/a.jpg" : null);

const opens = () => true;

describe("the crew of a project on the map", () => {
  it("a person there with a team and alone is one person, shown with the team", () => {
    const crew = crewOf({ projectId: "p1", assignments: [single("a"), single("c")], teams: [team("t", ["a", "b"])], avatarOf: photo, opens });
    expect(crew.teams[0]?.members.map((m) => m.profileId)).toEqual(["a", "b"]);
    expect(crew.people.map((p) => p.profileId)).toEqual(["c"]);
    expect(crew.teams[0]?.members.map((m) => m.avatarUrl)).toEqual(["https://x/a.jpg", null]);
  });

  it("the same team on the project and on one of its tasks is listed once", () => {
    const crew = crewOf({ projectId: "p1", assignments: [], teams: [team("t", ["a"]), team("t", ["a"])], avatarOf: photo, opens });
    expect(crew.teams).toHaveLength(1);
  });

  it("a person in two teams is a full member of both", () => {
    const crew = crewOf({ projectId: "p1", assignments: [], teams: [team("t", ["a", "b"]), team("u", ["a"])], avatarOf: photo, opens });
    expect(crew.teams.map((t) => t.members.map((m) => m.profileId))).toEqual([["a", "b"], ["a"]]);
    expect(crewAtPlace([crew], true).faces).toHaveLength(2);
  });

  it("a place with two projects names each person once", () => {
    const one = crewOf({ projectId: "p1", assignments: [single("a")], teams: [], avatarOf: photo, opens });
    const two = crewOf({ projectId: "p2", assignments: [single("a"), single("b")], teams: [], avatarOf: photo, opens });
    expect(crewAtPlace([one, two], true).faces.map((p) => p.profileId)).toEqual(["a", "b"]);
  });

  it("someone the viewer may not open is still shown, with their photo and no link", () => {
    const crew = crewOf({ projectId: "p1", assignments: [single("c")], teams: [team("t", ["a"])], avatarOf: photo, opens: (id) => id === "w-c" });
    expect(crew.teams[0]?.members[0]).toEqual({ profileId: "a", workerId: null, name: "a", avatarUrl: "https://x/a.jpg" });
    expect(crew.people[0]?.workerId).toBe("w-c");
  });

  it("the shape carries no location of a person", () => {
    const crew = crewOf({ projectId: "p1", assignments: [single("a")], teams: [], avatarOf: photo, opens });
    expect(Object.keys(crew.people[0]!).sort()).toEqual(["avatarUrl", "name", "profileId", "workerId"]);
  });

  it("the pin escapes names and photo addresses and counts the rest", () => {
    const faces = Array.from({ length: CREW_PIN_FACES + 3 }, (_, i) => ({ profileId: String(i), workerId: null, name: "<b>", avatarUrl: i === 0 ? '"><script>' : null }));
    const html = crewPinHtml({ faces, complete: true });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>");
    expect(html).toContain("+3");
    // Not everyone was read: no number is claimed.
    expect(crewPinHtml({ faces, complete: false })).toContain(">+</span>");
    expect(crewAtPlace([undefined], true).complete).toBe(false);
  });

  it("a request names well-formed projects, each once, bounded", () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    expect(parseCrewRequest("x")).toEqual([]);
    expect(parseCrewRequest([id(1), id(1), "1; drop", 5])).toEqual([id(1)]);
    expect(parseCrewRequest(Array.from({ length: 90 }, (_, i) => id(i)))).toHaveLength(WORLD_CREW_PROJECTS_MAX);
    // All 130 projects in view are asked about, in requests the read takes whole.
    const all = Array.from({ length: 130 }, (_, i) => id(i));
    const asked = crewRequests([...all, id(1)]);
    expect(asked.flatMap((ids) => parseCrewRequest(ids))).toEqual(all);
    expect(crewRequests([])).toEqual([]);
  });
});
