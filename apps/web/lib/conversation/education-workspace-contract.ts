/**
 * Education chat-workspace contract — the PURE half of
 * `education-workspace.ts` (owner contract 2026-09-04 §15). A `"use server"`
 * module may export only async functions, so the result shape and the
 * display cap live here (same split as `agency-workspace-contract.ts`).
 */
export const EDUCATION_CHAT_LIST_LIMIT = 6;

/** The institution's programmes section (its chat chip, bound by the server). */
export const EDUCATION_PROGRAMMES_PATH = "/dashboard/company/education?view=programs#institution-programs-title";
/** The organization hub, where its capabilities are declared. */
export const EDUCATION_CAPABILITIES_PATH = "/dashboard/company";

export interface EducationChatCohort {
  readonly id: string;
  readonly name: string;
  /** null = the caller may not see membership (not an internal decider) — unknown, never 0. */
  readonly memberCount: number | null;
}

export interface EducationChatProgramme {
  readonly id: string;
  readonly name: string;
  readonly demandCount: number | null;
  readonly cohorts: readonly EducationChatCohort[];
}

export interface EducationChatLearner {
  readonly profileId: string;
  readonly label: string;
}

/**
 * A LINK KEEPS THE WORKSPACE IT WAS MADE IN (PR #4014 round 7): every kind
 * that knows its organization carries the chip href the SERVER bound to it
 * (`workspaceHref(..., organizationId)`), so the chat never binds at click
 * time and a switch in another tab is answered by the destination's gate.
 */
export type EducationWorkspaceChatResult =
  | { readonly kind: "no-company" }
  | { readonly kind: "not-institution"; readonly capabilitiesHref: string }
  | { readonly kind: "unavailable"; readonly programmesHref: string }
  | {
      readonly kind: "ok";
      readonly organizationId: string;
      readonly programmesHref: string;
      readonly programmes: readonly EducationChatProgramme[];
      readonly assignable: readonly EducationChatLearner[];
      /** false: membership is not available to this caller's role (J-12); assignable is then empty. */
      readonly membersVisible: boolean;
    };
