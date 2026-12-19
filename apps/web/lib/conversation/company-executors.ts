import "server-only";

import { planCapMessage } from "@/lib/billing/plan-caps-core";
import { submitDemandRequestAction } from "@/lib/demand/demand-request-actions";
import { saveDemandDraftAction } from "@/lib/demand/demand-drafts-actions";
import {
  confirmRecognizedNeedAction,
  closeDemandAction,
  reopenDemandAction,
} from "@/lib/demand/demand-lifecycle-actions";
import type { DemandLifecycleResult } from "@/lib/demand/demand-lifecycle";
import { setShortlistAction } from "@/lib/scouting/scouting-actions";
import { requestWorkerConversationAction } from "@/lib/communication/request-worker-conversation";
import { proposeBookingAction } from "@/lib/booking/booking-actions";
import { assignWorkerToProjectAction, createProjectAction, endAssignmentAction, keepAssignmentAction, type ProjectActionOk, type ProjectActionResult } from "@/lib/projects/actions";
import {
  acceptConnectionAction,
  declineConnectionAction,
  inviteClientAction,
  respondCandidateOfferAction,
  shareRequestAction,
  submitOfferAction,
  type BridgeActionState,
} from "@/lib/agency/bridge-actions";
import { inviteCompanyWorkerAction } from "@/lib/company/actions";
import {
  confirmShownOfferTermsAction,
  openOfferTermsAction,
  nameOfferUnitAction,
  offerTeamToDemandAction,
  proposeOfferTermsAction,
  respondToTeamOfferAction,
  startWorkFromOfferAction,
  withdrawTeamOfferAction,
} from "@/lib/company/team-offer-actions";
import { renameActiveOrganization } from "@/lib/company/organization-rename";
import { createWorkTaskForChatAction, setWorkTaskStatusForChatAction } from "@/lib/tasks/task-chat-actions";
import { updateStageStatusAction } from "@/lib/projects/stages-actions";
import { seedReadinessItemsAction, upsertReadinessItemAction } from "@/lib/projects/operations-actions";
import { getProjectOperations } from "@/lib/projects/operations";
import { hasIndividualAssignment, readMoveSourceStanding } from "@/lib/projects/move-source-standing";
import { moveSourceRefusalCode } from "@/lib/projects/move-source-standing-model";
import { suggestedReadinessItemKeys } from "@/lib/projects/readiness-items";
import { sendWorkInstructionAction } from "@/lib/instructions/actions";
import { quickConfirmEntry } from "@/lib/journal/quick-confirm-actions";
import { setEngagementJournalReview } from "@/lib/operations/org-membership";
import { getTranslations } from "next-intl/server";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import {
  createCohortAction,
  createProgramAction,
  setCohortMemberAction,
  type ProgramActionState,
} from "@/lib/education/program-actions";
import { createAndSendInvitations } from "@/lib/invitations/actions";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { z } from "zod";

import {
  COMPANY_ACTION_SCHEMAS,
  type CompanyActionId,
} from "@/lib/conversation/company-schemas";
import {
  fd,
  mapKind,
  type ExecCtx,
  type ExecResult,
} from "@/lib/conversation/executor-contract";
import { structuredV2FromDeclaredDemand } from "@/lib/demand/structured-demand-v2";

/**
 * CAL-7 — the reservation verdict, carried from the canonical action to the
 * chat instead of being dropped at this seam.
 *
 * The projects page already renders it. Discarding it here is what made the
 * two surfaces disagree about the same assignment, which the repo's own rule
 * forbids: chat and page reach the same state through the same reads. It is a
 * note on a write that ALREADY HAPPENED and can never block one.
 *
 * Returns `undefined` rather than an empty object when there is nothing to
 * carry — an executor that answered `data: {}` where it used to answer
 * nothing is a shape change every caller would have to learn about.
 */
/** Plain words for a move the source standing refuses (MCP callers read the
 *  message; the web chat says its own localized sentence). */
const MOVE_REFUSAL_MESSAGES: Readonly<Record<"via_team_only" | "not_found" | "unavailable", (fromProjectId: string) => string>> = {
  via_team_only: (id) =>
    `This person is on the source project only through a team, so a one-person move cannot take them off it. ` +
    `The team assignment is changed on the project page: /dashboard/projects/${id}. Nothing was changed.`,
  not_found: () => "This person has no assignment on the source project. Nothing was changed.",
  unavailable: () => "The person's assignment on the source project could not be read. Nothing was changed.",
};

function assignPayload(r: ProjectActionOk): Record<string, unknown> | undefined {
  const data: Record<string, unknown> = {};
  if (r.id) data.id = r.id;
  if (r.reservation) data.reservation = r.reservation;
  return Object.keys(data).length > 0 ? data : undefined;
}

