import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * OI-195 — the two supply-side executors are THIN adapters over the canonical
 * team-offer server actions (the same ones "What we offer" and the terms box
 * post). The offering organization is the ACTIVE workspace's, from the one
 * employer resolver — never an input. Authorization is the dispatcher's role
 * gate plus the RPC; the executor never claims success the action did not
 * return.
 */

vi.mock("server-only", () => ({}));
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
vi.mock("@/lib/projects/actions", () => ({ assignWorkerToProjectAction: vi.fn(), keepAssignmentAction: vi.fn() }));
vi.mock("@/lib/agency/bridge-actions", () => ({ inviteClientAction: vi.fn(), submitOfferAction: vi.fn() }));
vi.mock("@/lib/company/organization-rename", () => ({ renameActiveOrganization: vi.fn() }));

const offerTeamToDemandAction = vi.fn();
const proposeOfferTermsAction = vi.fn();
const withdrawTeamOfferAction = vi.fn();
const confirmShownOfferTermsAction = vi.fn();
const nameOfferUnitAction = vi.fn();
const startWorkFromOfferAction = vi.fn();
const respondToTeamOfferAction = vi.fn();
const loadOfferTermsAction = vi.fn();
vi.mock("@/lib/company/team-offer-actions", () => ({
  offerTeamToDemandAction: (...a: unknown[]) => offerTeamToDemandAction(...a),
  proposeOfferTermsAction: (...a: unknown[]) => proposeOfferTermsAction(...a),
  respondToTeamOfferAction: (...a: unknown[]) => respondToTeamOfferAction(...a),
  loadOfferTermsAction: (...a: unknown[]) => loadOfferTermsAction(...a),
  withdrawTeamOfferAction: (...a: unknown[]) => withdrawTeamOfferAction(...a),
  confirmShownOfferTermsAction: (...a: unknown[]) => confirmShownOfferTermsAction(...a),
  nameOfferUnitAction: (...a: unknown[]) => nameOfferUnitAction(...a),
  startWorkFromOfferAction: (...a: unknown[]) => startWorkFromOfferAction(...a),
}));

type Employer = { ok: true; companyId: string; organizationId: string; organizationName: string; role: string } | { ok: false; reason: string };
let employer: Employer = { ok: true, companyId: "co-1", organizationId: "org-1", organizationName: "Construction Org", role: "manager" };
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () => employer,
}));

import { COMPANY_EXECUTORS } from "@/lib/conversation/company-executors";
import { COMPANY_ACTION_SCHEMAS } from "@/lib/conversation/company-schemas";

const REQUEST = "6f1d1a2e-9c1b-4f6e-8e2a-0a1b2c3d4e5f";
const OFFER = "0f9e8d7c-6b5a-4f3e-9d1c-2b3a4c5d6e7f";
const ctx = { locale: "en", workspace: { organizationId: "org-1" } };

beforeEach(() => {
  offerTeamToDemandAction.mockReset();
  proposeOfferTermsAction.mockReset();
  employer = { ok: true, companyId: "co-1", organizationId: "org-1", organizationName: "Construction Org", role: "manager" };
});

describe("company.respond-team-offer: only terms the person was shown", () => {
  const V3 = { version: 3, status: "proposed", mine: false, proposedSide: "supplier", capacity: 4, rateText: "26 EUR/h" };

  it("passes on exactly the version the confirmation carries and never looks one up", async () => {
    respondToTeamOfferAction.mockReset().mockResolvedValue({ status: "ok", outcome: "accepted" });
    loadOfferTermsAction.mockReset();
    await COMPANY_EXECUTORS["company.respond-team-offer"]({ offerId: OFFER, decision: "accepted", expectedVersion: 2 }, ctx);
    expect(respondToTeamOfferAction).toHaveBeenCalledWith({ offerId: OFFER, decision: "accept", expectedVersion: 2 });
    expect(loadOfferTermsAction).not.toHaveBeenCalled();
  });

  it.each([2, undefined])("terms changed (confirmation names %s): refused, with the new terms", async (expectedVersion) => {
    respondToTeamOfferAction.mockReset().mockResolvedValue({ status: "terms_changed" });
    loadOfferTermsAction.mockReset().mockResolvedValue({ status: "ok", versions: [V3] });
    const r = await COMPANY_EXECUTORS["company.respond-team-offer"]({ offerId: OFFER, decision: "accepted", expectedVersion }, ctx);
    expect(respondToTeamOfferAction).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ ok: false, code: "terms_changed", currentTerms: { version: 3, rateText: "26 EUR/h" } });
  });
});

