import "server-only";
import { readKeysetPagesDesc } from "@/lib/admin/keyset-pages";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FUNNEL_EVENTS,
  REGISTRATION_CONVERSION_STEP,
} from "@/lib/telemetry/funnel-events";
import {
  classifyEvent,
  isBusinessFunnelCountable,
  HISTORICAL_CONTAMINATION_UNKNOWN,
} from "@/lib/analytics/population";
import {
  EMPTY_SIGNUP_CONTEXT,
  accountsWithCanonicalSignupRow,
  accountsOnboardedBeforeCutover,
  canonicalSignupCompletedRows,
  isCountableSignupCompletedRow,
  isInSignupWindow,
  type SignupCompletedReadContext,
} from "@/lib/telemetry/signup-completed-canonical";

/** The funnel's signup read context: the shared one, plus the LEGACY rows
 *  dated BEFORE the window of accounts whose completion lies INSIDE it
 *  (Codex P3, 2026-12-05). Such an account counts in this window, credited
 *  to its earliest legacy row, though no row of it is among the window's. */
export type FunnelSignupContext = SignupCompletedReadContext & {
  carryIn?: readonly FunnelRow[];
};

/**
 * Acquisition-funnel summary for the owner (Pre-Advertising Launch Readiness
 * v1). Reads the FIRST-PARTY `pilot_events` table — no third-party analytics —
 * and derives the counts + conversion rates an owner needs to judge whether a
 * paid campaign is working:
 *
 *   landing_viewed → cta_clicked → registration_started → onboarding_completed
 *   landing_viewed → company_need_started → company_need_submitted
 *
 * plus a first-touch campaign (utm_source) breakdown of the conversion events,
 * and — since 2026-09-20 — a per-(utm_campaign, utm_content) read-out of the
 * campaign → job → registration handoff over those same rows
 * (`CampaignReadout`), which is what makes one published post's readers
 * traceable to an opened job and an account instead of averaged into a source.
 *
 * Reads go through the CALLER's already-superadmin-gated Supabase client; the
 * `pilot_events_select` RLS policy (migration 0020) is admin-only, so a
 * non-admin session returns nothing. No PII is read — only bounded event names
 * and the allowlisted, non-identifying metadata (utm_*). Counts are event
 * occurrences over a bounded recent window, not deduplicated unique visitors,
 * and include no revenue attribution.
 *
 * ── W14 item 4: THE POPULATION BEHIND EVERY RATE ────────────────────────────
 *
 * This read used to be `.select("event_name, metadata").in(…).limit(5000)` —
 * no ORDER BY and no time predicate. Postgres promises nothing about which
 * rows an unordered LIMIT returns, so once `pilot_events` passed 5000 rows
 * every numerator and denominator came from an ARBITRARY subset of all
 * history, and the panel went on printing a confident percentage. The prose
 * above already said "a bounded recent window"; the query never implemented
 * one.
 *
 * The truncation was also BIASED, not just noisy: within one visitor's journey
 * `landing_viewed` precedes `registration_started`, so dropping a slice
 * removes disproportionately many top-of-funnel events and INFLATES every
 * conversion rate — wrong in the flattering direction, for the one reader
 * deciding whether to spend money on ads.
 *
 * Three changes, and the third is the one that matters:
 *   1. a real `created_at >= now - FUNNEL_WINDOW_DAYS` predicate;
 *   2. `order(created_at desc)`, so the cap keeps the MOST RECENT rows rather
 *      than an arbitrary slice;
 *   3. when the read comes back AT the cap the window was not read completely,
 *      so every rate reports `null` and the counts are declared lower bounds.
 *      An incomplete population yields UNKNOWN — never a percentage derived
 *      from whatever rows happened to arrive.
 */

/** Rows one read may return. Hitting it means the window is saturated. */
export const FUNNEL_MAX_ROWS = 5000;
/** The window the rates actually describe — stated to the reader. */
export const FUNNEL_WINDOW_DAYS = 90;

const DAY_MS = 86_400_000;

/** Inclusive lower bound of the funnel window, as an ISO timestamp. */
export function funnelWindowStart(
  now: Date,
  windowDays: number = FUNNEL_WINDOW_DAYS,
): string {
  return new Date(now.getTime() - windowDays * DAY_MS).toISOString();
}

