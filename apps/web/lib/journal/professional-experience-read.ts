import "server-only";
import { cache } from "react";

import type { SupabaseClient } from "@supabase/supabase-js";

import { readHistoricalOrgNames, withHistoricalOrgNames } from "@/lib/company/historical-org-names";
import { orgDisplayName } from "@/lib/company/org-display";
import { readAllPages } from "@/lib/journal/journal-list-core";
import type { ExperienceRelationship } from "@/lib/journal/professional-experience";
import { readMyLedOrganizations } from "@/lib/organization-evidence/my-organizations-read";
import {
  isRecordedEngagement,
  PROFESSIONAL_HISTORY_RELATIONSHIPS,
} from "@/lib/player-card/work-history-model";

/**
 * THE PERSON'S RELATIONSHIPS TO ORGANIZATIONS, for the one professional
 * experience reading (decision 0025). Nothing new is stored and nothing is
 * read twice: the same membership spine the profile, the Living CV and the
 * workspace chip already read.
 *
 *  · `engagement_contexts` — every relationship row of the person, ACTIVE
 *    and ENDED alike (an ended job is still history), under the person's own
 *    RLS: the work relationships (`PROFESSIONAL_HISTORY_RELATIONSHIPS`) and
 *    the governing `manager` relationship, which every work-history surface
 *    leaves out because it is administrative — here it is a role of the
 *    person's history (a director's time is experience, owner rule
 *    2026-10-17 §3), carried WITHOUT hours;
 *  · the organizations the person leads through a governing membership
 *    (`readMyLedOrganizations`: owner / manager, with the organization's
 *    stated business periods, e.g. an earlier trading name of the same
 *    business) — a leader with no engagement row is still a leader;
 *  · the period of that leadership, and leadership that ENDED or changed
 *    (`my_leadership_history_v1`, the person's own membership rows and role
 *    changes): losing access does not take the role out of their history.
 *
 * A trigger-provisioned personal context (no organization, no title, no
 * dates) is not a relationship and is dropped by the same rule the profile
 * and the CV use (`isRecordedEngagement`). An ended relationship keeps its
 * organization's name (`withHistoricalOrgNames`).
 *
 * `null` = a read failed (UNKNOWN); the caller then builds the reading from
 * the work model alone and says the roles could not be read.
 */

const LEADERSHIP_RELATIONSHIPS = ["manager"] as const;
const READ_LIMIT = 200;

type ContextRow = {
  id: string;
  relationship_slug: string;
  title: string | null;
  organization_id: string | null;
  status: string | null;
  started_at: string | null;
  ended_at: string | null;
  country_code: string | null;
  organizations: { display_name: string | null; legal_name: string | null } | null;
};

type WorkedPeriodRow = {
  id: string;
  organization_id: string;
  period_label: string;
  legal_entity_label: string | null;
  legal_entity_relation: string;
  basis: string;
  period_start: string | null;
  period_end: string | null;
  source_labels: string[] | null;
  supersedes_id: string | null;
};

/** Stated business periods of organizations the caller worked for (names and
 *  periods only; superseded statements dropped). Empty on any failure. */
export async function readWorkedOrganizationPeriods(
  supabase: SupabaseClient,
  orgIds: readonly string[],
): Promise<Map<string, ExperienceRelationship["businessPeriods"]>> {
  const out = new Map<string, ExperienceRelationship["businessPeriods"]>();
  if (orgIds.length === 0) return out;
  try {
    // The existing RPC accepts at most 100 distinct organizations per call.
    const ids = [...new Set(orgIds)];
    const rows: WorkedPeriodRow[] = [];
    for (let start = 0; start < ids.length; start += 100) {
      // A replacement may be on the last page. Never expose the obsolete
      // statement if a page is missing or changes during this read.
      const batch = ids.slice(start, start + 100);
      const seen = new Set<string>();
      let total: number | undefined;
      for (;;) {
        const { data, error, count } = await supabase
          .rpc("my_worked_organization_periods_v1", { p_org_ids: batch }, { count: "exact" })
          .order("created_at")
          .order("id")
          .range(seen.size, seen.size + READ_LIMIT - 1);
        if (error || !Array.isArray(data) || count == null) return out;
        total ??= count;
        if (count !== total || (!data.length && seen.size !== total)) return out;
        for (const row of data as WorkedPeriodRow[]) {
          if (seen.has(row.id)) return out;
          seen.add(row.id);
          rows.push(row);
        }
        if (seen.size > total) return out;
        if (seen.size === total) break;
      }
    }
    const superseded = new Set(rows.map((r) => r.supersedes_id).filter((x): x is string => !!x));
    for (const r of rows) {
      if (superseded.has(r.id)) continue;
      const list = [...(out.get(r.organization_id) ?? [])];
      list.push({
        id: r.id,
        label: r.period_label,
        from: r.period_start,
        to: r.period_end,
        basis: r.basis,
        legalEntityRelation: r.legal_entity_relation,
        legalEntityLabel: r.legal_entity_label,
        sourceLabels: r.source_labels ?? [],
      });
      out.set(r.organization_id, list);
    }
  } catch {
    return out;
  }
  return out;
}

