import { gatedLanguage } from "@/lib/structuring/sentence-language";

/**
 * IS THIS NAME ONE OF THE CALLER'S OWN WORKSPACES? Pure: no server-only
 * import, no IO, no env.
 *
 * Extracted from `startSwitchContext` in `conversation-chat.tsx`, unchanged in
 * behaviour, so that the two places that need to recognise an organisation by
 * name — "perjunk į Nonstop Group" (an explicit switch) and a bare
 * "Nonstop Group" (slice A: a name typed on its own) — cannot drift into two
 * different opinions about the same word.
 *
 * It resolves ONLY against the workspaces the caller already holds, which the
 * session has already read under their own RLS. It performs no lookup of its
 * own, and it never matches a company the person has no relationship with:
 * a name this returns nothing for is simply a name we do not recognise, which
 * is a question to ask, not a thing to create.
 */

export interface WorkspaceLike {
  readonly id: string;
  readonly name: string;
  readonly kind: "personal" | "organization";
}

/**
 * Candidate workspaces whose name appears in `text`.
 *
 * Full-name inclusion first; only if that finds nothing, a single name token
 * of four characters or more. Real entity names only — the four-character
 * floor is what keeps a workspace called "Hall A" or "A B" from matching every
 * sentence containing "a".
 *
 * Returns EVERY candidate. One is a resolution; several are an ambiguity the
 * caller must ask about; none is an unknown name. The caller decides — this
 * never picks for them.
 */
/**
 * Does the sentence ask for the PERSONAL space ("grįžk į asmeninį", "switch
 * to personal", "växla till privat")? Stems, matched on the folded sentence.
 * Lived inline in the chat component; sv ("personlig", "privat") joined
 * 2026-11-12 — "Byt till mitt personliga konto" routed to `switch-context`
 * and then asked which space, having just been told.
 */
const PERSONAL_SPACE_HINTS = ["asmenin", "personal", "личн", "persoonlijk", "personlich"] as const;
/** sv "personlig", "privat" — counted in a Swedish sentence only: "Privat Bau"
 *  is a German company name, not a request (review finding 11). */
const SV_PERSONAL_SPACE_HINTS = ["personlig", "privat"] as const;
/** da "personlig", "privat" — the same words, a Danish sentence only. */
const OWN_PERSONAL_SPACE_HINTS = { sv: SV_PERSONAL_SPACE_HINTS, da: SV_PERSONAL_SPACE_HINTS } as const;

export function asksForPersonalWorkspace(
  text: string,
  fold: (s: string) => string,
  /**
   * The person's organization names. A hint INSIDE a named organization is
   * that organization's name, not a request: Swedish "personal" means staff,
   * so "Byt till Nordisk Personal AB" must never land in the personal space.
   */
  organizationNames: readonly string[] = [],
): boolean {
  let folded = fold(text ?? "");
  // The Swedish reading — the organization-name rule and the Swedish hints —
  // applies to a Swedish or Danish sentence only; every other sentence is read exactly
  // as the chat read it before Swedish was activated.
  const language = gatedLanguage(text);
  if (!language) return PERSONAL_SPACE_HINTS.some((hint) => folded.includes(hint));
  for (const name of organizationNames) {
    const n = fold(name).trim();
    if (n.length >= 3) folded = folded.split(n).join(" ");
  }
  return [...PERSONAL_SPACE_HINTS, ...OWN_PERSONAL_SPACE_HINTS[language]].some((hint) => folded.includes(hint));
}

export function matchWorkspacesByName<T extends WorkspaceLike>(
  workspaces: readonly T[],
  text: string,
  fold: (s: string) => string,
): T[] {
  const folded = fold(text);
  const organizations = workspaces.filter(
    (w) => w.kind === "organization" && w.name.trim() !== "",
  );
  const byFullName = organizations.filter((w) => {
    const name = fold(w.name).trim();
    return name.length >= 3 && folded.includes(name);
  });
  if (byFullName.length > 0) return byFullName;
  return organizations.filter((w) =>
    fold(w.name)
      .split(/\s+/)
      .some((token) => token.length >= 4 && folded.includes(token)),
  );
}
