/**
 * The organisation's home — projects in time × who is free (frozen design
 * contract §2.6 "Company C1", §5 P5; design system section I).
 *
 * PURE derivations only. No IO, no server-only: importable from the section,
 * the server composer and the tests alike. Every input is a row some
 * EXISTING canonical read already returned (project stages, the chat's
 * project-risk rows, the chat's who-is-free rows, the owner's own needs,
 * the employer opening brief) — nothing here reads, ranks or invents.
 *
 * TIME IS MATERIAL (doctrine A.6): a stage in progress is a FACT (it carries
 * a real status); the "next" stage is DERIVED — it is the first planned stage
 * after the current one in the stage order — and the row says so ("derived
 * from the stage order"), never presenting the derivation as a fact.
 */

import type { ProjectStage } from "@/lib/projects/stages-model";
import type { ProjectRiskRow } from "@/lib/conversation/project-risk-contract";
import { OPS_BOARD_ANCHOR } from "@/lib/projects/operations-centre-model";
import type {
  CustomerRequestRow,
  CustomerRequestsListResult,
} from "@/lib/buyer/customer-requests";

/** Projects the field shows before deferring to the projects page. */
export const COMPANY_HOME_PROJECT_LIMIT = 6;
/** Rows per object block (needs, people, partners) — never a full list. */
export const COMPANY_HOME_BLOCK_LIMIT = 20;
/** People chips shown on one project row. */
export const COMPANY_HOME_PEOPLE_CHIP_LIMIT = 6;

/** What is happening on a project right now — a FACT from stage status. */
export type StageNow =
  | { readonly kind: "in_progress"; readonly name: string; readonly stageId: string }
  | { readonly kind: "blocked"; readonly name: string; readonly stageId: string; readonly reason: string | null }
  | { readonly kind: "none" }
  /** The stages model is not readable here — a different truth from "none". */
  | { readonly kind: "unavailable" };

/** The next stage — DERIVED from the stage order, marked as such. */
export type StageNext =
  | {
      readonly kind: "derived";
      readonly name: string;
      readonly stageId: string;
      readonly plannedStart: string | null;
      /** Always true — kept explicit so a renderer cannot forget the texture. */
      readonly derived: true;
    }
  | { readonly kind: "none" }
  | { readonly kind: "unavailable" };

export interface StageTimeline {
  readonly now: StageNow;
  readonly next: StageNext;
  readonly done: number;
  readonly total: number;
}

/**
 * The stage shape the timeline needs — satisfied by the canonical
 * `ProjectStage` AND by the project panel's `ProjectStageRow`, which the
 * chat's risk row carries (QA Q-3), so the home derives from rows that were
 * already read instead of reading them again.
 */
export type TimelineStage = Pick<
  ProjectStage,
  "id" | "name" | "stageOrder" | "plannedStart" | "blockedReason"
> & { readonly status: string };

/**
 * Now = the first stage in progress (stage order); a blocked stage with no
 * stage in progress is "now" too, because that is what the project is
 * standing on. Next = the first PLANNED stage after the "now" stage in the
 * order — or, with nothing in progress, the first planned stage at all.
 * `null` stages = the stages read was unavailable (unapplied migration or
 * unreadable), which is reported as such, never as "no stages".
 */
export function deriveStageTimeline(
  stages: readonly TimelineStage[] | null,
): StageTimeline {
  if (stages === null) {
    return { now: { kind: "unavailable" }, next: { kind: "unavailable" }, done: 0, total: 0 };
  }
  const ordered = [...stages].sort((a, b) => a.stageOrder - b.stageOrder);
  const live = ordered.filter((s) => s.status !== "cancelled");
  const done = live.filter((s) => s.status === "done").length;

  const inProgress = live.find((s) => s.status === "in_progress");
  const blocked = live.find((s) => s.status === "blocked");
  const nowStage = inProgress ?? blocked ?? null;

  const now: StageNow = inProgress
    ? { kind: "in_progress", name: inProgress.name, stageId: inProgress.id }
    : blocked
      ? { kind: "blocked", name: blocked.name, stageId: blocked.id, reason: blocked.blockedReason }
      : { kind: "none" };

  const startIndex = nowStage ? live.indexOf(nowStage) + 1 : 0;
  const nextStage = live.slice(startIndex).find((s) => s.status === "planned") ?? null;
  const next: StageNext = nextStage
    ? {
        kind: "derived",
        name: nextStage.name,
        stageId: nextStage.id,
        plannedStart: nextStage.plannedStart,
        derived: true,
      }
    : { kind: "none" };

  return { now, next, done, total: live.length };
}

