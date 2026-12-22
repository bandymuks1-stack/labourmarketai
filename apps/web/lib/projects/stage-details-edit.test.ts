import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Owner order 2026-12-22: a stage's name and planned dates are changed where they are shown. */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

const rpc = vi.fn();
let stored: { name: string; planned_start: string | null; planned_end: string | null } | null;
let user: { id: string } | null;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: stored, error: null }) }) }),
    }),
    rpc,
  }),
}));

import { ProjectStagesPanel } from "@/components/app/project-stages-panel";
import { updateStageDetailsAction } from "@/lib/projects/stages-actions";
import type { ProjectStage } from "@/lib/projects/stages-model";

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ error: null });
  stored = { name: "Foundations", planned_start: "2027-01-10", planned_end: "2027-01-20" };
  user = { id: "u1" };
});

describe("updateStageDetailsAction", () => {
  it("moves the dates and keeps the name, through the one stage update", async () => {
    expect(
      await updateStageDetailsAction({ stageId: "s1", plannedStart: "2027-01-12", plannedEnd: "2027-01-25" }),
    ).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("update_project_stage_v1", {
      p_stage_id: "s1",
      p_name: "Foundations",
      p_planned_start: "2027-01-12",
      p_planned_end: "2027-01-25",
    });
  });

  it("renames without touching the dates", async () => {
    expect(await updateStageDetailsAction({ stageId: "s1", name: "  Frame " })).toEqual({ ok: true });
    expect(rpc.mock.calls[0]![1]).toMatchObject({ p_name: "Frame", p_planned_start: "2027-01-10" });
  });

  it.each([
    ["an end before the start", { plannedStart: "2027-02-01", plannedEnd: "2027-01-25" }],
    ["an end before the stored start", { plannedEnd: "2027-01-01" }],
    ["an impossible day", { plannedStart: "2027-02-30", plannedEnd: "2027-03-01" }],
    ["an empty name", { name: "  " }],
    // The database keeps the stored value for an empty date: not a save.
    ["a removed date", { plannedStart: "", plannedEnd: "2027-01-25" }],
  ])("refuses %s and writes nothing", async (_, input) => {
    expect(await updateStageDetailsAction({ stageId: "s1", ...input })).toEqual({ ok: false, code: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a stage the reader cannot see, or no session, is never written", async () => {
    stored = null;
    expect(await updateStageDetailsAction({ stageId: "s1", name: "X" })).toEqual({ ok: false, code: "not_authorized" });
    user = null;
    expect(await updateStageDetailsAction({ stageId: "s1", name: "X" })).toEqual({ ok: false, code: "auth" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("the stage row", () => {
  const stage: ProjectStage = {
    id: "s1",
    name: "Foundations",
    stageOrder: 1,
    status: "planned",
    plannedStart: null,
    plannedEnd: null,
    actualStart: null,
    actualEnd: null,
    blockedReason: null,
    completionCriteria: null,
    responsibleEngagementId: null,
  };
  const row = (canManage: boolean) =>
    renderToStaticMarkup(
      createElement(ProjectStagesPanel, {
        projectId: "p1",
        data: { applied: true, stages: [stage] } as never,
        canManage,
      }),
    );

  it("a manager presses the name and the dates, also when no dates are recorded", () => {
    const html = row(true);
    expect(html).toMatch(/<button[^>]*data-testid="project-stage-edit-name"[^>]*>Foundations<\/button>/);
    expect(html).toMatch(/<button[^>]*data-testid="project-stage-edit-dates"/);
  });

  it("anyone else reads them as text", () => {
    const html = row(false);
    expect(html).toContain("Foundations");
    expect(html).not.toContain("project-stage-edit-");
  });

  it("a recorded date cannot be emptied, because the update would keep it", () => {
    const panel = readFileSync(join(__dirname, "../../components/app/project-stages-panel.tsx"), "utf8");
    expect(panel).toContain("required={stage.plannedStart !== null}");
    expect(panel).toContain("required={stage.plannedEnd !== null}");
  });
});
