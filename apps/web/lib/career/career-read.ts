import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { readWorkerCoreRow, readWorkerProfessionRows } from "@/lib/data/worker-core";
import type { DomainCaller } from "@/lib/domain/caller";
import { loadOwnWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import { declaredCatalogueSlugs } from "@/lib/opportunities/worker-subject";
import {
  PUBLIC_DEMAND_LIMIT,
  publicDemandRead,
  type PublicDemandRead,
} from "@/lib/market/public-demand";
import { assembleCareerRead, type CareerRead } from "@/lib/career/career-universe-model";

export type { CareerRead } from "@/lib/career/career-universe-model";

/**
 * Career Universe — server reader. Composes the person's OWN, RLS-scoped reads
 * only: the request-cached work-intelligence model (the one the profile, the
 * Living CV and "work in numbers" read — skills with their evidence tier and
 * the entries that back them), the declared professions, and the same
 * public-demand count the Learning Compass and the institution side read
 * (`count_public_vacancies_by_profession_v1`).
 * No new table, no new RPC, nothing written, nothing about anyone else.
 *
 * UNKNOWN ≠ ZERO: every read here says whether it answered. A failed skills
 * or professions read is `unavailable` — never "0 skills" or "no direction".
 */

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

  const caller: DomainCaller = { supabase, userId: user.id };
  // The three-state row read (request-cached): a failed read and an absent
  // row are both "not readable here" — the page shows this tab only to a
  // person with a worker row.
  const worker = await readWorkerCoreRow(caller);
  if (!worker.ok || !worker.value) return { status: "unavailable" };

  const [wi, professions, demand] = await Promise.all([
    // `null` when any of its reads failed (entries, links, skills).
    loadOwnWorkIntelligence().catch(() => null),
    readWorkerProfessionRows(caller, worker.value.id),
    readPublicDemand(supabase),
  ]);

  return assembleCareerRead({
    wi,
    professionSlugs: professions.ok ? declaredCatalogueSlugs(professions.value) : null,
    demand,
  });
}
