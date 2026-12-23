import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { createElement, type ReactElement, type ReactNode } from "react";
import { prerenderToNodeStream } from "react-dom/static";
import { createTranslator } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The two screens over the observations table, rendered over its rows. */
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ locale: "en" as const, rows: [] as Record<string, unknown>[] }));
const MESSAGES = join(__dirname, "../../messages");
const messages = (locale: string) =>
  JSON.parse(readFileSync(join(MESSAGES, `${locale}.json`), "utf8"));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children?: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getTranslations: async (namespace: string) =>
    createTranslator({ locale: db.locale, messages: messages(db.locale), namespace, onError: (e) => { throw e; } }),
}));
vi.mock("@/lib/auth/superadmin", () => ({ requireSuperadmin: async () => {} }));
vi.mock("@/lib/auth/session-profile", () => ({ getSessionProfile: async () => ({ profile: { active_role: "agency" } }) }));
vi.mock("@/lib/company/employer-company-context", () => ({ requireEmployerCompany: async () => ({ ok: false }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) },
    from: () => {
      let rows = [...db.rows];
      const sorts: ((a: Row, b: Row) => number)[] = [];
      const query = {
        select: () => query,
        eq: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return query; },
        is: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return query; },
        order: (c: string, o: { ascending: boolean }) => {
          sorts.push((a, b) => String(a[c]).localeCompare(String(b[c])) * (o.ascending ? 1 : -1));
          return query;
        },
        limit: (n: number) => ({
          then: (done: (r: unknown) => unknown) => {
            rows.sort((a, b) => sorts.reduce((s, by) => s || by(a, b), 0));
            return Promise.resolve({ data: rows.slice(0, n), error: null }).then(done);
          },
        }),
      };
      return query;
    },
  }),
}));

import InspectorPage from "@/app/[locale]/dashboard/admin/intelligence-observations/page";
import IntelligencePage from "@/app/[locale]/dashboard/intelligence/page";
import { INSPECTOR_MAX_ROWS } from "@/lib/intelligence/observation-inspector-model";

const observation = (over: Row): Row => ({
  id: "row", metric_key: "labour.unemployment_rate", subject_id: "EU27_2020", source_key: "eurostat",
  privacy_class: "public_aggregate", value_numeric: 6, unit: "percent", content_hash: "hash",
  window_start: "2026-10-01", window_end: "2026-10-31", captured_at: "2026-12-22T22:00:00+00:00", valid_to: null, ...over,
});
type Page = (props: { params: Promise<{ locale: string }> }) => Promise<ReactElement>;
const html = async (page: Page) => {
  const { locale } = db;
  const { prelude } = await prerenderToNodeStream(await page({ params: Promise.resolve({ locale }) }));
  // React separates adjacent text nodes with an empty comment.
  return (await text(prelude)).replaceAll("<!-- -->", "");
};

beforeEach(() => {
  db.rows = [];
  vi.stubEnv("INTELLIGENCE_INSPECTOR_ENABLED", "1");
});

describe("the Eurostat cards", () => {
  const sources = async () =>
    [...(await html(IntelligencePage)).matchAll(/data-testid="intelligence-eurostat-source-[^"]*">([^<]*)</g)].map((m) => m[1]);

  it("each card states its own publication date; a card without a figure states none", async () => {
    db.rows = [
      observation({}),
      observation({ metric_key: "labour.job_vacancy_rate", captured_at: "2026-03-20T10:00:00+00:00" }),
    ];
    expect(await sources()).toEqual([
      "lfsi_emp_q",
      "une_rt_m · Eurostat publication of 22 December 2026.",
      "ei_lmjv_q_r2 · Eurostat publication of 20 March 2026.",
      "lc_lci_r2_q",
    ]);
  });
});

describe("the observation inspector", () => {
  it("marks a superseded figure and only that one", async () => {
    db.rows = [
      observation({ id: "current" }),
      observation({ id: "earlier", captured_at: "2026-07-02T21:00:00+00:00", valid_to: "2026-12-22T22:00:00+00:00" }),
    ];
    const [, current, earlier] = (await html(InspectorPage)).split("data-observation-id=");
    expect(current).toMatch(/^"current"/);
    expect(current).not.toContain("observation-superseded");
    expect(earlier).toMatch(/^"earlier"/);
    expect(earlier).toContain("Superseded 2026-12-22T22:00:00+00:00");
  });

  it("shows the newest publication first, whatever the table holds before it", async () => {
    db.rows = [
      ...Array.from({ length: INSPECTOR_MAX_ROWS + 5 }, (_, i) =>
        observation({ id: `old-${i}`, captured_at: "2026-07-02T21:00:00+00:00" })),
      observation({ id: "september", window_start: "2026-09-01" }),
      observation({ id: "october" }),
    ];
    const ids = [...(await html(InspectorPage)).matchAll(/data-observation-id="([^"]*)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(INSPECTOR_MAX_ROWS);
    expect(ids.slice(0, 3)).toEqual(["october", "september", "old-0"]);
  });
});

it("every locale file that carries the inspector names a superseded figure, with its date", () => {
  const carrying = readdirSync(MESSAGES)
    .filter((f) => f.endsWith(".json"))
    .map((f) => [f, messages(f.slice(0, -5)).intelligence?.inspector] as const)
    .filter(([, inspector]) => inspector?.field);
  expect(carrying.length).toBeGreaterThan(0);
  for (const [file, inspector] of carrying) expect(inspector.superseded, file).toMatch(/^\p{L}.*\{at\}$/u);
});
