import "server-only";

import { createClient } from "@/lib/supabase/server";
import { readProjectCanonicalMap } from "@/lib/projects/projects";
import {
  summarizeOrganizationProjects,
  type OrganizationProjects,
} from "@/lib/organization-evidence/organization-projects";
import {
  summarizeOrganizationJournal,
  type OrganizationJournal,
  type OrganizationJournalRow,
} from "@/lib/organization-evidence/organization-journal";
import {
  JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
  JOURNAL_ENTRY_METRICS_EMBED,
} from "@/lib/journal/journal-list-core";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { withSessionWorkspacePointer, listWorkspaceMemberships } from "@/lib/company/active-organization";
import type { DomainCaller } from "@/lib/domain/caller";
import type { BusinessHistoryIdentity } from "./business-history-header";
import { resolveHistoryReadOrganization } from "./history-read-grant";
import { untypedClient } from "./evidence-store";
import { recordProjectId } from "./professional-history-context";
import {
  CLIENT_PARTY_ROLE,
  listEvidenceRecords,
  listRecordIdsAttributedTo,
  PERFORMING_PARTY_ROLES,
} from "./import-core";
import { clientsOfRecords, summarizeWorkForClient, type WorkForClient } from "./work-for-client";
import { listAllEvidenceRecords, readAllPages } from "./evidence-pagination";
import {
  buildBusinessHistory,
  livePeriods,
  type BusinessHistory,
  type HistoryPeriodStatement,
} from "./business-history";
import {
  buildCompanyWorkHistory,
  placeKeyOf,
  type CompanyWorkHistory,
  type PlaceObjectFacts,
} from "./company-work-history";

/**
 * Loads the ACTIVE organization's imported work history through the caller's
 * own RLS session (never service role) — the same records the history door
 * lists per session, here folded by place. Fail-closed and honest:
 *
 *   ready        the history, possibly empty (`history.totalRecords === 0`)
 *   elsewhere    the active organization has none, but ANOTHER organization the
 *                caller belongs to does — said by name, so a person acting in
 *                the wrong workspace is told where the work is, not that it
 *                never existed
 *   unavailable  a failed read — NEVER rendered as "no history"
 *   hidden       personal workspace / no authority: nothing to show
 */
export type CompanyWorkHistoryLoad =
  | {
      readonly kind: "ready";
      readonly organizationId: string;
      readonly organizationName: string;
      readonly readOnly: boolean;
      /** The business history read in periods (owner model 2026-09-30); null
       *  when the period or source-label read failed (UNKNOWN, never empty). */
      readonly business: BusinessHistory | null;
      /** WHO this organization legally is, for the business-history header's
       *  own-vs-earlier split: its canonical legal name (display name only as
       *  a fallback) and the period statements that name THIS organization as
       *  their legal entity. A failed read leaves the names only. */
      readonly identity: BusinessHistoryIdentity;
      readonly history: CompanyWorkHistory;
      readonly elsewhere: readonly { readonly id: string; readonly name: string; readonly count: number }[];
      /** Roster person id → linked worker id (only `linked` rows). */
      readonly linkedWorkers: Readonly<Record<string, string>>;
      /** The organization's own projects on the platform (#3354: its track
       *  record). Null when they could not be read — never shown as "none". */
      readonly projects: OrganizationProjects | null;
      /** Work its people recorded in the journal under THIS organization's
       *  engagements (Lane G's contract, rule 2). A separate ledger from the
       *  imported history, never added to it. Null when it could not be read
       *  — never shown as "no hours". */
      readonly journal: OrganizationJournal | null;
      /** This organization's own roster rows. A person on a record another
       *  organization attributes here belongs to THAT roster: their card is
       *  not this organization's to open. */
      readonly ownPeople: Readonly<Record<string, true>>;
      /** Records stored in ANOTHER organization's books that name this one as the performing company. */
      readonly attributedCount: number;
      /** Work partners did FOR this organization (records in their books naming it as
       *  `client`), as one aggregate with no names (decision 0033). Null: none, or
       *  unreadable — it is never folded into this organization's own work. */
      readonly forClient: WorkForClient | null;
      /** The clients this organization's own records name, most records first. `name`
       *  is null when the caller cannot read that organization (never guessed). */
      readonly clients: readonly { readonly organizationId: string; readonly name: string | null; readonly records: number }[];
      /** The organization's own records name IT as `subcontractor`: only then
       *  may the page call it a subcontractor (a `client` party alone proves
       *  only whom the work was for). */
      readonly performedAsSubcontractor: boolean;
      /** A read of the work stored in partners' books failed: the surface says so,
       *  and an absent aggregate then means UNKNOWN, never "none" (SEP-7). */
      readonly partnerWorkUnreadable: boolean;
      /** A safety ceiling was reached while reading: the totals cover only
       *  what was read and the surface MUST say so (never a silent cap). */
      readonly truncated: boolean;
    }
  | { readonly kind: "unavailable" }
  | { readonly kind: "hidden" };

