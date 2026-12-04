import { beforeEach, describe, expect, it, vi } from "vitest";

import { notificationDestination } from "../../../mobile/src/notification-destination";
import { renderNotificationEmail } from "@/lib/email/notification-email";
import { notificationEventHref } from "@/lib/notifications/events";
import {
  offerNoticeId, readReceivedOfferNotice, readSentCandidateOfferNotice, readSentTeamOfferNotice,
} from "./offer-notice-read";

const fixture = vi.hoisted(() => ({
  client: vi.fn(),
  candidates: vi.fn(),
  teams: vi.fn(),
  sent: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: fixture.client }));
vi.mock("@/lib/agency/bridge-read", () => ({ RECEIVER_CANDIDATE_OFFER_LIMIT: 100, readOfferedCandidatesForRequest: fixture.candidates }));
vi.mock("./team-offer", () => ({ RECEIVER_TEAM_OFFER_LIMIT: 50, listReceivedOffers: fixture.teams, listSentOffers: fixture.sent }));

const ID = "14f719e8-e571-4fa4-8509-748e5aa3927e";
const NEED = "48a397e8-4841-4a50-9ca7-c92531c433c9";
const USER = "efc1756a-f2a4-4859-9489-43a79ac8d190";
const ORG = "143964e3-8e9f-4102-99bb-776c28442b48";
const OTHER = "135999f7-33f3-4361-8805-7eb55af8f01a";
const employer = { organizationId: ORG, companyId: USER, role: "owner" } as const;
const need = { title: "Selected need", status: "submitted", kind: "company_request", profile_id: USER };

function table(data: object | null) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  };
}

function session(tables: Record<string, ReturnType<typeof table>>, companyAuthority = true) {
  const from = vi.fn((name: string) => {
    if (!tables[name]) throw new Error(`Unexpected read: ${name}`);
    return tables[name];
  });
  const rpc = vi.fn().mockResolvedValue({ data: companyAuthority, error: null });
  fixture.client.mockResolvedValue({
    from, rpc,
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
  });
  return { from, rpc };
}

describe("exact durable offer links", () => {
  it.each([
    ["team_offer_received", "team_demand_offer", `scouting?offerNotice=team&offer=${ID}&request=${NEED}`],
    ["candidate_offer_received", "agency_candidate_offer", `scouting?offerNotice=candidate&offer=${ID}&request=${NEED}`],
    ["team_offer_answered", "team_demand_offer_response", `people?offerNotice=team&offer=${ID}`],
    ["candidate_offer_answered", "agency_candidate_offer_response", `partners?offerNotice=candidate&offer=${ID}`],
  ] as const)("%s keeps the exact entity across email and native handoff", async (eventType, kind, route) => {
    const href = `/dashboard/company/${route}`;
    const metadata = { requestId: NEED, decision: "accepted" };
    expect(notificationEventHref(kind, metadata, ID.toUpperCase())).toBe(href);
    expect(notificationDestination(href, `event_${eventType}`)).toEqual({ kind: "web", path: href });
    const mail = await renderNotificationEmail({ locale: "en", eventType, entityType: kind, entityId: ID, metadata });
    expect(mail?.deepLink).toBe(`https://labourmarket.ai/en${href}`);
  });

  it("keeps a focused unavailable fallback for historical malformed locators", () => {
    expect(notificationEventHref("team_demand_offer", { requestId: "bad", decision: "accepted" }, "bad"))
      .toBe("/dashboard/company/scouting?offerNotice=team");
    expect(notificationEventHref("agency_candidate_offer_response"))
      .toBe("/dashboard/company/partners?offerNotice=candidate");
    expect(offerNoticeId([ID, OTHER])).toBeNull();
  });
});

