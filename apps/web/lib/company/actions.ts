"use server";

import { revalidatePath } from "next/cache";

import {
  assignCompanyWorkerRole,
  inviteCompanyWorker,
  provisionCompanyWorkerEngagementContext,
  setCompanyWorkerJournalReview,
  type InviteCompanyWorkerResult,
} from "./company-workers";
import {
  isEmployerContextFailure,
  requireEmployerCompany,
  type EmployerContextReason,
} from "./employer-company-context";
import { hasOrganizationCapability } from "./role-capabilities";
import type { PlanCapRefusal } from "@/lib/billing/plan-caps-core";

/** The two roster RPCs below are `owns_company`-gated in SQL: owner or admin. */
function isCompanyOwnerOrAdmin(role: string): boolean {
  return role === "owner" || role === "admin";
}
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import type { AssignRoleActionState } from "@/lib/operations/assign-operations-role";
import type {
  ProvisionEngagementActionState,
  SetJournalReviewActionState,
} from "@/lib/operations/journal-review-actions";
import { displayedWorkspaceOf, refuseStaleWorkspace } from "@/lib/company/stale-workspace";

/**
 * M-P0-3: every roster write below derives its company from the ACTIVE
 * WORKSPACE (`requireEmployerCompany` — httpOnly pointer, membership-validated
 * per request), never from `companies.profile_id = auth.uid()`. A person who
 * owns organizations A and B acts on exactly the selected one; the Personal
 * workspace, a stale/revoked workspace and "no organization" all fail closed.
 * The SECURITY DEFINER RPCs re-validate ownership of the forwarded id
 * server-side, so this layer choosing the WRONG id can still never cross a
 * tenant — it can only fail.
 *
 * Reason → result-code mapping stays inside each action's EXISTING tagged
 * vocabulary: infrastructure failures (`isEmployerContextFailure`) map to
 * "error" so a broken environment is never rendered as "you have no
 * organization"; `needs-migration` keeps its dedicated code where the state
 * type has one; every legitimate "not acting as a company right now" reason
 * maps to the action's no-company/no-org code.
 */
function noCompanyCode(
  reason: EmployerContextReason,
): "no_company" | "needs_migration" | "error" {
  if (reason === "needs-migration") return "needs_migration";
  return isEmployerContextFailure(reason) ? "error" : "no_company";
}

function noOrgCode(
  reason: EmployerContextReason,
): "no_org" | "needs_migration" | "error" {
  if (reason === "needs-migration") return "needs_migration";
  return isEmployerContextFailure(reason) ? "error" : "no_org";
}

export type InviteCompanyFormState =
  | {
      ok: true;
      outcome: NonNullable<
        Extract<InviteCompanyWorkerResult, { kind: "ok" }>["outcome"]
      >;
    }
  | { ok: false; code: "no_company" | "needs_migration" | "error"; message?: string }
  /** The organization's plan has no room for one more person (FN-7.15). */
  | ({ ok: false } & PlanCapRefusal);

export async function inviteCompanyWorkerAction(
  _prev: InviteCompanyFormState | null,
  formData: FormData,
): Promise<InviteCompanyFormState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const email = String(formData.get("email") ?? "");
  const note = formData.get("note") ? String(formData.get("note")) : null;

  // M-P0-3: the invite belongs to the ACTIVE workspace's company — selected
  // explicitly, never inferred from the first/only owned row.
  const company = await requireEmployerCompany();
  if (!company.ok) return { ok: false, code: noCompanyCode(company.reason) };
  // §11 capability matrix: inviting is `manage-invitations` — owner/admin,
  // never a job title (owner direction 2026-09-24). `invite_company_worker`
  // is an `owns_company` RPC (owner or admin membership), so this gate says
  // what the database will do; the People page does not offer the form to
  // anyone else.
  // The creator is owner-equivalent here as in `owns_company`, even when a
  // membership row names a narrower role; a person the owner delegated
  // invitation management to is admitted as `invite_company_worker` admits
  // them (`invitation_company_authority_v1`).
  if (
    !hasOrganizationCapability(company.role, "manage-invitations") &&
    company.isCreator !== true &&
    company.invitationDelegate !== true
  ) {
    return { ok: false, code: "no_company" };
  }

  // FN-7.15: the plan's people cap is checked inside, before the write.
  const r = await inviteCompanyWorker(company.companyId, email, note, company.organizationId);
  if (r.kind === "needs-migration") return { ok: false, code: "needs_migration" };
  if (r.kind === "over-plan-cap") {
    return { ok: false, code: r.code, cap: r.cap, limit: r.limit, used: r.used, next: r.next };
  }
  if (r.kind === "error") return { ok: false, code: "error", message: r.message };

  // TTFV: a NEW roster invitation is a real state-changing act by the company
  // (or agency) — only the `invited` outcome writes a row; the honest no-ops
  // (already pending / already linked) emit nothing.
  if (r.outcome === "invited") {
    emitServerFunnelEvent(FUNNEL_EVENTS.firstRealAction, {
      source: "roster",
      route: "/dashboard/company",
      metadata: { surface: "roster", step: "invite_worker", role_context: "company", entity_type: "company_worker_invitation" },
    });
  }

  revalidatePath("/", "layout");
  return { ok: true, outcome: r.outcome };
}

