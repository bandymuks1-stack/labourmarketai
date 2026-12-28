"use server";

import { getLocale } from "next-intl/server";
import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { isEmployerContextFailure, requireEmployerCompany } from "@/lib/company/employer-company-context";
import { offerProjectRefusal } from "@/lib/company/offer-need-scope";
import { redirectStaleWorkspace, refuseStaleWorkspace } from "@/lib/company/stale-workspace";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { linkedWorkspaceState } from "@/lib/navigation/workspace-href";
import { hasOrganizationCapability } from "@/lib/company/role-capabilities";
import { listManagedProjectsResult } from "@/lib/projects/projects";
import { insertProjectForCompany, rollbackCreatedProject } from "@/lib/projects/create-project-core";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { listActiveCompanyWorkers } from "@/lib/company/company-workers";
import { readActsAsAgency } from "@/lib/company/agency-capability-read";
import {
  addOfferCandidate,
  listOfferCandidates,
  selectOfferCandidate,
  withdrawOfferCandidate,
  listMyOfferCandidacies,
  listMyAgencyProposalChoices,
  setMyAgencyProposalChoice,
  confirmOfferTerms,
  handOffTeamOffer,
  listOfferCrewOptions,
  loadOfferProgress,
  nameOfferUnit,
  listOfferableDemand,
  listOfferTerms,
  listSentOffers,
  offerNegotiationAvailable,
  offerTeamToDemand,
  proposeOfferTerms,
  respondToTeamOffer,
  withdrawTeamOffer,
} from "@/lib/company/team-offer";
import { placementTermView, type OfferTermView } from "@/lib/agency/placement-term-view";
import { readOpenNeedOfferTerm } from "@/lib/agency/placement-terms";
import {
  acceptStep,
  normalizeTermsInput,
  offerCrewReference,
  projectTermsVersion,
  startWorkBlockers,
  type OfferCandidate,
  type MyOfferCandidacy,
  type MyAgencyProposalChoice,
  type OfferProgress,
  type OfferTermsInput,
  type OfferTermsVersion,
  type OfferableDemand,
  type SentTeamOffer,
  type TeamOfferAnswerState,
  type TeamOfferRefusal,
} from "@/lib/market/team-offer-model";

/**
 * Server actions for offering a team against a demand (E6). Thin: shape-check the
 * ids and hand off to the ONE composition in lib/company/team-offer.ts; the
 * database decides authority. Identity is never an argument - it is the session.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const optionalId = (v: string | null | undefined) => v == null || v === "" || UUID.test(v);
const BAD: { status: TeamOfferRefusal } = { status: "error" };

export async function offerTeamToDemandAction(input: {
  teamId: string;
  requestId: string;
  note?: string | null;
  terms?: Partial<Record<keyof OfferTermsInput, unknown>> | null;
  /** "organization": `teamId` IS the acting organization (it offers itself). */
  kind?: "team" | "organization";
  /** The workspace the form was rendered for (`DISPLAYED_WORKSPACE_FIELD`). */
  expectedWorkspaceId?: string;
}) {
  // A STALE SCREEN NEVER ACTS FOR ANOTHER ORGANIZATION (PR #4077). The form
  // names the workspace it was rendered for; a switch made in another tab
  // since then is refused before anything is sent, with the existing "your
  // workspace changed in another window, nothing was saved" line. First, and
  // outside any try/catch (the refusal is a redirect).
  await refuseStaleWorkspace(input.expectedWorkspaceId);
  if (!UUID.test(input.teamId) || !UUID.test(input.requestId)) return BAD;
  if (input.kind === "organization") {
    // The acting organization is named explicitly (`teamId`, the one the form
    // was rendered for) and must be the caller's ACTIVE workspace, compared
    // by the SAME rule the destination gate uses (`linkedWorkspaceState`, on
    // the request-cached `getWorkspaceContext`): another of their
    // organizations → the stale-screen refusal; not one of theirs → refused;
    // an incomplete membership read → an error, never a yes. It can only
    // refuse: who may offer stays the database's own check
    // (`offer_team_to_demand_v1`), unchanged.
    const workspace = await getWorkspaceContext();
    const state = linkedWorkspaceState(
      input.teamId,
      workspace.workspaces,
      workspace.activeWorkspaceId,
      workspace.membershipsComplete,
    );
    if (state.kind === "changed") await redirectStaleWorkspace();
    if (state.kind === "unavailable") return { status: "not_authorized" as const };
    if (state.kind === "read-failed") return BAD;
  }
  const result = await offerTeamToDemand({
    teamId: input.teamId,
    requestId: input.requestId,
    note: input.note?.trim().slice(0, 500) || null,
  });
  // The first terms version travels with a NEW offer. A refused terms write
  // never undoes the offer: the supplier can still propose them in the thread.
  // `terms` says whether they were kept, so no caller reports lost terms as sent.
  const terms = input.terms ? normalizeTermsInput(input.terms) : null;
  const written =
    result.status === "ok" && result.outcome === "created" && terms
      ? // The new offer itself is announced; its first terms are not a second notice.
        await proposeOfferTerms(result.offerId, terms, { announce: false })
      : null;
  if (result.status !== "ok") return result;
  revalidatePath("/", "layout");
  return { ...result, terms: !terms ? ("none" as const) : written?.status === "ok" ? ("saved" as const) : ("not_saved" as const) };
}

