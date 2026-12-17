/**
 * EU-format CV — the section model (education pilot P0, item 6).
 *
 * A person who needs the conservative European layout must be able to hand it
 * over WITHOUT their profile becoming a second, divergent copy of themselves.
 * So this is a VIEW: it reorders and relabels the SAME `VerifiedCvData` the
 * standard export already renders. It reads no table of its own, adds no
 * field, and can produce no fact the Living CV does not already hold.
 *
 * ── WHAT "EU-FORMAT" MEANS HERE, EXACTLY ───────────────────────────────────
 * The section order and headings follow the official Europass CV structure as
 * an INTEROPERABILITY REFERENCE — Personal information → Work experience →
 * Education and training → Personal skills → Additional information. That is
 * the shape a European employer, university or public body expects to read.
 *
 * It is NOT, and must never be presented as, a Europass document issued by the
 * European Union. The page says so on screen. Two consequences are baked in:
 *
 *   1. NOTHING IS INVENTED TO FILL A SLOT. Europass has fields this product
 *      does not hold — date of birth, address, nationality, mother tongue,
 *      the self-assessed CEFR grid, digital-skills self-assessment. A blank
 *      Europass field is normal; a guessed one is a lie about a person. Every
 *      one of those is simply absent here.
 *
 *      Languages are the sharpest case. Europass separates "mother tongue"
 *      from "other languages", and `worker_languages` records neither — it
 *      records a language and a stated level. Guessing which is the mother
 *      tongue from a name, a locale or a country would be exactly the kind of
 *      inference this codebase refuses. So all languages print under one
 *      heading, at the level the person stated.
 *
 *   2. EVIDENCE STRENGTH SURVIVES THE TRANSLATION. A skill confirmed by a
 *      manager and a skill the person typed themselves are different claims.
 *      Europass has no column for that distinction, so it is carried in the
 *      grouping rather than dropped — flattening them would quietly upgrade
 *      every self-declared skill.
 *
 * PURE + DETERMINISTIC: no IO, no server-only import, no translation. Callers
 * pass labels in; this decides only WHAT is in the document and in what order.
 */

import { statedIntervalLabel, type PeriodEdge, type StatedPrecision } from "@/lib/cv/period-dates";
import type { CvSkillTier } from "./skill-tiers";
import type { CvOrganizationHistoryEntry } from "./organization-history";
import type { VerifiedCvData } from "./verified-cv";
import { experienceStopsOf, type ExperienceStop } from "@/lib/cv-export/experience-stops";

/** The five top-level blocks, in the order a European reader expects them. */
export type EuSectionId =
  | "personal"
  | "workExperience"
  | "educationAndTraining"
  | "personalSkills"
  | "additionalInformation";

export const EU_SECTION_ORDER: readonly EuSectionId[] = [
  "personal",
  "workExperience",
  "educationAndTraining",
  "personalSkills",
  "additionalInformation",
];

/** One dated entry — a job, a placement or a course. */
export interface EuDatedEntry {
  /** A governing position can be current but supplies no job dates. */
  readonly source: "engagement" | "position";
  /** What the person did: their own engagement title, else the relationship. */
  readonly title: string | null;
  /** Where: the organization as recorded, or null when none is stored. */
  readonly organization: string | null;
  /** Canonical relationship slug — the caller localizes it. */
  readonly relationship: string;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  /** A derived legal-entity role inherits the precision of the period endpoints. */
  readonly periodPrecision?: Pick<ExperienceStop, "fromPrecision" | "toPrecision">;
  /** True only when the underlying relationship is explicitly current. */
  readonly ongoing: boolean;
}

export interface EuEducationEntry {
  readonly institution: string;
  readonly programOrField: string | null;
  /** education_types slug — the caller localizes it. */
  readonly educationTypeSlug: string;
  readonly startYear: number | null;
  readonly endYear: number | null;
  readonly isCurrent: boolean;
}

export interface EuLanguageEntry {
  readonly lang: string;
  /** The level the person stated. Never normalized into a CEFR claim. */
  readonly level: string;
}

/** Skills kept in their evidence groups — see rule 2 above. */
export interface EuSkillGroup {
  readonly tier: CvSkillTier;
  readonly slugs: readonly string[];
}

