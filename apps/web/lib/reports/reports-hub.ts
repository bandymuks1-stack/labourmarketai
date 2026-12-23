import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Role } from "@/lib/auth/actions";
import { listOwnCustomerRequests } from "@/lib/buyer/customer-requests";
import {
  getOrgDemandRollup,
  type OrgDemandRollup,
} from "@/lib/company/org-demand-rollup";
import { buildVerifiedCv } from "@/lib/cv-export/verified-cv";
import {
  getOrgDocumentCentre,
  getWorkerDocumentCentre,
  type WorkProofSummary,
} from "@/lib/documents/document-centre";
import { getFinanceSummary } from "@/lib/finance/finance";
import { getJournalWindowReport } from "@/lib/journal/journal-window-report";
import { countReviewablePendingEntries } from "@/lib/journal/reviewable-count";
import { callerCompanyId } from "@/lib/projects/projects";
import { buildEvidenceReport } from "@/lib/reports/evidence-report";
import { createClient } from "@/lib/supabase/server";
import {
  OPEN_WORK_TASK_STATUSES,
  WORK_TASK_STATUSES,
  type WorkTaskStatus,
} from "@/lib/tasks/task-model";
import { listMyTasks } from "@/lib/tasks/tasks";

/**
 * Reports hub — server composition (control room PR K, capability gap map
 * §12). ONE role-specific index over report data the caller can already read,
 * composed from the SAME RLS-scoped reads the pages use. Real data only:
 *
 *  worker  → evidence figures via buildVerifiedCv() + buildEvidenceReport()
 *            (the EXACT evidence-report derivation, PR #479) and the OWN
 *            journal head counts via getWorkerDocumentCentre() (PR H).
 *  org     → own demand requests (listOwnCustomerRequests), own projects
 *            (owns_company RLS, the assist-page read pattern), own tasks
 *            (listMyTasks — degrades until D2), the consent-gated org docs
 *            aggregate (getOrgDocumentCentre) and the finance summary
 *            (getFinanceSummary — degrades until I2).
 *
 * HONESTY contract: no benchmark, no score, no projection, no "real-time"
 * claim. Every figure the page renders carries a BASIS label (reports.basis.*)
 * naming the calculation source. Missing data degrades to an explicit
 * unavailable state — never a fabricated zero presented as truth.
 *
 * INTERNAL ONLY: read-only (no insert/update/delete/upsert; the only RPC is
 * the already-applied consent aggregate inside getOrgDocumentCentre). No
 * admin client. No outbound call of any kind.
 */

/** The applied projects model's status set (the assist/planning precedent). */
// W11: `completed` joins the set. Before the lifecycle existed no project
// could leave `draft`, so omitting a terminal status cost nothing. Now that a
// project can really finish, leaving it out would make the hub UNDERCOUNT the
// company's work — the report would quietly stop matching reality.
export const REPORT_PROJECT_STATUSES = ["draft", "live", "paused", "completed"] as const;
export type ReportProjectStatus = (typeof REPORT_PROJECT_STATUSES)[number];

/** customer_requests statuses that still need attention/action. */
export const OPEN_DEMAND_STATUSES = [
  "draft",
  "submitted",
  "in_review",
  "needs_followup",
] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export interface WorkerEvidenceFigures {
  readonly totalSkills: number;
  readonly workSupported: number;
  readonly confirmed: number;
  /** `null` = not readable. Never a 0 that nobody counted. */
  readonly journalEntries: number | null;
  readonly confirmations: number | null;
}

export interface WorkerReportsView {
  readonly kind: "worker";
  /** null = the caller has no worker evidence yet (honest empty state) —
   *  or, with `evidenceUnavailable`, the CV could not be read. */
  readonly evidence: WorkerEvidenceFigures | null;
  /** The Living CV could not be read (decision 0022): never "no evidence yet". */
  readonly evidenceUnavailable: boolean;
  /** Own journal head counts (null members = counts not readable). */
  readonly activity: WorkProofSummary;
}

export type SectionState = "ok" | "needs-migration" | "unavailable";

/** The org rollup's ok-variant, reused so the two can never drift. */
type OrgRollup = Extract<OrgDemandRollup, { kind: "ok" }>;

