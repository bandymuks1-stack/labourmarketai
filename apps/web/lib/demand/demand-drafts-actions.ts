"use server";

/**
 * Thin server-action wrappers around demand-drafts. Client components
 * import THIS file (so Next.js wires the actions correctly); server
 * components import the raw helpers from `./demand-drafts.ts`.
 */
import "server-only";
import {
  saveDemandDraft as _saveDemandDraft,
  deleteDemandDraft as _deleteDemandDraft,
  DraftOfOtherOrganizationError,
  type BuyerDraftView,
  type DraftType,
  type DemandDraftRow,
} from "./demand-drafts";
import {
  startDemandFromNeedText as _startDemandFromNeedText,
  type StartDemandFromNeedText,
} from "./demand-from-need-text";

export async function saveDemandDraftAction(
  type: DraftType,
  payload: unknown,
  displayedBuyer?: BuyerDraftView,
): Promise<DemandDraftRow | { readonly refused: "other_organization" }> {
  try {
    return await _saveDemandDraft(type, payload, displayedBuyer);
  } catch (e) {
    // The one refusal the person can act on; a thrown message never reaches
    // the browser in production.
    if (e instanceof DraftOfOtherOrganizationError) return { refused: "other_organization" };
    throw e;
  }
}

export async function deleteDemandDraftAction(type: DraftType, id?: string, displayedBuyer?: BuyerDraftView): Promise<void> {
  return _deleteDemandDraft(type, id, displayedBuyer);
}

/**
 * Carry a recognised need into the canonical demand draft, so the employer does
 * not type it a second time. See `demand-from-need-text.ts` for why this is a
 * draft row and not a query parameter.
 */
export async function startDemandFromNeedTextAction(
  rawText: string,
  locale: string,
): Promise<StartDemandFromNeedText> {
  return _startDemandFromNeedText(rawText, locale);
}