export interface EuAdditionalEntry {
  readonly title: string;
  readonly detail: string | null;
  /** ISO date or year when recorded; null when the person never dated it. */
  readonly date: string | null;
  /** A certificate the person only DECLARED as text (no document). Printed
   *  with the declared note — never as if a document stood behind it. */
  readonly declared?: boolean;
}

export interface EuFormatCv {
  readonly personName: string | null;
  readonly summary: string | null;
  /** Profession slugs — the caller localizes them. */
  readonly professions: readonly string[];
  readonly workExperience: readonly EuDatedEntry[];
  readonly earlierEntitiesWithoutRole: readonly ExperienceStop[];
  /** Organization-provided history (imported evidence) with its context -
   *  printed under Work experience as its own labelled group, never merged
   *  into the person's own entries. */
  readonly organizationHistory: readonly CvOrganizationHistoryEntry[];
  readonly education: readonly EuEducationEntry[];
  readonly languages: readonly EuLanguageEntry[];
  readonly skillGroups: readonly EuSkillGroup[];
  readonly drivingLicences: readonly string[];
  readonly certifications: readonly EuAdditionalEntry[];
  readonly projects: readonly EuAdditionalEntry[];
  readonly achievements: readonly EuAdditionalEntry[];
  /** Which blocks have real content. A block with nothing in it is omitted
   *  entirely — an empty heading on a printed CV reads as a gap in the
   *  person, not as a gap in the data. */
  readonly present: Readonly<Record<EuSectionId, boolean>>;
}

// ── Display resolution ───────────────────────────────────────────────────────

/** Everything the renderer needs that this module cannot know: how to say a
 *  slug in the reader's language, and how to write a date in their locale. */
export interface EuFormatResolvers {
  readonly relationship: (slug: string) => string;
  readonly educationType: (slug: string) => string;
  readonly skill: (slug: string) => string;
  readonly profession: (slug: string) => string;
  readonly language: (code: string) => string;
  readonly certificateType: (slug: string) => string;
  /** The note a declared certificate carries ("Listed by the worker"). Absent
   *  in callers that print no certificates. */
  readonly declaredCertificate?: string;
  /** ISO date → the reader's format, or null when the date is absent. */
  readonly date: (iso: string | null, precision?: StatedPrecision) => string | null;
  readonly statedDate: (iso: string | null, edge: PeriodEdge) => string | null;
  /** "2019 – 2022", "2019 – present", "2019" — never an invented endpoint. */
  readonly present: string;
  readonly periodWords: Parameters<typeof statedIntervalLabel>[3];
  readonly earlierEntity: (stop: ExperienceStop) => Omit<EuDisplayEntry, "period">;
  /** One organization-provided history entry -> its printed lines. Absent in
   *  callers that do not render that group (it is then omitted, not blank). */
  readonly organizationHistory?: (e: CvOrganizationHistoryEntry) => EuDisplayEntry;
}

export interface EuDisplayEntry {
  readonly heading: string;
  readonly subheading: string | null;
  readonly period: string | null;
  readonly note: string | null;
}

export interface EuDisplayDocument {
  readonly personName: string | null;
  readonly professions: string | null;
  readonly summary: string | null;
  readonly workExperience: readonly EuDisplayEntry[];
  readonly organizationHistory: readonly EuDisplayEntry[];
  readonly education: readonly EuDisplayEntry[];
  readonly languages: readonly { name: string; level: string }[];
  readonly skillGroups: readonly { tier: CvSkillTier; names: readonly string[] }[];
  readonly drivingLicences: readonly string[];
  readonly additional: readonly EuDisplayEntry[];
  readonly present: Readonly<Record<EuSectionId, boolean>>;
}

/** Join two real endpoints. A missing end on a finished record stays missing —
 *  only an explicitly ongoing record says "present". */
function period(
  start: string | null,
  end: string | null,
  presentWord: string,
  ongoing: boolean,
): string | null {
  if (start && end) return `${start} – ${end}`;
  if (start) return ongoing ? `${start} – ${presentWord}` : start;
  if (end) return end;
  return null;
}