export interface OrgReportsView {
  readonly kind: "org";
  /**
   * W8/W14-6: two honest scopes, never both. `ok` = the ORGANIZATION rollup
   * (org demand spine, `getOrgDemandRollup`) for a resolved org context;
   * `own` = the caller's OWN requests (the pre-spine read) when no org
   * context resolves — a personal customer's demand is their own
   * `customer_requests`. The basis label names which scope is rendered, so
   * the two counts can never be confused for one another.
   */
  readonly demand:
    | {
        readonly state: "ok";
        readonly open: number;
        readonly total: number;
        readonly structured: number;
        readonly shortlisted: number;
        readonly interest: OrgRollup["interest"] | null;
        readonly timeToFill: OrgRollup["timeToFill"] | null;
      }
    | { readonly state: "own"; readonly open: number; readonly total: number }
    | { readonly state: Exclude<SectionState, "ok"> };
  readonly projects:
    | {
        readonly state: "ok";
        readonly byStatus: Readonly<Record<ReportProjectStatus, number>>;
        /** Projects whose status is not one of `REPORT_PROJECT_STATUSES`
         *  (e.g. a legacy `closed`). Counted, never silently dropped. */
        readonly other: number;
        /** EVERY project the company owns: the listed statuses plus `other`. */
        readonly total: number;
      }
    | { readonly state: Exclude<SectionState, "ok"> };
  /** The caller's OWN tasks (assignee or creator) - `listMyTasks`'s scope.
   *  NOT an organisation total; the section title and basis say so. */
  readonly tasks:
    | {
        readonly state: "ok";
        readonly open: number;
        readonly byStatus: Readonly<Record<WorkTaskStatus, number>>;
        readonly total: number;
      }
    | { readonly state: Exclude<SectionState, "ok"> };
  readonly documents:
    | {
        readonly state: "ok";
        readonly workers: number;
        readonly expiring: number;
        readonly attention: number;
      }
    | { readonly state: "unavailable" };
  readonly finance:
    | {
        readonly state: "ok";
        readonly overdueCount: number;
        readonly totalCount: number;
      }
    | { readonly state: Exclude<SectionState, "ok"> };
  /**
   * V8 GAP 5: work-journal activity in the org's engagements over the last 7
   * calendar days (UTC, inclusive of today) — the windowed-report lib's week
   * window, so the hub figure and /dashboard/reports/journal can never
   * disagree. `awaitingReview` is the CURRENT reviewable queue (not windowed);
   * `confirmed` counts the window's CONFIRMED ENTRIES (one definition,
   * lib/journal/review-status.ts - independent approval, counted once).
   */
  readonly journal:
    | {
        readonly state: "ok";
        /** Entries in the 7-day window, each correction chain counted once. */
        readonly recorded: number;
        /** The WHOLE current review queue (not windowed); `null` = unread. */
        readonly awaitingReview: number | null;
        /** Window entries whose latest review is an approval by someone other
         *  than the worker (review-status.ts `isConfirmedEntry`). */
        readonly confirmed: number;
      }
    | { readonly state: Exclude<SectionState, "ok"> };
}

export type ReportsView = WorkerReportsView | OrgReportsView;

/** The evidence-report page's own input mapping, reused verbatim so the hub
 *  figures can never disagree with the report they link. */
