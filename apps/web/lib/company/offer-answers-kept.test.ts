import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";

/**
 * Where an answered offer leaves the list (the offers waiting for an answer),
 * its card goes in the response that answers it. The outcome stays on the
 * page, and one offer being answered never holds another back.
 */
type Form = [Record<string, unknown>, () => void, boolean];
const react = vi.hoisted(() => ({ forms: [] as Form[] }));
vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  // In the order they are rendered: the list's own form, then one per card.
  useActionState: () => react.forms.shift() ?? [{ status: "idle" }, () => {}, false],
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/company/team-offer-conversation", () => ({ openTeamOfferConversationAction: vi.fn() }));

import { PendingTeamOffers, withAnsweredInPlace, type PendingOfferGroup } from "@/components/app/pending-team-offers";
import { TeamOffersReceived } from "@/components/app/team-offers-received";
import type { ReceivedTeamOffer } from "@/lib/market/team-offer-model";

const offer = (offerId: string, teamName: string) =>
  ({
    offerId, teamName, status: "offered", mySide: "receiver", offerKind: "team", memberCount: 4, deployableMin: null, deployableMax: null,
    availabilityStatus: null, availableFrom: null, consentedMembers: 4, skills: [], languages: [], note: null, assignmentId: null,
  }) as unknown as ReceivedTeamOffer;
const NORTH = offer("a1", "North crew");
const SOUTH = offer("a2", "South crew");
const EAST = offer("a3", "East crew");
const need = (demandId: string, ...offers: ReceivedTeamOffer[]): PendingOfferGroup => ({ demandId, title: `Need ${demandId}`, country: null, offers });

const html = (node: ReactNode) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never, node));
const list = (...offers: ReceivedTeamOffer[]) =>
  html(createElement(PendingTeamOffers, { groups: offers.length > 0 ? [need("n1", ...offers)] : [] }));
const lines = (page: string) => [...page.matchAll(/<p role="status"[^>]*>(.*?)<\/p>/g)].map((m) => m[1]!);
const button = (page: string, id: string) => page.match(new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
const idle: Form = [{ status: "idle" }, () => {}, false];
const { received, refusal } = en.teamDemandOffer;

beforeEach(() => {
  react.forms = [];
});

describe("answering one of several offers", () => {
  it("holds back only its own buttons while it is sent", () => {
    react.forms = [idle, [{ status: "idle" }, () => {}, true], idle];
    const page = list(NORTH, SOUTH);
    expect(button(page, "team-offer-decline-a1")).toMatch(/ disabled=""/);
    expect(button(page, "team-offer-accept-a2")).not.toMatch(/ disabled=""/);
    expect(button(page, "team-offer-decline-a2")).not.toMatch(/ disabled=""/);
  });

  it("keeps an answered offer where it was, and drops one that left by itself", () => {
    const before = [need("n1", NORTH, SOUTH, EAST), need("n2", offer("b1", "Other"))];
    const answered = (...ids: string[]) => (id: string) => ids.includes(id);
    const order = (groups: PendingOfferGroup[]) => groups.map((g) => [g.demandId, ...g.offers.map((o) => o.offerId)]);
    expect(order(withAnsweredInPlace(before, [need("n1", NORTH, EAST), before[1]!], answered("a2")))).toEqual([["n1", "a1", "a2", "a3"], ["n2", "b1"]]);
    // The need itself leaves with its last offer.
    expect(order(withAnsweredInPlace(before, [before[1]!], answered("a1", "a3")))).toEqual([["n1", "a1", "a3"], ["n2", "b1"]]);
    expect(order(withAnsweredInPlace(before, [need("n1", SOUTH)], answered()))).toEqual([["n1", "a2"]]);
    // A new offer comes in as the list has it.
    expect(order(withAnsweredInPlace([need("n1", NORTH)], [need("n1", SOUTH)], answered("a1")))).toEqual([["n1", "a1", "a2"]]);
  });

  const left = (state: Record<string, unknown>, told: { ok: boolean; text: string } | null = null) => {
    react.forms = [[state, () => {}, false]];
    return html(
      createElement(TeamOffersReceived, { requestId: "n1", offers: [{ offer: NORTH, match: null, left: { height: 240, told } }], projects: [], needOpen: true, workCountry: null }),
    );
  };
  it("an answered offer that left keeps its name, its outcome and its height, and no button", () => {
    const page = left({ status: "ok", outcome: "declined", offerId: "a1" });
    expect(lines(page)).toEqual([received.outcome.declined]);
    expect(page).toContain("North crew");
    expect(page).toContain("4 of 4");
    expect(page).not.toContain(en.teamDemandOffer.status.offered);
    expect(page).toMatch(/min-height:240px/);
    expect(page).not.toMatch(/<button|<form/);
  });
  it("says what was agreed in its terms box, and never sends to terms that are gone", () => {
    expect(lines(left({ status: "idle" }, { ok: true, text: "Agreed." }))).toEqual(["Agreed."]);
    expect(lines(left({ status: "terms_unread", version: 2, offerId: "a1" }))).toEqual([refusal.offer_not_open]);
  });
  it("one that left after a refusal says that it is no longer open, not the old refusal", () => {
    expect(lines(left({ status: "idle" }, { ok: false, text: refusal.terms_changed }))).toEqual([refusal.offer_not_open]);
    expect(lines(left({ status: "error", offerId: "a1" }))).toEqual([refusal.offer_not_open]);
    // The closed need is still the reason.
    expect(lines(left({ status: "demand_closed", offerId: "a1" }))).toEqual([refusal.demand_closed]);
  });
});

describe("a press the browser itself sent, before React attached", () => {
  it("says the outcome, or the refusal, once the card is gone", () => {
    react.forms = [[{ status: "ok", outcome: "declined", offerId: "a1" }, () => {}, false]];
    expect(lines(list())).toEqual([received.outcome.declined]);
    react.forms = [[{ status: "offer_not_open", offerId: "a1" }, () => {}, false]];
    expect(lines(list(SOUTH))[0]).toBe(refusal.offer_not_open);
  });

  it("while the card is there, that card says it and no other", () => {
    react.forms = [[{ status: "terms_unread", version: 2, offerId: "a1" }, () => {}, false]];
    const said = lines(list(NORTH, SOUTH));
    expect(said).toHaveLength(3);
    expect(said[0]).toBe("");
    expect(said[1]).not.toBe("");
    expect(said[2]).toBe("");
  });
});

it("the status line is in the page before anything is answered", () => {
  const page = html(createElement(TeamOffersReceived, { requestId: "r", offers: [{ offer: NORTH, match: null }], projects: [], needOpen: true, workCountry: null }));
  expect(lines(page)).toEqual([""]);
  expect(page).toMatch(/<p role="status" tabindex="-1" class="sr-only"/);
});