/** One owner / manager role the caller holds or held through a membership. */
type LeadershipRow = {
  episode_id: string;
  organization_id: string;
  display_name: string | null;
  legal_name: string | null;
  relationship: string;
  started_on: string | null;
  ended_on: string | null;
};

/** Read only the caller's membership history. An opaque, stable key keeps
 * same-day changes distinct. A truncated page must not become a complete CV.
 * The old schema still supports current leadership during a rolling deploy. */
async function readLeadershipHistory(supabase: SupabaseClient): Promise<LeadershipRow[] | null> {
  const rows: LeadershipRow[] = [];
  let after: string | undefined;
  try {
    for (;;) {
      const query = supabase
        .rpc("my_leadership_history_v1", {}, { count: "exact" })
        .order("episode_id", { ascending: true })
        .limit(READ_LIMIT);
      const { data, error, count } = await (after ? query.gt("episode_id", after) : query);
      if (error?.code === "PGRST202" && !after) return [];
      if (error || !Array.isArray(data)) return null;
      const page = data as LeadershipRow[];
      for (const row of page) {
        if (!/^[0-9a-f]{64}$/.test(row.episode_id) || (after && row.episode_id <= after)) return null;
        after = row.episode_id;
        rows.push(row);
      }
      // Exact count is for the filtered page query, including rows beyond
      // the API limit. With no count, continue until the first empty page.
      if (count != null && count < page.length) return null;
      if (count === page.length || (count == null && !page.length)) break;
      if (!page.length) return null;
    }
    return rows.sort((a, b) => {
      if (a.ended_on === b.ended_on) return 0;
      if (!a.ended_on) return -1;
      if (!b.ended_on) return 1;
      return a.ended_on < b.ended_on ? 1 : -1;
    });
  } catch {
    return null;
  }
}

/** Engagement rows → relationships: the ONE mapping both readers use (a
 *  scaffold context is dropped, an ended one keeps its organization's name). */
async function engagementRelationships(
  supabase: SupabaseClient,
  rows: readonly ContextRow[],
  periodsByOrg: ReadonlyMap<string, ExperienceRelationship["businessPeriods"]>,
): Promise<ExperienceRelationship[]> {
  const named = await withHistoricalOrgNames(supabase, [...rows]);
  const out: ExperienceRelationship[] = [];
  for (const row of named) {
    const organizationName = orgDisplayName(row.organizations?.display_name, row.organizations?.legal_name);
    if (!isRecordedEngagement({ title: row.title, started_at: row.started_at, ended_at: row.ended_at, organizationName })) {
      continue;
    }
    out.push({
      engagementContextId: row.id,
      organizationId: row.organization_id,
      organizationName,
      relationship: row.relationship_slug,
      title: row.title?.trim() || null,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      current: row.status === "active" && !row.ended_at,
      source: "engagement",
      countryCode: row.country_code?.trim() || null,
      businessPeriods: row.organization_id ? (periodsByOrg.get(row.organization_id) ?? []) : [],
    });
  }
  return out;
}

const ENGAGEMENT_SELECT =
  "id, relationship_slug, title, organization_id, status, started_at, ended_at, country_code, organizations(display_name, legal_name)";

