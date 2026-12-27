"use server";

import "server-only";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { callerCompanyId } from "./projects";
import { insertProjectForCompany } from "@/lib/projects/create-project-core";
import type { PlanCapRefusal } from "@/lib/billing/plan-caps-core";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { emitEngagementEndedNotification } from "@/lib/notifications/event-emitters";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { freeColleagues } from "@/lib/projects/free-colleagues";
import type { ReservationVerdict } from "@/lib/workforce/commitment-reservation";
import { keepOverrideCore, reservationVerdictFor, type KeepOverrideResult } from "@/lib/projects/override-keep-core";
import { hasIndividualAssignment, readMoveSourceStanding } from "@/lib/projects/move-source-standing";
import { moveWorkerCore, type MoveWorkerResult } from "@/lib/projects/move-worker-core";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { hasOrganizationCapability } from "@/lib/company/role-capabilities";
import { isUuid } from "@/lib/organization-evidence/evidence-media-model";
import { displayedWorkspaceOf, refuseStaleWorkspace } from "@/lib/company/stale-workspace";

/**
 * Project + assignment server actions (slice f4-worker-project-assignment-v1).
 *
 * - createProjectAction → inserts a `projects` row (RLS: owns_company gates it).
 * - assignWorkerToProjectAction → the SECURITY DEFINER assign_worker_to_project
 *   RPC (project + caller-roster gate). Direct PWA writes are revoked, so this is
 *   the only assign path.
 * - endAssignmentAction → end_worker_project_assignment RPC (status='ended', no delete).
 *
 * Tagged returns; `needs_migration` surfaced cleanly until the F4 migration applies.
 */

const RPC_NOT_FOUND = "42883";
const UNDEFINED_COLUMN = "42703";
const RELATION_NOT_FOUND = "42P01";

export type ProjectActionResult =
  | {
      ok: true;
      id?: string;
      /**
       * CAL-7. What this person was ALREADY committed to across the project's
       * dates, measured at the moment of commitment. Present only on assign,
       * and only when the check could run at all.
       *
       * It arrives AFTER the write and can never prevent one (SEP-2: a
       * reservation warns, it never prohibits). The manager is told
       * immediately, on the screen where they can act on it, instead of
       * discovering the clash later on a calendar they were not looking at.
       */
      reservation?: ReservationVerdict;
      /** The assignment this call just wrote — so the screen can offer the
       *  human decision (keep / undo / swap) without guessing which row. */
      assigned?: { projectId: string; workerProfileId: string };
      /** Present only when the verdict collides: colleagues CONFIRMED free on
       *  the same dates (never an unknown) — the alternatives step of the
       *  conflict flow. Names are the roster's own display names. */
      alternatives?: { profileId: string; name: string }[];
    }
  | {
      ok: false;
      code: "needs_migration" | "invalid" | "country_required" | "auth" | "no_company" | "not_authorized" | "error";
      message?: string;
    }
  /** FN-7.15: the organization's plan has no room for one more open project. */
  | ({ ok: false; message?: string } & PlanCapRefusal);

/** The success branch, named. Callers that map a successful assignment into
 *  another shape (the chat executors) need this type; spelling it inline as
 *  `Extract<ProjectActionResult, { ok: true }>` puts a literal `ok: true` in
 *  their source, which the fake-success guard in
 *  `lib/conversation/worker-journey-security.test.ts` reads as a fabricated
 *  success. The guard is right to be blunt about that pattern; a named type
 *  is the better spelling anyway. */
export type ProjectActionOk = Extract<ProjectActionResult, { ok: true }>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}
function migMissing(code?: string): boolean {
  return code === RPC_NOT_FOUND || code === UNDEFINED_COLUMN || code === RELATION_NOT_FOUND;
}

