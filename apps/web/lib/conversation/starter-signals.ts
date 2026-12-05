import "server-only";

import { liveJournalEntriesOnly } from "@/lib/journal/journal-list-core";
import { actsAsAgency } from "@/lib/company/agency-capability";
import { createClient } from "@/lib/supabase/server";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import { getActiveOrganizationContext } from "@/lib/company/active-organization";
import { readOrganizationCapabilities } from "@/lib/organizations/capability-read";
import { organizationCapabilities } from "@/lib/organizations/capabilities";
import { isEducationFirstWorkspace } from "@/lib/conversation/education-home";
import { listSharedRequestsForAgency, listAgencyOfferProgress } from "@/lib/agency/bridge-read";
import type { OfferProgressState, SharedRequestsState } from "@/lib/agency/bridge-model";
import { DEMAND_KIND_OR_FILTER } from "@/lib/demand/market-direction";
import { PRIVACY_REQUEST_SOURCE } from "@/lib/privacy/privacy-request-model";
import { ROLLUP_OPEN_DEMAND_STATUSES } from "@/lib/company/org-demand-rollup";
import {
  UNKNOWN_FACTS,
  UNKNOWN_PERSON_FACTS,
  type CompanyStarterFacts,
  type Fact,
  type PersonStarterFacts,
  type StarterSignals,
} from "@/lib/conversation/starters";

/**
 * STARTER SIGNALS — the server half of `lib/conversation/starters.ts`.
 *
 * Reads, under the caller's own RLS, the few counts that decide which NEXT
 * REAL STEP each capability track offers: open needs, projects, roster,
 * client connections, shared requests, proposals, learners, programmes. Every
 * read is bounded (counts, up to three home rows per list, or existing bridge
 * RPCs), independent (its own try/catch), and degrades to `null` — a degraded read contributes
 * nothing, never a fabricated "0" that would suggest a first step already
 * taken or not taken.
 *
 * Same canonical resolvers the company page and the agency chat adapter use
 * (membership-validated employer context → creator-or-governing-member
 * company read → `organization_roles`); no second projection of the world.
 */
export interface WorkspaceStarterContext {
  readonly signals: StarterSignals;
  /** `companies.company_type === 'staffing_agency'` for the ACTIVE company. */
  readonly agencyWorkspace: boolean;
  /** `isEducationFirstWorkspace` over the canonical capability read. */
  readonly educationWorkspace: boolean;
  /** The active organization's display name — the "on whose behalf" line. */
  readonly organizationName: string | null;
  /** The active organization's id (membership-validated) — for reads that
   *  are keyed by organization (learners, programmes). */
  readonly organizationId: string | null;
  /** The two agency bridge reads this context already ran (an agency
   *  workspace only; `null` for a read that threw). A server caller in the
   *  same request, the employer opening brief, uses an `ok` answer instead
   *  of running the same RPC again. Server-side only: never rendered, never
   *  passed to a client component. */
  readonly agencyBridgeReads?: AgencyBridgeReads | null;
  /** Dashboard home only. Rendered as server content outside StarterSignals. */
  readonly homeQuickAccess?: HomeQuickAccessRows;
}

type QuickAccessRow = { readonly id: string; readonly title: string | null };

export interface HomeQuickAccessRows {
  readonly projects: readonly QuickAccessRow[];
  readonly needs: readonly QuickAccessRow[];
}

type ProjectWithActiveProjects = {
  readonly organization: { readonly active_projects: readonly QuickAccessRow[] } | null;
};

type DemandWithOpenNeeds = {
  readonly organization: { readonly open_needs: readonly QuickAccessRow[] } | null;
};

const QUICK_ACCESS_LIMIT = 3;
const ACTIVE_PROJECTS_PATH = "organization.active_projects";
const OPEN_NEEDS_PATH = "organization.open_needs";
const DEMANDS_WITH_QUICK_ACCESS =
  "id,organization:organizations!customer_requests_organization_id_fkey(open_needs:customer_requests!customer_requests_organization_id_fkey(id,title))";
const PROJECTS_WITH_QUICK_ACCESS =
  "id,organization:organizations!projects_organization_id_fkey(active_projects:projects!projects_organization_id_fkey(id,title))";