/**
 * ANOTHER PERSON'S RELATIONSHIPS, AS FAR AS THE VIEWER MAY READ THEM — the
 * input the one reading needs when an organization looks at a person
 * (`/dashboard/people/[workerId]`): it ties the person's journal lines to
 * their organizations so a journal hour inside an organization period is
 * counted once. ONLY the person's `engagement_contexts` rows the VIEWER's RLS
 * returns (their own organization's engagements); never the viewer's own
 * memberships, never the person's roster rows, no business periods (labels
 * only — no hour depends on them). Nothing is widened: what RLS hides is
 * simply absent. `null` = the read failed (the total is then UNKNOWN).
 */
export async function readVisibleExperienceRelationships(
  supabase: SupabaseClient,
  profileId: string,
): Promise<ExperienceRelationship[] | null> {
  if (!profileId) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const contexts = (await (supabase as any)
    .from("engagement_contexts")
    .select(ENGAGEMENT_SELECT)
    .eq("profile_id", profileId)
    .in("relationship_slug", [...PROFESSIONAL_HISTORY_RELATIONSHIPS, ...LEADERSHIP_RELATIONSHIPS])
    .order("started_at", { ascending: false, nullsFirst: false })
    .limit(READ_LIMIT + 1)) as { data: ContextRow[] | null; error: { code?: string } | null };
  if (contexts.error) {
    console.error("[experience] visible engagement read failed:", contexts.error.code);
    return null;
  }
  if ((contexts.data?.length ?? 0) > READ_LIMIT) return null;
  return engagementRelationships(supabase, contexts.data ?? [], new Map());
}

/**
 * REQUEST-SCOPED (DB load, 2026-12-02): the journal, the player card, the
 * work-history card and the CV each ask for the person's ONE professional
 * history in the same render; production edge logs show its engagement,
 * historical-name and worked-period reads 2–4 times in one /dashboard/journal
 * load. React `cache()` answers every ask of one render from the first —
 * keyed on the same client (same caller, same RLS) and the same user. A new
 * render, and every server action, reads afresh. Do not re-read it after a
 * write to the person's history in the same render.
 */
