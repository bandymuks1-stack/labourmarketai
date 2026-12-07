/**
 * Counterpart professional view — PURE model (owner request 2026-12-03).
 *
 * In a conversation that a work / project / subcontracting REQUEST opened, the
 * recipient reads the initiator's professional record from the thread itself.
 * The database decides who may read what
 * (`conversation_counterpart_professional_view_v1`, a participant-scoped
 * SECURITY DEFINER read); this module only parses its answer into a closed,
 * contact-free shape.
 *
 * Contact data is excluded TWICE: the SQL projection never selects it, and
 * this parser copies only the allowlisted keys below — an unexpected key in a
 * future answer (an e-mail, a phone, an address) is dropped, never forwarded.
 * `counterpart-professional-view.test.ts` pins both lists.
 *
 * Pure + deterministic: no IO.
 */

export const COUNTERPART_BASES = [
  "demand_interest",
  "scouting",
  "service_request",
  "booking",
  "team_offer",
] as const;
export type CounterpartBasis = (typeof COUNTERPART_BASES)[number];

/** Every key the view may carry. Nothing else ever leaves the parser. */
export const PERSON_KEYS = [
  "display_name",
  "headline",
  "country",
  "availability_status",
  "available_from",
  "full_profile_worker_id",
  "professions",
  "skills",
  "languages",
  "education",
  "achievements",
  "documents",
  "work_history",
] as const;
export const ORGANIZATION_KEYS = [
  "name",
  "type",
  "country",
  "tagline",
  "description",
  "activity_areas",
] as const;
export const CREW_KEYS = ["team_name", "member_count_at_offer", "offer_status", "members_shared"] as const;

/** Field names that must never appear anywhere in the view. */
export const CONTACT_FIELD_PATTERN =
  /(e[-_]?mail|phone|address|street|postal|zip|website|contact|vat|registration_code|profile_id|file_path|bio|note)/i;

export const SKILL_CONFIRMATION_STATES = ["standing", "withdrawn", "self_confirmed"] as const;
export type SkillConfirmationState = (typeof SKILL_CONFIRMATION_STATES)[number];

function confirmationState(v: unknown): SkillConfirmationState | null {
  return typeof v === "string" && (SKILL_CONFIRMATION_STATES as readonly string[]).includes(v)
    ? (v as SkillConfirmationState)
    : null;
}

export interface CounterpartPerson {
  readonly displayName: string | null;
  readonly headline: string | null;
  readonly country: string | null;
  readonly availabilityStatus: string | null;
  readonly availableFrom: string | null;
  /** Set only when the viewer may already open the full person page. */
  readonly fullProfileWorkerId: string | null;
  readonly professions: readonly { label: string; isPrimary: boolean }[];
  /** `confirmation` is the STANDING state of a recorded skill confirmation
   *  (the shared rule of worker_skill_confirmations_standing_v1), or null when
   *  none was ever recorded. Only `standing` may read as "confirmed". */
  readonly skills: readonly { slug: string; confirmation: SkillConfirmationState | null; source: string | null }[];
  readonly languages: readonly { lang: string; level: string | null }[];
  readonly education: readonly {
    type: string | null;
    institution: string | null;
    field: string | null;
    startYear: number | null;
    endYear: number | null;
    isCurrent: boolean;
  }[];
  readonly achievements: readonly { title: string; type: string | null; achievedAt: string | null; confirmed: boolean }[];
  readonly documents: readonly { type: string; verification: string | null; validUntil: string | null }[];
  readonly workHistory: readonly {
    title: string | null;
    relationship: string | null;
    startedAt: string | null;
    endedAt: string | null;
    isCurrent: boolean;
  }[];
}

export interface CounterpartOrganization {
  readonly name: string | null;
  readonly type: string | null;
  readonly country: string | null;
  readonly tagline: string | null;
  readonly description: string | null;
  readonly activityAreas: readonly string[];
}

export interface CounterpartCrew {
  readonly teamName: string | null;
  readonly memberCountAtOffer: number | null;
  readonly offerStatus: string | null;
  /** Member CVs are never part of the view (team offers carry no member identity). */
  readonly membersShared: false;
}

export interface CounterpartProfessionalView {
  readonly basis: CounterpartBasis;
  readonly person: CounterpartPerson | null;
  readonly organization: CounterpartOrganization | null;
  readonly crew: CounterpartCrew | null;
}

export type CounterpartProfessionalRead =
  | { readonly status: "ok"; readonly view: CounterpartProfessionalView }
  /** The database answered: no request makes this counterpart's record visible. */
  | { readonly status: "none" }
  /** The read function is not applied yet. */
  | { readonly status: "not_available" }
  /** The read failed — FAILED is not EMPTY. */
  | { readonly status: "unavailable" };

