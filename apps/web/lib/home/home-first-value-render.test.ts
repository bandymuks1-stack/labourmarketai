/**
 * "Start here" — RENDER proof of the first-sign-in value block. The real async
 * server view, rendered to static markup with the REAL message catalogs of
 * every active locale, fed by the pure model's own output. No database.
 *
 * Pinned here:
 *   - a brand-new person is asked ONE question (the trade, from the existing
 *     catalogue) — in every active locale, with no raw key;
 *   - with a trade, the same block names the open jobs, the skills they ask
 *     for (addable ones as buttons, held ones marked, the rest named only) and
 *     where the work is, with its source;
 *   - no gold: the home keeps its ONE primary action;
 *   - a hidden block draws nothing.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { activeLocales, type ActiveLocale } from "@/lib/i18n/config";
import type { PublicMarketFacts } from "@/lib/market/public-market-facts";

import { deriveFirstValue } from "./first-value";
import type { HomeFirstValue } from "./first-value-server";

const state = vi.hoisted(() => ({ locale: "en" }));

const WEB = join(__dirname, "..", "..");
const json = (rel: string) => JSON.parse(readFileSync(join(WEB, "messages", rel), "utf8")) as Record<string, unknown>;
const optional = (rel: string) => (existsSync(join(WEB, "messages", rel)) ? json(rel) : {});
const catalogs: Record<string, Record<string, unknown>> = {};
const catalog = (loc: string) =>
  (catalogs[loc] ??= {
    ...json(`${loc}.json`),
    skillNames: optional(`${loc}/skill-names.json`),
    labourMarket: optional(`${loc}/labour-market.json`),
    professions: optional(`${loc}/professions.json`),
  });

const lookup = (loc: string, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], catalog(loc));

function scoped(loc: string, ns: string) {
  const t = (key: string, values: Record<string, unknown> = {}) => {
    const v = lookup(loc, `${ns}.${key}`);
    if (typeof v !== "string") return `MISSING:${ns}.${key}`;
    return v
      .replace(/\{(\w+), plural,[^{]*\{([^}]*)\}[\s\S]*?\}\s*\}/g, (_, name: string, branch: string) =>
        branch.replace(/#/g, String(values[name] ?? "")),
      )
      .replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
  };
  t.has = (key: string) => typeof lookup(loc, `${ns}.${key}`) === "string";
  return t;
}

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async (ns: string) => scoped(state.locale, ns)),
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown }) =>
    createElement("a", { href, ...rest }, children as never),
}));
vi.mock("@/lib/worker/stated-profession-actions", () => ({ saveStatedProfessionAction: vi.fn() }));

import { HomeFirstValueView } from "@/components/app/home/home-first-value";

const html = (el: ReactElement | null) => (el ? renderToStaticMarkup(el) : "");

const FACTS: PublicMarketFacts = {
  professionSlug: "tiler",
  measuredAtIso: "2026-12-14T08:00:00.000Z",
  activeAds: 42,
  newAds7d: 5,
  newAds30d: 18,
  adsStatingPay: 0,
  rankingWindowAds: 42,
  rankingWindowCoversAll: true,
  topSkills: [
    { key: "first-value-skill-add", ads: 30 },
    { key: "first-value-skill-held", ads: 25 },
    { key: "first-value-skill-asked", ads: 3 },
  ],
  topCities: [{ key: "Oslo", ads: 9 }],
  countries: [
    { key: "NO", ads: 20 },
    { key: "DE", ads: 15 },
  ],
};

const BASE = {
  hasWorker: true,
  readsOk: true,
  professionSlugs: [] as string[],
  hasOwnWordsProfession: false,
  heldSkillSlugs: [] as string[],
  heldSkillCount: 0,
  facts: null as PublicMarketFacts | null,
  addableSkillIds: new Map<string, string>(),
};

const PICK: HomeFirstValue = { view: deriveFirstValue(BASE), workerId: "w-1", heldSkillIds: [] };
const MARKET: HomeFirstValue = {
  view: deriveFirstValue({
    ...BASE,
    professionSlugs: ["tiler"],
    heldSkillSlugs: ["first-value-skill-held"],
    heldSkillCount: 1,
    facts: FACTS,
    addableSkillIds: new Map([["first-value-skill-add", "skill-id-add"]]),
  }),
  workerId: "w-1",
  heldSkillIds: ["skill-id-held"],
};

const render = async (start: HomeFirstValue, locale: ActiveLocale = "en") =>
  html(await HomeFirstValueView({ start, locale }));

beforeEach(() => {
  state.locale = "en";
});

describe("first sign-in: one question, then the market on the same screen", () => {
  it("a brand-new person is asked for their trade from the catalogue", async () => {
    const out = await render(PICK);
    expect(out).toContain('data-testid="home-start"');
    expect(out).toContain('data-state="pick-profession"');
    expect(out).toContain('data-testid="home-start-pick-select"');
    // The catalogue, not a free field: several professions are offered.
    expect((out.match(/<option /g) ?? []).length).toBeGreaterThan(10);
  });

  it("with a trade, names the open jobs, the skills they ask for and where the work is", async () => {
    const out = await render(MARKET);
    expect(out).toContain('data-state="market"');
    expect(out).toContain('data-profession="tiler"');
    expect(out).toMatch(/data-testid="home-start-jobs"[\s\S]*42/);
    expect(out).toContain('href="/dashboard/opportunities"');
    expect(out).toMatch(/data-testid="home-start-skill-add"[^>]*data-skill="first-value-skill-add"/);
    expect(out).toMatch(/data-testid="home-start-skill-held"[^>]*data-skill="first-value-skill-held"/);
    expect(out).toMatch(/data-testid="home-start-skill-asked"[^>]*data-skill="first-value-skill-asked"/);
    expect(out).toContain('data-country="NO"');
    expect(out).toContain('data-testid="home-start-source"');
  });

  it("never draws gold: the home keeps its one primary action", async () => {
    for (const start of [PICK, MARKET]) {
      expect(await render(start)).not.toMatch(/bg-gradient-cta|shadow-cta-glow/);
    }
  });

  it("a hidden block draws nothing", async () => {
    expect(await render({ view: { kind: "hidden" }, workerId: null, heldSkillIds: [] })).toBe("");
  });

  it("speaks every active locale, with no missing message", async () => {
    for (const locale of activeLocales) {
      state.locale = locale;
      for (const start of [PICK, MARKET]) {
        const out = await render(start, locale);
        expect(out, locale).not.toContain("MISSING:");
      }
    }
  });
});