export const readOwnExperienceRelationships = cache(async function readOwnExperienceRelationships(
  supabase: SupabaseClient,
  userId: string,
): Promise<ExperienceRelationship[] | null> {
  const [contexts, led, roster, leadership] = await Promise.all([
    // An older engagement can explain a manager grant. Never classify it as
    // leadership just because it fell outside the first page of relationships.
    readAllPages<ContextRow>(() =>
      supabase
        .from("engagement_contexts")
        .select(ENGAGEMENT_SELECT)
        .eq("profile_id", userId)
        .in("relationship_slug", [...PROFESSIONAL_HISTORY_RELATIONSHIPS, ...LEADERSHIP_RELATIONSHIPS])
        .order("started_at", { ascending: false, nullsFirst: false })
        .order("id"),
    ),
    readMyLedOrganizations().catch(() => ({ kind: "unavailable" }) as const),
    readOwnConfirmedRosterRows(supabase, userId),
    readLeadershipHistory(supabase),
  ]);
  if (contexts.error || contexts.truncated) {
    console.error("[experience] engagement read failed or incomplete");
    return null;
  }
  if (led.kind === "unavailable" || leadership === null) return null;

  const periodsByOrg = new Map<string, ExperienceRelationship["businessPeriods"]>();
  for (const o of led.organizations) {
    periodsByOrg.set(
      o.organizationId,
      o.periods.map((p) => ({
        id: p.id,
        label: p.periodLabel,
        from: p.periodStart,
        to: p.periodEnd,
        basis: p.basis,
        legalEntityRelation: p.legalEntityRelation,
        legalEntityLabel: p.legalEntityLabel,
        sourceLabels: p.sourceLabels,
        fromPrecision: p.periodStartPrecision ?? null,
        toPrecision: p.periodEndPrecision ?? null,
      })),
    );
  }

  // Organizations the person WORKED for but does not lead: their stated
  // earlier periods (e.g. "Vivat Rex") through the worked-organization read
  // (20261020100000) — the same statements, for every person who worked
  // there, not only its managers. Absent function / failed read → none.
  const workedOnly = [
    ...new Set(
      [
        ...contexts.rows.map((r) => r.organization_id),
        ...roster.map((r) => r.organizationId),
        ...leadership.map((r) => r.organization_id),
      ].filter((id): id is string => !!id && !periodsByOrg.has(id)),
    ),
  ];
  for (const [id, periods] of await readWorkedOrganizationPeriods(supabase, workedOnly)) {
    periodsByOrg.set(id, periods);
  }

  const out = await engagementRelationships(supabase, contexts.rows, periodsByOrg);
  // A governing membership with no engagement row of the same relationship
  // is a role of its own — the owner who never wrote themselves into their
  // company's roster, the manager appointed by membership only.
  for (const o of led.organizations) {
    const startedOn = leadership.find(
      (l) => l.organization_id === o.organizationId && l.relationship === o.relationship && !l.ended_on,
    )?.started_on ?? null;
    // A previous engagement ending before this appointment cannot describe it.
    // Unknown dates retain the existing conservative access-only check.
    const concurrent = out.filter(
      (r) => r.organizationId === o.organizationId && (!startedOn || !r.endedAt || r.endedAt.slice(0, 10) >= startedOn),
    );
    if (concurrent.some((r) => r.relationship === o.relationship)) continue;
    if (managerMembershipIsAccessOnly(o.relationship, o.organizationId, concurrent)) continue;
    out.push({
      engagementContextId: null,
      organizationId: o.organizationId,
      organizationName: o.name || null,
      relationship: o.relationship,
      title: null,
      startedAt: startedOn,
      endedAt: null,
      current: true,
      source: "membership",
      businessPeriods: periodsByOrg.get(o.organizationId) ?? [],
    });
  }
  // A roster row the PERSON CONFIRMED (organization_people, linked +
  // worker_confirmed) is a working relationship of its own: the organization
  // recorded them, they accepted it. With no engagement row it was missing
  // from their history — the organization's name, its stated earlier periods
  // and the period of each record (audit 2026-10-20). Recorded by the
  // organization, so it reads as recorded, never as their own declaration; a
  // roster row carries no dates, so none are invented.
  const rosterOnly = roster.filter((r) => !out.some((o) => o.organizationId === r.organizationId));
  if (rosterOnly.length > 0) {
    const names = await readHistoricalOrgNames(
      supabase,
      rosterOnly.map((r) => r.organizationId),
    );
    for (const r of rosterOnly) {
      const n = names.get(r.organizationId);
      out.push({
        engagementContextId: null,
        organizationId: r.organizationId,
        organizationName: n ? orgDisplayName(n.display_name, n.legal_name) : null,
        relationship: r.relationship,
        title: null,
        startedAt: null,
        endedAt: null,
        current: false,
        source: "membership",
        businessPeriods: periodsByOrg.get(r.organizationId) ?? [],
      });
    }
  }
  // Leadership that ended — the membership was closed, or the role changed —
  // stays in the history with its period, beside every other relationship. An
  // engagement row of the same role and time already says it, and a manager's
  // grant during a recorded engagement is access, not a role, exactly as for
  // a current one. An engagement of another time says nothing about this one.
  const liveWorkspaces = new Set(led.organizations.map((o) => o.organizationId));
  for (const l of leadership) {
    // Archiving a workspace does not necessarily close the membership.
    // Keep that record in personal history without claiming current authority
    // or dating its end. Live workspaces were handled above.
    if (!l.ended_on && liveWorkspaces.has(l.organization_id)) continue;
    const during = out.filter((r) => {
      if (r.source !== "engagement" || r.organizationId !== l.organization_id) return false;
      if (!l.ended_on) return !l.started_on || !r.endedAt || r.endedAt.slice(0, 10) >= l.started_on;
      return engagementCoversLeadership(r, { startedOn: l.started_on, endedOn: l.ended_on });
    });
    if (during.some((r) => r.relationship === l.relationship)) continue;
    if (managerMembershipIsAccessOnly(l.relationship, l.organization_id, during)) continue;
    out.push({
      engagementContextId: null,
      leadershipEpisodeId: l.episode_id,
      organizationId: l.organization_id,
      organizationName: orgDisplayName(l.display_name, l.legal_name),
      relationship: l.relationship,
      title: null,
      startedAt: l.started_on,
      endedAt: l.ended_on,
      current: false,
      source: "membership",
      businessPeriods: periodsByOrg.get(l.organization_id) ?? [],
    });
  }
  return out;
});

