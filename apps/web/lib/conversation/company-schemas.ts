import { z } from "zod";

import { OPPORTUNITY_TYPES } from "@/lib/demand/structured-demand-v2";
import { OVERRIDE_REASON_CODES } from "@/lib/projects/override-receipt-model";
import { PROJECT_CITY_MAX, PROJECT_TITLE_MAX, PROJECT_TITLE_MIN } from "@/lib/projects/project-title-limits";
import {
  companyConfirmOfferTermsSchema,
  companyNameOfferCrewSchema,
  companyStartOfferWorkSchema,
  companyWithdrawTeamOfferSchema,
  companyOfferOrganizationSchema,
  companyProposeOfferTermsSchema,
} from "@/lib/conversation/organization-offer-schemas";

/**
 * Zod input schemas for the executable EMPLOYER-side conversation actions
 * (company.* + agency.* — PR-E). Same contract as `worker-schemas.ts`: every
 * dispatched write is validated against one of these server-side BEFORE the
 * canonical handler runs, so an LLM-proposed or hand-crafted payload can never
 * reach a server action with an unexpected shape. Kept isomorphic (no
 * server-only import) so both the dispatcher and the UI can share them.
 *
 * These schemas are SHAPE gates only — the closed-set business validation
 * (work-type slugs, market countries, accommodation enums, invite-email rules,
 * shortlist reason requirements, RLS ownership…) stays in the canonical
 * lib/demand / lib/scouting / lib/booking / lib/agency layer, which remains
 * the single authority. Nothing here is a second copy of that logic.
 */

const uuid = z.string().uuid();

/**
 * THE FOUR CASES (OI-194, owner 2026-12-09), said the same way to people and
 * to AI agents. Each maps to an EXISTING mechanism:
 *   1. looking for workers      → demand, intent hire_workers + a worker type
 *   2. looking for a subcontractor → demand, intent hire_workers + subcontract /
 *      service_request (still a NEED: kind company_request)
 *   3. offering own people/teams → demand intake, intent partner (agency_offer),
 *      no opportunityType (refused as intent_direction_conflict)
 *   4. offering subcontracting services → service_offering_create
 */
export const DEMAND_INTENT_DESCRIPTION =
  "Direction of the row. hire_workers (default) = this organization NEEDS people, a team or a " +
  "subcontractor: looking for workers, or looking for a subcontractor. Stored as demand and shown on worker, agency and subcontractor boards. " +
  "partner = this organization OFFERS its own people or teams (workforce supply). Stored as an offer and " +
  "shown to other employers as available workforce; opportunityType must not be set with it " +
  "(refused as intent_direction_conflict). partner never means \"looking for a partner\". " +
  "To offer subcontracting services, use service_offering_create, not this tool.";

export const DEMAND_OPPORTUNITY_TYPE_DESCRIPTION =
  "What kind of NEED this is; only with intent hire_workers. Looking for workers: employment, " +
  "temporary_assignment, project_work, internship or apprenticeship. Looking for a subcontractor: " +
  "subcontract or service_request (still a need). Omit it when the person did not state it; it is never " +
  "inferred. With intent partner it is refused (intent_direction_conflict).";
const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * Create a demand on the ONE canonical structured-demand intake
 * (`customer_requests`, doctrine §17) via the existing draft/submit chain:
 *   - mode "submit" → `submitDemandRequestAction` (status becomes 'submitted')
 *   - mode "draft"  → `saveDemandDraftAction`     (status becomes 'draft')
 * A draft is only defined for the company_request kind (the agency-offer
 * wizard has its own payload shape), so mode "draft" requires the
 * hire_workers intent. `description` is REQUIRED — an empty need is never
 * persisted (§7), mirroring the canonical action's own guard.
 */
/** The demand fields WITHOUT the web-chat `mode` switch — exported so the
 *  capability layer can reuse the exact shape (its draft is a token preview,
 *  not a persisted `customer_requests` draft row; see registry). Consumers
 *  use `.safeExtend()` so the declared date-range check stays intact. */