/** Ordered funnel stages the panel renders. */
export const FUNNEL_STAGES = [
  { key: FUNNEL_EVENTS.landingViewed, label: "Landing viewed" },
  { key: FUNNEL_EVENTS.ctaClicked, label: "CTA clicked" },
  { key: FUNNEL_EVENTS.roleSelected, label: "Identity selected" },
  { key: FUNNEL_EVENTS.registrationStarted, label: "Registration started" },
  { key: FUNNEL_EVENTS.onboardingStarted, label: "Onboarding started" },
  { key: FUNNEL_EVENTS.onboardingCompleted, label: "Onboarding completed" },
  { key: FUNNEL_EVENTS.companyNeedStarted, label: "Company need started" },
  { key: FUNNEL_EVENTS.companyNeedSubmitted, label: "Company need submitted" },
  // ── Mid-funnel marketplace progression (W14 Pilot Analytics slice v1) —
  //    the stages where a demand actually turns into work. Server-emitted
  //    at the real action points (lib/telemetry/server-funnel.ts).
  { key: FUNNEL_EVENTS.matchPreviewGenerated, label: "Match preview generated" },
  { key: FUNNEL_EVENTS.shortlistAdded, label: "Shortlist added" },
  { key: FUNNEL_EVENTS.contactRequested, label: "Contact requested" },
  { key: FUNNEL_EVENTS.contactDisclosed, label: "Contact disclosed" },
  { key: FUNNEL_EVENTS.bookingProposed, label: "Booking proposed" },
  { key: FUNNEL_EVENTS.engagementCreated, label: "Engagement created" },
  { key: FUNNEL_EVENTS.projectAssigned, label: "Project assigned" },
  { key: FUNNEL_EVENTS.projectCompleted, label: "Project completed" },
  { key: FUNNEL_EVENTS.experienceSubmitted, label: "Experience submitted" },
  { key: FUNNEL_EVENTS.experiencePublished, label: "Experience published" },
  { key: FUNNEL_EVENTS.organizationCreated, label: "Organization created" },
  // ── Public job acquisition loop (P0, 2026-09-20): a campaign visitor's
  //    path from one public advertisement to a compared, acted-on
  //    opportunity. Read from the same table, same window, same cap.
  { key: FUNNEL_EVENTS.jobBoardViewed, label: "Public job board viewed" },
  { key: FUNNEL_EVENTS.jobOpened, label: "Public job opened" },
  { key: FUNNEL_EVENTS.jobReturnedAfterAuth, label: "Returned to the same job after auth" },
  { key: FUNNEL_EVENTS.jobCompared, label: "Job compared against the profile" },
  { key: FUNNEL_EVENTS.jobMissingInfoShown, label: "Missing information named" },
  { key: FUNNEL_EVENTS.vacancyInterestExpressed, label: "Interest in a public job" },
  { key: FUNNEL_EVENTS.jobAlternativesShown, label: "Alternative jobs shown" },
  // ── Employer funnel closure (owner §23 canonical chain, 2026-09-22): the
  //    logged-in employer's own requirement, the worker's interest in it and
  //    the first message — server-emitted at the real write points.
  { key: FUNNEL_EVENTS.requirementActivated, label: "Requirement activated" },
  { key: FUNNEL_EVENTS.demandInterestExpressed, label: "Interest in an employer requirement" },
  { key: FUNNEL_EVENTS.conversationMessageSent, label: "Conversation message sent" },
  // ── Remaining-instrumentation stages (funnel-emitters v1, 2026-10-07).
  //    Each has a REAL emitter in code (see the comment on the event names in
  //    lib/telemetry/funnel-events.ts), so each prints a real zero when no row
  //    exists. Having an emitter makes a stage MEASURED — it does not make the
  //    capability "working": a zero here can be a quiet period or a surface
  //    nobody has used yet. Labels say exactly what is counted.
  { key: FUNNEL_EVENTS.profileMatchable, label: "Worker profile matchable (useful profile)" },
  { key: FUNNEL_EVENTS.organizationHiringReady, label: "Organization hiring-ready (useful organization)" },
  { key: FUNNEL_EVENTS.offerCreated, label: "Offer created (listing or service offering)" },
  { key: FUNNEL_EVENTS.subscriptionStarted, label: "Subscription checkout completed (live mode)" },
  { key: FUNNEL_EVENTS.trialStarted, label: "Trial started (live-mode subscription created as trialing)" },
  { key: FUNNEL_EVENTS.subscriptionInvoicePaid, label: "Subscription invoice paid (amount > 0, live mode)" },
  { key: FUNNEL_EVENTS.returnVisitDetected, label: "Return visit detected (same browser, later day)" },
  // ── Invitation landing (P6.1, 2026-11-30): OPENED is the server render of
  //    the logged-out invite page (mail scanners included); STARTED is the
  //    person's own press of Register / Sign in there. Two stages, never one.
  { key: FUNNEL_EVENTS.invitationOpened, label: "Invitation opened (page rendered, scanners included)" },
  { key: FUNNEL_EVENTS.invitationStarted, label: "Invitation started (Register / Sign in pressed)" },
] as const;

/**
 * MEASUREMENT STATE of one funnel stage (SEP-7: UNKNOWN != ZERO != FAILED !=
 * NOT_MEASURED). A bare `0` used to stand for all four, so a stage with no
 * emitter, a stage that never fired and a failed read were indistinguishable.
 *
 *   measured      an emitter exists AND the read succeeded — `count` is a
 *                 number and a 0 is a REAL zero;
 *   not_measured  no event / source exists for this stage — `count` is null
 *                 and `reasonKey` says why (i18n key under `telemetry.funnel.reason`);
 *   unavailable   the read failed — `count` is null; nothing is known.
 */
export type FunnelMeasurement = "measured" | "not_measured" | "unavailable";

export type FunnelStageCount = {
  key: string;
  label: string;
  measurement: FunnelMeasurement;
  /** A number only when `measurement === "measured"`; null otherwise. */
  count: number | null;
  /** i18n key suffix (telemetry.funnel.reason.*) when not_measured. */
  reasonKey: string | null;
};

/**
 * Downstream stages the product defines but has NO event or source for. They
 * are listed so the funnel does not end silently at "engagement"; they are
 * NOT_MEASURED — no emitter is added here and no number is ever invented.
 */
export const NOT_MEASURED_STAGES = [
  { key: "commercial_value", label: "Commercial value", reasonKey: "commercialValue" },
  { key: "paid_conversion", label: "Paid conversion", reasonKey: "paidConversion" },
  { key: "retention_repeat_use", label: "Retention / repeat use", reasonKey: "retention" },
] as const;

/** Rates whose numerator or denominator is a NOT_MEASURED stage. */
export const NOT_MEASURED_RATES = [
  { label: "Engagement created → commercial value", reasonKey: "commercialValue" },
  { label: "Trial → paid conversion", reasonKey: "paidConversion" },
  { label: "First use → repeat use", reasonKey: "retention" },
] as const;

/**
 * Pure state mapping for one stage. A real zero requires `measured`; the count
 * is never defaulted for a stage whose read failed.
 */
