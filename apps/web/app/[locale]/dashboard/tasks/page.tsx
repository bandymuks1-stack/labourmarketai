import { getTranslations, setRequestLocale } from "next-intl/server";

import { workerRowsByProfile } from "@/lib/operations/member-display-names";
import { PersonName } from "@/components/app/identity/person-name";
import { Link } from "@/lib/i18n/navigation";
import { createClient } from "@/lib/supabase/server";
import { readMyTeamWorkContexts } from "@/lib/projects/team-work-context";
import { getOwnWorkerId } from "@/lib/projects/worker-project-access";
import {
  readIndependentOrganizationsByProject,
  readOwnedWorkspaceIds,
} from "@/lib/journal/project-attribution-read";
import {
  PendingButton,
  PendingNativeButton,
} from "@/components/app/pending-submit";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { listManagedProjects } from "@/lib/projects/projects";
import {
  addTaskDependencyAction,
  assignWorkTaskAction,
  createWorkTaskAction,
  removeTaskDependencyAction,
  reopenWorkTaskAction,
  setWorkTaskStatusAction,
  updateWorkTaskAction,
} from "@/lib/tasks/task-actions";
import {
  WORK_TASK_DESCRIPTION_MAX,
  WORK_TASK_PRIORITIES,
  WORK_TASK_STATUSES,
  WORK_TASK_READ_LIMIT,
  WORK_TASK_TITLE_MAX,
  WORK_TASK_TITLE_MIN,
  deriveDependencyConflict,
  isBlockingStatus,
  isOpen,
  isOverdue,
  isTaskReservationAdvisory,
  type WorkTask,
  type WorkTaskStatus,
} from "@/lib/tasks/task-model";
import {
  getTaskCollaboration,
  listMyTasks,
  listMyTeamTasks,
  listProjectTasks,
  readLinkedWorkTask,
  type MyTasksResult,
} from "@/lib/tasks/tasks";
import {
  getTaskEvidenceByTask,
  listWorkerLinkableEntries,
} from "@/lib/journal/task-evidence";
import {
  deriveEvidenceSummary,
  deriveStageEvidenceRollup,
  evidenceHoursLabelValue,
  evidencePreview,
  hasAttributionConflict,
  isLinkableForTask,
  type StageEvidenceRollup,
} from "@/lib/journal/task-evidence-model";
import { checkTaskAssignmentReservation } from "@/lib/tasks/task-reservation";
import {
  ReservationNotice,
  type ReservationLabels,
} from "@/components/app/project-assignment-manager";
import {
  linkTaskEvidenceAction,
  unlinkTaskEvidenceAction,
} from "@/lib/journal/task-evidence-actions";
import {
  getTaskApprovalStates,
  getTaskOrganizations,
  listTaskApprovalDefinitions,
} from "@/lib/approvals/task-approvals";
import { requestTaskApprovalAction } from "@/lib/tasks/task-approval-actions";
import { listStagesForProjects } from "@/lib/projects/stages";
import {
  deriveWbs,
  flattenWbs,
  parentCandidates,
  type WbsNode,
} from "@/lib/projects/wbs";
import { suggestStageStatus } from "@/lib/projects/stage-rollup";
import { listVisibleActiveObjects } from "@/lib/objects/objects";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { listOrganizationMembers } from "@/lib/company/memberships";
import { createUtcFormatter } from "@/lib/time/display";
import { taskAnchorId } from "@/lib/projects/stage-gantt";
import { PageTitle } from "@/components/app/premium/page-title";
import { PageBack } from "@/components/app/premium/page-back";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/tasks", "tasks.title");


/**
 * Work tasks (control room PR D, capability gap map §3) — the role-aware
 * "my tasks" surface plus a simple accessible board view.
 *
 * Honest by construction:
 *  - reads come from the RLS-scoped work-task read service; writes go ONLY
 *    through the three gated RPCs (guard: lib/guards/work-tasks.test.ts);
 *  - while the owner-gated D2 migration is unapplied the page shows the calm
 *    "preparing — not available yet" state (the bookings/handover pattern) —
 *    no fake rows, no fake controls;
 *  - every control is a REAL action: status transitions and edits are
 *    NATIVE-NAV server-action forms that redirect back with an honest
 *    `?notice=` outcome; view switching is plain searchParams links
 *    (keyboard accessible, no drag-and-drop library, no client state);
 *  - the board is four columns of the same real rows (todo / in progress /
 *    blocked / done) — links and forms only.
 */

export const dynamic = "force-dynamic";

const UUID_RX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NOTICES = new Set([
  "created",
  "updated",
  "invalid",
  "needs_migration",
  "not_authorized",
  "not_found",
  "limit_reached",
  "cycle",
  "invalid_structure",
  "relink_required",
  "evidence_mismatch",
  "error",
  "evidence_linked",
  "evidence_unlinked",
  "approval_requested",
]);

const OPEN_GROUPS: readonly WorkTaskStatus[] = [
  "todo",
  "in_progress",
  "blocked",
];
const CLOSED_GROUPS: readonly WorkTaskStatus[] = ["done", "cancelled"];
const BOARD_COLUMNS: readonly WorkTaskStatus[] = [
  "todo",
  "in_progress",
  "blocked",
  "done",
];

/** Which forward transitions each status honestly offers (forms rendered
 *  per task). Reopening finished work is NOT a plain transition any more —
 *  it is the gated reopen action (managing roles), rendered separately. */
const TRANSITIONS: Record<
  WorkTaskStatus,
  readonly { action: string; to: WorkTaskStatus }[]
> = {
  todo: [
    { action: "start", to: "in_progress" },
    { action: "block", to: "blocked" },
    { action: "cancel", to: "cancelled" },
  ],
  in_progress: [
    { action: "complete", to: "done" },
    { action: "block", to: "blocked" },
    { action: "cancel", to: "cancelled" },
  ],
  blocked: [
    { action: "unblock", to: "todo" },
    { action: "cancel", to: "cancelled" },
  ],
  done: [],
  cancelled: [],
};

const CHIP_BASE =
  "inline-flex min-h-11 items-center rounded-md border px-3 py-1.5 font-mono text-meta uppercase tracking-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const CHIP_ACTIVE = "border-brand-blue text-brand-blue";
const CHIP_IDLE = "border-ink-500 text-text-secondary hover:border-brand-blue";

function tasksHref(opts: {
  view?: "board" | null;
  project?: string | null;
  closed?: boolean;
  /** Stage filter inside a project: a stage id or "none" (unstaged). */
  stage?: string | null;
}): string {
  const params = new URLSearchParams();
  if (opts.view === "board") params.set("view", "board");
  if (opts.project) params.set("project", opts.project);
  if (opts.project && opts.stage) params.set("stage", opts.stage);
  if (opts.closed) params.set("closed", "1");
  const qs = params.toString();
  return qs ? `/dashboard/tasks?${qs}` : "/dashboard/tasks";
}

const TASK_FIGURES = [...WORK_TASK_STATUSES, "open", "overdue"] as const;
type TaskFigure = (typeof TASK_FIGURES)[number];

/** Swallow a rejection for an unused early read only; awaiting `p` still rejects. */
function quiet<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