export const companyCreateDemandFields = z.object({
  /** The DIRECTION of the row (OI-194) — `partner` is NOT "looking for a
   *  partner": it maps to the agency_offer kind (supply). The wording is
   *  pinned by lib/guards/demand-direction-four-cases.test.ts. */
  intent: z
    .enum(["hire_workers", "partner"])
    .default("hire_workers")
    .describe(DEMAND_INTENT_DESCRIPTION),
  description: z.string().trim().min(3).max(4000),
  role: z.string().trim().max(120).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  skills: z.string().trim().max(4000).nullable().optional(),
  urgency: z.enum(["flexible", "this_week", "urgent"]).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  /** Work-type slug — validated against the shared taxonomy canonically. */
  workType: z.string().trim().max(64).nullable().optional(),
  /** An ISO-3166 alpha-2 code, or a country name in any supported language
   *  ("Sweden", "Švedija") — resolved to the code by `resolveCountryCode`
   *  before anything is drafted or hashed (the phone and MCP clients type
   *  names; the web forms already send codes). */
  country: z.string().trim().min(2).max(80).nullable().optional(),
  teamSize: z.number().int().min(1).max(100000).nullable().optional(),
  accommodation: z
    .enum(["provided_free", "provided_paid", "provided_deducted", "not_provided"])
    .nullable()
    .optional(),
  transport: z
    .enum(["provided", "compensated", "not_provided", "unknown"])
    .nullable()
    .optional(),
  /** DECLARED opportunity type (closed set shared with the structured demand
   *  cluster) — internship / apprenticeship / temporary assignment … Never
   *  inferred from the description; absent = the employer stated none. */
  opportunityType: z.enum(OPPORTUNITY_TYPES).nullable().optional().describe(DEMAND_OPPORTUNITY_TYPE_DESCRIPTION),
  /** Stated start day (ISO) → `structured_v2.time.start_earliest`. */
  startDate: z.iso.date()
    .nullable()
    .optional(),
  /** Stated end day (ISO) → `structured_v2.time.end_date`. */
  endDate: z.iso.date()
    .nullable()
    .optional(),
  /** Teams of a stated size → `structured_v2.team` (only while
   *  `teamSize` = teamCount × perTeamSize; the canonical submit checks). */
  teamCount: z.number().int().min(1).max(100).nullable().optional(),
  perTeamSize: z.number().int().min(1).max(100).nullable().optional(),
}).refine(
  // Refuse before preview/confirm: the canonical sanitizer drops a reversed
  // range, which would otherwise silently discard the confirmed facts.
  ({ startDate, endDate }) => !startDate || !endDate || startDate <= endDate,
  { path: ["endDate"] },
);

/**
 * The web chat's demand input: THE SAME base fields (one schema, so the chat
 * and MCP can no longer drift apart — duplication audit AI-2), plus the chat's
 * `mode` switch. The chat forms send ISO codes, so its country stays exactly
 * two letters; MCP and the phone also accept a country name, resolved later.
 */
export const companyCreateDemandSchema = companyCreateDemandFields
  .safeExtend({
    mode: z.enum(["draft", "submit"]).default("submit"),
    country: z.string().trim().length(2).nullable().optional(),
  })
  .refine((v) => v.mode !== "draft" || v.intent === "hire_workers", {
    message: "drafts exist only for the hire_workers intent",
    path: ["mode"],
  });

/** §19 explicit human act: confirm the offline-recognized skill set on the
 *  company's OWN demand (canonical: `confirmRecognizedNeedAction`). */
export const companyConfirmNeedSchema = z.object({ requestId: uuid });

/** Close the company's own demand (canonical: `closeDemandAction`). */
export const companyCloseDemandSchema = z.object({ requestId: uuid });

/** Reopen a previously closed demand (canonical: `reopenDemandAction`). */
export const companyReopenDemandSchema = z.object({ requestId: uuid });

export const companyShortlistCandidateSchema = z.object({
  requestId: uuid,
  workerId: uuid,
  status: z.enum(["saved", "interested", "not_fit", "reviewed"]),
  /** Optional internal note; `undefined` preserves the stored one (extension B).
   *  The `not_fit`-requires-reason rule stays server-side in lib/scouting. */
  note: z.string().trim().max(500).nullable().optional(),
});

export const companyContactWorkerSchema = z.object({
  requestId: uuid,
  workerId: uuid,
});