export function stageCount(
  stage: { key: string; label: string },
  countByEvent: ReadonlyMap<string, number>,
  readOk: boolean,
): FunnelStageCount {
  if (!readOk) {
    return { key: stage.key, label: stage.label, measurement: "unavailable", count: null, reasonKey: null };
  }
  return {
    key: stage.key,
    label: stage.label,
    measurement: "measured",
    count: countByEvent.get(stage.key) ?? 0,
    reasonKey: null,
  };
}

/** Stage rows for the stages that have no event or source at all. */
export function notMeasuredStageCounts(): FunnelStageCount[] {
  return NOT_MEASURED_STAGES.map((s) => ({
    key: s.key,
    label: s.label,
    measurement: "not_measured" as const,
    count: null,
    reasonKey: s.reasonKey,
  }));
}

/**
 * WHICH ROWS ARE CONVERSIONS for the first-touch `sources` breakdown.
 *
 * `registration_started` fires from BOTH auth pages: the login page's OAuth
 * buttons are account-creating for a new identity, so they emit it too — and
 * every returning user's login-page press was being counted here as a
 * registration conversion. Since 2026-09-22 the emitting page names itself
 * through the bounded `step` (`login_page` | `signup_page`,
 * lib/telemetry/funnel-events.ts) and ONLY `signup_page` counts as a
 * conversion. The raw `registration_started` count (the stage tile and the
 * campaign column) still includes both pages, deliberately: the number of
 * presses is a real measurement and stays visible; only the conversion
 * reading is narrowed. Rows written before the step existed carry none and
 * are raw-counted only — never guessed onto either page.
 */
export function isConversionRow(
  eventName: string,
  metadata: Record<string, unknown> | null | undefined,
): boolean {
  if (eventName === FUNNEL_EVENTS.registrationStarted) {
    return metadata?.["step"] === REGISTRATION_CONVERSION_STEP;
  }
  return eventName === FUNNEL_EVENTS.companyNeedSubmitted;
}

/**
 * ── PER-CAMPAIGN READ-OUT (2026-09-20) ──────────────────────────────────────
 *
 * `sources` above answers "which utm_source produced a conversion". It cannot
 * answer the question the owner actually asked — WHICH POST, in WHICH GROUP,
 * carried a reader from the advertisement to an opened job to an account —
 * because it collapses every campaign of a source into one row and only ever
 * looks at two conversion events.
 *
 * This read-out breaks the SAME rows, filtered by the SAME population
 * classification, down by the first-touch (`utm_campaign`, `utm_content`)
 * pair: `utm_content` is what distinguishes one published variant from
 * another (pl / ru / uk, one group from the next), so a campaign whose
 * variants perform differently is visible as separate rows instead of one
 * average that hides both.
 *
 * It is a projection, NOT a second analytics path: no new table, no new
 * event name, no new metadata key, no schema and no RLS change. Every column
 * is an occurrence count of an event that was already being emitted and
 * already being read.
 *
 * HONESTY LIMITS, unchanged from the counts above: these are EVENT
 * OCCURRENCES over the same window, not unique visitors and not per-visitor
 * journeys — a column further down the list is not a subset of the one above
 * it, so no ratio between two columns may be presented as a conversion rate.
 * When the read is truncated these are lower bounds exactly like every other
 * count (`countsAreLowerBound`).
 */
export const CAMPAIGN_MAX_ROWS = 25;

/** Placeholder for a first-touch record that carries a campaign but no
 *  variant. Rows with NO campaign at all are excluded entirely — an
 *  un-campaigned visit is organic traffic, and listing it here as a "(none)"
 *  campaign would put the largest row at the top of a campaign table and
 *  invite it to be read as the best-performing campaign. */
const CAMPAIGN_NONE = "(none)";

/** Longest campaign / content label kept, mirroring the `sources` cap. */
const CAMPAIGN_LABEL_MAX = 60;

/**
 * One (campaign, content) row. The columns follow the real acquisition
 * order — advertisement → job → account → back to the job → acted on — so a
 * row can be read left to right as "where this variant's readers stopped".
 */
export type CampaignReadout = {
  campaign: string;
  content: string;
  landing: number;
  jobOpened: number;
  ctaClicked: number;
  registrationStarted: number;
  /** Completed registrations, ONE per account. NULL = UNKNOWN: the reads
   *  that decide which rows count failed (see `signupCompletedKnown`), so no
   *  number is stated rather than an over-count (decision 0022). */
  signupCompleted: number | null;
  returnedToJob: number;
  compared: number;
  interest: number;
  /** Worker steps AFTER sign-up (owner decision 2026-11-03). Occurrences,
   *  not people: "journal entries" is every saved entry, never "first entry",
   *  which needs a per-person read (blocked RED #2886). Attributed only for
   *  accounts whose own record carries the campaign (consented sign-ups). */
  profileSaved: number;
  profileMatchable: number;
  journalEntrySaved: number;
  jobSearch: number;
};

/** Column → the already-emitted event it counts. Declared as data so the
 *  accumulator, the type above and the panel cannot drift apart. */
const CAMPAIGN_COLUMN_EVENTS = {
  landing: FUNNEL_EVENTS.landingViewed,
  jobOpened: FUNNEL_EVENTS.jobOpened,
  ctaClicked: FUNNEL_EVENTS.ctaClicked,
  registrationStarted: FUNNEL_EVENTS.registrationStarted,
  signupCompleted: FUNNEL_EVENTS.signupCompleted,
  returnedToJob: FUNNEL_EVENTS.jobReturnedAfterAuth,
  compared: FUNNEL_EVENTS.jobCompared,
  interest: FUNNEL_EVENTS.vacancyInterestExpressed,
  profileSaved: FUNNEL_EVENTS.profileSaved,
  profileMatchable: FUNNEL_EVENTS.profileMatchable,
  journalEntrySaved: FUNNEL_EVENTS.journalEntrySaved,
  jobSearch: FUNNEL_EVENTS.marketplaceOrOpportunitiesViewed,
} as const satisfies Record<
  Exclude<keyof CampaignReadout, "campaign" | "content">,
  string