export function resolveEuFormatDocument(
  cv: EuFormatCv,
  r: EuFormatResolvers,
): EuDisplayDocument {
  const workExperience = cv.workExperience.map((e) => ({
    // Europass leads a work entry with the position held; the organization is
    // the line under it. When the person recorded only one of the two, the
    // one they recorded leads — nothing is substituted for the other.
    heading: e.title ?? r.relationship(e.relationship),
    subheading: e.organization,
    period: period(
      e.organization || e.periodPrecision
        ? r.date(e.startedAt, e.periodPrecision?.fromPrecision)
        : r.statedDate(e.startedAt, "start"),
      e.organization || e.periodPrecision
        ? r.date(e.endedAt, e.periodPrecision?.toPrecision)
        : r.statedDate(e.endedAt, "end"),
      r.present,
      e.ongoing,
    ) ?? (e.source === "engagement" && e.ongoing && !e.startedAt && !e.endedAt ? r.present : null),
    note: e.title ? r.relationship(e.relationship) : null,
  }));

  for (const stop of cv.earlierEntitiesWithoutRole) {
    const start = r.date(stop.from, stop.fromPrecision);
    const end = r.date(stop.to, stop.toPrecision);
    workExperience.push({
      ...r.earlierEntity(stop),
      period: stop.from && stop.from === stop.to && start === end
        ? start
        : statedIntervalLabel(start, end, stop.current, r.periodWords),
    });
  }

  const education = cv.education.map((e) => ({
    heading: e.programOrField ?? r.educationType(e.educationTypeSlug),
    subheading: e.institution,
    period: period(
      e.startYear != null ? String(e.startYear) : null,
      e.endYear != null ? String(e.endYear) : null,
      r.present,
      e.isCurrent,
    ),
    note: e.programOrField ? r.educationType(e.educationTypeSlug) : null,
  }));

  const additional: EuDisplayEntry[] = [
    ...cv.certifications.map((c) => ({
      heading: r.certificateType(c.title),
      subheading: c.detail,
      period: r.date(c.date),
      note: c.declared ? (r.declaredCertificate ?? null) : null,
    })),
    ...cv.projects.map((p) => ({
      heading: p.title,
      subheading: null,
      period: r.date(p.date),
      note: null,
    })),
    ...cv.achievements.map((a) => ({
      heading: a.title,
      subheading: a.detail,
      period: r.date(a.date),
      note: null,
    })),
  ];

  return {
    personName: cv.personName,
    professions:
      cv.professions.length > 0
        ? cv.professions.map((s) => r.profession(s)).join(" · ")
        : null,
    summary: cv.summary,
    workExperience,
    organizationHistory: r.organizationHistory
      ? cv.organizationHistory.map((e) => r.organizationHistory!(e))
      : [],
    education,
    languages: cv.languages.map((l) => ({
      name: r.language(l.lang),
      level: l.level,
    })),
    skillGroups: cv.skillGroups.map((g) => ({
      tier: g.tier,
      names: g.slugs.map((s) => r.skill(s)),
    })),
    drivingLicences: cv.drivingLicences,
    additional,
    present: cv.present,
  };
}

const trimOrNull = (v: string | null | undefined): string | null => {
  const s = (v ?? "").trim();
  return s === "" ? null : s;
};

