/**
 * THE WORD FOR A ROSTER LINK'S STATUS — one rule, two surfaces.
 *
 * The organization's team list (`company-workers-section.tsx`) prints a word
 * beside a person whose link is not active, and the Context Panel's person
 * view states the same fact. Both call this, so a link the team list calls
 * "ended" is never presented anywhere else as a current team member.
 *
 * An unknown stored value falls back to the stored word itself, exactly as the
 * team list always did. Pure: no React, no IO.
 */

export interface RosterStatusWordLabels {
  readonly statusWordActive: string;
  readonly statusWordPending: string;
  readonly statusWordAccepted: string;
  readonly statusWordCancelled: string;
  readonly statusWordExpired: string;
  readonly statusWordEnded: string;
}

/** Human word for a stored link/invitation status. */
export function rosterStatusWord(labels: RosterStatusWordLabels, status: string): string {
  switch (status) {
    case "active":
      return labels.statusWordActive;
    case "pending":
      return labels.statusWordPending;
    case "accepted":
      return labels.statusWordAccepted;
    case "cancelled":
      return labels.statusWordCancelled;
    case "expired":
      return labels.statusWordExpired;
    case "ended":
    case "inactive":
      return labels.statusWordEnded;
    default:
      return status;
  }
}
