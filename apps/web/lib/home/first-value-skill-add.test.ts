import { describe, expect, it, vi } from "vitest";

import { addSkillThroughProfile, skillIdsFromSkillsAnswer, type SkillAddFetch } from "./first-value-skill-add";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function fakeRoute(getAnswer: Response, postStatus = 200) {
  const calls: { method: string; body: unknown }[] = [];
  const fetchFn: SkillAddFetch = vi.fn(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null });
    return method === "GET" ? getAnswer : json(postStatus, { ok: postStatus === 200 });
  });
  return { fetchFn, calls };
}

describe("a chip tap writes the FRESH skill set, never the one the page was rendered with", () => {
  it("keeps a skill added elsewhere after the render (other tab, chat, profile picker)", async () => {
    // The page knew nothing; meanwhile "elsewhere-added" was saved in another tab.
    const { fetchFn, calls } = fakeRoute(
      json(200, { ok: true, skills: [{ skillId: "held-1" }, { skillId: "elsewhere-added" }] }),
    );
    const ok = await addSkillThroughProfile({ fetchFn, workerId: "w-1", addedSkillIds: ["added-here"], skillId: "new" });
    expect(ok).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);
    expect(calls[1].body).toEqual({ skillIds: ["held-1", "elsewhere-added", "added-here", "new"] });
  });

  it("does not bring back a skill removed elsewhere: the fresh read is the record", async () => {
    const { fetchFn, calls } = fakeRoute(json(200, { ok: true, skills: [] }));
    await addSkillThroughProfile({ fetchFn, workerId: "w-1", addedSkillIds: [], skillId: "new" });
    expect(calls[1].body).toEqual({ skillIds: ["new"] });
  });

  it("writes nothing when the fresh read fails or is unreadable", async () => {
    for (const answer of [json(500, { ok: false }), json(200, { ok: false }), json(200, { ok: true })]) {
      const { fetchFn, calls } = fakeRoute(answer);
      expect(await addSkillThroughProfile({ fetchFn, workerId: "w-1", addedSkillIds: [], skillId: "new" })).toBe(false);
      expect(calls.map((c) => c.method)).toEqual(["GET"]);
    }
  });

  it("reports a refused write as a failure", async () => {
    const { fetchFn } = fakeRoute(json(200, { ok: true, skills: [] }), 400);
    expect(await addSkillThroughProfile({ fetchFn, workerId: "w-1", addedSkillIds: [], skillId: "new" })).toBe(false);
  });

  it("reads only skill ids from the route's answer", () => {
    expect(skillIdsFromSkillsAnswer({ ok: true, skills: [{ skillId: "a" }, { skillId: 3 }, null, { skillId: "" }] })).toEqual(["a"]);
    expect(skillIdsFromSkillsAnswer(null)).toBeNull();
  });
});
