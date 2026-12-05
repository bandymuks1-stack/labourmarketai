import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  CAMPAIGN_MAX_ROWS,
  FUNNEL_MAX_ROWS,
  FUNNEL_READ_EVENTS,
  SIGNUP_LEGACY_COMPLETION_CAP,
  buildSignupReadContext,
  funnelWindowStart,
  getAcquisitionFunnel,
  summariseFunnel,
} from "@/lib/admin/conversion-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import {
  accountsOnboardedBeforeCutover,
  instantMicros,
  canonicalSignupCompletedRows,
  isInSignupWindow,
} from "@/lib/telemetry/signup-completed-canonical";

/**
 * PER-CAMPAIGN READ-OUT (2026-09-20).
 *
 * The owner's question was never "which utm_source converts" — it was "did
 * THAT post, in THAT group, in THAT language, carry anyone from the
 * advertisement to an opened job to an account". `sources` cannot answer it:
 * it averages every variant of a campaign into one row and only looks at two
 * conversion events.
 *
 * These tests pin the projection over the SAME rows and the SAME population
 * classification the counts above it use — and, just as importantly, pin the
 * honesty rules: untagged traffic is not a campaign, a missing variant is
 * labelled rather than silently merged, and preview / admin rows are excluded
 * from the campaign table exactly as they are from every other number.
 */

type Row = {
  event_name: string;
  metadata: Record<string, unknown> | null;
  profile_id?: string | null;
  session_id?: string | null;
};

const row = (
  event_name: string,
  metadata: Record<string, unknown> | null = null,
  profile_id: string | null = null,
): Row => ({ event_name, metadata, profile_id });

const campaign = (name: string, content?: string) => ({
  utm_campaign: name,
  ...(content ? { utm_content: content } : {}),
});

const many = (n: number, make: (i: number) => Row): Row[] =>
  Array.from({ length: n }, (_, i) => make(i));

describe("the read fetches every event the campaign table reports", () => {
  it("includes signup_completed, which has no stage tile of its own", () => {
    // Without this the column would print a structural 0 for every row, and
    // a structural 0 is indistinguishable from a measured one.
    expect(FUNNEL_READ_EVENTS).toContain(FUNNEL_EVENTS.signupCompleted);
  });

  it("includes every other campaign column's event", () => {
    for (const e of [
      FUNNEL_EVENTS.landingViewed,
      FUNNEL_EVENTS.jobOpened,
      FUNNEL_EVENTS.ctaClicked,
      FUNNEL_EVENTS.registrationStarted,
      FUNNEL_EVENTS.jobReturnedAfterAuth,
      FUNNEL_EVENTS.jobCompared,
      FUNNEL_EVENTS.vacancyInterestExpressed,
    ]) {
      expect(FUNNEL_READ_EVENTS).toContain(e);
    }
  });

  it("names each event exactly once — a duplicate would hide a merged list", () => {
    expect(new Set(FUNNEL_READ_EVENTS).size).toBe(FUNNEL_READ_EVENTS.length);
  });
});

describe("one campaign variant reads as one row of the real handoff", () => {
  const rows: Row[] = [
    ...many(4, () => row(FUNNEL_EVENTS.landingViewed, campaign("welder-w1", "pl"))),
    ...many(3, () => row(FUNNEL_EVENTS.jobOpened, campaign("welder-w1", "pl"))),
    row(FUNNEL_EVENTS.ctaClicked, campaign("welder-w1", "pl")),
    row(FUNNEL_EVENTS.registrationStarted, campaign("welder-w1", "pl")),
    { ...row(FUNNEL_EVENTS.signupCompleted, campaign("welder-w1", "pl"), "acct-1"), session_id: "server:signup" },
    row(FUNNEL_EVENTS.jobReturnedAfterAuth, campaign("welder-w1", "pl")),
    ...many(2, () => row(FUNNEL_EVENTS.jobCompared, campaign("welder-w1", "pl"))),
    row(FUNNEL_EVENTS.vacancyInterestExpressed, campaign("welder-w1", "pl")),
    // Worker steps after sign-up (owner decision 2026-11-03).
    row(FUNNEL_EVENTS.profileSaved, campaign("welder-w1", "pl")),
    row(FUNNEL_EVENTS.profileMatchable, campaign("welder-w1", "pl")),
    ...many(3, () => row(FUNNEL_EVENTS.journalEntrySaved, campaign("welder-w1", "pl"))),
    row(FUNNEL_EVENTS.marketplaceOrOpportunitiesViewed, campaign("welder-w1", "pl")),
  ];

  it("counts every step of the handoff on the variant that produced it", () => {
    // acct-1 finished onboarding: only an onboarded account's row counts.
    const [only] = summariseFunnel(rows, new Set(), { countedBefore: new Set(), onboarded: new Set(["acct-1"]) }).campaigns;
    expect(only).toEqual({
      campaign: "welder-w1",
      content: "pl",
      landing: 4,
      jobOpened: 3,
      ctaClicked: 1,
      registrationStarted: 1,
      signupCompleted: 1,
      returnedToJob: 1,
      compared: 2,
      interest: 1,
      profileSaved: 1,
      profileMatchable: 1,
      journalEntrySaved: 3,
      jobSearch: 1,
    });
  });

  it("keeps variants of the SAME campaign apart", () => {
    const out = summariseFunnel([
      ...rows,
      ...many(9, () => row(FUNNEL_EVENTS.landingViewed, campaign("welder-w1", "ru"))),
      row(FUNNEL_EVENTS.jobOpened, campaign("welder-w1", "ru")),
    ]).campaigns;
    expect(out).toHaveLength(2);
    // Sorted by landings desc — the ru variant drew more readers.
    expect(out[0]).toMatchObject({ content: "ru", landing: 9, jobOpened: 1 });
    expect(out[1]).toMatchObject({ content: "pl", landing: 4, jobOpened: 3 });
  });

  it("labels a campaign with no variant rather than merging it away", () => {
    const [only] = summariseFunnel([
      row(FUNNEL_EVENTS.landingViewed, campaign("welder-w1")),
    ]).campaigns;
    expect(only).toMatchObject({ campaign: "welder-w1", content: "(none)" });
  });
});

