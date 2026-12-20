import type { EntityRef } from "@/lib/world-state/world-state";

/**
 * A CHAT CHIP THAT NAMES ONE IMPORTED PUBLIC AD — it opens the ad in the
 * workspace, not on its public page.
 *
 * Two chat answers list imported ads by name: "what new jobs came up?" (the
 * job-alert matching) and "show my saved jobs" (the saved list). Their chips
 * used to be `link:/jobs/<id>`, so a tap left the workspace for the public
 * page. The ad is a registered entity of the workspace now (`vacancy`, see
 * `lib/world-state/resolvers.ts`), so a tap selects it in World State and the
 * Context Panel shows it, with the address unchanged — the same transition
 * the find-work result's row makes. The original advertisement stays one
 * confirm away inside the panel.
 *
 * THE FALLBACK IS THE OLD BEHAVIOUR, AND ONLY WHERE NOTHING ELSE CAN WORK:
 *  - an id that is not a store row id cannot name an entity, so its chip
 *    stays the public-page link it always was;
 *  - a tap with no World State to write (nothing bound the workspace yet)
 *    opens the public page rather than doing nothing.
 *
 * Pure: no React, no router, no IO. The chat decides what to do with the
 * target; this module only says which one it is.
 */

/** The chip id prefix. Distinct from every other chat chip prefix. */
export const VACANCY_CHIP_PREFIX = "open-vacancy:";

/** A store row id. Anything else cannot name an imported ad. */
const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The chip for one imported ad named in a chat answer. */
export function vacancyChip(
  storeId: string,
  label: string,
): { readonly id: string; readonly label: string } {
  return STORE_ID.test(storeId)
    ? { id: `${VACANCY_CHIP_PREFIX}${storeId}`, label }
    : { id: `link:/jobs/${storeId}`, label };
}

/** What a tap on a vacancy chip does. */
export type VacancyChipTarget =
  /** Select the ad in World State: the Context Panel shows it. */
  | { readonly kind: "open"; readonly ref: EntityRef }
  /** No World State to write: the public page, as before. */
  | { readonly kind: "navigate"; readonly href: string };

/**
 * The target of a tapped chip, or `null` when the chip is not a vacancy chip
 * or its id cannot name a stored ad (then nothing happens — never a guessed
 * page).
 */
export function vacancyChipTarget(
  chipId: string,
  workspaceBound: boolean,
): VacancyChipTarget | null {
  if (!chipId.startsWith(VACANCY_CHIP_PREFIX)) return null;
  const id = chipId.slice(VACANCY_CHIP_PREFIX.length);
  if (!STORE_ID.test(id)) return null;
  return workspaceBound
    ? { kind: "open", ref: { type: "vacancy", id } }
    : { kind: "navigate", href: `/jobs/${id}` };
}