/**
 * Employer-side executors (PR-E: company.* + agency.*). Same contract as the
 * worker executors: each is a THIN adapter that validates nothing new of its
 * own — the dispatcher already validated with the zod schema and re-checked
 * roles via dispatch-core — and delegates to the EXISTING canonical server
 * action / RPC wrapper, then normalizes the native result shape into the one
 * ExecResult contract.
 *
 * These NEVER touch the DB directly and NEVER re-implement domain logic; the
 * real write, authorization (RLS + the canonical RPC), rate limits, and audit
 * stay exactly where they are today:
 *
 *   company.create-demand       → lib/demand/demand-request-actions (submit)
 *                                 / lib/demand/demand-drafts-actions (draft)
 *                                 — the SOLE structured-demand intake,
 *                                 customer_requests (§17). No new table, no
 *                                 parallel path.
 *   company.confirm-need        → lib/demand/demand-lifecycle-actions (§19 act)
 *   company.close-demand        → lib/demand/demand-lifecycle-actions
 *   company.reopen-demand       → lib/demand/demand-lifecycle-actions
 *   company.shortlist-candidate → lib/scouting/scouting-actions
 *   company.contact-worker      → lib/communication/request-worker-conversation
 *   company.propose-booking     → lib/booking/booking-actions
 *   company.assign-worker       → lib/projects/actions (assign_worker_to_project)
 *   agency.invite-client        → lib/agency/bridge-actions
 *   agency.propose-candidate    → lib/agency/bridge-actions (submit offer)
 *
 * NOT wired (stay deep-link-only, honestly):
 *   - company.review-candidates, company.who-waits, agency.review-clients,
 *     agency.offer-status, agency.who-waits — read-only navigations; the
 *     conversation deep-links to the real screen.
 *   - a "publish demand" action — there is NO canonical publish backend and
 *     no such registry id. Worker-board visibility is a separate honest state
 *     driven by RLS + the worker RPC (status='submitted' behind the
 *     verified-company gate), not a switch a chat action could flip. Claiming
 *     "published" would be fake success (§7).
 *   - a general "edit demand" — no canonical whole-row edit exists; the §19
 *     confirm + close/reopen transitions above are the real lifecycle writes.
 */

type Infer<Id extends CompanyActionId> = z.infer<(typeof COMPANY_ACTION_SCHEMAS)[Id]>;

/** Normalize the demand-lifecycle result. `nothing-to-confirm` is an honest
 *  no-op (NOT success — nothing was written), surfaced as its own code. */
function mapLifecycle(r: DemandLifecycleResult): ExecResult {
  if (r.kind === "ok") {
    return { ok: true, data: r.status ? { status: r.status } : undefined };
  }
  if (r.kind === "over-limit") {
    // The same honest codes the create path uses (upgrade / individual plan).
    return { ok: false, code: r.next === "individual_plan" ? "over_open_need_limit_individual" : "over_open_need_limit_upgrade" };
  }
  return {
    ok: false,
    code: mapKind(r.kind),
    message: r.kind === "error" ? r.message : undefined,
  };
}

/** Normalize the agency-bridge tagged state (never fabricates success). */
function mapBridge(r: BridgeActionState): ExecResult {
  if (r.status === "ok") return { ok: true };
  const code =
    r.status === "needs-migration"
      ? "needs_migration"
      : r.status === "rate-limited"
        ? "rate_limited"
      : r.status === "forbidden"
        ? "not_authorized"
        : r.status === "not-found"
          ? "not_found"
          : r.status === "invalid"
            ? "invalid"
            : "error";
  return {
    ok: false,
    code,
    message: r.status === "error" ? r.reason : undefined,
  };
}

/** A team-offer refusal word as the dispatcher's result: authority and
 *  migration states keep their common codes; every other stable word is
 *  carried as the message, never turned into success. */
function mapTeamOfferRefusal(status: string): ExecResult {
  if (status === "needs_migration") return { ok: false, code: "needs_migration" };
  if (status === "not_authorized" || status === "not_authed") return { ok: false, code: "not_authorized" };
  if (status === "error") return { ok: false, code: "error" };
  return { ok: false, code: "invalid", message: status };
}