export async function proposeOfferTermsAction(input: {
  offerId: string;
  terms: Partial<Record<keyof OfferTermsInput, unknown>>;
}) {
  if (!UUID.test(input.offerId)) return BAD;
  const terms = normalizeTermsInput(input.terms);
  if (!terms) return { status: "terms_empty" as const };
  const result = await proposeOfferTerms(input.offerId, terms);
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}

export type OfferTermsData =
  | { status: "ok"; versions: readonly OfferTermsVersion[] }
  | { status: "needs_migration" | "unavailable" | "error" };

export async function loadOfferTermsAction(input: { offerId: string }): Promise<OfferTermsData> {
  if (!UUID.test(input.offerId)) return { status: "error" };
  const r = await listOfferTerms(input.offerId);
  return r.status === "ok" ? { status: "ok", versions: r.rows } : { status: r.status };
}

/** The offer's open terms as a refusal shows them; null = none, or unreadable. */
export async function openOfferTermsAction(input: { offerId: string }) {
  const r = await loadOfferTermsAction(input);
  const open = r.status === "ok" ? r.versions.find((v) => v.status === "proposed") : undefined;
  return open ? projectTermsVersion(open) : null;
}

export async function withdrawTeamOfferAction(input: { offerId: string }) {
  if (!UUID.test(input.offerId)) return BAD;
  const result = await withdrawTeamOffer(input.offerId);
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}

type TeamOfferAnswer = {
  offerId: string;
  decision: "accept" | "decline";
  /** The terms version on the screen the person agreed to (null = none). */
  expectedVersion?: number | null;
};

/** The one answer to an offer: called with its values, or posted by the offer
 *  card's form (which works before React attaches). */
export async function respondToTeamOfferAction(input: TeamOfferAnswer): ReturnType<typeof answerTeamOffer>;
export async function respondToTeamOfferAction(prev: TeamOfferAnswerState, form: FormData): Promise<TeamOfferAnswerState>;
export async function respondToTeamOfferAction(input: TeamOfferAnswer | TeamOfferAnswerState, form?: FormData): Promise<TeamOfferAnswerState> {
  if (!(form instanceof FormData)) return answerTeamOffer(input as TeamOfferAnswer);
  const offerId = String(form.get("offerId") ?? "");
  return { ...(await answerPostedOffer(offerId, form)), offerId };
}

