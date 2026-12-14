/**
 * Pure half of the SKL-9 requirement picker: what an assessor can choose as
 * the formal requirement a recognition answers, and the human name of a
 * requirement wherever a recognition is shown.
 *
 * The three closed requirement kinds already have ONE registry each — the
 * `document_types`, `skills` and `professions` tables (slug = key) — and one
 * name file each (`documents.types`, `skillNames`, `professions`). This file
 * joins them; it adds no list of its own. A key the assessor picks is a slug
 * that exists, so a recognition lands on the learner's Living CV under the
 * same name their skills and professions already carry, instead of a
 * hand-typed slug that matches nothing.
 */

export type RequirementKind = "document_type" | "skill" | "profession";

export const REQUIREMENT_KINDS: readonly RequirementKind[] = ["document_type", "skill", "profession"];

export interface RequirementOption {
  /** The registry slug — what `requirement_key` stores. */
  readonly value: string;
  /** The name in the viewer's locale; the slug only when no name exists. */
  readonly label: string;
}

/**
 * Per kind: the choosable options, or `null` when the registry could not be
 * read (never shown as "no options", SEP-7 — the form then keeps the typed key).
 */
export type RequirementCatalogue = Readonly<Record<RequirementKind, readonly RequirementOption[] | null>>;

/** The same key shape `parseRecognitionForm` accepts; an option it would refuse is never offered. */
const SLUG = /^[a-z0-9][a-z0-9_-]{0,79}$/;

export function buildRequirementOptions(
  slugs: readonly (string | null | undefined)[] | null,
  nameOf: (slug: string) => string | null,
  locale: string,
): readonly RequirementOption[] | null {
  if (slugs === null) return null;
  const seen = new Set<string>();
  const out: RequirementOption[] = [];
  for (const raw of slugs) {
    const slug = (raw ?? "").trim();
    if (!SLUG.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ value: slug, label: nameOf(slug) ?? slug });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, locale));
}

/** Case- and accent-insensitive match on the shown name or the slug. */
export function filterRequirementOptions(
  options: readonly RequirementOption[],
  query: string,
  keep?: string,
): readonly RequirementOption[] {
  const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const q = fold(query.trim());
  if (!q) return options;
  return options.filter((o) => o.value === keep || fold(o.label).includes(q) || o.value.includes(q));
}

/**
 * The human name of a recorded requirement. Falls back to the stored key —
 * a recognition recorded before the picker existed is still shown, never hidden.
 */
export function requirementLabel(
  kind: RequirementKind,
  key: string,
  names: Readonly<Record<RequirementKind, (slug: string) => string | null>>,
): string {
  return names[kind](key) ?? key;
}