type Raw = Record<string, unknown>;

function isObj(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v: unknown, max = 500): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}
function int(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null;
}
function arr(v: unknown, max = 50): Raw[] {
  return Array.isArray(v) ? v.filter(isObj).slice(0, max) : [];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parsePerson(raw: unknown): CounterpartPerson | null {
  if (!isObj(raw)) return null;
  const wid = str(raw.full_profile_worker_id, 64);
  return {
    displayName: str(raw.display_name, 200),
    headline: str(raw.headline, 300),
    country: str(raw.country, 8),
    availabilityStatus: str(raw.availability_status, 40),
    availableFrom: str(raw.available_from, 32),
    fullProfileWorkerId: wid && UUID_RE.test(wid) ? wid : null,
    professions: arr(raw.professions, 10).flatMap((p) => {
      const label = str(p.label, 200);
      return label ? [{ label, isPrimary: p.is_primary === true }] : [];
    }),
    skills: arr(raw.skills, 100).flatMap((s) => {
      const slug = str(s.slug, 120);
      // An unknown state (or the raw `verified` flag of an older answer) is
      // never read as a confirmation.
      return slug ? [{ slug, confirmation: confirmationState(s.confirmation), source: str(s.source, 40) }] : [];
    }),
    languages: arr(raw.languages, 30).flatMap((l) => {
      const lang = str(l.lang, 16);
      return lang ? [{ lang, level: str(l.level, 16) }] : [];
    }),
    education: arr(raw.education, 20).map((e) => ({
      type: str(e.type, 80),
      institution: str(e.institution, 200),
      field: str(e.field, 200),
      startYear: int(e.start_year),
      endYear: int(e.end_year),
      isCurrent: e.is_current === true,
    })),
    achievements: arr(raw.achievements, 20).flatMap((a) => {
      const title = str(a.title, 200);
      return title
        ? [{ title, type: str(a.type, 80), achievedAt: str(a.achieved_at, 32), confirmed: a.confirmed === true }]
        : [];
    }),
    documents: arr(raw.documents, 30).flatMap((d) => {
      const type = str(d.type, 80);
      return type ? [{ type, verification: str(d.verification, 40), validUntil: str(d.valid_until, 32) }] : [];
    }),
    workHistory: arr(raw.work_history, 20).map((h) => ({
      title: str(h.title, 200),
      relationship: str(h.relationship, 80),
      startedAt: str(h.started_at, 32),
      endedAt: str(h.ended_at, 32),
      isCurrent: h.is_current === true,
    })),
  };
}

function parseOrganization(raw: unknown): CounterpartOrganization | null {
  if (!isObj(raw)) return null;
  return {
    name: str(raw.name, 200),
    type: str(raw.type, 60),
    country: str(raw.country, 8),
    tagline: str(raw.tagline, 300),
    description: str(raw.description, 2000),
    activityAreas: Array.isArray(raw.activity_areas)
      ? raw.activity_areas.flatMap((r) => {
          const s = str(r, 60);
          return s ? [s] : [];
        })
      : [],
  };
}

function parseCrew(raw: unknown): CounterpartCrew | null {
  if (!isObj(raw)) return null;
  return {
    teamName: str(raw.team_name, 200),
    memberCountAtOffer: int(raw.member_count_at_offer),
    offerStatus: str(raw.offer_status, 40),
    membersShared: false,
  };
}

/** Parse the RPC answer. Anything off-shape → null (nothing is invented). */
export function parseCounterpartProfessionalView(raw: unknown): CounterpartProfessionalView | null {
  if (!isObj(raw)) return null;
  const basis = raw.basis;
  if (typeof basis !== "string" || !(COUNTERPART_BASES as readonly string[]).includes(basis)) return null;
  const view: CounterpartProfessionalView = {
    basis: basis as CounterpartBasis,
    person: parsePerson(raw.person),
    organization: parseOrganization(raw.organization),
    crew: parseCrew(raw.crew),
  };
  return view.person || view.organization || view.crew ? view : null;
}

/** How much the view actually says — the sheet says "insufficient" honestly. */
export function counterpartViewCompleteness(view: CounterpartProfessionalView): "enough" | "thin" {
  const p = view.person;
  if (p) {
    const facts =
      p.professions.length +
      p.skills.length +
      p.languages.length +
      p.education.length +
      p.achievements.length +
      p.documents.length +
      p.workHistory.length +
      (p.headline ? 1 : 0);
    return facts >= 2 ? "enough" : "thin";
  }
  const o = view.organization;
  if (o) {
    const facts = (o.description ? 1 : 0) + (o.tagline ? 1 : 0) + o.activityAreas.length;
    return facts >= 2 ? "enough" : "thin";
  }
  return "thin";
}