export const companyProposeBookingSchema = z.object({
  requestId: uuid,
  workerId: uuid,
  startDate: isoDate.nullable().optional(),
  expectedEndDate: isoDate.nullable().optional(),
  locationCountry: z.string().trim().length(2).nullable().optional(),
  role: z.string().trim().max(120).nullable().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
});

export const companyAssignWorkerSchema = z.object({
  projectId: uuid,
  workerProfileId: uuid,
});

/** J-TIME-FREEDOM: the manager KEEPS an assignment knowing a calendar clash.
 *  The closed reason code is the ONLY context a model or client can supply; the
 *  collisions are NEVER an input — they are recomputed server-side. */
export const companyKeepAssignmentSchema = z.object({
  projectId: uuid,
  workerProfileId: uuid,
  reasonCode: z.enum(OVERRIDE_REASON_CODES).optional(),
});

/** §11 what-if MOVE: the person leaves project X for project Y. Both ids are
 *  re-checked by the two canonical RPCs (assign, end); X ≠ Y here. */
export const companyMoveWorkerSchema = z
  .object({
    workerProfileId: uuid,
    fromProjectId: uuid,
    toProjectId: uuid,
  })
  .refine((v) => v.fromProjectId !== v.toProjectId, { message: "same project" });

export const agencyInviteClientSchema = z.object({
  /** Optional since 2026-09-04: the chat never knows the company id — the
   *  executor resolves the ACTIVE workspace's company (M-P0-3, the same
   *  resolver every employer write uses). A supplied id is still re-checked
   *  by the RPC (`owns_company` + `company_acts_as_agency`). */
  agencyCompanyId: uuid.optional(),
  /** Shape gate only — the canonical `validateInviteEmail` stays authoritative. */
  email: z.string().trim().email().max(254),
});

/** Roster invitation by e-mail (company or agency; the active workspace's
 *  company is resolved server-side). */
export const companyInviteWorkerSchema = z.object({
  email: z.string().trim().email().max(254),
  note: z.string().trim().max(500).nullable().optional(),
});

// ── EDUCATION (owner contract 2026-09-04 §15) ───────────────────────────────
// The institution's commands existed only as page forms; these are the SAME
// server actions (`lib/education/program-actions.ts`, the invitation layer)
// reached by sentence through the ONE dispatcher. Closed-set validation
// (profession / education-type slugs, manager authority, capability) stays
// in the RPCs.
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const educationCreateProgrammeSchema = z.object({
  name: z.string().trim().min(2).max(160),
  targetProfessionSlug: z.string().trim().max(80).nullable().optional(),
  educationTypeSlug: z.string().trim().max(40).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
});

export const educationCreateCohortSchema = z.object({
  programId: uuid,
  name: z.string().trim().min(1).max(120),
  startsOn: isoDay.nullable().optional(),
  endsOn: isoDay.nullable().optional(),
});

export const educationInviteLearnerSchema = z.object({
  email: z.string().trim().email().max(254),
  name: z.string().trim().max(120).nullable().optional(),
});

export const educationAssignLearnerSchema = z.object({
  cohortId: uuid,
  profileId: uuid,
});

/** F2 (owner contract 2026-09-04 §9/§11 seed): the SITE as a project object,
 *  by sentence — "sukurk projektą Roterdame". Shape gate only; the canonical
 *  `createProjectAction` → `insertProjectForCompany` validates the title and
 *  RLS `projects_insert` (owns_company) gates the row. */
export const companyCreateProjectSchema = z.object({
  // The SAME limits as the canonical core and MCP (AI-1 sweep).
  title: z.string().trim().min(PROJECT_TITLE_MIN).max(PROJECT_TITLE_MAX),
  city: z.string().trim().max(PROJECT_CITY_MAX).nullable().optional(),
  /** ISO-3166 alpha-2 (or a name the core resolves); the canonical core
   *  requires it when a city is given and refuses a value that is not a
   *  country, so it is not narrowed here. */
  country: z.string().trim().min(1).max(80).nullable().optional(),
});

/** CLIENT: the decision on an agency's candidate offer (canonical:
 *  `respondCandidateOfferAction` → `respond_agency_candidate_offer_v1`, which
 *  re-checks that the caller owns the demand and the offer is open). */
