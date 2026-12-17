import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Activation audit 2026-10-26: people who never finished onboarding restarted
 * the wizard about three times as often as those who did — a reload (pull to
 * refresh chained from the country list), a language switch or Back threw a
 * person who had reached step 2 back to step 1, because step, intents and
 * country lived only in React state. These pins keep the fix in place.
 */
const WEB = resolve(__dirname, "../..");
const wizard = readFileSync(resolve(WEB, "components/app/onboarding-wizard.tsx"), "utf8");
const listbox = readFileSync(resolve(WEB, "components/ui/DarkListbox.tsx"), "utf8");

describe("the onboarding wizard keeps its place", () => {
  it("keeps step, intents, country and catalogue professions — never the name or free text", () => {
    expect(wizard).toMatch(/const ONBOARDING_DRAFT_KEY = "lm\.onboarding\.draft\.v1"/);
    // Step and intents go through draftRolesToSave: an invitation's default
    // role is never saved as the person's choice (review round 13).
    expect(wizard).toMatch(
      /writeOnboardingDraft\(draftKey, \{[\s\S]*?\.\.\.draftRolesToSave\(\{ skipRoleStep \}, \{ step, intents: \[\.\.\.intents\] \}, savedDraftRolesRef\.current\),\s*country,/,
    );
    expect(wizard).not.toMatch(/writeOnboardingDraft\([^)]*displayName/);
    // Only registry slugs: an entry carrying the person's own words is skipped.
    expect(wizard).toMatch(/professions\.flatMap\(\(p\) => \(p\.slug && !p\.label \? \[p\.slug\] : \[\]\)\)/);
    expect(wizard).toMatch(/PROFESSION_SLUGS\.includes\(p\)/);
  });

  it("survives closing the tab per ACCOUNT (registration continuity 2026-12-04)", () => {
    // With the page's opaque per-account key the draft lives in localStorage
    // under that key; without one it stays in this tab's sessionStorage.
    expect(wizard).toMatch(/\{ store: window\.localStorage, key: `\$\{ONBOARDING_DRAFT_KEY\}:\$\{accountKey\}` \}/);
    expect(wizard).toMatch(/\{ store: window\.sessionStorage, key: ONBOARDING_DRAFT_KEY \}/);
    const page = readFileSync(resolve(WEB, "app/[locale]/onboarding/page.tsx"), "utf8");
    expect(page).toMatch(/createHash\("sha256"\)\.update\(`onboarding_draft:\$\{user\.id\}`\)/);
    expect(page).toMatch(/draftKey=\{draftKey\}/);
  });

  it("an untouched draft expires after 30 days (review round 14, shared browsers)", () => {
    // Every save stamps savedAt; a read discards (and removes) a stale draft.
    expect(wizard).toMatch(/store\.setItem\(key, JSON\.stringify\(\{ \.\.\.d, savedAt: Date\.now\(\) \}\)\)/);
    expect(wizard).toMatch(
      /if \(!onboardingDraftFresh\(d\.savedAt, Date\.now\(\)\)\) \{\s*store\.removeItem\(key\);\s*return null;/,
    );
  });

  it("restores once after hydration, only known intents and a listed country", () => {
    // Only known intents: restoredOnboardingDraft filters through isFirstRunIntent
    // (lib/onboarding/first-run-intent.ts), and the invitation wins over the
    // draft's roles (registered-in-time.test.ts).
    expect(wizard).toMatch(/restoredOnboardingDraft\(draft, \{ skipRoleStep \}\)/);
    expect(wizard).toMatch(/countryOptions\.some\(\(o\) => o\.value === draft\.country\)/);
  });

  it("every storage access is guarded (private mode must not break onboarding)", () => {
    const helpers = wizard.slice(wizard.indexOf("function readOnboardingDraft"), wizard.indexOf("/** Role cards"));
    // read, write, sweep (review round 15) and clear: each one guarded.
    expect((helpers.match(/try \{/g) ?? []).length).toBe(4);
    expect((helpers.match(/\} catch \{/g) ?? []).length).toBe(4);
  });

  it("forgets the draft when onboarding completes, on both success paths", () => {
    expect((wizard.match(/clearOnboardingDraft\(draftKey\);/g) ?? []).length).toBe(2);
  });

  it("step 2 opens at its own top", () => {
    expect(wizard).toMatch(/if \(step === 2\) window\.scrollTo\(\{ top: 0 \}\)/);
  });

  it("the listbox does not chain its scroll into the page (pull to refresh)", () => {
    expect(listbox).toMatch(/className="max-h-60 overflow-auto overscroll-contain"/);
  });
});