describe("untagged traffic is not a campaign", () => {
  it("excludes rows with no utm_campaign entirely", () => {
    const out = summariseFunnel([
      ...many(50, () => row(FUNNEL_EVENTS.landingViewed, { landing_path: "/lt" })),
      ...many(20, () => row(FUNNEL_EVENTS.landingViewed, null)),
      row(FUNNEL_EVENTS.landingViewed, campaign("welder-w1", "pl")),
    ]).campaigns;
    // 70 organic landings must not appear as the top-performing "(none)" row.
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ campaign: "welder-w1", landing: 1 });
  });

  it("treats a blank / whitespace campaign as untagged, not as a campaign named ' '", () => {
    expect(
      summariseFunnel([
        row(FUNNEL_EVENTS.landingViewed, { utm_campaign: "   " }),
        row(FUNNEL_EVENTS.landingViewed, { utm_campaign: 42 }),
      ]).campaigns,
    ).toHaveLength(0);
  });

  it("leaves the campaign table empty when nothing was tagged", () => {
    expect(summariseFunnel([row(FUNNEL_EVENTS.landingViewed)]).campaigns).toEqual(
      [],
    );
  });
});

describe("the campaign table describes the SAME population as the counts", () => {
  it("excludes preview / localhost events", () => {
    const out = summariseFunnel([
      row(FUNNEL_EVENTS.landingViewed, {
        ...campaign("welder-w1", "pl"),
        preview_host: true,
      }),
      row(FUNNEL_EVENTS.landingViewed, campaign("welder-w1", "pl")),
    ]);
    expect(out.excludedPreview).toBe(1);
    expect(out.campaigns[0]).toMatchObject({ landing: 1 });
  });

  it("excludes platform-admin events", () => {
    const admin = "admin-profile-id";
    const out = summariseFunnel(
      [
        row(FUNNEL_EVENTS.jobOpened, campaign("welder-w1", "pl"), admin),
        row(FUNNEL_EVENTS.jobOpened, campaign("welder-w1", "pl")),
      ],
      new Set([admin]),
    );
    expect(out.excludedAdmin).toBe(1);
    expect(out.campaigns[0]).toMatchObject({ jobOpened: 1 });
  });

  it("is a lower bound when the window read was truncated, like every other count", () => {
    const out = summariseFunnel(
      many(FUNNEL_MAX_ROWS, () =>
        row(FUNNEL_EVENTS.landingViewed, campaign("welder-w1", "pl")),
      ),
    );
    expect(out.truncated).toBe(true);
    expect(out.countsAreLowerBound).toBe(true);
    expect(out.campaigns[0]!.landing).toBe(FUNNEL_MAX_ROWS);
  });
});

describe("the table stays bounded and deterministic", () => {
  it(`keeps at most ${CAMPAIGN_MAX_ROWS} rows, the widest first`, () => {
    // 40 variants, variant i with (i + 1) landings.
    const rows = Array.from({ length: 40 }, (_, i) =>
      many(i + 1, () =>
        row(FUNNEL_EVENTS.landingViewed, campaign("c", `v${String(i).padStart(2, "0")}`)),
      ),
    ).flat();
    const out = summariseFunnel(rows).campaigns;
    expect(out).toHaveLength(CAMPAIGN_MAX_ROWS);
    expect(out[0]).toMatchObject({ content: "v39", landing: 40 });
    expect(out.at(-1)).toMatchObject({ content: "v15", landing: 16 });
    // Strictly non-increasing — the cap keeps the TOP rows, not a slice.
    for (let i = 1; i < out.length; i += 1) {
      expect(out[i]!.landing).toBeLessThanOrEqual(out[i - 1]!.landing);
    }
  });

  it("breaks a tie deterministically instead of shuffling between reads", () => {
    const rows = [
      row(FUNNEL_EVENTS.landingViewed, campaign("beta", "x")),
      row(FUNNEL_EVENTS.landingViewed, campaign("alpha", "z")),
      row(FUNNEL_EVENTS.landingViewed, campaign("alpha", "a")),
    ];
    const order = (rs: Row[]) =>
      summariseFunnel(rs).campaigns.map((c) => `${c.campaign}/${c.content}`);
    expect(order(rows)).toEqual(["alpha/a", "alpha/z", "beta/x"]);
    expect(order([...rows].reverse())).toEqual(order(rows));
  });

  it("caps a campaign label instead of carrying an unbounded string", () => {
    const [only] = summariseFunnel([
      row(FUNNEL_EVENTS.landingViewed, { utm_campaign: "x".repeat(500) }),
    ]).campaigns;
    expect(only!.campaign.length).toBeLessThanOrEqual(60);
  });
});