/**
 * QA Q-3 — the risk row already went through the project panel's detail read
 * (stages, roster). Reuse what it carries; read again ONLY when it carries
 * nothing (an older producer) or a list the panel's bound cut short — so the
 * home never shows a done/total computed over a truncated list.
 *
 * `undefined` = "read the canonical list yourself"; `null` = the stages were
 * unreadable in that read (the same fact here — no second attempt, the
 * timeline says "unavailable" exactly as before).
 */
export function carriedStages(
  row: Pick<ProjectRiskRow, "stages" | "stageTotal">,
): readonly TimelineStage[] | null | undefined {
  if (row.stages === undefined) return undefined;
  if (row.stages === null) return null;
  if (typeof row.stageTotal === "number" && row.stageTotal <= row.stages.length) {
    return row.stages;
  }
  return undefined;
}

/**
 * Same rule for the people chips: the carried names are used when they cover
 * every chip the row would show (`people` is the full count, the chips are
 * capped), otherwise the roster read runs as before.
 */
export function carriedPeopleNames(
  row: Pick<ProjectRiskRow, "people" | "peopleNames">,
): readonly string[] | undefined {
  if (row.peopleNames === undefined) return undefined;
  const needed = Math.min(row.people, COMPANY_HOME_PEOPLE_CHIP_LIMIT);
  if (row.peopleNames.length < needed) return undefined;
  return row.peopleNames.slice(0, COMPANY_HOME_PEOPLE_CHIP_LIMIT);
}

/** One risk fact, as an opaque code + count; the surface localizes it. */
export type RiskSignal =
  | { readonly code: "overdue_tasks"; readonly count: number }
  | { readonly code: "blocked_stages"; readonly count: number }
  | { readonly code: "missing_documents"; readonly count: number }
  | { readonly code: "nobody_on_live_project"; readonly count: 1 };

/**
 * The chat's project-risk row, unpacked into the facts it counted — the
 * SAME numbers, so the home and the chat can never disagree about a project.
 * `pulseKnown=false` with no other signal returns `unknown` (never a calm
 * zero pretending to be a fact).
 */
export function unpackRiskSignals(
  row: Pick<
    ProjectRiskRow,
    "pulseKnown" | "tasksOverdue" | "stagesBlocked" | "workersWithMissingDocs" | "nobodyOnLiveProject"
  >,
): { readonly known: boolean; readonly signals: readonly RiskSignal[] } {
  const signals: RiskSignal[] = [];
  if (row.tasksOverdue > 0) signals.push({ code: "overdue_tasks", count: row.tasksOverdue });
  if ((row.stagesBlocked ?? 0) > 0) {
    signals.push({ code: "blocked_stages", count: row.stagesBlocked ?? 0 });
  }
  if (row.workersWithMissingDocs > 0) {
    signals.push({ code: "missing_documents", count: row.workersWithMissingDocs });
  }
  if (row.nobodyOnLiveProject) signals.push({ code: "nobody_on_live_project", count: 1 });
  const known = row.pulseKnown || row.stagesBlocked !== null || signals.length > 0;
  return { known, signals };
}

/** Needs still open — everything the owner has not closed, drafts first
 *  (a draft is the one thing only the owner can move). Bounded. */
