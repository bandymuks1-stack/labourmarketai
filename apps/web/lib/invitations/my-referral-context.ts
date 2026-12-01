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

/**
 * WHAT PARTNERS DECLARED ABOUT ME — the signed-in person's own read of their
 * partner referrals (`list_my_referral_context_v1`, migration 20261201090000),
 * without the invitation link. The same disclosure `get_invitation_preview_v2`
 * makes to the token holder who accepted, plus a still-pending referral
 * addressed to the person's VERIFIED e-mail (onboarding pre-fill).
 *
 * Request-cached: the home, the profile and onboarding read it once.
 */
export type MyReferralContext = {
  readonly invitationId: string;
  readonly sourceSlug: string;
  readonly state: "accepted" | "pending";
  readonly declared: unknown;
  readonly items: readonly DeclaredContextItem[];
  /** The free text without the trade lines that became items. */
  readonly freeText: string | null;
  readonly reviews: Readonly<Record<string, { decision: ReviewDecision; correction: string | null }>>;
  /** Items the person has not decided yet (accepted referrals only). */
  readonly undecided: number;
};

export type MyReferralContextRead =
  | { readonly status: "ok"; readonly items: readonly MyReferralContext[] }
  | { readonly status: "unavailable" };

/**
 * Before this instant a confirmation was RECORDED but never written to the
 * profile (the review wrote nothing until Nonstop referral P2). Such a
 * confirmation of a trade, skill or language is offered to the person AGAIN —
 * their earlier answer is not applied on their behalf (owner: no automatic
 * change to existing profiles), and confirming again writes it. A rejection
 * stands as given. Set to the P2 merge day; a later confirmation is never
 * re-asked.
 */
export const REFERRAL_PROFILE_WRITES_SINCE = "2026-12-01T00:00:00.000Z";

const PROFILE_GROUPS = ["professions:", "written_professions:", "skills:", "languages:"];

/** Whether a stored decision must be asked again (see above). Pure. */
export function decisionNeedsReconfirmation(key: string, decision: unknown, at: unknown): boolean {
  if (decision !== "accepted" && decision !== "corrected") return false;
  if (!PROFILE_GROUPS.some((g) => key.startsWith(g))) return false;
  const t = typeof at === "string" ? Date.parse(at) : NaN;
  // No time on record: the decision predates P2 by construction.
  return !Number.isFinite(t) || t < Date.parse(REFERRAL_PROFILE_WRITES_SINCE);
}

function readReviews(raw: unknown): MyReferralContext["reviews"] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, { decision: ReviewDecision; correction: string | null }> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = (v as { decision?: unknown; correction?: unknown; at?: unknown } | null) ?? null;
    if (d && isReviewDecision(d.decision) && !decisionNeedsReconfirmation(k, d.decision, d.at)) {
      out[k] = {
        decision: d.decision,
        correction: typeof d.correction === "string" ? d.correction : null,
      };
    }
  }
  return out;
}

export function toMyReferralContext(row: unknown): MyReferralContext | null {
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
  return {
    invitationId: r.invitation_id,
    sourceSlug: r.external_source_slug,
    state,
    declared: r.declared_context,
    items,
    freeText: splitWrittenProfessions(free).rest,
    reviews,
    undecided: state === "accepted" ? items.filter((i) => !reviews[i.key]).length : 0,
  };
}

export const readMyReferralContext = cache(async (): Promise<MyReferralContextRead> => {
  try {
    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("list_my_referral_context_v1");
    if (error) return { status: "unavailable" };
    const rows = Array.isArray((data as { items?: unknown } | null)?.items)
      ? ((data as { items: unknown[] }).items)
      : [];
    return {
      status: "ok",
      items: rows.map(toMyReferralContext).filter((x): x is MyReferralContext => x !== null),
    };
  } catch {
    return { status: "unavailable" };
  }
});

/**
 * ONBOARDING PRE-FILL (Nonstop referral P2): the trades a partner declared,
 * as the entries the onboarding profession field holds — a registry slug when
 * the code is one (directly or through `profession_aliases`), otherwise the
 * words as declared. A DEFAULT the person sees, edits and submits; nothing is
 * stored until they finish onboarding. A rejected line is never offered.
 */
export async function readDeclaredOnboardingProfessions(): Promise<
  readonly { slug: string | null; label: string | null }[]
> {
  const read = await readMyReferralContext();
  if (read.status !== "ok" || read.items.length === 0) return [];
  const ref = read.items[0];
  const items = ref.items.filter(
    (i) => i.group === "professions" && ref.reviews[i.key]?.decision !== "rejected",
  );
  if (items.length === 0) return [];
  try {
    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb = supabase as any;
    const codes = [...new Set(items.map((i) => i.code).filter((c): c is string => !!c))];
    const [direct, aliases] = await Promise.all([
      codes.length ? sb.from("professions").select("slug").in("slug", codes).eq("is_active", true) : { data: [] },
      codes.length
        ? sb
            .from("profession_aliases")
            .select("alias, label, professions ( slug )")
            .eq("source_slug", ref.sourceSlug)
            .in("alias", codes)
        : { data: [] },
    ]);
    const registry = new Set(((direct?.data ?? []) as { slug: string }[]).map((r) => r.slug));
    const aliasBy = new Map(
      ((aliases?.error ? [] : aliases?.data ?? []) as {
        alias: string;
        label: string | null;
        professions: { slug?: string } | null;
      }[]).map((r) => [r.alias, r] as const),
    );
    const out: { slug: string | null; label: string | null }[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const corrected = ref.reviews[item.key]?.decision === "corrected" ? ref.reviews[item.key]?.correction : null;
      let entry: { slug: string | null; label: string | null } | null = null;
      if (corrected) entry = { slug: null, label: corrected };
      else if (item.code && registry.has(item.code)) entry = { slug: item.code, label: null };
      else if (item.code && aliasBy.get(item.code)?.professions?.slug)
        entry = { slug: aliasBy.get(item.code)!.professions!.slug!, label: null };
      else if (item.code && aliasBy.get(item.code)?.label) entry = { slug: null, label: aliasBy.get(item.code)!.label };
      else if (item.label !== item.code) entry = { slug: null, label: item.label };
      if (!entry) continue;
      const key = entry.slug ? `s:${entry.slug}` : `l:${(entry.label ?? "").trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
      if (out.length >= 20) break;
    }
    return out;
  } catch {
    return [];
  }
}