/** The client's side of the agency bridge, by chip (2026-09-19). Ids only —
 *  the RPCs re-check the connection/request belong to the ACTIVE company. */
export const companyAcceptConnectionSchema = z.object({ connectionId: uuid });
export const companyDeclineConnectionSchema = z.object({ connectionId: uuid });
export const companyShareRequestSchema = z.object({ connectionId: uuid, requestId: uuid });

export const companyRespondOfferSchema = z.object({
  offerId: uuid,
  decision: z.enum(["accepted", "declined"]),
  note: z.string().trim().max(1000).nullable().optional(),
});

/** The receiver's answer to a brigade / company offered against its need
 *  (`respond_team_demand_offer_v1` re-checks the receiver and that the offer
 *  is open). Agreeing is agreed IN PRINCIPLE — never a signed contract. */
export const companyRespondTeamOfferSchema = z.object({
  offerId: uuid,
  decision: z.enum(["accepted", "declined"]),
  /** The terms version the person was SHOWN and agrees to. Absent = the offer
   *  had no open terms. An accept is refused when it is not the current one. */
  expectedVersion: z.number().int().min(1).nullable().optional(),
});

/** A work package (task) on the company's project, by sentence — the shape
 *  gate only; `create_work_task_v2` validates project ownership and limits. */
export const companyCreateTaskSchema = z.object({
  title: z.string().trim().min(3).max(160),
  projectId: uuid.nullable().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
  description: z.string().trim().max(2000).nullable().optional(),
});

/** PROGRESS (§11): a project stage moved to a real status — the canonical
 *  `updateStageStatusAction` (`set_project_stage_status`) re-checks that the
 *  caller manages the project; `blocked` needs a reason there too. */
export const companyUpdateStageStatusSchema = z.object({
  stageId: uuid,
  status: z.enum(["planned", "in_progress", "blocked", "done", "cancelled"]),
  blockedReason: z.string().trim().max(500).nullable().optional(),
});

/** §14 WORK PERFORMED → RESULT: a task moved to a real status — "užduotis
 *  sumontuoti pastolius atlikta". `set_work_task_status_v2` re-checks that
 *  the caller created the task, is its assignee, or manages its project;
 *  `cancelled` stays a page decision, not a sentence. */
export const companyUpdateTaskStatusSchema = z.object({
  taskId: uuid,
  status: z.enum(["in_progress", "blocked", "done"]),
});

/** §11 READINESS — the corrective actions offered right after "kas trūksta
 *  projektui X?": the operations page's OWN writes. `upsert_worker_readiness_item`
 *  re-checks that the caller manages the project; the seed runs that same
 *  write per person; the request is a WORK INSTRUCTION in the project's thread
 *  (`send_work_instruction_to_project` requires an ACTIVE assignment and that
 *  the caller manages the worker). Nothing here is invented: the label is the
 *  stored row's label, the body is composed from the real gap labels. */
export const companySetReadinessItemSchema = z.object({
  projectId: uuid,
  workerProfileId: uuid,
  itemKey: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(160),
  status: z.enum(["needed", "missing", "received", "checked", "not_required"]),
});

export const companySeedReadinessChecklistSchema = z.object({
  projectId: uuid,
});

export const companyRequestReadinessSchema = z.object({
  projectId: uuid,
  workerProfileId: uuid,
  body: z.string().trim().min(1).max(2000),
});

/** §14 EMPLOYER CONFIRMATION — the inbox's one-tap confirm: approve a
 *  journal entry AND verify the declared skills it proves
 *  (`confirm_entry_and_verify_skills`, the ONLY path that flips a skill to
 *  verified; re-checks manager authority + the person's review flag). */
export const companyConfirmWorkSchema = z.object({
  entryId: uuid,
  skillIds: z.array(uuid).max(20),
});

/** Switch a person's journal review on — the membership RPC
 *  (`set_engagement_journal_review`: an active employee engagement of an
 *  organization the caller manages). Reversible (the same RPC turns it off). */
export const companyEnableJournalReviewSchema = z.object({
  engagementId: uuid,
});