export function selectOpenNeeds(
  rows: readonly CustomerRequestRow[],
  limit: number = COMPANY_HOME_BLOCK_LIMIT,
): readonly CustomerRequestRow[] {
  const open = rows.filter((r) => r.status !== "closed");
  const rank = (s: CustomerRequestRow["status"]): number =>
    s === "draft" ? 0 : s === "needs_followup" ? 1 : s === "submitted" ? 2 : s === "in_review" ? 3 : 4;
  return [...open]
    .sort((a, b) => rank(a.status) - rank(b.status) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

/** Offers the home names before deferring to the Needs door's own list. */
export const COMPANY_HOME_OFFER_LIMIT = 3;

/** The address of the organisation's OWN saved offers: the supply section of
 *  the one readback on the Needs door (`DemandRequestsReadback`). */
export const COMPANY_OFFERS_HREF = "/dashboard/company/needs#agency-offers" as const;

/** The offer intake: the same canonical wizard, on its offer audience (an
 *  agency-only organisation ignores the parameter — its door is the offer). */
export const COMPANY_OFFER_INTAKE_HREF = "/dashboard/company/needs?audience=offer#demand-intake" as const;

/** One direction of the owner's own-requests read, as the home hands it on. */
export type HomeReadbackSlice =
  | { readonly kind: "ok"; readonly rows: readonly CustomerRequestRow[] }
  | { readonly kind: "needs-migration" }
  | { readonly kind: "error" };

/**
 * ONE read, two directions (activation audit 2026-10-26 §2). The company home
 * reads `listOwnCustomerRequests` once; its NEEDS go to "missing within four
 * weeks", its OFFERS (an agency's `agency_offer`, direction `supply`) to their
 * own block — never mixed, never a second read. The row's own `direction`
 * decides; a failed read stays failed in both slices (unknown is not zero).
 */
export function homeReadbackRows(
  readback: CustomerRequestsListResult,
  direction: "demand" | "supply",
): HomeReadbackSlice {
  if (readback.kind === "ok") {
    return { kind: "ok", rows: readback.rows.filter((r) => r.direction === direction) };
  }
  return readback.kind === "needs-migration" ? { kind: "needs-migration" } : { kind: "error" };
}

export type HomeOffersState =
  /** Not an organisation that offers people, or one that may but has none. */
  | { readonly kind: "hidden" }
  /** The read failed: said as such, never as "no offers". */
  | { readonly kind: "unreadable" }
  /** Nothing offered yet — the honest empty state with the offer intake. */
  | { readonly kind: "none" }
  /** Offers exist, all closed. */
  | { readonly kind: "none-open" }
  | { readonly kind: "list"; readonly rows: readonly CustomerRequestRow[]; readonly more: number };

/**
 * WHAT THIS ORGANISATION OFFERS, on its home. An agency's saved item is an
 * OFFER (`resolveNeedsAudience` opens its Needs door on one), so after saving
 * it must find the offer where it lands. Shown when the Needs door opens on an
 * offer; for an organisation that may choose (agency AND client) only once it
 * has saved one — a plain employer never sees an offers block. Pure.
 */
export function deriveHomeOffers(input: {
  readonly audience: "need" | "offer";
  readonly canChoose: boolean;
  readonly offers: HomeReadbackSlice;
  readonly limit?: number;
}): HomeOffersState {
  const { audience, canChoose, offers } = input;
  if (audience !== "offer" && !canChoose) return { kind: "hidden" };
  if (offers.kind !== "ok") return audience === "offer" ? { kind: "unreadable" } : { kind: "hidden" };
  const rows = offers.rows.filter((r) => r.direction === "supply");
  if (rows.length === 0) return audience === "offer" ? { kind: "none" } : { kind: "hidden" };
  const open = rows.filter((r) => r.status !== "closed");
  if (open.length === 0) return { kind: "none-open" };
  const shown = selectOpenNeeds(open, input.limit ?? COMPANY_HOME_OFFER_LIMIT);
  return { kind: "list", rows: shown, more: open.length - shown.length };
}

/**
 * Where an attention chip leads WITHOUT the chat. The brief's chips are
 * either `link:<path>` (a page) or the id of a chat answer; the latter are
 * mapped to the page that already renders the same canonical rows. An id
 * with no page equivalent yields `null` and the chip is not shown — the
 * line stays, because the fact is real; only the shortcut is missing.
 */
/**
 * The bare `#anchor` when a chip's href points at a section of the company
 * home itself (`/dashboard/company#id`), else null. Only then may the chip be
 * a plain in-page `<a>`; a hash on ANOTHER page (`/dashboard/company/education
 * ?view=programs#...`, `/dashboard/company/partners#...`) must keep its whole
 * path, otherwise stripping the prefix sends the reader to a non-existent page.
 */
export function attentionChipInPageAnchor(href: string): string | null {
  const home = "/dashboard/company";
  return href.startsWith(`${home}#`) ? href.slice(home.length) : null;
}

/**
 * The page a brief line opens itself: the href of the chip that names this
 * line as its own (`OpeningChip.line`), when that chip leads to a page.
 */
export function lineDoorHref(
  chips: ReadonlyArray<{ readonly id: string; readonly line?: number }>,
  lineIndex: number,
): string | null {
  const chip = chips.find((c) => c.line === lineIndex);
  return chip ? attentionChipHref(chip.id) : null;
}

export function attentionChipHref(chipId: string): string | null {
  if (chipId.startsWith("link:")) {
    const path = chipId.slice("link:".length);
    // A page path only: no scheme, no protocol-relative `//host` (QA Q-6).
    return path.startsWith("/") && !path.startsWith("//") ? path : null;
  }
  switch (chipId) {
    case "candidates":
      return "/dashboard/company/scouting";
    case "agency-offers":
      return "/dashboard/company/scouting";
    case "agency:progress":
    case "agency:demand":
      return "/dashboard/company/partners#company-agency";
    default:
      return null;
  }
}

/* ── capacity x needs (DERIVED, SEP-1) ─────────────────────────────────────
 * Pure readings of the capacity outlook the home already holds. Nothing is
 * stored; change a booking, an assignment or an absence and these move with
 * it. UNKNOWN is never zero (SEP-7): no outlook or no team size says
 * "unknown", not "fits" and not "short". */

export interface OutlookLike {
  readonly from: string;
  readonly free: number;
  readonly unclear: number;
}

export type NeedFit =
  | { readonly kind: "unknown" }
  | { readonly kind: "fits" }
  | { readonly kind: "from"; readonly date: string }
  | { readonly kind: "some" }
  | { readonly kind: "short"; readonly short: number };

/** Can the people on record as free cover this need's team size? */
export function deriveNeedFit(
  teamSize: number | null,
  outlook: readonly OutlookLike[] | null | undefined,
): NeedFit {
  if (!outlook || outlook.length === 0 || teamSize === null || !(teamSize > 0)) {
    return { kind: "unknown" };
  }
  if (outlook.every((w) => w.free >= teamSize)) return { kind: "fits" };
  const firstIdx = outlook.findIndex((w) => w.free >= teamSize);
  if (firstIdx >= 0) {
    // "from" only when EVERY later window covers it too; a dip afterwards is
    // "some weeks", not a promise.
    return outlook.slice(firstIdx).every((w) => w.free >= teamSize)
      ? { kind: "from", date: outlook[firstIdx].from }
      : { kind: "some" };
  }
  return { kind: "short", short: teamSize - Math.max(...outlook.map((w) => w.free)) };
}

export interface OutlookGaps {
  /** First window with nobody on record as free, or null. */
  readonly firstEmptyWeek: string | null;
  /** The most people on record as free in any single window. */
  readonly peakFree: number;
  readonly peakFreeFrom: string | null;
  /** People whose only record is an undated assignment (window unknown). */
  readonly unclear: number;
}

export function deriveOutlookGaps(
  outlook: readonly OutlookLike[] | null | undefined,
): OutlookGaps | null {
  if (!outlook || outlook.length === 0) return null;
  const empty = outlook.find((w) => w.free === 0);
  const peak = outlook.reduce((a, w) => (w.free > a.free ? w : a), outlook[0]);
  return {
    firstEmptyWeek: empty ? empty.from : null,
    peakFree: peak.free,
    peakFreeFrom: peak.free > 0 ? peak.from : null,
    unclear: Math.max(...outlook.map((w) => w.unclear)),
  };
}

/**
 * Pending invitations on the company home (moved from the page, PR #4077).
 * No read (not a company) → 0; a FAILED read → null, rendered "could not be
 * read", never as "no pending invitations" (UNKNOWN IS NOT ZERO, SEP-7).
 */
export function pendingInvitationCount(
  read: { readonly kind: "ok"; readonly rows: readonly { readonly status: string }[] } | { readonly kind: string } | null,
): number | null {
  if (read === null) return 0;
  return read.kind === "ok" && "rows" in read ? read.rows.filter((i) => i.status === "pending").length : null;
}

/**
 * The home's decision entries (moved from the page, PR #4077). UNKNOWN IS
 * NOT ZERO (SEP-7): an entry whose read failed is never dropped as "nothing
 * waiting" — it is listed apart as "could not be read"; the rest show only
 * when something waits.
 */
export function splitDecisionEntries<T extends { readonly count: number | null }>(
  candidates: readonly T[],
): { unread: T[]; entries: (T & { count: number })[] } {
  return {
    unread: candidates.filter((e) => e.count === null),
    entries: candidates.map((e) => ({ ...e, count: e.count ?? 0 })).filter((e) => e.count > 0),
  };
}

/** Where a project's risk line opens: the records the line counts. */
export function riskSignalHref(projectId: string, code: RiskSignal["code"]): string {
  switch (code) {
    case "overdue_tasks":
      return `/dashboard/tasks?project=${projectId}&status=overdue`;
    case "blocked_stages":
      return `/dashboard/projects/${projectId}/operations#project-stages`;
    case "missing_documents":
    case "nobody_on_live_project":
      return `/dashboard/projects/${projectId}/operations${OPS_BOARD_ANCHOR}`;
  }
}

/** A team's own card (members, capability, availability, editing) on People. */
export function teamCardHref(teamId: string): string {
  return `/dashboard/company/people#team-brigade-${teamId}`;
}
