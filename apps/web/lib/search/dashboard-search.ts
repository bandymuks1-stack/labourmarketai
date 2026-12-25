import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { listMyBookings } from "@/lib/booking/booking-actions";
import { listMyDocuments } from "@/lib/documents/readiness";
import { listMyFinanceRecords } from "@/lib/finance/finance";
import { callerCompanyId, listManagedProjectsResult } from "@/lib/projects/projects";
import { listMyTasks } from "@/lib/tasks/tasks";
import { createClient } from "@/lib/supabase/server";
import {
  boundSearchGroups,
  buildSearchGroup,
  type DashboardSearchCandidate,
  type DashboardSearchGroup,
  type DashboardSearchSource,
} from "@/lib/search/dashboard-search-model";

/**
 * Universal dashboard search — server composition (control room PR K,
 * capability gap map §11).
 *
 * Searches ONLY object types the caller can ALREADY read, through the SAME
 * RLS-scoped read helpers their pages use (no second read path, no new
 * privilege, NO admin client anywhere in this layer):
 *
 *  - projects       → listManagedProjectsResult() (owns_company RLS)
 *  - tasks          → listMyTasks()              (assignee/creator; degrades
 *                                                 until the D2 migration)
 *  - finance        → listMyFinanceRecords()     (creator/company owner;
 *                                                 degrades until I2)
 *  - conversations  → the communication page's own bounded participant-scoped
 *                     read (id + subject only — RLS limits rows to threads
 *                     the caller participates in)
 *  - bookings       → listMyBookings()           (owner or subject)
 *  - documents      → listMyDocuments()          (worker's OWN records;
 *                                                 disabled/no-worker → absent)
 *
 * DELIBERATELY ABSENT: any people search. No profiles table, no workers
 * table, no scouting/matching import — finding people stays the deterministic
 * scouting flow. Results return the caller's OWN row labels only, so nothing
 * here can leak another user's existence (RLS scopes every read anyway).
 *
 * Every source degrades independently to an absent group — an error or an
 * unapplied migration never fakes a result and never breaks the finder.
 * Read-only: no insert/update/delete/upsert, no RPC, no outbound call.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase;
}

/** Bounded fallback label for a row whose title/subject is empty. */
function fallbackLabel(id: string): string {
  return id.slice(0, 8);
}

/** The worker's OWN journal entries (owner visual acceptance A-1). Direct
 *  RLS-scoped read of the caller's rows — the same table the journal page
 *  lists; deleted / superseded entries never resurface. Label = the entry's
 *  own words, bounded for the result row. */
async function searchOwnJournal(
  nq: string,
): Promise<DashboardSearchGroup | null> {
  try {
    const supabase = await createClient();
    const res = await asAny(supabase)
      .from("journal_entries")
      .select("id, original_text, created_at, deleted_at, superseded_by, correction_of")
      .is("deleted_at", null)
      .is("superseded_by", null)
      .order("created_at", { ascending: false })
      .limit(200);
    if (res.error) return null;
    type Row = { id: string; original_text: string | null; correction_of: string | null };
    // Same one-active-entry-per-chain rule the calendar applies (P0.7): a
    // corrected original never resurfaces as a duplicate result.
    const rows = (res.data ?? []) as Row[];
    const correctedIds = new Set(
      rows.map((r) => r.correction_of).filter((v): v is string => Boolean(v)),
    );
    const candidates: DashboardSearchCandidate[] = rows
      .filter((e) => !correctedIds.has(e.id))
      .map((e) => ({
        id: e.id,
        label: e.original_text?.trim()
          ? e.original_text.trim().slice(0, 96)
          : fallbackLabel(e.id),
        href: "/dashboard/journal",
        haystacks: [e.original_text],
      }),
    );
    return buildSearchGroup("journal", candidates, nq);
  } catch {
    return null;
  }
}

/** Groups whose source was searched only in part (some of its records could
 *  not be read). Kept beside the group, so the finder's JSON is unchanged. */
const PARTLY_READ = new WeakSet<DashboardSearchGroup>();

async function searchOwnProjects(
  nq: string,
): Promise<DashboardSearchGroup | null> {
  try {
    // A failed read is NOT READ (null → `notRead`), never an empty group:
    // "could not read your projects" is not "no project matches" (Codex P2
    // on #3254).
    const result = await listManagedProjectsResult();
    if (result.status !== "ok") return null;
    // Working list read, finished projects NOT: searched, but only in part.
    const candidates: DashboardSearchCandidate[] = result.rows.map((p) => ({
      id: p.id,
      label: p.title?.trim() ? p.title : fallbackLabel(p.id),
      href: `/dashboard/projects/${p.id}`,
      haystacks: [p.title, p.city],
    }));
    const group = buildSearchGroup("projects", candidates, nq);
    if (!result.finishedRead) PARTLY_READ.add(group);
    return group;
  } catch {
    return null;
  }
}

async function searchOwnTasks(nq: string): Promise<DashboardSearchGroup | null> {
  try {
    const result = await listMyTasks();
    if (result.status !== "ok") return null; // needs-migration → honest absence
    const candidates: DashboardSearchCandidate[] = result.tasks.map((t) => ({
      id: t.id,
      label: t.title?.trim() ? t.title : fallbackLabel(t.id),
      href: "/dashboard/tasks",
      haystacks: [t.title],
    }));
    return buildSearchGroup("tasks", candidates, nq);
  } catch {
    return null;
  }
}

