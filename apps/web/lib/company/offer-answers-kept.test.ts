import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";

/**
 * Where an answered offer leaves the list (the offers waiting for an answer),
 * its card goes in the response that answers it. The outcome stays on the
 * page, in one status line that is always there and takes the focus.
 */
const react = vi.hoisted(() => ({ state: { status: "idle" } as Record<string, unknown>, focus: vi.fn() }));
vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  useActionState: () => [react.state, () => {}, false],
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/company/team-offer-conversation", () => ({ openTeamOfferConversationAction: vi.fn() }));

import { OfferAnswersKept } from "@/components/app/offer-answers-kept";
import { TeamOffersReceived } from "@/components/app/team-offers-received";
import type { ReceivedTeamOffer } from "@/lib/market/team-offer-model";

const offer = (offerId: string, teamName: string) =>
  ({
    offerId, teamName, status: "offered", offerKind: "team", memberCount: 4, deployableMin: null, deployableMax: null,
    availabilityStatus: null, availableFrom: null, consentedMembers: 4, skills: [], languages: [], note: null, assignmentId: null,
  }) as unknown as ReceivedTeamOffer;
const NORTH = offer("a1", "North crew");
const SOUTH = offer("a2", "South crew");

const html = (node: ReactNode) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never, node));
const card = (offers: ReceivedTeamOffer[]) =>
  createElement(TeamOffersReceived, { requestId: "r", offers: offers.map((o) => ({ offer: o, match: null })), projects: [], needOpen: true });
const list = (offers: ReceivedTeamOffer[]) =>
  html(
    createElement(
      OfferAnswersKept,
      { names: Object.fromEntries(offers.map((o) => [o.offerId, o.teamName])) } as never,
      offers.length > 0 ? card(offers) : null,
    ),
  );
const lines = (page: string) => [...page.matchAll(/<p role="status"[^>]*>(.*?)<\/p>/g)].map((m) => m[1]!);

beforeEach(() => {
  react.state = { status: "idle" };
});

describe("the list an answered offer leaves", () => {
  it("says the outcome once the card is gone", () => {
    react.state = { status: "ok", outcome: "declined", offerId: "a1" };
    expect(lines(list([]))).toEqual([en.teamDemandOffer.received.outcome.declined]);
  });

  it("says a refusal too, when the offer left the list meanwhile", () => {
    react.state = { status: "offer_not_open", offerId: "a1" };
    expect(lines(list([SOUTH]))[0]).toBe(en.teamDemandOffer.refusal.offer_not_open);
  });

  it("while the card is there, that card says it and no other", () => {
    react.state = { status: "terms_unread", version: 2, offerId: "a1" };
    const said = lines(list([NORTH, SOUTH]));
    expect(said).toHaveLength(3);
    expect(said[0]).toBe("");
    expect(said[1]).not.toBe("");
    expect(said[2]).toBe("");
  });
});

it("the status line is in the page before anything is answered", () => {
  expect(lines(html(card([NORTH])))).toEqual([""]);
  expect(html(card([NORTH]))).toMatch(/<p role="status" tabindex="-1" class="sr-only"/);
});