>;

/** event name → column, inverted once at module scope. */
const CAMPAIGN_EVENT_COLUMN = new Map<string, keyof CampaignReadout>(
  Object.entries(CAMPAIGN_COLUMN_EVENTS).map(
    ([col, event]) => [event as string, col as keyof CampaignReadout] as const,
  ),
);

/**
 * Event names the read must fetch: every rendered stage PLUS any campaign
 * column whose event is not itself a stage tile. `signup_completed` is
 * exactly that case — it is a real step of this funnel but has never had a
 * count tile, so without this union the campaign table would print a
 * structural 0 for every row and the number would be indistinguishable from
 * a measured zero. Deduplicated, because a name repeated in `.in()` is a
 * silent way to make two lists look like one.
 */
export const FUNNEL_READ_EVENTS: readonly string[] = [
  ...new Set<string>([
    ...FUNNEL_STAGES.map((s) => s.key as string),
    ...Object.values(CAMPAIGN_COLUMN_EVENTS).map((e) => e as string),
  ]),
];

/** Bounded, non-identifying label from a first-touch metadata value. */
function campaignLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  return trimmed.slice(0, CAMPAIGN_LABEL_MAX);
}

/**
 * WHICH KIND OF ANSWER a rate is. `pct === null` covers two genuinely
 * different facts and the panel used to render one dash for both:
 *
 *   insufficient_data — nothing to divide by yet;
 *   truncated         — a share exists, but the read hit its cap so it cannot
 *                       honestly be stated.
 *
 * A real measured 0% is `ok` and is not a kind of nothing at all. The state is
 * carried explicitly so the UI branches on a value rather than string-matching
 * the note, which would put the distinction one refactor away from collapsing
 * again.
 */
export type FunnelRateState = "ok" | "insufficient_data" | "truncated";

export type FunnelRate = {
  label: string;
  pct: number | null;
  note: string;
  state: FunnelRateState;
};

export type AcquisitionFunnel = {
  available: boolean;
  counts: FunnelStageCount[];
  rates: FunnelRate[];
  /** Conversion shares that cannot be stated because a side is NOT_MEASURED. */
  unmeasuredRates: { label: string; reasonKey: string }[];
  /** Top first-touch utm_source values among conversion events. */
  sources: { source: string; count: number }[];
  /** Per-(utm_campaign, utm_content) step counts over the same rows — the
   *  campaign → job → registration handoff, per published variant. Sorted by
   *  `landing` desc, capped at `CAMPAIGN_MAX_ROWS`; rows with no campaign
   *  are excluded. Event occurrences, not unique visitors. */
  campaigns: CampaignReadout[];
  totalEvents: number;
  /** Count of non-production (localhost / preview) events excluded. */
  excludedPreview: number;
  /** Count of platform-admin (owner / staff) events excluded — internal
   *  navigation is not acquisition traffic. */
  excludedAdmin: number;
  /** Why no period can be certified free of internal activity. Rendered
   *  verbatim so the panel cannot paraphrase the caveat away. */
  historicalContaminationUnknown: string;
  /** Days of history the numbers describe — the panel states it. */
  windowDays: number;
  /** The read came back AT the row cap: more events exist in the window than
   *  were read, so the population behind any rate is incomplete. */
  truncated: boolean;
  /** Implied by `truncated` — every count is "at least N", not "N". */
  countsAreLowerBound: boolean;
  /** False when the reads that decide which `signup_completed` rows count
   *  (accounts counted before the window, accounts that finished onboarding)
   *  failed or were cut short: every campaign's `signupCompleted` is then
   *  NULL (unknown), never a silently over-counted number. */
  signupCompletedKnown: boolean;
};

export type FunnelRow = {
  event_name: string;
  metadata: Record<string, unknown> | null;
  /** Set server-side from `auth.getUser()`; NULL for anonymous events. */
  profile_id?: string | null;
  /** Read so `signup_completed` counts the account's EARLIEST row only. */
  created_at?: string | null;
  /** Read so only COUNTABLE `signup_completed` rows count (canonical, or
   *  legacy of a finished onboarding; lib/telemetry/signup-completed-canonical.ts). */
  session_id?: string | null;
  id?: string | null;
};

/** A rate, or null. Null covers BOTH "no denominator" and "the denominator we
 *  can see is incomplete" — in neither case does the product know the answer,
 *  and in neither case is the answer 0%. */