const db = untypedClient;
/** Ids per `.in()` — a URL-length bound, not a coverage cap. */
const ID_CHUNK = 100;

export async function loadCompanyWorkHistory(
  locale: string,
  /** An organization the caller names (`?org=`), checked against the caller's
   *  OWN memberships by `resolveEvidenceOrganization`; absent → the active one. */
  requestedOrganizationId: string | null = null,
  /** How many projects the summary lists (its counts always cover all). The
   *  history page keeps the default preview; the organization's Living CV
   *  asks for its whole Projects block. */
  options: { readonly projectLimit?: number } = {},
): Promise<CompanyWorkHistoryLoad> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "hidden" };
  const caller: DomainCaller = await withSessionWorkspacePointer({
    supabase,
    userId: user.id,
    locale,
  });

  const org = await resolveHistoryReadOrganization(caller, requestedOrganizationId);
  if (!org.ok) {
    return org.reason === "unavailable" ? { kind: "unavailable" } : { kind: "hidden" };
  }

  // Every read is PAGED to the end (the server answers at most 1000 rows):
  // production holds 2,944 records for one organization, and a bare
  // `.limit(1000)` made every total on this page silently wrong.
  const [recs, objs, people, projectRows, journal] = await Promise.all([
    listAllEvidenceRecords(caller, { organizationId: org.organizationId }),
    readAllPages<{
      id: string;
      name: string;
      address_line: string | null;
      city: string | null;
      project_id: string | null;
      status: string | null;
    }>((from, to) =>
      db(supabase)
        .from("work_objects")
        .select("id, name, address_line, city, project_id, status")
        .eq("organization_id", org.organizationId)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    readAllPages<{
      id: string;
      linked_worker_id: string | null;
      link_state: string | null;
      link_method: string | null;
    }>(
      (from, to) =>
        db(supabase)
          .from("organization_people")
          .select("id, linked_worker_id, link_state, link_method")
          .eq("organization_id", org.organizationId)
          .order("id", { ascending: true })
          .range(from, to),
    ),
    // The organization's own projects on the platform — its track record
    // (#3354). RLS decides what the caller reads; a duplicate project is a
    // record fact, never counted twice. Unreadable -> no projects section.
    readAllPages<{ id: string; title: string | null; city: string | null; status: string | null; created_at: string }>(
      (from, to) =>
        db(supabase)
          .from("projects")
          .select("id, title, city, status, created_at")
          .eq("organization_id", org.organizationId)
          .neq("record_state", "duplicate")
          .order("id", { ascending: true })
          .range(from, to),
      { probeAtCeiling: true },
    ),
    readOrganizationJournal(supabase, org.organizationId),
  ]);
  if (recs.kind !== "ok" || !objs || !people) return { kind: "unavailable" };
  const projects = projectRows
    ? summarizeOrganizationProjects(
        projectRows.rows.map((r) => ({
          id: r.id,
          title: r.title,
          city: r.city,
          status: r.status,
          createdAt: r.created_at,
        })),
        options.projectLimit,
        projectRows.truncated,
      )
    : null;

  // A place on a fragment project (record_state = duplicate) belongs to the
  // canonical project it was merged into: periods count real projects and
  // place links open the canonical one. Unreadable marker → nothing re-routed.
  const { canonicalOf } = await readProjectCanonicalMap(
    supabase,
    objs.rows.map((o) => o.project_id).filter((id): id is string => !!id),
  );
  const objects: PlaceObjectFacts[] = objs.rows.map((o) => ({
    id: o.id,
    name: o.name,
    addressLine: o.address_line,
    city: o.city,
    projectId: o.project_id ? (canonicalOf.get(o.project_id) ?? o.project_id) : null,
    archived: o.status === "archived",
  }));
  const linkedWorkers: Record<string, string> = {};
  const ownPeople: Record<string, true> = {};
  for (const p of people.rows) {
    ownPeople[p.id] = true;
    // Identity only by the PERSON's own confirmation (integrity doors v1).
    if (p.link_state === "linked" && p.link_method === "worker_confirmed" && p.linked_worker_id)
      linkedWorkers[p.id] = p.linked_worker_id;
  }

  // Work stored in another organization's books that names this one as a
  // party. The records SELECT policy already admits them; they are read, never
  // copied. Only a PERFORMING role makes it this organization's own work. A
  // `client` row is work a partner did FOR this organization (decision 0033):
  // it is summed apart, with no person, place or partner name.
  const own = new Set(recs.records.map((r) => r.id));
  const readElsewhere = async (roles: readonly string[]) => {
    const ids = await listRecordIdsAttributedTo(caller, org.organizationId, roles);
    if (ids.kind !== "ok") return null;
    const wanted = ids.recordIds.filter((id) => !own.has(id));
    const found: (typeof recs.records)[number][] = [];
    for (let i = 0; i < wanted.length; i += ID_CHUNK) {
      const extra = await listEvidenceRecords(caller, {
        recordIds: wanted.slice(i, i + ID_CHUNK),
        limit: ID_CHUNK,
      });
      if (extra.kind !== "ok") return null;
      found.push(...extra.records.filter((r) => r.organizationId !== org.organizationId));
    }
    return found;
  };
  const [performedHere, doneForHere] = await Promise.all([
    readElsewhere(PERFORMING_PARTY_ROLES),
    readElsewhere([CLIENT_PARTY_ROLE]),
  ]);
  const attributed = performedHere ?? [];
  const forClient = doneForHere ? summarizeWorkForClient(doneForHere) : null;
  const history = buildCompanyWorkHistory([...recs.records, ...attributed], objects);
  const clients = await nameClients(supabase, clientsOfRecords(recs.records, org.organizationId));

  const [business, identity] = await Promise.all([
    readBusinessHistory(supabase, org.organizationId, recs.records, objects),
    readBusinessHistoryIdentity(supabase, org.organizationId, org.organizationName),
  ]);

  // Where is the work if not here? Only when this organization holds none.
  const elsewhere: { id: string; name: string; count: number }[] = [];
  if (history.totalRecords === 0) {
    try {
      const memberships = await listWorkspaceMemberships(caller);
      for (const w of memberships) {
        if (w.kind !== "organization" || w.id === org.organizationId) continue;
        const c = await listAllEvidenceRecords(caller, { organizationId: w.id });
        if (c.kind === "ok" && c.records.length > 0) {
          elsewhere.push({ id: w.id, name: w.name?.trim() || w.id, count: c.records.length });
        }
      }
    } catch {
      /* the hint is best-effort; the empty state stays honest without it */
    }
  }

  return {
    kind: "ready",
    organizationId: org.organizationId,
    organizationName: org.organizationName,
    readOnly: org.readOnly,
    business,
    identity,
    history,
    elsewhere,
    linkedWorkers,
    projects,
    journal,
    ownPeople,
    attributedCount: attributed.length,
    forClient,
    clients,
    performedAsSubcontractor: recs.records.some((r) =>
      r.parties.some((p) => p.role === "subcontractor" && p.organizationId === org.organizationId),
    ),
    partnerWorkUnreadable: performedHere === null || doneForHere === null,
    truncated: recs.truncated,
  };
}

