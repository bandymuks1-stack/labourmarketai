import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The server half of the chat's capability doors. Every dependency is a spy:
 * these tests prove the door's OWN rules — the displayed workspace and the
 * door's space are checked before anything is read, a pair confirm spends the
 * token its draft minted, a reversible dispatcher action is re-read and sent
 * without a token, a confirm-tier one never runs without its token, and a
 * refusal is never reported as done.
 */

vi.mock("server-only", () => ({}));

const user = { id: "u-1" };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser() } }) } }),
}));
let signedIn = true;
const currentUser = () => (signedIn ? user : null);

let activeWorkspaceId = "org-1";
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ activeWorkspaceId }),
  withSessionWorkspacePointer: async (c: Record<string, unknown>) => ({ ...c, sessionWorkspacePointer: activeWorkspaceId }),
}));
vi.mock("@/lib/company/organization-switch", () => ({ PERSONAL_WORKSPACE_ID: "personal" }));

const loadEntry = vi.fn();
vi.mock("@/lib/conversation/correct-work", () => ({
  loadLatestOwnEntryForCorrection: (...a: unknown[]) => loadEntry(...a),
}));

const prepareConfirmation = vi.fn();
const dispatch = vi.fn();
vi.mock("@/lib/conversation/dispatch", () => ({
  prepareConfirmationAction: (...a: unknown[]) => prepareConfirmation(...a),
  dispatchWorkerAction: (...a: unknown[]) => dispatch(...a),
}));

const CAPS = [
  ["absence.mine.list", "read"],
  ["absence.cancel_draft", "draft"],
  ["absence.cancel_confirm", "confirm"],
  ["journal.correct_draft", "draft"],
  ["journal.correct_confirm", "confirm"],
  ["projects.list", "read"],
  ["project.status_set_draft", "draft"],
  ["project.status_set_confirm", "confirm"],
  ["demand.list", "read"],
  ["organization_offers.sent_list", "read"],
] as const;
const runCapability = vi.fn();
vi.mock("@/lib/capabilities/registry", () => ({
  listCapabilities: () => CAPS.map(([id, kind]) => ({ id, kind, exposed: true })),
  runCapability: (...a: unknown[]) => runCapability(...a),
}));

const funnel = vi.fn();
vi.mock("@/lib/telemetry/server-funnel", () => ({
  emitServerFunnelEvent: (...a: unknown[]) => funnel(...a),
}));

const employer = vi.fn();
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompanyForCaller: (...a: unknown[]) => employer(...a),
  isEmployerContextFailure: (reason: string) => ["error", "ambiguous-binding", "needs-migration", "company-missing"].includes(reason),
}));

import { confirmCapabilityDoorAction, prepareCapabilityDoorAction } from "./capability-door-actions";

const A1 = "11111111-1111-4111-8111-111111111111";
const A2 = "22222222-2222-4222-8222-222222222222";
const TOKEN = "token-from-the-actions-own-prepare";
const TODAY = new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const base = { locale: "en", todayIso: TODAY };

beforeEach(() => {
  signedIn = true;
  activeWorkspaceId = "org-1";
  runCapability.mockReset();
  prepareConfirmation.mockReset();
  dispatch.mockReset();
  loadEntry.mockReset();
  funnel.mockReset();
  employer.mockReset();
});

describe("a door opens only in the workspace the chat displayed, and only in its own space", () => {
  it("an unknown door does not exist", async () => {
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "assignment.end" as never, sentence: "x", expectedWorkspaceId: "org-1" });
    expect(res).toEqual({ kind: "refused", doorId: null, refusal: { code: "unknown_door" } });
    expect(runCapability).not.toHaveBeenCalled();
  });

  it("a switched workspace answers stale_context before anything is read", async () => {
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "demand.close", sentence: "close the need", expectedWorkspaceId: "org-2" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "stale_context" } });
    expect(runCapability).not.toHaveBeenCalled();
  });

  it("a missing displayed workspace is not trusted either", async () => {
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "demand.close", sentence: "close the need", expectedWorkspaceId: null });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "stale_context" } });
  });

  it("an organization door in the personal space asks for the organization", async () => {
    activeWorkspaceId = "personal";
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "project.status_set", sentence: "pause project Alpha", expectedWorkspaceId: "personal" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "needs_organization" } });
    expect(runCapability).not.toHaveBeenCalled();
  });

  it("the journal door is the person's own entry in any space: an employee acting as a person in the employer's workspace", async () => {
    loadEntry.mockResolvedValueOnce({ kind: "entry", id: A1, workDate: TODAY, text: "Laid tiles", confirmed: false });
    runCapability.mockResolvedValueOnce({ ok: true, data: { confirmationToken: TOKEN } });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "journal.correct", sentence: "it was yesterday", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "card", doorId: "journal.correct", input: { entryId: A1, workDate: plusDays(-1) }, token: TOKEN });
  });

  it("signed out: nothing is read", async () => {
    signedIn = false;
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "absence.cancel", sentence: "cancel my leave", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "failed" } });
    expect(runCapability).not.toHaveBeenCalled();
  });
});

