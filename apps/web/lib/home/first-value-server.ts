import "server-only";

import { cache } from "react";

import { getWorkerCoreRow, readWorkerProfessionRows } from "@/lib/data/worker-core";
import { getPublicMarketFacts } from "@/lib/market/public-market-facts-read";
import { workerProfessionSkillIds } from "@/lib/skills";
import { createClient } from "@/lib/supabase/server";

import { deriveFirstValue, FIRST_VALUE_SKILL_TARGET, type FirstValueView } from "./first-value";

/**
 * THE "START HERE" READ for the person's home (`first-value.ts` holds the
 * rules). Every read is an EXISTING one, made under the caller's own session
 * (RLS as the signed-in user; no admin client, no service role):
 *
 *   professions  ← `readWorkerProfessionRows` (the canonical own read)
 *   skills       ← the person's own `worker_skills` ids + catalogue slugs
 *   market       ← `getPublicMarketFacts` (exact counts over the browsable
 *                  public ads; the same read the opportunities board's
 *                  market panel makes)
 *   addable      ← the `skills` catalogue for the market's skill slugs,
 *                  clamped by `workerProfessionSkillIds` — the SAME scope
 *                  guard the profile's skill write applies, so a chip offered
 *                  as "add" is one the write will accept.
 *
 * The market is read only when the block will show it (a person with a trade
 * and fewer than `FIRST_VALUE_SKILL_TARGET` skills). Any failure hides the
 * block; it never takes the region it lives in down.
 */
export interface HomeFirstValue {
  readonly view: FirstValueView;
  /** The person's own worker id (the profile's skill write is addressed by it). */
  readonly workerId: string | null;
  /** Every skill id on the person's record — the write replaces the set. */
  readonly heldSkillIds: readonly string[];
}

const HIDDEN: HomeFirstValue = { view: { kind: "hidden" }, workerId: null, heldSkillIds: [] };

type SkillRow = { skill_id: string | null; skills: { slug: string | null } | null };

export const loadHomeFirstValue = cache(async (): Promise<HomeFirstValue> => {
  try {
    const worker = await getWorkerCoreRow();
    if (!worker) return HIDDEN;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return HIDDEN;

    const [professionRead, skillRead] = await Promise.all([
      readWorkerProfessionRows({ supabase, userId: user.id }, worker.id),
      supabase.from("worker_skills").select("skill_id, skills(slug)").eq("worker_id", worker.id),
    ]);
    if (!professionRead.ok || skillRead.error || !Array.isArray(skillRead.data)) return HIDDEN;

    const professionRows = professionRead.value;
    const professionSlugs = professionRows
      .map((r) => r.professions?.slug ?? null)
      .filter((s): s is string => typeof s === "string" && s !== "");
    const hasOwnWordsProfession = professionRows.some((r) => !r.professions?.slug && Boolean(r.label));

    const skillRows = skillRead.data as unknown as SkillRow[];
    const heldSkillIds = [...new Set(skillRows.map((r) => r.skill_id).filter((id): id is string => Boolean(id)))];
    const heldSkillSlugs = skillRows
      .map((r) => r.skills?.slug ?? null)
      .filter((s): s is string => typeof s === "string" && s !== "");

    const base = {
      hasWorker: true,
      readsOk: true,
      professionSlugs,
      hasOwnWordsProfession,
      heldSkillSlugs,
      heldSkillCount: skillRows.length,
      facts: null,
      addableSkillIds: new Map<string, string>(),
    } as const;

    // No market read for a person past the first steps or without a trade.
    if (skillRows.length >= FIRST_VALUE_SKILL_TARGET || professionSlugs.length === 0) {
      return { view: deriveFirstValue(base), workerId: worker.id, heldSkillIds };
    }

    const market = await getPublicMarketFacts(professionSlugs[0]);
    if (market.kind !== "ok") return HIDDEN;
    const facts = market.facts;

    const held = new Set(heldSkillSlugs);
    const askedSlugs = facts.topSkills.map((s) => s.key).filter((s) => s !== "" && !held.has(s));
    const addableSkillIds = new Map<string, string>();
    if (askedSlugs.length > 0) {
      const [catalogue, allowed] = await Promise.all([
        supabase.from("skills").select("id, slug").in("slug", askedSlugs),
        workerProfessionSkillIds(supabase, worker.id),
      ]);
      for (const row of (catalogue.data ?? []) as { id: string; slug: string }[]) {
        if (allowed.has(row.id)) addableSkillIds.set(row.slug, row.id);
      }
    }

    return {
      view: deriveFirstValue({ ...base, facts, addableSkillIds }),
      workerId: worker.id,
      heldSkillIds,
    };
  } catch {
    return HIDDEN;
  }
});
