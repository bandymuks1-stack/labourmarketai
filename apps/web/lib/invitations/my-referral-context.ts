import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import {
  declaredContextItems,
  isReviewDecision,
  splitWrittenProfessions,
  type DeclaredContextItem,
  type ReviewDecision,
  type ReviewResult,
} from "@/lib/invitations/model";
import {
  acceptedTrades,
  itemNeedsReview,
  itemProfileEffect,
  settledReviewResult,
  type ProfileSnapshot,
} from "@/lib/invitations/referral-profile-apply";
import { normalizeClaimLabel } from "@/lib/profile/skill-claim-extractor";
import { selfDeclaredProfessionKey } from "@/lib/worker/self-declared-profession";

/**
 * WHAT PARTNERS DECLARED ABOUT ME — the signed-in person's own read of their
 * partner referrals (`list_my_referral_context_v1`, migration 20261201090000),
 * without the invitation link, judged against what their PROFILE holds.
 *
 * Request-cached: the home, the profile and onboarding read it once.
 */
export type ReviewState = {
  decision: ReviewDecision;
  correction: string | null;
  /** The decision reached the profile (`applied_at`, stamped by
   *  `mark_referral_context_applied_v1`). */
  applied: boolean;
  /** What it did to the profile, for a settled confirmation. */
  result?: ReviewResult | null;
};

export type MyReferralContext = {
  readonly invitationId: string;
  readonly sourceSlug: string;
  readonly state: "accepted" | "pending";
  readonly declared: unknown;
  readonly items: readonly DeclaredContextItem[];
  /** The free text without the trade lines that became items. */
  readonly freeText: string | null;
  /** Every recorded decision, as stored. */
  readonly reviews: Readonly<Record<string, ReviewState>>;
  /** The decisions to SHOW as settled: a confirmation whose effect is missing
   *  from the profile is left out, so the line is offered again. */
  readonly settled: Readonly<Record<string, ReviewState>>;
  /** Items the person still has to act on (accepted referrals only). */
  readonly undecided: number;
  /** Per trade line: the registry trades a confirm writes (shown first). */
  readonly acceptTrades: Readonly<Record<string, readonly string[]>>;
};

/** Per trade line, the registry trades a plain confirm writes. Pure. */
export function acceptTradesFor(items: readonly DeclaredContextItem[]): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = {};
  for (const item of items) {
    const slugs = acceptedTrades(item);
    if (slugs.length > 0) out[item.key] = slugs;
  }
  return out;
}

export type MyReferralContextRead =
  | { readonly status: "ok"; readonly items: readonly MyReferralContext[] }
  | { readonly status: "unavailable" };

export function readReviews(raw: unknown): Record<string, ReviewState> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, ReviewState> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = (v as { decision?: unknown; correction?: unknown; applied_at?: unknown } | null) ?? null;
    if (d && isReviewDecision(d.decision)) {
      out[k] = {
        decision: d.decision,
        correction: typeof d.correction === "string" ? d.correction : null,
        applied: typeof d.applied_at === "string" && d.applied_at.length > 0,
      };
    }
  }
  return out;
}

/** The decisions a review list shows as settled, and how many items still
 *  need the person — the SAME rule on the profile and on /invite. Pure. */
export function settleReview(
  items: readonly DeclaredContextItem[],
  reviews: Readonly<Record<string, ReviewState>>,
  snap: ProfileSnapshot | null,
): { settled: Record<string, ReviewState>; undecided: number } {
  const settled: Record<string, ReviewState> = {};
  let undecided = 0;
  for (const item of items) {
    const review = reviews[item.key];
    const needs = itemNeedsReview(item, review, snap);
    if (needs) undecided += 1;
    if (review && !needs) settled[item.key] = { ...review, result: settledReviewResult(item, review, snap) };
  }
  return { settled, undecided };
}

export function toMyReferralContext(row: unknown, snap: ProfileSnapshot | null = null): MyReferralContext | null {
  const r = row as {
    invitation_id?: unknown;
    external_source_slug?: unknown;
    state?: unknown;
    declared_context?: unknown;
    context_review?: unknown;
  } | null;
  if (!r || typeof r.invitation_id !== "string" || typeof r.external_source_slug !== "string") return null;
  const state = r.state === "pending" ? "pending" : "accepted";
  const items = declaredContextItems(r.declared_context);
  const reviews = readReviews(r.context_review);
  const free = (r.declared_context as { freeText?: unknown } | null)?.freeText;
  const { settled, undecided } = settleReview(items, reviews, snap);
  return {
    invitationId: r.invitation_id,
    sourceSlug: r.external_source_slug,
    state,
    declared: r.declared_context,
    items,
    freeText: splitWrittenProfessions(free).rest,
    reviews,
    settled,
    undecided: state === "accepted" ? undecided : 0,
    acceptTrades: acceptTradesFor(items),
  };
}