describe("absence.cancel — the capability's own draft → confirm pair", () => {
  const leave = (id: string, startDate: string, status = "requested") => ({
    id,
    absenceType: "annual_leave",
    startDate,
    endDate: startDate,
    status,
  });

  it("one cancellable leave: its draft mints the token the card carries", async () => {
    runCapability.mockImplementation(async (id: string) => {
      if (id === "absence.mine.list") {
        return { ok: true, data: { applied: true, absences: [leave(A1, plusDays(3)), leave(A2, plusDays(5), "rejected")] } };
      }
      if (id === "absence.cancel_draft") return { ok: true, data: { preview: {}, confirmationToken: TOKEN } };
      throw new Error(id);
    });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "absence.cancel", sentence: "cancel my leave", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "card", doorId: "absence.cancel", input: { absenceId: A1 }, token: TOKEN });
    expect(runCapability.mock.calls.map((c) => c[0])).toEqual(["absence.mine.list", "absence.cancel_draft"]);
    // Called AS THE PERSON, in the displayed workspace.
    expect(runCapability.mock.calls[0]![1]).toMatchObject({ userId: "u-1", transport: "cookie", actorKind: "human", sessionWorkspacePointer: "org-1" });
  });

  it("two cancellable leaves: the door asks which one, nothing is drafted", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { applied: true, absences: [leave(A1, plusDays(3)), leave(A2, plusDays(9))] } });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "absence.cancel", sentence: "cancel my leave", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "choose", doorId: "absence.cancel" });
    if (res.kind !== "choose") throw new Error(res.kind);
    expect(res.options).toHaveLength(2);
    expect(runCapability).toHaveBeenCalledTimes(1);
  });

  it("a leave read that failed is a failure, never 'nothing to cancel'", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { applied: true, absences: [], readFailed: true } });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "absence.cancel", sentence: "cancel my leave", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "failed" } });
  });

  it("the confirm sends the same input with the draft's token", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { cancelled: true } });
    const res = await confirmCapabilityDoorAction({
      doorId: "absence.cancel",
      input: { absenceId: A1 },
      token: TOKEN,
      locale: "en",
      expectedWorkspaceId: "org-1",
    });
    expect(res).toEqual({ kind: "done", doorId: "absence.cancel" });
    expect(runCapability).toHaveBeenCalledWith("absence.cancel_confirm", expect.anything(), { absenceId: A1, confirmationToken: TOKEN });
  });

  it("no token: nothing runs", async () => {
    const res = await confirmCapabilityDoorAction({ doorId: "absence.cancel", input: { absenceId: A1 }, token: null, locale: "en", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "expired" } });
    expect(runCapability).not.toHaveBeenCalled();
  });

  it("a rejected token is an expired card, never done", async () => {
    runCapability.mockResolvedValueOnce({ ok: false, code: "confirmation_rejected", message: "x" });
    const res = await confirmCapabilityDoorAction({ doorId: "absence.cancel", input: { absenceId: A1 }, token: TOKEN, locale: "en", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "expired" } });
  });

  it("an input that is not the action's own shape is refused before anything runs", async () => {
    const res = await confirmCapabilityDoorAction({
      doorId: "absence.cancel",
      input: { absenceId: "not-a-uuid" },
      token: TOKEN,
      locale: "en",
      expectedWorkspaceId: "org-1",
    });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "failed" } });
    expect(runCapability).not.toHaveBeenCalled();
  });
});

describe("journal.correct — moves the latest own entry to the day said", () => {
  beforeEach(() => {
    activeWorkspaceId = "personal";
  });

  it("drafts the entry's own correction to yesterday", async () => {
    loadEntry.mockResolvedValueOnce({ kind: "entry", id: A1, workDate: TODAY, text: "Laid tiles", confirmed: false });
    runCapability.mockResolvedValueOnce({ ok: true, data: { confirmationToken: TOKEN } });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "journal.correct", sentence: "it was yesterday", expectedWorkspaceId: "personal" });
    expect(res).toMatchObject({ kind: "card", input: { entryId: A1, workDate: plusDays(-1) }, token: TOKEN });
    expect(runCapability).toHaveBeenCalledWith("journal.correct_draft", expect.anything(), { entryId: A1, workDate: plusDays(-1) });
  });

  it("a confirmed entry stays as confirmed", async () => {
    loadEntry.mockResolvedValueOnce({ kind: "entry", id: A1, workDate: TODAY, text: "Laid tiles", confirmed: true });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "journal.correct", sentence: "it was yesterday", expectedWorkspaceId: "personal" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "locked", date: TODAY } });
    expect(runCapability).not.toHaveBeenCalled();
  });
});