/**
 * Owner/admin-only: assign or clear a company↔worker operations role + title.
 * journal_review_enabled is never set here — the wrapper/RPC reject any enable
 * attempt (review can't come from a label). Ownership is re-validated inside
 * the SECURITY DEFINER RPC; this action only forwards the owner's own company.
 */
export async function assignCompanyWorkerRoleAction(
  _prev: AssignRoleActionState | null,
  formData: FormData,
): Promise<AssignRoleActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const workerId = String(formData.get("workerId") ?? "").trim();
  const roleRaw = String(formData.get("operationsRole") ?? "").trim();
  const operationsRole = roleRaw === "" ? null : roleRaw;
  const titleRaw = formData.get("operationsTitle");
  const operationsTitle = titleRaw ? String(titleRaw) : null;

  const company = await requireEmployerCompany();
  if (!company.ok) return { ok: false, code: noOrgCode(company.reason) };
  // §11 capability matrix: roster writes are operational governance.
  // `invite_company_worker` / `assign_company_worker_role` are `owns_company`
  // RPCs (owner or admin membership). A manager passed the capability check
  // here and then received `not_owner` from the database (2026-09-19); the
  // gate now says what the database will do.
  if (
    !hasOrganizationCapability(company.role, "manage-roster") ||
    !isCompanyOwnerOrAdmin(company.role)
  ) {
    return { ok: false, code: "no_org" };
  }
  if (workerId === "") return { ok: false, code: "error" };

  const r = await assignCompanyWorkerRole(
    company.companyId,
    workerId,
    operationsRole,
    operationsTitle,
  );
  if (r.kind === "needs-migration") return { ok: false, code: "needs_migration" };
  if (r.kind === "error") return { ok: false, code: "error", message: r.message };

  revalidatePath("/", "layout");
  return { ok: true, outcome: r.outcome };
}

/**
 * Owner/admin-only: provision (idempotently) the employment→journal
 * engagement_context bridge for a company↔worker relationship. Makes the
 * relationship bridge-ready; it does NOT enable review. Ownership is
 * re-validated inside the SECURITY DEFINER RPC (migration 0032).
 */
export async function provisionCompanyWorkerEngagementContextAction(
  _prev: ProvisionEngagementActionState | null,
  formData: FormData,
): Promise<ProvisionEngagementActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const workerId = String(formData.get("workerId") ?? "").trim();

  const company = await requireEmployerCompany();
  if (!company.ok) return { ok: false, code: noOrgCode(company.reason) };
  // §11 capability matrix: roster writes are operational governance.
  if (!hasOrganizationCapability(company.role, "manage-roster")) {
    return { ok: false, code: "no_org" };
  }
  if (workerId === "") return { ok: false, code: "error" };

  const r = await provisionCompanyWorkerEngagementContext(
    company.companyId,
    workerId,
  );
  if (r.kind === "needs-migration") return { ok: false, code: "needs_migration" };
  if (r.kind === "error") return { ok: false, code: "error", message: r.message };

  revalidatePath("/", "layout");
  return { ok: true, outcome: r.outcome };
}

/**
 * Owner/admin-only: enable or disable journal review for a company↔worker
 * relationship. Enabling is gated server-side on a real active engagement_context
 * (migration 0033); disabling is always allowed. The desired state is read from
 * the `enabled` form field ("true" enables). Ownership re-validated in the RPC.
 */
export async function setCompanyWorkerJournalReviewAction(
  _prev: SetJournalReviewActionState | null,
  formData: FormData,
): Promise<SetJournalReviewActionState> {
  await refuseStaleWorkspace(displayedWorkspaceOf(formData));
  const workerId = String(formData.get("workerId") ?? "").trim();
  const enabled = String(formData.get("enabled") ?? "") === "true";

  const company = await requireEmployerCompany();
  if (!company.ok) return { ok: false, code: noOrgCode(company.reason) };
  // §11 capability matrix: roster writes are operational governance.
  if (!hasOrganizationCapability(company.role, "manage-roster")) {
    return { ok: false, code: "no_org" };
  }
  if (workerId === "") return { ok: false, code: "error" };

  const r = await setCompanyWorkerJournalReview(
    company.companyId,
    workerId,
    enabled,
  );
  if (r.kind === "needs-migration") return { ok: false, code: "needs_migration" };
  if (r.kind === "error") return { ok: false, code: "error", message: r.message };

  revalidatePath("/", "layout");
  return { ok: true, outcome: r.outcome };
}
