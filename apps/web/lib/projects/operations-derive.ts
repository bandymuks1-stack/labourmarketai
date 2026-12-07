import type { WorkerReadiness } from "@/lib/company/worker-readiness";

/**
 * Pure, DB-free operations derivations (slices pilot-ops-launch-v1 +
 * pilot-ops-v2-status-docs). Kept apart from operations.ts (which is
 * "server-only") so the honesty logic is directly unit-testable. No I/O, no
 * fabrication — every output is a function of real, already-read signals.
 */

/** Manager-set operational status (project_worker_operational_statuses). */
export type OperationalStatus =
  | "candidate"
  | "contacted"
  | "interested"
  | "documents_needed"
  | "ready"
  | "assigned"
  | "unavailable"
  | "rejected";

export const OPERATIONAL_STATUSES: readonly OperationalStatus[] = [
  "candidate",
  "contacted",
  "interested",
  "documents_needed",
  "ready",
  "assigned",
  "unavailable",
  "rejected",
] as const;

/** Manager-set checklist item state (project_worker_readiness_items). */
export type ReadinessStatus =
  | "not_required"
  | "needed"
  | "missing"
  | "received"
  | "checked"
  | "rejected"
  | "expired";

export const READINESS_STATUSES: readonly ReadinessStatus[] = [
  "not_required",
  "needed",
  "missing",
  "received",
  "checked",
  "rejected",
  "expired",
] as const;

export interface ReadinessItem {
  itemKey: string;
  label: string;
  status: ReadinessStatus;
  note: string | null;
}

/** Real, manager-readable project summary fields (schema-backed only). */
export interface ProjectSummary {
  id: string;
  title: string | null;
  city: string | null;
  country: string | null;
  startDate: string | null;
  endDate: string | null;
  status: string | null;
  /** The organization the project belongs to (projects.organization_id) —
   *  the link from a project to its organization's history. Null when the
   *  row carries none. */
  organizationId?: string | null;
}

/** Per-worker operations row, derived from manager-readable signals only. */
export interface WorkerOps {
  workerId: string;
  workerProfileId: string;
  name: string;
  assignedAt: string;
  /** True when the person is on the project ONLY through an actively assigned
   *  team (lib/projects/assigned-people.ts); false for an individual assignment
   *  (also when they are in a team too - they count once). Manager controls that
   *  write a per-person row (status, checklist) are not offered for these. */
  viaTeam?: boolean;
  /** `null` = UNKNOWN (worker-readiness.ts): shown as unknown, never 0. */
  journalEntries: number | null;
  declaredSkills: number | null;
  /** Standing skill confirmations; `null` = UNKNOWN (worker-readiness.ts), never 0. */
  confirmedSkills: number | null;
  openReviewItems: number | null;
  lastActivity: string | null;
  /** Ready ONLY according to the fields actually checked (see notes/readiness). */
  ready: boolean;
  /** Honest, explainable reason codes this worker is not yet "ready". */
  missing: string[];
  needsFollowUp: boolean;
  /** Skills or journal could not be read: the person is neither ready nor missing. */
  readinessUnknown: boolean;
  /** Manager-set operational status (v2). null = not set yet. */
  operationalStatus: OperationalStatus | null;
  /** Manager-maintained readiness/document checklist for this project worker (v2). */
  readinessItems: ReadinessItem[];
  /** Checklist roll-ups (counts of the real item rows). */
  /** Rows the manager EXPLICITLY marked 'missing' for this job. A suggested
   *  row ('needed' = to agree before the agreement) is never counted here —
   *  a document not yet discussed is not a negative readiness signal (owner
   *  2026-10-24, decision 0021 extension). */
  docsMissing: number; // 'missing' only
  /** Suggested rows still to agree before the agreement ('needed'). Neutral. */
  docsToAgree: number;
  docsReceived: number; // 'received'
  docsChecked: number; // 'checked'
  docsBlocked: number; // 'rejected' or 'expired'
}

export interface OpsCounters {
  /** DISTINCT people on the project: individual assignments + members of
   *  actively assigned teams, a person assigned both ways counted once. */
  totalAssigned: number;
  /** Of totalAssigned, the people who reach the project only via a team. */
  viaTeam?: number;
  ready: number;
  needsDeclaredSkills: number;
  needsEvidence: number;
  needsFollowUp: number;
  /** `null` = UNKNOWN for at least one person: never a partial sum shown as the total. */
  openReviewItems: number | null;
  /** `null` = the count could not be read: never 0. */
  instructionsSent: number | null;
  /** People whose skills or journal could not be read: neither ready nor missing. */
  readinessUnknown: number;
  /** Count of workers per manager-set operational status (v2). */
  byOperationalStatus: Record<OperationalStatus, number>;
  /** Workers with at least one row the manager explicitly marked missing. */
  withMissingDocs: number;
  docsMissing: number;
  /** Suggested rows still to agree (neutral, never a readiness signal). */
  docsToAgree: number;
  docsReceived: number;
  docsChecked: number;
  docsBlocked: number;
}