describe("received exact offers retain current permission and status", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses the active demand scope and selects only the requested team offer", async () => {
    const demands = table({ ...need, status: "closed" });
    session({ customer_requests: demands });
    fixture.teams.mockResolvedValue({ status: "ok", rows: [
      { offerId: OTHER, status: "offered" }, { offerId: ID, status: "accepted" },
    ] });
    expect(await readReceivedOfferNotice(employer, "team", NEED, ID)).toMatchObject({
      kind: "team", offer: { offerId: ID, status: "accepted" }, needOpen: false,
    });
    expect(demands.eq).toHaveBeenCalledWith("id", NEED);
    expect(demands.or).toHaveBeenCalledWith(`organization_id.eq.${ORG},and(organization_id.is.null,profile_id.eq.${USER})`);
    expect(fixture.teams).toHaveBeenCalledExactlyOnceWith(NEED);
  });

  it("reports incomplete coverage when either canonical receiver window is saturated", async () => {
    session({ customer_requests: table(need), agency_candidate_offers: table({ request_id: NEED }) });
    fixture.teams.mockResolvedValue({ status: "ok", rows: Array.from({ length: 50 }, () => ({ offerId: OTHER })) });
    fixture.candidates.mockResolvedValue(Array.from({ length: 100 }, () => ({ offerId: OTHER })));
    expect(await readReceivedOfferNotice(employer, "team", NEED, ID)).toEqual({ kind: "unavailable" });
    expect(await readReceivedOfferNotice(employer, "candidate", NEED, ID)).toEqual({ kind: "unavailable" });
  });

  it("never probes offers for a need outside the active scope", async () => {
    session({ customer_requests: table(null) });
    expect(await readReceivedOfferNotice(employer, "team", NEED, ID)).toEqual({ kind: "missing" });
    expect(fixture.teams).not.toHaveBeenCalled();
  });

  it("uses only the current exact client offer and verifies canonical scope without the old metadata", async () => {
    const anchor = table({ request_id: NEED });
    session({ agency_candidate_offers: anchor, customer_requests: table(need) });
    fixture.candidates.mockResolvedValue([
      { offerId: OTHER, offerStatus: "offered" }, { offerId: ID, offerStatus: "declined" },
    ]);
    expect(await readReceivedOfferNotice(employer, "candidate", null, ID)).toMatchObject({
      kind: "candidate", offer: { offerId: ID, offerStatus: "declined" },
    });
    expect(anchor.eq.mock.calls).toEqual([["id", ID], ["client_company_id", USER]]);
    expect(fixture.candidates).toHaveBeenCalledExactlyOnceWith(NEED);
    fixture.candidates.mockClear();
    expect(await readReceivedOfferNotice(employer, "candidate", OTHER, ID)).toEqual({ kind: "missing" });
    expect(fixture.candidates).not.toHaveBeenCalled();
  });

  it("denies revoked candidate rows and distinguishes a failed canonical read", async () => {
    const anchor = table({ request_id: NEED });
    session({ agency_candidate_offers: anchor, customer_requests: table(need) });
    fixture.candidates.mockResolvedValue([]);
    expect(await readReceivedOfferNotice(employer, "candidate", NEED, ID)).toEqual({ kind: "missing" });
    fixture.candidates.mockResolvedValue(null);
    expect(await readReceivedOfferNotice(employer, "candidate", NEED, ID)).toEqual({ kind: "unavailable" });
  });
});

describe("supplier outcomes stay with the current agency or caller's team", () => {
  beforeEach(() => vi.clearAllMocks());

  it("never shows a nonowner an offer solely because RLS would permit an administrative read", async () => {
    const { from } = session({}, false);
    expect(await readSentCandidateOfferNotice(employer, ID)).toEqual({ kind: "missing" });
    expect(from).not.toHaveBeenCalled();
    const otherAuthority = session({}, true);
    expect(await readSentCandidateOfferNotice({ ...employer, role: "manager" }, ID)).toEqual({ kind: "missing" });
    expect(otherAuthority.rpc).not.toHaveBeenCalled();
    session({ team_demand_offers: table({ team_org_id: OTHER, status: "accepted" }), organizations: table(null) });
    expect(await readSentTeamOfferNotice(employer, ID)).toEqual({ kind: "missing" });
    expect(fixture.sent).not.toHaveBeenCalled();
  });

  it("shows the actual agency offer state with an active connection and share on the exact offer", async () => {
    const offers = table({ status: "declined" });
    session({ agency_candidate_offers: offers });
    expect(await readSentCandidateOfferNotice(employer, ID)).toEqual({ kind: "sent-candidate", status: "declined" });
    expect(offers.eq.mock.calls).toEqual([
      ["id", ID], ["agency_company_id", USER],
      ["agency_client_request_shares.status", "active"], ["agency_client_connections.status", "active"],
    ]);
  });

  it("shows an owned brigade's own historical withdrawn offer even beyond its summary window", async () => {
    const organizations = table({ id: OTHER });
    session({ team_demand_offers: table({ team_org_id: OTHER, status: "withdrawn" }), organizations });
    fixture.sent.mockResolvedValue({ status: "ok", rows: [] });
    expect(await readSentTeamOfferNotice(employer, ID))
      .toEqual({ kind: "sent-team", status: "withdrawn", summary: undefined });
    expect(organizations.eq.mock.calls).toEqual([
      ["id", OTHER], ["organization_type", "team"], ["owner_profile_id", USER],
    ]);
  });
});
