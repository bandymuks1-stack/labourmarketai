import "server-only";

import { cache } from "react";

import { getWorkerCoreRow, getWorkerProfessionRows, getWorkerSkillRows } from "@/lib/data/worker-core";
import { getPublicMarketFacts } from "@/lib/market/public-market-facts-read";
import { workerProfessionSkillIds } from "@/lib/skills";
import { createClient } from "@/lib/supabase/server";

import { deriveFirstValue, FIRST_VALUE_SKILL_TARGET, type FirstValueView } from "./first-value";

/**
 * THE "START HERE" READ for the person's home (`first-value.ts` holds the
 * rules). Every read is an EXISTING one, made under the caller's own session
 * (RLS as the signed-in user; no admin client, no service role):
 *
 *   worker, professions, skills
 *                ← the request-cached readers the rest of the home already
 *                  makes (`getWorkerCoreRow`, `getWorkerProfessionRows`,
 *                  `getWorkerSkillRows`) — no extra query for anybody;
 *   market       ← `getPublicMarketFacts` (exact counts over the browsable
 *                  public ads; the same read the opportunities board's
 *                  market panel makes)
 *   addable      ← the `skills` catalogue for the market's skill slugs,
 *                  clamped by `workerProfessionSkillIds` — the SAME scope
 *                  guard the profile's skill write applies, so a chip offered
 *                  as "add" is one the write will accept.
 *
 * Everybody past the first steps (three or more skills on record) leaves here
 * after the cached reads, before any market or catalogue read. Any failure
 * hides the block; it never takes the region it lives in down.
 */
export interface HomeFirstValue {
  readonly view: FirstValueView;
  /** The person's own worker id (the profile's skill write is addressed by it). */
  readonly workerId: string | null;
}

const HIDDEN: HomeFirstValue = { view: { kind: "hidden" }, workerId: null };

export const loadHomeFirstValue = cache(async (): Promise<HomeFirstValue> => {
  try {
    const worker = await getWorkerCoreRow();
    if (!worker) return HIDDEN;
    const [professionRows, skillRows] = await Promise.all([getWorkerProfessionRows(), getWorkerSkillRows()]);
    // Past the first steps: no further read.
    if (skillRows.length >= FIRST_VALUE_SKILL_TARGET) return HIDDEN;

    const professionSlugs = professionRows
      .map((r) => r.professions?.slug ?? null)
      .filter((s): s is string => typeof s === "string" && s !== "");
    const hasOwnWordsProfession = professionRows.some((r) => !r.professions?.slug && Boolean(r.label));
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

    if (professionSlugs.length === 0) return { view: deriveFirstValue(base), workerId: worker.id };

    const market = await getPublicMarketFacts(professionSlugs[0]);
    if (market.kind !== "ok") return HIDDEN;
    const facts = market.facts;

    const held = new Set(heldSkillSlugs);
    const askedSlugs = facts.topSkills.map((s) => s.key).filter((s) => s !== "" && !held.has(s));
    const addableSkillIds = new Map<string, string>();
    if (askedSlugs.length > 0) {
      const supabase = await createClient();
      const [catalogue, allowed] = await Promise.all([
        supabase.from("skills").select("id, slug").in("slug", askedSlugs),
        workerProfessionSkillIds(supabase, worker.id),
      ]);
      // A catalogue that could not be read would turn every addable skill
      // into a plain "asked" one: say nothing rather than mislabel.
      if (catalogue.error || !Array.isArray(catalogue.data)) return HIDDEN;
      for (const row of catalogue.data as { id: string; slug: string }[]) {
        if (allowed.has(row.id)) addableSkillIds.set(row.slug, row.id);
      }
    }

    return { view: deriveFirstValue({ ...base, facts, addableSkillIds }), workerId: worker.id };
  } catch {
    return HIDDEN;
  }
});
