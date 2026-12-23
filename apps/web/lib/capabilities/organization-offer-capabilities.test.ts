import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { CONVERSATION_TOKEN_SECRET: "unit-test-secret-with-enough-length", SUPABASE_SERVICE_ROLE_KEY: undefined },
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { has: () => false }),
}));

// THE ONE DISPATCHER the web chat uses: the write pairs must call exactly these.
const prepare = vi.fn(async (..._a: unknown[]) => ({ ok: true as const, token: "tok-0123456789", stateFingerprint: "fp" }));
const dispatch = vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({
  ok: true,
  data: { offerId: "offer-1", outcome: "created" },
}));
vi.mock("@/lib/conversation/dispatch", () => ({
  prepareConfirmationAction: (...a: unknown[]) => prepare(...a),
  dispatchWorkerAction: (...a: unknown[]) => dispatch(...a),
}));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    workspaces: [{ id: "org-1", kind: "organization", name: "Org One" }],
    activeWorkspaceId: "org-1",
    pointerAvailable: true,
  }),
}));

// The ONE employer resolver: who the offering organization is.
type Employer = { ok: true; companyId: string; organizationId: string; organizationName: string; role: string } | { ok: false; reason: string };
let employer: Employer = { ok: true, companyId: "co-1", organizationId: "org-1", organizationName: "Builder Org", role: "owner" };
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () => employer,
  isEmployerContextFailure: (reason: string) => ["error", "ambiguous-binding", "needs-migration", "company-missing"].includes(reason),
}));

// The live board and offer reads (lib/company/team-offer.ts), mocked at the module.
const listOfferableDemand = vi.fn();
const listSentOffers = vi.fn();
const listOfferTerms = vi.fn();
const loadOfferProgress = vi.fn();
// The ONE offer-thread opener (web button + web chat): party gate inside.
const openThread = vi.fn(async (..._a: unknown[]): Promise<{ route: string | null }> => ({ route: null }));
vi.mock("@/lib/company/team-offer-conversation", () => ({
  openTeamOfferThreadForChat: (...a: unknown[]) => openThread(...a),
}));

const loadOfferProgressAction = vi.fn();
vi.mock("@/lib/company/team-offer-actions", () => ({
  loadOfferProgressAction: (...a: unknown[]) => loadOfferProgressAction(...a),
}));
vi.mock("@/lib/company/team-offer", () => ({
  listOfferableDemand: (...a: unknown[]) => listOfferableDemand(...a),
  listSentOffers: (...a: unknown[]) => listSentOffers(...a),
  listOfferTerms: (...a: unknown[]) => listOfferTerms(...a),
  loadOfferProgress: (...a: unknown[]) => loadOfferProgress(...a),
}));

import { runAsBearerCaller } from "@/lib/api/bearer-caller-scope";
import { getConversationAction } from "@/lib/conversation/action-registry";
import { authorizeDispatch, heldDispatchRoles } from "@/lib/conversation/dispatch-core";
import { parseOfferableDemand, parseSentOffer, parseTermsVersion } from "@/lib/market/team-offer-model";
import { toolDefsOf } from "@/lib/mcp/toolset";

import type { CapabilityCaller } from "./contract";
import { ALREADY_CAPABILITIES } from "./conversation-action-bridge";
import {
  ORGANIZATION_OFFER_CAPABILITIES,
  threadIdFromRoute,
  projectOpenNeed,
  projectSentOffer,
} from "./organization-offer-capabilities";
import { exposedCapabilities, runCapability } from "./registry";

const supabase = {} as CapabilityCaller["supabase"];
const bearer: CapabilityCaller = { userId: "user-1", transport: "bearer", supabase, locale: "en", actorKind: "agent" };
const inScope = <T>(fn: () => Promise<T>) => runAsBearerCaller({ userId: "user-1", transport: "bearer", supabase }, fn);

const REQUEST = "6f1d1a2e-9c1b-4f6e-8e2a-0a1b2c3d4e5f";
const OFFER = "0f9e8d7c-6b5a-4f3e-9d1c-2b3a4c5d6e7f";

/** A raw v1 board row: it still carries the client's name, which must never surface. */
const RAW_NEED = {
  request_id: REQUEST,
  role_text: "tiler",
  country: "NL",
  team_size: 4,
  start_period: "next_month",
  duration: "3_months",
  language_requirement: "en",
  need_skill_slugs: ["tiling"],
  required_tools: ["laser_level"],
  company_name: "Client Secret BV",
  title: "Client secret title",
  description: "Client secret description",
  location: "Client street 1",
  open_offer_id: null,
  open_offer_status: null,
};