/**
 * The client organizations' names, under the caller's own RLS. A client the
 * caller is not a member of is named by the label its records carry
 * (`party_label`); with neither it stays unnamed (null), never guessed or widened.
 */
async function nameClients(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clients: readonly { readonly organizationId: string; readonly records: number; readonly label: string | null }[],
): Promise<{ organizationId: string; name: string | null; records: number }[]> {
  if (clients.length === 0) return [];
  const names = new Map<string, string>();
  try {
    const res = await db(supabase)
      .from("organizations")
      .select("id, legal_name, display_name")
      .in("id", clients.map((c) => c.organizationId));
    for (const o of (res.data ?? []) as { id: string; legal_name: string | null; display_name: string | null }[]) {
      const name = (o.display_name ?? o.legal_name ?? "").trim();
      if (name) names.set(o.id, name);
    }
  } catch {
    /* unnamed, never guessed */
  }
  return clients.map((c) => ({
    organizationId: c.organizationId,
    records: c.records,
    name: names.get(c.organizationId) ?? c.label,
  }));
}

/**
 * The organization's journal work, read the one way the contract allows: its
 * engagements (`engagement_contexts.organization_id`), then the live entries
 * on them (`journal_entries.engagement_context_id`). An engagement's status is
 * not filtered: work recorded under a since-ended engagement still happened
 * here. Ids, timestamps, review rows and metric rows only: never the entry
 * text. RLS's org-manager branch decides what comes back; nothing widens it.
 */
