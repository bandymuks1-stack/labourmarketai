import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * DECISION 0025 — one person, one continuous history. A person whose jobs have
 * all ended still opens the journal and every entry in it. The page used to
 * return its "no work context" card before reading anything.
 *
 * The REAL page module is rendered against a filtering fake client; its element
 * tree is walked for what it shows. Rows carry only what the page reads.
 */
const USER = "00000000-0000-4000-8000-000000000001";
const WORKER = "00000000-0000-4000-8000-000000000002";
const ORG = "00000000-0000-4000-8000-000000000003";
const ENDED = "00000000-0000-4000-8000-000000000004";
const ACTIVE = "00000000-0000-4000-8000-000000000005";
const ENTRY = "00000000-0000-4000-9000-000000000001";

type Row = Record<string, unknown>;
const state: { contexts: Row[]; entries: Row[]; failing: Set<string>; noWorker: boolean } = {
  contexts: [],
  entries: [],
  failing: new Set(),
  noWorker: false,
};
const context = (over: Row): Row => ({
  id: ENDED,
  profile_id: USER,
  relationship_slug: "employee",
  organization_id: ORG,
  title: null,
  is_primary: true,
  status: "ended",
  started_at: "2025-01-01",
  ended_at: "2026-10-01",
  organizations: { display_name: "Roof Company", legal_name: null, organization_type: "company" },
  ...over,
});
const entry: Row = {
  id: ENTRY,
  worker_id: WORKER,
  engagement_context_id: ENDED,
  project_id: null,
  created_at: "2026-09-10T15:00:00Z",
  original_text: "Laid roof tiles",
  original_language: "en",
  superseded_by: null,
  deleted_at: null,
  correction_of: null,
  visibility_scope: "closed",
  journal_entry_metrics: [{ metric_slug: "work_date", value_text: "2026-09-10", value_numeric: null }],
  journal_entry_confirmations: [],
  journal_entry_skills: [],
};

function rowsOf(table: string): Row[] {
  if (table === "workers") return state.noWorker ? [] : [{ id: WORKER, profile_id: USER, display_name: "W" }];
  if (table === "engagement_contexts") return state.contexts;
  if (table === "journal_entries") return state.entries;
  return [];
}
function client() {
  const build = (table: string, rows: Row[]) => {
    const filters: ((r: Row) => boolean)[] = [];
    let single = false;
    const answer = () => {
      if (state.failing.has(table)) return { data: null, error: { code: "57014", message: "x" }, count: null };
      const out = rows.filter((r) => filters.every((f) => f(r)));
      return { data: single ? (out[0] ?? null) : out, error: null, count: out.length };
    };
    const p: unknown = new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === "then") return (res: (v: unknown) => unknown) => Promise.resolve(answer()).then(res);
        return (...a: unknown[]) => {
          const [col, val] = a as [string, unknown];
          const has = (r: Row) => typeof col === "string" && col in r;
          if (prop === "eq") filters.push((r) => !has(r) || r[col] === val);
          if (prop === "neq") filters.push((r) => !has(r) || r[col] !== val);
          if (prop === "in") filters.push((r) => !has(r) || (val as unknown[]).includes(r[col]));
          if (prop === "is") filters.push((r) => !has(r) || (r[col] ?? null) === val);
          if (prop === "maybeSingle" || prop === "single") single = true;
          return p;
        };
      },
    });
    return p;
  };
  return {
    from: (t: string) => build(t, rowsOf(t)),
    rpc: (n: string) => build(n, []),
    auth: { getUser: async () => ({ data: { user: { id: USER, email: null, app_metadata: {} } }, error: null }) },
    storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) },
  };
}
const theClient = client();

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => theClient }));
vi.mock("next-intl/server", () => {
  const t = Object.assign((k: string) => k, { has: () => true, rich: (k: string) => k, raw: (k: string) => k });
  return {
    getTranslations: async () => t,
    getLocale: async () => "en",
    getMessages: async () => ({}),
    getFormatter: async () => ({ dateTime: () => "", number: String }),
    setRequestLocale: () => undefined,
  };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, unstable_cache: <T>(fn: T) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({}),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: () => null, usePathname: () => "/", useRouter: () => ({}) }));

import JournalPage from "@/app/[locale]/dashboard/journal/page";
import { JournalCalendar } from "@/components/app/journal/journal-calendar";

type Seen = { name: string; props: Row };
/** Every element in the returned tree, in any prop; nothing is invoked. */
function elements(node: unknown, out: Seen[] = [], seen = new Set<unknown>()): Seen[] {
  if (!node || typeof node !== "object" || seen.has(node)) return out;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const n of node) elements(n, out, seen);
  } else if (isValidElement(node)) {
    const type = node.type as { name?: string; displayName?: string } | string;
    const props = node.props as Row;
    out.push({ name: typeof type === "string" ? type : (type.displayName ?? type.name ?? ""), props });
    for (const v of Object.values(props)) elements(v, out, seen);
  }
  return out;
}
async function open(query: Record<string, string> = {}) {
  const tree = (await JournalPage({
    params: Promise.resolve({ locale: "en" }),
    searchParams: Promise.resolve(query),
  } as never)) as ReactNode;
  const all = elements(tree);
  return {
    has: (id: string) => all.some((e) => e.props["data-testid"] === id || e.props.testId === id),
    named: (name: string) => all.filter((e) => e.name === name),
    byId: (id: string) => all.find((e) => e.props["data-testid"] === id)?.props,
    actions: all.flatMap((e) => (e.name === "PremiumActionDeck" ? (e.props.items as { key: string }[]).map((i) => i.key) : [])),
    text: JSON.stringify(all.map((e) => (typeof e.props.children === "string" ? e.props.children : null))),
  };
}
const contextIds = (e: Seen | undefined) => ((e?.props.engagements ?? []) as { id: string }[]).map((x) => x.id);

