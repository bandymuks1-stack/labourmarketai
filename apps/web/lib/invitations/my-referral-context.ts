import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import {
  declaredContextItems,
  isReviewDecision,
  splitWrittenProfessions,
  type DeclaredContextItem,
  type ReviewDecision,
} from "@/lib/invitations/model";
import {
  itemNeedsReview,
  resolveDeclaredProfession,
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
export type ReviewState = { decision: ReviewDecision; correction: string | null };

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
};

export type MyReferralContextRead =
  | { readonly status: "ok"; readonly items: readonly MyReferralContext[] }
  | { readonly status: "unavailable" };

export function readReviews(raw: unknown): Record<string, ReviewState> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, ReviewState> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = (v as { decision?: unknown; correction?: unknown } | null) ?? null;
    if (d && isReviewDecision(d.decision)) {
      out[k] = { decision: d.decision, correction: typeof d.correction === "string" ? d.correction : null };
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
    if (review && !needs) settled[item.key] = review;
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
  };
}

/** The person's own profile facts the review is judged against. Null when
 *  any read fails — then only undecided items count, nothing is assumed. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readProfileSnapshot(sb: any, profileId: string): Promise<ProfileSnapshot | null> {
  try {
    const { data: worker } = await sb.from("workers").select("id").eq("profile_id", profileId).maybeSingle();
    const workerId = (worker as { id?: unknown } | null)?.id;
    if (typeof workerId !== "string") return null;
    const [profs, langs, claims] = await Promise.all([
      sb.from("worker_professions").select("label, is_primary, professions ( slug )").eq("worker_id", workerId),
      sb.from("worker_languages").select("lang").eq("worker_id", workerId),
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

export const readMyReferralContext = cache(async (): Promise<MyReferralContextRead> => {
  try {
    const supabase = await createClient();
    const [{ data, error }, snap] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any).rpc("list_my_referral_context_v1"),
      readMyProfileSnapshot(),
    ]);
    if (error) return { status: "unavailable" };
    const rows = Array.isArray((data as { items?: unknown } | null)?.items)
      ? (data as { items: unknown[] }).items
      : [];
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
    const words = review?.decision === "corrected" && review.correction ? review.correction : item.label;
    const r = resolveDeclaredProfession(review?.decision === "corrected" ? null : (item.code ?? null), words);
    if (!r) continue;
    const entries = "slugs" in r
      ? r.slugs.map((slug) => ({ slug, label: null }))
      : [{ slug: null, label: r.label }];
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

/** The newest referral's trades, for onboarding to OFFER (never pre-select). */
export async function readDeclaredOnboardingProfessions(): Promise<readonly DeclaredProfessionSuggestion[]> {
  const read = await readMyReferralContext();
  if (read.status !== "ok" || read.items.length === 0) return [];
  return declaredProfessionSuggestions(read.items[0]);
}