async function answerPostedOffer(offerId: string, form: FormData): Promise<TeamOfferAnswerState> {
  const shown = String(form.get("expectedVersion") ?? "");
  const answer = {
    offerId,
    decision: String(form.get("decision") ?? "") as TeamOfferAnswer["decision"],
    expectedVersion: shown ? Number(shown) : null,
  };
  const result = await answerTeamOffer(answer);
  if (result.status !== "terms_changed") return result;
  // Refused by the database: other terms are open than the ones on the screen.
  // Read them only to say which, never to agree to them for the person.
  const terms = await listOfferTerms(answer.offerId);
  if (terms.status !== "ok") return result;
  const step = acceptStep(terms.rows, answer.expectedVersion);
  if (step.kind === "show") return { status: "terms_unread", version: step.version };
  if (step.kind === "await") return { status: "terms_await_other_side" };
  // No terms are open any more: a second press after the first was recorded.
  // Safe with no version: open terms close only by a newer version (then that
  // one is open, and the database refuses again) or by the offer being
  // answered (then this reads "already"); they never just lapse.
  return step.expectedVersion === null ? answerTeamOffer({ ...answer, expectedVersion: null }) : result;
}

async function answerTeamOffer(input: TeamOfferAnswer) {
  if (!UUID.test(input.offerId) || (input.decision !== "accept" && input.decision !== "decline")) return BAD;
  const v = input.expectedVersion;
  if (v !== undefined && v !== null && (!Number.isInteger(v) || v < 1)) return BAD;
  const result = await respondToTeamOffer(input);
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}

/** The work may start only where the NEED is: never A's need into B. */
async function projectRefusalOf(
  organizationId: string | null,
  offerId: string,
  projectId: string | null,
  requestId: string | null | undefined,
) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return "not_authed" as const;
  return offerProjectRefusal(supabase, data.user.id, organizationId, offerId, projectId, requestId || null);
}

export async function handOffTeamOfferAction(input: {
  offerId: string;
  projectId: string;
  workObjectId?: string | null;
  taskId?: string | null;
  /** The need the screen shows this offer under (proven before it is used). */
  requestId?: string | null;
}) {
  if (!UUID.test(input.offerId) || !UUID.test(input.projectId) || !optionalId(input.requestId)) return BAD;
  if (!optionalId(input.workObjectId) || !optionalId(input.taskId)) return BAD;
  const company = await requireEmployerCompany();
  // The acting workspace only helps FIND the need; the rule is that the
  // project is of the need's own organization, so no switch is needed.
  const refused = await projectRefusalOf(company.ok ? company.organizationId : null, input.offerId, input.projectId, input.requestId);
  if (refused) return { status: refused };
  const result = await handOffTeamOffer({
    offerId: input.offerId,
    projectId: input.projectId,
    workObjectId: input.workObjectId || null,
    taskId: input.taskId || null,
  });
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}

/**
 * The offering control opens lazily (a folded section), so the open demand and
 * the team's own offers are read when the manager asks for them, not on every
 * render of the people page. Both reads are database-gated to the team's manager.
 */
export type TeamOfferPanelData =
  | { status: "ok"; demands: readonly OfferableDemand[]; sent: readonly SentTeamOffer[] }
  | { status: "needs_migration" | "unavailable" | "error" };

export async function loadTeamOfferPanelAction(input: {
  teamId: string;
  kind?: "team" | "organization";
}): Promise<TeamOfferPanelData> {
  if (!UUID.test(input.teamId)) return { status: "error" };
  // An organization offering itself needs 20261011200000; before it, the list
  // would honestly answer "no demand" for a non-team org — say "not yet" instead.
  if (input.kind === "organization" && !(await offerNegotiationAvailable())) return { status: "needs_migration" };
  const [demands, sent] = await Promise.all([listOfferableDemand(input.teamId), listSentOffers(input.teamId)]);
  if (demands.status === "needs_migration" || sent.status === "needs_migration") return { status: "needs_migration" };
  if (demands.status !== "ok" || sent.status !== "ok") return { status: "unavailable" };
  return { status: "ok", demands: demands.rows, sent: sent.rows };
}

// ── Company offer to work (owner decision 2026-11-22, item 2) ─────────────

/** The displayed version and assignment travel together to the locked RPC.
 * A fresh read may explain a refusal, but must never choose consent for us. */