/** Build the EU-format view. Pure projection of the Living CV — no new facts. */
export function buildEuFormatCv(cv: VerifiedCvData): EuFormatCv {
  const stops = experienceStopsOf(cv.professionalExperience);
  // A person's work for an earlier legal entity can have recorded hours but no role.
  const earlierEntitiesWithoutRole = stops.filter((s) => s.kind === "earlier_legal_entity" && s.roles.length === 0);
  const workExperience: EuDatedEntry[] = [
    ...cv.workHistory.map((e) => ({
      source: "engagement" as const,
      title: trimOrNull(e.title),
      organization: trimOrNull(e.orgName),
      relationship: e.relationship,
      startedAt: e.startedAt,
      endedAt: e.endedAt,
      ongoing: e.current,
    })),
    // Positions the engagement list cannot carry (decision 0025, 2026-10-20):
    // an earlier legal entity's stated leadership, a governing membership —
    // the same stops the Living CV shows. One line per role; unknown dates
    // stay unknown (no "present" for a merely unknown end).
    // Each line carries ITS OWN role's dates and state; an earlier entity's
    // derived role is dated by the stated period (the stop's span).
    ...stops.flatMap((s) => {
      const seen = new Set<string>();
      return s.roles.flatMap((r) => {
        const startedAt = r.derived ? s.from : r.startedAt;
        const endedAt = r.current ? null : r.derived ? s.to : r.endedAt;
        const key = `${r.relationship}|${startedAt ?? ""}|${endedAt ?? ""}|${r.current}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [{
          source: "position" as const,
          title: null,
          organization: trimOrNull(s.name),
          relationship: r.relationship,
          startedAt,
          endedAt,
          ongoing: r.current,
          ...(r.derived ? { periodPrecision: { fromPrecision: s.fromPrecision, toPrecision: s.toPrecision } } : {}),
        }];
      });
    }),
  ];

  const education: EuEducationEntry[] = cv.education.map((e) => ({
    institution: e.institutionName,
    programOrField: trimOrNull(e.programOrField),
    educationTypeSlug: e.educationTypeSlug,
    startYear: e.startYear,
    endYear: e.endYear,
    isCurrent: e.isCurrent,
  }));

  const languages: EuLanguageEntry[] = cv.languages.map((l) => ({
    lang: l.lang,
    level: l.level,
  }));

  // Order is strongest evidence first. Empty groups are dropped rather than
  // printed as an empty row.
  const skillGroups: EuSkillGroup[] = (
    ["confirmed", "evidence", "declared"] as const
  )
    .map((tier) => ({ tier, slugs: cv.tiers[tier] }))
    .filter((g) => g.slugs.length > 0);

  // Certifications: the document inventory the person keeps, plus the ones
  // declared as text on import. Both are self-entered, and the renderer keeps
  // the declared ones labelled as declared — the distinction is not dropped
  // just because Europass has one "certifications" line.
  const certifications: EuAdditionalEntry[] = [
    ...cv.certificateDocs.map((d) => ({
      title: d.typeSlug,
      detail: d.country,
      date: d.validUntil,
    })),
    ...cv.declaredCertificates.map((a) => ({
      title: a.title,
      detail: trimOrNull(a.description),
      date: a.achievedAt,
      declared: true,
    })),
  ];

  const projects: EuAdditionalEntry[] = cv.projects.map((p) => ({
    title: p.title,
    detail: null,
    date: p.lastConfirmedAt,
  }));

  const achievements: EuAdditionalEntry[] = cv.achievements.map((a) => ({
    title: a.title,
    detail: trimOrNull(a.description),
    date: a.achievedAt,
  }));

  const personalSkills =
    languages.length > 0 ||
    skillGroups.length > 0 ||
    cv.drivingLicenceCategories.length > 0;

  return {
    personName: trimOrNull(cv.personName) === "—" ? null : trimOrNull(cv.personName),
    summary: trimOrNull(cv.professionalSummary),
    // Catalogue professions only. This export's `professions` are SLUGS its
    // renderer translates, so a person's own words cannot ride in the same
    // field without being mistranslated as a slug. Surfacing them here is a
    // separate change to this export's shape, deliberately not part of the
    // onboarding → profile → Living CV slice.
    professions: cv.professionSlugs
      .map((p) => p.slug)
      .filter((slug): slug is string => !!slug),
    workExperience,
    earlierEntitiesWithoutRole,
    organizationHistory: cv.organizationHistory ?? [],
    education,
    languages,
    skillGroups,
    drivingLicences: cv.drivingLicenceCategories,
    certifications,
    projects,
    achievements,
    present: {
      // The person's own name is enough to warrant the block; when even that
      // is missing the renderer shows its honest "name not provided" state.
      personal: true,
      workExperience: workExperience.length > 0 || earlierEntitiesWithoutRole.length > 0 || (cv.organizationHistory ?? []).length > 0,
      educationAndTraining: education.length > 0,
      personalSkills,
      additionalInformation:
        certifications.length > 0 ||
        projects.length > 0 ||
        achievements.length > 0,
    },
  };
}