/**
 * RENAME THE ACTIVE ORGANIZATION (owner program 2026-09-23). The NAME is the
 * input: the organization is never client input — the executor resolves it
 * from the server-side active workspace. Same bounds as the canonical writer
 * (`save_company_setup_v3`: trimmed, 2–200 characters).
 *
 * `expectedOrganizationId` is NOT a target. It is the organization the form
 * was opened FOR, and it can only REFUSE: when the server-resolved workspace
 * is a different one at save time (switched in another tab), nothing is
 * renamed. Strict: any other key — an `organizationId` above all — fails.
 */
export const companyRenameOrganizationSchema = z
  .object({
    name: z.string().trim().min(2).max(200),
    expectedOrganizationId: uuid.optional(),
  })
  .strict();

export const agencyProposeCandidateSchema = z.object({
  shareId: uuid,
  workerId: uuid,
  note: z.string().trim().max(1000).nullable().optional(),
});

/**
 * Map of action id → schema for the executable employer-side actions
 * (company.* + agency.*). Every id here MUST have a matching executor in
 * `company-executors.ts` and a descriptor in the action registry.
 *
 * Deliberately NOT here (stay deep-link-only / not_executable):
 *   - company.review-candidates / company.who-waits / agency.review-clients /
 *     agency.offer-status / agency.who-waits — read-only navigations; the
 *     conversation routes to the real screen instead of "executing" a read.
 *   - any "publish demand" concept — there is NO canonical publish backend;
 *     worker-board visibility is RLS/RPC-driven (status='submitted' behind the
 *     verified-company gate). Faking a publish action would claim a state
 *     transition the platform does not have (§7).
 */
export const COMPANY_ACTION_SCHEMAS = {
  "company.create-demand": companyCreateDemandSchema,
  "company.confirm-need": companyConfirmNeedSchema,
  "company.close-demand": companyCloseDemandSchema,
  "company.reopen-demand": companyReopenDemandSchema,
  "company.shortlist-candidate": companyShortlistCandidateSchema,
  "company.contact-worker": companyContactWorkerSchema,
  "company.propose-booking": companyProposeBookingSchema,
  "company.assign-worker": companyAssignWorkerSchema,
  "company.move-worker": companyMoveWorkerSchema,
  "company.keep-assignment": companyKeepAssignmentSchema,
  "company.create-project": companyCreateProjectSchema,
  "company.respond-offer": companyRespondOfferSchema,
  "company.respond-team-offer": companyRespondTeamOfferSchema,
  // OI-195: the SUPPLY side answering another organization's open need.
  "company.offer-organization": companyOfferOrganizationSchema,
  "company.propose-offer-terms": companyProposeOfferTermsSchema,
  "company.withdraw-team-offer": companyWithdrawTeamOfferSchema,
  "company.confirm-offer-terms": companyConfirmOfferTermsSchema,
  "company.name-offer-crew": companyNameOfferCrewSchema,
  "company.start-offer-work": companyStartOfferWorkSchema,
  "company.accept-connection": companyAcceptConnectionSchema,
  "company.decline-connection": companyDeclineConnectionSchema,
  "company.share-request": companyShareRequestSchema,
  "company.create-task": companyCreateTaskSchema,
  "company.update-stage-status": companyUpdateStageStatusSchema,
  "company.update-task-status": companyUpdateTaskStatusSchema,
  "company.set-readiness-item": companySetReadinessItemSchema,
  "company.seed-readiness-checklist": companySeedReadinessChecklistSchema,
  "company.request-readiness": companyRequestReadinessSchema,
  "company.confirm-work": companyConfirmWorkSchema,
  "company.enable-journal-review": companyEnableJournalReviewSchema,
  "company.invite-worker": companyInviteWorkerSchema,
  "company.rename-organization": companyRenameOrganizationSchema,
  "agency.invite-client": agencyInviteClientSchema,
  "agency.propose-candidate": agencyProposeCandidateSchema,
  "company.create-programme": educationCreateProgrammeSchema,
  "company.create-cohort": educationCreateCohortSchema,
  "company.invite-learner": educationInviteLearnerSchema,
  "company.assign-learner": educationAssignLearnerSchema,
} as const;

export type CompanyActionId = keyof typeof COMPANY_ACTION_SCHEMAS;