// Frozen: the dispatcher indexes this record with a user-controlled action id
// (behind an own-property guard) — the record itself must never be mutable.
export const COMPANY_EXECUTORS: {
  readonly [Id in CompanyActionId]: (input: Infer<Id>, ctx: ExecCtx) => Promise<ExecResult>;
} = Object.freeze({
  "company.create-demand": async (input) => {
    if (input.mode === "draft") {
      // Canonical draft leg (save_demand_draft RPC via lib/demand). The draft
      // payload uses the wizard's own keys (title/capabilities/location/
      // timing/notes) — the same aliases getOwnLastDemandPrefill reads back.
      // The canonical helper THROWS on failure; a throw is a failure, never
      // mapped to success. Stage A: this leg INHERITS the employer workspace
      // gate from lib/demand/demand-drafts.ts (requireEmployerCompany on the
      // employer draft kinds), exactly as the submit leg inherits
      // demand-request.ts's gate — executors stay thin, authorization stays
      // in the canonical layer.
      try {
        const row = await saveDemandDraftAction("company_request", {
          title: input.role ?? undefined,
          capabilities: input.description,
          location: input.location ?? undefined,
          timing: input.urgency ?? undefined,
          // HOW MANY workers. The submit leg below has always passed this
          // through to `team_size`; the draft leg did not, so an employer who
          // ticked "save as draft" was told "Išsaugota." while the worker
          // count — the number the whole request is about — was discarded.
          // Sent as a string because the draft payload is string-only.
          teamSize:
            input.teamSize == null ? undefined : String(input.teamSize),
          // The declared opportunity type survives the draft leg too.
          opportunityType: input.opportunityType ?? undefined,
          // The work country the person entered: saveDemandDraft stamps it on
          // the column the wizard prefills, so continuing the draft keeps it.
          country: input.country ?? undefined,
          notes: input.notes ?? undefined,
        });
        return row
          ? { ok: true, data: { requestId: row.id, status: "draft" } }
          : { ok: false, code: "save_failed" };
      } catch {
        return { ok: false, code: "save_failed" };
      }
    }
    // Teams of a stated size ride along; the canonical submit keeps them only
    // while they still explain the number of workers the person confirmed
    // (3 × 4 = 12) — an edited count drops them, server-side.
    const r = await submitDemandRequestAction(input.intent, {
      description: input.description,
      role: input.role ?? undefined,
      location: input.location ?? undefined,
      skills: input.skills ?? undefined,
      urgency: input.urgency ?? undefined,
      notes: input.notes ?? undefined,
      workType: input.workType ?? undefined,
      country: input.country ?? undefined,
      teamSize: input.teamSize ?? undefined,
      accommodation: input.accommodation ?? undefined,
      transport: input.transport ?? undefined,
      // Declared opportunity type → the structured cluster the worker board
      // and the Learning Compass read (`payload.structured_v2`). Absent when
      // the employer stated none — nothing is inferred.
      // The ONE mapper MCP uses too (lib/demand/structured-demand-v2.ts).
      structuredV2: structuredV2FromDeclaredDemand(input),
    });
    // The REAL id + status come from the canonical action — never invented.
    if (r.ok) return { ok: true, data: { requestId: r.requestId, status: "submitted" } };
    // Owner launch pricing 2026-09-05: the open-needs ceiling names the honest
    // way forward — the €99 plan, or the individual plan above the paid
    // ceiling. Nothing is charged, upgraded or created on the person's behalf.
    if (r.code === "over_open_need_limit") {
      return { ok: false, code: r.next === "individual_plan" ? "over_open_need_limit_individual" : "over_open_need_limit_upgrade" };
    }
    return { ok: false, code: r.code };
  },

  "company.confirm-need": async (input, ctx) =>
    mapLifecycle(await confirmRecognizedNeedAction(ctx.locale, input.requestId)),

  "company.close-demand": async (input, ctx) =>
    mapLifecycle(await closeDemandAction(ctx.locale, input.requestId)),

  "company.reopen-demand": async (input, ctx) =>
    mapLifecycle(await reopenDemandAction(ctx.locale, input.requestId)),

  "company.shortlist-candidate": async (input, ctx) => {
    const r = await setShortlistAction(
      ctx.locale,
      input.requestId,
      input.workerId,
      input.status,
      input.note,
    );
    return r.kind === "ok"
      ? { ok: true, data: { status: r.status, note: r.note } }
      : {
          ok: false,
          code: mapKind(r.kind),
          message: r.kind === "error" ? r.message : undefined,
        };
  },

  "company.contact-worker": async (input, ctx) => {
    const r = await requestWorkerConversationAction({
      locale: ctx.locale,
      requestId: input.requestId,
      workerId: input.workerId,
    });
    if (r.ok) return { ok: true, data: { conversationId: r.conversationId } };
    // The canonical decision reasons are already honest snake_case codes;
    // only the auth naming is normalized to the dispatcher's convention.
    return { ok: false, code: r.reason === "not_authenticated" ? "auth" : r.reason };
  },

  "company.propose-booking": async (input, ctx) => {
    const r = await proposeBookingAction({
      locale: ctx.locale,
      requestId: input.requestId,
      workerId: input.workerId,
      startDate: input.startDate ?? null,
      expectedEndDate: input.expectedEndDate ?? null,
      locationCountry: input.locationCountry ?? null,
      role: input.role ?? null,
      note: input.note ?? null,
    });
    if (r.kind === "ok") return { ok: true, data: { status: r.status ?? null } };
    // The RPC's refusal (20261021095200) stays a named, honest code in chat:
    // worker_not_reachable | need_closed | already_answered, and the
    // app-side interest re-check: worker_withdrew | interest_unreadable.
    if (r.kind === "refused") return { ok: false, code: r.reason.replace(/-/g, "_") };
    // The plan does not include booking: its own code, so the chat shows the
    // plan-limit sentence and the plan link like the standalone form. Missing
    // employer access (or an unlabelled refusal) stays `not_authorized`.
    if (r.kind === "not-entitled" && r.reason === "plan") return { ok: false, code: "plan_limit" };
    return {
      ok: false,
      code: mapKind(r.kind),
      message: r.kind === "error" ? r.message : undefined,
    };
  },

  "company.assign-worker": async (input) => {
    const r = await assignWorkerToProjectAction(
      null,
      fd({ project_id: input.projectId, worker_profile_id: input.workerProfileId }),
    );
    if (!r.ok) return { ok: false, code: r.code, message: r.message };
    const data = assignPayload(r);
    return data ? { ok: true, data } : { ok: true };
  },

  "company.keep-assignment": async (input) => {
    // J-TIME-FREEDOM, the chat door of the SAME decision the project page
    // offers after an assignment over a known clash. `keepAssignmentAction` ->
    // the ONE keep core: collisions recomputed SERVER-SIDE (the input carries
    // only ids and a CLOSED reason code), fail-loud — "ok" only when the
    // receipt exists (or the clash is gone), so the chat can never say
    // "kept" for a decision nobody recorded.
    const r = await keepAssignmentAction(input.projectId, input.workerProfileId, input.reasonCode ?? null);
    if (!r.ok) return { ok: false, code: r.code };
    return { ok: true, data: { receipt: r.receipt } };
  },

  "company.move-worker": async (input) => {
    // §11 commit. Re-checked now: only an INDIVIDUAL source assignment moves.
    const src = await readMoveSourceStanding(input.fromProjectId, input.workerProfileId);
    const refusal = moveSourceRefusalCode(src);
    if (refusal) return { ok: false, code: refusal, message: MOVE_REFUSAL_MESSAGES[refusal](input.fromProjectId) };
    const destBefore = await hasIndividualAssignment(input.toProjectId, input.workerProfileId);
    // Assign FIRST, then end the source: ending first could close a placed
    // worker's last assignment with this client (and the collaboration).
    const r = await assignWorkerToProjectAction(
      null,
      fd({ project_id: input.toProjectId, worker_profile_id: input.workerProfileId }),
    );
    if (!r.ok) return { ok: false, code: r.code, message: r.message };
    const ended = await endAssignmentAction(input.fromProjectId, input.workerProfileId);
    if (!ended.ok && destBefore === false) {
      // No partial move: undo the destination this move added.
      const undone = await endAssignmentAction(input.toProjectId, input.workerProfileId);
      if (undone.ok) return { ok: false, code: "error", message: "The move could not be completed. Nothing changed." };
    }
    // CAL-7 verdict = the destination's. `stillViaTeams`: still on the source
    // via these teams; null = the team rows were not read, so it is not known.
    return {
      ok: true,
      data: {
        assigned: true,
        ended: ended.ok,
        ...(src.kind === "both" ? { stillViaTeams: src.teams } : {}),
        ...(src.kind === "individual-teams-unread" ? { stillViaTeams: null } : {}),
        ...assignPayload(r),
      },
    };
  },

  "company.invite-worker": async (input) => {
    // The canonical roster invite (lib/company/actions → invite_company_worker):
    // workspace-gated + capability-checked there, never here. Outcomes are the
    // RPC's own words; only `invited` is a new row — the others are honest
    // no-ops reported as such (never "saved" for something that already was).
    const r = await inviteCompanyWorkerAction(null, fd({ email: input.email, note: input.note ?? "" }));
    // FN-7.15: the plan's people cap (checked in the roster core before the
    // RPC), said plainly. Nothing was invited; nobody existing was removed.
    if (!r.ok && r.code === "over_plan_cap") {
      return { ok: false, code: "over_plan_cap", message: planCapMessage(r) };
    }
    if (!r.ok) {
      return {
        ok: false,
        code: r.code === "needs_migration" ? "needs_migration" : r.code === "no_company" ? "not_authorized" : "error",
        message: "message" in r ? r.message : undefined,
      };
    }
    const recorded = r.ok && (r.outcome === "invited" || r.outcome === "already_pending" || r.outcome === "already_linked");
    return recorded
      ? { ok: true, data: { outcome: r.outcome } }
      : { ok: false, code: r.outcome === "not_owner" ? "not_authorized" : "invalid" };
  },

  "company.rename-organization": async (input) => {
    // RENAME THE ACTIVE ORGANIZATION (owner program 2026-09-23). The input is
    // the NAME only. The organization comes from the SERVER-resolved active
    // workspace inside the domain core (lib/company/organization-rename.ts:
    // employer context → `manage-company-profile` → the verified-name lock →
    // the canonical `saveCompanySetup` → readback). Refusals keep their own
    // codes so the person hears WHY — never a generic failure, never success.
    // `expectedOrganizationId` can only make it refuse (see the schema).
    const r = await renameActiveOrganization(input.name, {
      expectedOrganizationId: input.expectedOrganizationId ?? null,
    });
    if (!r.ok) return { ok: false, code: r.code };
    return {
      ok: true,
      data: {
        organizationId: r.organizationId,
        previousName: r.previousName,
        name: r.name,
        unchanged: r.unchanged,
      },
    };
  },

  "company.create-project": async (input, ctx) => {
    // F2 — the SITE as a project object, by sentence. The ONE project-create
    // core (`insertProjectForCompany`) sits behind the canonical server action
    // the company page uses; RLS `projects_insert` (owns_company) gates the
    // row. Never a second insert path.
    const r = await createProjectAction(null, fd({ title: input.title, city: input.city ?? "", country: input.country ?? "" }));
    if (!r.ok) return mapProjectCreate(r);
    emitServerFunnelEvent(FUNNEL_EVENTS.firstRealAction, {
      source: "projects-chat",
      route: `/${ctx.locale}/dashboard`,
      metadata: { surface: "projects", step: "project_created", role_context: "company", entity_type: "project" },
    });
    return { ok: true, data: { projectId: r.id ?? null } };
  },

  "company.create-task": async (input, ctx) => {
    // THE ONE task create (lib/tasks/create-task-core.ts) — the tasks page's
    // form inserts through the same core; `create_work_task_v2` re-checks the
    // project and the caller. Outcome names map to the dispatcher's codes.
    const r = await createWorkTaskForChatAction({
      title: input.title,
      description: input.description ?? "",
      priority: input.priority,
      dueDate: input.dueDate ?? "",
      projectId: input.projectId ?? "",
    });
    if (r.kind === "created") {
      emitServerFunnelEvent(FUNNEL_EVENTS.firstRealAction, {
        source: "tasks-chat",
        route: `/${ctx.locale}/dashboard`,
        metadata: { surface: "tasks", step: "task_created", role_context: "company", entity_type: "work_task" },
      });
      return { ok: true, data: { taskId: r.id, projectId: input.projectId ?? null } };
    }
    if (r.kind === "needs_migration") return { ok: false, code: "needs_migration" };
    if (r.kind === "not_authorized") return { ok: false, code: "not_authorized" };
    if (r.kind === "invalid" || r.kind === "not_found" || r.kind === "limit_reached" || r.kind === "cycle" || r.kind === "invalid_structure") return { ok: false, code: "invalid" };
    return { ok: false, code: "error" };
  },

  "company.update-stage-status": async (input) => {
    // PROGRESS is a real status on a real stage — the SAME action the
    // operations page's stage panel calls; the RPC re-checks project
    // management and refuses `blocked` without a reason.
    const r = await updateStageStatusAction({
      stageId: input.stageId,
      status: input.status,
      blockedReason: input.blockedReason ?? undefined,
    });
    if (r.ok) return { ok: true, data: { status: input.status } };
    if (r.code === "needs_migration") return { ok: false, code: "needs_migration" };
    if (r.code === "auth" || r.code === "not_authorized") return { ok: false, code: "not_authorized" };
    if (r.code === "invalid") return { ok: false, code: "invalid" };
    return { ok: false, code: "error", message: r.message };
  },

  "company.update-task-status": async (input) => {
    // RESULT is a real status on a real task — the SAME core the tasks page's
    // status control calls; the RPC re-checks creator / assignee / manager and
    // refuses to leave `done` / `cancelled`.
    const r = await setWorkTaskStatusForChatAction({ taskId: input.taskId, status: input.status });
    if (r.kind === "updated") return { ok: true, data: { taskId: r.taskId, status: r.status } };
    if (r.kind === "needs_migration") return { ok: false, code: "needs_migration" };
    if (r.kind === "not_authorized") return { ok: false, code: "not_authorized" };
    if (r.kind === "invalid" || r.kind === "invalid_transition" || r.kind === "not_found") return { ok: false, code: "invalid" };
    return { ok: false, code: "error", message: r.message };
  },

  "company.set-readiness-item": async (input) => {
    // READINESS is the manager-kept checklist row — the SAME write the
    // operations page's checklist control calls; the RPC re-checks the gate.
    const r = await upsertReadinessItemAction({
      projectId: input.projectId,
      workerProfileId: input.workerProfileId,
      itemKey: input.itemKey,
      label: input.label,
      status: input.status,
    });
    if (r.ok) return { ok: true, data: { status: input.status } };
    return { ok: false, code: r.code === "auth" ? "not_authorized" : r.code, message: r.message };
  },

  "company.seed-readiness-checklist": async (input, ctx) => {
    // Add the SUGGESTED rows to agree for every person on the project — the
    // same suggestions the operations page offers per person (never a
    // universal mandatory list, decision 0021 extension 2026-10-24; rows are
    // "to agree before the agreement", never "missing"), with the same labels
    // (`projectOps.defaults`, in the caller's locale). The people come from the
    // operations centre's own read (RLS: null = not the caller's project).
    const ops = await getProjectOperations(input.projectId);
    if (!ops) return { ok: false, code: "not_authorized" };
    const t = await getTranslations({ locale: ctx.locale, namespace: "projectOps.defaults" });
    const items = suggestedReadinessItemKeys({ crossBorder: false }).map((itemKey) => ({ itemKey, label: t(itemKey) }));
    let seeded = 0;
    for (const w of ops.workers) {
      if (w.readinessItems.length > 0) continue;
      const r = await seedReadinessItemsAction({ projectId: input.projectId, workerProfileId: w.workerProfileId, items });
      if (!r.ok) return { ok: false, code: r.code === "auth" ? "not_authorized" : r.code, message: r.message };
      seeded += 1;
    }
    return { ok: true, data: { seeded, items: items.length } };
  },

  "company.request-readiness": async (input) => {
    // "Ask the person" = a WORK INSTRUCTION in the project's thread — the same
    // canonical send the instructions page uses; the RPC requires an ACTIVE
    // assignment on the project and that the caller manages the worker.
    const r = await sendWorkInstructionAction(
      null,
      fd({ worker_profile_id: input.workerProfileId, body: input.body, project_id: input.projectId }),
    );
    if (r.ok) return { ok: true };
    return { ok: false, code: r.code === "auth" ? "not_authorized" : r.code, message: r.message };
  },

  "company.confirm-work": async (input, ctx) => {
    // THE PROOF STEP — the inbox's own one-tap confirm: approve the entry and
    // verify the declared skills it proves through the gated RPC chain (the
    // only path that can flip a worker's skill to verified). Same form the
    // inbox posts; the exceptions pyramid and the review flag are re-checked
    // inside.
    const f = new FormData();
    f.set("entry_id", input.entryId);
    f.set("locale", ctx.locale);
    for (const id of input.skillIds) f.append("skill_id", id);
    const r = await quickConfirmEntry(null, f);
    if (r.ok) return { ok: true, data: { verifiedSkills: r.verifiedSkills } };
    return { ok: false, code: r.code === "auth" ? "not_authorized" : r.code, message: r.message };
  },

  "company.enable-journal-review": async (input) => {
    // Journal review ON for one employee engagement — the membership RPC the
    // inbox's toggle calls; it re-checks that the caller manages the
    // organization and that the engagement is an active employee one.
    const r = await setEngagementJournalReview(input.engagementId, true);
    if (r.ok) return { ok: true, data: { code: r.code } };
    return { ok: false, code: r.code === "not_authorized" ? "not_authorized" : "error", message: r.message };
  },

  "company.respond-offer": async (input) => {
    // The CLIENT's decision on an agency's offer — the SAME canonical action
    // the scouting page's buttons call; `respond_agency_candidate_offer_v1`
    // re-checks demand ownership and that the offer is still open. On
    // acceptance the RPC proposes the canonical booking to the worker.
    const r = await respondCandidateOfferAction(
      { status: "idle" },
      fd({ offerId: input.offerId, decision: input.decision, note: input.note ?? "" }),
    );
    if (r.status === "ok") return { ok: true, data: { decision: input.decision } };
    if (r.status === "needs-migration") return { ok: false, code: "needs_migration" };
    if (r.status === "forbidden") return { ok: false, code: "not_authorized" };
    if (r.status === "not-found" || r.status === "invalid") return { ok: false, code: "invalid" };
    return { ok: false, code: "error", message: r.status === "error" ? r.reason : undefined };
  },

  "company.respond-team-offer": async (input) => {
    // The receiver's answer to a brigade / company offer — the SAME canonical
    // action the scouting page's buttons call; the RPC re-checks that the
    // caller receives this need and that the offer is still open.
    // An accept carries the terms version the person was SHOWN (absent = no
    // open terms). It is never looked up here: the database compares it, and
    // a different open version is refused with the terms as they stand.
    const r = await respondToTeamOfferAction({
      offerId: input.offerId,
      decision: input.decision === "accepted" ? "accept" : "decline",
      expectedVersion: input.decision === "accepted" ? (input.expectedVersion ?? null) : null,
    });
    if (r.status === "terms_changed") {
      return {
        ok: false,
        code: "terms_changed",
        message:
          "The offer's terms are not the version this confirmation names. Nothing was agreed. Show the person the current terms, then prepare again.",
        currentTerms: await openOfferTermsAction({ offerId: input.offerId }),
      };
    }
    if (r.status === "ok") return { ok: true, data: { decision: input.decision, outcome: r.outcome } };
    if (r.status === "needs_migration") return { ok: false, code: "needs_migration" };
    if (r.status === "not_authorized" || r.status === "not_authed") return { ok: false, code: "not_authorized" };
    if (r.status === "error") return { ok: false, code: "error" };
    return { ok: false, code: "invalid", message: r.status };
  },

  // OI-195: the SUPPLY side. The offering organization is the ACTIVE
  // workspace's (never client-supplied), resolved by the ONE employer
  // resolver the "What we offer" page reads; `offer_team_to_demand_v1`
  // re-checks that the caller manages it and that the need is offerable.
  "company.offer-organization": async (input) => {
    const company = await requireEmployerCompany();
    if (!company.ok) {
      return {
        ok: false,
        code: "no_organization_context",
        message: "No organization is active for this caller. Choose one with context_list / context_switch. Nothing was offered.",
      };
    }
    const r = await offerTeamToDemandAction({
      teamId: company.organizationId,
      requestId: input.requestId,
      note: input.note ?? null,
      terms: input.terms ?? null,
    });
    if (r.status === "ok") {
      return {
        ok: true,
        data: {
          offerId: r.offerId,
          outcome: r.outcome,
          requestId: input.requestId,
          // Terms travel with a NEW offer only and can be refused on their
          // own; the caller is told, and proposes them again.
          ...(r.terms === "not_saved"
            ? { terms: "not_saved", next: "The offer stands, but its terms were not saved. Propose them with organization_offer_terms_propose_prepare." }
            : {}),
        },
      };
    }
    return mapTeamOfferRefusal(r.status);
  },

  // OI-195: the next terms version of one offer, by either party — the
  // terms box's own action; the RPC decides who is a party.
  "company.propose-offer-terms": async (input) => {
    const r = await proposeOfferTermsAction({ offerId: input.offerId, terms: input.terms });
    if (r.status === "ok") return { ok: true, data: { offerId: input.offerId, version: r.version } };
    return mapTeamOfferRefusal(r.status);
  },

  // OI-195: the rest of the offer's way to work — each the offer card's own
  // action; the RPC decides who is which party and whether the step is due.
  "company.withdraw-team-offer": async (input) => {
    const r = await withdrawTeamOfferAction({ offerId: input.offerId });
    if (r.status === "ok") return { ok: true, data: { offerId: input.offerId, outcome: r.outcome } };
    return mapTeamOfferRefusal(r.status);
  },
  "company.confirm-offer-terms": async (input) => {
    // Exactly the version the person was shown; a newer one refuses.
    // Exactly the crew, too: another crew cleared the confirmations.
    if (!input.crewToken) {
      return { ok: false, code: "crew_not_shown", message: "Prepare first: it shows the crew this confirmation is for. Nothing was confirmed." };
    }
    const r = await confirmShownOfferTermsAction({ offerId: input.offerId, expectedVersion: input.version, crewToken: input.crewToken });
    if (r.status === "crew_changed") {
      return {
        ok: false,
        code: "crew_changed",
        message: "The supplier's crew changed after it was shown. Nothing was confirmed. Show the person the current crew, then prepare again.",
        currentCrew: { name: r.crewName, memberCount: r.crewMemberCount },
      };
    }
    if (r.status === "ok") return { ok: true, data: { offerId: input.offerId, outcome: r.outcome, version: r.version } };
    return mapTeamOfferRefusal(r.status);
  },
  "company.name-offer-crew": async (input) => {
    const r = await nameOfferUnitAction({ offerId: input.offerId, unitTeamOrgId: input.crewId });
    if (r.status === "ok") {
      return { ok: true, data: { offerId: input.offerId, outcome: r.outcome, confirmationsCleared: r.confirmationsCleared } };
    }
    return mapTeamOfferRefusal(r.status);
  },
  "company.start-offer-work": async (input) => {
    if (!input.projectId && !input.projectTitle) return { ok: false, code: "invalid", message: "project_required" };
    const r = await startWorkFromOfferAction(
      input.projectId
        ? { offerId: input.offerId, projectId: input.projectId }
        : { offerId: input.offerId, title: input.projectTitle ?? "" },
    );
    if (r.status === "ok") {
      return {
        ok: true,
        data: { offerId: input.offerId, projectId: r.projectId, structuredDestination: `/dashboard/projects/${r.projectId}` },
      };
    }
    if (r.status === "no_company") return { ok: false, code: "no_organization_context" };
    return mapTeamOfferRefusal(r.status);
  },

  "agency.invite-client": async (input) => {
    // The chat never carries a company id: the ACTIVE workspace's company is
    // the agency (M-P0-3 — the one employer resolver). A fail-closed resolve
    // becomes the dispatcher's honest `not_authorized`, never a guess.
    let agencyCompanyId = input.agencyCompanyId ?? null;
    if (!agencyCompanyId) {
      const company = await requireEmployerCompany();
      if (!company.ok) return { ok: false, code: "not_authorized" };
      agencyCompanyId = company.companyId;
    }
    const r = await inviteClientAction(
      { status: "idle" },
      fd({ agencyCompanyId, email: input.email }),
    );
    // Readback for the conversation: the connection is PENDING until the
    // client accepts — the real state, stated as such.
    return r.status === "ok" ? { ok: true, data: { status: "pending" } } : mapBridge(r);
  },

  // The CLIENT's side of the bridge (2026-09-19): accept / decline an
  // agency's invitation, share one of the company's own needs. The client
  // company is the ACTIVE workspace's (never client-supplied); the RPCs
  // re-check ownership and, for the accept, that the invited e-mail is the
  // caller's own.
  "company.accept-connection": async (input) => {
    const company = await requireEmployerCompany();
    if (!company.ok) return { ok: false, code: "not_authorized" };
    return mapBridge(
      await acceptConnectionAction(
        { status: "idle" },
        fd({ connectionId: input.connectionId, clientCompanyId: company.companyId }),
      ),
    );
  },
  "company.decline-connection": async (input) =>
    mapBridge(
      await declineConnectionAction({ status: "idle" }, fd({ connectionId: input.connectionId })),
    ),
  "company.share-request": async (input) =>
    mapBridge(
      await shareRequestAction(
        { status: "idle" },
        fd({ connectionId: input.connectionId, requestId: input.requestId }),
      ),
    ),

  "agency.propose-candidate": async (input) =>
    mapBridge(
      await submitOfferAction(
        { status: "idle" },
        fd({ shareId: input.shareId, workerId: input.workerId, note: input.note ?? "" }),
      ),
    ),

  // ── EDUCATION (owner contract 2026-09-04 §15) ─────────────────────────────
  // The institution's commands by sentence. The organization is the ACTIVE
  // workspace's (membership-validated resolver — never client-supplied); the
  // RPCs re-check manager authority and the training_provider capability, so
  // a company that is not an institution is refused THERE with a named
  // reason, which the dispatcher reports honestly. Each first real write
  // emits `first_real_action` server-side (the institution's TTFV).
  "company.create-programme": async (input, ctx) => {
    const org = await requireEmployerCompany();
    if (!org.ok) return { ok: false, code: "not_authorized" };
    const r = await createProgramAction(
      { status: "idle" },
      fd({
        organizationId: org.organizationId,
        name: input.name,
        targetProfessionSlug: input.targetProfessionSlug ?? "",
        educationTypeSlug: input.educationTypeSlug ?? "",
        description: input.description ?? "",
      }),
    );
    if (r.status === "ok") emitEducationFirstAction("programme_created", "education_program", ctx.locale);
    return r.status === "ok" ? { ok: true, data: { programId: r.id ?? null } } : mapProgram(r);
  },

  "company.create-cohort": async (input, ctx) => {
    const r = await createCohortAction(
      { status: "idle" },
      fd({
        programId: input.programId,
        name: input.name,
        startsOn: input.startsOn ?? "",
        endsOn: input.endsOn ?? "",
      }),
    );
    if (r.status === "ok") emitEducationFirstAction("cohort_created", "education_cohort", ctx.locale);
    return r.status === "ok" ? { ok: true, data: { cohortId: r.id ?? null } } : mapProgram(r);
  },

  "company.assign-learner": async (input, ctx) => {
    const r = await setCohortMemberAction(
      { status: "idle" },
      fd({ cohortId: input.cohortId, profileId: input.profileId, status: "active" }),
    );
    if (r.status === "ok") emitEducationFirstAction("learner_assigned", "education_cohort_member", ctx.locale);
    return r.status === "ok" ? { ok: true, data: { status: "active" } } : mapProgram(r);
  },

  "company.invite-learner": async (input, ctx) => {
    // The SAME invitation the network panel sends for a learner: a
    // `join_organization` invitation carrying the `student` relationship —
    // accepted by the person, it becomes the institution↔learner link
    // (engagement_contexts, relationship student). The RPC validates the
    // capability (`training_provider`) and the relationship's invitability.
    const org = await requireEmployerCompany();
    if (!org.ok) return { ok: false, code: "not_authorized" };
    const r = await createAndSendInvitations({
      emails: input.email,
      invitationType: "join_organization",
      locale: ctx.locale,
      recipientLocale: ctx.locale,
      organizationId: org.organizationId,
      invitedName: input.name ?? null,
      relationshipSlug: "student",
    });
    // Readback states the REAL delivery: `sent` = provider acknowledged;
    // `created` = stored, no e-mail configured (share the link) — never a
    // fabricated "e-mail sent".
    if (r.status !== "ok") return { ok: false, code: "not_authorized" };
    const first = r.results[0];
    if (!first) return { ok: false, code: r.invalid.length > 0 ? "invalid" : "error" };
    if (r.status === "ok" && (first.outcome === "created" || first.outcome === "sent")) {
      emitEducationFirstAction("learner_invited", "invitation", ctx.locale);
      return { ok: true, data: { outcome: first.outcome, emailConfigured: r.emailConfigured } };
    }
    return { ok: false, code: first.outcome === "invalid_email" ? "invalid" : "error", message: first.outcome };
  },
});

