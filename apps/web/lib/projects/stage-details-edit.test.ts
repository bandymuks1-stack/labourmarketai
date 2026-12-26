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
import { editedStageFacts, type ProjectStage } from "@/lib/projects/stages-model";

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ error: null });
  stored = { name: "Foundations", planned_start: "2027-01-10", planned_end: "2027-01-20" };
  user = { id: "u1" };
});

const sent = { p_stage_id: "s1", p_name: null, p_planned_start: null, p_planned_end: null };

describe("updateStageDetailsAction", () => {
  it("moves the dates through the one stage update, and sends nothing else", async () => {
    expect(
      await updateStageDetailsAction({ stageId: "s1", plannedStart: "2027-01-12", plannedEnd: "2027-01-25" }),
    ).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("update_project_stage_v1", {
      ...sent,
      p_planned_start: "2027-01-12",
      p_planned_end: "2027-01-25",
    });
  });

  it("a rename sends the name only, so a date a colleague moved is never written back", async () => {
    expect(await updateStageDetailsAction({ stageId: "s1", name: "  Frame " })).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("update_project_stage_v1", { ...sent, p_name: "Frame" });
  });

  it("a stage whose stored dates are reversed can still be renamed, and its dates put right", async () => {
    stored = { name: "Foundations", planned_start: "2027-02-10", planned_end: "2027-01-20" };
    expect(await updateStageDetailsAction({ stageId: "s1", name: "Frame" })).toEqual({ ok: true });
    expect(await updateStageDetailsAction({ stageId: "s1", plannedEnd: "2027-02-20" })).toEqual({ ok: true });
  });

  it("one moved date is sent alone, checked against the other as it is stored now", async () => {
    expect(await updateStageDetailsAction({ stageId: "s1", plannedEnd: "2027-01-25" })).toEqual({ ok: true });
    expect(rpc).toHaveBeenLastCalledWith("update_project_stage_v1", { ...sent, p_planned_end: "2027-01-25" });
    stored = { name: "Foundations", planned_start: "2027-03-01", planned_end: "2027-03-20" };
    expect(await updateStageDetailsAction({ stageId: "s1", plannedEnd: "2027-01-26" })).toEqual({ ok: false, code: "invalid" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an end before the start", { plannedStart: "2027-02-01", plannedEnd: "2027-01-25" }],
    ["an end before the stored start", { plannedEnd: "2027-01-01" }],
    ["an impossible day", { plannedStart: "2027-02-30", plannedEnd: "2027-03-01" }],
    ["an empty name", { name: "  " }],
    ["no change at all", {}],
    // The database keeps the stored value for an empty date: not a save.
    ["a removed date", { plannedStart: "", plannedEnd: "2027-01-25" }],
  ])("refuses %s and writes nothing", async (_, input) => {
    expect(await updateStageDetailsAction({ stageId: "s1", ...input })).toEqual({ ok: false, code: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a stage the reader cannot see, or no session, is never written", async () => {
    stored = null;
    expect(await updateStageDetailsAction({ stageId: "s1", plannedEnd: "2027-01-25" })).toEqual({ ok: false, code: "not_authorized" });
    user = null;
    expect(await updateStageDetailsAction({ stageId: "s1", name: "X" })).toEqual({ ok: false, code: "auth" });
    expect(rpc).not.toHaveBeenCalled();
    user = { id: "u1" };
    rpc.mockResolvedValue({ error: { message: "stage not found" } });
    expect((await updateStageDetailsAction({ stageId: "s1", name: "X" })).ok).toBe(false);
  });
});

it("the form sends only what the person changed", () => {
  const stage = { name: "Foundations", plannedStart: "2027-01-10", plannedEnd: null };
  expect(editedStageFacts(stage, { plannedStart: "2027-01-12", plannedEnd: "" })).toEqual({ plannedStart: "2027-01-12" });
  expect(editedStageFacts(stage, { name: " Frame " })).toEqual({ name: "Frame" });
  expect(editedStageFacts(stage, { name: "Foundations " })).toBeNull();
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

  // Chromium reads a half typed day (31 February on the way to 31 March) as empty:
  // putting the recorded date back then would save a day nobody typed.
  it("a recorded date cannot be emptied, and comes back only when the field is left empty", () => {
    const panel = readFileSync(join(__dirname, "../../components/app/project-stages-panel.tsx"), "utf8");
    expect(panel).toContain("required={stage.plannedStart !== null}");
    expect(panel).toContain("required={stage.plannedEnd !== null}");
    expect(panel).toContain("onChange={(e) => setStart(e.target.value)}");
    expect(panel).toContain('if (!e.target.value && !e.target.validity.badInput) setStart(stage.plannedStart ?? "");');
    expect(panel).toContain("onChange={(e) => setEnd(e.target.value)}");
    expect(panel).toContain('if (!e.target.value && !e.target.validity.badInput) setEnd(stage.plannedEnd ?? "");');
  });
});