export interface AgencyBridgeReads {
  readonly shared: SharedRequestsState | null;
  readonly progress: OfferProgressState | null;
}

const PERSON_SIGNALS: StarterSignals = {
  identity: "person",
  capabilities: [],
  staffingAgency: false,
  educationFirst: false,
  facts: UNKNOWN_FACTS,
  learnerLinked: false,
};

export function personStarterContext(
  learnerLinked: boolean,
  personFacts: PersonStarterFacts = UNKNOWN_PERSON_FACTS,
): WorkspaceStarterContext {
  return {
    signals: { ...PERSON_SIGNALS, learnerLinked, personFacts },
    agencyWorkspace: false,
    educationWorkspace: false,
    organizationName: null,
    organizationId: null,
  };
}

/**
 * KNOWN-STATE-FIRST (owner P0 §3, 2026-09-06): the few bounded counts that
 * answer "does this account already hold something real about this person?"
 *
 * Same idiom as the company side: `head` counts under the caller's own RLS,
 * each independently guarded, each degrading to `null`. `null` means UNKNOWN
 * and never becomes a zero — claiming a person has no history because a read
 * failed is exactly the dishonesty §10 forbids.
 *
 * Work history lives in `engagement_contexts` with no organisation
 * (`save_self_declared_work_history_v1`). The signup trigger provisions ONE
 * organisation-less row per profile with no title, so the count filters on a
 * present title: otherwise every brand-new account would look like it already
 * had a work history.
 */
export async function loadPersonStarterFacts(): Promise<PersonStarterFacts> {
  let supabase: Awaited<ReturnType<typeof createClient>>;
  let uid: string | null = null;
  try {
    supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    uid = data.user?.id ?? null;
  } catch {
    return UNKNOWN_PERSON_FACTS;
  }
  if (!uid) return UNKNOWN_PERSON_FACTS;

  const count = async (
    build: (c: ReturnType<typeof asAny>) => Promise<{ count: number | null; error: unknown }>,
  ): Promise<Fact> => {
    try {
      const res = await build(asAny(supabase));
      if (res.error) return null;
      return typeof res.count === "number" ? res.count : null;
    } catch {
      return null;
    }
  };

  // The person's OWN skills, joined to their worker row in the same request
  // (`workers!inner`, filtered by profile). Unfiltered, this count evaluated
  // the `can_view_worker` policy on every row of the table — 82 ms in the
  // database against ~5 ms by index for the same answer (production,
  // 2026-09-28), growing with every skill anyone adds — and for someone who
  // may view other workers it counted theirs too. One request, no prior
  // `workers` read to wait for; no worker row → 0; a failed read → null.
  const [skills, workHistory, journalEntries] = await Promise.all([
    count((c) =>
      c
        .from("worker_skills")
        .select("id, workers!inner(profile_id)", { count: "exact", head: true })
        .eq("workers.profile_id", uid),
    ),
    count((c) =>
      c
        .from("engagement_contexts")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", uid)
        .is("organization_id", null)
        .not("title", "is", null),
    ),
    // Count journal entries belonging to the current worker.
    count((c) =>
      liveJournalEntriesOnly(
        c
          .from("journal_entries")
          .select("id, workers!inner(profile_id)", { count: "exact", head: true })
          .eq("workers.profile_id", uid),
      ),
    ),
  ]);

  return { skills, workHistory, journalEntries };
}