describe("project.status_set — the project's own lifecycle", () => {
  const projects = [
    { id: A1, title: "Alpha tower", status: "live" },
    { id: A2, title: "Beta", status: "completed" },
  ];

  it("the named project and the state asked: its draft makes the card", async () => {
    runCapability.mockImplementation(async (id: string) => {
      if (id === "projects.list") return { ok: true, data: { projects } };
      if (id === "project.status_set_draft") return { ok: true, data: { preview: { endsActiveAssignments: 0 }, confirmationToken: TOKEN } };
      throw new Error(id);
    });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "project.status_set", sentence: "pause project Alpha tower", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "card", input: { projectId: A1, toStatus: "paused" }, token: TOKEN });
  });

  it("a completed project is never reopened — refused before any draft", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { projects } });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "project.status_set", sentence: "resume project Beta", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "invalid_transition", title: "Beta", from: "completed" } });
    expect(runCapability).toHaveBeenCalledTimes(1);
  });

  it("a project named past the first page is found on the next one", async () => {
    runCapability.mockImplementation(async (id: string, _c: unknown, input: { page?: number }) => {
      if (id === "projects.list") {
        return input.page === 1
          ? { ok: true, data: { projects: [{ id: A2, title: "Beta", status: "live" }], nextPage: 2 } }
          : { ok: true, data: { projects: [{ id: A1, title: "Alfa", status: "live" }], nextPage: null } };
      }
      if (id === "project.status_set_draft") return { ok: true, data: { preview: {}, confirmationToken: TOKEN } };
      throw new Error(id);
    });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "project.status_set", sentence: "pause project Alfa", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "card", input: { projectId: A1, toStatus: "paused" } });
  });

  it("a project named that none carries: the person picks, never the one left over", async () => {
    runCapability.mockResolvedValueOnce({
      ok: true,
      data: { projects: [{ id: A1, title: "Alfa", status: "live" }, { id: A2, title: "Beta", status: "paused" }] },
    });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "project.status_set", sentence: "pause project Delta", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "choose", options: [{ id: A1 }] });
    expect(runCapability).toHaveBeenCalledTimes(1);
  });

  it("no state said: the door asks, with the states the project can reach", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { projects } });
    const res = await prepareCapabilityDoorAction({
      ...base,
      doorId: "project.status_set",
      sentence: "change project Alpha tower",
      objectId: A1,
      expectedWorkspaceId: "org-1",
    });
    expect(res).toEqual({ kind: "ask-status", doorId: "project.status_set", objectId: A1, title: "Alpha tower", options: ["paused", "completed"] });
  });
});

