import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * NO INTERFACE NOISE: the "No account required" badge (owner decision 0032,
 * 2026-11-15).
 *
 * Every public function card on the landing's goal navigation carried a badge
 * saying it needed no account. It told the visitor nothing they could act on and
 * was removed with its key (`siteNav.nav.opensNow`) in every catalogue. This
 * guard keeps it from coming back under another key.
 *
 * TWO CHECKS. No catalogue value may BE the removed badge, in any namespace. And no
 * PUBLIC marketing copy may say it inside a sentence either ("free, no account",
 * "without an account"): the first version allowed that, and by 2026-12 the phrase
 * stood on six public pages. Copy for signed-in screens is not matched there:
 * "no account" is a real state of a person in an organisation's list.
 */

const MESSAGES = resolve(__dirname, "../../messages");

/** The removed badge text, exactly as it stood in each catalogue. */
const REMOVED_BADGE: Readonly<Record<string, string>> = {
  lt: "Paskyros nereikia",
  en: "No account required",
  ru: "Учётная запись не нужна",
  pl: "Konto nie jest wymagane",
  de: "Kein Konto erforderlich",
  nl: "Geen account nodig",
  sv: "Inget konto krävs",
  da: "Kræver ingen konto",
  et: "Kontot ei ole vaja",
  lv: "Konts nav nepieciešams",
  no: "Krever ingen konto",
};

function values(node: unknown, prefix = "", out: [string, string][] = []): [string, string][] {
  if (typeof node === "string") out.push([prefix, node]);
  else if (Array.isArray(node)) node.forEach((v, i) => values(v, `${prefix}.${i}`, out));
  else if (node && typeof node === "object")
    for (const [k, v] of Object.entries(node)) values(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}

describe("Guard: the 'No account required' badge does not return (decision 0032)", () => {
  for (const [locale, badge] of Object.entries(REMOVED_BADGE)) {
    it(`${locale}: no catalogue value is exactly "${badge}"`, () => {
      const catalogue = JSON.parse(readFileSync(resolve(MESSAGES, `${locale}.json`), "utf8"));
      const hits = values(catalogue)
        .filter(([, v]) => v.trim().toLowerCase() === badge.toLowerCase())
        .map(([k]) => k);
      expect(hits, `${locale}: badge text found at`).toEqual([]);
    });
  }

  it("the removed key is gone from every catalogue", () => {
    for (const locale of Object.keys(REMOVED_BADGE)) {
      const catalogue = JSON.parse(readFileSync(resolve(MESSAGES, `${locale}.json`), "utf8"));
      expect(catalogue.siteNav?.nav?.opensNow, locale).toBeUndefined();
    }
  });
});

/** Marketing namespaces: what a signed-out visitor reads. */
const PUBLIC_NAMESPACES = [
  "agencies", "calculators", "companies", "companyNeed", "conciergeOffer", "landing", "pages",
  "planBoundary", "pricing", "shared", "siteNav", "waitlist", "workAbroad", "workLifecycle", "workers",
] as const;

/** "No account" inside a sentence, per language. */
const NO_ACCOUNT: Readonly<Record<string, RegExp>> = {
  lt: /be paskyros|paskyros nereik|be registracijos/i,
  en: /\bno account\b|without (an account|registering)|account is not (needed|required)/i,
  ru: /без (уч[её]тной записи|аккаунта|регистрации)|(аккаунт|уч[её]тная запись|регистрация) не (нуж|требу)|не нуж(ен аккаунт|на уч[её]тная)/i,
  pl: /bez (zakładania )?konta|nie wymaga konta|nie potrzeba konta|konto nie jest (wymagane|potrzebne)/i,
  de: /ohne (ein )?(benutzer)?konto|kein (benutzer)?konto/i,
  nl: /zonder (een )?account|geen account/i,
  sv: /utan (ett )?konto|inget konto/i,
  da: /uden (en )?konto|ingen konto|ikke en konto/i,
  uk: /без (облікового запису|акаунт\S*|реєстрації)|не потребує облікового запису|обліковий запис не потріб/i,
  et: /ilma konto|konto(t)? ei ole vaja/i,
  lv: /bez konta|konts nav/i,
  no: /uten (en )?konto|ingen konto/i,
};

/**
 * NOT YET REMOVED: the landing's copy is hash-frozen (lib/guards/landing-freeze.ts) and
 * changing it is the owner's act. Take a key off this list with that change.
 */
const FROZEN_LANDING = new Set(["landing.openJobs.sub", "landing.v3.adverts.sub", "landing.v3.needFree"]);

describe("Guard: public copy does not say 'no account' inside a sentence (decision 0032)", () => {
  it.each(Object.keys(NO_ACCOUNT))("%s", (locale) => {
    const catalogue = JSON.parse(readFileSync(resolve(MESSAGES, `${locale}.json`), "utf8"));
    const hits = PUBLIC_NAMESPACES.flatMap((ns) => values(catalogue[ns], ns))
      .filter(([k, v]) => NO_ACCOUNT[locale].test(v) && !FROZEN_LANDING.has(k))
      .map(([k, v]) => `${k}: ${v}`);
    expect(hits).toEqual([]);
  });

  it("nor do the public pages' search descriptions", () => {
    const metadata = readFileSync(resolve(MESSAGES, "../lib/seo/metadata.ts"), "utf8");
    const copy = [...metadata.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
    const hits = copy.filter((v) => Object.values(NO_ACCOUNT).some((rx) => rx.test(v)));
    expect(hits).toEqual([]);
  });
});
