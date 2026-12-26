/**
 * Canonical invitation model (core-network area B) — pure, shared by the
 * server actions, the UI and the guard tests. No IO.
 */

import { findExternalReferralSource } from "@/lib/invitations/external-sources";
import { focusedIncomingInvitationId } from "@/lib/planning/planning-model";
import { ORDER_PLANS } from "@/lib/staffing/request-doors";

export const INVITATION_TYPES = [
  "join_platform",
  "join_organization",
  "join_team",
  "join_as_employee",
  "collaborate_partner",
  "join_project",
  "invite_company",
  // Universal invitation/referral network v1 (20260917120000): THE EMPLOYER
  // FOUND THE PERSON. Targets the canonical demand object (customer_requests)
  // and never a vacancy copy. Acceptance records EMPLOYER_INVITED_TO_TARGET
  // (an interest row whose snapshot names its basis), never a system match.
  "invite_to_demand",
] as const;
export type InvitationType = (typeof INVITATION_TYPES)[number];

export function isInvitationType(v: string | undefined): v is InvitationType {
  return (INVITATION_TYPES as readonly string[]).includes(v ?? "");
}

/** Types that require an organization context. */
export const ORG_INVITATION_TYPES: readonly InvitationType[] = [
  "join_organization",
  "join_team",
  "join_as_employee",
  "collaborate_partner",
];

/** Types whose target is a demand (customer_requests) — the reverse-discovery
 *  path: employer finds person, employer invites, person decides. */
export const DEMAND_INVITATION_TYPES: readonly InvitationType[] = ["invite_to_demand"];

/**
 * MULTI-USE BOUNDS — mirrors `create_invitation_v2`, which is the enforcement
 * point. A campaign link belongs to a context someone is answerable for (an
 * organization, a project, a need): up to 500 seats. A plain "invite a
 * colleague" link is crew-sized: up to 20. 1 = single-use, the default and
 * every pre-existing invitation.
 */
export const MAX_CAMPAIGN_USES_WITH_CONTEXT = 500;
export const MAX_CAMPAIGN_USES_WITHOUT_CONTEXT = 20;
export const MAX_INVITATION_EXPIRY_DAYS = 90;
export const DEFAULT_INVITATION_EXPIRY_DAYS = 14;

/** Whether `type` carries a context an organization/project/need owner is
 *  answerable for — the condition for a larger campaign. Pure. */
export function invitationTypeHasContext(type: InvitationType | string): boolean {
  return (
    (ORG_INVITATION_TYPES as readonly string[]).includes(type) ||
    type === "join_project" ||
    (DEMAND_INVITATION_TYPES as readonly string[]).includes(type)
  );
}

/** The seat count a sender may ask for, clamped to what the RPC will accept
 *  for this type. Never widens; a forged larger value is refused server-side. */
export function clampCampaignUses(type: InvitationType | string, requested: number): number {
  const max = invitationTypeHasContext(type)
    ? MAX_CAMPAIGN_USES_WITH_CONTEXT
    : MAX_CAMPAIGN_USES_WITHOUT_CONTEXT;
  if (!Number.isFinite(requested)) return 1;
  return Math.min(Math.max(1, Math.floor(requested)), max);
}

