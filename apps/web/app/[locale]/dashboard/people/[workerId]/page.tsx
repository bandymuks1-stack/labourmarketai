import { redirect } from "next/navigation";
import { IdentityStage } from "@/components/app/player-card/identity-stage";
import { PersonCardTurn } from "@/components/app/player-card/person-card-turn";
import { PersonCardBack } from "@/components/app/player-card/person-card-back";
import {
  derivePersonCardRecord,
  personCardAccess,
} from "@/lib/player-card/person-card-record";
import { deriveProfessionalExperience } from "@/lib/journal/professional-experience";
import { scopeWorkModelToOrganization, workMilestonesOf } from "@/lib/journal/work-milestones";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { PERSONAL_WORKSPACE_ID } from "@/lib/company/organization-switch";
import { buildWorkMilestonesView, milestoneDayFormatter, workMilestonesHaveContent } from "@/lib/journal/work-milestone-rows";
import { WorkMilestones } from "@/components/app/work-milestones";
import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  availabilityDateLabel,
  countryLabel,
  mobilityLabels,
} from "@/lib/people/person-page-labels";
import {
  PersonServiceRequestButton,
  type PersonServiceRequestLabels,
} from "@/components/app/person-service-request-button";
import {
  BadgeCheck,
  CalendarDays,
  Globe2,
  Hammer,
  History,
  Images,
  MapPin,
  NotebookPen,
  UserRound,
} from "lucide-react";