function pct(numerator: number | null, denominator: number | null): number | null {
  // A side that is not measured / unavailable (null) is UNKNOWN, never 0.
  if (numerator === null || denominator === null) return null;
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

const TRUNCATED_NOTE =
  "population incomplete — the window returned more events than one read can cover, so no share can be stated";

export async function getAcquisitionFunnel(
  supabase: SupabaseClient,
  now: Date = new Date(),
): Promise<AcquisitionFunnel> {
  // Every rendered stage plus the campaign read-out's own columns (see
  // FUNNEL_READ_EVENTS) — one read, one window, one population.
  const names = FUNNEL_READ_EVENTS;

  // `created_at` is SELECTED as well as filtered: a window cannot be applied
  // to a column the read does not carry, and the ordering below is what makes
  // the cap keep the most recent rows instead of an arbitrary slice.
  // `profile_id` (W14 item 5) is what makes internal activity classifiable at
  // all — without it the funnel cannot tell the owner from a prospect.
  // PAGED (pages of 1000, the server's own cap): a single .limit() above
  // 1000 silently returned 1000 rows — a busy window was read short and the
  // truncation check (rows >= cap) never fired. KEYSET pages (created_at, id)
  // under an upper bound fixed before the first page: inserts, erasures and
  // late commits between requests cannot shift a row across pages.
  const snapshotAt = now.toISOString();
  const paged = await readKeysetPagesDesc<FunnelRow & { id: string; created_at: string }>(
    () =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from("pilot_events")
        .select("id, event_name, metadata, created_at, profile_id, session_id")
        .in("event_name", names)
        .gte("created_at", funnelWindowStart(now))
        .lte("created_at", snapshotAt),
    { maxRows: FUNNEL_MAX_ROWS },
  );
  const error = paged.error as { message?: string } | null;
  const data = error ? null : paged.rows;

  if (error) {
    return {
      available: false,
      counts: [
        ...FUNNEL_STAGES.map((st) => stageCount(st, new Map(), false)),
        ...notMeasuredStageCounts(),
      ],
      rates: [],
      unmeasuredRates: NOT_MEASURED_RATES.map((r) => ({ ...r })),
      sources: [],
      campaigns: [],
      totalEvents: 0,
      excludedPreview: 0,
      excludedAdmin: 0,
      historicalContaminationUnknown: HISTORICAL_CONTAMINATION_UNKNOWN,
      windowDays: FUNNEL_WINDOW_DAYS,
      truncated: false,
      countsAreLowerBound: false,
      signupCompletedKnown: false,
    };
  }

  const rows = (data ?? []) as FunnelRow[];
  const adminIds = await readAdminIds(supabase);
  // A read AT the cap kept only the newest rows of the window: an account's
  // earliest in-window signup_completed row may be among the rows left out,
  // so which row counts, and when, cannot be decided (Codex P2). The
  // completed registrations are then UNKNOWN; no lookup is made.
  const saturated = rows.length >= FUNNEL_MAX_ROWS;
  return summariseFunnel(
    rows,
    adminIds,
    saturated ? null : await readSignupContext(supabase, rows, funnelWindowStart(now), snapshotAt, adminIds),
  );
}

/** Accounts per read page, and the row cap of one page. */
const SIGNUP_LOOKUP_PAGE = 100;
const SIGNUP_LOOKUP_ROW_CAP = 1000;
/** Cap of the read of accounts whose pre-cutover onboarding completed inside
 *  the window: at the cap the completions are UNKNOWN. */
export const SIGNUP_LEGACY_COMPLETION_CAP = 1000;

/**
 * ONE COMPLETED REGISTRATION PER ACCOUNT (owner requirement 2026-12-04;
 * lib/telemetry/signup-completed-canonical.ts). Facts the window's rows
 * cannot carry, read for the accounts that have a `signup_completed` row:
 *   - `onboarded`: accounts whose onboarding is complete — only their rows,
 *     canonical or legacy, count (Codex P1);
 *   - `legacyEligible`: of those, the accounts onboarded BEFORE the cutover
 *     the migration recorded (read through the admin-only
 *     `signup_completed_cutover_v1`, the SQL reader's own source) — only
 *     their legacy rows count (Codex P2);
 *   - `synthetic`: synthetic QA identities (Codex P2) — never counted, in
 *     the tile or the campaign column. Decided in the database by the app's
 *     isSyntheticViewer rule (`is_synthetic_qa_account_v1`, pinned equal)
 *     through the admin-only `signup_completed_synthetic_accounts_v1`, which
 *     answers account ids only: this reader keeps its no-PII contract;
 *   - `canonical`: accounts with a canonical row BEFORE the window — their
 *     legacy rows never count (the canonical row is the completion);
 *   - `countedBefore`: accounts whose COUNTED completion lies BEFORE the
 *     window (their canonical row, or, with no canonical row anywhere, a
 *     legacy row of a finished onboarding) — counted then, so their rows
 *     inside it do not count again. A legacy arrival before the window never
 *     hides a canonical completion inside it (Codex P2).
 *   - WHEN a legacy-only account counts (Codex P3, 2026-12-05): at its
 *     `onboarded_at`, as the SQL 7-day KPI does, never at the arrival row's
 *     time. The accounts in scope therefore also include those whose
 *     pre-cutover onboarding completed INSIDE the window (one bounded read,
 *     capped at SIGNUP_LEGACY_COMPLETION_CAP): an arrival before the window
 *     with its completion inside it counts here, credited to that arrival
 *     row; an arrival inside the window of a completion before it does not.
 * Read in pages of 100 accounts, the same population rule applied.
 *
 * Any failed or capped read returns NULL: the report then states the
 * completed registrations as UNKNOWN (decision 0022, the honest-state
 * pattern of `available` / `truncated`), never a number that silently
 * counts an account twice or a person who never finished.
 */
async function readSignupContext(
  supabase: SupabaseClient,
  rows: readonly FunnelRow[],
  windowStart: string,
  windowEnd: string,
  adminProfileIds: ReadonlySet<string>,
): Promise<FunnelSignupContext | null> {
  const inWindowAccounts = new Set<string>(
    rows
      .filter((r) => r.event_name === FUNNEL_EVENTS.signupCompleted && r.profile_id)
      .map((r) => r.profile_id as string),
  );
  const onboarded = new Set<string>();
  const onboardedAt = new Map<string, string>();
  const synthetic = new Set<string>();
  const before: FunnelRow[] = [];
  let legacyEligible: Set<string>;
  try {
    // The recorded cutover (admin-only). A missing function (the app deployed
    // before the migration), a failure or no answer is an unknown read: a
    // legacy row cannot be judged without it.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cut = await (supabase as any).rpc("signup_completed_cutover_v1");
    if (cut.error || typeof cut.data !== "string") return null;
    const cutoverAt = cut.data as string;
    // Accounts whose PRE-CUTOVER onboarding completed inside the window
    // (Codex P3, 2026-12-05): a legacy-only account counts at its completion,
    // so one whose rows all lie before the window may still count here. One
    // bounded read; a failure or the cap makes the completions UNKNOWN.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const late = await (supabase as any)
      .from("profiles")
      .select("id")
      .gt("onboarded_at", windowStart)
      .lte("onboarded_at", windowEnd)
      .lt("onboarded_at", cutoverAt)
      .limit(SIGNUP_LEGACY_COMPLETION_CAP);
    if (late.error) return null;
    const lateRows = (late.data ?? []) as { id?: string | null }[];
    if (lateRows.length >= SIGNUP_LEGACY_COMPLETION_CAP) return null;
    const accounts = [...new Set<string>([...inWindowAccounts, ...lateRows.map((p) => p.id).filter((id): id is string => !!id)])];
    for (let i = 0; i < accounts.length; i += SIGNUP_LOOKUP_PAGE) {
      const page = accounts.slice(i, i + SIGNUP_LOOKUP_PAGE);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const done = await (supabase as any)
        .from("profiles")
        .select("id, onboarded_at")
        .in("id", page)
        .not("onboarded_at", "is", null);
      if (done.error) return null;
      for (const p of (done.data ?? []) as { id?: string | null; onboarded_at?: string | null }[]) {
        if (!p.id) continue;
        onboarded.add(p.id);
        if (p.onboarded_at) onboardedAt.set(p.id, p.onboarded_at);
      }
      // Ids only. A missing function (the app deployed before the
      // migration) or any failure is an unknown read, never a number that
      // might include a QA account.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const qa = await (supabase as any).rpc("signup_completed_synthetic_accounts_v1", { p_ids: page });
      if (qa.error) return null;
      for (const id of (qa.data ?? []) as unknown[]) {
        if (typeof id === "string") synthetic.add(id);
      }
    }
    for (let i = 0; i < accounts.length; i += SIGNUP_LOOKUP_PAGE) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from("pilot_events")
        .select("id, created_at, profile_id, metadata, session_id")
        .eq("event_name", FUNNEL_EVENTS.signupCompleted)
        .in("profile_id", accounts.slice(i, i + SIGNUP_LOOKUP_PAGE))
        .lt("created_at", windowStart)
        .limit(SIGNUP_LOOKUP_ROW_CAP);
      if (error) return null;
      const got = (data ?? []) as FunnelRow[];
      // At the cap, accounts may be missing from what came back: unknown.
      if (got.length >= SIGNUP_LOOKUP_ROW_CAP) return null;
      for (const r of got) before.push({ ...r, event_name: FUNNEL_EVENTS.signupCompleted });
    }
    legacyEligible = accountsOnboardedBeforeCutover(onboardedAt, cutoverAt);
  } catch {
    return null;
  }
  return buildSignupReadContext(rows, before, onboarded, adminProfileIds, synthetic, legacyEligible, {
    window: { start: windowStart, end: windowEnd },
    completedAt: onboardedAt,
  });
}

