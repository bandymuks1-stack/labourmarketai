import type { NeedsAudience } from "@/lib/company/agency-capability";

/**
 * The entry doors of /dashboard/company/needs (OI-195, owner 2026-12-09).
 *
 * One organization may publish its own need (workers or a subcontractor),
 * offer its own capacity, and answer other organizations' open needs — at the
 * same time. The page therefore shows every side the organization has, side
 * by side, instead of an either/or switch:
 *
 *   - `need` / `offer`: the two intakes, shown as doors only when the
 *     organization has BOTH sides (with one side the intake below already is
 *     that side). Each keeps the `?audience=` deep link every other surface
 *     and test already uses; `active` marks the intake the page opened.
 *   - `board`: the open-needs board ("What we offer", the live
 *     `list_open_needs_for_offer_v2` form), for anyone the web lets offer the
 *     organization there (the same authority that page checks).
 *
 * Pure: the page decides `sides` / `primary` with `resolveNeedsSides` and the
 * board authority with `projectOrganizationAuthority`; this only lays out the
 * doors.
 */
export type NeedsPageDoor = {
  readonly key: NeedsAudience | "board";
  readonly href: string;
  readonly active: boolean;
};

export const NEEDS_SIDE_HREF: Readonly<Record<NeedsAudience, string>> = {
  need: "/dashboard/company/needs?audience=need#demand-intake",
  offer: "/dashboard/company/needs?audience=offer#demand-intake",
};

/** The organization's open-needs board on "What we offer". `board=1` marks
 *  the destination as the organization's (`isOrganizationScopedDestination`),
 *  so `keepWorkspaceParam` / `workspaceHref` bind it to the organization the
 *  door was rendered for (PR #4077). */
export const OPEN_NEEDS_BOARD_HREF = "/dashboard/services?board=1#open-needs";

export function needsPageDoors(input: {
  readonly sides: readonly NeedsAudience[];
  readonly primary: NeedsAudience;
  readonly canOfferOnBoard: boolean;
}): readonly NeedsPageDoor[] {
  const doors: NeedsPageDoor[] = [];
  if (input.sides.length > 1) {
    for (const side of input.sides) {
      doors.push({ key: side, href: NEEDS_SIDE_HREF[side], active: side === input.primary });
    }
  }
  if (input.canOfferOnBoard) doors.push({ key: "board", href: OPEN_NEEDS_BOARD_HREF, active: false });
  return doors;
}
