import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { createClient } from "@/lib/supabase/server";

import {
  buildRequirementOptions,
  capRequirementRows,
  REQUIREMENT_READ_LIMIT,
  type RequirementCatalogue,
  type RequirementKind,
  type RequirementTruncation,
} from "./recognition-requirements-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

// One row more than is shown, so a registry that outgrows the list is noticed.
const READ_LIMIT = REQUIREMENT_READ_LIMIT + 1;

/**
 * The slug → name resolvers for the three requirement kinds, from the name
 * files the rest of the product already uses (documents page, Living CV,
 * training register). `null` = no name in this locale.
 */
export async function requirementNameResolvers(): Promise<
  Readonly<Record<RequirementKind, (slug: string) => string | null>>
> {
  const [tDoc, tSkill, tProf] = await Promise.all([
    getTranslations("documents.types"),
    getTranslations("skillNames"),
    getTranslations("professions"),
  ]);
  return {
    document_type: (s) => (tDoc.has(s as never) ? tDoc(s as never) : null),
    skill: (s) => (tSkill.has(s as never) ? tSkill(s as never) : null),
    profession: (s) => (tProf.has(s as never) ? tProf(s as never) : null),
  };
}

/**
 * SKL-9 picker catalogue: the active rows of the three existing registries,
 * read under the viewer's own RLS (all three are public reference data). No
 * new table, no new list. A failed read of one registry is `null` for that
 * kind only — the form keeps the typed key for it instead of pretending the
 * registry is empty. A registry longer than the list is flagged per kind
 * (`truncated`), so the form can say so and point to manual entry.
 */
export async function readRequirementCatalogue(
  locale: string,
): Promise<{ readonly catalogue: RequirementCatalogue; readonly truncated: RequirementTruncation }> {
  const supabase = asAny(await createClient());
  const rowsOf = (res: { data: unknown; error: unknown }) =>
    capRequirementRows(
      res.error || !Array.isArray(res.data) ? null : (res.data as Array<{ slug: string | null }>).map((r) => r.slug ?? ""),
    );
  const [docs, skills, profs, names] = await Promise.all([
    supabase
      .from("document_types")
      .select("slug")
      .eq("is_active", true)
      .neq("category", "organization")
      .order("slug")
      .limit(READ_LIMIT),
    supabase.from("skills").select("slug").eq("is_active", true).order("slug").limit(READ_LIMIT),
    supabase.from("professions").select("slug").eq("is_active", true).order("slug").limit(READ_LIMIT),
    requirementNameResolvers(),
  ]);
  const d = rowsOf(docs);
  const s = rowsOf(skills);
  const p = rowsOf(profs);
  return {
    catalogue: {
      document_type: buildRequirementOptions(d.rows, names.document_type, locale),
      skill: buildRequirementOptions(s.rows, names.skill, locale),
      profession: buildRequirementOptions(p.rows, names.profession, locale),
    },
    truncated: { document_type: d.truncated, skill: s.truncated, profession: p.truncated },
  };
}