describe("signup_completed: one completed registration counts once (owner 2026-12-04)", () => {
  // Legacy rows: the old browser path (arrival at onboarding), several per
  // registration. Countable only for an account that finished onboarding.
  const signup = (profile: string | null, at: string, id: string, session = "legacy-tab") => ({
    ...row(FUNNEL_EVENTS.signupCompleted, campaign("welder-w1", "pl"), profile),
    created_at: at,
    id,
    session_id: session,
  });
  const dup = [
    signup("acct-1", "2026-12-01T10:00:00Z", "a"),
    signup("acct-1", "2026-12-01T10:05:00Z", "b"),
    signup("acct-1", "2026-12-02T08:00:00Z", "c"),
  ];
  const finished = (...ids: string[]) => ({ countedBefore: new Set<string>(), onboarded: new Set(ids) });
  const tile = (out: ReturnType<typeof summariseFunnel>) =>
    out.campaigns.find((c) => c.campaign === "welder-w1")?.signupCompleted ?? 0;

  it("the 3-row duplicate account reports 1, in the campaign table", () => {
    expect(tile(summariseFunnel(dup, new Set(), finished("acct-1")))).toBe(1);
  });
  it("two accounts report 2; a row without an account is not a registration", () => {
    expect(
      tile(
        summariseFunnel(
          [...dup, signup("acct-2", "2026-12-03T00:00:00Z", "d"), signup(null, "2026-12-03T00:00:00Z", "e")],
          new Set(),
          finished("acct-1", "acct-2"),
        ),
      ),
    ).toBe(2);
  });
  it("an account counted before the window does not count again inside it", () => {
    expect(
      tile(summariseFunnel(dup, new Set(), { countedBefore: new Set(["acct-1"]), onboarded: new Set(["acct-1"]) })),
    ).toBe(0);
  });
  it("only the earliest row counts, so its campaign is the one credited", () => {
    const later = { ...signup("acct-3", "2026-12-02T00:00:00Z", "f"), metadata: campaign("other", "x") };
    const first = signup("acct-3", "2026-12-01T00:00:00Z", "g");
    const out = summariseFunnel([later, first], new Set(), finished("acct-3"));
    expect(out.campaigns.find((c) => c.campaign === "other")).toBeUndefined();
    expect(tile(out)).toBe(1);
  });
  it("a legacy row of a person who never finished onboarding does not count (Codex P2)", () => {
    expect(tile(summariseFunnel(dup, new Set(), finished()))).toBe(0);
  });
  it("the canonical server row of an onboarded account counts; a relabelled row never", () => {
    const rows = [
      signup("acct-4", "2026-12-02T00:00:00Z", "h", "server:signup"),
      signup("acct-5", "2026-12-02T00:00:00Z", "i", "server:signup:dup"),
      signup("acct-13", "2026-12-02T00:00:00Z", "u", "server:signup:untrusted"),
    ];
    expect(tile(summariseFunnel(rows, new Set(), finished("acct-4", "acct-5", "acct-13")))).toBe(1);
  });
  it("a canonical LABEL on an account that never finished onboarding does not count (Codex P1)", () => {
    const rows = [signup("acct-4", "2026-12-02T00:00:00Z", "h", "server:signup")];
    expect(tile(summariseFunnel(rows, new Set(), finished()))).toBe(0);
  });
  it("a legacy arrival row and the later canonical completion of one account count once", () => {
    const rows = [
      signup("acct-6", "2026-12-01T00:00:00Z", "j"),
      signup("acct-6", "2026-12-01T00:20:00Z", "k", "server:signup"),
    ];
    expect(tile(summariseFunnel(rows, new Set(), finished("acct-6")))).toBe(1);
    // Never onboarded: neither row counts (Codex P1).
    expect(tile(summariseFunnel(rows, new Set(), finished()))).toBe(0);
  });
  it("a canonical row wins: the legacy arrival is ignored, the completion's campaign is credited (Codex P2)", () => {
    const arrival = { ...signup("acct-7", "2026-12-01T00:00:00Z", "l"), metadata: campaign("arrival", "x") };
    const done = signup("acct-7", "2026-12-02T00:00:00Z", "m", "server:signup");
    const out = summariseFunnel([arrival, done], new Set(), finished("acct-7"));
    expect(out.campaigns.find((c) => c.campaign === "arrival")).toBeUndefined();
    expect(tile(out)).toBe(1);
  });
  it("a canonical row BEFORE the window: the account's in-window legacy row never counts", () => {
    const legacy = signup("acct-8", "2026-12-02T00:00:00Z", "n");
    const ctx = { countedBefore: new Set(["acct-8"]), onboarded: new Set(["acct-8"]), canonical: new Set(["acct-8"]) };
    expect(tile(summariseFunnel([legacy], new Set(), ctx))).toBe(0);
    // Even without countedBefore, a known canonical row makes the legacy row uncountable.
    expect(tile(summariseFunnel([legacy], new Set(), { ...ctx, countedBefore: new Set<string>() }))).toBe(0);
  });
  it("buildSignupReadContext: a legacy arrival BEFORE the window never hides a canonical completion inside it (Codex P2)", () => {
    const before = [signup("acct-9", "2026-11-01T00:00:00Z", "o")];
    const inWindow = [signup("acct-9", "2026-12-02T00:00:00Z", "p", "server:signup")];
    const ctx = buildSignupReadContext(inWindow, before, new Set(["acct-9"]));
    expect(ctx.countedBefore.has("acct-9")).toBe(false);
    expect(tile(summariseFunnel(inWindow, new Set(), ctx))).toBe(1);
  });
  it("buildSignupReadContext: no canonical row anywhere, a legacy row of a finished onboarding before the window counts then", () => {
    const before = [signup("acct-10", "2026-11-01T00:00:00Z", "q")];
    const inWindow = [signup("acct-10", "2026-12-02T00:00:00Z", "r")];
    const ctx = buildSignupReadContext(inWindow, before, new Set(["acct-10"]));
    expect(ctx.countedBefore.has("acct-10")).toBe(true);
    expect(tile(summariseFunnel(inWindow, new Set(), ctx))).toBe(0);
    // Not onboarded: never counted, before or inside.
    const none = buildSignupReadContext(inWindow, before, new Set());
    expect(none.countedBefore.has("acct-10")).toBe(false);
    expect(tile(summariseFunnel(inWindow, new Set(), none))).toBe(0);
  });
  it("buildSignupReadContext: a canonical row before the window is counted then, and marks the account canonical", () => {
    const before = [signup("acct-11", "2026-11-01T00:00:00Z", "s", "server:signup")];
    const ctx = buildSignupReadContext([], before, new Set(["acct-11"]));
    expect(ctx.countedBefore.has("acct-11")).toBe(true);
    expect(ctx.canonical?.has("acct-11")).toBe(true);
    // Not onboarded: never counted, though its legacy rows stay ignored.
    const none = buildSignupReadContext([], before, new Set());
    expect(none.countedBefore.has("acct-11")).toBe(false);
    expect(none.canonical?.has("acct-11")).toBe(true);
  });
  it("buildSignupReadContext: a PREVIEW canonical row decides nothing (the population rule)", () => {
    const before = [{ ...signup("acct-12", "2026-11-01T00:00:00Z", "t", "server:signup"), metadata: { deploy_env: "preview" } }];
    const ctx = buildSignupReadContext([], before, new Set(["acct-12"]));
    expect(ctx.countedBefore.has("acct-12")).toBe(false);
    expect(ctx.canonical?.has("acct-12")).toBe(false);
  });
  it("a synthetic QA identity never counts, in the tile or the campaign column (Codex P2)", () => {
    const rows = [
      signup("acct-14", "2026-12-02T00:00:00Z", "v", "server:signup"),
      signup("acct-15", "2026-12-02T00:00:00Z", "w"),
      signup("acct-16", "2026-12-02T00:00:00Z", "x", "server:signup"),
    ];
    const synthetic = new Set(["acct-14", "acct-15"]);
    const ctx = buildSignupReadContext(rows, [], new Set(["acct-14", "acct-15", "acct-16"]), new Set(), synthetic);
    expect(ctx.synthetic?.has("acct-14")).toBe(true);
    const out = summariseFunnel(rows, new Set(), ctx);
    expect(tile(out)).toBe(1);
    // A synthetic row before the window never marks the account counted.
    const before = [signup("acct-14", "2026-11-01T00:00:00Z", "y", "server:signup")];
    expect(buildSignupReadContext([], before, new Set(["acct-14"]), new Set(), synthetic).countedBefore.has("acct-14")).toBe(false);
  });
  it("the cutover: a legacy arrival counts only for an onboarding completed BEFORE it (Codex P2)", () => {
    const eligible = accountsOnboardedBeforeCutover(
      new Map([
        ["acct-20", "2026-12-01T00:00:00Z"],
        ["acct-21", "2026-12-03T00:00:00Z"],
        ["acct-22", "not a date"],
      ]),
      "2026-12-02T00:00:00Z",
    );
    expect([...eligible]).toEqual(["acct-20"]);
    const rows = [
      signup("acct-20", "2026-11-30T00:00:00Z", "z0"),
      signup("acct-21", "2026-12-01T00:00:00Z", "z1"),
      signup("acct-22", "2026-12-01T00:00:00Z", "z2"),
    ];
    const ctx = buildSignupReadContext(rows, [], new Set(["acct-20", "acct-21", "acct-22"]), new Set(), new Set(), eligible);
    expect(tile(summariseFunnel(rows, new Set(), ctx))).toBe(1);
    // A canonical completion after the cutover still counts.
    const done = signup("acct-21", "2026-12-03T00:00:00Z", "z3", "server:signup");
    expect(tile(summariseFunnel([...rows, done], new Set(), ctx))).toBe(2);
    // A pre-window legacy row of a post-cutover onboarding never marks the account counted.
    const before = [signup("acct-21", "2026-11-01T00:00:00Z", "z4")];
    expect(buildSignupReadContext([], before, new Set(["acct-21"]), new Set(), new Set(), eligible).countedBefore.has("acct-21")).toBe(false);
    // An unreadable cutover qualifies nobody.
    expect(accountsOnboardedBeforeCutover(new Map([["acct-20", "2026-12-01T00:00:00Z"]]), "").size).toBe(0);
  });
  it("a failed signup lookup makes the number UNKNOWN, never a silent over-count (Codex P2)", () => {
    const out = summariseFunnel(
      [...dup, signup("acct-4", "2026-12-02T00:00:00Z", "h", "server:signup"), row(FUNNEL_EVENTS.landingViewed, campaign("welder-w1", "pl"))],
      new Set(),
      null,
    );
    expect(out.signupCompletedKnown).toBe(false);
    const c = out.campaigns.find((x) => x.campaign === "welder-w1");
    expect(c).toBeDefined();
    expect(c!.signupCompleted).toBeNull();
    // Every other column of the same rows is still stated.
    expect(summariseFunnel(dup, new Set(), finished("acct-1")).signupCompletedKnown).toBe(true);
  });
  it("a read AT the row cap makes the number UNKNOWN: an account's earliest row may be cut (Codex P2)", () => {
    // The newest FUNNEL_MAX_ROWS rows only: acct-1's earliest in-window row
    // may be among the rows left out, so no row can be chosen.
    const saturated = [
      signup("acct-1", "2026-12-02T08:00:00Z", "c"),
      ...many(FUNNEL_MAX_ROWS - 1, () => row(FUNNEL_EVENTS.landingViewed, campaign("welder-w1", "pl"))),
    ];
    const out = summariseFunnel(saturated, new Set(), finished("acct-1"));
    expect(out.truncated).toBe(true);
    expect(out.signupCompletedKnown).toBe(false);
    expect(out.campaigns.find((x) => x.campaign === "welder-w1")!.signupCompleted).toBeNull();
    // Below the cap the same account is stated.
    expect(summariseFunnel(saturated.slice(0, 10), new Set(), finished("acct-1")).signupCompletedKnown).toBe(true);
  });
});