import { createClient } from "@/lib/supabase/server";
import { getAvatarForVisibleWorker } from "@/lib/profile/avatar";
import type { EvidenceTier } from "@/lib/evidence/evidence-tier";
import {
  standingEvidenceTier,
  withCrossPartyStandingConfirmation,
} from "@/lib/evidence/skill-confirmation-standing";
import { readCrossPartyStandingStates } from "@/lib/evidence/skill-confirmation-standing-read";
import { Card } from "@/components/ui/Card";
import { MessageButton } from "@/components/app/message-button";
import { JournalWorkIntelligence } from "@/components/app/journal-work-intelligence";
import { activityNameResolver } from "@/components/app/journal-work-intelligence";
import { loadWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import { hoursRangeText } from "@/lib/journal/hours-range";
import { experienceFiguresOf } from "@/lib/journal/experience-figures";
import { readVisibleExperienceRelationships } from "@/lib/journal/professional-experience-read";
import {
  WORK_PERIOD_KEYS,
  type WorkPeriodKey,
} from "@/lib/journal/work-intelligence";
import { anonymizedWorkerToken } from "@/lib/visibility/worker-profile-visibility";
import { viewerHasWorkerRelation } from "@/lib/visibility/worker-identity-visibility";
import { readDiscoverableWorkers } from "@/lib/visibility/discoverable-workers";
import { readRecordedWorkFor } from "@/lib/player-card/work-history";
import { callerManagesProject } from "@/lib/projects/project-manage-authority";
import { readWorkPhotosFor } from "@/lib/journal/personal-gallery";
import { listActiveOfferingsByProvider } from "@/lib/services/service-offerings";
import { RecognisedByList } from "@/components/app/recognised-by-block";
import { getViewerRecognisedByItems } from "@/lib/qualification/viewer-recognitions";
import { PersonImportedHistory } from "@/components/app/people/person-imported-history";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/people/[workerId]");


export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Role-aware person detail page (F2 / RC2).
 *
 * Production finding: the company team section showed people but there was NO
 * way to open anyone — no person route existed in the whole app. This page is
 * the single permitted destination for a person row.
 *
 * Permission model — fail-closed at the DATABASE:
 *   `workers` / `worker_skills` select RLS is `can_view_worker(id)` (self,
 *   admin, consented discoverability, or an ACTIVE work relationship —
 *   migration 20260711130000). If the session may not view the person the
 *   query returns nothing and the page renders the honest restricted state.
 *
 * Contact rule: no email / phone / private narrative is ever selected here
 * (owner rule: worker contact stays hidden; contact happens through the
 * permission-gated MessageButton flow).
 */
export default async function PersonPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; workerId: string }>;
  searchParams?: Promise<{ period?: string }>;
}) {
  const { locale, workerId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("people");
  const tSkillNames = await getTranslations("skillNames");
  // The organization's "work in numbers" period switch — the same keys and
  // the same default the person's own journal section uses.
  const sp = (await searchParams) ?? {};
  const periodKey: WorkPeriodKey =
    typeof sp.period === "string" &&
    (WORK_PERIOD_KEYS as readonly string[]).includes(sp.period)
      ? (sp.period as WorkPeriodKey)
      : "all";
  // Countries and dates are FACTS ABOUT A PERSON that an employer reads on
  // the one page where they judge them. Both were rendered raw here — see
  // `countryName` and the availability chip below.
  const tCountries = await getTranslations("labourMarket");
  // Priority 4: the action on a listed service. Copy comes from the
  // EXISTING `marketplace` namespace the service-requests page reads, so
  // this entry point carries no vocabulary of its own.
  const tMarket = await getTranslations("marketplace");
  const serviceRequestLabels: PersonServiceRequestLabels = {
    request: tMarket("request"),
    requested: tMarket("requested"),
    myRequests: tMarket("outgoingHeading"),
    duplicate: tMarket("duplicate"),
    offeringInactive: tMarket("offeringInactive"),
    notAvailable: tMarket("notAvailable"),
    errorGeneric: tMarket("errorGeneric"),
    profileNote: tMarket("requestProfileNote"),
  };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  if (!UUID_RE.test(workerId)) {
    return <RestrictedState t={t} />;
  }

  // RLS does the permission work. The raw row (name, free text) comes back only with a working
  // relationship; a worker found through the employer-visibility consent comes back through the
  // anonymous projection instead (no name, no headline). Neither → restricted.
  const { data: relatedWorker } = await supabase
    .from("workers")
    .select(
      // `preferred_countries` is the same already-authorised row, and it is
      // already in PROFILE_SAFE_PREVIEW_FIELDS — it was simply never
      // rendered here, so the page could not answer WHERE CAN THEY WORK.
      "id, profile_id, display_name, headline, bio, experience_years, current_location_country, preferred_countries, availability_status, available_from",
    )
    .eq("id", workerId)
    .maybeSingle();
  const discovered = relatedWorker
    ? null
    : ((await readDiscoverableWorkers(supabase, [workerId])).get(workerId) ?? null);
  const worker = relatedWorker
    ? relatedWorker
    : discovered
      ? {
          id: discovered.id,
          // No profile id for a found worker (it could join to public business records).
          profile_id: null,
          display_name: null,
          headline: null,
          bio: null,
          experience_years: discovered.experience_years,
          current_location_country: discovered.current_location_country,
          preferred_countries: discovered.preferred_countries
            ? [...discovered.preferred_countries]
            : null,
          availability_status: discovered.availability_status,
          available_from: discovered.available_from,
        }
      : null;

  if (!worker) {
    return <RestrictedState t={t} />;
  }

  const recognisedBy = await getViewerRecognisedByItems(workerId).catch(() => null);

  // Own row → the canonical self surface, not a duplicate person view.
  if (worker.profile_id === user.id) {
    redirect(`/${locale}/dashboard/profile`);
  }

  // Catalogue slug is the ONLY name source — the legacy name_lt/name_en
  // columns were dropped in 0012 and selecting them 400s the whole read
  // (which silently rendered ZERO skills for every worker here until W4).
  // The error is therefore CHECKED: a failed read is a read failure, not an
  // empty skill set.
  //
  // A recorded confirmation reads as confirmed only while it STANDS
  // (lib/evidence/skill-confirmation-standing.ts). This viewer is not the
  // person and cannot read their journal, so the cross-party DB door decides —
  // asked beside the skills read, not after it (no added stage).
  const [{ data: skillRows, error: skillsError }, standing] = await Promise.all([
    supabase
      .from("worker_skills")
      .select("skill_id, verified, source, skills ( slug )")
      .eq("worker_id", workerId),
    readCrossPartyStandingStates(supabase, [workerId]),
  ]);

  type SkillRow = {
    skill_id: string;
    verified: boolean | null;
    source: string | null;
    skills: { slug: string | null } | null;
  };
  const judgedSkillRows = withCrossPartyStandingConfirmation(
    (skillRows ?? []) as unknown as SkillRow[],
    standing,
    workerId,
  );
  const skills = judgedSkillRows.map((r) => {
    const slug = r.skills?.slug ?? null;
    const label =
      slug && tSkillNames.has(slug) ? tSkillNames(slug) : (slug ?? null);
    // W6 slice 1: chip token derived from the ONE canonical tier — over the
    // STANDING confirmation, an unknown one under-stated, never erased.
    const tier: EvidenceTier = standingEvidenceTier(r);
    const state: "verified" | "work" | "declared" =
      tier === "manager_confirmed"
        ? "verified"
        : tier === "work_journal"
          ? "work"
          : "declared";
    return { id: r.skill_id, label, state };
  });
  const shown = skills.filter((s) => s.label);

  // WHAT HAVE THEY ACTUALLY DONE — the question this page could not answer.
  // Permission is the database's: `engagement_contexts` select RLS returns
  // only the engagements this viewer is entitled to (their own, or an
  // organization they manage). Nothing is loosened to render it.
  // A person found through the visibility consent comes back with NO profile
  // id (see above), so their services, photos and recorded work are not read
  // at all. An unread record is not an empty one (SEP-7, SEP-8): the three
  // sections are withheld and one sentence says when they appear, instead of
  // "Nothing offered yet" / "No recorded work yet" about a record never read.
  const recordReadable = Boolean(worker.profile_id);
  const recordedWork = await readRecordedWorkFor(
    (worker.profile_id as string | null) ?? "",
  );
  /**
   * ── A COUNTRY CODE IS NOT A COUNTRY NAME (owner readiness window, §5B/§24)
   *
   * Read back from production today, this page rendered a real worker's
   * location as "LT" and their mobility as "NL, DK, NO, SE" — the stored
   * ISO-3166 alpha-2 codes, printed straight onto the ONE cross-person page
   * an employer uses to decide about someone. §24 bans raw internal
   * identifiers in the product's surfaces, and for a visitor reading in
   * Russian or Dutch these two-letter tokens are not even a weak label.
   *
   * The catalogue that fixes it already exists and every other surface uses
   * it (`labourMarket.countryNames`, all 17 markets × 5 active locales). The
   * fallback is the CODE, never a blank and never a guess: a worker whose
   * stored country is outside the market set — the column is free text and
   * the location model deliberately spans all of ISO — still shows something
   * true rather than vanishing. UNKNOWN is not EMPTY (SEP-7).
   */
  const countries = {
    has: (key: string) => tCountries.has(key),
    get: (key: string) => tCountries(key),
  };
  const mobility = mobilityLabels(
    worker.preferred_countries as string[] | null,
    countries,
  );

  // REAL WORK and WHAT THEY OFFER. Both already existed and were rendered
  // everywhere except on a person's own page: the photos on the author's own
  // gallery, the offerings on the provider's own list and on the ORGANIZATION
  // public page. Both reads are RLS-scoped and neither is a second store.
  // D1 (owner 2026-09-30): the worker's own photo, only for a viewer with a
  // REAL work relationship with them — decided by the database
  // (worker_avatar_path_v1), not by a manager role or a discoverable profile.
  const [workPhotos, offerings, avatarUrl] = await Promise.all([
    readWorkPhotosFor((worker.profile_id as string | null) ?? ""),
    listActiveOfferingsByProvider((worker.profile_id as string | null) ?? ""),
    getAvatarForVisibleWorker(worker.id as string),
  ]);

  /**
   * ── WORK IN NUMBERS, FOR THE ORGANIZATION (issue #1689, owner §14) ──────
   *
   * The same reader and the same rendering the person's own journal uses —
   * no second timesheet universe. What differs is the SCOPE, and the
   * database sets it: every journal table carries an org-manager branch
   * (`manages_organization` on the entry's engagement organization), so a
   * manager receives exactly the entries logged against their own
   * organization's engagements and nothing recorded for anyone else.
   *
   * Composed only when the viewer already sees an engagement with this
   * person (`recordedWork` above is RLS-scoped the same way): a viewer with
   * no standing is never shown "no recorded work" about someone — that
   * sentence would be a claim about a record they cannot read (SEP-8: DATA
   * EXISTS ≠ VISIBLE). A failed read withholds the section (null), never a
   * zero that reads as "this person did nothing" (SEP-7).
   */
  const orgWorkIntelligence =
    recordedWork.status === "ok" && recordedWork.entries.length > 0
      ? await loadWorkIntelligence(
          { supabase, userId: user.id },
          worker.id as string,
          { focus: periodKey },
        )
      : null;
  /**
   * ── EXPERIENCE IS THE ONE READING, NOT `workers.experience_years` ───────
   *
   * This page printed `workers.experience_years` — a column nothing writes —
   * as the person's experience. The experience an organization may see is the
   * decision-0025 reading (`experienceFiguresOf` → `deriveProfessionalExperience`)
   * over the SAME RLS-scoped work model rendered below, with the person's
   * engagements as far as THIS viewer's RLS returns them (nothing widened).
   * Unreadable relationships or a truncated journal read → no figure (UNKNOWN,
   * never an inflated or partial "total").
   */
  const visibleRelationships = orgWorkIntelligence
    ? await readVisibleExperienceRelationships(supabase, (worker.profile_id as string | null) ?? "")
    : null;
  const experienceFigures =
    orgWorkIntelligence && !orgWorkIntelligence.coverage.truncated
      ? experienceFiguresOf(orgWorkIntelligence, visibleRelationships)
      : null;
  const experienceHours = experienceFigures?.professionalExperienceHours ?? null;
  // Same-day records that may be the same work make the figure a range
  // (owner 2026-12-05) — never one falsely precise number.
  const experienceMinHours = experienceFigures?.professionalExperienceMinHours ?? null;
  const tProfessions = await getTranslations("professions");
  const tUnits = await getTranslations("productivityUnits");

  /**
   * ── THE PERSON CARD'S RECORD FACE (vision §1.15) ───────────────────────
   *
   * The card turns over to the professional record behind the person. It is
   * built ONLY from what this page already reads and shows this viewer: the
   * same RLS-scoped work model, the same experience reading as the headline
   * figure (same truncation and relationship guards), the same skills list.
   * Turning the card reads nothing new and shows nothing the sections below
   * do not.
   */
  const cardAccess = personCardAccess({
    viewerIsPerson: false,
    recordReadable,
    recordedWork:
      recordedWork.status !== "ok"
        ? "unavailable"
        : recordedWork.entries.length > 0
          ? "rows"
          : "none",
    wi: orgWorkIntelligence,
    relationshipsReadable: visibleRelationships != null,
  });
  // Derived once: the card's record face and the work milestones below read
  // the SAME experience reading, under the same access rule.
  const visibleExperience =
    cardAccess === "record" && orgWorkIntelligence && visibleRelationships
      ? deriveProfessionalExperience({ wi: orgWorkIntelligence, relationships: [...visibleRelationships] })
      : null;
  const cardRecord = derivePersonCardRecord({
    experience: visibleExperience,
    wi: cardAccess === "record" ? orgWorkIntelligence : null,
    // The skills the section below already lists, with the same standing.
    skills: skillsError
      ? []
      : shown.map((s) => ({ id: s.id, label: s.label as string, state: s.state })),
  });
  // FROM THE RECORD TO THE WORK (FN-11.3): the latest confirmed work opens its
  // project only where the database says this viewer manages that project
  // (`can_manage_project`, the project page's own gate). The answer reads
  // nothing about the person; no answer, or a no, leaves the line plain.
  // Asked here and awaited after the name read below, so it runs beside it.
  const latestProjectId = cardRecord.latestConfirmed?.projectId ?? null;
  const managesLatestProject = latestProjectId
    ? callerManagesProject(latestProjectId).catch(() => false)
    : Promise.resolve(false);
  const tCard = await getTranslations("people.card");
  // Work with no stated duration is said in the words the sections it comes
  // from already use: the work-in-numbers section below and the team view.
  const tIntel = await getTranslations("journal.intelligence");
  const tTeamView = await getTranslations("projectTeamView");
  /**
   * ── WORK MILESTONES, IN THE VIEWER'S ACTIVE ORGANIZATION (FN-2.8) ───────
   *
   * The same derivation the person's own profile uses, under the same access
   * rule as the card above (`cardAccess === "record"`: readable, rows
   * present, not truncated, relationships readable). The RLS-scoped reading
   * can hold the person's work in EVERY organization this viewer manages, so
   * it is first narrowed to the ONE organization the viewer stands in (the
   * server-resolved active workspace): the journal lines written in that
   * organization's engagement contexts and the records it holds. Work whose
   * organization is not known is left out. Each fact is then that
   * organization's alone and is worded "in your organization". No active
   * organization, withheld or unknown → no list. Nothing is read for it.
   */
  const [tMilestones, activeWorkspaceId] = await Promise.all([
    getTranslations("cvSections.workMilestones"),
    // Request-cached: the layout resolved it already.
    visibleExperience ? getWorkspaceContext().then((w) => w.activeWorkspaceId) : PERSONAL_WORKSPACE_ID,
  ]);
  const organizationScope =
    visibleExperience && orgWorkIntelligence && visibleRelationships && activeWorkspaceId !== PERSONAL_WORKSPACE_ID
      ? scopeWorkModelToOrganization(orgWorkIntelligence, visibleRelationships, activeWorkspaceId)
      : null;
  const visibleMilestones = organizationScope
    ? workMilestonesOf(organizationScope.wi, organizationScope.relationships)
    : null;
  const workMilestonesView = visibleMilestones
    ? buildWorkMilestonesView(visibleMilestones, {
        view: "organization",
        t: (key, values) => tMilestones(key, values),
        skillName: (slug) => (tSkillNames.has(slug) ? tSkillNames(slug) : slug.replace(/[-_]+/g, " ")),
        formatDay: milestoneDayFormatter(locale),
        formatHours: (h) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(h),
        // The records behind these facts are the ones this page lists.
        hrefFor: () => null,
      })
    : null;
  const hoursFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const catalogueName =
    (tr: { has: (k: string) => boolean; (k: string): string }) =>
    (slug: string): string | null =>
      tr.has(slug) ? tr(slug) : null;
  // A kind of work is named by the one resolver the work-in-numbers section
  // below uses: a profession slug, a skill slug, or the person's own words.
  const kindName = activityNameResolver({
    professionName: catalogueName(tProfessions),
    skillName: catalogueName(tSkillNames),
  });
  const engagementLabels = new Map<string, string>();
  if (recordedWork.status === "ok") {
    for (const e of recordedWork.entries) {
      const label = e.title ?? e.organizationName;
      if (label) engagementLabels.set(e.id, label);
    }
  }

  // The row is readable through the employer-visibility consent too; the NAME
  // is shown only to a viewer with a real working relationship (owner
  // directive 2026-10-18 — anonymous by default, identity by permission).
  const nameVisible = await viewerHasWorkerRelation(
    supabase,
    worker.id as string,
    (worker.profile_id as string | null) ?? null,
  );
  const latestProjectHref =
    latestProjectId && (await managesLatestProject) ? `/dashboard/projects/${latestProjectId}` : null;
  const name =
    (nameVisible ? (worker.display_name as string | null)?.trim() : null) ||
    t("anonymousName", { token: anonymizedWorkerToken(worker.id as string) });
  const available =
    (worker.availability_status as string | null) === "available";

  const stateChip = (state: "verified" | "work" | "declared") => {
    if (state === "verified")
      return {
        cls: "border-state-success/40 bg-state-success/10 text-state-success",
        label: t("skillVerified"),
      };
    if (state === "work")
      return {
        cls: "border-brand-cyan/40 bg-brand-cyan/10 text-brand-cyan",
        label: t("skillWorkBacked"),
      };
    return {
      cls: "border-ink-500 bg-ink-800 text-text-secondary",
      label: t("skillDeclared"),
    };
  };

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6" data-testid="person-page">
      <header className="flex flex-col gap-3">
        <span className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <UserRound className="h-3.5 w-3.5" aria-hidden />
          {t("eyebrow")}
        </span>
        {/* THE PERSON — the SAME identity stage the Player Card and the
            profile use (premium team view, 2026-09-29): one professional
            identity language across the product. Only what THIS viewer may
            see: current work is the RLS-visible engagements; no hours strip
            here, because the viewer reads only their own organization's
            entries — the scoped figures stay in the work-in-numbers section.
            The card turns over (button, keyboard, reduced-motion safe) to the
            record face: the same scoped facts, by year and kind of work. */}
        <PersonCardTurn
          showRecordLabel={tCard("showRecord")}
          showIdentityLabel={tCard("showIdentity")}
          front={
            <div className="flex flex-col gap-3">
              <IdentityStage
                name={name}
                avatarUrl={avatarUrl}
                initials={
                  name
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((p) => p[0]?.toUpperCase() ?? "")
                    .join("") || "•"
                }
                heading={
                      <h1
                        className="font-display text-2xl font-bold tracking-tightest text-text-primary"
                        data-testid="person-name"
                      >
                        {name}
                      </h1>
                }
                // The kinds of work this viewer's records name, largest first
                // (all-time reading only); none named → none claimed.
                professions={(cardRecord.professions ?? []).slice(0, 3).map((p) => kindName(p.key))}
                location={
                  worker.current_location_country
                    ? countryLabel(worker.current_location_country as string, countries)
                    : null
                }
                availability={available ? { label: t("available"), live: true } : null}
                currentWork={
                  recordedWork.status === "ok"
                    ? [
                        ...new Set(
                          recordedWork.entries
                            .filter((e) => e.current)
                            .map((e) => (e.organizationName ?? "").trim())
                            .filter((n) => n.length > 0),
                        ),
                      ]
                    : []
                }
                currentWorkLabel={t("currentWork")}
              >
                    {worker.headline ? (
                      <p className="text-sm text-text-secondary">
                        {worker.headline as string}
                      </p>
                    ) : null}
                    {/* PER-2: the person's own summary for the organisations they work with
                        (the row is readable only under caller_has_worker_relation_v1). */}
                    {worker.bio ? (
                      <p className="max-w-prose whitespace-pre-line text-sm leading-relaxed text-text-secondary" data-testid="person-public-bio">
                        {worker.bio as string}
                      </p>
                    ) : null}
              </IdentityStage>
              <div className="flex flex-wrap gap-2">
                {worker.available_from ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary">
                    <CalendarDays className="h-3 w-3" aria-hidden />
                    {/* A stored `date` column arrives as "2026-07-31" and was
                        interpolated verbatim. Formatted in the reader's locale —
                        and parsed defensively, because a value the formatter
                        cannot read must degrade to the stored string, never to
                        "Invalid Date". */}
                    {t("availableFrom", {
                      date: availabilityDateLabel(
                        worker.available_from as string,
                        locale,
                      ),
                    })}
                  </span>
                ) : null}
                {experienceHours !== null && experienceHours > 0
                  ? (() => {
                      const total = t("recordedExperienceHours", {
                        hours: hoursRangeText(experienceMinHours, experienceHours, (h) => hoursFormat.format(h)),
                      });
                      const chip =
                        "inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary";
                      const records = orgWorkIntelligence ? "#work-intelligence" : recordReadable ? "#person-work" : null;
                      return records ? (
                        <a
                          href={records}
                          className={`${chip} min-h-11 transition-colors hover:border-brand-blue hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan`}
                          data-testid="person-experience-total"
                        >
                          {total}
                        </a>
                      ) : (
                        <span className={chip} data-testid="person-experience-total">
                          {total}
                        </span>
                      );
                    })()
                  : null}
                {mobility.length > 0 ? (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary"
                    data-testid="person-mobility"
                  >
                    <Globe2 className="h-3 w-3" aria-hidden />
                    {t("mobility")}: {mobility.join(", ")}
                  </span>
                ) : null}
              </div>
            </div>
          }
          back={
            <PersonCardBack
              // The front's h1 is hidden with its face; while the record
              // face is up this is the page's one level-one heading.
              heading={
                <h1 className="font-display text-xl font-bold tracking-tightest text-text-primary">
                  {name}
                </h1>
              }
              access={cardAccess}
              record={cardRecord}
              links={{
                record: orgWorkIntelligence ? "#work-intelligence" : null,
                skills: shown.length > 0 && !skillsError ? "#person-skills" : null,
                work: recordReadable ? "#person-work" : null,
                latestProject: latestProjectHref,
              }}
              labels={{
                title: tCard("title"),
                recorded: (hours) => tCard("recorded", { hours }),
                confirmed: (hours) => tCard("confirmed", { hours }),
                noConfirmed: tCard("noConfirmed"),
                noDuration: (count) => tIntel("org.emptyNoHours", { count }),
                untimed: (n) => tTeamView("untimed", { n }),
                dayUnits: (days) => tIntel("plusDayUnits", { days }),
                daysOnly: (n) => tTeamView("daysNoTimes", { n }),
                byYear: tCard("byYear"),
                byKind: tCard("byKind"),
                undated: tCard("undated"),
                unnamedKind: tCard("unnamedKind"),
                topSkills: tCard("topSkills"),
                latestConfirmed: tCard("latestConfirmed"),
                lastWorked: (date) => tCard("lastWorked", { date }),
                openRecords: tCard("openRecords"),
                unknown: tCard("unknown"),
                withheld: t("sharedAfterWork"),
                empty: t("workEmpty"),
                skillVerified: t("skillVerified"),
                skillWorkBacked: t("skillWorkBacked"),
                hours: (n) => hoursFormat.format(n),
                day: (iso) => availabilityDateLabel(iso, locale),
                kindName,
              }}
            />
          }
        />
        <div>
          <MessageButton
            profileId={worker.profile_id as string | null}
            labelKey="messageWorker"
          />
        </div>
      </header>

      {/* RECOGNISED BY - an independent assessor's decision, read through the
          RLS-governed viewer function. Appears only when one exists. */}
      {recognisedBy && recognisedBy.length > 0 ? (
        <RecognisedByList items={recognisedBy} variant="profile" locale={locale} audience="viewer" />
      ) : null}

      {/* WHAT THEY CAN DO — the concrete work offered, not a profession label.
          Only ACTIVE offerings: the table's own discovery policy publishes
          those and withholds drafts, so the filter matches the permission
          rather than widening past it. */}
      {recordReadable ? (
      <section className="flex flex-col gap-3" data-testid="person-services">
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <Hammer className="h-3.5 w-3.5" aria-hidden />
          {t("servicesTitle")}
          {offerings.kind === "ok" && offerings.rows.length > 0
            ? ` · ${offerings.rows.length}`
            : null}
        </h2>
        {offerings.kind === "unavailable" ? (
          <Card variant="error" compact>
            <p className="text-sm text-text-secondary" data-testid="person-services-error">
              {t("servicesUnavailable")}
            </p>
          </Card>
        ) : offerings.rows.length === 0 ? (
          <Card variant="empty" compact>
            <p className="text-sm text-text-secondary">{t("servicesEmpty")}</p>
          </Card>
        ) : (
          <ul className="flex flex-col gap-2">
            {offerings.rows.map((o) => (
              <li key={o.id} data-testid="person-service">
                <Card compact className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-sm font-medium text-text-primary">
                      {o.title}
                    </span>
                    {o.remote ? (
                      <span className="rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-secondary">
                        {t("serviceRemote")}
                      </span>
                    ) : null}
                    {o.locationCountry ? (
                      <span className="inline-flex items-center gap-1 font-mono text-meta text-text-muted">
                        <MapPin className="h-3 w-3" aria-hidden />
                        {/* Named, not printed as an ISO code — the same
                            correction as the person's own country above. */}
                        {countryLabel(o.locationCountry, countries)}
                      </span>
                    ) : null}
                    {/* The provider's OWN words for what it costs. Never a
                        computed or inferred figure. */}
                    {o.rateText ? (
                      <span className="font-mono text-meta text-text-secondary">
                        {o.rateText}
                      </span>
                    ) : null}
                  </div>
                  {o.description ? (
                    <p className="text-sm text-text-secondary">{o.description}</p>
                  ) : null}
                  {/* THE NEXT ACTION. A listed service with no way to ask for
                      it is a decorative list; this is the canonical request
                      loop's own action, reached from where the visitor is
                      actually looking. */}
                  <div className="mt-1 flex justify-end">
                    <PersonServiceRequestButton
                      offeringId={o.id}
                      labels={serviceRequestLabels}
                    />
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
      ) : (
        <Card variant="muted" compact>
          <p className="text-sm text-text-secondary" data-testid="person-shared-after-work">
            {t("sharedAfterWork")}
          </p>
        </Card>
      )}

      {/* REAL WORK — photographs of work actually done, from the SAME journal
          evidence store the author's own gallery reads. No portfolio model, no
          second upload path, and no journal text: this page selects no private
          narrative, and a photo of a finished weld is not the sentence the
          person wrote about their day. */}
      {recordReadable ? (
      <section className="flex flex-col gap-3" data-testid="person-photos">
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <Images className="h-3.5 w-3.5" aria-hidden />
          {t("photosTitle")}
          {workPhotos.status === "ok" && workPhotos.photos.length > 0
            ? ` · ${workPhotos.photos.length}`
            : null}
        </h2>
        {workPhotos.status === "unavailable" ? (
          <Card variant="error" compact>
            <p className="text-sm text-text-secondary" data-testid="person-photos-error">
              {t("photosUnavailable")}
            </p>
          </Card>
        ) : workPhotos.photos.length === 0 ? (
          <Card variant="empty" compact>
            <p className="text-sm text-text-secondary">{t("photosEmpty")}</p>
          </Card>
        ) : (
          <>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {workPhotos.photos.map((ph) => (
                <li key={ph.photoId} data-testid="person-photo">
                  <Card compact className="overflow-hidden p-0">
                    {ph.signedUrl ? (
                      <a
                        href={ph.signedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-cyan"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={ph.signedUrl}
                          alt={t("photoAlt")}
                          className="aspect-[4/3] w-full bg-ink-800 object-cover"
                          loading="lazy"
                        />
                      </a>
                    ) : (
                      // A missing preview is said, never drawn as a broken image.
                      <div className="flex aspect-[4/3] w-full items-center justify-center bg-ink-800 px-3 text-center text-meta leading-relaxed text-text-muted">
                        {t("photosPreviewsUnavailable")}
                      </div>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
            {workPhotos.previewsUnavailable ? (
              <p className="text-meta leading-relaxed text-text-muted">
                {t("photosPreviewsUnavailable")}
              </p>
            ) : null}
          </>
        )}
      </section>
      ) : null}

      {/* WHAT THEIR RECORDED WORK ADDS UP TO — in this organization's own
          records. Hours, kinds of work, the skills the hours reach and what
          backs them, from the one work-time rule; confirmed hours light up
          from this organization's own approved confirmations. */}
      {orgWorkIntelligence && (
        <JournalWorkIntelligence
          wi={orgWorkIntelligence}
          locale={locale}
          audience="organization"
          // The same coverage guard as the headline figure: a journal read
          // stopped at its ceiling is not the person's experience, so the
          // experience total below gets no relationships (UNKNOWN, never partial).
          relationships={orgWorkIntelligence.coverage.truncated ? null : visibleRelationships}
          labels={{
            skillName: catalogueName(tSkillNames),
            professionName: catalogueName(tProfessions),
            unitName: catalogueName(tUnits),
            contextLabel: (id) =>
              (id ? engagementLabels.get(id) : null) ?? t("workTitle"),
            primaryProfessionSlug: null,
            // The imported records are listed further down this page; a
            // timesheet line has no list here, so a ledger of those alone stays plain.
            orgRecordsHref:
              orgWorkIntelligence.organizationPeriodRecords?.length || orgWorkIntelligence.organizationContextRecords?.length
                ? `/dashboard/people/${workerId}#person-history`
                : null,
            periodHref: (key) =>
              `/dashboard/people/${workerId}?period=${key}#work-intelligence`,
          }}
        />
      )}

      <section className="flex flex-col gap-3 scroll-mt-24" id="person-skills">
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
          {t("skillsTitle")} · {shown.length}
        </h2>
        {skillsError ? (
          // A failed read must never masquerade as "no skills" — that lie hid
          // the dropped-column defect on this page for weeks.
          <p
            className="card-border border-state-warning/40 p-4 text-sm text-text-secondary"
            data-testid="person-skills-error"
          >
            {t("skillsReadError")}
          </p>
        ) : shown.length === 0 ? (
          <p className="card-border p-4 text-sm text-text-secondary">
            {t("skillsEmpty")}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {shown.map((s) => {
              const chip = stateChip(s.state);
              return (
                <li
                  key={s.id}
                  className="card-border flex items-center gap-2 px-3 py-2"
                  data-testid="person-skill"
                >
                  <span className="text-sm text-text-primary">{s.label}</span>
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${chip.cls}`}
                  >
                    {chip.label}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="inline-flex items-center gap-2 text-meta leading-relaxed text-text-muted">
          <NotebookPen className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {t("skillsLegend")}
        </p>
      </section>

      {/* WHAT THEY HAVE ACTUALLY DONE. Skills are what a person can do; this
          is what they did, and the page carried none of it. The rows come from
          the SAME `engagement_contexts` spine the person's own card, CV and
          profile read — one history, not a fourth variant of it. */}
      {recordReadable ? (
      <section className="flex flex-col gap-3 scroll-mt-24" id="person-work" data-testid="person-work">
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <History className="h-3.5 w-3.5" aria-hidden />
          {t("workTitle")}
          {recordedWork.status === "ok" && recordedWork.entries.length > 0
            ? ` · ${recordedWork.entries.length}`
            : null}
        </h2>
        {recordedWork.status === "unavailable" ? (
          // UNKNOWN is not ZERO. This section IS the evidence signal here, so
          // a failed read must never render as "this person has done nothing".
          <Card variant="error" compact>
            <p className="text-sm text-text-secondary" data-testid="person-work-error">
              {t("workUnavailable")}
            </p>
          </Card>
        ) : recordedWork.entries.length === 0 ? (
          <Card variant="empty" compact>
            <p className="text-sm text-text-secondary">{t("workEmpty")}</p>
          </Card>
        ) : (
          <ul className="flex flex-col gap-2">
            {recordedWork.entries.map((e) => (
              <li key={e.id} data-testid="person-work-entry">
                <Card compact className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-sm font-medium text-text-primary">
                  {e.title ?? e.organizationName ?? "—"}
                </span>
                {e.organizationName && e.title ? (
                  <span className="text-sm text-text-secondary">
                    {e.organizationName}
                  </span>
                ) : null}
                {/* EMPLOYMENT and PRACTICE are not the same claim. A
                    placement is carried as practice, never relabelled a job. */}
                <span className="rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-secondary">
                  {e.kind === "practice" ? t("kindPractice") : t("kindEmployment")}
                </span>
                {e.startedAt ? (
                  <span className="font-mono text-meta text-text-muted">
                    {e.startedAt}
                    {e.current ? ` — ${t("workCurrent")}` : e.endedAt ? ` — ${e.endedAt}` : ""}
                  </span>
                ) : null}
                {e.countryCode ? (
                  <span className="inline-flex items-center gap-1 font-mono text-meta text-text-muted">
                    <MapPin className="h-3 w-3" aria-hidden />
                    {e.countryCode}
                  </span>
                ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
        {workMilestonesView && workMilestonesHaveContent(workMilestonesView) ? (
          <WorkMilestones view={workMilestonesView} testId="person-work-milestones" />
        ) : null}
        {/* Said plainly, because it is true: this is the part the viewer is
            entitled to see, which is not the same as a complete history. */}
        <p className="inline-flex items-center gap-2 text-meta leading-relaxed text-text-muted">
          <NotebookPen className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {t("workScopeNote")}
        </p>
      </section>
      ) : null}

      {/* WHAT THIS ORGANIZATION IMPORTED ABOUT THEM. The page read no
          imported history at all (2026-09-20): the ONE evidence read, through
          the person's LINKED roster row, rendered with the shared evidence
          primitives. Nothing when there is none; said when it cannot be read. */}
      <PersonImportedHistory workerId={worker.id as string} locale={locale} />
    </div>
  );
}

async function RestrictedState({
  t,
}: {
  t: Awaited<ReturnType<typeof getTranslations<"people">>>;
}) {
  return (
    <div
      className="mx-auto flex w-full max-w-content flex-col gap-4"
      data-testid="person-restricted"
    >
      <PageTitle>{t("restrictedTitle")}</PageTitle>
      <p className="card-border p-4 text-sm leading-relaxed text-text-secondary">
        {t("restrictedBody")}
      </p>
    </div>
  );
}
