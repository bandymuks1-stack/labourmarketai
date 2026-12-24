"use server";

import "server-only";
import { orgDisplayName } from "@/lib/company/org-display";

import { getTranslations } from "next-intl/server";

import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import {
  activeOrganizationOf,
  orderContextsForChoice,
  resolveEngagementContext,
  type ContextResolution,
  type EngagementCandidate,
} from "@/lib/journal/engagement-context-selection";
import {
  composeDistinctEngagementLabels,
  unnamedOrganizationKind,
} from "@/lib/journal/engagement-label";
import { PROFESSIONAL_HISTORY_RELATIONSHIPS } from "@/lib/player-card/work-history-model";
import { withHistoricalOrgNames } from "@/lib/company/historical-org-names";
import { projectsForContext, type AssignedProject } from "@/lib/journal/project-attribution";
import { readActiveProjectsByOrg } from "@/lib/journal/project-attribution-read";

/**
 * Read the worker's WRITABLE engagement contexts for the conversation work-log
 * flow. A journal entry must pin to an engagement context (doctrine §5.5, and
 * `create_journal_entry_full` requires it), so before offering to save we load
 * the worker's active work-side contexts.
 *
 * This is a READ of the canonical `engagement_contexts` table under the
 * caller's own RLS — it mirrors the journal page's own query (same filter,
 * same ordering). It writes nothing and creates no parallel structure; the save
 * still goes through the canonical `createJournalEntry`.
 */

// The canonical list, imported rather than re-declared: this file used to keep
// its own copy, which is exactly how the CV, the profile card and this selector
// drifted apart before. A placement context (student/volunteer) is writable
// too — a student on placement logs real work, and refusing them a context
// meant the journal could not record it at all.

export type WorkLogEngagement = {
  id: string;
  label: string;
  isPrimary: boolean;
  /** The organization's own name (null = the personal context) — what a
   *  sentence that names its employer is matched against. */
  orgName?: string | null;
  /** The projects the worker is ACTIVELY assigned to in this context's
   *  organization (2+ → the flow must ask which; see project-attribution). */
  projects?: AssignedProject[];
};

export type WorkLogEngagementsResult =
  | {
      kind: "ok";
      engagements: WorkLogEngagement[];
      /** How the default was decided. `rule: "C"` means several engagements
       *  are legitimately possible and `selectedId` is null — the flow must
       *  ASK rather than preselect. */
      resolution: ContextResolution;
      /** Organizations the person's relationship with has ENDED (and none is
       *  active) — names only, through the narrow historical-names read. A
       *  sentence naming one of these must not be filed under another org. */
      endedOrgNames?: string[];
      /** Localized sentence for the organization the person ACTS FOR ("…no
       *  work relationship with X is recorded" — a membership is access, not a
       *  work relationship; owner P0 2026-10-29). Null in the personal space.
       *  Shown only while the resolution for the work date says
       *  `activeWorkspaceWithoutContext`, so that organization is never
       *  silently missing from the choice. */
      activeWorkspaceNotice?: string | null;
      /** The facts `resolution` was computed from, so the flow re-resolves
       *  with the SAME pure resolver when the person changes the work date —
       *  applicability is bounded by the day (Codex P2 on #2884). */
      candidates?: EngagementCandidate[];
      activeOrganizationId?: string | null;
    }
  | { kind: "no-worker" }
  /** Nothing to record into; the organizations worked for before are named. */
  | { kind: "no-context"; endedOrgNames?: string[] }
  | { kind: "not-authed" }
  /** A read did not answer: never "no worker profile" or "no work relationship"
   *  (decision 0022, SEP-7). */
  | { kind: "unavailable" };

/**
 * ENDED relationships, named (2026-09-29): "…betonavau pamatus Alfa objekte"
 * by a worker whose Alfa relationship had ended preselected their only active
 * organization. Best-effort: a failed read names nothing and the card behaves
 * exactly as before.
 */
async function readEndedOrgNames(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  active: readonly { readonly organizationId: string | null }[],
  /** A pause is not an end: said as "ended" only what has ended. */
  statuses: readonly ("ended" | "paused")[],
): Promise<string[]> {
  try {
    const activeOrgIds = new Set(active.map((e) => e.organizationId).filter(Boolean));
    const { data: endedRows } = await supabase
      .from("engagement_contexts")
      .select("organization_id, organizations(display_name, legal_name)")
      .eq("profile_id", userId)
      .in("status", [...statuses])
      .not("organization_id", "is", null)
      .limit(50);
    const named = await withHistoricalOrgNames(
      supabase,
      ((endedRows ?? []) as unknown as {
        organization_id: string | null;
        organizations: { display_name: string | null; legal_name: string | null } | null;
      }[]).filter((r) => r.organization_id && !activeOrgIds.has(r.organization_id)),
    );
    return [
      ...new Set(
        named
          .map((r) => orgDisplayName(r.organizations?.display_name, r.organizations?.legal_name))
          .filter((n): n is string => Boolean(n)),
      ),
    ];
  } catch {
    return [];
  }
}