export default async function TasksPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    view?: string;
    project?: string;
    stage?: string;
    status?: string;
    closed?: string;
    notice?: string;
    advisory?: string;
    n?: string;
    reservation?: string;
    rtask?: string;
    /** Deep link from the project timeline / planning: highlight this task. */
    task?: string | string[];
    /** Deep link from a project's first step: open the create form. */
    create?: string;
  }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const sp = await searchParams;
  const attentionOnly = sp.view === "attention" && sp.task === undefined;
  // One figure's own records: a status, every open task, or the overdue ones.
  const only: TaskFigure | null =
    !attentionOnly && sp.task === undefined && (TASK_FIGURES as readonly string[]).includes(sp.status ?? "")
      ? (sp.status as TaskFigure)
      : null;
  const view = attentionOnly ? "attention" : sp.view === "board" ? "board" : "my";
  const now = new Date();
  const projectFilter =
    !attentionOnly && sp.project && UUID_RX.test(sp.project) ? sp.project : null;
  const stageFilter =
    projectFilter && sp.stage && (sp.stage === "none" || UUID_RX.test(sp.stage))
      ? sp.stage
      : null;
  const showClosed = sp.closed === "1";
  const highlightTaskId = typeof sp.task === "string" && UUID_RX.test(sp.task) ? sp.task.toLowerCase() : null;
  const notice = sp.notice && NOTICES.has(sp.notice) ? sp.notice : null;

  const t = await getTranslations("tasks");
  const tRes = await getTranslations("projects.assign.reservation");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const meId = user?.id ?? null;

  // ADVISORY notes carried by a successful write's redirect (SEP-2 — they
  // inform, they never block). Codes and a count only; any detail is
  // re-derived here under the viewer's own session.
  const blockersOpenAdvisory =
    sp.advisory === "blockers_open" && /^\d{1,2}$/.test(sp.n ?? "")
      ? Number(sp.n)
      : 0;
  // Every read below that does not need another read's result starts NOW,
  // in one wave, under the same session and RLS as before. They used to run
  // one after another (up to nine serial round trips before the first byte).
  // Each early promise gets a no-op catch only so an unused one never leaves
  // an unhandled rejection; the later `await` still sees the same value or
  // error as before.
  const reservationRead = quiet(
    isTaskReservationAdvisory(sp.reservation) && sp.rtask && UUID_RX.test(sp.rtask)
      ? checkTaskAssignmentReservation(supabase, sp.rtask)
      : Promise.resolve(null),
  );
  const teamContextsRead = quiet(readMyTeamWorkContexts(supabase));
  // The caller's own worker id, then the two reads that need it, together.
  const ownWorkerReads = quiet(
    getOwnWorkerId().then((ownWorkerId) =>
      ownWorkerId
        ? Promise.all([
            readIndependentOrganizationsByProject(supabase, ownWorkerId),
            readOwnedWorkspaceIds(supabase, ownWorkerId),
          ])
        : ([new Map<string, string[]>(), []] as [Map<string, string[]>, string[]]),
    ),
  );
  const employerCtxRead = quiet(resolveEmployerCompanyContext());
  // Assign-to-other picker data starts the moment the active workspace is known.
  const membersReadP = quiet(
    employerCtxRead.then((ctx) => (ctx.kind === "ok" ? listOrganizationMembers(ctx.organizationId) : null)),
  );
  const linkableEntriesRead = quiet(listWorkerLinkableEntries());
  const approvalDefinitionsRead = quiet(listTaskApprovalDefinitions());
  const reservationAdvisory = await reservationRead;
  const reservationLabels: ReservationLabels = {
    reservationCollidesTitle: tRes("collidesTitle"),
    reservationNotBlocking: tRes("notBlocking"),
    reservationUnknown: tRes("unknown"),
    reservationAlternativesTitle: tRes("alternativesTitle"),
    reservationSwap: tRes("swap"),
    reservationUndo: tRes("undo"),
    reservationKeep: tRes("keep"),
    reservationSource: {
      project: tRes("source.project"),
      booking: tRes("source.booking"),
      trip: tRes("source.trip"),
      absence: tRes("source.absence"),
      plan: tRes("source.plan"),
    },
  };

  const [
    myResult,
    projectResult,
    allManagedProjects,
    objectsRead,
    employerCtx,
    teamTasksRead,
  ] =
    await Promise.all([
      listMyTasks(attentionOnly ? now : undefined),
      projectFilter
        ? listProjectTasks(projectFilter)
        : Promise.resolve<MyTasksResult | null>(null),
      listManagedProjects(),
      listVisibleActiveObjects(),
      employerCtxRead,
      // Tasks reached through a team that is ACTIVELY assigned to the task or
      // its work object (20261003150700) - shown with a visible "via team" tag.
      attentionOnly ? Promise.resolve({ tasks: [], viaTeamByTask: new Map<string, string>() }) : listMyTeamTasks(),
    ]);
  const viaTeamByTask = teamTasksRead.viaTeamByTask;
  // Team organizations through which the caller reaches each project (their own
  // contexts, resolved by the database): a team member's journal entry carries
  // the TEAM's organization, which is a legitimate evidence context for the task.
  const teamOrgsByProject = new Map<string, string[]>();
  for (const c of await teamContextsRead) {
    const list = teamOrgsByProject.get(c.project_id) ?? [];
    if (!list.includes(c.team_org_id)) list.push(c.team_org_id);
    teamOrgsByProject.set(c.project_id, list);
  }
  // Own-workspace organizations through which the caller reaches a CLIENT's
  // project as an independent provider (active person assignment): an entry
  // journaled from that workspace is a legitimate evidence context too. The
  // link RPC stays the final authority.
  const [independentOrgsByProject, ownWorkspaceIds] = await ownWorkerReads;
  const myOwnTaskIds = new Set(
    myResult.status === "ok" ? myResult.tasks.map((task) => task.id) : [],
  );
  const teamOnlyTasks = teamTasksRead.tasks.filter((task) => !myOwnTaskIds.has(task.id));
  const taskAlreadyListed = highlightTaskId !== null && (
    myOwnTaskIds.has(highlightTaskId) ||
    teamOnlyTasks.some((task) => task.id === highlightTaskId) ||
    (projectResult?.status === "ok" && projectResult.tasks.some((task) => task.id === highlightTaskId))
  );
  const linkedResult = meId && highlightTaskId && !taskAlreadyListed
    ? await readLinkedWorkTask(supabase, highlightTaskId, projectFilter)
    : null;
  const linkedTask = linkedResult?.status === "ok" ? linkedResult.tasks[0] : undefined;

  // Train D — archived filtering: completed projects accept no new tasks;
  // the pickers only offer active work.
  const managedProjects = allManagedProjects.filter(
    (p) => p.status !== "completed",
  );
  const managedProjectById = new Map(managedProjects.map((p) => [p.id, p]));

  // Assign-to-other picker data: the ACTIVE workspace's live members.
  // Rendered only for tasks of projects in that same organization, so a
  // multi-org manager never sees the wrong roster offered.
  const membersRead = await membersReadP;
  const orgMembers =
    membersRead && membersRead.kind === "ok"
      ? membersRead.members
          .filter((m) => m.status === "active")
          .map((m) => ({
            profileId: m.profileId,
            name: m.fullName ?? m.email ?? m.profileId.slice(0, 8),
          }))
      : [];
  const memberNameById = new Map(orgMembers.map((m) => [m.profileId, m.name]));
  // Whose page each assignee's name opens: only people this viewer can read.
  const memberWorkerById = await workerRowsByProfile(
    supabase,
    orgMembers.map((m) => m.profileId),
  );
  const employerOrgId =
    employerCtx.kind === "ok" ? employerCtx.organizationId : null;

  // Object picker + labels (RLS member-visible; empty pre-apply).
  const visibleObjects = objectsRead.kind === "ok" ? objectsRead.rows : [];
  const objectNameById = new Map(visibleObjects.map((o) => [o.id, o.name]));

  // Dependencies + history for every listed task — one bounded read.
  const listedIds = [
    ...new Set([
      ...(linkedTask ? [linkedTask.id] : []),
      ...(myResult.status === "ok" ? myResult.tasks.map((t) => t.id) : []),
      ...teamOnlyTasks.map((t) => t.id),
      ...(projectResult && projectResult.status === "ok"
        ? projectResult.tasks.map((t) => t.id)
        : []),
    ]),
  ];
  // Collaboration, stages and the evidence wave need only the listed tasks:
  // they start together below (they used to be three serial waves).
  const collaborationRead = quiet(getTaskCollaboration(listedIds));

  // PROJECT → STAGE → TASK → SUBTASK structure. Shown ONLY when the
  // stage/subtask columns were actually readable (honest degradation: before
  // the migration is applied no stage/parent control and no WBS appears).
  const structure =
    myResult.status === "ok" &&
    myResult.structure === true &&
    (!projectResult ||
      (projectResult.status === "ok" && projectResult.structure === true));
  const allTasks: WorkTask[] = [
    ...new Map(
      [
        ...(linkedTask ? [linkedTask] : []),
        ...(myResult.status === "ok" ? myResult.tasks : []),
        ...teamOnlyTasks,
        ...(projectResult && projectResult.status === "ok"
          ? projectResult.tasks
          : []),
      ].map((task) => [task.id, task] as const),
    ).values(),
  ];
  const stagesRead = structure
    ? listStagesForProjects([
        ...new Set(
          [
            ...allTasks.map((task) => task.projectId),
            projectFilter,
          ].filter((p): p is string => typeof p === "string"),
        ),
      ])
    : Promise.resolve<Awaited<ReturnType<typeof listStagesForProjects>>>({});
  // Evidence for every listed task + the caller's own attachable journal
  // entries — two bounded reads for the whole page, never per card.
  const [
    collaboration,
    stagesByProject,
    evidence,
    linkableEntries,
    approvals,
    approvalDefinitions,
    taskOrganizations,
  ] = await Promise.all([
    collaborationRead,
    stagesRead,
    getTaskEvidenceByTask(listedIds),
    linkableEntriesRead,
    // Chain step B: a task's approval is a NORMAL workflow instance
    // (context_entity_type='work_task'). No task-specific approval store.
    getTaskApprovalStates(listedIds),
    approvalDefinitionsRead,
    // A task may only travel through a flow of its OWN organization.
    getTaskOrganizations(listedIds),
  ]);
  const stageNameById = new Map(
    Object.values(stagesByProject)
      .flat()
      .map((s) => [s.id, s.name] as const),
  );

  const dateFmt = createUtcFormatter(locale, { dateStyle: "medium" });

  /* ---------------------------------------------------------------- */
  /* Shared render helpers (server-side, pure presentation)            */
  /* ---------------------------------------------------------------- */

  const priorityTone: Record<WorkTask["priority"], string> = {
    high: "border-brand-orange/50 text-brand-orange",
    normal: "border-ink-500 text-text-secondary",
    low: "border-ink-500 text-text-muted",
  };

  function hiddenContext() {
    return (
      <>
        <input type="hidden" name="locale" value={locale} />
        {view !== "my" ? (
          <input type="hidden" name="view" value={view} />
        ) : null}
        {projectFilter ? (
          <input type="hidden" name="project" value={projectFilter} />
        ) : null}
      </>
    );
  }

  /**
   * Evidence attached to one task. Three honest states:
   *  - the migration is unapplied  → one calm line, no controls;
   *  - nothing attached yet        → the real empty state;
   *  - attached records            → counts, never a score (§19), with
   *    confirmed / not-confirmed shown per record exactly as the journal
   *    reports it.
   */
  function EvidenceBlock({ task }: { task: WorkTask }) {
    if (evidence.status === "needs-migration") {
      return (
        <p
          className="text-xs text-text-muted"
          data-testid={`task-evidence-unavailable-${task.id}`}
        >
          {t("evidence.unavailable")}
        </p>
      );
    }
    // FAILED IS NOT EMPTY (SEP-7): an unread evidence set says so - it never
    // renders as "no Work Journal record is attached".
    if (evidence.status === "unreadable") {
      return (
        <p
          className="text-xs text-text-muted"
          data-testid={`task-evidence-unreadable-${task.id}`}
        >
          {t("evidence.unreadable")}
        </p>
      );
    }

    const items = evidence.itemsByTask[task.id] ?? [];
    const summary = deriveEvidenceSummary(items);
    const attachedIds = new Set(items.map((i) => i.entryId));
    const evidenceTaskOrg = taskOrganizations.get(task.id) ?? null;
    const attachable = linkableEntries.filter(
      (e) =>
        !attachedIds.has(e.entryId) &&
        isLinkableForTask(e, {
          projectId: task.projectId,
          organizationId: evidenceTaskOrg,
          teamOrganizationIds: task.projectId ? (teamOrgsByProject.get(task.projectId) ?? []) : [],
          independentOrganizationIds: task.projectId
            ? (independentOrgsByProject.get(task.projectId) ?? [])
            : [],
          ownWorkspaceOrganizationIds: ownWorkspaceIds,
        }),
    );

    return (
      <section
        className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/40 p-2"
        data-testid={`task-evidence-${task.id}`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="text-xs font-medium text-text-secondary">
            {t("evidence.title")}
          </h4>
          {summary.total > 0 ? (
            <span className="text-xs text-text-muted">
              {t("evidence.summary", {
                total: summary.total,
                confirmed: summary.confirmed,
              })}
            </span>
          ) : null}
        </div>

        {items.length === 0 ? (
          <p className="text-xs text-text-muted">{t("evidence.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {items.map((item) => (
              <li
                key={item.linkId}
                className="flex flex-wrap items-start justify-between gap-2 text-xs text-text-secondary"
              >
                <span className="min-w-0 break-words">
                  <span
                    className={
                      item.confirmedAt
                        ? "text-state-success"
                        : "text-text-muted"
                    }
                  >
                    {item.confirmedAt
                      ? t("evidence.confirmed")
                      : t("evidence.unconfirmed")}
                  </span>
                  {item.confirmedAt ? (
                    <>
                      {" "}
                      {dateFmt(item.confirmedAt)}
                    </>
                  ) : null}
                  {" · "}
                  {dateFmt(item.entryCreatedAt)}
                  {item.authorName ? (
                    <>
                      {" · "}
                      {t("evidence.by", { name: item.authorName })}
                    </>
                  ) : null}
                  {evidenceHoursLabelValue(item.entryHours) ? (
                    <>
                      {" · "}
                      {t("evidence.hours", {
                        hours: evidenceHoursLabelValue(item.entryHours) ?? "",
                      })}
                    </>
                  ) : null}
                  {item.photoCount > 0 ? (
                    <>
                      {" · "}
                      {t("evidence.photos", { count: item.photoCount })}
                    </>
                  ) : null}
                  {hasAttributionConflict(item, task.projectId) ? (
                    <>
                      {" · "}
                      <span
                        className="text-state-warning"
                        data-testid={`task-evidence-conflict-${item.linkId}`}
                      >
                        {t("structure.attributionConflict")}
                      </span>
                    </>
                  ) : null}
                  <br />
                  {evidencePreview(item.originalText)}
                </span>
                <form action={unlinkTaskEvidenceAction}>
                  {hiddenContext()}
                  <input type="hidden" name="linkId" value={item.linkId} />
                  <PendingNativeButton
                    type="submit"
                    className="inline-flex min-h-11 items-center text-text-muted underline decoration-dotted underline-offset-2 hover:text-state-danger"
                    data-testid={`task-evidence-unlink-${item.linkId}`}
                  >
                    {t("evidence.unlink")}
                  </PendingNativeButton>
                </form>
              </li>
            ))}
          </ul>
        )}

        {/* Attach one of MY OWN journal records. Somebody else's work is
            never attachable from here — that claim belongs in the manager
            review chain, not in a picker. */}
        {attachable.length > 0 ? (
          <form
            action={linkTaskEvidenceAction}
            className="flex flex-wrap items-center gap-2"
          >
            {hiddenContext()}
            <input type="hidden" name="taskId" value={task.id} />
            <label className="sr-only" htmlFor={`evidence-entry-${task.id}`}>
              {t("evidence.linkCta")}
            </label>
            <select
              id={`evidence-entry-${task.id}`}
              name="entryId"
              required
              defaultValue=""
              className="min-w-0 flex-1 rounded-md border border-ink-600 bg-ink-900 px-2 py-1 text-xs text-text-primary"
              data-testid={`task-evidence-select-${task.id}`}
            >
              <option value="" disabled>
                {t("evidence.linkCta")}
              </option>
              {attachable.map((e) => (
                <option key={e.entryId} value={e.entryId}>
                  {dateFmt(e.createdAt)} —{" "}
                  {evidencePreview(e.originalText, 60)}
                </option>
              ))}
            </select>
            <PendingNativeButton
              type="submit"
              className="rounded-md border border-ink-500 px-2 py-1 text-xs text-text-secondary hover:text-text-primary"
              data-testid={`task-evidence-link-${task.id}`}
            >
              {t("evidence.linkSubmit")}
            </PendingNativeButton>
          </form>
        ) : linkableEntries.length === 0 ? (
          <p className="text-xs text-text-muted">{t("evidence.noLinkable")}</p>
        ) : null}
      </section>
    );
  }

  /**
   * A task's approval, read from the canonical workflow engine. Four honest
   * states, no invented fifth:
   *  - the context-widening migration is unapplied → nothing is offered;
   *  - the org has authored no work_task flow → say exactly that, never
   *    invent a default approver;
   *  - an approval exists → show ITS status, which is the only truth;
   *  - otherwise → offer to send this task for approval.
   */
  function ApprovalBlock({ task }: { task: WorkTask }) {
    if (approvals.status === "needs-migration") return null;

    const state = approvals.byTask[task.id];

    if (state) {
      const tone =
        state.status === "approved"
          ? "text-state-success"
          : state.status === "rejected"
            ? "text-state-danger"
            : "text-text-secondary";
      return (
        <p
          className="text-xs text-text-muted"
          data-testid={`task-approval-${task.id}`}
        >
          {t("approval.label")}:{" "}
          <span className={tone}>{t(`approval.status.${state.status}`)}</span>
          {state.status === "pending" && state.currentStepOrder !== null ? (
            <> · {t("approval.atStep", { step: state.currentStepOrder })}</>
          ) : null}
        </p>
      );
    }

    // Only work that is finished is worth approving — offering it on a todo
    // would be asking an approver to sign off on nothing.
    if (task.status !== "done") return null;

    // Only this task's OWN organization's flows. A task with no organization
    // spine has none, and is offered none — the engine refuses it anyway.
    const taskOrg = taskOrganizations.get(task.id) ?? null;
    const flowsForTask = taskOrg
      ? approvalDefinitions.filter((d) => d.organizationId === taskOrg)
      : [];

    if (flowsForTask.length === 0) {
      return (
        <p
          className="text-xs text-text-muted"
          data-testid={`task-approval-none-${task.id}`}
        >
          {t("approval.noFlow")}
        </p>
      );
    }

    return (
      <form
        action={requestTaskApprovalAction}
        className="flex flex-wrap items-center gap-2"
      >
        {hiddenContext()}
        <input type="hidden" name="taskId" value={task.id} />
        <label className="sr-only" htmlFor={`approval-def-${task.id}`}>
          {t("approval.request")}
        </label>
        <select
          id={`approval-def-${task.id}`}
          name="definitionId"
          required
          defaultValue={flowsForTask.length === 1 ? flowsForTask[0].id : ""}
          className="min-w-0 flex-1 rounded-md border border-ink-600 bg-ink-900 px-2 py-1 text-xs text-text-primary"
          data-testid={`task-approval-select-${task.id}`}
        >
          <option value="" disabled>
            {t("approval.chooseFlow")}
          </option>
          {flowsForTask.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <PendingNativeButton
          type="submit"
          className="rounded-md border border-ink-500 px-2 py-1 text-xs text-text-secondary hover:text-text-primary"
          data-testid={`task-approval-request-${task.id}`}
        >
          {t("approval.request")}
        </PendingNativeButton>
      </form>
    );
  }

  const DEPTH_INDENT = ["", "", "ml-4", "ml-8"] as const;

  function TaskCard({
    task,
    wbsLabel = null,
    depth = 1,
  }: {
    task: WorkTask;
    /** Derived WBS number ("1.2"); null = no number (never faked). */
    wbsLabel?: string | null;
    /** 1 = task, 2 = subtask, 3 = sub-subtask — indentation only. */
    depth?: number;
  }) {
    const stageName = task.stageId
      ? (stageNameById.get(task.stageId) ?? null)
      : null;
    const taskStages = task.projectId
      ? (stagesByProject[task.projectId] ?? [])
      : [];
    const parentOptions =
      structure && task.projectId
        ? parentCandidates(allTasks, {
            id: task.id,
            projectId: task.projectId,
          })
        : [];
    const overdue = isOpen(task.status) && isOverdue(task.dueAt, now);
    const blockers = collaboration.blockersByTask[task.id] ?? [];
    const openBlockers = blockers.filter((b) => isBlockingStatus(b.status));
    const dependencyConflict = deriveDependencyConflict(task, blockers);
    const events = collaboration.eventsByTask[task.id] ?? [];
    const objectName = task.objectId
      ? (objectNameById.get(task.objectId) ?? null)
      : null;

    // Managing authority MIRRORS the RPC matrix (server re-checks anyway):
    // manager of the linked project, or the creator of a personal task.
    const canManageTask =
      (task.projectId !== null && managedProjectById.has(task.projectId)) ||
      (task.projectId === null && task.createdBy === meId);
    // The assign picker offers the ACTIVE workspace roster — only for tasks
    // of projects in that same organization (multi-org safety).
    const taskProject = task.projectId
      ? (managedProjectById.get(task.projectId) ?? null)
      : null;
    const canAssignOthers =
      collaboration.available &&
      taskProject !== null &&
      taskProject.organizationId !== null &&
      taskProject.organizationId === employerOrgId &&
      orgMembers.length > 0;

    const assigneeLabel =
      task.assigneeProfileId === null
        ? t("assignee.unassigned")
        : task.assigneeProfileId === meId
          ? t("assignee.you")
          : (memberNameById.get(task.assigneeProfileId) ?? t("assignee.member"));

    return (
      <li
        id={taskAnchorId(task.id)}
        className={`flex scroll-mt-24 flex-col gap-2 rounded-md border bg-ink-800/30 p-3 ${DEPTH_INDENT[Math.min(depth, 3)] ?? ""} target:border-brand-blue target:ring-1 target:ring-brand-blue ${
          highlightTaskId === task.id
            ? "border-brand-blue ring-1 ring-brand-blue"
            : "border-ink-500"
        }`}
        data-testid={`task-card-${task.id}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-semibold text-text-primary">
            {wbsLabel ? (
              <span
                className="mr-2 font-mono text-meta tabular-nums text-text-muted"
                data-testid={`task-wbs-${task.id}`}
              >
                {wbsLabel}
              </span>
            ) : null}
            {task.title}
            {viaTeamByTask.get(task.id) ? (
              <span
                className="ml-2 font-mono text-meta font-normal uppercase tracking-label text-text-muted"
                data-testid={`task-via-team-${task.id}`}
              >
                {t("viaTeam", { team: viaTeamByTask.get(task.id) ?? "" })}
              </span>
            ) : null}
          </p>
          <span
            className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${priorityTone[task.priority]}`}
          >
            {t(`priority.${task.priority}`)}
          </span>
        </div>

        {task.description ? (
          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-text-secondary">
            {task.description}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <span>{t(`status.${task.status}`)}</span>
          <span data-testid={`task-assignee-${task.id}`}>
            {t("assignee.label")}:{" "}
            <PersonName
              name={assigneeLabel}
              workerId={
                task.assigneeProfileId !== null && task.assigneeProfileId !== meId
                  ? (memberWorkerById.get(task.assigneeProfileId)?.workerId ?? null)
                  : null
              }
            />
          </span>
          {task.dueAt ? (
            <span className={overdue ? "text-state-danger" : undefined}>
              {t("dueLabel")}: {dateFmt(task.dueAt)}
            </span>
          ) : null}
          {overdue ? (
            <span
              className="inline-flex items-center rounded-full border border-state-danger/50 bg-state-danger/10 px-2 py-0.5 text-state-danger"
              data-testid="task-flag-overdue"
            >
              {t("flags.overdue")}
            </span>
          ) : null}
          {task.status === "blocked" ? (
            <span
              className="inline-flex items-center rounded-full border border-state-warning/50 bg-state-warning/10 px-2 py-0.5 text-state-warning"
              data-testid="task-flag-blocked"
            >
              {t("flags.blocked")}
            </span>
          ) : null}
          {openBlockers.length > 0 ? (
            <span
              className="inline-flex items-center rounded-full border border-state-warning/50 bg-state-warning/10 px-2 py-0.5 text-state-warning"
              data-testid={`task-flag-waiting-${task.id}`}
            >
              {t("dependencies.waitingOn", { n: openBlockers.length })}
            </span>
          ) : null}
          {structure && task.parentTaskId ? (
            <span
              className="inline-flex items-center rounded-full border border-ink-500 px-2 py-0.5"
              data-testid={`task-subtask-${task.id}`}
            >
              {t("structure.subtask")}
            </span>
          ) : null}
          {stageName ? (
            <Link
              href={`/dashboard/tasks?project=${task.projectId}&stage=${task.stageId}` as "/dashboard"}
              className="inline-flex min-h-11 items-center rounded-full border border-ink-500 px-2 py-0.5 hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
              data-testid={`task-stage-${task.id}`}
            >
              {t("structure.stageLabel")}: {stageName}
            </Link>
          ) : null}
          {objectName ? (
            <span
              className="inline-flex items-center rounded-full border border-ink-500 px-2 py-0.5"
              data-testid={`task-object-${task.id}`}
            >
              {t("objectLabel")}: {objectName}
            </span>
          ) : null}
          {task.projectId ? (
            <Link
              href={
                `/dashboard/tasks?project=${task.projectId}` as "/dashboard"
              }
              className="underline decoration-dotted underline-offset-2 hover:text-brand-blue"
            >
              {t("projectLinked")}
            </Link>
          ) : null}
        </div>

        {/* ADVISORY dependency conflicts (SEP-2 — never blocks): derived from
            the blocker rows the caller can actually read. */}
        {dependencyConflict.hasConflict ? (
          <ul
            className="flex flex-col gap-1 rounded-md border border-state-warning/50 bg-state-warning/10 px-2 py-1.5 text-xs text-text-primary"
            data-testid={`task-dependency-conflict-${task.id}`}
          >
            {dependencyConflict.startedBeforeBlockers ? (
              <li className="break-words">
                {t("dependencies.startedBeforeBlocker", {
                  n: dependencyConflict.openBlockers,
                })}
              </li>
            ) : null}
            {dependencyConflict.dueBeforeBlockerDue ? (
              <li className="break-words">{t("dependencies.dueBeforeBlocker")}</li>
            ) : null}
          </ul>
        ) : null}

        {/* Dependencies — real edges from task_dependencies; a blocker RLS
            hides renders as an honest "not visible" line, never invented. */}
        {blockers.length > 0 ? (
          <ul
            className="flex flex-col gap-1 rounded-md border border-ink-600 bg-ink-800/40 p-2"
            data-testid={`task-blockers-${task.id}`}
          >
            {blockers.map((b) => (
              <li
                key={b.blockerTaskId}
                className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary"
              >
                <span className="min-w-0 break-words">
                  {t("dependencies.blockedBy")}:{" "}
                  {b.title ?? t("dependencies.hidden")}
                  {b.status ? (
                    <span
                      className={
                        isBlockingStatus(b.status)
                          ? " text-state-warning"
                          : " text-state-success"
                      }
                    >
                      {" "}
                      ({t(`status.${b.status}`)})
                    </span>
                  ) : null}
                </span>
                {canManageTask ? (
                  <form action={removeTaskDependencyAction}>
                    {hiddenContext()}
                    <input type="hidden" name="taskId" value={task.id} />
                    <input
                      type="hidden"
                      name="blockerTaskId"
                      value={b.blockerTaskId}
                    />
                    <PendingNativeButton
                      type="submit"
                      className="text-text-muted underline decoration-dotted underline-offset-2 hover:text-state-danger"
                      data-testid={`task-dep-remove-${task.id}-${b.blockerTaskId}`}
                    >
                      {t("dependencies.remove")}
                    </PendingNativeButton>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {/* Evidence — Work Journal records attached to this task. The journal
            stays the ONE place work evidence is born; this only shows which
            task a record proves. Confirmation state is READ from the journal
            and never inferred here (§7): attaching proves nothing on its own. */}
        <EvidenceBlock task={task} />

        {/* Approval — the canonical workflow engine, not a task-local status.
            If the instance says approved, the task is approved. */}
        <ApprovalBlock task={task} />

        {/* Status transitions — every control a real RPC-backed action. */}
        <div className="flex flex-wrap items-center gap-2">
          {TRANSITIONS[task.status].map(({ action, to }) => (
            <form key={action} action={setWorkTaskStatusAction}>
              {hiddenContext()}
              <input type="hidden" name="taskId" value={task.id} />
              <input type="hidden" name="status" value={to} />
              <PendingButton
                type="submit"
                variant="secondary"
                size="sm"
                data-testid={`task-action-${action}-${task.id}`}
              >
                {t(`actions.${action}`)}
              </PendingButton>
            </form>
          ))}
          {/* Reopen — the gated managing act (done → in progress,
              cancelled → todo). Rendered only where the RPC would allow it;
              the server re-checks regardless. */}
          {(task.status === "done" || task.status === "cancelled") &&
          canManageTask ? (
            <form action={reopenWorkTaskAction}>
              {hiddenContext()}
              <input type="hidden" name="taskId" value={task.id} />
              <PendingButton
                type="submit"
                variant="secondary"
                size="sm"
                data-testid={`task-action-reopen-${task.id}`}
              >
                {t("actions.reopen")}
              </PendingButton>
            </form>
          ) : null}
        </div>

        {/* Assign-to-other — managing roles hand the task to a live org
            member (assign_work_task_v1 re-checks server-side; the durable
            work_task_assigned event notifies the new assignee). */}
        {canAssignOthers ? (
          <form
            action={assignWorkTaskAction}
            className="flex flex-wrap items-center gap-2"
            data-testid={`task-assign-form-${task.id}`}
          >
            {hiddenContext()}
            <input type="hidden" name="taskId" value={task.id} />
            <label className="flex items-center gap-2 text-xs text-text-secondary">
              {t("assignForm.label")}
              <Select
                name="assigneeProfileId"
                defaultValue={task.assigneeProfileId ?? ""}
              >
                <option value="">{t("assignee.unassigned")}</option>
                {orgMembers.map((m) => (
                  <option key={m.profileId} value={m.profileId}>
                    {m.profileId === meId ? t("assignee.you") : m.name}
                  </option>
                ))}
              </Select>
            </label>
            <PendingButton
              type="submit"
              variant="secondary"
              size="sm"
              data-testid={`task-assign-save-${task.id}`}
            >
              {t("assignForm.save")}
            </PendingButton>
          </form>
        ) : null}

        {/* Add a dependency — pick an open blocker among MY visible tasks;
            the RPC rejects cycles and cross-org edges server-side. */}
        {canManageTask && collaboration.available && isOpen(task.status) ? (
          (() => {
            const existing = new Set(blockers.map((b) => b.blockerTaskId));
            const candidates = myTasks.filter(
              (c) =>
                c.id !== task.id && isOpen(c.status) && !existing.has(c.id),
            );
            if (candidates.length === 0) return null;
            return (
              <form
                action={addTaskDependencyAction}
                className="flex flex-wrap items-center gap-2"
                data-testid={`task-dep-add-form-${task.id}`}
              >
                {hiddenContext()}
                <input type="hidden" name="taskId" value={task.id} />
                <label className="flex items-center gap-2 text-xs text-text-secondary">
                  {t("dependencies.addLabel")}
                  <Select name="blockerTaskId" defaultValue="">
                    <option value="" disabled>
                      —
                    </option>
                    {candidates.slice(0, 50).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </Select>
                </label>
                <PendingButton
                  type="submit"
                  variant="secondary"
                  size="sm"
                  data-testid={`task-dep-add-save-${task.id}`}
                >
                  {t("dependencies.add")}
                </PendingButton>
              </form>
            );
          })()
        ) : null}

        {/* Bounded field edit — native <details>, keyboard accessible. */}
        <details className="rounded-md border border-ink-600 bg-ink-800/40 p-2">
          <summary className="cursor-pointer text-xs text-text-secondary">
            {t("actions.details")}
          </summary>
          <form
            action={updateWorkTaskAction}
            className="mt-2 flex flex-col gap-2"
          >
            {hiddenContext()}
            <input type="hidden" name="taskId" value={task.id} />
            <label className="flex flex-col gap-1">
              <Label>{t("form.titleLabel")}</Label>
              <Input
                name="title"
                defaultValue={task.title}
                minLength={WORK_TASK_TITLE_MIN}
                maxLength={WORK_TASK_TITLE_MAX}
                required
              />
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.descriptionLabel")}</Label>
              <textarea
                name="description"
                defaultValue={task.description ?? ""}
                maxLength={WORK_TASK_DESCRIPTION_MAX}
                rows={3}
                className="w-full rounded-md border border-ink-500 bg-ink-700 px-4 py-3 text-sm text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-brand-blue"
              />
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.priorityLabel")}</Label>
              <Select name="priority" defaultValue={task.priority}>
                {WORK_TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`priority.${p}`)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.dueLabel")}</Label>
              <Input
                name="dueDate"
                type="date"
                defaultValue={task.dueAt ? task.dueAt.slice(0, 10) : ""}
              />
            </label>
            {structure && canManageTask && task.projectId && !task.parentTaskId && taskStages.length > 0 ? (
              <label className="flex flex-col gap-1">
                <Label>{t("structure.stageLabel")}</Label>
                <Select name="stageId" defaultValue={task.stageId ?? ""}>
                  <option value="">{t("structure.stageNone")}</option>
                  {taskStages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
            {structure && canManageTask && task.projectId ? (
              <label className="flex flex-col gap-1">
                <Label>{t("structure.parentLabel")}</Label>
                <Select name="parentTaskId" defaultValue={task.parentTaskId ?? ""}>
                  <option value="">{t("structure.parentNone")}</option>
                  {task.parentTaskId &&
                  !parentOptions.some((p) => p.id === task.parentTaskId) ? (
                    <option value={task.parentTaskId}>
                      {t("structure.parentHidden")}
                    </option>
                  ) : null}
                  {parentOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </Select>
                <p className="text-xs text-text-muted">
                  {t("structure.parentHint")}
                </p>
              </label>
            ) : null}
            {collaboration.available && visibleObjects.length > 0 ? (
              <label className="flex flex-col gap-1">
                <Label>{t("form.objectLabel")}</Label>
                <Select name="objectId" defaultValue={task.objectId ?? ""}>
                  <option value="">{t("form.objectNone")}</option>
                  {visibleObjects.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
            <PendingButton type="submit" variant="secondary" size="sm">
              {t("actions.save")}
            </PendingButton>
          </form>

          {/* History — the append-only work_task_events timeline (newest
              first, bounded). Absent store → the section simply is not
              rendered; nothing is faked. */}
          {events.length > 0 ? (
            <div
              className="mt-3 flex flex-col gap-1 border-t border-ink-600 pt-2"
              data-testid={`task-history-${task.id}`}
            >
              <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                {t("history.title")}
              </p>
              <ul className="flex flex-col gap-1">
                {events.map((e) => (
                  <li
                    key={e.id}
                    className="flex flex-wrap items-center gap-2 text-xs text-text-secondary"
                  >
                    <span className="font-mono text-meta text-text-muted">
                      {dateFmt(e.createdAt)}
                    </span>
                    <span>{t(`history.actions.${e.action}`)}</span>
                    {e.actorProfileId ? (
                      <span className="text-text-muted">
                        {e.actorProfileId === meId
                          ? t("history.byYou")
                          : (memberNameById.get(e.actorProfileId) ??
                            t("history.byMember"))}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </details>
      </li>
    );
  }

  function TaskList({
    tasks,
    emptyLabel,
    testid,
  }: {
    tasks: readonly WorkTask[];
    emptyLabel: string;
    testid: string;
  }) {
    if (tasks.length === 0) {
      return (
        <p
          className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted"
          data-testid={`${testid}-empty`}
        >
          {emptyLabel}
        </p>
      );
    }
    return (
      <ul className="flex flex-col gap-2" data-testid={testid}>
        {tasks.map((task) => (
          <TaskCard key={task.id} task={task} />
        ))}
      </ul>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Page states                                                       */
  /* ---------------------------------------------------------------- */

  const header = (
    <header className="flex flex-col gap-1">
      <p className="font-mono text-meta uppercase tracking-label text-text-muted">
        {t("eyebrow")}
      </p>
      <PageTitle>{t("title")}</PageTitle>
      <p className="text-sm text-text-secondary">{t("intro")}</p>
    </header>
  );
  const outcomeNotices = (
    <>
      {notice ? (
        <p role="status"
          className={`rounded-md border px-3 py-2 text-sm ${
            notice === "created" || notice === "updated"
              ? "border-state-success/50 bg-state-success/10 text-state-success"
              : "border-state-warning/50 bg-state-warning/10 text-text-primary"
          }`}
          data-testid={`tasks-notice-${notice}`}>
          {t(`notice.${notice}`)}
        </p>
      ) : null}
      {blockersOpenAdvisory > 0 ? (
        <p role="status" className="rounded-md border border-state-warning/50 bg-state-warning/10 px-3 py-2 text-sm text-text-primary"
          data-testid="tasks-advisory-blockers-open">
          {t("advisory.blockersOpen", { n: blockersOpenAdvisory })}
        </p>
      ) : null}
      {reservationAdvisory && reservationAdvisory.state !== "clear" ? (
        <div className="flex flex-col gap-1" data-testid="tasks-advisory-reservation">
          <p className="text-xs text-text-muted">{t("advisory.reservationLead")}</p>
          <ReservationNotice verdict={reservationAdvisory} labels={reservationLabels} />
        </div>
      ) : null}
    </>
  );

  if (myResult.status === "not-authed") {
    return (
      <div className="flex flex-col gap-6" data-testid="tasks-page">
        {header}
        <p className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted">
          {t("notAuthed")}
        </p>
      </div>
    );
  }

  if (myResult.status === "needs-migration") {
    // Calm honest pre-apply state (the bookings/handover pattern): the
    // owner-gated D2 migration is not applied yet — no fake UI, no controls.
    return (
      <div className="flex flex-col gap-6" data-testid="tasks-page">
        {header}
        <p
          className="rounded-md border border-brand-blue/30 bg-brand-blue/5 px-3 py-2 text-sm text-text-secondary"
          data-testid="tasks-unavailable"
        >
          {t("unavailable")}
        </p>
      </div>
    );
  }

  const myTasks = [...(linkedTask ? [linkedTask] : []), ...myResult.tasks, ...teamOnlyTasks];

  if (attentionOnly) {
    const activity = await getTranslations("activityCentre");
    return (
      <div className="flex flex-col gap-4" data-testid="tasks-page">
        <PageBack href="/dashboard/tasks" prefetch={false}>{t("title")}</PageBack>
        <PageTitle>{activity("filters.attention")}</PageTitle>
        {outcomeNotices}
        {myResult.error ? <p role="status">{t("loadError")}</p>
          : <TaskList tasks={myResult.tasks} emptyLabel={activity("allClear")} testid="tasks-attention" />}
      </div>
    );
  }

  if (only !== null) {
    // The same rows the figure counted: the project's tasks, else the caller's own.
    const read = projectFilter ? projectResult : myResult;
    const shown = (read?.status === "ok" ? read.tasks : []).filter((task) =>
      only === "open"
        ? isOpen(task.status)
        : only === "overdue"
          ? isOpen(task.status) && isOverdue(task.dueAt, now)
          : task.status === only,
    );
    const label =
      only === "overdue"
        ? t("flags.overdue")
        : only === "open"
          ? (await getTranslations("reports"))("org.tasks.open")
          : t(`status.${only}`);
    const projectTitle = projectFilter ? (managedProjectById.get(projectFilter)?.title ?? null) : null;
    return (
      <div className="flex flex-col gap-4" data-testid="tasks-page">
        <PageBack href={tasksHref({ project: projectFilter }) as "/dashboard"} prefetch={false}>{projectTitle ?? t("title")}</PageBack>
        <PageTitle>{label}</PageTitle>
        {outcomeNotices}
        {read?.status !== "ok" || read.error ? <p role="status">{t("loadError")}</p>
          : <TaskList tasks={shown} emptyLabel={(await getTranslations("activityCentre"))("allClear")} testid="tasks-figure" />}
      </div>
    );
  }

  /* PROJECT → STAGE → TASK → SUBTASK view of the project-filtered list.
     WBS numbers are DERIVED (lib/projects/wbs.ts), never stored, and only
     shown when the list is the project's COMPLETE task set (a manager reading
     fewer rows than the read limit) — a partial list would number wrongly. */
  const projectStageList = projectFilter
    ? (stagesByProject[projectFilter] ?? [])
    : [];
  const projectTaskList: readonly WorkTask[] =
    projectResult && projectResult.status === "ok" ? projectResult.tasks : [];
  const wbsNumbered =
    structure &&
    projectFilter !== null &&
    managedProjectById.has(projectFilter) &&
    projectTaskList.length < WORK_TASK_READ_LIMIT;
  const wbs =
    structure && projectFilter
      ? deriveWbs(projectStageList, projectTaskList)
      : null;

  // ONE CARD PER TASK. The project section above already renders these rows;
  // the my-tasks list and the board must not draw the same card again (two
  // sets of Start/Complete actions, a duplicated #task-<id> anchor and label
  // ids — measured by the production project walk, 2026-10-22). The set is
  // what the project section ACTUALLY shows (stage filter included), so a
  // task outside it stays in my list. `myTasks` stays whole: the dependency
  // picker reads it.
  const shownInProject = new Set<string>(
    !projectFilter || !projectResult || projectResult.status !== "ok"
      ? []
      : structure && wbs && projectResult.tasks.length > 0
        ? [
            ...wbs.stages
              .filter((g) => stageFilter === null || stageFilter === g.stageId)
              .flatMap((g) => flattenWbs(g.roots).map((n) => n.task.id)),
            ...(stageFilter === null || stageFilter === "none"
              ? flattenWbs(wbs.unstaged).map((n) => n.task.id)
              : []),
          ]
        : projectResult.tasks.map((task) => task.id),
  );
  const listedMyTasks = myTasks.filter((task) => !shownInProject.has(task.id));
  const openTasks = listedMyTasks.filter((task) => isOpen(task.status));
  const closedTasks = listedMyTasks.filter((task) => !isOpen(task.status));
  // A deep link (?task=) that targets a FINISHED task reveals the closed
  // group, otherwise the link would land on a page that does not show it.
  const closedVisible =
    showClosed ||
    (highlightTaskId !== null && closedTasks.some((task) => task.id === highlightTaskId));

  const evidenceRollup: Readonly<Record<string, StageEvidenceRollup>> =
    evidence.status === "ok"
      ? deriveStageEvidenceRollup(projectTaskList, evidence.itemsByTask)
      : {};

  function WbsList({ nodes }: { nodes: readonly WbsNode<WorkTask>[] }) {
    if (nodes.length === 0) {
      return (
        <p className="text-xs text-text-muted">{t("structure.stageEmpty")}</p>
      );
    }
    return (
      <ul className="flex flex-col gap-2">
        {flattenWbs(nodes).map((n) => (
          <TaskCard
            key={n.task.id}
            task={n.task}
            wbsLabel={wbsNumbered ? n.label : null}
            depth={n.depth}
          />
        ))}
      </ul>
    );
  }

  function StructuredProjectTasks() {
    if (!wbs || !projectFilter) return null;
    const unstagedCount = flattenWbs(wbs.unstaged).length;
    const showStage = (id: string) =>
      stageFilter === null || stageFilter === id;
    return (
      <div className="flex flex-col gap-4" data-testid="tasks-project-structure">
        <nav
          className="flex flex-wrap items-center gap-2"
          aria-label={t("structure.filterLabel")}
          data-testid="tasks-stage-filter"
        >
          <Link
            href={tasksHref({ view: view === "board" ? "board" : null, project: projectFilter }) as "/dashboard"}
            aria-current={stageFilter === null ? "true" : undefined}
            className={`${CHIP_BASE} ${stageFilter === null ? CHIP_ACTIVE : CHIP_IDLE}`}
          >
            {t("structure.filterAll")}
          </Link>
          {wbs.stages.map((g) => {
            const stage = projectStageList.find((s) => s.id === g.stageId);
            return (
              <Link
                key={g.stageId}
                href={tasksHref({ view: view === "board" ? "board" : null, project: projectFilter, stage: g.stageId }) as "/dashboard"}
                aria-current={stageFilter === g.stageId ? "true" : undefined}
                className={`${CHIP_BASE} ${stageFilter === g.stageId ? CHIP_ACTIVE : CHIP_IDLE}`}
              >
                {wbsNumbered ? `${g.label} ` : ""}
                {stage?.name ?? g.stageId.slice(0, 8)}
              </Link>
            );
          })}
          <Link
            href={tasksHref({ view: view === "board" ? "board" : null, project: projectFilter, stage: "none" }) as "/dashboard"}
            aria-current={stageFilter === "none" ? "true" : undefined}
            className={`${CHIP_BASE} ${stageFilter === "none" ? CHIP_ACTIVE : CHIP_IDLE}`}
          >
            {t("structure.unstaged")} ({unstagedCount})
          </Link>
        </nav>

        {wbs.stages.filter((g) => showStage(g.stageId)).map((g) => {
          const stage = projectStageList.find((s) => s.id === g.stageId);
          const stageTasks = flattenWbs(g.roots).map((n) => ({
            id: n.task.id,
            parentTaskId: n.task.parentTaskId,
            status: n.task.status,
          }));
          const suggestion = stage
            ? suggestStageStatus(stage.status, stageTasks)
            : null;
          return (
            <section
              key={g.stageId}
              className="flex flex-col gap-2"
              data-testid={`tasks-stage-${g.stageId}`}
            >
              <h3 className="flex flex-wrap items-center gap-2 font-mono text-meta uppercase tracking-label text-text-secondary">
                {wbsNumbered ? (
                  <span className="tabular-nums text-text-muted">{g.label}</span>
                ) : null}
                <span>{stage?.name ?? g.stageId.slice(0, 8)}</span>
                {stage ? (
                  <span className="text-text-muted">
                    {t(`structure.stageStatus.${stage.status}`)}
                  </span>
                ) : null}
              </h3>
              {evidenceRollup[g.stageId] &&
              (evidenceRollup[g.stageId].entries +
                evidenceRollup[g.stageId].conflicts +
                evidenceRollup[g.stageId].ambiguous >
                0) ? (
                /* DERIVED through the entry's single live task link; entries
                   with an attribution conflict or several task links are
                   excluded, never guessed. */
                <p
                  className="text-xs text-text-muted"
                  data-testid={`tasks-stage-evidence-${g.stageId}`}
                >
                  {t("structure.evidenceRollup", {
                    entries: evidenceRollup[g.stageId].entries,
                    conflicts: evidenceRollup[g.stageId].conflicts,
                    ambiguous: evidenceRollup[g.stageId].ambiguous,
                  })}
                </p>
              ) : null}
              {suggestion ? (
                /* DERIVED, read-only: never written automatically. */
                <p
                  className="rounded-md border border-brand-blue/30 bg-brand-blue/5 px-3 py-2 text-xs text-text-secondary"
                  data-testid={`tasks-stage-suggestion-${g.stageId}`}
                >
                  {t(`structure.suggest.${suggestion.reason}`, {
                    status: t(`structure.stageStatus.${suggestion.suggested}`),
                  })}
                </p>
              ) : null}
              <WbsList nodes={g.roots} />
            </section>
          );
        })}

        {stageFilter === null || stageFilter === "none" ? (
          <section
            className="flex flex-col gap-2"
            data-testid="tasks-stage-unstaged"
          >
            <h3 className="font-mono text-meta uppercase tracking-label text-text-secondary">
              {t("structure.unstaged")}
            </h3>
            <WbsList nodes={wbs.unstaged} />
          </section>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6" data-testid="tasks-page">
      {header}

      {outcomeNotices}

      {linkedResult && !linkedTask && notice !== "not_found" ? (
        <p role="status" data-testid="task-link-unavailable"
          className="rounded-md border border-ink-600 px-3 py-2 text-sm text-text-secondary">
          {t(linkedResult.status === "ok" && !linkedResult.error ? "notice.not_found" : "loadError")}
        </p>
      ) : null}

      {/* Internal-only honesty note — a task contacts nobody. */}
      <p
        className="rounded-md border border-ink-600 bg-ink-800/30 px-3 py-2 text-xs text-text-muted"
        data-testid="tasks-honest-note"
      >
        {t("honestNote")}
      </p>

      {myResult.error ? (
        <p className="rounded-md border border-state-warning/50 bg-state-warning/10 px-3 py-2 text-sm text-text-primary">
          {t("loadError")}
        </p>
      ) : null}

      {/* View switch — plain searchParams links, the activity-centre pattern. */}
      <nav
        className="flex flex-wrap items-center gap-2"
        aria-label={t("views.label")}
        data-testid="tasks-view-switch"
      >
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("views.label")}
        </span>
        <Link
          href={tasksHref({ project: projectFilter }) as "/dashboard"}
          aria-current={view === "my" ? "true" : undefined}
          data-testid="tasks-view-my"
          className={`${CHIP_BASE} ${view === "my" ? CHIP_ACTIVE : CHIP_IDLE}`}
        >
          {t("views.my")}
        </Link>
        <Link
          href={
            tasksHref({ view: "board", project: projectFilter }) as "/dashboard"
          }
          aria-current={view === "board" ? "true" : undefined}
          data-testid="tasks-view-board"
          className={`${CHIP_BASE} ${view === "board" ? CHIP_ACTIVE : CHIP_IDLE}`}
        >
          {t("views.board")}
        </Link>
      </nav>

      {/* Create — a real RPC-backed form. Self-assign is the default; a
          project select appears only with the caller's own manageable
          projects (RLS read — workers simply see none). No people-picker.
          Density pass (worker-workspace UX audit v2): collapsed into a
          disclosure so the OPEN TASKS lead the page — the ~10-field form no
          longer pushes the task list below the fold. Same form, same action. */}
      <details
        id="tasks-create"
        open={sp.create === "1" ? true : undefined}
        className="group scroll-mt-24 rounded-md border border-ink-500 bg-ink-800/30"
        data-testid="tasks-create"
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 p-4 font-display text-lg font-semibold tracking-tight text-text-primary [&::-webkit-details-marker]:hidden">
          <span aria-hidden className="text-text-muted transition-transform group-open:rotate-90">›</span>
          {t("form.title")}
        </summary>
        <div className="flex flex-col gap-3 px-4 pb-4">
        <form action={createWorkTaskAction} className="flex flex-col gap-3">
          {hiddenContext()}
          <label className="flex flex-col gap-1">
            <Label>{t("form.titleLabel")}</Label>
            <Input
              name="title"
              placeholder={t("form.titlePlaceholder")}
              minLength={WORK_TASK_TITLE_MIN}
              maxLength={WORK_TASK_TITLE_MAX}
              required
            />
          </label>
          <label className="flex flex-col gap-1">
            <Label>{t("form.descriptionLabel")}</Label>
            <textarea
              name="description"
              maxLength={WORK_TASK_DESCRIPTION_MAX}
              rows={3}
              className="w-full rounded-md border border-ink-500 bg-ink-700 px-4 py-3 text-sm text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-brand-blue"
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <Label>{t("form.priorityLabel")}</Label>
              <Select name="priority" defaultValue="normal">
                {WORK_TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`priority.${p}`)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.dueLabel")}</Label>
              <Input name="dueDate" type="date" />
            </label>
          </div>
          {managedProjects.length > 0 ? (
            <label className="flex flex-col gap-1">
              <Label>{t("form.projectLabel")}</Label>
              <Select name="projectId" defaultValue={projectFilter ?? ""}>
                <option value="">{t("form.projectNone")}</option>
                {managedProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title ?? p.id.slice(0, 8)}
                    {p.city ? ` — ${p.city}` : ""}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          {structure && projectFilter ? (
            <>
              {(stagesByProject[projectFilter]?.length ?? 0) > 0 ? (
                <label className="flex flex-col gap-1">
                  <Label>{t("structure.stageLabel")}</Label>
                  <Select
                    name="stageId"
                    defaultValue={stageFilter && stageFilter !== "none" ? stageFilter : ""}
                  >
                    <option value="">{t("structure.stageNone")}</option>
                    {(stagesByProject[projectFilter] ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </label>
              ) : null}
              <label className="flex flex-col gap-1">
                <Label>{t("structure.parentLabel")}</Label>
                <Select name="parentTaskId" defaultValue="">
                  <option value="">{t("structure.parentNone")}</option>
                  {parentCandidates(
                    allTasks.filter((task) => isOpen(task.status)),
                    { id: "new", projectId: projectFilter },
                  ).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </Select>
                <p className="text-xs text-text-muted">
                  {t("structure.parentHint")}
                </p>
              </label>
            </>
          ) : structure && managedProjects.length > 0 ? (
            <p
              className="text-xs text-text-muted"
              data-testid="tasks-structure-hint"
            >
              {t("structure.createHint")}
            </p>
          ) : null}
          {visibleObjects.length > 0 ? (
            <label className="flex flex-col gap-1">
              <Label>{t("form.objectLabel")}</Label>
              <Select name="objectId" defaultValue="">
                <option value="">{t("form.objectNone")}</option>
                {visibleObjects.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          {orgMembers.length > 0 && managedProjects.length > 0 ? (
            /* Managing roles pick the assignee (assign-to-other lands on a
               project task; the RPC re-checks authority + eligibility). */
            <label className="flex flex-col gap-1">
              <Label>{t("form.assigneeLabel")}</Label>
              <Select name="assigneeProfileId" defaultValue={meId ?? ""}>
                <option value="">{t("assignee.unassigned")}</option>
                {meId && !orgMembers.some((m) => m.profileId === meId) ? (
                  <option value={meId}>{t("assignee.you")}</option>
                ) : null}
                {orgMembers.map((m) => (
                  <option key={m.profileId} value={m.profileId}>
                    {m.profileId === meId ? t("assignee.you") : m.name}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-text-muted">
                {t("form.assigneeHint")}
              </p>
            </label>
          ) : (
            <>
              <label className="flex items-center gap-2 text-sm text-text-secondary">
                <input
                  type="checkbox"
                  name="assignSelf"
                  defaultChecked
                  className="h-4 w-4 rounded border-ink-500 bg-ink-700 accent-brand-blue"
                />
                {t("form.assignSelfLabel")}
              </label>
              <p className="text-xs text-text-muted">
                {t("form.assignSelfHint")}
              </p>
            </>
          )}
          <div>
            <PendingButton type="submit" size="sm" data-testid="tasks-create-submit">
              {t("form.submit")}
            </PendingButton>
          </div>
        </form>
        </div>
      </details>

      {/* Project-filtered section (linked from project operations). RLS
          scopes the read — a non-manager of the project simply sees less. */}
      {projectFilter && projectResult && projectResult.status === "ok" ? (
        <section className="flex flex-col gap-3" data-testid="tasks-project">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold tracking-tight text-text-primary">
              {t("projectTasks.title")}
            </h2>
            <Link
              href={tasksHref({ view: view === "board" ? "board" : null }) as "/dashboard"}
              className="text-xs text-brand-blue hover:underline"
              data-testid="tasks-project-clear"
            >
              {t("projectTasks.back")}
            </Link>
          </div>
          {structure && wbs && projectResult.tasks.length > 0 ? (
            <StructuredProjectTasks />
          ) : (
            <TaskList
              tasks={projectResult.tasks}
              emptyLabel={t("projectTasks.empty")}
              testid="tasks-project-list"
            />
          )}
        </section>
      ) : null}

      {view === "board" ? (
        /* Board — four columns of the same real rows. Accessible sections
           with headings; transitions are the same inline forms. */
        <section
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          data-testid="tasks-board"
        >
          {BOARD_COLUMNS.map((status) => {
            const column = listedMyTasks.filter((task) => task.status === status);
            return (
              <section
                key={status}
                className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/20 p-3"
                data-testid={`tasks-board-column-${status}`}
              >
                <h3 className="flex items-center justify-between font-mono text-meta uppercase tracking-label text-text-secondary">
                  {t(`status.${status}`)}
                  <span className="tabular-nums text-text-muted">
                    {column.length}
                  </span>
                </h3>
                <TaskList
                  tasks={column}
                  emptyLabel={t("board.columnEmpty")}
                  testid={`tasks-board-list-${status}`}
                />
              </section>
            );
          })}
        </section>
      ) : (
        /* My tasks — open groups by status; done/cancelled behind a link. */
        <section className="flex flex-col gap-4" data-testid="tasks-my">
          {!myTasks.some((task) => isOpen(task.status)) ? (
            <p
              className="rounded-md border border-dashed border-ink-500 p-5 text-sm text-text-secondary"
              data-testid="tasks-my-empty"
            >
              {t("myEmpty")}
            </p>
          ) : (
            OPEN_GROUPS.map((status) => {
              const group = openTasks.filter((task) => task.status === status);
              if (group.length === 0) return null;
              return (
                <div key={status} className="flex flex-col gap-2">
                  <h2 className="flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-secondary">
                    {t(`status.${status}`)}
                    <span className="tabular-nums text-text-muted">
                      {group.length}
                    </span>
                  </h2>
                  <TaskList
                    tasks={group}
                    emptyLabel={t("myEmpty")}
                    testid={`tasks-group-${status}`}
                  />
                </div>
              );
            })
          )}

          {/* Finished tasks collapse behind an honest link toggle. */}
          <div className="flex flex-col gap-2">
            <Link
              href={
                tasksHref({
                  project: projectFilter,
                  closed: !closedVisible,
                }) as "/dashboard"
              }
              className="self-start text-xs text-brand-blue hover:underline"
              data-testid="tasks-closed-toggle"
            >
              {closedVisible
                ? t("closed.hide")
                : `${t("closed.show")} (${closedTasks.length})`}
            </Link>
            {closedVisible ? (
              CLOSED_GROUPS.map((status) => {
                const group = closedTasks.filter(
                  (task) => task.status === status,
                );
                if (group.length === 0) return null;
                return (
                  <div key={status} className="flex flex-col gap-2">
                    <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t(`status.${status}`)}
                    </h2>
                    <TaskList
                      tasks={group}
                      emptyLabel={t("closed.empty")}
                      testid={`tasks-group-${status}`}
                    />
                  </div>
                );
              })
            ) : null}
            {closedVisible && closedTasks.length === 0 ? (
              <p className="text-xs text-text-muted">{t("closed.empty")}</p>
            ) : null}
          </div>
        </section>
      )}
    </div>
  );
}