export async function confirmShownOfferTermsAction(input: { offerId: string; expectedVersion: number; crewToken: string }) {
  if (!UUID.test(input.offerId) || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 1 ||
      typeof input.crewToken !== "string" || !/^[a-f0-9]{64}$/.test(input.crewToken)) return BAD;
  const result = await confirmOfferTerms(input.offerId, input.expectedVersion, input.crewToken);
  if (result.status === "ok") revalidatePath("/", "layout");
  if (result.status !== "crew_changed") return result;
  const r = await loadOfferProgress(input.offerId);
  const p = r.status === "ok" ? r.rows[0] : undefined;
  return {
    status: "crew_changed" as const,
    currentCrew: p ? { name: p.unitName, memberCount: p.unitMemberCount, reference: offerCrewReference(p) } : undefined,
  };
}

export async function nameOfferUnitAction(input: { offerId: string; unitTeamOrgId: string }) {
  if (!UUID.test(input.offerId) || !UUID.test(input.unitTeamOrgId)) return BAD;
  const result = await nameOfferUnit(input.offerId, input.unitTeamOrgId);
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}

export type OfferProgressData =
  | { status: "ok"; progress: OfferProgress; crews: readonly { id: string; name: string; memberCount: number }[]; /** null = could not be read (never shown as "none"). */
      projects: readonly { id: string; title: string }[] | null }
  | { status: "needs_migration" | "unavailable" | "error" };

/** Where the offer stands; for the supplier also the crews it may name, for
 *  the client its own open projects the work could start on. */
export async function loadOfferProgressAction(input: {
  offerId: string;
  requestId?: string | null;
  expectedWorkspaceId?: string;
}): Promise<OfferProgressData> {
  if (input.requestId) await refuseStaleWorkspace(input.expectedWorkspaceId);
  if (!UUID.test(input.offerId) || !optionalId(input.requestId)) return { status: "error" };
  const r = await loadOfferProgress(input.offerId);
  if (r.status !== "ok") return { status: r.status };
  const progress = r.rows[0];
  if (!progress) return { status: "unavailable" };
  const crews =
    !input.requestId && progress.mySide === "supplier" && progress.offerKind === "organization"
      ? await listOfferCrewOptions(input.offerId).then((c) => (c.status === "ok" ? c.rows : []))
      : [];
  const projects =
    (progress.mySide === "receiver" || input.requestId) && progress.offerKind === "organization" && progress.status === "accepted"
      ? await ownOpenProjects(input.offerId, input.requestId)
      : [];
  return { status: "ok", progress, crews, projects };
}

/** The acting company's own unfinished projects (the projects page's read). */
async function ownOpenProjects(offerId: string, requestId?: string | null): Promise<{ id: string; title: string }[] | null> {
  const company = await requireEmployerCompany();
  if (!company.ok) return isEmployerContextFailure(company.reason) ? null : [];
  if (!hasOrganizationCapability(company.role, "manage-projects")) return [];
  // A dual representative negotiates as supplier. A buyer card can still
  // start work, but only after the same server-side need check as the write.
  if (requestId) {
    const refusal = await projectRefusalOf(company.organizationId, offerId, null, requestId);
    if (refusal) return refusal === "need_unreadable" ? null : [];
  }
  const projects = await listManagedProjectsResult({ organizationId: company.organizationId });
  if (projects.status !== "ok") return null;
  return projects.rows
    .filter((p) => p.status !== "completed")
    .map((p) => ({ id: p.id, title: p.title ?? p.id.slice(0, 8) }));
}

/** The project an offer's crew was put on, when the caller may read it (RLS). */
export async function loadAssignedProjectAction(input: { assignmentId: string }): Promise<string | null> {
  if (!UUID.test(input.assignmentId)) return null;
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from("team_assignments")
    .select("project_id")
    .eq("id", input.assignmentId)
    .maybeSingle();
  return !error && typeof data?.project_id === "string" ? data.project_id : null;
}