export async function createProjectAction(
  _prev: ProjectActionResult | null,
  formData: FormData,
): Promise<ProjectActionResult> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const title = String(formData.get("title") ?? "").trim();
  const city = String(formData.get("city") ?? "").trim() || null;
  const country = String(formData.get("country") ?? "").trim() || null;

  // Same gate as the dedicated create route (`project-context-actions`):
  // the ACTIVE workspace's company AND the manage-projects capability. Until
  // 2026-09-19 this inline path checked only the company, so a `member`
  // governance role could create projects here and not there.
  const company = await requireEmployerCompany();
  if (!company.ok) return { ok: false, code: "no_company" };
  if (!hasOrganizationCapability(company.role, "manage-projects")) {
    return { ok: false, code: "not_authorized" };
  }
  const companyId = company.companyId;

  // Rebuild W5: BOTH project-create entry points insert through the ONE core
  // (validation + W10 org binding + insert shape live in exactly one place).
  const created = await insertProjectForCompany(supabase, companyId, { title, city, country }, { userId: user.id });
  if (!created.ok) {
    // FN-7.15: the plan's project cap — the refusal carries the figure and
    // the next plan; nothing was written.
    if (created.reason === "over_plan_cap") {
      return { ok: false, code: "over_plan_cap", cap: created.cap, limit: created.limit, used: created.used, next: created.next };
    }
    if (created.reason === "invalid_title") return { ok: false, code: "invalid" };
    if (created.reason === "country_required") return { ok: false, code: "country_required" };
    if (migMissing(created.code)) return { ok: false, code: "needs_migration" };
    if (created.code === "42501") return { ok: false, code: "not_authorized" };
    console.error("[projects] create failed:", created.message);
    return { ok: false, code: "error", message: created.message };
  }
  revalidatePath("/", "layout");
  return { ok: true, id: created.id };
}

export async function assignWorkerToProjectAction(
  _prev: ProjectActionResult | null,
  formData: FormData,
): Promise<ProjectActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const projectId = String(formData.get("project_id") ?? "").trim();
  const workerProfileId = String(formData.get("worker_profile_id") ?? "").trim();
  if (!projectId || !workerProfileId) return { ok: false, code: "invalid" };

  // W8 slice 1 — WORKSPACE GATE. `assign_worker_to_project` already enforces
  // `can_manage_project` at the DB; this adds the missing ACTING-CONTEXT check
  // so a project cannot be staffed from a workspace that is not acting for the
  // owning company. Defence in depth, not a replacement for the RPC's own gate.
  if (!(await callerCompanyId())) return { ok: false, code: "no_company" };

  const { error } = await asAny(supabase).rpc("assign_worker_to_project", {
    p_project_id: projectId,
    p_worker_profile_id: workerProfileId,
  });
  if (error) {
    if (migMissing(error.code)) return { ok: false, code: "needs_migration" };
    if (error.code === "42501") return { ok: false, code: "not_authorized" };
    console.error("[projects] assign failed:", error.message);
    return { ok: false, code: "error", message: error.message };
  }
  revalidatePath("/", "layout");
  // W14 mid-funnel: a worker was really assigned to a project (RPC ok).
  // No ids in metadata. Fire-and-forget.
  emitServerFunnelEvent(FUNNEL_EVENTS.projectAssigned, {
    source: "projects",
    metadata: { surface: "projects", role_context: "company" },
  });
  const reservation = await reservationAfterAssign(supabase, projectId, workerProfileId);
  const assigned = { projectId, workerProfileId };
  if (!reservation) return { ok: true, assigned };
  return reservation.alternatives.length > 0
    ? { ok: true, assigned, reservation: reservation.verdict, alternatives: reservation.alternatives }
    : { ok: true, assigned, reservation: reservation.verdict };
}

/**
 * CAL-7 — the reservation check, run AFTER the assignment succeeded.
 *
 * AFTER, deliberately. A capacity warning may never decide whether a
 * commitment happens (SEP-2), and running it first would make a slow or
 * failing read able to delay or break a write it has no authority over.
 * Everything here is wrapped so that no failure of the check can turn a
 * successful assignment into an error: the worst case is that the manager is
 * told nothing extra, which is exactly where the product was before.
 *
 * The project being assigned to is excluded — the assignment just written
 * would otherwise be reported as a collision with itself.
 */
async function reservationAfterAssign(
  supabase: SupabaseClient,
  projectId: string,
  workerProfileId: string,
): Promise<{
  verdict: ReservationVerdict;
  alternatives: { profileId: string; name: string }[];
} | null> {
  try {
    const computed = await reservationVerdictFor(supabase, projectId, workerProfileId);
    if (!computed) return null;
    const { verdict, window } = computed;
    if (verdict.state !== "collides") return { verdict, alternatives: [] };
    return {
      verdict,
      alternatives: await freeColleagues(supabase, workerProfileId, projectId, window),
    };
  } catch (error) {
    console.error("[projects] reservation check failed:", error);
    return null;
  }
}