export async function listWorkLogEngagements(
  workDay?: string | null,
): Promise<WorkLogEngagementsResult> {
  // The day the work happened, when the caller knows it. A malformed value is
  // no signal (never an error): the resolution then ignores day bounds, as
  // before.
  const day = typeof workDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(workDay) ? workDay : null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not-authed" };

  const { data: worker, error: workerError } = await supabase
    .from("workers")
    .select("id")
    .eq("profile_id", user.id)
    .maybeSingle();
  if (workerError) return { kind: "unavailable" };
  if (!worker) return { kind: "no-worker" };

  const { data: ecRows, error: ecError } = await supabase
    .from("engagement_contexts")
    .select(
      "id, relationship_slug, title, is_primary, organization_id, status, started_at, ended_at, organizations(display_name, legal_name, organization_type)",
    )
    .eq("profile_id", user.id)
    .eq("status", "active")
    .in("relationship_slug", [...PROFESSIONAL_HISTORY_RELATIONSHIPS])
    .order("is_primary", { ascending: false });
  if (ecError) return { kind: "unavailable" };

  // A context with no org and no title used to fall back to the RAW
  // relationship slug — the owner saw a literal "employee" in a Lithuanian
  // dropdown (owner audit §6.2). The registry slugs are a closed set, so
  // they localize here, at the one place the label is composed.
  const t = await getTranslations("conversation.worklog");
  const relationshipLabel = (slug: string): string =>
    t.has(`relationship.${slug}`) ? t(`relationship.${slug}`) : t("relationship.other");

  /**
   * The CANONICAL relationship vocabulary — the one list the CV, the profile
   * and the invitation screens already print, and the only one that carries
   * every registry slug including `student` and `volunteer`.
   *
   * It is asked FIRST everywhere a relationship is named in this flow, with
   * `conversation.worklog.relationship.*` kept only as this flow's own older
   * fallback wording. That order matters and used to be the other way around
   * for the base label:
   *
   *   a learner whose placement has no organization display name and no title
   *   fell through to `relationship.student`, which does not exist in that
   *   catalogue, and therefore printed "Kita" / "Other" — for exactly the
   *   education case the selector exists to name. The row was reachable and
   *   loggable; it just refused to say what it was.
   *
   * Resolving through the canonical catalogue fixes `student` and `volunteer`
   * in all five active locales at once and adds no sixth copy of the
   * relationship names, which is the whole reason this catalogue exists.
   * The fallback chain is unchanged and still ends at `relationship.other`, so
   * a genuinely unknown slug can still never reach a reader raw.
   */
  const tRelationships = await getTranslations("relationshipTypes");
  const canonicalRelationship = (slug: string): string =>
    tRelationships.has(slug) ? tRelationships(slug) : relationshipLabel(slug);

  /**
   * ONE LABEL COMPOSER FOR EVERY CONTEXT SELECTOR (issue #1689, defect J).
   *
   * This file used to compose its own label (`orgName ?? title ??
   * relationship`, then "— relationship" appended when two bases collided)
   * while the journal page composed the same rows a different way ("Org ·
   * Rel", "Asmeninis įrašas · title"). Two org-less employee contexts then
   * rendered here as "Darbuotojas — Darbuotojas": the base WAS the
   * relationship, and the ambiguity qualifier repeated it.
   *
   * Both surfaces now hand the same facts to `composeDistinctEngagementLabels`
   * (`lib/journal/engagement-label.ts`): an organization context reads "Org ·
   * Relationship" (the org TYPE when it has no name — never a dash), a
   * personal one "Asmeninis įrašas [· title]", a collision is qualified by
   * the title, else the start month, never by a word already present, and
   * the list comes back pairwise distinct. A learner on placement at the
   * company that also employs them — the ordinary education case — is told
   * apart by the relationship word, exactly as before; the journal is
   * evidence and the choice must not be a guess.
   *
   * The relationship word still comes from `canonicalRelationship` above —
   * the ONE catalogue, with the older worklog wording as its fallback.
   */
  const tJournal = await getTranslations("journal");
  const personalEntryLabel = tJournal("personalEntry");
  const rows = (ecRows ?? []).map((e) => {
    const org = e.organizations as {
      display_name: string | null;
      legal_name: string | null;
      organization_type: string | null;
    } | null;
    // An organization with no display/legal name says so ("Agency without a
    // name"), never its bare type — that read like a real, named choice.
    const orgTypeLabel = org
      ? tJournal(`unnamedOrganization.${unnamedOrganizationKind(org.organization_type)}`)
      : null;
    return {
      row: e,
      input: {
        orgName: orgDisplayName(org?.display_name, org?.legal_name) ?? null,
        orgTypeLabel,
        title: e.title ?? null,
        relationshipLabel: canonicalRelationship(e.relationship_slug),
        personalEntryLabel,
        isPersonal: !org,
        startedAt: (e as { started_at?: string | null }).started_at ?? null,
      },
    };
  });
  const labels = composeDistinctEngagementLabels(rows.map((r) => r.input));

  const engagements: (WorkLogEngagement & { organizationId: string | null })[] =
    rows.map(({ row: e }, i) => ({
      id: e.id,
      label: labels[i],
      isPrimary: Boolean(e.is_primary),
      orgName: rows[i].input.orgName,
      organizationId:
        ((e as { organization_id?: string | null }).organization_id as
          | string
          | null) ?? null,
    }));

  if (engagements.length === 0) {
    return { kind: "no-context", endedOrgNames: await readEndedOrgNames(supabase, user.id, [], ["ended"]) };
  }

  // The active projects per organization — one bounded read, so the flow can
  // ask "which project?" instead of the hours landing against none.
  // Null = the projects could not be read: the flow then offers no project
  // question, and the save is refused visibly by the write core
  // (`projects_unreadable`) — never filed against no project (decision 0022).
  const projectsByOrg = (await readActiveProjectsByOrg(supabase, worker.id)) ?? new Map();

  // Context Intelligence (rebuild phase 3): the ACTIVE WORKSPACE orders the
  // choice — the ONE order (owner P0 2026-10-29): the active workspace's
  // organization first, other organizations next, personal last (is_primary
  // preserved within a group by the stable sort) — and is a resolution SIGNAL
  // (rule W): exactly one applicable context at the organization the person
  // acts for is preselected. Request-cached read; honest no-op when the
  // workspace is personal.
  // The SAME resolution the chip renders — no caller-chosen identity, so the
  // default here can never name a different workspace than the header does.
  const workspace = await getWorkspaceContext();
  const activeOrgId = activeOrganizationOf(workspace);
  const ordered = orderContextsForChoice(engagements, activeOrgId, (e) => e.organizationId);

  // The DEFAULT is the resolution, not the first row. Ordering above only
  // decides how the list reads; which context the work belongs to is decided
  // by the hierarchy — and on real ambiguity it decides NOTHING, so the flow
  // asks. This is the second of the two work-log entry points; the journal
  // composer is the other, and both must resolve identically or the same
  // hours land in different places depending on where they were typed.
  const candidates: EngagementCandidate[] = (ecRows ?? []).map((e) => {
      const r = e as {
        id: string;
        relationship_slug: string;
        organization_id?: string | null;
        status?: string | null;
        started_at?: string | null;
        ended_at?: string | null;
        is_primary?: boolean | null;
      };
      return {
        id: r.id,
        relationshipSlug: r.relationship_slug,
        organizationId: r.organization_id ?? null,
        status: r.status ?? "active",
        startedAt: r.started_at ?? null,
        endedAt: r.ended_at ?? null,
        isPrimary: r.is_primary === true,
      };
    });
  const resolution = resolveEngagementContext({
    candidates,
    workDay: day,
    activeOrganizationId: activeOrgId,
  });

  // Acting for an organization with no recorded work relationship there: say
  // it plainly. Nothing is created — the person picks among their real
  // contexts (or records the relationship where the product offers it).
  let activeWorkspaceNotice: string | null = null;
  if (activeOrgId) {
    const acting = workspace.workspaces.find((w) => w.id === activeOrgId) ?? null;
    activeWorkspaceNotice = tJournal("activeWorkspaceNoRelationship", {
      org:
        acting?.name ||
        tJournal(
          `unnamedOrganization.${unnamedOrganizationKind(acting?.organizationType)}`,
        ),
    });
  }

  const endedOrgNames = await readEndedOrgNames(supabase, user.id, engagements, ["ended", "paused"]);

  return {
    kind: "ok",
    engagements: ordered.map(({ id, label, isPrimary, orgName, organizationId }) => ({
      id,
      label,
      isPrimary,
      orgName,
      projects: projectsForContext(projectsByOrg, organizationId),
    })),
    resolution,
    endedOrgNames,
    activeWorkspaceNotice,
    candidates,
    activeOrganizationId: activeOrgId,
  };
}