export type StartWorkResult =
  | { status: "ok"; projectId: string }
  | { status: TeamOfferRefusal | "invalid_title" | "no_company" | "project_not_created" };

/**
 * The client starts the work on ONE project of its own: one it already has
 * (`projectId`; the hand-off RPC proves it is theirs), or a new one (the same
 * create core and manage-projects gate as the projects page). Then the
 * existing hand-off puts the supplier's crew on it. If the hand-off is
 * refused, a just-created empty project is removed again, so a refusal
 * never leaves a stray project behind; an existing project is never touched.
 */
export async function startWorkFromOfferAction(input: {
  offerId: string;
  title?: string;
  projectId?: string;
  /** The need the screen shows this offer under (proven before it is used). */
  requestId?: string | null;
  expectedWorkspaceId?: string;
}): Promise<StartWorkResult> {
  // A new project uses the active company. Existing project IDs are instead
  // checked against the actual need, including authorized cross-workspace handoffs.
  if (!input.projectId) await refuseStaleWorkspace(input.expectedWorkspaceId);
  if (!UUID.test(input.offerId) || !optionalId(input.projectId) || !optionalId(input.requestId)) return BAD;
  const title = String(input.title ?? "").trim();
  const before = await loadOfferProgress(input.offerId);
  if (before.status === "ok" && before.rows[0]) {
    const blockers = startWorkBlockers(before.rows[0]);
    if (blockers.length > 0) return { status: blockers[0]! };
    // A repeated start on the chosen project answers with that project below.
    const { status } = before.rows[0];
    if (status !== "accepted" && !(status === "assigned" && input.projectId)) return { status: "offer_not_accepted" };
  }
  const company = await requireEmployerCompany();
  if (!company.ok) return { status: "no_company" };
  if (!hasOrganizationCapability(company.role, "manage-projects")) return { status: "not_authorized" };
  const refused = await projectRefusalOf(company.organizationId, input.offerId, input.projectId || null, input.requestId);
  if (refused) return { status: refused };
  if (input.projectId) {
    const handed = await handOffTeamOffer({ offerId: input.offerId, projectId: input.projectId });
    if (handed.status !== "ok") return { status: handed.status };
    // "Already assigned" is success when it is THIS project (the crew worked
    // there before, or the start was repeated); only another one refuses.
    if (
      handed.outcome === "already_assigned" &&
      (await loadAssignedProjectAction({ assignmentId: handed.assignmentId })) !== input.projectId
    ) {
      return { status: "already_started" };
    }
    revalidatePath("/", "layout");
    return { status: "ok", projectId: input.projectId };
  }
  const supabase = await createClient();
  const created = await insertProjectForCompany(supabase, company.companyId, { title, city: null });
  if (!created.ok) return { status: created.reason === "invalid_title" ? "invalid_title" : "project_not_created" };
  const handed = await handOffTeamOffer({ offerId: input.offerId, projectId: created.id });
  // A refusal, or a second start (the crew is already on another project):
  // the project created a moment ago would stay empty, so it goes again.
  if (handed.status !== "ok" || handed.outcome === "already_assigned") {
    const removed = await rollbackCreatedProject(supabase, created.id);
    if (!removed) console.error("[team-offer] start-work: the empty project could not be removed", { projectId: created.id });
    return { status: handed.status === "ok" ? "already_started" : handed.status };
  }
  revalidatePath("/", "layout");
  return { status: "ok", projectId: created.id };
}

// ── Agency candidates on an open need (owner decision 2026-11-22, item 3) ──

export type OfferCandidatesData =
  | {
      status: "ok";
      candidates: readonly OfferCandidate[];
      /** The supplier's own active roster when the acting organization is a
       *  staffing agency; null for anyone else (no picker is shown). */
      roster: readonly { workerId: string; label: string }[] | null;
      /** The agency's placement term the client must accept to choose one of
       *  its candidates; null when it states none, and for the supplier. */
      term: OfferTermView | null;
    }
  | { status: "needs_migration" | "unavailable" | "error" };