/**
 * Pure: the read context from the window's rows and the rows BEFORE it, the
 * population rule applied to both (only business-countable rows decide).
 * An account with a canonical row is counted at it, wherever it lies; only
 * an account with no canonical row at all is counted at a legacy row, and
 * only when it is `legacyEligible` (onboarded before the cutover; absent =
 * no cutover known).
 *
 * `timing` (Codex P3, 2026-12-05): the window and each account's
 * `onboarded_at`. A legacy-only account is then counted at its COMPLETION:
 * before the window (counted then), inside it (counted here, credited to
 * its earliest countable legacy row, which may lie before the window: those
 * rows ride as `carryIn`) or after it (not here). Without `timing` a legacy
 * row is read at its own time (the reading before 2026-12-05).
 */
export function buildSignupReadContext(
  windowRows: readonly FunnelRow[],
  beforeRows: readonly FunnelRow[],
  onboarded: ReadonlySet<string>,
  adminProfileIds: ReadonlySet<string> = new Set<string>(),
  synthetic: ReadonlySet<string> = new Set<string>(),
  legacyEligible?: ReadonlySet<string>,
  timing?: { window: { start: string; end: string }; completedAt: ReadonlyMap<string, string> },
): FunnelSignupContext {
  const countable = (r: FunnelRow) =>
    !!r.profile_id &&
    r.event_name === FUNNEL_EVENTS.signupCompleted &&
    !synthetic.has(r.profile_id) &&
    isBusinessFunnelCountable(classifyEvent({ profileId: r.profile_id, metadata: r.metadata }, adminProfileIds));
  const win = windowRows.filter(countable);
  const prior = beforeRows.filter(countable);
  const canonicalBefore = accountsWithCanonicalSignupRow(prior);
  const canonicalAnywhere = new Set<string>([...canonicalBefore, ...accountsWithCanonicalSignupRow(win)]);
  const countedBefore = new Set<string>();
  const carryIn: FunnelRow[] = [];
  for (const r of prior) {
    if (!isCountableSignupCompletedRow(r, onboarded, canonicalAnywhere, legacyEligible)) continue;
    const account = r.profile_id as string;
    if (!timing || canonicalAnywhere.has(account)) {
      countedBefore.add(account);
      continue;
    }
    // A legacy-only account: its completion decides, not this row's time.
    const done = timing.completedAt.get(account);
    if (isInSignupWindow(done, timing.window)) {
      carryIn.push(r);
    } else if (done && Date.parse(done) <= Date.parse(timing.window.start)) {
      countedBefore.add(account);
    }
  }
  return {
    countedBefore,
    onboarded,
    canonical: canonicalBefore,
    synthetic,
    legacyEligible,
    ...(timing ? { window: timing.window, completedAt: timing.completedAt, carryIn } : {}),
  };
}