async function readWorkerEvidence(): Promise<WorkerEvidenceFigures | null | "unavailable"> {
  try {
    const cvRes = await buildVerifiedCv();
    if (!cvRes.ok) return cvRes.code === "unavailable" ? "unavailable" : null;
    const cv = cvRes.cv;
    const supported = cv.tiers.evidence;
    const report = buildEvidenceReport({
      tierCounts: {
        self_declared: cv.tiers.declared.length + cv.declaredClaims.length,
        work_supported: cv.tiers.evidence.length,
        manager_confirmed: cv.tiers.confirmed.length,
        verified: 0,
      },
      supportedSkills: supported,
      unsupportedSkills: [
        ...cv.tiers.declared,
        ...cv.declaredClaims.map((c) => c.label),
      ],
      awaitingConfirmation: supported,
      journalEntries: cv.signals.journalEntries,
      confirmations: cv.signals.managerConfirmations,
      hasWorkNeedContext: false,
    });
    const byKey = Object.fromEntries(report.sections.map((s) => [s.key, s]));
    return {
      totalSkills: report.totalSkills,
      workSupported: byKey.profileEvidence?.metrics.workSupported ?? 0,
      confirmed: byKey.profileEvidence?.metrics.confirmed ?? 0,
      // The section OMITS these keys when the count could not be read, so
      // `?? null` carries the unknown through instead of minting a zero here.
      journalEntries: byKey.workEntrySummary?.metrics.entries ?? null,
      confirmations: byKey.workEntrySummary?.metrics.confirmations ?? null,
    };
  } catch (err) {
    // Logged so a code bug never hides behind "cannot be read": the error's
    // kind only — never its message, which may carry row data.
    console.error("[reports] worker evidence read threw:", err instanceof Error ? err.name : typeof err);
    return "unavailable";
  }
}

async function getWorkerReportsView(): Promise<WorkerReportsView> {
  const [evidence, centre] = await Promise.all([
    readWorkerEvidence(),
    getWorkerDocumentCentre().catch(() => null),
  ]);
  return {
    kind: "worker",
    evidence: evidence === "unavailable" ? null : evidence,
    evidenceUnavailable: evidence === "unavailable",
    activity: centre?.workProof ?? {
      journalEntryCount: null,
      journalPhotoCount: null,
    },
  };
}

async function readDemandCounts(): Promise<OrgReportsView["demand"]> {
  try {
    // W8/W14-6: org scope first. A resolved org context gets the rollup over
    // organization-attributed rows (spine `20260806200000`); only when NO org
    // context resolves (a personal customer) does the section fall back to
    // the caller's OWN requests — and it says so via its basis label.
    const rollup = await getOrgDemandRollup();
    if (rollup.kind === "ok") {
      return {
        state: "ok",
        open: rollup.open,
        total: rollup.total,
        structured: rollup.structured,
        shortlisted: rollup.shortlisted,
        interest: rollup.interest,
        timeToFill: rollup.timeToFill,
      };
    }
    if (rollup.kind === "needs-migration") return { state: "needs-migration" };
    if (rollup.kind === "unavailable") return { state: "unavailable" };
    // no-company-context → the personal-scope fallback.
    const result = await listOwnCustomerRequests();
    if (result.kind === "needs-migration") return { state: "needs-migration" };
    if (result.kind !== "ok") return { state: "unavailable" };
    const open = result.rows.filter((r) =>
      (OPEN_DEMAND_STATUSES as readonly string[]).includes(r.status),
    ).length;
    return { state: "own", open, total: result.rows.length };
  } catch {
    return { state: "unavailable" };
  }
}

/** Own-company project status counts (owns_company RLS; bounded — the
 *  assist-page read pattern). No company → unavailable, never a fake zero. */
export async function readProjectCounts(): Promise<OrgReportsView["projects"]> {
  try {
    const companyId = await callerCompanyId();
    if (!companyId) return { state: "unavailable" };
    const supabase = await createClient();
    // HEAD COUNTS, not a capped row read: a 100-row limit plus a status
    // whitelist silently dropped every project past the 100th and every
    // project in an unlisted status, so a company with 130 projects read 100
    // here and 130 on the projects page. One exact count for the whole set
    // and one per listed status; `other` is the remainder - nothing vanishes.
    const countWhere = (status?: string) => {
      const q = asAny(supabase)
        .from("projects")
        .select("id", { count: "exact", head: true })
        .eq("company_id", companyId)
        // A DUPLICATE row is a fragment of its canonical project.
        .neq("record_state", "duplicate");
      return status ? q.eq("status", status) : q;
    };
    const [all, ...perStatus] = (await Promise.all([
      countWhere(),
      ...REPORT_PROJECT_STATUSES.map((s) => countWhere(s)),
    ])) as { count: number | null; error: unknown }[];
    if (
      !all ||
      all.error ||
      typeof all.count !== "number" ||
      perStatus.some((r) => r.error || typeof r.count !== "number")
    ) {
      return { state: "unavailable" };
    }
    const byStatus = Object.fromEntries(
      REPORT_PROJECT_STATUSES.map((s, i) => [s, perStatus[i]!.count as number]),
    ) as Record<ReportProjectStatus, number>;
    const listed = Object.values(byStatus).reduce((n, c) => n + c, 0);
    return {
      state: "ok",
      byStatus,
      other: Math.max(0, all.count - listed),
      total: all.count,
    };
  } catch {
    return { state: "unavailable" };
  }
}

