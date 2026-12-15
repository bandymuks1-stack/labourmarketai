import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  COMMAND_REGISTRY,
  MAX_COMMAND_RESULTS,
  matchCommands,
  normalizeForSearch,
  type CommandAudience,
} from "../navigation/command-registry";

/**
 * WAGON 3 guards — universal command finder (train doc §WAGON 3):
 *
 *  1. every registry route exists (resolved against the real app tree);
 *  2. no result points to an INTERNAL_ADMIN / GATED_PREVIEW /
 *     DUPLICATE_DRIFT / REDIRECT_STUB surface unless audience === "admin"
 *     (admin entries may target INTERNAL_ADMIN only);
 *  3. no duplicate conflicting labels for one action;
 *  4. no payment / checkout action in the registry;
 *  5. registry i18n completeness — labels + synonyms in lt/en/ru;
 *  6. the finder UI renders results ONLY from the registry (no free
 *     navigation invention);
 *  7. audience filtering: admin-only entries never match for non-admins.
 */

const APP_DIR = join(process.cwd(), "app", "[locale]");
const ACTIVE = ["lt", "en", "ru"] as const;

/**
 * A registry route without its fragment.
 *
 * A `#anchor` names a POSITION on a page, not a page — the registry's own
 * contract already says anchored destinations are allowed ("anchors like the
 * demand intake"), and resolving `/dashboard/account#lmc` against the file tree
 * would look for a directory called `account#lmc`. Stripping it here is also
 * what keeps the forbidden-target check honest: without it, appending any
 * fragment to a banned route would walk straight past the set membership test.
 */
function pathOf(route: string): string {
  const hash = route.indexOf("#");
  return hash === -1 ? route : route.slice(0, hash);
}

/** Resolve a locale-prefix-free route to a page.tsx in the app tree. The
 *  marketing group segment `(marketing)` is transparent in the URL. */
