/** The element id the work-card editor renders under (`WorkCardEditor`). */
export const WORK_CARD_EDITOR_ID = "work-card-editor-section";

/** The profile block that carries the editor — reachable from any screen. */
export const WORK_CARD_EDITOR_HREF = `/dashboard/profile?tab=details#${WORK_CARD_EDITOR_ID}`;

/** The person's work-history rows in the profile's capability block. */
export const WORK_EXPERIENCE_ID = "work-experience";
export const WORK_EXPERIENCE_HREF = `/dashboard/profile?tab=skills#${WORK_EXPERIENCE_ID}`;

/** Fired by a control that edits a stated fact; `WorkCardEditor` listens and opens. */
export const WORK_CARD_OPEN_EDITOR_EVENT = "work-card:open-editor";