async function readTaskCounts(): Promise<OrgReportsView["tasks"]> {
  try {
    const result = await listMyTasks();
    if (result.status === "needs-migration") return { state: "needs-migration" };
    if (result.status !== "ok") return { state: "unavailable" };
    const byStatus = Object.fromEntries(
      WORK_TASK_STATUSES.map((s) => [s, 0]),
    ) as Record<WorkTaskStatus, number>;
    for (const task of result.tasks) byStatus[task.status] += 1;
    const open = OPEN_WORK_TASK_STATUSES.reduce(
      (n, s) => n + byStatus[s],
      0,
    );
    return { state: "ok", open, byStatus, total: result.tasks.length };
  } catch {
    return { state: "unavailable" };
  }
}

export async function readOrgDocumentCounts(): Promise<OrgReportsView["documents"]> {
  try {
    const centre = await getOrgDocumentCentre();
    if (centre.kind !== "ok") return { state: "unavailable" };
    // Zero counted workers is not a fact we can assert (until the RED
    // 20261103130000 rewrite is applied the aggregate reads only the retired
    // agency pool, so a live roster counts 0). Same honest note as the
    // document centre's own zero case.
    if (centre.summary.workers === 0) return { state: "unavailable" };
    return {
      state: "ok",
      workers: centre.summary.workers,
      expiring: centre.summary.expiring,
      attention: centre.summary.attention,
    };
  } catch {
    return { state: "unavailable" };
  }
}

async function readFinanceCounts(): Promise<OrgReportsView["finance"]> {
  try {
    // One workspace, the finance page's own scope (decision 0024): the tiles
    // open that page, so they count what it lists.
    const result = await getFinanceSummary({ companyId: await callerCompanyId() });
    if (result.status === "needs-migration") return { state: "needs-migration" };
    if (result.status !== "ok") return { state: "unavailable" };
    return {
      state: "ok",
      overdueCount: result.summary.overdueCount,
      totalCount: result.summary.totalCount,
    };
  } catch {
    return { state: "unavailable" };
  }
}

/** Org journal activity, last 7 UTC calendar days. Reuses the windowed-report
 *  read (same org resolver, same minimised query) + the existing reviewable
 *  count — no second query truth. Any failure degrades to an explicit
 *  unavailable state, never a fabricated zero. */
async function readJournalCounts(): Promise<OrgReportsView["journal"]> {
  try {
    const report = await getJournalWindowReport("week");
    if (!report.applied) return { state: "unavailable" };
    // null = the queue could not be read (SEP-7) - rendered "—", never 0.
    const awaitingReview = await countReviewablePendingEntries();
    return {
      state: "ok",
      recorded: report.totals.entries,
      awaitingReview,
      confirmed: report.totals.confirmed,
    };
  } catch {
    return { state: "unavailable" };
  }
}

async function getOrgReportsView(): Promise<OrgReportsView> {
  const [demand, projects, tasks, documents, finance, journal] =
    await Promise.all([
      readDemandCounts(),
      readProjectCounts(),
      readTaskCounts(),
      readOrgDocumentCounts(),
      readFinanceCounts(),
      readJournalCounts(),
    ]);
  return { kind: "org", demand, projects, tasks, documents, finance, journal };
}

/**
 * The role-specific reports view. Worker → evidence + activity; org roles
 * (company/agency) and customer → the org view (a customer's demand rows are
 * their own customer_requests; the other sections degrade honestly).
 */
export async function getReportsView(role: Role): Promise<ReportsView> {
  if (role === "worker") return getWorkerReportsView();
  return getOrgReportsView();
}
