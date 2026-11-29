import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { activeLocales } from "../i18n/config";

/**
 * The authenticated navigation chrome names itself in the reader's language.
 *
 * Found on the 390 px audit of the worker path: the phone's primary
 * navigation (`BottomNav`) announced its landmark as "Dashboard sections" and
 * every tab tap announced "Loading" — in English, on /lt, /ru, /pl, /nl and
 * /de alike. A screen-reader user on a phone heard English on every screen of
 * the product while the visible text was translated. The desktop tabs already
 * used `common.dashboardSections`; the phone bar did not.
 *
 * The rule pinned here: no chrome component that renders on every
 * authenticated page carries a literal English accessible name. Accessible
 * names come from the message catalogue like visible copy does.
 */

const ROOT = resolve(__dirname, "../..");

/** Rendered on every authenticated page (or on every nav tap). */
const CHROME = [
  "components/app/conversation/chat/conversation-header.tsx",
  "components/app/nav-link-pending.tsx",
  "components/app/dashboard-chrome.tsx",
  "components/app/account-menu.tsx",
  "components/app/header-search.tsx",
];

/** A literal accessible name written as a word, e.g. aria-label="Loading". */
const LITERAL_NAME = /\baria-label="[A-Za-z][^"]*"/g;

describe("authenticated nav chrome — accessible names are translated", () => {
  for (const file of CHROME) {
    it(`${file} has no literal English aria-label`, () => {
      const src = readFileSync(resolve(ROOT, file), "utf8");
      expect(src.match(LITERAL_NAME) ?? []).toEqual([]);
    });
  }

  it("the header landmark, menu links, directory heading and Back link use translated names", () => {
    const header = readFileSync(resolve(ROOT, "components/app/conversation/chat/conversation-header.tsx"), "utf8");
    expect(header).toContain('aria-label={t("common.dashboardSections")}');
    expect(header).toContain('label={t("common.nav.menu")}');
    expect(header).toContain('label={t("common.nav.more")}');
    expect(header).toMatch(/<h1\b[^>]*>\{t\("common\.nav\.areas"\)\}<\/h1>/);
    expect(header).toContain('<h1 className={headingClass}>{active === "company" ? companyLabel : placesLabel}</h1>');
    expect(header).toContain('const companyLabel = t("companyModel.title")');
    expect(header).toContain('const placesLabel = t("todayScreen.home.stations.title")');
    expect(header).toMatch(/<NavigationBack\b[^>]*label=\{t\("auth\.onboarding\.back"\)\}/);
    for (const locale of activeLocales) {
      const { common, auth, companyModel, todayScreen } = JSON.parse(readFileSync(resolve(ROOT, `messages/${locale}.json`), "utf8"));
      for (const label of [common.dashboardSections, common.nav.menu, common.nav.more, common.nav.areas, auth.onboarding.back, companyModel.title, todayScreen.home.stations.title]) {
        expect(label, locale).toMatch(/\S/);
      }
    }
  });

  it("the pending-navigation status reads common.loading in every active locale", () => {
    const src = readFileSync(resolve(ROOT, "components/app/nav-link-pending.tsx"), "utf8");
    expect(src).toContain('t("loading")');
    const en = JSON.parse(readFileSync(resolve(ROOT, "messages/en.json"), "utf8"));
    for (const locale of activeLocales.filter((locale) => locale !== "en")) {
      const cat = JSON.parse(readFileSync(resolve(ROOT, `messages/${locale}.json`), "utf8"));
      expect(cat.common?.loading, `${locale} common.loading`).toBeTruthy();
      expect(cat.common.loading, `${locale} common.loading is not English`).not.toBe(en.common.loading);
    }
  });
});