export async function loadOfferCandidatesAction(input: {
  offerId: string;
  side: "supplier" | "receiver";
}): Promise<OfferCandidatesData> {
  if (!UUID.test(input.offerId)) return { status: "error" };
  const r = await listOfferCandidates(input.offerId);
  if (r.status !== "ok") return { status: r.status };
  let roster: { workerId: string; label: string }[] | null = null;
  if (input.side === "supplier") {
    const ctx = await resolveEmployerCompanyContext();
    if (ctx.kind === "ok") {
      const supabase = await createClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: company } = await (supabase as any)
        .from("companies")
        .select("company_type")
        .eq("id", ctx.companyId)
        .maybeSingle();
      // The ONE agency rule (ORG-2): the type OR a declared workforce role.
      if (await readActsAsAgency(company?.company_type ?? null, ctx.organizationId)) {
        const workers = await listActiveCompanyWorkers(ctx.companyId);
        roster =
          workers.kind === "ok"
            ? workers.rows
                .filter((w) => w.status === "active")
                .map((w) => ({
                  workerId: w.workerId,
                  label: w.displayName ?? (w.email ? w.email.split("@")[0]! : `#${w.workerId.slice(0, 6)}`),
                }))
            : [];
      }
    }
  }
  let term: OfferTermView | null = null;
  if (input.side === "receiver" && r.rows.some((c) => c.canSelect)) {
    const stated = await readOpenNeedOfferTerm(input.offerId);
    if (stated) term = await placementTermView(stated.term, stated.agencyName, await getLocale());
  }
  return { status: "ok", candidates: r.rows, roster, term };
}

export async function addOfferCandidateAction(input: { offerId: string; workerId: string }) {
  if (!UUID.test(input.offerId) || !UUID.test(input.workerId)) return BAD;
  const result = await addOfferCandidate(input.offerId, input.workerId);
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}

export async function withdrawOfferCandidateAction(input: { candidateId: string }) {
  if (!UUID.test(input.candidateId)) return BAD;
  const result = await withdrawOfferCandidate(input.candidateId);
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}

export type MyOfferCandidaciesData =
  | { status: "ok"; rows: readonly MyOfferCandidacy[] }
  | { status: "needs_migration" | "unavailable" };

/** The worker's own proposals (read under their own session). */
export async function loadMyOfferCandidaciesAction(): Promise<MyOfferCandidaciesData> {
  const r = await listMyOfferCandidacies();
  return r.status === "ok" ? { status: "ok", rows: r.rows } : { status: r.status === "needs_migration" ? "needs_migration" : "unavailable" };
}

export type MyAgencyProposalChoicesData =
  | { status: "ok"; rows: readonly MyAgencyProposalChoice[] }
  | { status: "needs_migration" | "unavailable" };

/** The worker's own agencies and their "may propose me" setting (OI-198). */
export async function loadMyAgencyProposalChoicesAction(): Promise<MyAgencyProposalChoicesData> {
  const r = await listMyAgencyProposalChoices();
  return r.status === "ok" ? { status: "ok", rows: r.rows } : { status: r.status === "needs_migration" ? "needs_migration" : "unavailable" };
}

export async function setMyAgencyProposalChoiceAction(input: { agencyCompanyId: string; forbidden: boolean }) {
  if (!UUID.test(input.agencyCompanyId) || typeof input.forbidden !== "boolean") return BAD;
  const result = await setMyAgencyProposalChoice(input.agencyCompanyId, input.forbidden);
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}

export async function selectOfferCandidateAction(input: {
  candidateId: string;
  note?: string | null;
  /** The agency's placement term the client was shown and accepted. */
  acceptedTermId?: string | null;
}) {
  if (!UUID.test(input.candidateId)) return BAD;
  const result = await selectOfferCandidate(
    input.candidateId,
    input.note?.trim().slice(0, 500) || null,
    input.acceptedTermId && UUID.test(input.acceptedTermId) ? input.acceptedTermId : null,
  );
  if (result.status === "ok") revalidatePath("/", "layout");
  return result;
}
