/**
 * Organization role → capability matrix (M-P0-4 consumer slice, §11).
 *
 * ONE place that says what a governance role MAY DO — consumers ask for a
 * capability, never compare role strings. Doctrine (owner directive
 * 2026-08-06 §11 + COMPANY_MEMBERSHIPS_V1.md §2):
 *
 *   - owner and valid governance roles receive ONLY their authorized
 *     capabilities — a membership row is not a blanket grant;
 *   - `member` belongs (directory, leave) and governs NOTHING;
 *   - engagement-only workers never reach this matrix at all — an
 *     employment row is not a governance role and resolves no employer
 *     context (`employer-company-context.ts` fails closed first).
 *
 * DB-LAYER TRUTH (recorded, not hidden): every employer WRITE below this
 * matrix is still re-validated SQL-side, and today's RPC/RLS layer binds
 * writes to the company CREATOR (`companies.profile_id` /
 * `owns_company()`); the owner-gated `manages_organization` +
 * `save_company_setup_v3` widening ships separately and unapplied. The
 * matrix therefore narrows what the app OFFERS; it cannot and does not
 * widen what the database ACCEPTS.
 */

export type GovernanceRole =
  | "owner"
  | "admin"
  | "manager"
  | "external_manager"
  | "member";

export type OrganizationCapability =
  /** Company profile / settings / description / public business page. */
  | "manage-company-profile"
  /** Membership administration UI (the RPCs re-derive authority anyway). */
  | "administer-members"
  /** Roster operations: operations roles, engagement provisioning, journal
   *  review toggles. Inviting people is NOT here — see `manage-invitations`. */
  | "manage-roster"
  /**
   * Invite people into the organization and see its pending invitations.
   *
   * Owner direction 2026-09-24: this is NOT a job-title capability. A
   * manager or recruiter does not receive it by role; the owner (admin as the
   * owner's governance delegate) holds it and may delegate it to a person.
   * Until that per-person delegation exists (RED, owner approval pending),
   * the holders are exactly the ones the database admits for company worker
   * invitations: the creator and active owner/admin members (`owns_company`).
   * A person without it sees a neutral explanation, never an empty list.
   */
  | "manage-invitations"
  /** Project creation and project workspace administration. */
  | "manage-projects"
  /** Demand / shortlist / scouting employer surface. */
  | "manage-demand"
  /** Organization billing: checkout, cancel, portal (M-P0-7). Owner/admin
   *  ONLY — membership alone is never billing authority. */
  | "manage-billing"
  /** See the member directory of the organization. */
  | "view-directory"
  /**
   * Import historical evidence the ORGANIZATION holds about people who worked,
   * studied or trained under it, and attest it in the organization's name.
   *
   * OPERATIONAL, deliberately — this is roster-shaped authority (it concerns
   * the people the organization already manages), not company identity and not
   * membership administration. A `member` never reaches it.
   *
   * It is NOT verification authority: attesting is the organization speaking
   * for its own records, and the database refuses an attestation whose actor is
   * the subject. Independent verification requires a separately recorded party
   * — see lib/organization-evidence/evidence-state.ts.
   */
  | "import-evidence";

const ALL: readonly OrganizationCapability[] = [
  "manage-company-profile",
  "administer-members",
  "manage-roster",
  "manage-invitations",
  "manage-projects",
  "manage-demand",
  "manage-billing",
  "view-directory",
  "import-evidence",
];

const OPERATIONAL: readonly OrganizationCapability[] = [
  "manage-roster",
  "manage-projects",
  "manage-demand",
  "view-directory",
  "import-evidence",
];

const CAPABILITIES: Record<GovernanceRole, ReadonlySet<OrganizationCapability>> = {
  owner: new Set(ALL),
  admin: new Set(ALL),
  // Managers are OPERATIONAL governance (0013 doctrine: roster, journal
  // review) — never company identity, never membership administration, and
  // never invitations by title (only by the owner's delegation).
  manager: new Set(OPERATIONAL),
  external_manager: new Set(OPERATIONAL),
  member: new Set<OrganizationCapability>(["view-directory"]),
};

export function hasOrganizationCapability(
  role: GovernanceRole,
  capability: OrganizationCapability,
): boolean {
  return CAPABILITIES[role].has(capability);
}

export function isGovernanceRole(value: string | null | undefined): value is GovernanceRole {
  return (
    value === "owner" ||
    value === "admin" ||
    value === "manager" ||
    value === "external_manager" ||
    value === "member"
  );
}

/** Roles that resolve an EMPLOYER surface at all (member does not). */
export function isEmployerSurfaceRole(role: GovernanceRole): boolean {
  return role !== "member";
}

/**
 * Does an ACTIVE membership with this raw role open the employer surfaces
 * (the organization's register among them)? The same two checks the
 * employer-company resolver applies to the caller's own membership row:
 * a governance role, and not `member`. For callers that hold a role string
 * read from `company_memberships` rather than a resolved context.
 */
export function membershipOpensEmployerSurface(role: string | null | undefined): boolean {
  return isGovernanceRole(role) && isEmployerSurfaceRole(role);
}

/**
 * Does a session ACTING in this role (`profiles.active_role`) see the
 * organization view of the Documents page — the org register — rather than
 * the worker's own documents? Only `company` and `agency`. The ONE predicate
 * for that gate, applied by the Documents page before it shows the register.
 * It describes the CURRENT session only: the org expiry bell asks
 * `heldRolesOpenOrgRegister` instead (a member using another workspace still
 * gets the reminder, whose `?org=` link offers the switch).
 */
export function activeRoleOpensOrgRegister(activeRole: string | null | undefined): boolean {
  return activeRole === "company" || activeRole === "agency";
}

/**
 * Could this person ACT in a role that opens the org register after a
 * switch? True when one of their ACTIVE held `profile_roles` is a role
 * `activeRoleOpensOrgRegister` admits. A switch only ever activates a held
 * role, so someone holding only `worker` stays a worker after switching and
 * the Documents page shows their own documents, never the register: the same
 * predicate, applied to the held roles instead of the current one.
 */
export function heldRolesOpenOrgRegister(
  heldRoles: Iterable<string | null | undefined>,
): boolean {
  for (const role of heldRoles) {
    if (activeRoleOpensOrgRegister(role)) return true;
  }
  return false;
}