describe("the dispatcher doors — the ONE conversation dispatcher", () => {
  it("demand.close: the reversible action has no token, and the card still waits", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { needs: [{ id: A1, title: "Welders", status: "submitted" }] } });
    prepareConfirmation.mockResolvedValueOnce({ ok: false, code: "no_confirmation_needed" });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "demand.close", sentence: "close the need", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "card", doorId: "demand.close", input: { requestId: A1 }, token: null });
    expect(prepareConfirmation).toHaveBeenCalledWith("company.close-demand", { requestId: A1 });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("demand.close: a role the dispatcher refuses is said as not allowed", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { needs: [{ id: A1, title: "Welders", status: "submitted" }] } });
    prepareConfirmation.mockResolvedValueOnce({ ok: false, code: "not_authorized" });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "demand.close", sentence: "close the need", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "not_allowed" } });
  });

  it("demand.close confirm: re-read, then dispatched without a token in the displayed workspace", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { needs: [{ id: A1, title: "Welders", status: "submitted" }] } });
    dispatch.mockResolvedValueOnce({ ok: true });
    const res = await confirmCapabilityDoorAction({ doorId: "demand.close", input: { requestId: A1 }, token: null, locale: "en", expectedWorkspaceId: "org-1" });
    expect(res).toEqual({ kind: "done", doorId: "demand.close" });
    expect(dispatch).toHaveBeenCalledWith("company.close-demand", { requestId: A1 }, { locale: "en", confirmationToken: undefined, expectedWorkspaceId: "org-1" });
  });

  it("demand.close confirm: a need closed meanwhile is an expired card, nothing dispatched", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { needs: [] } });
    const res = await confirmCapabilityDoorAction({ doorId: "demand.close", input: { requestId: A1 }, token: null, locale: "en", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "expired" } });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("demand.close: a need named that the only open one is not — the person picks", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { needs: [{ id: A1, title: "Plumbers", status: "submitted" }] } });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "demand.close", sentence: "close the need for electricians", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "choose", options: [{ id: A1, view: { title: "Plumbers" } }] });
    expect(prepareConfirmation).not.toHaveBeenCalled();
  });

  it("demand.close: an employee without a management role is told it is not allowed, not to switch", async () => {
    runCapability.mockResolvedValueOnce({ ok: false, code: "no_company_context" });
    employer.mockResolvedValueOnce({ ok: false, reason: "company-not-owned" });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "demand.close", sentence: "close the need", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "not_allowed" } });
  });

  it("demand.close: an employer read that failed is a failure, never a missing right", async () => {
    runCapability.mockResolvedValueOnce({ ok: false, code: "no_company_context" });
    employer.mockResolvedValueOnce({ ok: false, reason: "error" });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "demand.close", sentence: "close the need", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "failed" } });
  });

  it("demand.reopen confirm: the plan's open-needs ceiling is said as the need forms say it", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { needs: [{ id: A1, title: "Welders", status: "closed" }] } });
    dispatch.mockResolvedValueOnce({ ok: false, code: "over_open_need_limit_upgrade" });
    const res = await confirmCapabilityDoorAction({ doorId: "demand.reopen", input: { requestId: A1 }, token: null, locale: "en", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "need_limit_upgrade" } });
  });

  it("demand.reopen reads the closed needs", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { needs: [{ id: A1, title: "Welders", status: "closed" }] } });
    prepareConfirmation.mockResolvedValueOnce({ ok: false, code: "no_confirmation_needed" });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "demand.reopen", sentence: "reopen the need", expectedWorkspaceId: "org-1" });
    expect(runCapability).toHaveBeenCalledWith("demand.list", expect.anything(), { includeClosed: true });
    expect(res).toMatchObject({ kind: "card", doorId: "demand.reopen", input: { requestId: A1 } });
  });

  it("offer.withdraw: the confirm-tier token comes from the dispatcher's own prepare", async () => {
    runCapability.mockResolvedValueOnce({
      ok: true,
      data: { offers: [{ offerId: A1, roleOrWorkType: "Tilers", country: "NL", status: "offered" }, { offerId: A2, status: "declined" }] },
    });
    prepareConfirmation.mockResolvedValueOnce({ ok: true, token: TOKEN, stateFingerprint: "fp" });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "offer.withdraw", sentence: "withdraw our offer", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "card", input: { offerId: A1 }, token: TOKEN, view: { title: "Tilers / NL", status: "offered" } });
  });

  it("offer.withdraw: two offers that read alike carry their day", async () => {
    runCapability.mockResolvedValueOnce({
      ok: true,
      data: {
        offers: [
          { offerId: A1, roleOrWorkType: "welder", country: "DE", status: "offered", offeredAt: "2026-12-01T10:00:00Z" },
          { offerId: A2, roleOrWorkType: "welder", country: "DE", status: "offered", offeredAt: "2026-12-08T10:00:00Z" },
        ],
      },
    });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "offer.withdraw", sentence: "withdraw our offer", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({
      kind: "choose",
      options: [
        { id: A1, view: { title: "welder / DE", when: "2026-12-01" } },
        { id: A2, view: { title: "welder / DE", when: "2026-12-08" } },
      ],
    });
  });

  it("offer.withdraw: no right to the organization's offers is not allowed, never a retry", async () => {
    runCapability.mockResolvedValueOnce({ ok: false, code: "no_organization_context" });
    const res = await prepareCapabilityDoorAction({ ...base, doorId: "offer.withdraw", sentence: "withdraw our offer", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "not_allowed" } });
    expect(employer).not.toHaveBeenCalled();
  });

  it("offer.withdraw confirm without its token never dispatches", async () => {
    const res = await confirmCapabilityDoorAction({ doorId: "offer.withdraw", input: { offerId: A1 }, token: null, locale: "en", expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "expired" } });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("offer.withdraw confirm carries its token; a dispatcher refusal is never done", async () => {
    runCapability.mockResolvedValueOnce({ ok: true, data: { offers: [{ offerId: A1, status: "accepted" }] } });
    dispatch.mockResolvedValueOnce({ ok: false, code: "confirmation_rejected" });
    const res = await confirmCapabilityDoorAction({ doorId: "offer.withdraw", input: { offerId: A1 }, token: TOKEN, locale: "en", expectedWorkspaceId: "org-1" });
    expect(dispatch).toHaveBeenCalledWith("company.withdraw-team-offer", { offerId: A1 }, { locale: "en", confirmationToken: TOKEN, expectedWorkspaceId: "org-1" });
    expect(res).toMatchObject({ kind: "refused", refusal: { code: "expired" } });
  });
});