async function readOrganizationJournal(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
): Promise<OrganizationJournal | null> {
  try {
    const contexts = await readAllPages<{ id: string }>(
      (from, to) =>
        db(supabase)
          .from("engagement_contexts")
          .select("id")
          .eq("organization_id", organizationId)
          .order("id", { ascending: true })
          .range(from, to),
      { probeAtCeiling: true },
    );
    if (!contexts || contexts.truncated) return null;
    const ids = contexts.rows.map((r) => r.id);
    const select = [
      "id, worker_id, created_at, correction_of, engagement_context_id, subject:workers(profile_id)",
      JOURNAL_ENTRY_CONFIRMATIONS_EMBED,
      JOURNAL_ENTRY_METRICS_EMBED,
    ].join(", ");
    const rows: OrganizationJournalRow[] = [];
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const chunk = ids.slice(i, i + ID_CHUNK);
      const page = await readAllPages<OrganizationJournalRow>((from, to) =>
        db(supabase)
          .from("journal_entries")
          .select(select)
          .in("engagement_context_id", chunk)
          .is("deleted_at", null)
          .is("superseded_by", null)
          .order("id", { ascending: true })
          .range(from, to),
      );
      if (!page || page.truncated) return null;
      rows.push(...page.rows);
    }
    const { todayIso, horizonIso } = await viewerWorkToday();
    return summarizeOrganizationJournal(rows, todayIso, horizonIso);
  } catch {
    return null;
  }
}

type PeriodRow = {
  id: string;
  period_label: string;
  legal_entity_label: string | null;
  source_labels: string[] | null;
  period_start: string | null;
  period_end: string | null;
  continuity: HistoryPeriodStatement["continuity"];
  legal_entity_relation: HistoryPeriodStatement["legalEntityRelation"];
  basis: HistoryPeriodStatement["basis"];
  basis_reference: string | null;
  statement: string | null;
  supersedes_id: string | null;
  created_at: string;
  period_start_precision: HistoryPeriodStatement["periodStartPrecision"];
  period_end_precision: HistoryPeriodStatement["periodEndPrecision"];
};