/** Whether an engagement and an ended leadership were at the same time. A
 *  start the leadership does not state cannot place it before the engagement:
 *  then the engagement must reach its end. An undated engagement is not
 *  proof of another time. */
export function engagementCoversLeadership(
  engagement: Pick<ExperienceRelationship, "startedAt" | "endedAt">,
  leadership: { readonly startedOn: string | null; readonly endedOn: string },
): boolean {
  const from = engagement.startedAt?.slice(0, 10) ?? null;
  const to = engagement.endedAt?.slice(0, 10) ?? null;
  if (from !== null && from > leadership.endedOn) return false;
  return to === null || to >= (leadership.startedOn ?? leadership.endedOn);
}

/**
 * ACCESS IS NOT A PROFESSIONAL ROLE (owner order 2026-10-24). A `manager`
 * MEMBERSHIP is an administrative grant to a workspace. When the person ALSO
 * has a recorded engagement with that organization (consultant, employee,
 * freelancer …), the engagement is what they professionally are there, and
 * the grant is not printed as "manager" in their history — a consultant who
 * administers the operator's workspace is not its manager. Without such an
 * engagement the membership stays a role (the manager appointed by
 * membership only, decision 0025 §4). An OWNER membership is never dropped:
 * ownership is a legal fact, not an access grant. Nothing is written; the
 * membership and its access stay exactly as they are.
 */
export function managerMembershipIsAccessOnly(
  relationship: string,
  organizationId: string,
  recorded: readonly Pick<ExperienceRelationship, "organizationId" | "relationship" | "source">[],
): boolean {
  if (relationship !== "manager") return false;
  return recorded.some(
    (r) =>
      r.source === "engagement" &&
      r.organizationId === organizationId &&
      r.relationship !== "manager" &&
      (PROFESSIONAL_HISTORY_RELATIONSHIPS as readonly string[]).includes(r.relationship),
  );
}

/** Roster kinds that are a working relationship, as the canonical history
 *  slug (PROFESSIONAL_HISTORY_RELATIONSHIPS); a candidate is not one. */
const ROSTER_WORK_KINDS: Record<string, string> = {
  employee: "employee",
  former_employee: "employee",
  agency_worker: "employee",
  subcontractor: "freelancer",
  contractor: "freelancer",
  trainee: "intern",
  apprentice: "intern",
  student: "student",
  graduate: "student",
  programme_participant: "student",
  volunteer: "volunteer",
  // "other" / unset in the source stays exactly that — never a specific role
  // the organization did not state.
  other: "other",
};

/** The caller's own CONFIRMED roster rows — one per organization. RLS lets a
 *  person read only their own rows (linked_profile_id = auth.uid()). A failed
 *  read adds none (the engagement-based history stays as it is). */
async function readOwnConfirmedRosterRows(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ organizationId: string; relationship: string }[]> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any)
      .from("organization_people")
      .select("organization_id, relationship_kind")
      .eq("linked_profile_id", userId)
      .eq("link_state", "linked")
      .eq("link_method", "worker_confirmed")
      .order("created_at", { ascending: true })
      .limit(READ_LIMIT);
    if (error || !Array.isArray(data)) {
      if (error) console.error("[experience] roster read failed:", error.code);
      return [];
    }
    const out = new Map<string, string>();
    for (const r of data as { organization_id: string | null; relationship_kind: string | null }[]) {
      const relationship = ROSTER_WORK_KINDS[r.relationship_kind ?? ""];
      if (!r.organization_id || !relationship || out.has(r.organization_id)) continue;
      out.set(r.organization_id, relationship);
    }
    return [...out].map(([organizationId, relationship]) => ({ organizationId, relationship }));
  } catch {
    return [];
  }
}