describe("getAcquisitionFunnel: a failed signup lookup is reported, not hidden (Codex P2)", () => {
  // A minimal stand-in for the Supabase query builder: every filter returns
  // the builder; awaiting it answers per table. `failBefore` makes the
  // before-the-window read (the one with `.lt`) fail.
  const fakeClient = (opts: {
    failBefore?: boolean;
    failOnboarded?: boolean;
    synthetic?: boolean;
    failSynthetic?: boolean;
    /** The recorded cutover; null = the function is missing (not applied). */
    cutover?: string | null;
    /** A second account with only a LEGACY row in the window, onboarded at this time. */
    legacyOnboardedAt?: string;
    /** Accounts the bounded "pre-cutover onboarding inside the window" read answers. */
    lateOnboarded?: { id: string; onboarded_at: string }[];
    /** That read fails. */
    failLate?: boolean;
    /** Rows the before-the-window read answers. */
    beforeRows?: Record<string, unknown>[];
    /** Extra rows inside the window. */
    extraWindowRows?: Record<string, unknown>[];
  }) => {
    const windowRows = [
      { id: "1", created_at: "2026-12-03T10:00:00Z", event_name: FUNNEL_EVENTS.landingViewed, metadata: campaign("welder-w1", "pl"), profile_id: null, session_id: "s" },
      { id: "2", created_at: "2026-12-03T11:00:00Z", event_name: FUNNEL_EVENTS.signupCompleted, metadata: campaign("welder-w1", "pl"), profile_id: "acct-1", session_id: "server:signup" },
      ...(opts.legacyOnboardedAt
        ? [{ id: "3", created_at: "2026-12-02T09:00:00Z", event_name: FUNNEL_EVENTS.signupCompleted, metadata: campaign("welder-w1", "pl"), profile_id: "acct-2", session_id: "legacy-tab" }]
        : []),
      ...(opts.extraWindowRows ?? []),
    ];
    const onboardedRows = [
      { id: "acct-1", onboarded_at: "2026-12-03T11:00:00Z" },
      ...(opts.legacyOnboardedAt ? [{ id: "acct-2", onboarded_at: opts.legacyOnboardedAt }] : []),
      ...(opts.lateOnboarded ?? []),
    ];
    return {
      rpc(fn: string, args?: { p_ids?: unknown }) {
        rpcCalls.push({ fn, args });
        if (fn === "signup_completed_cutover_v1") {
          const cutover = opts.cutover === undefined ? "2026-12-02T12:00:00Z" : opts.cutover;
          return Promise.resolve(
            cutover === null
              ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
              : { data: cutover, error: null },
          );
        }
        if (opts.failSynthetic) {
          return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
        }
        return Promise.resolve({ data: opts.synthetic ? ["acct-1"] : [], error: null });
      },
      from(table: string) {
        const calls: string[] = [];
        const b: Record<string, unknown> = {};
        for (const m of ["select", "in", "eq", "gt", "gte", "lte", "lt", "not", "or", "order", "limit"]) {
          b[m] = (...args: unknown[]) => {
            calls.push(m === "not" ? `not:${String(args[0])}` : m);
            return b;
          };
        }
        b.then = (resolve: (v: unknown) => unknown) => {
          let res: { data: unknown; error: unknown };
          if (table === "pilot_events" && calls.includes("lt")) {
            res = opts.failBefore ? { data: null, error: { message: "boom" } } : { data: opts.beforeRows ?? [], error: null };
          } else if (table === "profiles" && calls.includes("gt")) {
            res = opts.failLate
              ? { data: null, error: { message: "boom" } }
              : { data: (opts.lateOnboarded ?? []).map((p) => ({ id: p.id })), error: null };
          } else if (table === "pilot_events") {
            res = { data: windowRows, error: null };
          } else if (table === "profiles" && calls.includes("not:onboarded_at")) {
            res = opts.failOnboarded ? { data: null, error: { message: "boom" } } : { data: onboardedRows, error: null };
          } else {
            res = { data: [], error: null };
          }
          return Promise.resolve(res).then(resolve);
        };
        return b;
      },
    };
  };
  const rpcCalls: { fn: string; args?: { p_ids?: unknown } }[] = [];
  const now = new Date("2026-12-04T00:00:00Z");
  const cell = (f: Awaited<ReturnType<typeof getAcquisitionFunnel>>) =>
    f.campaigns.find((c) => c.campaign === "welder-w1")?.signupCompleted;

  it("both lookups answer: the completion is stated", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const f = await getAcquisitionFunnel(fakeClient({}) as any, now);
    expect(f.signupCompletedKnown).toBe(true);
    expect(cell(f)).toBe(1);
  });
  it("the before-the-window lookup fails: UNKNOWN (null), not the in-window count", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const f = await getAcquisitionFunnel(fakeClient({ failBefore: true }) as any, now);
    expect(f.available).toBe(true);
    expect(f.signupCompletedKnown).toBe(false);
    expect(cell(f)).toBeNull();
    expect(f.campaigns.find((c) => c.campaign === "welder-w1")?.landing).toBe(1);
  });
  it("a synthetic QA identity is excluded through the admin-only id reader (Codex P2)", async () => {
    rpcCalls.length = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const f = await getAcquisitionFunnel(fakeClient({ synthetic: true }) as any, now);
    expect(f.signupCompletedKnown).toBe(true);
    expect(cell(f)).toBe(0);
    expect(rpcCalls).toEqual([
      { fn: "signup_completed_cutover_v1", args: undefined },
      { fn: "signup_completed_synthetic_accounts_v1", args: { p_ids: ["acct-1"] } },
    ]);
  });
  it("the synthetic lookup fails or is not deployed yet: UNKNOWN, never a count that may include QA", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const f = await getAcquisitionFunnel(fakeClient({ failSynthetic: true }) as any, now);
    expect(f.signupCompletedKnown).toBe(false);
    expect(cell(f)).toBeNull();
  });
  it("the onboarding lookup fails: UNKNOWN as well", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const f = await getAcquisitionFunnel(fakeClient({ failOnboarded: true }) as any, now);
    expect(f.signupCompletedKnown).toBe(false);
    expect(cell(f)).toBeNull();
  });
  it("the cutover reader is missing (migration not applied) or silent: UNKNOWN, a legacy row cannot be judged (Codex P2)", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const f = await getAcquisitionFunnel(fakeClient({ cutover: null }) as any, now);
    expect(f.signupCompletedKnown).toBe(false);
    expect(cell(f)).toBeNull();
  });
  it("a legacy row counts only for an onboarding completed BEFORE the recorded cutover (Codex P2)", async () => {
    // acct-2 arrived (legacy row 2 Dec 09:00) and finished AFTER the cutover
    // (2 Dec 12:00) with analytics refused: only acct-1's canonical row counts.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const after = await getAcquisitionFunnel(fakeClient({ legacyOnboardedAt: "2026-12-02T13:00:00Z" }) as any, now);
    expect(after.signupCompletedKnown).toBe(true);
    expect(cell(after)).toBe(1);
    // The same arrival of an onboarding finished before the cutover still counts.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const before = await getAcquisitionFunnel(fakeClient({ legacyOnboardedAt: "2026-12-02T10:00:00Z" }) as any, now);
    expect(cell(before)).toBe(2);
  });
  // ── A legacy-only account counts at its COMPLETION (Codex P3, round 18):
  //    the admin funnel buckets it at onboarded_at, as the SQL 7-day KPI.
  const legacyBefore = (id: string, profile: string, at: string, name: string) => ({
    id,
    created_at: at,
    event_name: FUNNEL_EVENTS.signupCompleted,
    metadata: campaign(name, "x"),
    profile_id: profile,
    session_id: "legacy-tab",
  });
  it("an arrival BEFORE the window whose completion is INSIDE it counts here, once, credited to the arrival", async () => {
    const f = await getAcquisitionFunnel(
      fakeClient({
        lateOnboarded: [{ id: "acct-3", onboarded_at: "2026-10-01T00:00:00Z" }],
        beforeRows: [legacyBefore("b1", "acct-3", "2026-09-01T00:00:00Z", "early-arrival")],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
      now,
    );
    expect(f.signupCompletedKnown).toBe(true);
    expect(f.campaigns.find((c) => c.campaign === "early-arrival")?.signupCompleted).toBe(1);
    expect(cell(f)).toBe(1);
    // The carried row is a completion only, never one of the window's events.
    expect(f.totalEvents).toBe(2);
  });
  it("an arrival INSIDE the window of a completion BEFORE it is not counted here", async () => {
    // acct-2: legacy row 2 Dec 09:00 (inside), onboarded 1 Aug (before the 90-day window).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const f = await getAcquisitionFunnel(fakeClient({ legacyOnboardedAt: "2026-08-01T00:00:00Z" }) as any, now);
    expect(f.signupCompletedKnown).toBe(true);
    expect(cell(f)).toBe(1);
  });
  it("legacy rows before AND inside the window, completion inside: counted once, at the earliest row", async () => {
    const f = await getAcquisitionFunnel(
      fakeClient({
        lateOnboarded: [{ id: "acct-3", onboarded_at: "2026-10-01T00:00:00Z" }],
        beforeRows: [legacyBefore("b1", "acct-3", "2026-09-01T00:00:00Z", "early-arrival")],
        extraWindowRows: [{ ...legacyBefore("w1", "acct-3", "2026-12-01T00:00:00Z", "welder-w1"), metadata: campaign("welder-w1", "pl") }],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
      now,
    );
    expect(f.campaigns.find((c) => c.campaign === "early-arrival")?.signupCompleted).toBe(1);
    expect(cell(f)).toBe(1); // acct-1 only: acct-3's later legacy row adds nothing
  });
  it("a legacy arrival before the window and a canonical row inside it: once, the canonical row credited", async () => {
    const f = await getAcquisitionFunnel(
      fakeClient({
        lateOnboarded: [{ id: "acct-1", onboarded_at: "2026-12-02T10:00:00Z" }],
        beforeRows: [legacyBefore("b2", "acct-1", "2026-09-01T00:00:00Z", "early-arrival")],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
      now,
    );
    expect(f.campaigns.find((c) => c.campaign === "early-arrival")?.signupCompleted ?? 0).toBe(0);
    expect(cell(f)).toBe(1);
  });
  it("the completion read fails, or answers at its cap: UNKNOWN, never a guess", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const failed = await getAcquisitionFunnel(fakeClient({ failLate: true }) as any, now);
    expect(failed.signupCompletedKnown).toBe(false);
    expect(cell(failed)).toBeNull();
    const capped = await getAcquisitionFunnel(
      fakeClient({
        lateOnboarded: Array.from({ length: SIGNUP_LEGACY_COMPLETION_CAP }, (_, i) => ({ id: `late-${i}`, onboarded_at: "2026-10-01T00:00:00Z" })),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
      now,
    );
    expect(capped.signupCompletedKnown).toBe(false);
    expect(cell(capped)).toBeNull();
  });
});

describe("an UNKNOWN completion count never drops its campaign (Codex P2, 2026-12-05)", () => {
  const tagged = (profile: string, id: string) => ({
    ...row(FUNNEL_EVENTS.signupCompleted, campaign("only-signups", "lt"), profile),
    created_at: "2026-12-03T10:00:00Z",
    id,
    session_id: "server:signup",
  });
  it("a campaign whose only event is a tagged completion keeps its row, completed = unknown (null)", () => {
    const out = summariseFunnel([tagged("acct-1", "a")], new Set(), null);
    const r = out.campaigns.find((c) => c.campaign === "only-signups");
    expect(r).toBeDefined();
    expect(r!.content).toBe("lt");
    expect(r!.signupCompleted).toBeNull();
    expect(r!.landing).toBe(0);
  });
  it("with a KNOWN count the same campaign shows its completion; a duplicate adds no row", () => {
    const known = summariseFunnel([tagged("acct-1", "a")], new Set(), {
      countedBefore: new Set<string>(),
      onboarded: new Set(["acct-1"]),
    });
    expect(known.campaigns.find((c) => c.campaign === "only-signups")?.signupCompleted).toBe(1);
    const later = { ...tagged("acct-1", "b"), created_at: "2026-12-04T10:00:00Z", metadata: campaign("dup-only") };
    const deduped = summariseFunnel([tagged("acct-1", "a"), later], new Set(), {
      countedBefore: new Set<string>(),
      onboarded: new Set(["acct-1"]),
    });
    expect(deduped.campaigns.find((c) => c.campaign === "dup-only")).toBeUndefined();
  });
});

/**
 * THE 7-DAY WINDOW BOUNDARIES (owner verification 2026-12-05). The admin
 * funnel's reading, given a 7-day window, must agree with the SQL KPI
 * (`signup_completed_7d`: `first_at > now() - interval '7 days'`) case by
 * case. The SAME cases run in SQL as regression C37
 * (supabase/tests/20261204150000_signup_completed_once_per_account_regression.sql),
 * with the same account suffixes and the same expected set.
 */
describe("7-day window boundaries: the TS reader and the SQL KPI agree (C37)", () => {
  const NOW = new Date("2026-12-05T12:00:00.000Z");
  const S = 1000;
  const DAY = 86_400_000;
  const at = (ms: number) => new Date(ms).toISOString();
  const start = funnelWindowStart(NOW, 7);
  const t0 = Date.parse(start);
  const now = NOW.getTime();
  const cutover = now - 2 * DAY;
  // [suffix, kind, completion (= the canonical row's time), legacy row time, counted in 7 days]
  const CASES: ReadonlyArray<readonly [string, "canonical" | "legacy", string, string | null, boolean]> = [
    ["e7", "canonical", at(t0), null, false], // exactly 7 days
    ["e8", "canonical", at(t0 - S), null, false], // 7 days + 1 s
    ["e9", "canonical", at(t0 + S), null, true], // 7 days - 1 s
    ["ea", "canonical", at(now), null, true], // now
    ["eb", "legacy", at(t0), at(now - DAY), false], // completion exactly 7 days ago, arrival inside
    ["ec", "legacy", at(t0 - S), at(now - DAY), false], // completion 7 days + 1 s ago, arrival inside
    ["ed", "legacy", at(t0 + S), at(now - 10 * DAY), true], // arrival before the window, completion inside
    ["ee", "legacy", at(cutover), at(now - 3 * DAY), false], // completion AT the cutover: no legacy row counts
    ["ef", "legacy", at(cutover - S), at(now - 3 * DAY), true], // 1 s before the cutover
    // UTC: the same instants written with a +02:00 offset.
    ["97", "canonical", "2026-11-28T14:00:00+02:00", null, false], // = exactly 7 days
    ["98", "canonical", "2026-11-28T14:00:01+02:00", null, true], // 7 days - 1 s
  ];
  const row = (suffix: string, created: string, session: string) => ({
    id: `r-${suffix}-${session}`,
    created_at: created,
    event_name: FUNNEL_EVENTS.signupCompleted,
    metadata: { utm_campaign: `c-${suffix}` },
    profile_id: `acct-${suffix}`,
    session_id: session,
  });
  const all = CASES.map(([sfx, kind, done, arrival]) =>
    kind === "canonical" ? row(sfx, done, "server:signup") : row(sfx, arrival as string, "legacy-tab"),
  );
  // Split as the reader reads: the window read is `created_at >= start`, the before read `< start`.
  const windowRows = all.filter((r) => Date.parse(r.created_at) >= t0);
  const beforeRows = all.filter((r) => Date.parse(r.created_at) < t0);
  const completedAt = new Map(CASES.map(([sfx, , done]) => [`acct-${sfx}`, done] as const));
  const onboarded = new Set(completedAt.keys());
  const eligible = accountsOnboardedBeforeCutover(completedAt, at(cutover));
  const ctx = buildSignupReadContext(windowRows, beforeRows, onboarded, new Set(), new Set(), eligible, {
    window: { start, end: at(now) },
    completedAt,
  });
  const counted = [...canonicalSignupCompletedRows([...windowRows, ...(ctx.carryIn ?? [])], ctx)]
    .map((r) => (r.profile_id as string).slice(5))
    .sort();

  it("the window is the SQL's: start exclusive, now inclusive, read as UTC instants", () => {
    expect(start).toBe("2026-11-28T12:00:00.000Z");
    expect(isInSignupWindow(at(t0), { start, end: at(now) })).toBe(false);
    expect(isInSignupWindow(at(t0 + 1), { start, end: at(now) })).toBe(true);
    expect(isInSignupWindow(at(now), { start, end: at(now) })).toBe(true);
    expect(isInSignupWindow(at(now + 1), { start, end: at(now) })).toBe(false);
    expect(isInSignupWindow("2026-11-28T14:00:00+02:00", { start, end: at(now) })).toBe(false);
    expect(isInSignupWindow("not a date", { start, end: at(now) })).toBe(false);
  });
  it.each(CASES)("%s (%s): counted = %s", (sfx, _kind, _done, _arrival, want) => {
    expect(counted.includes(sfx)).toBe(want);
  });
  it("the counted set equals SQL C37's expected set", () => {
    expect(counted).toEqual(["98", "e9", "ea", "ed", "ef"]);
  });
  it("the SQL regression runs the same cases (C37)", () => {
    const sql = readFileSync(
      resolve(__dirname, "..", "..", "..", "..", "supabase", "tests", "20261204150000_signup_completed_once_per_account_regression.sql"),
      "utf8",
    );
    expect(sql).toContain("PASS C37");
    for (const [sfx] of CASES) expect(sql).toContain(`5c0e0000-0000-4000-8000-0000000000${sfx}`);
    expect(sql).toContain("array['98', 'e9', 'ea', 'ed', 'ef']");
  });
});

describe("timestamps compare to the MICROSECOND, as SQL does (Codex P3, 2026-12-05)", () => {
  it("instantMicros keeps the six fraction digits and applies the offset", () => {
    expect(instantMicros("2026-12-04T10:00:00.123400Z")! < instantMicros("2026-12-04T10:00:00.123900Z")!).toBe(true);
    expect(instantMicros("2026-12-04T12:00:00.5+02:00")).toBe(instantMicros("2026-12-04T10:00:00.500000Z"));
    expect(instantMicros("2026-12-04 10:00:00.1234+00")).toBe(instantMicros("2026-12-04T10:00:00.123400Z"));
    expect(instantMicros("2026-12-04T10:00:00.1234567Z")).toBe(instantMicros("2026-12-04T10:00:00.123456Z"));
    expect(instantMicros("2026-12-04T10:00:00Z")).toBe(BigInt(Date.parse("2026-12-04T10:00:00Z")) * BigInt(1000));
    expect(instantMicros("not a date")).toBeNull();
    expect(instantMicros(null)).toBeNull();
  });
  it("an onboarding .123400Z is before a cutover at .123900Z (same millisecond); the cutover itself is not", () => {
    const cutover = "2026-12-04T10:00:00.123900Z";
    const eligible = accountsOnboardedBeforeCutover(
      new Map([
        ["a-before", "2026-12-04T10:00:00.123400Z"],
        ["a-equal", "2026-12-04T10:00:00.123900Z"],
        ["a-after", "2026-12-04T10:00:00.123901Z"],
      ]),
      cutover,
    );
    expect([...eligible].sort()).toEqual(["a-before"]);
  });
  it("the window edge is exclusive at the start and inclusive at the end, to the microsecond", () => {
    const w = { start: "2026-11-27T10:00:00.123400Z", end: "2026-12-04T10:00:00.123900Z" };
    expect(isInSignupWindow("2026-11-27T10:00:00.123400Z", w)).toBe(false);
    expect(isInSignupWindow("2026-11-27T10:00:00.123401Z", w)).toBe(true);
    expect(isInSignupWindow("2026-12-04T10:00:00.123900Z", w)).toBe(true);
    expect(isInSignupWindow("2026-12-04T10:00:00.123901Z", w)).toBe(false);
  });
});
