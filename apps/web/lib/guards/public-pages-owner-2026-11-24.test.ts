import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Owner decisions of 2026-11-24 (evening) for the public product and the
 * first onboarding step. Layout and wording only: no price, plan difference,
 * condition, right or function changes.
 */
const read = (p: string): string => readFileSync(join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");

describe("owner 2026-11-24 — public pages", () => {
  it("no locale says the paid offer is a single plan for good", () => {
    // Owner-approved structure: FREE, START, BUSINESS, PREMIUM; the last two are
    // not sold until they are complete. It may never say only one paid plan exists.
    const banned = /Yra vienas mokamas planas|vienintelį mokamą planą|There is one paid plan|the same one paid plan|One plan for every kind/;
    for (const locale of ["lt", "en", "de", "pl", "ru", "nl", "sv", "da", "et", "lv", "no"]) {
      const pricing = JSON.stringify(JSON.parse(read(`messages/${locale}.json`)).pricing);
      expect(pricing, locale).not.toMatch(banned);
    }
    // Owner permission 2026-12-09 (OI-193), verbatim: "Kainodaros puslapio DUK
    // ir kitus tekstus leidžiu atnaujinti pagal faktinį parduodamų planų
    // funkcionalumą." The page now names the four plans on sale (FREE, START,
    // BUSINESS, PREMIUM) instead of "one paid plan at present".
    const lt = JSON.parse(read("messages/lt.json")).pricing;
    expect(lt.subcopyConfirmed).toContain("Siūlomi keturi planai — nemokamas ir mokami START, BUSINESS bei PREMIUM");
    expect(lt.faq[0].q).toBe("Kuo skiriasi planai?");
  });

  it("the plans FAQ and subcopy name all four plans and state no unconfirmed figure (owner 2026-12-09)", () => {
    // "Only one paid plan" is no longer true anywhere. Numeric limits, storage
    // and support hours are not owner-confirmed for this copy, so the plans
    // answer and the subcopy carry no figure other than the four prices.
    const onePaid = /vienas mokamas planas|tik vienas mokamas|one paid plan|ein bezahlter Plan|jeden płatny plan|один платный план|één betaald plan|en betald plan|én betalt plan|üks tasuline plaan|viens maksas plāns|один платний/i;
    const figure = /\d+(?:[.,]\d+)?\s*(?:GB|h\b|val|hour|Stunden|godzin|час|uur|timm|timer|tund|stund|годин|users?|naudotoj)/i;
    for (const locale of ["lt", "en", "de", "pl", "ru", "nl", "sv", "da", "et", "lv", "no", "uk"]) {
      const p = JSON.parse(read(`messages/${locale}.json`)).pricing;
      const copy: string[] = [p.subcopyConfirmed, p.faq[0].q, p.faq[0].a, ...(p.faqClosed ?? [])];
      for (const s of copy) {
        expect(s, `${locale}: ${s}`).not.toMatch(onePaid);
        expect(s, `${locale}: ${s}`).not.toMatch(figure);
      }
      for (const plan of ["START", "BUSINESS", "PREMIUM"]) expect(p.faq[0].a, `${locale} faq[0]`).toContain(plan);
      // Only owner-decided figures may appear in the plans answer: the prices,
      // and the agency client limits (Free 1, START 3) with their cutover date
      // 10 December 2026 (decision S1, 2026-12-09, review of #4056 B2).
      const numbers = (p.faq[0].a.match(/\d+/g) ?? []).map(Number);
      expect(numbers.every((n: number) => [95, 495, 995, 1, 3, 10, 2026].includes(n)), `${locale}: ${numbers}`).toBe(true);
    }
  });

  it("the pricing questions are folds; every answer stays in the document", () => {
    const page = read("app/[locale]/(marketing)/pricing/page.tsx");
    expect(page).toContain('data-testid="pricing-faq"');
    expect(page).toMatch(/<details key=\{item\.q\} className="group">/);
    expect(page).toContain("{item.a}");
    // prices and plan differences stay on the page, unfolded
    expect(page).toContain("<PricingTable />");
    expect(page).toContain("<PrePaymentPlanBoundary />");
  });

  it("the recruitment service is named and marked as not a plan; its detail is one fold", () => {
    const offer = read("components/marketing/concierge-offer.tsx");
    expect(offer).toContain('data-testid="concierge-offer-fold"');
    const summary = offer.slice(offer.indexOf("<summary", offer.indexOf("concierge-offer-fold")), offer.indexOf("</summary>", offer.indexOf("concierge-offer-fold")));
    expect(summary).toContain('{t("title")}');
    expect(summary).toContain('{t("separate")}');
    expect(offer).toContain('{t("note")}');
    expect(offer).toContain("steps.map(");
  });

  it("the for-workers claim is one short sentence in every catalog", () => {
    for (const locale of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv"]) {
      const sub = (JSON.parse(read(`messages/${locale}.json`)) as { pages: { workers: { subcopy: string } } }).pages.workers.subcopy;
      expect(sub.length, locale).toBeGreaterThan(20);
      expect(sub.length, locale).toBeLessThanOrEqual(80);
      expect(sub.replace(/^\[EN\] /, "").split(/[.!?]\s/).length, locale).toBe(1);
    }
  });

  it("on the landing an advert card takes the page's border colour (no bright default border in the dark theme)", () => {
    const band = read("components/marketing/landing-open-jobs-band.tsx");
    expect(band).toContain("[&>a]:border-ink-600");
  });
});

describe("owner 2026-11-24 — onboarding step 1 is the choice", () => {
  const wizard = read("components/app/onboarding-wizard.tsx");
  it("no product paragraph and no description under an option", () => {
    expect(wizard).not.toContain('data-testid="onboarding-lead"');
    expect(wizard).not.toContain("rolePicker.intent.${intent}.desc");
  });
  it("the multi-choice line, the one instruction and the six titles stay", () => {
    expect(wizard).toContain('data-testid="onboarding-role-multi-note"');
    expect(wizard).toContain('data-testid="onboarding-continue-hint"');
    expect(wizard).toContain("rolePicker.intent.${intent}.title");
  });
});