async function searchOwnFinance(
  nq: string,
): Promise<DashboardSearchGroup | null> {
  try {
    const result = await listMyFinanceRecords({ companyId: await callerCompanyId() });
    if (result.status !== "ok") return null; // needs-migration → honest absence
    const candidates: DashboardSearchCandidate[] = result.records.map((r) => ({
      id: r.id,
      label: r.title?.trim() ? r.title : fallbackLabel(r.id),
      href: "/dashboard/finance",
      haystacks: [r.title, r.counterpartyName],
    }));
    return buildSearchGroup("finance", candidates, nq);
  } catch {
    return null;
  }
}

/** The communication page's own bounded list read (id + subject only). RLS
 *  limits rows to conversations the caller participates in. */
async function searchOwnConversations(
  nq: string,
): Promise<DashboardSearchGroup | null> {
  try {
    const supabase = await createClient();
    const res = await asAny(supabase)
      .from("conversations")
      .select("id, subject")
      .order("updated_at", { ascending: false })
      .limit(100);
    if (res.error) return null;
    type Row = { id: string; subject: string | null };
    const candidates: DashboardSearchCandidate[] = (
      (res.data ?? []) as Row[]
    ).map((c) => ({
      id: c.id,
      label: c.subject?.trim() ? c.subject : fallbackLabel(c.id),
      href: `/dashboard/communication/${c.id}`,
      haystacks: [c.subject],
    }));
    return buildSearchGroup("conversations", candidates, nq);
  } catch {
    return null;
  }
}

async function searchOwnBookings(
  nq: string,
): Promise<DashboardSearchGroup | null> {
  try {
    const result = await listMyBookings();
    if (result.kind !== "ok") return null;
    const rows = [...result.incoming, ...result.outgoing];
    const candidates: DashboardSearchCandidate[] = rows.map((b) => ({
      id: b.id,
      label: b.roleText?.trim()
        ? b.roleText
        : b.note?.trim()
          ? b.note
          : fallbackLabel(b.id),
      href: "/dashboard/bookings",
      haystacks: [b.roleText, b.note],
    }));
    return buildSearchGroup("bookings", candidates, nq);
  } catch {
    return null;
  }
}

/** The worker's OWN document records (metadata only). The documents page's
 *  own ?type= filter is the exact destination. Non-workers / disabled /
 *  needs-migration → honest absence. */
async function searchOwnDocuments(
  nq: string,
): Promise<DashboardSearchGroup | null> {
  try {
    const result = await listMyDocuments();
    if (result.kind !== "ok") return null;
    const candidates: DashboardSearchCandidate[] = result.documents.map(
      (d) => ({
        id: d.id,
        label: d.country
          ? `${d.documentTypeSlug} — ${d.country}`
          : d.documentTypeSlug,
        href: `/dashboard/documents?type=${encodeURIComponent(d.documentTypeSlug)}`,
        haystacks: [d.documentTypeSlug, d.country],
      }),
    );
    return buildSearchGroup("documents", candidates, nq);
  } catch {
    return null;
  }
}

/** The seven sources, in catalogue order, each read independently. */
const SOURCE_SEARCHERS: readonly (readonly [
  DashboardSearchSource,
  (nq: string) => Promise<DashboardSearchGroup | null>,
])[] = [
  ["journal", searchOwnJournal],
  ["projects", searchOwnProjects],
  ["tasks", searchOwnTasks],
  ["finance", searchOwnFinance],
  ["conversations", searchOwnConversations],
  ["bookings", searchOwnBookings],
  ["documents", searchOwnDocuments],
];

export type DashboardSearchReport = {
  readonly groups: readonly DashboardSearchGroup[];
  /**
   * Sources that produced NO group because they were not read: the read
   * failed, the area is not enabled, or it does not apply to this caller (a
   * non-worker has no document records). "Not read" is never "no match" —
   * a consumer that reports an empty answer must name these (UNKNOWN ≠ 0).
   */
  readonly notRead: readonly DashboardSearchSource[];
  /**
   * Sources that WERE searched but only in part: some of their records could
   * not be read (projects: the finished list). Their matches are in `groups`;
   * a "no match" from them is not "nothing exists".
   */
  readonly partlyRead: readonly DashboardSearchSource[];
};

/**
 * The SAME search, with what could not be searched stated. One read path:
 * `getDashboardSearchGroups` below is this report's `groups`.
 */
export async function getDashboardSearchReport(
  nq: string,
  only?: readonly DashboardSearchSource[],
): Promise<DashboardSearchReport> {
  // A requested subset is applied BEFORE the total cap: with every source
  // searched, six full groups fill the cap and the seventh is dropped, so a
  // caller asking for that one source alone was told "nothing" while matches
  // existed. Sources that were not asked for are not read at all.
  const searchers = only ? SOURCE_SEARCHERS.filter(([source]) => only.includes(source)) : SOURCE_SEARCHERS;
  const settled = await Promise.all(
    searchers.map(async ([source, search]) => [source, await search(nq)] as const),
  );
  return {
    groups: boundSearchGroups(
      settled.map(([, g]) => g).filter((g): g is DashboardSearchGroup => g !== null),
    ),
    notRead: settled.filter(([, g]) => g === null).map(([source]) => source),
    partlyRead: settled.filter(([, g]) => g !== null && PARTLY_READ.has(g)).map(([source]) => source),
  };
}

/**
 * All grouped results for one normalized query — each source independently,
 * bounded by the model's per-source and total caps.
 */
export async function getDashboardSearchGroups(
  nq: string,
): Promise<readonly DashboardSearchGroup[]> {
  return (await getDashboardSearchReport(nq)).groups;
}