/**
 * The platform admin set — the owner and staff, NOT employers or workers.
 *
 * Two sources because the product carries two: a durable grant
 * (`profile_roles.role = 'admin'`) and the currently-active role
 * (`profiles.active_role = 'admin'`). Either makes the actor internal for
 * acquisition purposes.
 *
 * A failed read yields an EMPTY set, which means "exclude nobody" — the
 * pre-existing behaviour. Failing the other way would silently delete real
 * traffic from the owner's funnel, which is the worse error: an inflated
 * number is visibly suspicious, a deflated one is not.
 */
async function readAdminIds(supabase: SupabaseClient): Promise<Set<string>> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const [granted, active] = await Promise.all([
      sb.from("profile_roles").select("profile_id").eq("role", "admin"),
      sb.from("profiles").select("id").eq("active_role", "admin"),
    ]);
    const ids = new Set<string>();
    for (const r of (granted?.data ?? []) as { profile_id: string }[]) {
      if (r.profile_id) ids.add(r.profile_id);
    }
    for (const r of (active?.data ?? []) as { id: string }[]) {
      if (r.id) ids.add(r.id);
    }
    return ids;
  } catch {
    return new Set<string>();
  }
}

/**
 * Pure summary over the rows a read returned. Separated from the IO so the
 * population rules — preview exclusion, truncation, zero denominators — are
 * driven directly by tests rather than inferred from the query's source text.
 */