/**
 * AUDIT of the human decision on a collision (kept / undone / swapped). One
 * append to the existing `audit_logs` through a narrow SECURITY DEFINER writer.
 * Best-effort by design: the decision itself already happened, so a missing
 * function (not yet applied) or a failed write must never undo or fail it.
 */
export async function recordAssignmentDecisionAction(
  projectId: string,
  workerProfileId: string,
  decision: "kept" | "undone" | "swapped",
): Promise<void> {
  try {
    const supabase = await createClient();
    const { error } = await asAny(supabase).rpc("record_assignment_decision", {
      p_project_id: projectId,
      p_worker_profile_id: workerProfileId,
      p_decision: decision,
    });
    if (error && !migMissing(error.code)) {
      console.error("[projects] decision audit failed:", error.message);
    }
  } catch (error) {
    console.error("[projects] decision audit failed:", error);
  }
}

export type KeepAssignmentResult = KeepOverrideResult;

/**
 * KEEP an assignment despite a known calendar clash = an explicit override.
 *
 * The business logic lives in ONE core (lib/projects/override-keep-core.ts),
 * shared with the chat door (`company.keep-assignment`) and the MCP tools
 * (`assignment.keep_draft` / `assignment.keep_confirm`): collisions recomputed
 * SERVER-SIDE at the moment of the decision, fail-loud, immutable receipt,
 * closed reason code. This action only adds the session and the revalidation.
 */
export async function keepAssignmentAction(
  projectId: string,
  workerProfileId: string,
  reasonCode?: string | null,
): Promise<KeepAssignmentResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };
  const r = await keepOverrideCore(supabase, { projectId, workerProfileId, reasonCode });
  if (r.ok && r.receipt === "recorded") revalidatePath("/", "layout");
  return r;
}

export async function endAssignmentAction(
  projectId: string,
  workerProfileId: string,
): Promise<ProjectActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };
  if (!projectId || !workerProfileId) return { ok: false, code: "invalid" };
  // Same acting-context gate as assign (audit 2026-10-16, C-6): the RPC's
  // `can_manage_project` still decides; this refuses an end issued from a
  // workspace that is not acting for the owning company.
  if (!(await callerCompanyId())) return { ok: false, code: "no_company" };

  const activeBefore = await activeEngagementsOf(supabase, workerProfileId);
  const { error } = await asAny(supabase).rpc("end_worker_project_assignment", {
    p_project_id: projectId,
    p_worker_profile_id: workerProfileId,
  });
  if (error) {
    if (migMissing(error.code)) return { ok: false, code: "needs_migration" };
    if (error.code === "42501") return { ok: false, code: "not_authorized" };
    console.error("[projects] end failed:", error.message);
    return { ok: false, code: "error", message: error.message };
  }
  await notifyEngagementsEndedByAssignment(supabase, activeBefore);
  revalidatePath("/", "layout");
  return { ok: true };
}

export type SetProjectPersonRoleResult =
  | { ok: true }
  | { ok: false; code: "needs_migration" | "invalid" | "auth" | "not_found" | "error" };

/** What a directly assigned person does on this project (row 3.40), through
 *  the gated set_project_person_role_v1 RPC: `can_manage_project` decides.
 *  The words are a label and give no rights; empty = none stated. */