/** Company identity: resolve the active workspace's capabilities and facts. */
export async function loadCompanyStarterContext({
  quickAccessOrganizationId,
  quickAccessProjectsAdmitted = false,
}: {
  quickAccessOrganizationId?: string | null;
  quickAccessProjectsAdmitted?: boolean;
} = {}): Promise<WorkspaceStarterContext> {
  const fallback: WorkspaceStarterContext = {
    signals: { ...PERSON_SIGNALS, identity: "company" },
    agencyWorkspace: false,
    educationWorkspace: false,
    organizationName: null,
    organizationId: null,
  };
  let companyId: string | null = null;
  let organizationId: string | null = null;
  let organizationName: string | null = null;
  try {
    const ctx = await resolveEmployerCompanyContext();
    if (ctx.kind === "ok") {
      companyId = ctx.companyId;
      organizationId = ctx.organizationId;
      organizationName = ctx.organizationName?.trim() || null;
    }
  } catch {
    /* degraded: the plain company greeting */
  }
  if (!companyId || !organizationId) return fallback;

  const [company, capabilities, legacyType] = await Promise.all([
    safe(async () => {
      // A company type for the greeting. For Quick Access, the same read
      // confirms whether the Needs door can render its readback.
      const company = await getAccessibleCompanyById(companyId!);
      return company.kind === "ok" ? company.row : null;
    }, null),
    safe(() => readOrganizationCapabilities(organizationId!), [] as readonly string[]),
    safe(async () => {
      const org = await getActiveOrganizationContext();
      return org.activeOrganization?.organizationType ?? null;
    }, null as string | null),
  ]);
  const staffingAgency = company?.companyType === "staffing_agency";
  const includeQuickAccess = quickAccessOrganizationId === organizationId;
  const includeNeeds = includeQuickAccess && company != null && company.legalName !== null;
  const includeProjects = includeQuickAccess && quickAccessProjectsAdmitted;
  const held = organizationCapabilities({ roleSlugs: capabilities, legacyType });
  const educationFirst = isEducationFirstWorkspace({ roleSlugs: capabilities, legacyType });
  const hasEducation = held.includes("training_provider");
  // THE ONE AGENCY RULE (lib/company/agency-capability, owner decision
  // 2026-09-28): company type OR a declared workforce role. The bridge reads
  // below were gated on the TYPE alone, so an organization that is an agency
  // by its declared roles (production: QA-SYNTHETIC Gama, type
  // "construction") had no agency facts and its Home brief never ran the
  // agency rung — a worker's declined placement stayed invisible there.
  const agencyWorkspace = actsAsAgency(staffingAgency ? "staffing_agency" : null, held);

  const supabase = await createClient();
  const count = async (build: (c: ReturnType<typeof asAny>) => Promise<{ count: number | null; error: unknown }>): Promise<Fact> => {
    try {
      const res = await build(asAny(supabase));
      if (res.error) return null;
      return typeof res.count === "number" ? res.count : null;
    } catch {
      return null;
    }
  };

  // The two bridge RPCs run once here; their answers give the counts below
  // AND travel with the context, so the opening brief (a server action, where
  // React cache() does not dedupe) does not run them a second time.
  const sharedRead: Promise<SharedRequestsState | null> = agencyWorkspace
    ? safe<SharedRequestsState | null>(() => listSharedRequestsForAgency(), null)
    : Promise.resolve(null);
  const progressRead: Promise<OfferProgressState | null> = agencyWorkspace
    ? safe<OfferProgressState | null>(() => listAgencyOfferProgress(), null)
    : Promise.resolve(null);

  const readCountAndRows = <T>(build: (c: ReturnType<typeof asAny>) => PromiseLike<{
    count: number | null;
    data: T[] | null;
    error: unknown;
  }>) => safe(async () => {
    const { count, data, error } = await build(asAny(supabase));
    return error ? null : { count, rows: data ?? [] };
  }, null);

  const [openDemandRead, projectRead, roster, connActive, connPending, shared, proposals, learners, programmes] =
    await Promise.all([
      readCountAndRows<DemandWithOpenNeeds>((c) => {
        // Keep the existing demand count. Only the scoped display embed
        // selects titles: it follows the Needs door's employer kind and
        // excludes operator requests, including legacy backfilled records.
        const openStatuses = [...ROLLUP_OPEN_DEMAND_STATUSES];
        const query = c
          .from("customer_requests")
          .select(includeNeeds ? DEMANDS_WITH_QUICK_ACCESS : "id", { count: "exact", head: !includeNeeds })
          .eq("organization_id", organizationId)
          .or(DEMAND_KIND_OR_FILTER)
          .in("status", openStatuses);
        return includeNeeds
          ? query
              .limit(1)
              .eq(OPEN_NEEDS_PATH + ".organization_id", organizationId)
              .eq(OPEN_NEEDS_PATH + ".kind", "company_request")
              .in(OPEN_NEEDS_PATH + ".status", openStatuses)
              .is(OPEN_NEEDS_PATH + ".payload->>help_type", null)
              .is(OPEN_NEEDS_PATH + ".payload->>privacy_request_type", null)
              .or("payload->>source.is.null,payload->>source.neq." + PRIVACY_REQUEST_SOURCE, {
                referencedTable: OPEN_NEEDS_PATH,
              })
              .order("created_at", { referencedTable: OPEN_NEEDS_PATH, ascending: false })
              .order("id", { referencedTable: OPEN_NEEDS_PATH, ascending: false })
              .limit(QUICK_ACCESS_LIMIT, { referencedTable: OPEN_NEEDS_PATH })
          : query;
      }),
      readCountAndRows<ProjectWithActiveProjects>((c) => {
        // Keep the all-lifecycle starter count. The left embed carries its
        // own active-only slice, even when the single root row is completed.
        const query = c.from("projects")
          .select(includeProjects ? PROJECTS_WITH_QUICK_ACCESS : "id", { count: "exact", head: !includeProjects })
          .eq("organization_id", organizationId)
          .neq("record_state", "duplicate");
        return includeProjects
          ? query
              .limit(1)
              .eq(ACTIVE_PROJECTS_PATH + ".organization_id", organizationId)
              .neq(ACTIVE_PROJECTS_PATH + ".record_state", "duplicate")
              .or("status.is.null,status.neq.completed", { referencedTable: ACTIVE_PROJECTS_PATH })
              .order("created_at", { referencedTable: ACTIVE_PROJECTS_PATH, ascending: false })
              .order("id", { referencedTable: ACTIVE_PROJECTS_PATH, ascending: false })
              .limit(QUICK_ACCESS_LIMIT, { referencedTable: ACTIVE_PROJECTS_PATH })
          : query;
      }),
      count((c) =>
        c
          .from("company_workers")
          .select("worker_id", { count: "exact", head: true })
          .eq("company_id", companyId)
          .eq("status", "active"),
      ),
      agencyWorkspace
        ? count((c) =>
            c
              .from("agency_client_connections")
              .select("id", { count: "exact", head: true })
              .eq("agency_company_id", companyId)
              .eq("status", "active"),
          )
        : Promise.resolve<Fact>(null),
      agencyWorkspace
        ? count((c) =>
            c
              .from("agency_client_connections")
              .select("id", { count: "exact", head: true })
              .eq("agency_company_id", companyId)
              .eq("status", "pending"),
          )
        : Promise.resolve<Fact>(null),
      sharedRead.then((res): Fact => (res?.kind === "ok" ? res.rows.length : null)),
      progressRead.then((res): Fact => (res?.kind === "ok" ? res.rows.length : null)),
      hasEducation
        ? count((c) =>
            c
              .from("engagement_contexts")
              .select("id", { count: "exact", head: true })
              .eq("organization_id", organizationId)
              .eq("relationship_slug", "student")
              .eq("status", "active"),
          )
        : Promise.resolve<Fact>(null),
      hasEducation
        ? count((c) =>
            c
              .from("education_programs")
              .select("id", { count: "exact", head: true })
              .eq("organization_id", organizationId)
              .is("archived_at", null),
          )
        : Promise.resolve<Fact>(null),
    ]);

  const facts: CompanyStarterFacts = {
    openDemands: openDemandRead?.count ?? null,
    projects: projectRead?.count ?? null,
    roster,
    clientConnectionsActive: connActive,
    clientConnectionsPending: connPending,
    sharedRequests: shared,
    proposals,
    learnersActive: learners,
    programmes,
  };

  return {
    signals: {
      identity: "company",
      capabilities: held,
      staffingAgency,
      educationFirst,
      facts,
      learnerLinked: false,
    },
    // The SAME rule Home's agency track uses (lib/company/agency-capability):
    // a declared workforce role opens the agency workspace too.
    agencyWorkspace,
    educationWorkspace: educationFirst,
    organizationName,
    organizationId,
    homeQuickAccess: includeQuickAccess
      ? {
          projects: projectRead?.rows[0]?.organization?.active_projects ?? [],
          needs: openDemandRead?.rows[0]?.organization?.open_needs ?? [],
        }
      : undefined,
    agencyBridgeReads: agencyWorkspace
      ? { shared: await sharedRead, progress: await progressRead }
      : null,
  };
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(v: unknown): any {
  return v;
}