export function summariseFunnel(
  allRows: readonly FunnelRow[],
  adminProfileIds: ReadonlySet<string> = new Set<string>(),
  /** NULL = the reads that decide which signup_completed rows count failed:
   *  the completed registrations are UNKNOWN. */
  signup: FunnelSignupContext | null = EMPTY_SIGNUP_CONTEXT,
): AcquisitionFunnel {
  // TRUNCATION IS JUDGED ON ROWS READ, BEFORE ANY FILTERING. Preview rows are
  // dropped below, which shrinks the array; deciding completeness afterwards
  // would let a fully saturated read look complete again and hand back
  // confident percentages built on a partial population.
  const truncated = allRows.length >= FUNNEL_MAX_ROWS;

  // ── W14 item 5: ONE population boundary, applied uniformly ──────────────
  // Every event feeding every rate passes the same test, so the rule cannot
  // be applied to a numerator and forgotten on its denominator. Excluding
  // preview origins and platform-admin activity leaves identified real users
  // and anonymous visitors — the population the acquisition question is
  // actually about. `lib/analytics/population.ts` owns the definitions.
  const classify = (r: FunnelRow) =>
    classifyEvent({ profileId: r.profile_id, metadata: r.metadata }, adminProfileIds);
  const rows = allRows.filter((r) => isBusinessFunnelCountable(classify(r)));
  const excludedPreview = allRows.filter((r) => classify(r) === "preview").length;
  const excludedAdmin = allRows.filter((r) => classify(r) === "admin").length;
  const countByEvent = new Map<string, number>();
  const sourceCounts = new Map<string, number>();
  // (campaign, content) → its row. Built over the SAME `rows` array as every
  // count above, so the campaign table can never describe a different
  // population than the funnel it sits under.
  const campaignRows = new Map<string, CampaignReadout>();
  // signup_completed: ONE per account, its earliest row (owner requirement
  // 2026-12-04). Every other row of that event is a duplicate and counts
  // nowhere — neither the tile nor the campaign column.
  // Unknown (a lookup failed): no signup_completed row is counted anywhere,
  // and every campaign's signupCompleted is NULL, never an over-count.
  // A saturated read (the cap kept only the newest rows) may have left out an
  // account's earliest row of the window: the once-per-account choice cannot
  // be made, so the count is unknown, never possibly wrong (Codex P2).
  const signupKnown = signup !== null && !truncated;
  // A legacy-only account whose completion lies inside the window but whose
  // rows all lie before it is counted here, credited to its earliest legacy
  // row (`carryIn`, Codex P3 2026-12-05). Those rows add to the completion
  // count only, never to the window's events.
  const carryIn = signupKnown ? (signup.carryIn ?? []) : [];
  const signupPool = carryIn.length > 0 ? [...rows, ...carryIn] : rows;
  const countedSignups = signupKnown ? canonicalSignupCompletedRows(signupPool, signup) : new Set<FunnelRow>();
  // The campaign's row, created on its first event (null without a tag).
  const campaignRowFor = (r: FunnelRow): CampaignReadout | null => {
    const campaign = campaignLabel(r.metadata?.["utm_campaign"]);
    // No campaign on the first-touch record → organic / untagged traffic.
    // Excluded rather than bucketed, so the table only ever lists things
    // that were actually published with a campaign tag.
    if (!campaign) return null;
    const content = campaignLabel(r.metadata?.["utm_content"]) ?? CAMPAIGN_NONE;
    // A JSON-encoded pair, not a delimiter-joined string: the labels come
    // from client-supplied metadata, and any single separator character
    // could be smuggled INTO a label to collide two distinct variants into
    // one row. Encoding removes the question entirely.
    const key = JSON.stringify([campaign, content]);
    let row = campaignRows.get(key);
    if (!row) {
      row = {
        campaign,
        content,
        landing: 0,
        jobOpened: 0,
        ctaClicked: 0,
        registrationStarted: 0,
        signupCompleted: signupKnown ? 0 : null,
        returnedToJob: 0,
        compared: 0,
        interest: 0,
        profileSaved: 0,
        profileMatchable: 0,
        journalEntrySaved: 0,
        jobSearch: 0,
      };
      campaignRows.set(key, row);
    }
    return row;
  };
  for (const r of signupPool) {
    if (r.event_name === FUNNEL_EVENTS.signupCompleted && !countedSignups.has(r)) {
      // UNKNOWN completions (a signup lookup failed, or the read saturated):
      // the row is not counted, but its campaign is not dropped either (Codex
      // P2, 2026-12-05). A campaign whose only event is a tagged completion
      // keeps its row, with completed = unknown (null), never 0. A duplicate
      // of a KNOWN count adds nothing.
      if (!signupKnown) campaignRowFor(r);
      continue;
    }
    countByEvent.set(r.event_name, (countByEvent.get(r.event_name) ?? 0) + 1);

    const column = CAMPAIGN_EVENT_COLUMN.get(r.event_name);
    if (column) {
      const row = campaignRowFor(r);
      if (row) (row[column] as number) += 1;
    }

    if (isConversionRow(r.event_name, r.metadata)) {
      const src = r.metadata?.["utm_source"];
      const key =
        typeof src === "string" && src.trim().length > 0
          ? src.trim().slice(0, 60)
          : "(direct / none)";
      sourceCounts.set(key, (sourceCounts.get(key) ?? 0) + 1);
    }
  }

  // Every FUNNEL_STAGES entry has an emitter and this read succeeded, so a 0
  // here is a REAL zero. Stages with no event/source follow as NOT_MEASURED.
  const counts: FunnelStageCount[] = [
    ...FUNNEL_STAGES.map((st) => stageCount(st, countByEvent, true)),
    ...notMeasuredStageCounts(),
  ];

  const c = (k: string) => countByEvent.get(k) ?? 0;
  // The state is assigned once, below, for every rate at the same time — so
  // these literals deliberately carry only label/pct/note and cannot disagree
  // with it.
  const rates: Omit<FunnelRate, "state">[] = [
    {
      label: "Landing → CTA click",
      pct: pct(c(FUNNEL_EVENTS.ctaClicked), c(FUNNEL_EVENTS.landingViewed)),
      note: "share of landings that clicked a primary CTA",
    },
    {
      label: "Landing → registration started",
      pct: pct(
        c(FUNNEL_EVENTS.registrationStarted),
        c(FUNNEL_EVENTS.landingViewed),
      ),
      note: "share of landings that began signup",
    },
    {
      label: "Onboarding completion",
      pct: pct(
        c(FUNNEL_EVENTS.onboardingCompleted),
        c(FUNNEL_EVENTS.onboardingStarted),
      ),
      note: "share of started onboardings that finished",
    },
    {
      label: "Company need → submitted",
      pct: pct(
        c(FUNNEL_EVENTS.companyNeedSubmitted),
        c(FUNNEL_EVENTS.companyNeedStarted),
      ),
      note: "share of started company-need forms that were submitted",
    },
    // ── Mid-funnel conversion (W14): event-count ratios, not per-demand
    //    journeys — stated honestly in the note.
    {
      label: "Match preview → shortlist",
      pct: pct(
        c(FUNNEL_EVENTS.shortlistAdded),
        c(FUNNEL_EVENTS.matchPreviewGenerated),
      ),
      note: "shortlist adds per generated match preview (event counts, not per-demand journeys)",
    },
    {
      label: "Contact requested → booking proposed",
      pct: pct(
        c(FUNNEL_EVENTS.bookingProposed),
        c(FUNNEL_EVENTS.contactRequested),
      ),
      note: "booking proposals per contact request (event counts)",
    },
    {
      label: "Booking proposed → engagement created",
      pct: pct(
        c(FUNNEL_EVENTS.engagementCreated),
        c(FUNNEL_EVENTS.bookingProposed),
      ),
      note: "engagements created per booking proposal (event counts)",
    },
  ];

  const sources = [...sourceCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([source, count]) => ({ source, count }));

  // Sorted by landings desc — the widest top-of-funnel first — with a
  // deterministic (campaign, content) tie-break so two variants with equal
  // landings keep a stable order between reads instead of shuffling.
  const campaigns = [...campaignRows.values()]
    .sort(
      (a, b) =>
        b.landing - a.landing ||
        a.campaign.localeCompare(b.campaign) ||
        a.content.localeCompare(b.content),
    )
    .slice(0, CAMPAIGN_MAX_ROWS);

  // ONE PLACE decides whether a share may be stated at all, and what KIND of
  // non-answer it is when it cannot be. Applying it to the whole list rather
  // than to each construction above means a rate added later cannot forget the
  // rule and quietly publish a number from a partial read.
  const finalRates: FunnelRate[] = rates.map((r) =>
    truncated
      ? {
          ...r,
          pct: null,
          note: `${r.note} — ${TRUNCATED_NOTE}`,
          state: "truncated" as const,
        }
      : {
          ...r,
          // A real measured zero is an ANSWER. A missing denominator is not,
          // and the two must not render the same way.
          state: (r.pct === null
            ? "insufficient_data"
            : "ok") as FunnelRateState,
        },
  );

  return {
    available: true,
    counts,
    rates: finalRates,
    unmeasuredRates: NOT_MEASURED_RATES.map((r) => ({ ...r })),
    sources,
    campaigns,
    totalEvents: rows.length,
    excludedPreview,
    excludedAdmin,
    historicalContaminationUnknown: HISTORICAL_CONTAMINATION_UNKNOWN,
    windowDays: FUNNEL_WINDOW_DAYS,
    truncated,
    countsAreLowerBound: truncated,
    signupCompletedKnown: signupKnown,
  };
}
