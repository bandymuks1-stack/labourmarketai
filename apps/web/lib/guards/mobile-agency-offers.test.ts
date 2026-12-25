/**
 * GUARD — the native app answers agency and team offers through the web
 * chat's own capabilities (owner order 2026-11-16: one shared client, no
 * parallel backend), never shows a worker name, and words every line exactly
 * as the web chat does.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(resolve(REPO, p), "utf8");

const LOCALES = ["en", "lt", "ru", "nl", "de", "pl", "sv", "da"] as const;

/** Mobile key → the web `conversation.chat` key it mirrors. */
const SAME_WORDS: Record<string, string> = {
  "agencyOffers.title": "chipAgencyOffers",
  "agencyOffers.none": "clientOffersNone",
  "agencyOffers.candidatesIntro": "clientOffersIntro",
  "agencyOffers.teamsIntro": "teamOffersIntro",
  "agencyOffers.teamStatusAgreed": "teamOfferStatusAgreed",
  "agencyOffers.accept": "chipOfferAccept",
  "agencyOffers.decline": "chipOfferDecline",
  "agencyOffers.agree": "chipTeamOfferAgree",
  "agencyOffers.accepted": "offerAccepted",
  "agencyOffers.declined": "offerDeclined",
  "agencyOffers.failed": "offerDecisionFailed",
  "agencyOffers.teamAgreed": "teamOfferAgreed",
  "agencyOffers.teamDeclined": "teamOfferDeclined",
  "agencyOffers.candidatesUnavailable": "clientOffersUnavailable",
  "agencyOffers.teamsUnavailable": "teamOffersUnavailable",
};

describe("mobile agency offers", () => {
  const screen = read("apps/mobile/src/screens/agency-offers.tsx");

  it("reads and answers through the canonical capabilities only", () => {
    expect(screen).toContain('useCapability<ClientOffersData>("client.agency_offers.get", NO_ARGS)');
    expect(screen).toContain('"company.respond-offer"');
    expect(screen).toContain('"company.respond-team-offer"');
    expect(screen).toContain("name: `${capabilityOf(answer)}.prepare`");
    expect(screen).toContain("name: `${capabilityOf(answer)}.confirm`");
    expect(screen).not.toMatch(/supabase\s*\.\s*from\(/);
  });

  it("confirms with the prepare's own input and token", () => {
    expect(screen).toMatch(/args: \{ input: prepared\.input, confirmationToken: prepared\.confirmationToken \}/);
  });

  it("a read that did not answer is never shown as 'nobody offered' (decision 0022)", () => {
    const shapes = read("apps/mobile/src/capability-shapes.ts");
    expect(shapes).toContain("readonly offersUnreadable?: boolean;");
    expect(shapes).toContain("readonly teamOffersUnreadable?: boolean;");
    const unavailable = screen.indexOf('testID="agency-offers-unavailable"');
    const none = screen.indexOf('testID="agency-offers-none"');
    expect(unavailable).toBeGreaterThan(-1);
    expect(none).toBeGreaterThan(unavailable);
    expect(screen).toContain("{unreadNotes}");
  });

  it("agreeing shows the offer's terms first and names their version", () => {
    const readAt = screen.indexOf('name: "organization_offer.terms.get"');
    expect(readAt).toBeGreaterThan(-1);
    expect(screen.indexOf("name: `${capabilityOf(answer)}.prepare`")).toBeGreaterThan(readAt);
    expect(screen).toContain("...(terms !== null ? { expectedVersion: terms.version } : {})");
    const shown = screen.indexOf("<OfferTerms terms={flow.terms} />");
    expect(shown).toBeGreaterThan(-1);
    expect(screen.indexOf('testID="agency-offers-confirm"')).toBeGreaterThan(shown);
    // Newer terms at the confirm: prepared again (read, shown), never re-sent.
    expect(screen).toMatch(/code === "terms_changed"\) \{\s*await prepare\(answer, true\);/);
  });

  it("the terms read in the web's own words in every locale", () => {
    const messages = read("apps/mobile/src/i18n/messages.ts");
    for (const locale of LOCALES) {
      const { terms, refusal } = JSON.parse(read(`apps/web/messages/${locale}.json`)).teamDemandOffer;
      for (const [key, text] of [
        ["termsByOther", terms.byOther], ["termsCapacity", terms.capacity], ["termsRate", terms.rate],
        ["termsPeriod", terms.period], ["termsPlace", terms.place], ["termsScope", terms.scope],
        ["termsConditions", terms.conditions], ["termsAgreeNote", terms.agreeNote],
        ["termsChanged", refusal.terms_changed], ["termsAwaitOther", refusal.terms_await_other_side],
      ]) {
        expect(messages, `${locale} ${key}`).toContain(`"agencyOffers.${key}": ${JSON.stringify(text)},`);
      }
    }
  });

  it("only an open team offer can be answered", () => {
    expect(screen).toContain('offer.status === "offered"');
  });

  it("never shows a worker name or contact", () => {
    expect(screen).not.toMatch(/\.(workerName|fullName|full_name|email|phone|contact)\b/);
  });

  it("uses the web chat's own words in every locale", () => {
    const messages = read("apps/mobile/src/i18n/messages.ts");
    for (const locale of LOCALES) {
      const web = JSON.parse(read(`apps/web/messages/${locale}.json`)).conversation.chat as Record<string, string>;
      const start = messages.indexOf(locale === "en" ? "const en = {" : `const ${locale}: Catalogue = {`);
      const end = messages.indexOf(locale === "en" ? "\n} as const;" : "\n};", start);
      const block = messages.slice(start, end);
      for (const [mobileKey, webKey] of Object.entries(SAME_WORDS)) {
        expect(block, `${locale} ${mobileKey}`).toContain(`"${mobileKey}": ${JSON.stringify(web[webKey])}`);
      }
    }
  });
});
