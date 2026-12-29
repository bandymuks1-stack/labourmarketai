import { beforeEach, describe, expect, it, vi } from "vitest";
import { readLearningCompass } from "./learning-compass";

const reads = vi.hoisted(() => ({
  education: vi.fn(), engagements: vi.fn(), context: vi.fn(), recs: vi.fn(), confirmed: vi.fn(),
  from: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "worker-profile" } } }) }, from: reads.from }),
}));
vi.mock("@/lib/worker/worker-education", () => ({ getOwnWorkerEducation: reads.education }));
vi.mock("@/lib/invitations/network", () => ({ listMyEngagements: reads.engagements }));
vi.mock("@/lib/opportunities/worker-subject", () => ({ buildOwnWorkerContext: reads.context }));
vi.mock("@/lib/opportunities/recommendations", () => ({ getWorkerJobRecommendations: reads.recs }));
vi.mock("@/lib/evidence/confirmed-work-read", () => ({ readConfirmedWorkBySkill: reads.confirmed }));

beforeEach(() => {
  vi.clearAllMocks();
  reads.education.mockResolvedValue({ kind: "ok", entries: [] });
  reads.engagements.mockResolvedValue([]);
  reads.context.mockResolvedValue({ workerId: "w", subject: { professionSlug: null, skills: [] }, worker: { availability_status: "unknown" } });
  reads.recs.mockResolvedValue({ kind: "no-worker" });
  reads.confirmed.mockResolvedValue(null);
  reads.from.mockImplementation(() => {
    const query = {
      select: () => query, eq: () => query, order: () => query, is: () => query, limit: () => query,
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(resolve),
    };
    return query;
  });
});

describe("the learning compass on the profile overview", () => {
  it("omits unrendered recommendations and evidence for a non-learner, sharing the profile's existing education read", async () => {
    const result = await readLearningCompass({ studentsOnly: true, education: Promise.resolve({ kind: "ok", entries: [] }) });
    expect(result.status).toBe("not-student");
    expect(reads.education).not.toHaveBeenCalled();
    expect(reads.engagements).toHaveBeenCalledOnce();
    for (const expensive of [reads.context, reads.recs, reads.confirmed, reads.from]) expect(expensive).not.toHaveBeenCalled();
  });

  it.each(["current education", "learner engagement", "full direction"])("keeps the existing full compass for %s", async (why) => {
    if (why === "current education") reads.education.mockResolvedValue({ kind: "ok", entries: [{
      institutionName: "Example College", programOrField: "Construction", educationTypeSlug: "course", isCurrent: true,
    }] });
    if (why === "learner engagement") reads.engagements.mockResolvedValue([{ relationshipSlug: "student", organizationName: "Example College" }]);
    const result = await readLearningCompass({ studentsOnly: why !== "full direction" });
    expect(result).toMatchObject({ status: "ok", student: why !== "full direction" });
    for (const retained of [reads.education, reads.engagements, reads.context, reads.recs, reads.confirmed]) expect(retained).toHaveBeenCalledOnce();
  });
});
