import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The one-person move and team assignments (defect 2026-12-18). A person on
 * the source project ONLY through a team has no individual assignment: the
 * old move added the destination, ended nothing, and left them on both
 * projects. The move now refuses that at the what-if, at prepare and again at
 * confirm, and never leaves a half-done move when ending the source fails.
 */

vi.mock("@/lib/demand/demand-request-actions", () => ({ submitDemandRequestAction: vi.fn() }));
vi.mock("@/lib/demand/demand-drafts-actions", () => ({ saveDemandDraftAction: vi.fn() }));
vi.mock("@/lib/demand/demand-lifecycle-actions", () => ({
  confirmRecognizedNeedAction: vi.fn(),
  closeDemandAction: vi.fn(),
  reopenDemandAction: vi.fn(),
}));
vi.mock("@/lib/scouting/scouting-actions", () => ({ setShortlistAction: vi.fn() }));
vi.mock("@/lib/communication/request-worker-conversation", () => ({ requestWorkerConversationAction: vi.fn() }));
vi.mock("@/lib/booking/booking-actions", () => ({ proposeBookingAction: vi.fn() }));
vi.mock("@/lib/projects/actions", () => ({
  assignWorkerToProjectAction: vi.fn(),
  endAssignmentAction: vi.fn(),
  keepAssignmentAction: vi.fn(),
  createProjectAction: vi.fn(),
}));
vi.mock("@/lib/agency/bridge-actions", () => ({ inviteClientAction: vi.fn(), submitOfferAction: vi.fn() }));
vi.mock("@/lib/company/organization-rename", () => ({ renameActiveOrganization: vi.fn() }));
vi.mock("@/lib/projects/move-source-standing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/projects/move-source-standing")>()),
  readMoveSourceStanding: vi.fn(),
  hasIndividualAssignment: vi.fn(),
}));

import { COMPANY_EXECUTORS } from "@/lib/conversation/company-executors";
import { assignWorkerToProjectAction, endAssignmentAction } from "@/lib/projects/actions";
import { hasIndividualAssignment, readMoveSourceStanding } from "@/lib/projects/move-source-standing";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asMock = (f: unknown) => f as any;
const FROM = "6f1d1a2e-9c1b-4f6e-8e2a-0a1b2c3d4e5f";
const TO = "0f9e8d7c-6b5a-4f3e-9d1c-2b3a4c5d6e7f";
const PERSON = "1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d";
const input = { workerProfileId: PERSON, fromProjectId: FROM, toProjectId: TO };
const ctx = { locale: "lt", workspace: { organizationId: null } };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const move = (COMPANY_EXECUTORS as any)["company.move-worker"] as (i: typeof input, c: typeof ctx) => Promise<{
  ok: boolean;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
}>;

beforeEach(() => {
  vi.clearAllMocks();
  asMock(hasIndividualAssignment).mockResolvedValue(false);
  asMock(assignWorkerToProjectAction).mockResolvedValue({ ok: true, assigned: { projectId: TO, workerProfileId: PERSON } });
  asMock(endAssignmentAction).mockResolvedValue({ ok: true });
});