export const INVITATION_STATUSES = [
  "pending",
  "accepted",
  "declined",
  "expired",
  "revoked",
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const DELIVERY_STATUSES = ["not_sent", "sent", "delivery_failed"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** One send action covers at most this many addresses — a deliberate,
 *  visible cap; bulk blasting is not a product feature. */
export const MAX_EMAILS_PER_ACTION = 10;

const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface ParsedEmailList {
  /** Deduped, lowercased valid addresses (bounded by MAX_EMAILS_PER_ACTION). */
  readonly valid: readonly string[];
  /** Entries that are not a valid address — surfaced, never silently dropped. */
  readonly invalid: readonly string[];
  /** Valid addresses beyond the per-action cap — refused, listed honestly. */
  readonly overflow: readonly string[];
}

/**
 * Parse a pasted address list (comma / semicolon / whitespace / newline
 * separated). One bad address never cancels the valid ones — each bucket is
 * reported separately.
 */
export function parseEmailList(raw: string): ParsedEmailList {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  const overflow: string[] = [];
  for (const token of raw.split(/[\s,;]+/)) {
    const entry = token.trim();
    if (!entry) continue;
    const lower = entry.toLowerCase();
    if (!EMAIL_RX.test(lower) || lower.length > 254) {
      if (!invalid.includes(entry)) invalid.push(entry);
      continue;
    }
    if (seen.has(lower)) continue;
    seen.add(lower);
    if (valid.length >= MAX_EMAILS_PER_ACTION) overflow.push(lower);
    else valid.push(lower);
  }
  return { valid, invalid, overflow };
}

/** The invite deep link: locale-aware, token-carrying, safe to share. */
export function buildInviteLink(
  origin: string,
  locale: string,
  token: string,
): string {
  return `${origin.replace(/\/+$/, "")}/${locale}/invite/${token}`;
}

/* ────────────────────────────────────────────────────────────────────────────
 * AGENCY → CLIENT CONNECTION INVITATION (2026-09-24)
 *
 * `create_agency_client_connection_v1` only INSERTS a connection row keyed on
 * the client's e-mail; nothing ever reached that e-mail. Delivery now rides
 * on THIS primitive: beside the connection the agency creates an
 * `invite_company` invitation to the same address, and the token link the
 * primitive already mints is what the agency copies or shares.
 *
 * WHY `invite_company` AND WHY `proposed_role` MARKS IT. `invite_company` is
 * the one type whose acceptance creates NO relationship (no engagement row
 * on the client's CV, no project seat, no interest signal) — the consent
 * that matters stays `accept_agency_client_connection_v1`, the bridge's own
 * RPC. The create RPC exposes no free foreign-id field (`declared_context`
 * is written only by the external-referral door, `target_request_id` is a
 * demand FK), so the invitation carries no connection id: the connection is
 * DERIVED on the landing — same inviter, same addressee — and the kind is
 * marked on `proposed_role`, the role the agency proposes for the invited
 * company. The marker is a closed slug, localized on the invite page, never
 * rendered raw.
 * ──────────────────────────────────────────────────────────────────────── */
export const AGENCY_CLIENT_PROPOSED_ROLE = "agency_client";

/** True for the invitation the agency bridge creates beside a connection. */
export function isAgencyClientInvitation(input: {
  readonly invitationType: string | null | undefined;
  readonly proposedRole: string | null | undefined;
}): boolean {
  return (
    input.invitationType === "invite_company" &&
    (input.proposedRole ?? "").trim() === AGENCY_CLIENT_PROPOSED_ROLE
  );
}

/**
 * The addressee, shown to a signed-in token holder whose own e-mail differs:
 * first character of the local part, the domain, nothing else
 * (`j***@example.com`). Null for anything that is not an address, so a
 * malformed stored value never renders as one. Pure.
 */
export function maskEmail(email: string | null | undefined): string | null {
  const value = (email ?? "").trim().toLowerCase();
  const at = value.indexOf("@");
  if (at < 1 || at === value.length - 1) return null;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  return `${local[0]}***@${domain}`;
}

/** The company-setup entry — the Activity Setup Hub's company door, open to
 *  every signed-in person (`/dashboard/company/*` is role-gated; this is not). */
export const COMPANY_SETUP_ENTRY = "/dashboard/start/company";

/** The closed `?notice=` token the setup entry reads after an agency-client
 *  acceptance by a person who holds no company role yet. Internal: localized
 *  on the page, never rendered raw. */
export const AGENCY_CONNECTION_PENDING_NOTICE = "agency_connection_pending";

/**
 * Where an ACCEPTED agency-client invitation lands the person (review round
 * 2, 2026-09-24). The partners door is gated on the `company` role
 * (`requireRoleOrRedirect(locale, "company")`): a person who accepted with no
 * company workspace used to be sent there and bounced to
 * `/dashboard?notice=needs_company_role` — a refusal, with the pending
 * connection never named. Such a person lands on the company-setup entry
 * with a notice that names it instead. `null` = the role read never answered:
 * an unknown is NEVER narrowed into "no role", so the door keeps deciding
 * (its own gate retries and answers honestly). Pure.
 */
export function agencyClientLanding(
  holdsCompanyRole: boolean | null,
): { readonly path: string; readonly notice: string } {
  if (holdsCompanyRole === false) {
    return { path: COMPANY_SETUP_ENTRY, notice: AGENCY_CONNECTION_PENDING_NOTICE };
  }
  return { path: "/dashboard/company/partners", notice: "invitation_accepted" };
}

/** Where acceptance lands the person — the exact real context. */
/** Where a learner lands after accepting a `student` invitation: the
 *  Learning Compass on their own profile, which names the programme and cohort. */
export const STUDENT_ACCEPTED_DESTINATION = "/dashboard/profile#learning-compass";

export function acceptedDestination(input: {
  invitationType: InvitationType | string;
  projectId?: string | null;
  /** The invitation's stored `proposed_role`; only the agency-client marker
   *  changes the destination (the partners door, where the connection is
   *  confirmed with the person's own company). */
  proposedRole?: string | null;
  /** The invitation's stored `relationship_slug`. A learner who accepted an
   *  institution's `student` invitation lands on their Learning Compass (their
   *  programme and cohort), not on the general home (newcomer walk 2026-12-13). */
  relationshipSlug?: string | null;
}): string {
  if (input.invitationType === "join_project" && input.projectId) {
    return `/dashboard/projects/${input.projectId}`;
  }
  // The agency's connection request waits on the partners door — the ONE
  // consent path (`accept_agency_client_connection_v1`) lives there.
  if (
    isAgencyClientInvitation({
      invitationType: input.invitationType,
      proposedRole: input.proposedRole,
    })
  ) {
    return "/dashboard/company/partners";
  }
  // The person said "interested" to a specific need — the board's own
  // interest list is where that answer already lives.
  if (input.invitationType === "invite_to_demand") {
    return "/dashboard/opportunities";
  }
  if (input.invitationType === "join_organization" && input.relationshipSlug === "student") {
    return STUDENT_ACCEPTED_DESTINATION;
  }
  if (
    (ORG_INVITATION_TYPES as readonly string[]).includes(input.invitationType)
  ) {
    return "/dashboard";
  }
  return "/dashboard";
}

/**
 * IN WHAT CAPACITY? — the human half of relationship invitations.
 *
 * `accept_invitation_v1` used to be able to create exactly two relationships:
 * `employee`, or `collaborator` for a partner invitation. That is why an
 * education institution could declare it provides training and still had no way
 * to connect a single learner — the invitation model had the whole lifecycle
 * and no vocabulary. Migration 20260827200000 moved the relationship into DATA
 * (`invitations.relationship_slug` → `relationship_types`), and this list is
 * what the sender picks from.
 *
 * ── WHY THIS IS A LIST AND NOT A NEW invitation_type ───────────────────────
 * Adding `join_as_student` to INVITATION_TYPES would have been smaller today
 * and wrong tomorrow: the next relationship (mentor, apprentice, trainee) would
 * need another type, another CASE arm and another migration. ARCHITECTURE §6.2
 * names that exact move — "hardcoding today's actor/relationship taxonomy as
 * exhaustive" — as a narrowing failure to reject in review. So INVITATION_TYPES
 * is UNCHANGED, and a learner invitation is `join_organization` carrying
 * `relationshipSlug: "student"`.
 *
 * ── THE NAMES ARE NOT DEFINED HERE ─────────────────────────────────────────
 * Every slug below is already localized in `messages/<loc>/relationship-types.json`
 * (namespace `relationshipTypes`) — the same words the CV prints. Defining a
 * second set of labels for the same vocabulary would be the duplication the
 * doctrine's canonical check exists to prevent, and the two copies would drift.
 *
 * ── ADDING ONE LATER ───────────────────────────────────────────────────────
 * `update relationship_types set invitable = true where slug = '<new>'`, then
 * one entry here. No migration, no schema change — which is the promise
 * 20260827050000 made for organization capabilities, kept for relationships.
 *
 * Pure data. No IO.
 */
export interface RelationshipInviteChoice {
  /** The stored slug. Localized through `relationshipTypes`, never rendered raw. */
  readonly slug: string;
  /**
   * The organization capability the org must have declared first, or null.
   * MIRRORS `relationship_types.requires_organization_role` — the DATABASE is
   * the authority and refuses the write regardless of what this says; this copy
   * exists only so the screen can explain the refusal BEFORE the send instead
   * of after it.
   */
  readonly requiresOrganizationRole: string | null;
}

/**
 * The capacities a sender may offer, in the order they are offered.
 *
 * `employee` leads because it is the historical default and every existing
 * caller means it; education follows because it is the capability the product
 * previously had no way to express at all.
 *
 * DELIBERATELY ABSENT (see the migration's seed for the full reasoning):
 * `owner` (a transfer, not an invitation), `manager` (administrative authority
 * over other people's records — granted through the audited membership path,
 * never through a mailed token), `viewer` and `unemployed` (not relationships
 * to an organization).
 */
export const RELATIONSHIP_INVITE_CHOICES: readonly RelationshipInviteChoice[] = [
  { slug: "employee", requiresOrganizationRole: null },
  { slug: "student", requiresOrganizationRole: "training_provider" },
  { slug: "volunteer", requiresOrganizationRole: null },
  { slug: "intern", requiresOrganizationRole: null },
  { slug: "collaborator", requiresOrganizationRole: null },
  { slug: "freelancer", requiresOrganizationRole: null },
  { slug: "consultant", requiresOrganizationRole: null },
] as const;

/** The capacity a sender gets when they express no preference — the historical
 *  default, so an untouched form behaves exactly as it did before. */
export const DEFAULT_RELATIONSHIP_SLUG = "employee";

export function isRelationshipInviteSlug(v: string | null | undefined): boolean {
  return RELATIONSHIP_INVITE_CHOICES.some((c) => c.slug === (v ?? ""));
}

/** What an organization holding `capabilities` may actually offer. Never used
 *  as the enforcement point — `create_invitation_v1` re-checks server-side. */
export function relationshipChoiceBlocked(
  choice: RelationshipInviteChoice,
  capabilities: readonly string[],
): boolean {
  return (
    choice.requiresOrganizationRole !== null &&
    !capabilities.includes(choice.requiresOrganizationRole)
  );
}

/**
 * WHICH invitation addressed to me — the argument the matching canonical
 * accept takes (owner contract §4D: the person answers from the attention
 * item over the ONE dispatcher). `invitation` → `acceptInvitationByIdAction`
 * (`accept_invitation_by_id_v1`, by id); the roster kinds → the dashboard
 * card's own accept action (`accept_{company,agency}_worker_invitation`, by
 * the company / agency id — exactly what that card submits). Pure so the
 * server read, the zod schema and the chat card share one definition.
 */
export type InvitationRef =
  | { readonly source: "invitation"; readonly invitationId: string }
  | { readonly source: "company_roster"; readonly orgId: string }
  | { readonly source: "agency_roster"; readonly orgId: string };

/** How many invitations the attention surfaces show at once (the real total is
 *  reported beside them). */
export const INVITATIONS_ATTENTION_LIMIT = 5;

/* ────────────────────────────────────────────────────────────────────────────
 * REFERRAL PROVENANCE + DECLARED CONTEXT (universal network v1)
 *
 * What an APPROVED EXTERNAL SOURCE may declare about a person, as stored on
 * `invitations.declared_context`. Declared input, never evidence: the person
 * reviews every item (accept / reject / correct) and only the profile paths
 * that already exist may turn any of it into a profile fact.
 * ──────────────────────────────────────────────────────────────────────── */
export type DeclaredContextV1 = {
  readonly v: 1;
  readonly subjectType?: "INDIVIDUAL_WORKER" | "SPECIALIST" | "TEAM" | "BRIGADE";
  readonly professions: readonly { readonly id?: string; readonly raw?: string }[];
  readonly sectors: readonly string[];
  readonly skills: readonly string[];
  readonly yearsClaimed?: number;
  readonly languages: readonly string[];
  readonly residenceCountry?: string;
  /** The town or city — a separate fact from the country (2026-10-13). */
  readonly city?: string;
  /** READINESS to work, as the source declared it (e.g. AVAILABLE_NOW). */
  readonly availability?: string;
  /** The person's declared work situation — never a verified right to work anywhere. */
  readonly workStatus?: string;
  /** Whether accommodation must be arranged. */
  readonly accommodationNeed?: string;
  readonly destinations: readonly string[];
  readonly mobilityScope?: "LISTED" | "EU_WIDE";
  readonly freeText?: string;
};

/** One reviewable line of a declared context, keyed so a review decision can
 *  name it (`professions:0`, `skills:3`). Pure. */
export type DeclaredContextItem = {
  readonly key: string;
  readonly group:
    | "professions"
    | "sectors"
    | "skills"
    | "experience"
    | "languages"
    | "residence"
    | "work_status"
    | "destinations";
  readonly label: string;
  /** A profession's partner code as declared (`professions[i].id`), so the
   *  server can resolve it against the registry and its aliases; the ISO-2
   *  residence country; the declared work status value. */
  readonly code?: string;
  /** The residence line's town or city, a separate fact from its country. */
  readonly city?: string;
};

/** Single facts of a declaration, one review line each (owner 2026-12-02):
 *  years of experience, residence (country + city) and work status. */
const SINGLE_KEY = 0;

/** The review key of a profession the partner could only send inside
 *  `freeText`, one per `Profession (as written): …` line (Nonstop #164). */
export const WRITTEN_PROFESSION_KEY = "written_professions";

/** The same bound as `worker_professions.label` — a longer line is prose, not
 *  a trade name, and stays in the free text for the person to read. */
const WRITTEN_PROFESSION_MAX = 200;
const WRITTEN_PROFESSION_RX = /^\s*Profession \(as written\):\s*(.+?)\s*$/i;

/** The `Profession (as written): X` lines of a declared free text, as the
 *  trades they name (in order), and the free text WITHOUT those lines. A line
 *  longer than a profession label stays in the text. Pure. */
export function splitWrittenProfessions(freeText: unknown): {
  readonly professions: readonly string[];
  readonly rest: string | null;
} {
  if (typeof freeText !== "string" || !freeText.trim()) return { professions: [], rest: null };
  const professions: string[] = [];
  const kept: string[] = [];
  for (const line of freeText.split(/\r?\n/)) {
    const m = WRITTEN_PROFESSION_RX.exec(line);
    const words = m ? m[1].trim() : "";
    if (m && words.length >= 2 && words.length <= WRITTEN_PROFESSION_MAX && professions.length < 100) {
      professions.push(words);
    } else {
      kept.push(line);
    }
  }
  const rest = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { professions, rest: rest || null };
}

/** What a confirmed line did to the profile, as the person is told it
 *  (owner 2026-12-02: show which data were written and which were kept). */
export type ReviewResult = "added" | "already" | "kept" | "pending" | "not_added";

/** A profile outcome of the review action → the line's result. Pure. */
export function reviewResultOfOutcome(outcome: string | null | undefined): ReviewResult | null {
  switch (outcome) {
    case "written":
      return "added";
    case "already_in_profile":
      return "already";
    case "not_written_profile_kept":
      return "kept";
    case "not_written_needs_migration":
      return "pending";
    case "not_written_no_profile_field":
    case "not_written_invalid":
    case "not_written_unknown_language":
      return "not_added";
    default:
      return null;
  }
}

export const REVIEW_DECISIONS = ["accepted", "rejected", "corrected"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export function isReviewDecision(v: unknown): v is ReviewDecision {
  return (REVIEW_DECISIONS as readonly string[]).includes(String(v ?? ""));
}

/** The item keys `review_referral_context_v1` accepts: `<group>:<index>`. */
export const REVIEW_ITEM_KEY_RX = /^[a-z_]+:[0-9]{1,3}$/;

/** Flatten a declared context into reviewable items. Unknown shapes yield
 *  nothing rather than throwing — a malformed stored blob renders as "nothing
 *  to review", never as a crash on the person's own page. */
export function declaredContextItems(raw: unknown): DeclaredContextItem[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const ctx = raw as Partial<DeclaredContextV1>;
  const out: DeclaredContextItem[] = [];
  const list = (
    group: DeclaredContextItem["group"],
    values: readonly unknown[] | undefined,
    toLabel: (v: unknown) => string | null,
  ) => {
    if (!Array.isArray(values)) return;
    values.slice(0, 100).forEach((v, i) => {
      const label = toLabel(v);
      if (label) out.push({ key: `${group}:${i}`, group, label });
    });
  };
  if (Array.isArray(ctx.professions)) {
    ctx.professions.slice(0, 100).forEach((v, i) => {
      if (!v || typeof v !== "object") return;
      const p = v as { id?: unknown; raw?: unknown };
      const raw = typeof p.raw === "string" ? p.raw.trim() : "";
      const id = typeof p.id === "string" ? p.id.trim() : "";
      const label = raw || id;
      if (!label) return;
      out.push({ key: `professions:${i}`, group: "professions", label, ...(id ? { code: id } : {}) });
    });
  }
  // Trades the partner could only send as free text are reviewed one by one,
  // like any other declared trade — never left as a permanent paragraph.
  splitWrittenProfessions(ctx.freeText).professions.forEach((label, i) => {
    out.push({ key: `${WRITTEN_PROFESSION_KEY}:${i}`, group: "professions", label });
  });
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  list("sectors", ctx.sectors, str);
  list("skills", ctx.skills, str);
  // Years as DECLARED by the partner: shown and decided, never a profile
  // figure (decision 0025 — experience is the one derived history).
  if (typeof ctx.yearsClaimed === "number" && Number.isInteger(ctx.yearsClaimed) && ctx.yearsClaimed >= 0) {
    out.push({ key: `experience:${SINGLE_KEY}`, group: "experience", label: String(ctx.yearsClaimed) });
  }
  list("languages", ctx.languages, str);
  const country = str(ctx.residenceCountry);
  const city = str(ctx.city);
  if (country || city) {
    out.push({
      key: `residence:${SINGLE_KEY}`,
      group: "residence",
      label: [city, country].filter(Boolean).join(", "),
      ...(country ? { code: country } : {}),
      ...(city ? { city } : {}),
    });
  }
  // UNKNOWN states nothing about the person and is not asked about.
  const status = str(ctx.workStatus);
  if (status && status !== "UNKNOWN") {
    out.push({ key: `work_status:${SINGLE_KEY}`, group: "work_status", label: status, code: status });
  }
  list("destinations", ctx.destinations, str);
  return out;
}

/**
 * THE INVITE TOKEN OUT OF A SAFE RETURN PATH (frictionless addressed invite,
 * owner decision 2026-10-06). The signup / onboarding pages receive the invite
 * landing as `?next=/{locale}/invite/{token}`; this reads the token back out of
 * exactly that shape and nothing else (url-safe, bounded, final path segment).
 * The token is read from the PATH only: a query string or fragment after it
 * (`?notice=expired`, review round 5) is ignored, never read, so the explicit
 * link is still honoured. Anything else - a nested path, another route, a
 * token outside the path - is null, so a crafted `next` can never name an
 * arbitrary token source.
 */
export function inviteTokenFromNextPath(next: string | null | undefined): string | null {
  if (!next) return null;
  const path = next.trim().split(/[?#]/)[0] ?? "";
  const m = /^\/(?:[a-z]{2}\/)?invite\/([A-Za-z0-9_-]{16,128})\/?$/.exec(path);
  return m ? m[1] : null;
}

/**
 * Does `next` point at an invitation LINK at all (2026-12-04, review round 3)?
 * Looser than `inviteTokenFromNextPath` on purpose: a sign-in that came from a
 * specific link must never fall back to "the invitation addressed to me",
 * even when the token in it cannot be read (a query string, a malformed
 * token). Pure.
 */
export function nextNamesInviteLink(next: string | null | undefined): boolean {
  if (!next) return false;
  const path = next.trim().split(/[?#]/)[0] ?? "";
  return /(^|\/)invite\//.test(path);
}

/**
 * The query marker the "Send a new link" result page puts on its sign-in
 * destination (review round 14). Exported so the page and the check cannot
 * drift apart.
 */
export const AFTER_RENEWAL_QUERY = "after=renewal";

/**
 * Is `next` the sign-in destination of the renewal result page (review round
 * 14, 2026-12-04)? That page knows no invitation (it reads nothing), so a
 * sign-in from it carries no invitation identity: nothing may be accepted
 * automatically, neither at the sign-in retry nor at onboarding. Without this,
 * the generic retry could accept ANOTHER lapsed referral (B) of the person who
 * renewed referral A. Pure.
 */
export function nextIsAfterRenewal(next: string | null | undefined): boolean {
  if (!next) return false;
  const q = next.trim().split("#")[0]?.split("?")[1];
  if (!q) return false;
  return q.split("&").includes(AFTER_RENEWAL_QUERY);
}

/**
 * Does `next` FOCUS an invitation on the Network page (review round 25,
 * 2026-12-05)? The calendar and the incoming list send a person to one row
 * (`incomingInvitationHref`: `invitation=<id>` in the query and the
 * `incoming-invitation-<id>` anchor), or to the incoming list itself
 * (`view=pending-invitations`). A sign-in toward such a path answers that row
 * on its page: the generic retry must never accept a DIFFERENT live referral
 * in its place (opening invitation A from a stale calendar after the session
 * lapsed could otherwise accept B). Deliberately broad: any `invitation`
 * query key (even empty or unreadable), the row anchor, or the incoming list
 * view. A single percent-decoding pass is tried too, so an encoded `next`
 * cannot slip past. Pure.
 */
export function nextFocusesInvitation(next: string | null | undefined): boolean {
  if (!next) return false;
  const raw = next.trim();
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  return [raw, decoded].some((candidate) => {
    const hashAt = candidate.indexOf("#");
    const beforeHash = hashAt >= 0 ? candidate.slice(0, hashAt) : candidate;
    const hash = hashAt >= 0 ? candidate.slice(hashAt + 1) : "";
    if (/(^|[^A-Za-z0-9_-])incoming-invitation-/.test(hash)) return true;
    const qAt = beforeHash.indexOf("?");
    if (qAt < 0) return false;
    const params = beforeHash
      .slice(qAt + 1)
      .split("&")
      .map((pair) => {
        const eq = pair.indexOf("=");
        return {
          key: (eq >= 0 ? pair.slice(0, eq) : pair).trim().toLowerCase(),
          value: (eq >= 0 ? pair.slice(eq + 1) : "").trim(),
        };
      });
    return params.some(
      (p) => p.key === "invitation" || (p.key === "view" && p.value === "pending-invitations"),
    );
  });
}

/**
 * WHERE THE SHELL SENDS A PERSON WITH UNFINISHED ONBOARDING (review round 28).
 * A focused invitation link (`/dashboard/network?view=pending-invitations&
 * invitation=<id>`) opened before onboarding is finished keeps that address as
 * onboarding's `next`, so the focused-invitation resolver (review round 26)
 * settles only THAT row. A canonical pricing link also survives, without any
 * invitation, buyer or checkout state. Other addresses keep bare onboarding.
 * `requested` must already be sanitised (`getSafeReturnPath`).
 */
export function onboardingPathFromDashboard(locale: string, requested: string | null | undefined): string {
  const bare = `/${locale}/onboarding`;
  if (!requested) return bare;
  const pricingLink = Object.values(ORDER_PLANS).some(
    (plan) => requested === `/${locale}/dashboard/account?plan=${plan}`,
  );
  if (!pricingLink && !nextFocusesInvitation(requested)) return bare;
  return `${bare}?next=${encodeURIComponent(requested)}`;
}

/**
 * THE ONE INVITATION ID a focused `next` names (review round 26): the
 * TOP-LEVEL `invitation` query value and/or the `incoming-invitation-<id>`
 * anchor. Null when nothing readable is named (the incoming list itself, an
 * empty or oversized value) or when the path names MORE THAN ONE id (query and
 * anchor disagree). A REPEATED `invitation` key - even twice the same id - is
 * ambiguous too (review round 29): the query value goes through the SAME
 * parser the incoming list uses (`focusedIncomingInvitationId`, which gets an
 * array for a repeated key and answers null), so onboarding settles nothing
 * where the inbox focuses nothing.
 * THE URL IS PARSED FIRST, NEVER DECODED AS A WHOLE (review round 30): the raw
 * `next` goes through URL / URLSearchParams exactly as the inbox page reads its
 * own address, and only the two values are decoded. An id inside another
 * parameter's text (`?q=x%26invitation%3D<id>`) or an encoded whole path is
 * not a top-level parameter and names nothing; `nextFocusesInvitation` still
 * sees it as focused, so onboarding settles NOTHING for it (never the generic
 * picker). Pure.
 */
export function focusedInvitationIdFromNext(next: string | null | undefined): string | null {
  if (!next) return null;
  let url: URL;
  try {
    url = new URL(next.trim(), "http://next.invalid");
  } catch {
    return null;
  }
  const decodeOnce = (value: string): string => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  const ids = new Set<string>();
  let unreadable = false;
  const anchor = /(?:^|[^A-Za-z0-9_-])incoming-invitation-(.*)$/.exec(url.hash.replace(/^#/, ""));
  if (anchor) {
    const v = decodeOnce((anchor[1] ?? "").trim());
    if (v.length === 0 || v.length > 64) unreadable = true;
    else ids.add(v);
  }
  // URLSearchParams decodes each key and value once; nothing else is decoded.
  const values: string[] = [];
  for (const [key, value] of url.searchParams) {
    if (key.trim().toLowerCase() === "invitation") values.push(value.trim());
  }
  if (values.length > 0) {
    const one = focusedIncomingInvitationId(values.length === 1 ? values[0] : values);
    if (one === null) unreadable = true;
    else ids.add(one);
  }
  if (unreadable || ids.size !== 1) return null;
  return [...ids][0] ?? null;
}

/**
 * Whether an addressed invitation CANONICALLY implies worker (person)
 * onboarding, so the first-run role picker is redundant. Deliberately narrow:
 * only an external-source referral of a person (the source's own consent notice
 * is about a worker's search - see external-sources.ts) and an explicit
 * employee invitation. Every other kind (organisation, team, partner, agency
 * client, project, demand) names an actor that is genuinely ambiguous for the
 * person arriving, so they still choose.
 */
export function invitationImpliesWorkerContext(input: {
  invitationType: string | null | undefined;
  externalSourceSlug: string | null | undefined;
}): boolean {
  if (input.invitationType === "join_as_employee") return true;
  return input.invitationType === "join_platform" && Boolean(input.externalSourceSlug);
}

/**
 * Does this invitation bring the person INTO an existing, named organization
 * (owner P0 2026-11-22: a person who should join an organization must not set
 * up a second one by accident)? Then onboarding asks no "what did you come
 * for" question and never creates a company for them; they join the inviting
 * organization as the person they are. A partner, client-company, platform or
 * demand invitation is not this: those people may run their own organization.
 */
export const JOINS_EXISTING_ORGANIZATION_TYPES: readonly InvitationType[] = [
  "join_organization",
  "join_team",
  "join_as_employee",
  "join_project",
];
export function invitationJoinsExistingOrganization(input: {
  invitationType: string | null | undefined;
  organizationName: string | null | undefined;
  /** Only a PENDING invitation still brings anyone in (R3 on #3586): a
   *  revoked, accepted or expired link promises nothing and fixes no role. */
  status: string | null | undefined;
  expiresAt: string | null | undefined;
  /** The SIGNED-IN caller's own answer to this invitation (get_invitation_preview_v2
   *  `my_decision`). The caller who already accepted it — at sign-up, or by the
   *  wizard before onboarding finishes — is joining, whatever the link's status
   *  is now (Codex on #3586). Someone else opening a used link is not. */
  myDecision?: string | null;
  now?: number;
}): boolean {
  if (!input.organizationName || !input.organizationName.trim()) return false;
  if (!(JOINS_EXISTING_ORGANIZATION_TYPES as readonly string[]).includes(input.invitationType ?? "")) return false;
  if (input.myDecision === "accepted") return true;
  if (input.status !== "pending") return false;
  if (input.expiresAt) {
    const at = Date.parse(input.expiresAt);
    if (!Number.isFinite(at) || at <= (input.now ?? Date.now())) return false;
  }
  return true;
}

/**
 * May onboarding skip the role question for an invitation found WITHOUT its
 * link? Stricter than `invitationImpliesWorkerContext` (the token path, which
 * stays as it is): only a `join_platform` referral from a REGISTERED partner
 * whose consent notice is about the person's own job search
 * (`referredPersonIsWorker`, today Nonstop Group). A missing, unknown or other
 * partner's source keeps the question.
 */
export function addressedReferralImpliesWorker(item: {
  invitationType: string;
  externalSourceSlug?: string | null;
}): boolean {
  if (item.invitationType !== "join_platform") return false;
  return findExternalReferralSource(item.externalSourceSlug ?? null)?.referredPersonIsWorker === true;
}

/**
 * THE PARTNER REFERRAL ADDRESSED TO ME, found WITHOUT its link (2026-10-27).
 *
 * The first real invited person registered through Google and finished
 * onboarding, yet the invitation stayed pending: onboarding only knew about it
 * when the token travelled the whole way in `?next=/invite/<token>`, and a
 * person who opens the mail in one browser and registers in another — or comes
 * back to the site later — arrives without it.
 *
 * `listInvitationsForMe` (the caller's pending invitations for their VERIFIED
 * e-mail) already returns these rows. Only `join_platform` is picked: its
 * acceptance creates no employment, staff or project relationship — the person
 * registering IS what it asked for — so finishing onboarding may accept it.
 * Every other kind names an actor (a company, a team, a project) the person
 * must see on its own page first, so it is never accepted from here.
 *
 * Whether it also lets onboarding skip the role question is a separate,
 * stricter fact: only a PARTNER referral of a worker implies one
 * (`invitationImpliesWorkerContext`), and that needs the source slug — a
 * missing inviter name proves nothing (an inviter may simply have no name).
 */
/** The most rows `list_invitations_for_me_v1` returns (its `limit 50`). A
 *  read that holds this many may have left rows out. */
export const INCOMING_INVITATIONS_LIMIT = 50;

/**
 * THE INVITATION A LINK POINTS AT, ON THE INBOX (review round 22). A calendar
 * item opens the incoming list with one invitation in focus. The list is
 * capped at 50 rows, so "not on the list" proves "gone" only when the list
 * holds fewer rows than the cap; a full list asks for the row BY ID
 * (`readById`, the same read narrowed to one row) before anything is said:
 *   - found: it is shown first, with the rest of the list;
 *   - the database says it is not the caller's (answered, withdrawn, past its
 *     window): `gone`, the one short note;
 *   - no answer (an error, an older database): neither shown nor called gone,
 *     but `unread` (review round 28): the page says the read failed and to try
 *     again, never a silent list of the other rows (decision 0022).
 * A LISTED focused row is moved to the TOP too (review round 26): a sign-in
 * redirect keeps the query id but drops the `#incoming-invitation-<id>`
 * fragment, so the row the person opened must not depend on the anchor to be
 * seen. The rest keep their order.
 */
export async function resolveFocusedIncomingInvitation<T extends { id: string }>(
  focusedId: string | null,
  items: readonly T[],
  readById: (id: string) => Promise<{ status: "ok"; item: T | null } | { status: "unknown" }>,
): Promise<{ items: T[]; gone: boolean; unread: boolean }> {
  if (focusedId === null) return { items: [...items], gone: false, unread: false };
  const listedAt = items.findIndex((i) => i.id === focusedId);
  if (listedAt >= 0) {
    return { items: [items[listedAt], ...items.filter((_, k) => k !== listedAt)], gone: false, unread: false };
  }
  if (items.length < INCOMING_INVITATIONS_LIMIT) return { items: [...items], gone: true, unread: false };
  const one = await readById(focusedId);
  if (one.status !== "ok") return { items: [...items], gone: false, unread: true };
  if (one.item && one.item.id === focusedId) return { items: [one.item, ...items], gone: false, unread: false };
  return { items: [...items], gone: true, unread: false };
}

export function pickAddressedJoinPlatform<
  T extends {
    id: string;
    invitationType: string;
    externalSourceSlug?: string | null;
    createdAt?: string | null;
    expiresAt?: string | null;
    sameSourceAccepted?: boolean | null;
  },
>(
  items: readonly T[],
  now: number = Date.now(),
  listCapped: boolean = items.length >= INCOMING_INVITATIONS_LIMIT,
): T | null {
  // A CAPPED READ IS NOT THE WHOLE SET (review round 11): the inbox read stops
  // at 50 rows, so a full read may have left out a live row or a sibling that
  // makes the choice ambiguous. Nothing is taken on the person's behalf then;
  // each invitation stays on its own page, as for any unresolved choice.
  if (listCapped) return null;
  const all = items.filter((i) => i.invitationType === "join_platform");
  // LIVE BEFORE REVIVED (2026-12-04): a referral past its date is listed only
  // when the person registered for it in time (invitation_registered_in_time_v1).
  // A revived row never competes with a live one: when ANY join_platform row
  // is still live, only the live rows are considered; the revived ones count
  // only when nothing is live. Decided over the FULL set (review round 6): a
  // live row that is itself excluded below still keeps every lapsed row from
  // being taken in its place.
  const isLive = (i: T) => {
    const at = Date.parse(i.expiresAt ?? "");
    return !Number.isFinite(at) || at > now;
  };
  const live = all.filter(isLive);
  // ONE ACCEPTANCE PER PARTNER (2026-12-04): once the person accepted a
  // referral from a partner, that partner's other referrals for them are never
  // taken on their behalf (onboarding or the sign-in retry) — they stay on the
  // person's own list, shown as answered (`answeredBySamePartner`). Read-side
  // only: the database marks them (`same_source_accepted`, migration
  // 20261204130000); nothing is written.
  const candidates = (live.length > 0 ? live : all).filter((i) => i.sameSourceAccepted !== true);
  // EXACTLY ONE. Two or more pending join_platform invitations for the same
  // person are ambiguous (which inviter? which partner?) — the platform does
  // not pick one on the person's behalf; each stays on its own page.
  if (candidates.length === 1) return candidates[0];
  // ONE PARTNER, SENT TWICE (2026-12-04): the same partner referring the same
  // person again (a new lead for the same address) is not a choice between
  // inviters — every row names the same partner and no person. The newest is
  // picked; the older stays on its own page. Any mix of sources, or any
  // person-to-person row, is still ambiguous.
  // ONLY WHEN THE DATABASE ANSWERED (review round 16): the pick relies on the
  // database marking the older row answered once the newest is accepted
  // (`same_source_accepted`) and refusing a second acceptance from the same
  // partner. A read without that answer (null / absent: the database before
  // migration 20261204130000) cannot tell, so the rows stay ambiguous and
  // nothing is taken — otherwise the next sign-in would accept the older one
  // as "the one left".
  const source = candidates[0]?.externalSourceSlug ?? null;
  const partnerAnswerKnown = candidates.every((c) => c.sameSourceAccepted === false);
  if (
    candidates.length > 1 &&
    source &&
    partnerAnswerKnown &&
    candidates.every((c) => c.externalSourceSlug === source)
  ) {
    return [...candidates].sort((a, b) => Date.parse(b.createdAt ?? "") - Date.parse(a.createdAt ?? ""))[0] ?? null;
  }
  return null;
}

/**
 * ANSWERED BY THE SAME PARTNER (review round 8): once the person accepted a
 * referral from a partner, that partner's other referrals addressed to them
 * are answered — accepting one would only get `same_partner_already_accepted`
 * back. The incoming list shows such a row with that notice and no Accept, and
 * it is not counted as waiting. Decided from the rows the list already holds:
 * the database flag (`same_source_accepted`, migration 20261204130000) or a
 * partner the person accepted on this page a moment ago (`acceptedSources`,
 * before the refreshed read arrives).
 */
export function answeredBySamePartner(
  row: { readonly id: string; readonly externalSourceSlug?: string | null; readonly sameSourceAccepted?: boolean | null },
  acceptedSources: ReadonlyMap<string, string> = new Map(),
): boolean {
  if (row.sameSourceAccepted === true) return true;
  const slug = row.externalSourceSlug ?? null;
  if (!slug) return false;
  const acceptedId = acceptedSources.get(slug);
  return acceptedId !== undefined && acceptedId !== row.id;
}

/**
 * THE FOCUSED ROW IS GONE (review round 27): the incoming list opened on one
 * invitation (`invitation=` in the URL) says "not found" when the server no
 * longer lists it - unless the person answered that very row on this page a
 * moment ago: then its own success notice explains why it left the list.
 */
export function focusedInvitationGoneNoteShown(
  focusedGone: boolean,
  focusedId: string | null | undefined,
  answeredIds: ReadonlySet<string>,
): boolean {
  if (!focusedGone || !focusedId) return false;
  return !answeredIds.has(focusedId);
}

/**
 * A REVIVED ROW ON MY LIST (review round 19): past its own date, listed only
 * because the database found the person registered for it in time. Decided
 * from the SERVER's fields, never the browser clock: `accept_until` is the
 * row's own `expires_at` for a live row and `expires_at + 90 days` for a
 * revived one (list_invitations_for_me_v1). Such a row has no link on the
 * list, so it is the one offered Decline there (decline_invitation_by_id_v1).
 */
export function incomingRowRevived(row: {
  readonly expiresAt?: string | null;
  readonly acceptUntil?: string | null;
}): boolean {
  const until = Date.parse(row.acceptUntil ?? "");
  const expires = Date.parse(row.expiresAt ?? "");
  return Number.isFinite(until) && Number.isFinite(expires) && until > expires;
}

/**
 * THE LINK HAS LAPSED (2026-12-04): the token in `?next=` names an invitation
 * that is expired or past its date. Onboarding then does not try the token
 * door (which would only mark it expired) and looks for the invitation
 * addressed to the person's VERIFIED e-mail instead — where a partner
 * referral the person registered for in time stays acceptable
 * (`invitation_registered_in_time_v1`, migration 20261204130000).
 */
export function tokenInvitationLapsed(
  preview: { readonly status: string; readonly expiresAt: string | null },
  now: number = Date.now(),
): boolean {
  if (preview.status === "expired") return true;
  if (preview.status !== "pending" || !preview.expiresAt) return false;
  const at = Date.parse(preview.expiresAt);
  return Number.isFinite(at) && at <= now;
}

/**
 * The outcome of an acceptance door (token or id). ANOTHER REFERRAL FROM THE
 * SAME PARTNER (review round 23): the database answers `already_accepted`
 * WITH `same_source_accepted: true` - the code an app deployed before
 * 20261204130000 understands - and nothing is written. That pair is this
 * app's own notice, `same_partner_already_accepted` (THIS row was never
 * accepted; review round 6). An acceptance of THIS row never carries the
 * field. Pure.
 */
export function acceptOutcomeOf(data: unknown): string {
  const d = data as { outcome?: unknown; same_source_accepted?: unknown } | null;
  const outcome = typeof d?.outcome === "string" ? d.outcome : "error";
  if (outcome === "already_accepted" && d?.same_source_accepted === true) {
    return "same_partner_already_accepted";
  }
  return outcome;
}

/**
 * THE FORM IS THE ADDRESS IT WAS OPENED FOR (PR #4014 round 6). The address
 * presets (`?type=&org=&project=&relationship=`) seed client state once; a
 * query-only navigation (`?org=A` → `?org=B`) re-rendered the client panel
 * (components/app/invite-panel.tsx) with new props but kept that state, so
 * the form displayed B and submitted A. Keyed by the preset, a new address is a new form: what it shows
 * is what it sends. `create_invitation_v1/v2` still re-check the organization
 * server-side (owner, admin or `invitation_org_authority_v1`).
 */
export function invitePanelPresetKey(props: {
  readonly defaultType?: string;
  readonly defaultOrganizationId?: string;
  readonly defaultProjectId?: string;
  readonly defaultRelationshipSlug?: string;
}): string {
  return [props.defaultType, props.defaultOrganizationId, props.defaultProjectId, props.defaultRelationshipSlug]
    .map((value) => value ?? "")
    .join("|");
}

/**
 * THE ORGANIZATION THE INVITE FORM SENDS (PR #4014 rounds 8–9). The form keeps
 * its chosen organization in state, while the allowed options come from the
 * server and can change under it (an authority revoked, a re-render after a
 * switch). A choice that is no longer among the options is never sent, and it
 * is never silently replaced by another organization either (round 9): the
 * answer is "" — no organization — so the form shows that the named
 * organization is unavailable and waits for an explicit choice. The select,
 * the preset line and the send all read this one value, so what is shown is
 * what is sent. `create_invitation_v1/v2` still re-check the organization
 * server-side.
 */
export function allowedInvitationOrganization(
  chosen: string | null | undefined,
  options: readonly { readonly id: string }[],
): string {
  return chosen && options.some((o) => o.id === chosen) ? chosen : "";
}

/**
 * The address named an organization (`?org=`) the person may not invite for
 * (not among the allowed options): the form says so and asks for an explicit
 * choice instead of defaulting to another organization (round 9).
 */
export function invitationOrganizationUnavailable(
  named: string | null | undefined,
  options: readonly { readonly id: string }[],
): boolean {
  return typeof named === "string" && named.trim() !== "" && !options.some((o) => o.id === named);
}