beforeEach(() => {
  state.contexts = [context({})];
  state.entries = [entry];
  state.failing = new Set();
  state.noWorker = false;
});

describe("the journal of a person whose jobs have all ended", () => {
  for (const [what, query] of [
    ["the journal", {}],
    ["one day", { date: "2026-09-10" }],
    ["one entry", { entry: ENTRY }],
    ["a review of records", { review: "recorded", from: "2026-09-01", to: "2026-09-30" }],
  ] as [string, Record<string, string>][]) {
    it(`opens ${what}: the calendar and the entry`, async () => {
      const page = await open(query);
      expect(page.named("JournalCalendar")).toHaveLength(1);
      expect(page.text).toContain("Laid roof tiles");
    });
  }

  it("offers no recorder, and the door that gives the person a context of their own", async () => {
    for (const query of [{}, { compose: "full" }] as Record<string, string>[]) {
      const page = await open(query);
      expect(page.named("JournalQuickRecord")).toHaveLength(0);
      expect(page.named("JournalEntryComposer")).toHaveLength(0);
      expect(page.has("journal-no-context")).toBe(true);
      // A full-form address is no dead end either: the history stays beside it.
      expect(page.named("JournalCalendar")).toHaveLength(1);
      expect(page.byId("journal-no-context-set-up")?.href).toBe("/dashboard/profile?tab=skills#work-experience");
    }
  });

  it("corrects an entry in its own ended context, and only there", async () => {
    const page = await open({ editing: ENTRY });
    expect(page.named("JournalEntryComposer").map(contextIds)).toEqual([[ENDED]]);
    expect(contextIds((await open()).named("JournalEntryEditLauncher")[0])).toEqual([ENDED]);
  });

  it("with a new active job, a new entry is offered that job and never the ended one", async () => {
    state.contexts = [context({}), context({ id: ACTIVE, status: "active", ended_at: null, organization_id: null, organizations: null })];
    const page = await open({ compose: "full" });
    expect(page.named("JournalEntryComposer").map(contextIds)).toEqual([[ACTIVE]]);
    expect(page.has("journal-no-context")).toBe(false);
  });

  it("offers no 'record on this day' that leads to the notice, on a full or an empty day", async () => {
    const full = await open({ date: "2026-09-10" });
    expect(full.actions).toEqual(["calendar", "gallery"]);
    const empty = await open({ date: "2026-09-11" });
    expect(empty.has("journal-day-empty")).toBe(true);
    expect(empty.has("journal-day-empty-record")).toBe(false);

    state.contexts = [context({ status: "active", ended_at: null })];
    expect((await open({ date: "2026-09-10" })).actions).toContain("record");
    expect((await open({ date: "2026-09-11" })).has("journal-day-empty-record")).toBe(true);
  });

  it("with nothing recorded keeps the first screen", async () => {
    state.entries = [];
    const page = await open();
    expect(page.has("journal-no-context")).toBe(true);
    expect(page.has("journal-no-context-set-up")).toBe(false);
    expect(page.named("JournalCalendar")).toHaveLength(0);
  });

  it("a failed read of the entries is said, not shown as an empty journal", async () => {
    state.failing.add("journal_entries");
    const page = await open();
    expect(page.has("journal-list-unavailable")).toBe(true);
    // Nor does the calendar call its days or its period empty.
    const calendar = page.named("JournalCalendar")[0]!.props;
    const said = JSON.stringify(elements(await JournalCalendar(calendar as never)).map((e) => [e.props["aria-label"], e.props.children]));
    expect(said).not.toMatch(/dayEmpty|periodEmpty/);
    state.failing.clear();
    const read = (await open()).named("JournalCalendar")[0]!.props;
    expect(JSON.stringify(elements(await JournalCalendar(read as never)).map((e) => e.props["aria-label"]))).toContain("dayEmpty");
  });

  it("a failed read of the person's worker row is not 'no context yet'", async () => {
    state.failing.add("workers");
    const page = await open();
    expect(page.has("journal-no-context")).toBe(false);
    expect(page.has("journal-unavailable")).toBe(true);
  });

  it("a person with no worker row keeps the first screen", async () => {
    state.noWorker = true;
    expect((await open()).has("journal-no-context")).toBe(true);
  });

  it("a failed read of the contexts is not 'no context'", async () => {
    state.failing.add("engagement_contexts");
    const page = await open();
    expect(page.has("journal-no-context")).toBe(false);
    expect(page.text).toContain("Laid roof tiles");
  });
});

it("the chat says and offers the same: ended organizations by name, the work history as the way to a context", () => {
  const read = (rel: string) => readFileSync(join(__dirname, "..", "..", rel), "utf8");
  expect(read("components/app/conversation/chat/conversation-chat.tsx")).toMatch(
    /res\.kind === "no-context" \? \(res\.endedOrgNames/,
  );
  expect(read("components/app/conversation/worker-worklog-flow.tsx")).toMatch(/href=\{WORK_EXPERIENCE_HREF/);
});