const RAW_SENT = {
  offer_id: OFFER,
  request_id: REQUEST,
  role_text: "tiler",
  country: "NL",
  company_name: "Client Secret BV",
  status: "accepted",
  offered_at: "2026-12-01T10:00:00Z",
  responded_at: "2026-12-02T10:00:00Z",
  assignment_id: null,
};

const IDENTITY_KEYS = ["companyName", "company_name", "client", "clientName", "title", "description", "location", "profileId", "address"];
const IDENTITY_TEXT = /Client Secret|Client secret|Client street/;

function expectNoIdentity(value: unknown) {
  const json = JSON.stringify(value);
  expect(json).not.toMatch(IDENTITY_TEXT);
  for (const key of IDENTITY_KEYS) expect(json, key).not.toContain(`"${key}"`);
}

beforeEach(() => {
  prepare.mockClear();
  dispatch.mockClear();
  listOfferableDemand.mockReset();
  listSentOffers.mockReset();
  listOfferTerms.mockReset();
  loadOfferProgress.mockReset();
  openThread.mockReset();
  openThread.mockResolvedValue({ route: null });
  employer = { ok: true, companyId: "co-1", organizationId: "org-1", organizationName: "Builder Org", role: "owner" };
});

const OFFER_ACTIONS = [
  "company.offer-organization",
  "company.propose-offer-terms",
  "company.withdraw-team-offer",
  "company.confirm-offer-terms",
  "company.name-offer-crew",
  "company.start-offer-work",
];