function routeExists(route: string): boolean {
  const rel = pathOf(route).replace(/^\//, "");
  const candidates = [
    join(APP_DIR, rel, "page.tsx"),
    join(APP_DIR, "(marketing)", rel, "page.tsx"),
  ];
  return candidates.some((p) => existsSync(p));
}

// Mirror of the route-truth-map classes a NON-admin finder result must
// never target (route-truth-map.test.ts is the canonical list; this local
// mirror fails loudly if the registry ever links one of them).
const INTERNAL_ADMIN_PREFIX = "/dashboard/admin";
const FORBIDDEN_NON_ADMIN_TARGETS = new Set<string>([
  // GATED_PREVIEW
  "/dashboard/talent",
  "/dashboard/visual-os",
  "/dashboard/visual-os/agency",
  "/dashboard/learning",
  // DUPLICATE_DRIFT
  "/dashboard/buyer",
  "/dashboard/start/buyer",
  "/dashboard/search",
  "/dashboard/market/recognize",
  // REDIRECT_STUB — link the real destination, never the stub
  "/dashboard/marketplace",
  "/dashboard/player-card",
  "/dashboard/agency",
  "/dashboard/agency/pool",
  "/dashboard/start/agency",
]);

describe("command finder — registry route truth", () => {
  it("every registry route resolves to a real page in the app tree", () => {
    const missing = COMMAND_REGISTRY.filter((e) => !routeExists(e.route)).map(
      (e) => `${e.id} → ${e.route}`,
    );
    expect(missing, "registry routes without a real page").toEqual([]);
  });

  it("non-admin entries never target internal/gated/drift/stub surfaces", () => {
    const bad = COMMAND_REGISTRY.filter(
      (e) =>
        e.audience !== "admin" &&
        (pathOf(e.route).startsWith(INTERNAL_ADMIN_PREFIX) ||
          FORBIDDEN_NON_ADMIN_TARGETS.has(pathOf(e.route))),
    ).map((e) => `${e.id} → ${e.route}`);
    expect(bad).toEqual([]);
  });

  it("admin entries target only the internal admin tree", () => {
    const bad = COMMAND_REGISTRY.filter(
      (e) =>
        e.audience === "admin" &&
        !pathOf(e.route).startsWith(INTERNAL_ADMIN_PREFIX),
    ).map((e) => e.id);
    expect(bad).toEqual([]);
  });

  it("no payment / checkout action in the registry", () => {
    const paymentish = /(checkout|payment|billing|subscribe|stripe|mollie|paypal)/i;
    const bad = COMMAND_REGISTRY.filter(
      (e) => paymentish.test(e.route) || paymentish.test(e.id),
    ).map((e) => e.id);
    expect(bad).toEqual([]);
  });
});

describe("command finder — registry data quality", () => {
  it("ids are unique", () => {
    const ids = COMMAND_REGISTRY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("no duplicate conflicting labels for one action (per locale)", () => {
    for (const locale of ACTIVE) {
      const seen = new Map<string, string>();
      for (const e of COMMAND_REGISTRY) {
        const label = normalizeForSearch(e.labels[locale]);
        const prior = seen.get(label);
        expect(
          prior,
          `duplicate ${locale} label "${e.labels[locale]}" on ${prior} and ${e.id}`,
        ).toBeUndefined();
        seen.set(label, e.id);
      }
    }
  });

  it("i18n completeness — non-empty label and at least one synonym in lt/en/ru", () => {
    for (const e of COMMAND_REGISTRY) {
      for (const locale of ACTIVE) {
        expect(
          e.labels[locale]?.trim().length,
          `${e.id} missing ${locale} label`,
        ).toBeGreaterThan(0);
        expect(
          e.synonyms[locale]?.length,
          `${e.id} missing ${locale} synonyms`,
        ).toBeGreaterThan(0);
        for (const s of e.synonyms[locale]) {
          expect(s.trim().length, `${e.id} empty ${locale} synonym`).toBeGreaterThan(0);
        }
      }
    }
  });

  it("audience values are valid", () => {
    const valid: CommandAudience[] = ["public", "worker", "company", "admin"];
    for (const e of COMMAND_REGISTRY) {
      expect(valid).toContain(e.audience);
    }
  });

  it("finder UI copy exists in all active locales", () => {
    for (const locale of ACTIVE) {
      const messages = JSON.parse(
        readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"),
      ) as Record<string, Record<string, string>>;
      const ns = messages.commandFinder;
      expect(ns, `${locale}.json missing commandFinder namespace`).toBeTruthy();
      for (const key of [
        "title",
        "placeholder",
        "inputLabel",
        "resultsLabel",
        "noResults",
      ]) {
        expect(
          ns[key]?.trim().length,
          `${locale}.json commandFinder.${key} empty`,
        ).toBeGreaterThan(0);
      }
    }
  });
});

describe("command finder — the train doc's term list resolves", () => {
  // Every term from the WAGON 3 spec list must produce at least one result
  // for the widest honest audience (worker+company; admin terms excluded —
  // the spec list has none). Locale column: what a real user would type.
  const ALL = new Set<CommandAudience>(["public", "worker", "company"]);
  const TERMS: ReadonlyArray<readonly [string, (typeof ACTIVE)[number]]> = [
    ["cv", "lt"],
    ["work card", "en"],
    ["kortelė", "lt"],
    ["profile", "en"],
    ["profilis", "lt"],
    ["work journal", "en"],
    ["žurnalas", "lt"],
    ["skills", "en"],
    ["įgūdžiai", "lt"],
    ["team", "en"],
    ["komanda", "lt"],
    ["brigade", "en"],
    ["brigada", "lt"],
    ["object", "en"],
    ["objektas", "lt"],
    ["project", "en"],
    ["job", "en"],
    ["darbas", "lt"],
    ["demand", "en"],
    ["paklausa", "lt"],
    ["find workers", "en"],
    ["darbuotojai", "lt"],
    ["find work", "en"],
    ["services", "en"],
    ["paslaugos", "lt"],
    ["recruiter", "en"],
    ["legal help", "en"],
    ["accounting help", "en"],
    ["buhalterija", "lt"],
    ["documents", "en"],
    ["dokumentai", "lt"],
    ["transport", "en"],
    ["transportas", "lt"],
    ["tools", "en"],
    ["įrankiai", "lt"],
    ["accommodation", "en"],
    ["apgyvendinimas", "lt"],
    ["messages", "en"],
    ["žinutės", "lt"],
    ["follow-up", "en"],
    ["pricing", "en"],
    ["kainos", "lt"],
    ["privacy", "en"],
    ["privatumas", "lt"],
    ["gdpr", "lt"],
    ["резюме", "ru"],
    ["журнал", "ru"],
    ["команда", "ru"],
  ];

  it.each(TERMS)("term %s (%s) finds at least one result", (term, locale) => {
    expect(matchCommands(term, locale, ALL).length).toBeGreaterThan(0);
  });
});

describe("command finder — matching + audience behaviour", () => {
  const ALL = new Set<CommandAudience>(["public", "worker", "company", "admin"]);
  const PUBLIC_ONLY = new Set<CommandAudience>(["public"]);

  it("diacritics-insensitive: 'kortele' finds the professional card, 'zurnalas' the journal", () => {
    const cards = matchCommands("kortele", "lt", ALL).map((e) => e.id);
    expect(cards).toContain("player_card");
    const journal = matchCommands("zurnalas", "lt", ALL).map((e) => e.id);
    expect(journal).toContain("work_journal");
  });

  it("EN fallback: an EN term matches from the lt/ru locale", () => {
    expect(matchCommands("privacy", "lt", ALL).map((e) => e.id)).toContain(
      "privacy",
    );
    expect(matchCommands("pricing", "ru", ALL).map((e) => e.id)).toContain(
      "pricing",
    );
  });

  it("admin-only entries never surface without the admin audience", () => {
    const workerCompany = new Set<CommandAudience>([
      "public",
      "worker",
      "company",
    ]);
    expect(
      matchCommands("admin", "en", workerCompany).map((e) => e.id),
    ).not.toContain("admin_control_room");
    expect(matchCommands("admin", "en", ALL).map((e) => e.id)).toContain(
      "admin_control_room",
    );
  });

  it("audience filter hides role-scoped entries from a public-only viewer", () => {
    expect(matchCommands("scouting", "en", PUBLIC_ONLY)).toEqual([]);
    expect(matchCommands("find work", "en", PUBLIC_ONLY).map((e) => e.id)).not.toContain(
      "find_work",
    );
  });

  // Owner 2026-12-10: one person = one life history, whatever role is held.
  it("a person's own journal and CV are found without the worker role", () => {
    expect(matchCommands("cv", "en", PUBLIC_ONLY).map((e) => e.id)).toContain("cv");
    expect(matchCommands("journal", "en", PUBLIC_ONLY).map((e) => e.id)).toContain("work_journal");
    for (const id of ["player_card", "cv", "add_experience", "work_journal", "photo_report", "skills"]) {
      expect(COMMAND_REGISTRY.find((e) => e.id === id)?.audience, id).toBe("public");
    }
  });

  it("empty query yields no results and result count is capped", () => {
    expect(matchCommands("", "lt", ALL)).toEqual([]);
    expect(matchCommands("   ", "lt", ALL)).toEqual([]);
    for (const q of ["a", "o", "e"]) {
      expect(
        matchCommands(q, "lt", ALL).length,
      ).toBeLessThanOrEqual(MAX_COMMAND_RESULTS);
    }
  });
});

describe("command finder — UI renders only from the registry", () => {
  const src = readFileSync(
    join(process.cwd(), "components", "app", "command-finder.tsx"),
    "utf8",
  );

  it("component consumes matchCommands from the curated registry", () => {
    expect(src).toContain('from "@/lib/navigation/command-registry"');
    expect(src).toContain("matchCommands(");
  });

  it("component contains no hardcoded route hrefs (registry routes only)", () => {
    // The ONLY href in the finder is entry.route — no literal "/..." link
    // targets, so the UI cannot invent navigation outside the registry.
    expect(src).not.toMatch(/href=\{?["']\//);
    expect(src).toContain("href={entry.route");
  });
});

// ── Owner lock (2026-07-05), FLIPPED by WAGON 10: the help terms now have
// a REAL internal request flow (typed help-request panel on the company
// workspace → submit_help_request_v1 → customer_requests row on the
// operator intake queue). Action phrasing is therefore truthful and
// REQUIRED — and the entries must route to the surface that actually
// creates the record. Updated together with the registry, as the lock
// demands. The action still assigns no specialist and sends nothing —
// the panel guard (help-request-cta.test.ts) pins that honesty.
describe("W10 help terms are REAL request actions (owner lock flipped)", () => {
  const HELP_IDS = ["recruiter_help", "accounting_help", "legal_help"];
  const ACTION_TOKENS: Record<"en" | "lt" | "ru", RegExp> = {
    en: /^request\s/i,
    lt: /^prašyti\s/i,
    ru: /^запросить\s/i,
  };
  for (const id of HELP_IDS) {
    const entry = COMMAND_REGISTRY.find((e) => e.id === id);
    it(`${id} routes to the real help-request surface (company workspace)`, () => {
      expect(entry).toBeTruthy();
      expect(entry!.route).toBe("/dashboard/company");
      // The real panel is company-gated, so the finder entry must be too.
      expect(entry!.audience).toBe("company");
    });
    it(`${id} labels carry truthful request-action phrasing in every locale`, () => {
      for (const locale of ["en", "lt", "ru"] as const) {
        const label = entry!.labels[locale];
        expect(label, `${id}.${locale} label "${label}"`).toMatch(
          ACTION_TOKENS[locale],
        );
        // The old hedge is gone — a real action is not "(information)".
        expect(label.toLowerCase()).not.toContain("(information");
        expect(label.toLowerCase()).not.toContain("(informacija");
        expect(label.toLowerCase()).not.toContain("(информация");
      }
    });
  }
});

describe("quick search: Enter opens the selected result (production audit 2026-10-22)", () => {
  const src = readFileSync(join(__dirname, "..", "..", "components", "app", "command-finder.tsx"), "utf8");
  it("the input handles ArrowUp/ArrowDown/Enter over the rendered order (commands, then objects)", () => {
    expect(src).toContain("onKeyDown={onInputKeyDown}");
    expect(src).toMatch(/e\.key === "ArrowDown" \|\| e\.key === "ArrowUp"/);
    expect(src).toMatch(/e\.key === "Enter" && selected[\s\S]*router\.push\(selected\.href/);
    expect(src).toContain("useEffect(() => setActiveIndex(0), [query]);");
  });
  it("the highlight is announced (aria-activedescendant) and visible (data-active)", () => {
    expect(src).toContain("aria-activedescendant={selected ? optionId(selected.key) : undefined}");
    expect(src).toContain('data-active={selected?.key === `result-${entry.id}` ? "true" : undefined}');
  });
});

describe("the header search overlay closes once a result navigates (production audit 2026-10-23)", () => {
  const src = readFileSync(join(__dirname, "..", "..", "components", "app", "header-search.tsx"), "utf8");
  it("a pathname change closes it — Enter, click or any other navigation", () => {
    expect(src).toContain("const pathname = usePathname();");
    expect(src).toMatch(/useEffect\(\(\) => \{\s*setOpen\(false\);\s*\}, \[pathname\]\);/);
  });
});