export interface ProjectOperations {
  project: ProjectSummary;
  workers: WorkerOps[];
  counters: OpsCounters;
}

/** Raw signal shape consumed by the pure derivation (DB-free, testable). */
export interface WorkerOpsInput {
  workerId: string;
  workerProfileId: string;
  name: string;
  /** True when `name` is a real stored name, not the id-prefix fallback. */
  hasRealName: boolean;
  assignedAt: string;
  /** Team-only member (see WorkerOps.viaTeam). Default false. */
  viaTeam?: boolean;
  readiness: WorkerReadiness;
  /** v2: manager-set operational status, or null if none set. */
  operationalStatus?: OperationalStatus | null;
  /** v2: manager-maintained checklist items for this project worker. */
  readinessItems?: ReadinessItem[];
}

function emptyStatusCounts(): Record<OperationalStatus, number> {
  return {
    candidate: 0,
    contacted: 0,
    interested: 0,
    documents_needed: 0,
    ready: 0,
    assigned: 0,
    unavailable: 0,
    rejected: 0,
  };
}

/**
 * PURE: derive one worker's honest operations row. Derived "ready" means ONLY
 * that the three fields we actually checked are present — a real name, at least
 * one declared skill, and at least one recorded work-evidence entry. It is never
 * a verification, a document approval, or an AI judgement. The manager-set
 * operationalStatus and checklist are carried through verbatim (no inference).
 */
export function deriveWorkerOps(input: WorkerOpsInput): WorkerOps {
  const { readiness } = input;
  const missing: string[] = [];
  if (!input.hasRealName) missing.push("name");
  // UNKNOWN (a read that did not answer) is never "missing": it would tell the
  // manager to chase a person for skills or work they have recorded.
  if (readiness.declaredSkills !== null && readiness.declaredSkills <= 0) missing.push("declared_skills");
  if (readiness.journalEntries !== null && readiness.journalEntries <= 0) missing.push("work_evidence");
  const unread = readiness.declaredSkills === null || readiness.journalEntries === null;
  // "Not known" only while no gap was actually read: a person with a read gap
  // is not ready, whatever the other read would have said.
  const readinessUnknown = unread && missing.length === 0;

  const needsFollowUp = readiness.journalEntries !== null && readiness.lastActivity == null;

  const items = input.readinessItems ?? [];
  const countWith = (preds: ReadinessStatus[]) =>
    items.filter((i) => preds.includes(i.status)).length;

  return {
    workerId: input.workerId,
    workerProfileId: input.workerProfileId,
    name: input.name,
    assignedAt: input.assignedAt,
    viaTeam: input.viaTeam === true,
    journalEntries: readiness.journalEntries,
    declaredSkills: readiness.declaredSkills,
    confirmedSkills: readiness.confirmedSkills,
    openReviewItems: readiness.openReviewItems,
    lastActivity: readiness.lastActivity,
    // Nor "ready": what was not read was not checked.
    ready: missing.length === 0 && !unread,
    readinessUnknown,
    missing,
    needsFollowUp,
    operationalStatus: input.operationalStatus ?? null,
    readinessItems: items,
    docsMissing: countWith(["missing"]),
    docsToAgree: countWith(["needed"]),
    docsReceived: countWith(["received"]),
    docsChecked: countWith(["checked"]),
    docsBlocked: countWith(["rejected", "expired"]),
  };
}

/** PURE: roll per-worker rows up into honest project counters. */
export function deriveOpsCounters(
  workers: WorkerOps[],
  instructionsSent: number | null,
): OpsCounters {
  const byOperationalStatus = emptyStatusCounts();
  for (const w of workers) {
    if (w.operationalStatus) byOperationalStatus[w.operationalStatus] += 1;
  }
  return {
    totalAssigned: workers.length,
    viaTeam: workers.filter((w) => w.viaTeam).length,
    ready: workers.filter((w) => w.ready).length,
    needsDeclaredSkills: workers.filter((w) => w.missing.includes("declared_skills")).length,
    needsEvidence: workers.filter((w) => w.missing.includes("work_evidence")).length,
    needsFollowUp: workers.filter((w) => w.needsFollowUp).length,
    openReviewItems: workers.some((w) => w.openReviewItems === null)
      ? null
      : workers.reduce((n, w) => n + (w.openReviewItems ?? 0), 0),
    instructionsSent: instructionsSent === null ? null : Math.max(0, instructionsSent),
    readinessUnknown: workers.filter((w) => w.readinessUnknown).length,
    byOperationalStatus,
    withMissingDocs: workers.filter((w) => w.docsMissing > 0).length,
    docsMissing: workers.reduce((n, w) => n + w.docsMissing, 0),
    docsToAgree: workers.reduce((n, w) => n + w.docsToAgree, 0),
    docsReceived: workers.reduce((n, w) => n + w.docsReceived, 0),
    docsChecked: workers.reduce((n, w) => n + w.docsChecked, 0),
    docsBlocked: workers.reduce((n, w) => n + w.docsBlocked, 0),
  };
}