/** The canonical project-create result → the dispatcher's honest codes. */
function mapProjectCreate(r: Extract<ProjectActionResult, { ok: false }>): ExecResult {
  // FN-7.15: the plan's project cap, said plainly. Nothing was created.
  if (r.code === "over_plan_cap") return { ok: false, code: "over_plan_cap", message: planCapMessage(r) };
  if (r.code === "needs_migration") return { ok: false, code: "needs_migration" };
  if (r.code === "invalid") return { ok: false, code: "invalid" };
  // A place without a (resolvable) country is the person's input to correct,
  // never a permission refusal.
  if (r.code === "country_required") return { ok: false, code: "country_required" };
  if (r.code === "error") return { ok: false, code: "error", message: r.message };
  return { ok: false, code: "not_authorized" };
}

function mapProgram(r: ProgramActionState): ExecResult {
  if (r.status === "forbidden") return { ok: false, code: "not_authorized" };
  if (r.status === "invalid") return { ok: false, code: "invalid" };
  return { ok: false, code: "error", message: r.status === "error" ? r.reason : undefined };
}

function emitEducationFirstAction(step: string, entityType: string, locale: string): void {
  emitServerFunnelEvent(FUNNEL_EVENTS.firstRealAction, {
    source: "education-chat",
    route: `/${locale}/dashboard`,
    metadata: {
      surface: "education",
      step,
      role_context: "company",
      entity_type: entityType,
    },
  });
}