/** The person's own profile facts the review is judged against. Null when
 *  any read fails — then only undecided items count, nothing is assumed.
 *  A person without a worker row holds no trade or language: that is an
 *  EMPTY snapshot, not an unknown one, so a confirmation whose write could
 *  not land stays offered after a reload (Codex P2 on #3888). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readProfileSnapshot(sb: any, profileId: string): Promise<ProfileSnapshot | null> {
  try {
    const { data: worker, error: workerError } = await sb
      .from("workers")
      .select("id, current_location_country, preferred_countries, updated_at")
      .eq("profile_id", profileId)
      .maybeSingle();
    if (workerError) return null;
    const w = worker as {
      id?: unknown;
      current_location_country?: unknown;
      preferred_countries?: unknown;
      updated_at?: unknown;
    } | null;
    const workerId = w?.id;
    const hasWorker = typeof workerId === "string";
    const none = { data: [], error: null };
    const [profs, langs, claims] = await Promise.all([
      hasWorker
        ? sb.from("worker_professions").select("label, is_primary, professions ( slug )").eq("worker_id", workerId)
        : none,
      hasWorker ? sb.from("worker_languages").select("lang").eq("worker_id", workerId) : none,
      sb.from("profile_skill_claims").select("label").eq("profile_id", profileId),
    ]);
    if (profs.error || langs.error || claims.error) return null;
    const pr = (profs.data ?? []) as { label?: string | null; is_primary?: boolean | null; professions?: { slug?: string } | null }[];
    return {
      professionSlugs: new Set(pr.map((p) => p.professions?.slug).filter((s): s is string => !!s)),
      ownProfessionKeys: new Set(pr.map((p) => p.label).filter((l): l is string => !!l).map(selfDeclaredProfessionKey)),
      hasPrimary: pr.some((p) => p.is_primary === true),
      languages: new Set(((langs.data ?? []) as { lang: string }[]).map((l) => l.lang)),
      skillClaimKeys: new Set(((claims.data ?? []) as { label: string }[]).map((c) => normalizeClaimLabel(c.label))),
      locationCountry:
        typeof w?.current_location_country === "string" && w.current_location_country.trim() !== ""
          ? w.current_location_country.trim().toUpperCase()
          : null,
      // Exactly as stored: a save adds to this list and must keep every
      // entry, also one that no longer resolves to a country.
      preferredCountries: Array.isArray(w?.preferred_countries)
        ? (w.preferred_countries as unknown[]).filter((c): c is string => typeof c === "string")
        : [],
      workerUpdatedAt: typeof w?.updated_at === "string" ? w.updated_at : null,
    };
  } catch {
    return null;
  }
}

export const readMyProfileSnapshot = cache(async (): Promise<ProfileSnapshot | null> => {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user ? await readProfileSnapshot(supabase, user.id) : null;
  } catch {
    return null;
  }
});

/** Rows per page of `list_my_referral_context_v1` (its own cap is 50). */
export const REFERRAL_FEED_PAGE = 50;
/** Pages read before the feed stops; a person with more partner referrals
 *  than this still has the newest ones and each one by its own link. */
export const REFERRAL_FEED_MAX_PAGES = 10;

type FeedPage = { items: unknown[]; next: { before: string; beforeId: string } | null };

/** One page of the RPC's result, read defensively. Pure. */
export function readFeedPage(data: unknown): FeedPage {
  const d = data as { items?: unknown; next?: { before?: unknown; before_id?: unknown } | null } | null;
  const items = Array.isArray(d?.items) ? (d!.items as unknown[]) : [];
  const n = d?.next;
  const next =
    n && typeof n.before === "string" && typeof n.before_id === "string"
      ? { before: n.before, beforeId: n.before_id }
      : null;
  return { items, next };
}

/**
 * ONE call of `list_my_referral_context_v1`. REVIVED ROWS ONLY WHEN ASKED
 * (review round 23, as the inbox in round 22): without `p_include_revived`
 * the database reads live pending rows only (an app deployed before
 * 20261204130000). This app always asks; on a database before that migration
 * (no such parameter, PGRST202 / 42883) it falls back to the same call
 * without it - which has nothing to revive there.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function rpcReferralContext(sb: any, args: Record<string, unknown>) {
  const first = await sb.rpc("list_my_referral_context_v1", { ...args, p_include_revived: true });
  if (first?.error && isMissingFunctionError(first.error)) {
    return sb.rpc("list_my_referral_context_v1", args);
  }
  return first;
}

/** The whole feed, newest first, page by page (Codex P2 on #3888: an older
 *  acceptance is never cut off by one fixed limit). Null on any read error. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readReferralFeed(sb: any): Promise<unknown[] | null> {
  const out: unknown[] = [];
  let cursor: FeedPage["next"] = null;
  for (let i = 0; i < REFERRAL_FEED_MAX_PAGES; i += 1) {
    const { data, error } = await rpcReferralContext(sb, {
      p_limit: REFERRAL_FEED_PAGE,
      ...(cursor ? { p_before: cursor.before, p_before_id: cursor.beforeId } : {}),
    });
    if (error) return null;
    const page = readFeedPage(data);
    out.push(...page.items);
    if (!page.next) break;
    cursor = page.next;
  }
  return out;
}

/** A PostgREST / Postgres error that means "this function is not in the
 *  database" (the migration not applied yet), not a failed read. Pure. */
