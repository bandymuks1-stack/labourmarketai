import { foldText } from "@/lib/structuring/normalize";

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

/**
 * How many rows of one registry the picker reads. One more is asked for, so a
 * registry that outgrows the list is said out loud instead of silently cut.
 */
export const REQUIREMENT_READ_LIMIT = 1000;

/** Per kind: `true` when the registry held more rows than the picker shows. */
export type RequirementTruncation = Readonly<Record<RequirementKind, boolean>>;

/**
 * Cuts a registry read (asked for `limit + 1` rows) to `limit` and says
 * whether anything was left out. An unreadable read stays `null`.
 */
export function capRequirementRows<T>(
  rows: readonly T[] | null,
  limit: number = REQUIREMENT_READ_LIMIT,
): { readonly rows: readonly T[] | null; readonly truncated: boolean } {
  if (rows === null) return { rows: null, truncated: false };
  return rows.length > limit ? { rows: rows.slice(0, limit), truncated: true } : { rows, truncated: false };
}

/**
 * Whether the key is chosen from the list or typed by hand. The list is the
 * main path; the key is typed when there is no list for the kind, and when a
 * key that is already recorded (an older, free-typed or deactivated one) is
 * not in it — that key is shown and kept, never dropped.
 */
export function requirementKeyMode(
  options: readonly RequirementOption[] | null,
  currentKey: string,
): "pick" | "manual" {
  if (!options || options.length === 0) return "manual";
  const key = currentKey.trim();
  if (key && !options.some((o) => o.value === key)) return "manual";
  return "pick";
}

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
  const q = foldText(query.trim());
  if (!q) return options;
  return options.filter((o) => o.value === keep || foldText(o.label).includes(q) || o.value.includes(q));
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