describe("company.move-worker — the confirm re-checks the source standing", () => {
  it("team only: refused with the project page, nothing written", async () => {
    asMock(readMoveSourceStanding).mockResolvedValue({ kind: "team-only", teams: ["Brigada Nr. 1"] });
    const r = await move(input, ctx);
    expect(r).toMatchObject({ ok: false, code: "via_team_only" });
    expect(r.message).toContain(`/dashboard/projects/${FROM}`);
    expect(assignWorkerToProjectAction).not.toHaveBeenCalled();
    expect(endAssignmentAction).not.toHaveBeenCalled();
  });

  it("confirm-time re-check: the what-if saw an individual assignment, it is team-only now → refused", async () => {
    // The what-if (prepare) answered "individual"; by confirm the individual
    // row was ended elsewhere and only the team remains.
    asMock(readMoveSourceStanding)
      .mockResolvedValueOnce({ kind: "individual" })
      .mockResolvedValueOnce({ kind: "team-only", teams: ["Brigada Nr. 1"] });
    expect(await readMoveSourceStanding(FROM, PERSON)).toEqual({ kind: "individual" });
    const r = await move(input, ctx);
    expect(r).toMatchObject({ ok: false, code: "via_team_only" });
    expect(assignWorkerToProjectAction).not.toHaveBeenCalled();
  });

  it("not on the source any more, or unreadable: refused, nothing written", async () => {
    asMock(readMoveSourceStanding).mockResolvedValue({ kind: "absent" });
    expect(await move(input, ctx)).toMatchObject({ ok: false, code: "not_found" });
    asMock(readMoveSourceStanding).mockResolvedValue({ kind: "unavailable" });
    expect(await move(input, ctx)).toMatchObject({ ok: false, code: "unavailable" });
    expect(assignWorkerToProjectAction).not.toHaveBeenCalled();
  });

  it("individual only: assigned to the destination, then the source ended", async () => {
    asMock(readMoveSourceStanding).mockResolvedValue({ kind: "individual" });
    const r = await move(input, ctx);
    expect(r).toEqual({ ok: true, data: { assigned: true, ended: true } });
    expect(asMock(endAssignmentAction).mock.calls).toEqual([[FROM, PERSON]]);
    expect(asMock(assignWorkerToProjectAction).mock.invocationCallOrder[0]).toBeLessThan(
      asMock(endAssignmentAction).mock.invocationCallOrder[0],
    );
  });

  it("both: the individual assignment ends and the answer says they stay through the team", async () => {
    asMock(readMoveSourceStanding).mockResolvedValue({ kind: "both", teams: ["Brigada Nr. 1"] });
    const r = await move(input, ctx);
    expect(r).toEqual({ ok: true, data: { assigned: true, ended: true, stillViaTeams: ["Brigada Nr. 1"] } });
    expect(asMock(endAssignmentAction).mock.calls).toEqual([[FROM, PERSON]]);
  });

  it("ending the source fails: the destination this move added is ended again — nothing changed", async () => {
    asMock(readMoveSourceStanding).mockResolvedValue({ kind: "individual" });
    asMock(endAssignmentAction).mockResolvedValueOnce({ ok: false, code: "error" }).mockResolvedValueOnce({ ok: true });
    const r = await move(input, ctx);
    expect(r).toMatchObject({ ok: false, code: "error" });
    expect(asMock(endAssignmentAction).mock.calls).toEqual([[FROM, PERSON], [TO, PERSON]]);
  });

  it("ending the source fails and the person was already on the destination: the destination is not touched", async () => {
    asMock(readMoveSourceStanding).mockResolvedValue({ kind: "individual" });
    asMock(hasIndividualAssignment).mockResolvedValue(true);
    asMock(endAssignmentAction).mockResolvedValueOnce({ ok: false, code: "error" });
    const r = await move(input, ctx);
    expect(r).toEqual({ ok: true, data: { assigned: true, ended: false } });
    expect(asMock(endAssignmentAction).mock.calls).toEqual([[FROM, PERSON]]);
  });

  it("the undo also fails: the half-done move is reported, never 'moved'", async () => {
    asMock(readMoveSourceStanding).mockResolvedValue({ kind: "individual" });
    asMock(endAssignmentAction).mockResolvedValue({ ok: false, code: "error" });
    const r = await move(input, ctx);
    expect(r).toEqual({ ok: true, data: { assigned: true, ended: false } });
  });
});

describe("the prepare step and the chat use the same check", () => {
  const ROOT = join(__dirname, "..", "..");
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

  it("prepare refuses before a token is minted", () => {
    const d = read("lib/conversation/dispatch.ts");
    const prep = d.slice(d.indexOf("export async function prepareConfirmationAction"), d.indexOf("export async function dispatchWorkerAction"));
    const check = prep.indexOf('actionId === "company.move-worker"');
    expect(check).toBeGreaterThan(-1);
    expect(prep.slice(check)).toMatch(/moveSourceRefusalCode\(await readMoveSourceStanding\(/);
    expect(check).toBeLessThan(prep.indexOf("issueConfirmationToken("));
  });

  it("the what-if refuses team-only with a door to the source project page", () => {
    expect(read("lib/conversation/project-move.ts")).toMatch(/readMoveSourceStanding\(fromProjectId, workerProfileId\)/);
    const chat = read("components/app/conversation/chat/conversation-chat.tsx");
    expect(chat).toMatch(/res\.kind === "via-team-only"[\s\S]{0,400}link:\/dashboard\/projects\/\$\{res\.fromProjectId\}/);
    expect(chat).toMatch(/res\.code === "via_team_only" \? t\("moveViaTeamOnlyNow"\)/);
    expect(chat).toContain('t("moveStillViaTeam"');
  });

  it("every catalogue says it", () => {
    for (const loc of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const chat = (JSON.parse(read(`messages/${loc}.json`)) as { conversation: { chat: Record<string, string> } }).conversation.chat;
      expect(chat.moveViaTeamOnly, loc).toMatch(/\{name\}[\s\S]*\{from\}|\{from\}[\s\S]*\{name\}/);
      expect(chat.moveViaTeamOnly, loc).toContain("{team}");
      expect(chat.moveStaysViaTeamLine, loc).toContain("{team}");
      expect(chat.moveStillViaTeam, loc).toContain("{team}");
      expect(chat.moveViaTeamOnlyNow, loc).toBeTruthy();
      expect(chat.moveTeamUnnamed, loc).toBeTruthy();
    }
  });
});
