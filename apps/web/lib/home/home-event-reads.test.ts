import { describe, expect, it, vi } from "vitest";

// Model a fresh React request per render. Only the framework boundary and
// unrelated reads are mocked. Both regions use the real feed and projection.
const request = vi.hoisted(() => ({ memo: new Map<unknown, unknown>(), client: vi.fn() }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (fn: () => unknown) => () => {
    if (!request.memo.has(fn)) request.memo.set(fn, fn());
    return request.memo.get(fn);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: request.client }));
vi.mock("@/lib/data/worker-core", () => ({ readWorkerCoreRow: async () => ({ ok: true, value: null }) }));
vi.mock("@/lib/evidence/confirmed-work-read", () => ({ readConfirmedWorkBySkill: vi.fn() }));
vi.mock("@/lib/journal/entry-skill-link-read", () => ({ readEntrySkillSlugs: vi.fn() }));
vi.mock("@/lib/journal/journal-list-core", () => ({ listJournalEntries: vi.fn() }));
vi.mock("@/lib/today/today-server", () => ({}));
vi.mock("@/lib/education/cohort-join", () => ({ readJoinableCohorts: vi.fn() }));
vi.mock("@/lib/projects/worker-project-access", () => ({ listWorkerProjectsResult: vi.fn() }));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: vi.fn() }));

import { loadConsequenceTrace } from "./consequence-trace-server";
import { loadHomeBecause } from "./home-server";

async function render(person: string, outcome: "event" | "empty" | "error" | "chat") {
  request.memo.clear();
  const selects: string[] = [];
  request.client.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: person } } }) },
    from: (table: string) => ({
      select: (_columns: string, options?: { head: boolean }) => {
        selects.push(table + (options?.head ? ":count" : ":list"));
        if (table === "conversation_participants") throw new Error("visibility unavailable");
        return {
          is: () => ({ count: outcome === "event" ? 1 : 0, error: null }),
          order: () => ({
            limit: (limit: number) => {
              if (limit !== 20 || outcome === "error") throw new Error("unavailable");
              return { error: null, data: outcome === "empty" ? [] : [{
                id: person, recipient_profile_id: person, entity_id: "booking",
                event_type: "booking_accepted", entity_type: outcome === "chat" ? "conversation" : "booking_request",
                created_at: new Date().toISOString(), read_at: null,
                metadata: outcome === "chat" ? { conversationId: "00000000-0000-4000-8000-000000000001" } : {},
              }] };
            },
          }),
        };
      },
    }),
  });
  const [trace, because] = await Promise.all([loadConsequenceTrace(), loadHomeBecause()]);
  return { trace, because, selects };
}

describe("the two personal home regions", () => {
  it("uses one list without an unread count per request and reads afresh for the next person", async () => {
    for (const person of ["first", "second"]) {
      const { trace, because, selects } = await render(person, "event");
      expect(trace).toMatchObject({ kind: "known", items: [{ id: "event:" + person }] });
      expect(because).toMatchObject({ kind: "known", causes: [{ id: person }] });
      expect(selects).toEqual(["notification_events:list"]);
    }
  });

  it("leaves both regions unknown when conversation visibility cannot be checked", async () => {
    const { trace, because, selects } = await render("first", "chat");
    expect(selects).toEqual(["notification_events:list", "conversation_participants:list"]);
    expect(trace).toMatchObject({ eventsUnknown: true, items: [] });
    expect(because.kind).toBe("unknown");
  });

  it("reports an unavailable feed separately from a successful empty one", async () => {
    const failed = await render("first", "error");
    expect(failed.trace).toMatchObject({ eventsUnknown: true });
    expect(failed.because.kind).toBe("unknown");
    const empty = await render("first", "empty");
    expect(empty.trace).toMatchObject({ eventsUnknown: false, items: [] });
    expect(empty.because).toMatchObject({ kind: "known", events: [], causes: [] });
  });
});