/**
 * The organization's period statements + each record's verbatim source label,
 * composed with the records already read (business-history.ts). Two bounded
 * RLS reads; either failing makes the whole reading UNKNOWN (null) - a history
 * read without its periods would place every record as "not placed".
 */
/** The organization's legal identity for the header split (Codex P2 on
 *  #2894): the presentation name is not the legal entity — an organization
 *  whose display and legal names differ must still see its OWN legally named
 *  period as its own. Best-effort: a failed read keeps the display name. */
async function readBusinessHistoryIdentity(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  displayName: string,
): Promise<BusinessHistoryIdentity> {
  try {
    const [org, own] = await Promise.all([
      db(supabase).from("organizations").select("legal_name, display_name").eq("id", organizationId).maybeSingle(),
      db(supabase)
        .from("organization_history_periods")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("legal_entity_organization_id", organizationId)
        .limit(200),
    ]);
    const row = (org?.data ?? null) as { legal_name: string | null; display_name: string | null } | null;
    return {
      legalName: row?.legal_name?.trim() || null,
      displayName: row?.display_name?.trim() || displayName || null,
      ownStatementIds: own?.error ? [] : ((own?.data ?? []) as { id: string }[]).map((r) => r.id),
    };
  } catch {
    return { legalName: null, displayName: displayName || null, ownStatementIds: [] };
  }
}

async function readBusinessHistory(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  records: readonly {
    id: string;
    personId: string;
    workObjectId: string | null;
    projectId: string | null;
    activityDate: string | null;
    periodStart: string | null;
    periodEnd: string | null;
    hours: number | null;
    contextLabel: string | null;
    withdrawn: boolean;
    superseded: boolean;
  }[],
  objects: readonly PlaceObjectFacts[],
): Promise<BusinessHistory | null> {
  const [periods, labels] = await Promise.all([
    db(supabase)
      .from("organization_history_periods")
      .select(
        "id, period_label, legal_entity_label, source_labels, period_start, period_end, continuity, legal_entity_relation, basis, basis_reference, statement, supersedes_id, created_at, period_start_precision, period_end_precision",
      )
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: true })
      .limit(200),
    readAllPages<{ id: string; source_sheet: string | null }>((from, to) =>
      db(supabase)
        .from("organization_evidence_records")
        .select("id, source_sheet:source_fact->>source_sheet")
        .eq("organization_id", organizationId)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  if (periods.error || !labels) return null;
  const statements = livePeriods(
    ((periods.data ?? []) as PeriodRow[]).map((p) => ({
      id: p.id,
      periodLabel: p.period_label,
      legalEntityLabel: p.legal_entity_label,
      sourceLabels: p.source_labels ?? [],
      periodStart: p.period_start,
      periodEnd: p.period_end,
      continuity: p.continuity,
      legalEntityRelation: p.legal_entity_relation,
      basis: p.basis,
      basisReference: p.basis_reference,
      statement: p.statement,
      createdAt: p.created_at,
      supersedesId: p.supersedes_id,
      periodStartPrecision: p.period_start_precision ?? null,
      periodEndPrecision: p.period_end_precision ?? null,
    })),
  );
  const labelOf = new Map(labels.rows.map((r) => [r.id, r.source_sheet?.trim() || null]));
  const projectOfObject = new Map(objects.map((o) => [o.id, o.projectId]));
  return buildBusinessHistory(
    records
      // Effective records only: a withdrawn import or a superseded original counts nowhere.
      .filter((r) => !r.withdrawn && !r.superseded)
      .map((r) => ({
        id: r.id,
        personId: r.personId,
        workObjectId: r.workObjectId,
        projectId: recordProjectId(r, projectOfObject),
        activityDate: r.activityDate,
        periodStart: r.periodStart,
        periodEnd: r.periodEnd,
        hours: r.hours,
        sourceLabel: labelOf.get(r.id) ?? null,
        // The place exactly as the place list groups it: one meaning of
        // "place" on the whole page (owner P0 2026-11-24).
        placeKey: placeKeyOf(r),
      })),
    statements,
  );
}