export async function setProjectPersonRoleAction(
  assignmentId: string,
  role: string,
  expectedWorkspaceId?: string,
): Promise<SetProjectPersonRoleResult> {
  await refuseStaleWorkspace(expectedWorkspaceId);
  if (!isUuid(assignmentId) || typeof role !== "string") return { ok: false, code: "invalid" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };

  const { data, error } = await asAny(supabase).rpc("set_project_person_role_v1", {
    p_assignment_id: assignmentId,
    p_role: role,
  });
  if (error) {
    if (migMissing(error.code) || error.code === "PGRST202") return { ok: false, code: "needs_migration" };
    console.error("[projects] set role failed:", error.message);
    return { ok: false, code: "error" };
  }
  if (data === "not_found") return { ok: false, code: "not_found" };
  if (data === "invalid_role") return { ok: false, code: "invalid" };
  if (data !== "set" && data !== "unchanged") return { ok: false, code: "error" };
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * MOVE A PERSON FROM ONE PROJECT TO ANOTHER (§11) — the ONE move, behind every
 * door (the chat's confirm, the planning page's simulation, the MCP tool: all
 * reach it through `company.move-worker`). The steps and their order are
 * `moveWorkerCore`; here they are bound to the canonical reads and to the two
 * actions above, each of which keeps its own gates (acting context here, the
 * RPCs' `can_manage_project` in the database).
 *
 * Refused before anything is written when the person is on the source only
 * through a team (`via_team_only`: the team assignment is changed on the
 * project page), is not on it (`not_found`) or their standing could not be
 * read (`unavailable`).
 */
export async function moveWorkerAction(input: {
  workerProfileId: string;
  fromProjectId: string;
  toProjectId: string;
}): Promise<MoveWorkerResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, code: "auth" };
  const workerProfileId = String(input?.workerProfileId ?? "").trim();
  const fromProjectId = String(input?.fromProjectId ?? "").trim();
  const toProjectId = String(input?.toProjectId ?? "").trim();
  if (!workerProfileId || !fromProjectId || !toProjectId || fromProjectId === toProjectId) {
    return { ok: false, code: "invalid" };
  }
  // The acting-context gate of assign and end, before the standing is read.
  if (!(await callerCompanyId())) return { ok: false, code: "no_company" };

  return moveWorkerCore(
    { workerProfileId, fromProjectId, toProjectId },
    {
      standing: readMoveSourceStanding,
      hasIndividual: hasIndividualAssignment,
      assign: (projectId, profileId) => {
        const form = new FormData();
        form.set("project_id", projectId);
        form.set("worker_profile_id", profileId);
        return assignWorkerToProjectAction(null, form);
      },
      end: endAssignmentAction,
    },
  );
}

/**
 * PLACEMENT END TELLS THE WORKER (cross-audience chain, 2026-12-13). When the
 * ended assignment was the placed worker's last one with this client,
 * `end_worker_project_assignment` (20260928230000) also ends the placement's
 * booking engagement with the client. That end used to happen in silence: the
 * explicit end door (lib/engagements/end-engagement.ts) rings the
 * `engagement_ended` bell, this one did not. The engagements are read under
 * the caller's own session before and after the RPC
 * (`company_worker_engagements_select` admits the company owner); only a row
 * that was active before and is ended now is announced, through the same
 * emitter, so the worker hears exactly what changed. Never throws: the end is
 * already stored.
 */
async function activeEngagementsOf(
  supabase: SupabaseClient,
  workerProfileId: string,
): Promise<{ id: string; workerId: string }[]> {
  try {
    const { data: worker } = await asAny(supabase)
      .from("workers")
      .select("id")
      .eq("profile_id", workerProfileId)
      .maybeSingle();
    const workerId = (worker as { id?: string } | null)?.id;
    if (!workerId) return [];
    const { data } = await asAny(supabase)
      .from("company_worker_engagements")
      .select("id")
      .eq("worker_id", workerId)
      .eq("status", "active");
    return ((data ?? []) as { id: string }[]).map((r) => ({ id: r.id, workerId }));
  } catch {
    return [];
  }
}

async function notifyEngagementsEndedByAssignment(
  supabase: SupabaseClient,
  before: { id: string; workerId: string }[],
): Promise<void> {
  if (before.length === 0) return;
  try {
    const { data } = await asAny(supabase)
      .from("company_worker_engagements")
      .select("id")
      .in(
        "id",
        before.map((b) => b.id),
      )
      .eq("status", "ended");
    const ended = new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
    for (const b of before) {
      if (!ended.has(b.id)) continue;
      await emitEngagementEndedNotification({
        engagementId: b.id,
        actorSide: "company",
        companyOwnerProfileId: null,
        workerId: b.workerId,
      });
    }
  } catch {
    // Emission is an enhancement; the end already succeeded.
  }
}
