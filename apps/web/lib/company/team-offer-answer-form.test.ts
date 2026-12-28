import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";

/**
 * The offer card's answer is a FORM posting the one answer action, so a press
 * before React attaches is an ordinary browser POST. It carries the terms
 * version on the screen or none; the database refuses any other.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/company/team-offer-conversation", () => ({ openTeamOfferConversationAction: vi.fn() }));
const respond = vi.hoisted(() => vi.fn());
const terms = vi.hoisted(() => vi.fn());
vi.mock("@/lib/company/team-offer", async (orig) => ({
  ...(await orig<object>()),
  respondToTeamOffer: respond,
  listOfferTerms: terms,
}));

import { respondToTeamOfferAction } from "@/lib/company/team-offer-actions";
import { TeamOffersReceived } from "@/components/app/team-offers-received";
import type { ReceivedTeamOffer, TeamOfferAnswerState } from "@/lib/market/team-offer-model";

const OFFER = "0f9e8d7c-6b5a-4f3e-9d1c-2b3a4c5d6e7f";
const post = (decision: string, expectedVersion = "") => {
  const form = new FormData();
  form.set("offerId", OFFER);
  form.set("decision", decision);
  form.set("expectedVersion", expectedVersion);
  return respondToTeamOfferAction({ status: "idle" } as TeamOfferAnswerState, form);
};
const version = (n: number, mine = false) => ({ status: "ok", rows: [{ version: n, status: "proposed", mine }] });

/** The database's own rule (respond_team_demand_offer_v2), on one offer. */
let open: number | null;
let answered: "accepted" | "declined" | null;
beforeEach(() => {
  open = null;
  answered = null;
  terms.mockReset().mockImplementation(async () => (open === null ? { status: "ok", rows: [] } : version(open)));
  respond.mockReset().mockImplementation(async (a: { decision: string; expectedVersion?: number | null }) => {
    if (a.decision === "accept" && open !== (a.expectedVersion ?? null)) return { status: "terms_changed" };
    const next = a.decision === "accept" ? "accepted" : "declined";
    if (answered === next) return { status: "ok", outcome: `already_${next}` };
    answered = next;
    open = null;
    return { status: "ok", outcome: next };
  });
});

describe("an answer posted by the form", () => {
  it.each([["accept", "accepted"], ["decline", "declined"]])("%s pressed twice is one answer, said both times", async (decision, outcome) => {
    expect(await post(decision)).toEqual({ status: "ok", outcome, offerId: OFFER });
    expect(await post(decision)).toEqual({ status: "ok", outcome: `already_${outcome}`, offerId: OFFER });
  });

  it("terms nobody opened are named, never agreed to, however often it is pressed", async () => {
    open = 2;
    expect(await post("accept")).toEqual({ status: "terms_unread", version: 2, offerId: OFFER });
    expect(await post("accept")).toEqual({ status: "terms_unread", version: 2, offerId: OFFER });
    expect(respond.mock.calls.map(([a]) => a.expectedVersion)).toEqual([null, null]);
    expect(answered).toBeNull();
  });

  it("the version on the screen is agreed to; pressed twice it is still one answer", async () => {
    open = 2;
    expect(await post("accept", "2")).toEqual({ status: "ok", outcome: "accepted", offerId: OFFER });
    expect(await post("accept", "2")).toEqual({ status: "ok", outcome: "already_accepted", offerId: OFFER });
  });

  it("a newer version than the one on the screen is shown first", async () => {
    open = 3;
    expect(await post("accept", "2")).toEqual({ status: "terms_unread", version: 3, offerId: OFFER });
    expect(answered).toBeNull();
  });

  it("the person's own open terms wait for the other side", async () => {
    open = 3;
    terms.mockResolvedValue(version(3, true));
    expect(await post("accept")).toEqual({ status: "terms_await_other_side", offerId: OFFER });
    expect(answered).toBeNull();
  });

  it("unreadable terms stay a refusal, and a malformed post reaches nothing", async () => {
    open = 2;
    terms.mockResolvedValue({ status: "unavailable" });
    expect(await post("accept")).toEqual({ status: "terms_changed", offerId: OFFER });
    respond.mockClear();
    for (const bad of [post("accept", "x"), post("accept", "0"), post("agree"), respondToTeamOfferAction({ status: "idle" } as TeamOfferAnswerState, new FormData())])
      expect((await bad).status).not.toBe("ok");
    expect(respond).not.toHaveBeenCalled();
  });
});

function renderCard(
  mySide: ReceivedTeamOffer["mySide"], status: ReceivedTeamOffer["status"] = "offered",
  offerKind: ReceivedTeamOffer["offerKind"] = "organization",
) {
  const offer = {
    offerId: OFFER, teamName: "North crew", status, mySide, offerKind, memberCount: 4, deployableMin: null, deployableMax: null,
    availabilityStatus: null, availableFrom: null, consentedMembers: 4, skills: [], languages: [], note: null, assignmentId: null,
  } as unknown as ReceivedTeamOffer;
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never,
      createElement(TeamOffersReceived, { requestId: "r", offers: [{ offer, match: null }], projects: [{ id: "p1", title: "Buyer project" }], needOpen: true, workCountry: "LT" })),
  );
}

it("the server's HTML answers by itself: one form, two submits, no version filled in", () => {
  const html = renderCard("receiver");
  // 6.12: the need's work country reaches the terms box of the receiving side.
  expect(html).toMatch(new RegExp(`<a(?=[^>]*data-testid="team-offer-terms-country-${OFFER}")(?=[^>]*href="/en/labour-market/lt")`));
  const form = html.split("<form").find((f) => f.includes("team-offer-accept-"))!;
  expect(form).toBeDefined();
  expect(form).toMatch(/name="expectedVersion"[^>]*value=""/);
  for (const decision of ["accept", "decline"])
    expect(form).toMatch(new RegExp(`<button(?=[^>]*type="submit")(?=[^>]*name="decision")(?=[^>]*value="${decision}")`));
});

it.each(["offered", "accepted"] as const)("a dual representative sees the next step on the %s receiver card", (status) => {
  const html = renderCard("supplier", status);
  expect(html).toContain(en.teamDemandOffer.received.supplierRepresentative);
  expect(html).toContain("North crew");
  expect(html).toContain(`team-offer-terms-${OFFER}`);
  for (const id of ["team-offer-accept", "team-offer-decline", "team-offer-message", "offer-candidates"])
    expect(html).not.toContain(`data-testid="${id}-${OFFER}"`);
});

it("an incomplete side read never identifies a person as the supplier or offers a receiver action", () => {
  const html = renderCard(null);
  expect(html).toContain(en.teamDemandOffer.received.sideUnavailable);
  expect(html).not.toContain(en.teamDemandOffer.received.supplierRepresentative);
  expect(html).not.toMatch(/data-testid="team-offer-(accept|decline)-/);
});

it("a dual representative can assign an accepted brigade to the buyer’s project", () => {
  const html = renderCard("supplier", "accepted", "team");
  expect(html).toContain(`team-offer-assign-submit-${OFFER}`);
  expect(html).toContain("Buyer project");
  expect(html).not.toMatch(/data-testid="team-offer-(accept|decline)-/);
});