describe("company.offer-organization", () => {
  it("offers the ACTIVE organization through the canonical action", async () => {
    offerTeamToDemandAction.mockResolvedValue({ status: "ok", outcome: "created", offerId: OFFER });
    const r = await COMPANY_EXECUTORS["company.offer-organization"]({ requestId: REQUEST, note: "Crew of four" }, ctx);
    expect(offerTeamToDemandAction).toHaveBeenCalledWith({
      teamId: "org-1",
      requestId: REQUEST,
      note: "Crew of four",
      terms: null,
    });
    expect(r).toEqual({ ok: true, data: { offerId: OFFER, outcome: "created", requestId: REQUEST } });
  });

  it("terms the database did not keep are reported, never passed off as sent", async () => {
    offerTeamToDemandAction.mockResolvedValue({ status: "ok", outcome: "already_offered", offerId: OFFER, terms: "not_saved" });
    const r = await COMPANY_EXECUTORS["company.offer-organization"]({ requestId: REQUEST, terms: { capacity: 4 } }, ctx);
    expect(r).toMatchObject({ ok: true, data: { offerId: OFFER, outcome: "already_offered", terms: "not_saved" } });
  });

  it("no organization: refused, the canonical action is never called", async () => {
    employer = { ok: false, reason: "personal-workspace" };
    const r = await COMPANY_EXECUTORS["company.offer-organization"]({ requestId: REQUEST }, ctx);
    expect(r).toMatchObject({ ok: false, code: "no_organization_context" });
    expect(offerTeamToDemandAction).not.toHaveBeenCalled();
  });

  it("a database refusal keeps its stable word and never becomes success", async () => {
    offerTeamToDemandAction.mockResolvedValue({ status: "demand_not_offerable" });
    expect(await COMPANY_EXECUTORS["company.offer-organization"]({ requestId: REQUEST }, ctx)).toEqual({
      ok: false,
      code: "invalid",
      message: "demand_not_offerable",
    });
    offerTeamToDemandAction.mockResolvedValue({ status: "not_authorized" });
    expect(await COMPANY_EXECUTORS["company.offer-organization"]({ requestId: REQUEST }, ctx)).toMatchObject({
      ok: false,
      code: "not_authorized",
    });
    offerTeamToDemandAction.mockResolvedValue({ status: "needs_migration" });
    expect(await COMPANY_EXECUTORS["company.offer-organization"]({ requestId: REQUEST }, ctx)).toMatchObject({
      ok: false,
      code: "needs_migration",
    });
  });

  it("the schema takes no organization id and no unknown field", () => {
    const s = COMPANY_ACTION_SCHEMAS["company.offer-organization"];
    expect(s.safeParse({ requestId: REQUEST }).success).toBe(true);
    expect(s.safeParse({ requestId: REQUEST, terms: { placeText: "Site A" } }).success).toBe(true);
    expect(s.safeParse({ requestId: REQUEST, teamId: REQUEST }).success).toBe(false);
    expect(s.safeParse({ requestId: "not-a-uuid" }).success).toBe(false);
    expect(s.safeParse({ requestId: REQUEST, note: "x".repeat(501) }).success).toBe(false);
  });
});

describe("company.propose-offer-terms", () => {
  it("proposes through the terms box's own action and returns the version", async () => {
    proposeOfferTermsAction.mockResolvedValue({ status: "ok", version: 3 });
    const terms = { capacity: 4, rateText: "per m2" };
    const r = await COMPANY_EXECUTORS["company.propose-offer-terms"]({ offerId: OFFER, terms }, ctx);
    expect(proposeOfferTermsAction).toHaveBeenCalledWith({ offerId: OFFER, terms });
    expect(r).toEqual({ ok: true, data: { offerId: OFFER, version: 3 } });
  });

  it("a refusal (not a party, empty terms) is never success", async () => {
    proposeOfferTermsAction.mockResolvedValue({ status: "terms_empty" });
    expect(await COMPANY_EXECUTORS["company.propose-offer-terms"]({ offerId: OFFER, terms: {} }, ctx)).toMatchObject({
      ok: false,
      message: "terms_empty",
    });
    proposeOfferTermsAction.mockResolvedValue({ status: "not_authorized" });
    expect(await COMPANY_EXECUTORS["company.propose-offer-terms"]({ offerId: OFFER, terms: { capacity: 2 } }, ctx)).toMatchObject({
      ok: false,
      code: "not_authorized",
    });
  });
});

describe("the offer carried on to work", () => {
  it("withdraw and crew naming run the offer card's own actions", async () => {
    withdrawTeamOfferAction.mockResolvedValue({ status: "ok", outcome: "withdrawn" });
    expect(await COMPANY_EXECUTORS["company.withdraw-team-offer"]({ offerId: OFFER }, ctx)).toEqual({
      ok: true, data: { offerId: OFFER, outcome: "withdrawn" },
    });
    nameOfferUnitAction.mockResolvedValue({ status: "ok", outcome: "named", confirmationsCleared: true });
    expect(await COMPANY_EXECUTORS["company.name-offer-crew"]({ offerId: OFFER, crewId: REQUEST }, ctx)).toMatchObject({
      ok: true, data: { confirmationsCleared: true },
    });
    expect(nameOfferUnitAction).toHaveBeenCalledWith({ offerId: OFFER, unitTeamOrgId: REQUEST });
  });

  it("confirm passes exactly the version the person read; a newer one is refused", async () => {
    confirmShownOfferTermsAction.mockResolvedValue({ status: "terms_changed" });
    expect(await COMPANY_EXECUTORS["company.confirm-offer-terms"]({ offerId: OFFER, version: 2, crewToken: "crew:none" }, ctx)).toMatchObject({
      ok: false, message: "terms_changed",
    });
    expect(confirmShownOfferTermsAction).toHaveBeenCalledWith({ offerId: OFFER, expectedVersion: 2, crewToken: "crew:none" });
  });

  it("start work uses the chosen project, or a new one, and never guesses", async () => {
    startWorkFromOfferAction.mockResolvedValue({ status: "ok", projectId: REQUEST });
    await COMPANY_EXECUTORS["company.start-offer-work"]({ offerId: OFFER, projectId: REQUEST }, ctx);
    expect(startWorkFromOfferAction).toHaveBeenLastCalledWith({ offerId: OFFER, projectId: REQUEST });
    await COMPANY_EXECUTORS["company.start-offer-work"]({ offerId: OFFER, projectTitle: "House A" }, ctx);
    expect(startWorkFromOfferAction).toHaveBeenLastCalledWith({ offerId: OFFER, title: "House A" });
    startWorkFromOfferAction.mockClear();
    expect(await COMPANY_EXECUTORS["company.start-offer-work"]({ offerId: OFFER }, ctx)).toMatchObject({ ok: false, message: "project_required" });
    expect(startWorkFromOfferAction).not.toHaveBeenCalled();
  });
});