export function isMissingFunctionError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "PGRST202" || code === "42883";
}

/** ONE invitation's row for the caller — the lookup a recorded decision is
 *  applied from, authorized in SQL by the caller's own acceptance. Null on a
 *  read error; `"missing"` when the function is not in the database yet;
 *  `{ row: null }` when the caller has no such referral. */
export async function readMyReferralByInvitation(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  invitationId: string,
): Promise<{ row: MyReferralContext | null } | "missing" | null> {
  const { data, error } = await rpcReferralContext(sb, { p_invitation_id: invitationId });
  if (error) return isMissingFunctionError(error) ? "missing" : null;
  const row = readFeedPage(data)
    .items.map((r) => toMyReferralContext(r))
    .find((r) => r?.invitationId === invitationId);
  return { row: row ?? null };
}

/**
 * Stamps one decision APPLIED (`mark_referral_context_applied_v1`) after its
 * write reached the profile. A failed stamp is retried ONCE, immediately
 * (owner 2026-12-01, variant 1, no new SQL): without the stamp, the next read
 * judges the line by `itemNeedsReview`, which compares the person's own words
 * with the profile and does not know a registry trade picked from the chips,
 * so a correction made by picking a trade would be offered again. Only an
 * error is retried; an answer of the function (`not_found`, `invalid_item`)
 * is final. Never throws.
 */
export async function stampReferralItemApplied(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  invitationId: string,
  itemKey: string,
): Promise<"stamped" | "refused" | "missing" | "failed"> {
  let lastCode: string | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { data, error } = await sb.rpc("mark_referral_context_applied_v1", {
        p_invitation_id: invitationId,
        p_item_key: itemKey,
      });
      if (!error) return (data as { outcome?: unknown } | null)?.outcome === "applied" ? "stamped" : "refused";
      if (isMissingFunctionError(error)) return "missing";
      lastCode = (error as { code?: string }).code ?? null;
    } catch {
      lastCode = "exception";
    }
  }
  console.error("[referral-review] applied stamp failed", { code: lastCode });
  return "failed";
}

export const readMyReferralContext = cache(async (): Promise<MyReferralContextRead> => {
  try {
    const supabase = await createClient();
    const rows = await readReferralFeed(supabase);
    if (!rows) return { status: "unavailable" };
    // The profile is read only when there is a referral to judge against it:
    // the home loads this for everyone, and most people have none.
    const snap = rows.length > 0 ? await readMyProfileSnapshot() : null;
    return {
      status: "ok",
      items: rows
        .map((r: unknown) => toMyReferralContext(r, snap))
        .filter((x: MyReferralContext | null): x is MyReferralContext => x !== null),
    };
  } catch {
    return { status: "unavailable" };
  }
});

export type DeclaredProfessionSuggestion = { readonly slug: string | null; readonly label: string | null };

/** Onboarding SUGGESTIONS from a declaration (pure): each trade the person
 *  has not rejected, as the lexicon reads it — a registry slug, else the
 *  words; junk answers and sentences are left out. Deduped, at most 20. */
export function declaredProfessionSuggestions(ctx: MyReferralContext): DeclaredProfessionSuggestion[] {
  const out: DeclaredProfessionSuggestion[] = [];
  const seen = new Set<string>();
  for (const item of ctx.items) {
    if (item.group !== "professions") continue;
    const review = ctx.reviews[item.key];
    if (review?.decision === "rejected") continue;
    // A correction is the person's own words, never read by the lexicon
    // (the same rule as the profile write).
    const effect = itemProfileEffect(item, review?.decision === "corrected" ? review.correction : null);
    if (!effect || (effect.kind !== "profession" && effect.kind !== "own_words")) continue;
    const entries = effect.kind === "profession"
      ? effect.slugs.map((slug) => ({ slug, label: null }))
      : [{ slug: null, label: effect.label }];
    for (const entry of entries) {
      const key = entry.slug ? `s:${entry.slug}` : `l:${selfDeclaredProfessionKey(entry.label ?? "")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
    if (out.length >= 20) break;
  }
  return out;
}

/** The referral's trades, for onboarding to OFFER (never pre-select): the
 *  given invitation's when onboarding knows which one the person came
 *  through (nothing when that one carries no declaration), else the
 *  newest. The given invitation is asked for BY ID (`p_invitation_id`), never
 *  searched in the capped feed (review round 6): a person with more partner
 *  rows than the feed reads would otherwise lose its trades. */
export async function readDeclaredOnboardingProfessions(
  invitationId: string | null = null,
): Promise<readonly DeclaredProfessionSuggestion[]> {
  if (invitationId) {
    try {
      const found = await readMyReferralByInvitation(await createClient(), invitationId);
      return found && found !== "missing" && found.row ? declaredProfessionSuggestions(found.row) : [];
    } catch {
      return [];
    }
  }
  const read = await readMyReferralContext();
  if (read.status !== "ok" || read.items.length === 0) return [];
  return declaredProfessionSuggestions(read.items[0]);
}
