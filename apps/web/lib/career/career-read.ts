import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { buildOwnWorkerContext } from "@/lib/opportunities/worker-subject";
import {
  PUBLIC_DEMAND_LIMIT,
  publicDemandRead,
  type PublicDemandRead,
} from "@/lib/market/public-demand";
import { buildCareerUniverse, type CareerUniverse } from "@/lib/career/career-universe-model";

/**
 * Career Universe — server reader. Composes the person's OWN, RLS-scoped reads
 * only: the request-cached worker context (skills with their evidence tier,
 * declared professions) and the same public-demand count the Learning Compass
 * and the institution side read (`count_public_vacancies_by_profession_v1`).
 * No new table, no new RPC, nothing written, nothing about anyone else.
 */
export type CareerRead =
  | { readonly status: "ok"; readonly universe: CareerUniverse }
  | { readonly status: "no-worker" }
  | { readonly status: "unavailable" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

/** A failed demand read is `null` (not measured), never an empty list. */
async function readPublicDemand(supabase: SupabaseClient): Promise<PublicDemandRead | null> {
  try {
    const res = await asAny(supabase).rpc("count_public_vacancies_by_profession_v1", {
      p_limit: PUBLIC_DEMAND_LIMIT,
    });
    if (res.error) return null;
    return publicDemandRead(
      (res.data ?? []) as Array<{ profession_slug: string; active_vacancies: number | string }>,
      PUBLIC_DEMAND_LIMIT,
    );
  } catch {
    return null;
  }
}

export async function readCareerUniverse(): Promise<CareerRead> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "unavailable" };

  const [ctx, demand] = await Promise.all([
    buildOwnWorkerContext(supabase, user.id),
    readPublicDemand(supabase),
  ]);
  if (!ctx) return { status: "no-worker" };

  const universe = buildCareerUniverse({
    skills: ctx.subject.skills.map((s) => ({ slug: s.uri, evidence: s.evidence })),
    professionSlugs: ctx.subject.professionSlugs ?? (ctx.subject.professionSlug ? [ctx.subject.professionSlug] : []),
    primaryProfessionSlug: ctx.subject.professionSlug ?? null,
    demand,
  });
  return { status: "ok", universe };
}