describe("OI-195 family — registered on the live path, nothing parallel", () => {
  const ids = ORGANIZATION_OFFER_CAPABILITIES.map((c) => [c.id, c.kind]);

  it("exposes the reads and the prepare → confirm pairs", () => {
    expect(ids).toEqual([
      ["open_needs.list", "read"],
      ["organization_offer.prepare", "draft"],
      ["organization_offer.confirm", "confirm"],
      ["organization_offers.sent_list", "read"],
      ["organization_offer.terms.get", "read"],
      ["organization_offer.terms_propose.prepare", "draft"],
      ["organization_offer.terms_propose.confirm", "confirm"],
      ["organization_offer.progress.get", "read"],
      ["organization_offer.withdraw.prepare", "draft"],
      ["organization_offer.withdraw.confirm", "confirm"],
      ["organization_offer.terms_confirm.prepare", "draft"],
      ["organization_offer.terms_confirm.confirm", "confirm"],
      ["organization_offer.crew_name.prepare", "draft"],
      ["organization_offer.crew_name.confirm", "confirm"],
      ["organization_offer.start_work.prepare", "draft"],
      ["organization_offer.start_work.confirm", "confirm"],
      ["organization_offer.thread_open", "execute"],
    ]);
    const exposed = new Set(exposedCapabilities().map((c) => c.id));
    for (const [id] of ids) expect(exposed.has(id as string), id as string).toBe(true);
  });

  it("the writes ARE the web chat actions, owned by name (no second tool for one act)", () => {
    expect(ALREADY_CAPABILITIES["company.offer-organization"]).toEqual(["organization_offer.prepare", "organization_offer.confirm"]);
    expect(ALREADY_CAPABILITIES["company.propose-offer-terms"]).toEqual([
      "organization_offer.terms_propose.prepare",
      "organization_offer.terms_propose.confirm",
    ]);
    for (const c of ORGANIZATION_OFFER_CAPABILITIES.filter((x) => x.kind === "draft" || x.kind === "confirm")) {
      expect(OFFER_ACTIONS).toContain(c.conversationActionId);
    }
  });

  it("every write is important_write behind the company/agency role gate", () => {
    for (const id of OFFER_ACTIONS) {
      const a = getConversationAction(id)!;
      expect(a.confirmation, id).toBe("important_write");
      expect([...a.allowedRoles].sort(), id).toEqual(["agency", "company"]);
      expect(a.precondition, id).toBe("has_company");
    }
  });

  it("descriptions state the direction: the SUPPLY side answering a NEED, with no client identity", () => {
    const byId = new Map(ORGANIZATION_OFFER_CAPABILITIES.map((c) => [c.id, c]));
    for (const id of ["open_needs.list", "organization_offer.prepare", "organization_offers.sent_list"]) {
      expect(byId.get(id)!.description, id).toContain("SUPPLY side answering a NEED");
      expect(byId.get(id)!.description, id).toContain("demand_create_draft");
    }
    expect(byId.get("open_needs.list")!.description).toMatch(/no client company, no title, no description, no address/);
    expect(byId.get("open_needs.list")!.description).toMatch(/no agency role is required/);
  });

  it("every tool converts to an MCP tool with a valid name", () => {
    for (const d of toolDefsOf(ORGANIZATION_OFFER_CAPABILITIES)) {
      expect(d.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(d.inputSchema.type).toBe("object");
    }
  });
});

describe("open_needs.list", () => {
  it("lists the live board for the ACTIVE organization, as what-is-needed only", async () => {
    listOfferableDemand.mockResolvedValue({
      status: "ok",
      rows: [parseOfferableDemand({
        ...RAW_NEED,
        opportunity_type: "subcontract",
        target_supply: "team",
        engagement_form: "company_subcontract",
      })],
    });
    const r = await inScope(() => runCapability("open_needs.list", bearer, {}));
    expect(listOfferableDemand).toHaveBeenCalledWith("org-1");
    expect(r.ok).toBe(true);
    const needs = (r.ok ? r.data?.needs : []) as unknown[];
    expect(needs).toEqual([
      {
        requestId: REQUEST,
        roleOrWorkType: "tiler",
        opportunityType: "subcontract",
        targetSupply: "team",
        engagementForm: "company_subcontract",
        country: "NL",
        teamSize: 4,
        start: "next_month",
        duration: "3_months",
        languageRequirement: "en",
        skills: ["tiling"],
        tools: ["laser_level"],
        yourOpenOfferId: null,
        yourOpenOfferStatus: null,
      },
    ]);
    expectNoIdentity(r);
  });

  it("a caller with no organization is refused and nothing is read", async () => {
    employer = { ok: false, reason: "personal-workspace" };
    const r = await inScope(() => runCapability("open_needs.list", bearer, {}));
    expect(r).toMatchObject({ ok: false, code: "no_organization_context" });
    expect(listOfferableDemand).not.toHaveBeenCalled();
  });

  it("an unreadable organization context is 'unavailable', never 'no organization'", async () => {
    employer = { ok: false, reason: "error" };
    const r = await inScope(() => runCapability("open_needs.list", bearer, {}));
    expect(r).toMatchObject({ ok: false, code: "unavailable" });
  });

  it("an unreadable board is 'unavailable', never an empty list; an unapplied one is needs_migration", async () => {
    listOfferableDemand.mockResolvedValue({ status: "unavailable" });
    expect(await inScope(() => runCapability("open_needs.list", bearer, {}))).toMatchObject({ ok: false, code: "unavailable" });
    listOfferableDemand.mockResolvedValue({ status: "needs_migration" });
    expect(await inScope(() => runCapability("open_needs.list", bearer, {}))).toMatchObject({ ok: false, code: "needs_migration" });
  });

  it("a bearer caller outside the MCP scope is refused before anything runs", async () => {
    const r = await runCapability("open_needs.list", bearer, {});
    expect(r).toMatchObject({ ok: false, code: "not_supported" });
    expect(listOfferableDemand).not.toHaveBeenCalled();
  });

  it("takes no organization id from the client", async () => {
    const r = await inScope(() => runCapability("open_needs.list", bearer, { organizationId: "org-2" }));
    expect(r).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("organization_offers.sent_list and organization_offer.terms.get", () => {
  it("the sent list carries the status and never the client's name (even after acceptance)", async () => {
    listSentOffers.mockResolvedValue({ status: "ok", rows: [parseSentOffer(RAW_SENT)] });
    const r = await inScope(() => runCapability("organization_offers.sent_list", bearer, {}));
    expect(listSentOffers).toHaveBeenCalledWith("org-1");
    expect(r.ok && (r.data?.offers as unknown[])).toEqual([
      {
        offerId: OFFER,
        requestId: REQUEST,
        roleOrWorkType: "tiler",
        country: "NL",
        status: "accepted",
        offeredAt: "2026-12-01T10:00:00Z",
        respondedAt: "2026-12-02T10:00:00Z",
      },
    ]);
    expectNoIdentity(r);
  });

  it("the sent list refuses a caller with no organization", async () => {
    employer = { ok: false, reason: "no-organization" };
    expect(await inScope(() => runCapability("organization_offers.sent_list", bearer, {}))).toMatchObject({
      ok: false,
      code: "no_organization_context",
    });
    expect(listSentOffers).not.toHaveBeenCalled();
  });

  it("terms are side-labelled versions with the answerable one named, no person", async () => {
    listOfferTerms.mockResolvedValue({
      status: "ok",
      rows: [
        parseTermsVersion({ version: 2, proposed_side: "receiver", mine: false, status: "proposed", capacity: 4, rate_text: "per m2", created_at: "x", proposed_by: "person-1" }),
        parseTermsVersion({ version: 1, proposed_side: "supplier", mine: true, status: "superseded", capacity: 3, created_at: "y" }),
      ],
    });
    const r = await inScope(() => runCapability("organization_offer.terms.get", bearer, { offerId: OFFER }));
    expect(listOfferTerms).toHaveBeenCalledWith(OFFER);
    expect(r.ok && r.data?.answerableVersion).toBe(2);
    const versions = (r.ok ? r.data?.versions : []) as Array<Record<string, unknown>>;
    expect(versions.map((v) => [v.version, v.proposedBy, v.yours])).toEqual([
      [2, "receiver", false],
      [1, "supplier", true],
    ]);
    expect(JSON.stringify(r)).not.toContain("person-1");
    expect(loadOfferProgress, "nothing confirmed, nothing more to read").not.toHaveBeenCalled();
  });

  it("a confirmation of a crew that changed since is not told as still given", async () => {
    const stored = parseTermsVersion({
      version: 2, proposed_side: "supplier", mine: true, status: "accepted",
      supplier_confirmed: true, receiver_confirmed: false, confirmed_by_me: true, created_at: "x",
    });
    const get = () => inScope(() => runCapability("organization_offer.terms.get", bearer, { offerId: OFFER }));
    listOfferTerms.mockResolvedValue({ status: "ok", rows: [stored] });
    const now = { mySide: "supplier", latestVersion: 2, supplierConfirmed: false, receiverConfirmed: false };
    loadOfferProgress.mockResolvedValueOnce({ status: "ok", rows: [now] });
    expect(await get()).toMatchObject({ ok: true, data: { versions: [{ supplierConfirmed: false, receiverConfirmed: false }] } });
    loadOfferProgress.mockResolvedValueOnce({ status: "ok", rows: [{ ...now, supplierConfirmed: true }] });
    expect(await get()).toMatchObject({ ok: true, data: { versions: [{ supplierConfirmed: true }] } });
    loadOfferProgress.mockResolvedValueOnce({ status: "unavailable" });
    expect(await get()).toMatchObject({ ok: false, code: "unavailable" });
    // Access lost between the two reads: no versions, not the ones read before.
    loadOfferProgress.mockResolvedValueOnce({ status: "ok", rows: [] });
    expect(await get()).toMatchObject({ ok: true, data: { versions: [], answerableVersion: null } });
  });
});

describe("organization_offer.prepare / confirm — the ONE dispatcher, token-confirmed", () => {
  it("prepare writes nothing: it asks the dispatcher for a token and echoes the input", async () => {
    const input = { requestId: REQUEST, note: "Crew of four" };
    const r = await inScope(() => runCapability("organization_offer.prepare", bearer, input));
    expect(prepare).toHaveBeenCalledWith("company.offer-organization", input);
    expect(dispatch).not.toHaveBeenCalled();
    expect(r).toMatchObject({
      ok: true,
      data: { action: "company.offer-organization", confirmationToken: "tok-0123456789", confirmWith: "organization_offer_confirm", input },
    });
  });

  it("confirm hands the token to the dispatcher, which verifies it", async () => {
    const input = { requestId: REQUEST };
    const r = await inScope(() =>
      runCapability("organization_offer.confirm", bearer, { input, confirmationToken: "tok-0123456789" }),
    );
    expect(dispatch).toHaveBeenCalledWith("company.offer-organization", input, { locale: "en", confirmationToken: "tok-0123456789" });
    expect(r).toMatchObject({ ok: true, data: { action: "company.offer-organization", offerId: "offer-1" } });
  });

  it("confirm without a token never reaches the dispatcher", async () => {
    const r = await inScope(() => runCapability("organization_offer.confirm", bearer, { input: { requestId: REQUEST } }));
    expect(r).toMatchObject({ ok: false, code: "invalid" });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("a role-gate refusal is passed through with a plain message, never a token", async () => {
    prepare.mockResolvedValueOnce({ ok: false, code: "not_authorized" } as never);
    const r = await inScope(() => runCapability("organization_offer.prepare", bearer, { requestId: REQUEST }));
    expect(r).toMatchObject({ ok: false, code: "not_authorized" });
    expect(JSON.stringify(r)).not.toContain("tok-");
  });

  it("an organization id cannot be smuggled into the offer (strict schema)", async () => {
    const r = await inScope(() =>
      runCapability("organization_offer.prepare", bearer, { requestId: REQUEST, teamId: "org-2" }),
    );
    expect(r).toMatchObject({ ok: false, code: "invalid" });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("terms propose goes through the same dispatcher under its own action", async () => {
    const input = { offerId: OFFER, terms: { capacity: 4, rateText: "per m2" } };
    await inScope(() => runCapability("organization_offer.terms_propose.prepare", bearer, input));
    expect(prepare).toHaveBeenCalledWith("company.propose-offer-terms", input);
  });
});

describe("a construction-type organization with NO agency role can list and offer", () => {
  it("the role gate admits the manager of a plain company: no agency role is consulted", () => {
    // A construction company's manager: no profile role, the active
    // organization opens the company space — exactly what heldRolesOf builds.
    const held = heldDispatchRoles({ profileRoles: [], opensCompanySpace: true, ownsWorkerProfile: false });
    expect([...held]).toEqual(["company"]);
    for (const id of OFFER_ACTIONS) {
      expect(authorizeDispatch({ descriptor: getConversationAction(id), heldRoles: held, executable: true }), id).toEqual({ ok: true });
    }
    // A person acting only for themselves is refused.
    const personal = heldDispatchRoles({ profileRoles: ["worker"], opensCompanySpace: false, ownsWorkerProfile: true });
    expect(authorizeDispatch({ descriptor: getConversationAction("company.offer-organization"), heldRoles: personal, executable: true })).toEqual({
      ok: false,
      code: "not_authorized",
    });
  });

  it("the board read does not depend on any declared capability", async () => {
    // The resolver answers for a construction company; no capability read
    // exists on this path at all.
    employer = { ok: true, companyId: "co-9", organizationId: "org-construction", organizationName: "Construction Org", role: "manager" };
    listOfferableDemand.mockResolvedValue({ status: "ok", rows: [parseOfferableDemand(RAW_NEED)] });
    const r = await inScope(() => runCapability("open_needs.list", bearer, {}));
    expect(listOfferableDemand).toHaveBeenCalledWith("org-construction");
    expect(r).toMatchObject({ ok: true, data: { actingFor: "Construction Org", count: 1 } });
  });
});

describe("pure projections", () => {
  it.each([
    RAW_NEED,
    { ...RAW_NEED, opportunity_type: "unknown", target_supply: "unknown", engagement_form: "unknown" },
  ])("keeps unavailable or unknown need classifications null", (raw) => {
    expect(projectOpenNeed(parseOfferableDemand(raw)!)).toMatchObject({
      opportunityType: null,
      targetSupply: null,
      engagementForm: null,
    });
  });

  it("project only the closed list of fields", () => {
    expect(Object.keys(projectOpenNeed(parseOfferableDemand(RAW_NEED)!)).sort()).toEqual(
      [
        "country",
        "duration",
        "engagementForm",
        "languageRequirement",
        "opportunityType",
        "requestId",
        "roleOrWorkType",
        "skills",
        "start",
        "targetSupply",
        "teamSize",
        "tools",
        "yourOpenOfferId",
        "yourOpenOfferStatus",
      ].sort(),
    );
    expect(Object.keys(projectSentOffer(parseSentOffer(RAW_SENT)!))).not.toContain("companyName");
  });
});

describe("organization_offer.thread_open — owner decision 2026-12-09 (F6 rejected)", () => {
  const CONV = "11111111-2222-4333-8444-555555555555";

  it("opens the existing thread through the ONE party-gated opener and returns only the conversation id", async () => {
    openThread.mockResolvedValue({ route: `/en/dashboard/communication/${CONV}?offer=${OFFER}` });
    const r = await inScope(() => runCapability("organization_offer.thread_open", bearer, { offerId: OFFER }));
    expect(openThread).toHaveBeenCalledWith({ offerId: OFFER, locale: "en" });
    expect(r).toMatchObject({ ok: true, data: { offerId: OFFER, conversationId: CONV } });
    // No counterpart, no person, no contact detail in what it returns.
    expect(Object.keys((r as { data: object }).data).sort()).toEqual(["conversationId", "offerId", "structuredDestination"]);
    expectNoIdentity(r);
  });

  it("does not wait for acceptance: the description and the live statuses say offered too", async () => {
    const d = ORGANIZATION_OFFER_CAPABILITIES.find((c) => c.id === "organization_offer.thread_open")!;
    expect(d.description).toMatch(/while the offer is offered, accepted or assigned/);
    expect(d.description).toMatch(/discloses no contact details/);
    const { TEAM_OFFER_LIVE_STATUSES, evaluateTeamOfferContact } = await import("@/lib/communication/communication-eligibility");
    expect(TEAM_OFFER_LIVE_STATUSES).toContain("offered");
    expect(evaluateTeamOfferContact({ offerStatus: "offered", side: "supplier" })).toBe("allowed");
    // A non-party, or a dead offer, is refused by the same pure gate.
    expect(evaluateTeamOfferContact({ offerStatus: "offered", side: null })).toBe("not_a_party");
    expect(evaluateTeamOfferContact({ offerStatus: "declined", side: "supplier" })).toBe("offer_not_live");
  });

  it("a non-party (the opener answers no route) is refused and nothing is returned", async () => {
    const r = await inScope(() => runCapability("organization_offer.thread_open", bearer, { offerId: OFFER }));
    expect(r).toMatchObject({ ok: false, code: "not_available" });
    expect(JSON.stringify(r)).not.toContain("conversationId");
  });

  it("refuses outside the authorized bearer scope and never calls the opener", async () => {
    const r = await runCapability("organization_offer.thread_open", bearer, { offerId: OFFER });
    expect(r).toMatchObject({ ok: false });
    expect(openThread).not.toHaveBeenCalled();
  });

  it("the schema is strict: no counterpart or organization id can be smuggled in", async () => {
    const r = await inScope(() =>
      runCapability("organization_offer.thread_open", bearer, { offerId: OFFER, counterpartProfileId: REQUEST }),
    );
    expect(r).toMatchObject({ ok: false });
    expect(openThread).not.toHaveBeenCalled();
  });

  it("reads the conversation id only from the canonical route shape", () => {
    expect(threadIdFromRoute(`/lt/dashboard/communication/${CONV}?offer=${OFFER}`)).toBe(CONV);
    expect(threadIdFromRoute(`/lt/dashboard/communication?notice=cannot_open`)).toBeNull();
    expect(threadIdFromRoute(null)).toBeNull();
  });
});

describe("organization_offer.progress.get — the way to work", () => {
  it("says what is missing, and gives the client its own projects", async () => {
    loadOfferProgressAction.mockResolvedValue({
      status: "ok",
      progress: {
        mySide: "receiver", offerKind: "organization", status: "accepted", unitNamed: true, unitName: "Crew Secret",
        unitMemberCount: 3, latestVersion: 2, supplierConfirmed: true, receiverConfirmed: false, agreed: false,
      },
      crews: [],
      projects: [{ id: REQUEST, title: "House A" }],
    });
    const r = await inScope(() => runCapability("organization_offer.progress.get", bearer, { offerId: OFFER }));
    expect(r).toMatchObject({
      ok: true,
      data: { yourSide: "receiver", latestTermsVersion: 2, agreed: false, missing: ["terms_not_agreed"], projects: [{ projectId: REQUEST, title: "House A" }] },
    });
  });

  it("an unreadable offer is unavailable, never an empty success", async () => {
    loadOfferProgressAction.mockResolvedValue({ status: "unavailable" });
    const r = await inScope(() => runCapability("organization_offer.progress.get", bearer, { offerId: OFFER }));
    expect(r).toMatchObject({ ok: false, code: "unavailable" });
  });

  it("start work and confirm only PREPARE until the person confirms", async () => {
    const input = { offerId: OFFER, projectId: REQUEST };
    await inScope(() => runCapability("organization_offer.start_work.prepare", bearer, input));
    expect(prepare).toHaveBeenCalledWith("company.start-offer-work", input);
    loadOfferProgress.mockResolvedValue({ status: "ok", rows: [{
      status: "accepted", unitNamed: false, unitName: null, unitMemberCount: 0, crewToken: "a".repeat(64), latestVersion: 2,
    }] });
    listOfferTerms.mockResolvedValue({ status: "ok", rows: [{ version: 2, status: "accepted" }] });
    await inScope(() => runCapability("organization_offer.terms_confirm.prepare", bearer, { offerId: OFFER, version: 2 }));
    expect(prepare).toHaveBeenCalledWith("company.confirm-offer-terms", { offerId: OFFER, version: 2, crewToken: "a".repeat(64) });
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe("answering a received offer: the terms are shown before they are agreed", () => {
  const terms = (over: Record<string, unknown> = {}) => ({
    version: 2, status: "proposed", mine: false, proposedSide: "supplier", capacity: 4, rateText: "24 EUR/h", ...over,
  });
  const answer = (input: Record<string, unknown>) =>
    inScope(() => runCapability("company.respond-team-offer.prepare", bearer, input));

  it("the tool names already connected clients use are unchanged", () => {
    const ids = exposedCapabilities().map((c) => c.id);
    expect(ids).toContain("company.respond-team-offer.prepare");
    expect(ids).toContain("company.respond-team-offer.confirm");
  });

  it("a client that did not name the open version gets the terms and NO token", async () => {
    listOfferTerms.mockResolvedValue({ status: "ok", rows: [terms()] });
    // an older app or assistant (no version), and one that saw another version
    for (const named of [{}, { expectedVersion: 1 }]) {
      const r = await answer({ offerId: OFFER, decision: "accepted", ...named });
      expect(r).toMatchObject({ ok: false, code: "terms_not_shown", termsVersion: 2, currentTerms: { version: 2, rateText: "24 EUR/h" } });
      expect(JSON.stringify(r)).not.toContain("tok-");
    }
    // a version that is no longer open
    listOfferTerms.mockResolvedValue({ status: "ok", rows: [] });
    expect(await answer({ offerId: OFFER, decision: "accepted", expectedVersion: 2 })).toMatchObject({
      ok: false, code: "terms_not_shown", termsVersion: null, currentTerms: null,
    });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("naming the open version prepares exactly that version", async () => {
    listOfferTerms.mockResolvedValue({ status: "ok", rows: [terms()] });
    const r = await answer({ offerId: OFFER, decision: "accepted", expectedVersion: 2 });
    const input = { offerId: OFFER, decision: "accepted", expectedVersion: 2 };
    expect(prepare).toHaveBeenCalledWith("company.respond-team-offer", input);
    expect(r).toMatchObject({ ok: true, data: { input, termsVersion: 2, currentTerms: { version: 2, rateText: "24 EUR/h" } } });
  });

  it("confirm carries that version, and a refusal brings the new terms", async () => {
    dispatch.mockResolvedValueOnce({ ok: false, code: "terms_changed", currentTerms: { version: 3 } });
    const input = { offerId: OFFER, decision: "accepted", expectedVersion: 2 };
    const r = await inScope(() =>
      runCapability("company.respond-team-offer.confirm", bearer, { input, confirmationToken: "tok-0123456789" }),
    );
    expect(dispatch.mock.calls[0]![1]).toEqual(input);
    expect(r).toMatchObject({ ok: false, code: "terms_changed", currentTerms: { version: 3 } });
  });

  it("no terms: says so; own proposal or an unreadable read: no token", async () => {
    listOfferTerms.mockResolvedValueOnce({ status: "ok", rows: [] });
    expect(await answer({ offerId: OFFER, decision: "accepted" })).toMatchObject({ ok: true, data: { currentTerms: null, termsVersion: null } });
    prepare.mockClear();
    listOfferTerms.mockResolvedValueOnce({ status: "ok", rows: [terms({ mine: true })] });
    expect(await answer({ offerId: OFFER, decision: "accepted" })).toMatchObject({ ok: false, code: "awaiting_other_side" });
    listOfferTerms.mockResolvedValueOnce({ status: "unavailable" });
    expect(await answer({ offerId: OFFER, decision: "accepted" })).toMatchObject({ ok: false, code: "unavailable" });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("a decline needs no terms", async () => {
    expect(await answer({ offerId: OFFER, decision: "declined" })).toMatchObject({ ok: true });
    expect(listOfferTerms).not.toHaveBeenCalled();
  });
});

describe("confirming terms names the crew that was shown; texts match behaviour", () => {
  const progress = (over: Record<string, unknown> = {}) => ({
    mySide: "receiver", offerKind: "organization", status: "accepted", unitNamed: true, unitName: "North crew",
    unitMemberCount: 5, crewToken: "b".repeat(64), latestVersion: 2, supplierConfirmed: true, receiverConfirmed: false, agreed: false, ...over,
  });

  it("prepares no confirmation for stale, incomplete or unreadable terms", async () => {
    const call = () => inScope(() =>
      runCapability("organization_offer.terms_confirm.prepare", bearer, { offerId: OFFER, version: 2 }),
    );
    loadOfferProgress.mockResolvedValue({ status: "ok", rows: [progress()] });
    listOfferTerms.mockResolvedValueOnce({ status: "ok", rows: [{ version: 3, status: "proposed" }] });
    expect(await call()).toMatchObject({ ok: false, code: "terms_changed" });
    listOfferTerms.mockResolvedValueOnce({ status: "unavailable" });
    expect(await call()).toMatchObject({ ok: false, code: "unavailable" });
    loadOfferProgress.mockResolvedValueOnce({ status: "ok", rows: [progress({ crewToken: null })] });
    expect(await call()).toMatchObject({ ok: false, code: "unavailable" });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("prepare shows the crew and signs it into the input", async () => {
    listOfferTerms.mockResolvedValue({ status: "ok", rows: [{ version: 2, status: "accepted", rateText: "24 EUR/h" }] });
    loadOfferProgress.mockResolvedValue({ status: "ok", rows: [progress()] });
    const r = await inScope(() =>
      runCapability("organization_offer.terms_confirm.prepare", bearer, { offerId: OFFER, version: 2 }),
    );
    const input = { offerId: OFFER, version: 2, crewToken: "b".repeat(64) };
    expect(prepare).toHaveBeenCalledWith("company.confirm-offer-terms", input);
    expect(r).toMatchObject({ ok: true, data: { input, crewName: "North crew", crewMemberCount: 5, crewReference: "b".repeat(12), currentTerms: { version: 2, rateText: "24 EUR/h" } } });
  });

  it("an earlier crew's confirmation is never shown beside the crew of today", async () => {
    listOfferTerms.mockResolvedValue({ status: "ok", rows: [{ version: 2, status: "accepted", supplierConfirmed: true, receiverConfirmed: true }] });
    loadOfferProgress.mockResolvedValue({ status: "ok", rows: [progress({ supplierConfirmed: false })] });
    expect(await inScope(() =>
      runCapability("organization_offer.terms_confirm.prepare", bearer, { offerId: OFFER, version: 2 }),
    )).toMatchObject({ ok: true, data: { currentTerms: { supplierConfirmed: false, receiverConfirmed: false } } });
  });

  it("no token when the offer is not the caller's", async () => {
    loadOfferProgress.mockResolvedValue({ status: "ok", rows: [] });
    const r = await inScope(() =>
      runCapability("organization_offer.terms_confirm.prepare", bearer, { offerId: OFFER, version: 2 }),
    );
    expect(r).toMatchObject({ ok: false, code: "not_authorized" });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("progress carries crew name and size, and an unreadable project list is not an empty one", async () => {
    const call = () => inScope(() => runCapability("organization_offer.progress.get", bearer, { offerId: OFFER }));
    loadOfferProgressAction.mockResolvedValueOnce({ status: "ok", progress: progress(), crews: [], projects: null });
    expect(await call()).toMatchObject({ ok: true, data: { crewName: "North crew", crewMemberCount: 5, projects: [], notRead: ["projects"] } });
    loadOfferProgressAction.mockResolvedValueOnce({ status: "ok", progress: progress(), crews: [], projects: [] });
    expect((await call() as { data: object }).data).not.toHaveProperty("notRead");
  });

  it("tools on any offer the caller is a party to do not claim the active workspace; crew naming overwrites", () => {
    const by = new Map(exposedCapabilities().map((c) => [c.id, c]));
    for (const id of ["company.respond-team-offer", "organization_offer.terms_propose", "organization_offer.withdraw", "organization_offer.terms_confirm", "organization_offer.crew_name"]) {
      for (const step of ["prepare", "confirm"]) {
        const text = by.get(`${id}.${step}`)!.description;
        expect(text, id).toContain("any offer the caller is a party to");
        expect(text, id).not.toContain("Acts in the caller's ACTIVE workspace");
      }
    }
    expect(by.get("organization_offer.start_work.confirm")!.description).toContain("ACTIVE workspace");
    expect(by.get("organization_offer.crew_name.confirm")!.annotations.destructiveHint).toBe(true);
  });
});
