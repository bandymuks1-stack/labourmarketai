import type { ReactNode } from "react";
import { chipLinkClassName } from "@/components/ui/Chip";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Link } from "@/lib/i18n/navigation";
import { TrustInsightCard } from "@/components/intelligence/trust-insight-card";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { pageWorkspaceOf, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { moveSourceParam } from "@/lib/navigation/cross-surface-doors";
import { getCompanyDemandIntelligence } from "@/lib/intelligence/intelligence-read";
import { buildCompanyDemandTrustCard } from "@/lib/intelligence/trust-card-model";
import { openDemandIntakeAsCompanyAction } from "@/lib/company/demand-intake-navigation";
import { PROFESSION_SKILLS } from "@/lib/taxonomy/profession-skills";
import { getWorkforce } from "@/lib/workforce/workforce";
import { getEmployerWorkerAvailability } from "@/lib/planning/employer-availability";
import { MoveSimulation } from "@/components/app/move-simulation";
import { OpenWorkspaceButton } from "@/components/app/organization/open-workspace-button";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { workspaceResolvesEmployerCompany } from "@/lib/company/organization-authority";
import { WorkPlanSection } from "@/components/app/work-plan-section";
import { getRosterUtilisation } from "@/lib/planning/roster-utilisation";
import { getRosterCommitments } from "@/lib/planning/roster-commitments";
import { summariseRosterUtilisation } from "@/lib/workforce/utilisation";
import { getOrganizationToday } from "@/lib/planning/organization-today";
import { OrganizationTodayPanel } from "@/components/app/organization-today-panel";
import { TimeReality } from "@/components/app/work-world/primitives";
import {
  buildPlanningZoneView,
  planningActionEmptyState,
  type PlanningZoneEntry,
  type ZoneAction,
} from "@/lib/workforce/planning-zone-view";
import type { GapRiskLevel } from "@/lib/workforce/gap-timeline";
import { createUtcFormatter } from "@/lib/time/display";
import { parseIsoDay } from "@/lib/planning/planning-model";
import {
  buildRosterTimeline,
  groupTimelineByProject,
  mondayOf,
  shiftDay,
  type TimelineKind,
} from "@/lib/planning/roster-timeline-model";
import { playerInitials } from "@/lib/identity/player-identity";
import { PersonIdentityCard } from "@/components/app/identity/person-identity-card";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { PageTitle } from "@/components/app/premium/page-title";
import { StatusChip, type StatusChipVariant } from "@/components/app/status-chip";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { LAST_DATE } from "@/lib/time/last-date";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/planning", "workforcePlanning.title");


/** The timeline window: four weeks, moved by whole windows. */
const TIMELINE_DAYS = 28;
const TIMELINE_TONE: Record<TimelineKind, string> = {
  project: "bg-brand-blue/40 border-brand-blue/60",
  booking: "bg-brand-cyan/35 border-brand-cyan/60",
  trip: "bg-brand-violet/35 border-brand-violet/60",
  // CAL-8: a FORECAST — dashed, so a plan never reads as a fact.
  plan: "border-dashed bg-brand-blue/15 border-brand-blue/60",
  absence: "bg-state-amber/30 border-state-amber/60",
};

/**
 * Workforce planning zone (Labour Market OS P10) — ONE visual planning zone
 * INSIDE the company workspace (constitution §8: never a second dashboard).
 *
 * Server component over the P1–P4 composition: getWorkforce() →
 * requirements (stored human plan or deterministic suggestion) →
 * assessCapacity → buildGapTimeline → recommendActions — all shaped by the
 * pure view model (lib/workforce/planning-zone-view.ts) so this page only
 * renders.
 *
 * Surface doctrine (guard: lib/guards/labour-market-os-surface.test.ts):
 *  - vertical month-bucketed timeline (no horizontal scroll), capacity bars
 *    (pure CSS widths from design tokens), short numbers, skill chips,
 *    an accessible ok/tight/critical indicator (text + colour, never
 *    colour-only), and EXACTLY ONE primary CTA — the top recommendation,
 *    linking a real existing surface (or plain status when none exists);
 *  - the recommendation is VISIBLY a suggestion, never a command (owner
 *    directive 2026-07-13): the zone forces no workflow — equal-validity
 *    entry points (demand form, new project, candidates, network) sit
 *    beside it as quiet links, the empty state offers a CHOICE of starting
 *    points, and nothing is gated on "an earlier step";
 *  - honest degradation: per-source quiet notes for pending owner
 *    activations / read errors — optional notes, never blockers; no fake
 *    rows, no dead controls, no technical AI copy.
 */

export const dynamic = "force-dynamic";

const TEXT_LINK =
  "underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";
const CHIP_BASE =
  "inline-flex min-h-11 items-center rounded-md border px-3 py-1.5 font-mono text-meta uppercase tracking-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

/** Accessible risk tone — always paired with a text label. */
/** Capacity risk -> the one StatusChip pattern (word + shape). */
const RISK_VARIANT: Record<GapRiskLevel, StatusChipVariant> = {
  ok: "success",
  tight: "attention",
  critical: "danger",
};

const BAR_TONE: Record<GapRiskLevel, string> = {
  ok: "bg-state-success/70",
  tight: "bg-state-warning/70",
  critical: "bg-state-danger/70",
};

const PRIMARY_CTA_CLASS =
  "inline-flex min-h-10 w-fit items-center rounded-md border border-brand-blue bg-brand-blue/10 px-4 py-2 text-sm font-semibold text-brand-blue transition-colors hover:bg-brand-blue/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

export default async function CompanyWorkforcePlanningPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  /** `plan` — the work-plan actions' bounded return vocabulary (CAL-8).
   *  `move` — the project the move simulation starts from (a door from that
   *  project's team view, FN-11.3); the simulation takes it only from the
   *  list it reads for this viewer. */
  searchParams: Promise<{ from?: string; by?: string; plan?: string; move?: string | string[] }>;
}) {
  const { locale } = await params;
  const { from: rawFrom, by: rawBy, plan: planOutcome, move: rawMove } = await searchParams;
  const moveSource = moveSourceParam(rawMove);
  setRequestLocale(locale);
  // A `?org=` link naming another workspace: the switch (or "unavailable")
  // INSTEAD of the page, decided in this request before any read
  // (lib/navigation/workspace-link-gate.tsx). The role gate runs first except
  // for an organization the person governs (lib/auth/org-link-recovery.ts).
  const linkGate = await workspaceLinkGate("/dashboard/company/planning", searchParams, {
    roleGate: () => requireRoleOrRedirect(locale, "company"),
  });
  if (linkGate) return linkGate;
  await requireRoleOrRedirect(locale, "company");
  // In-page links keep the workspace this page rendered for: its `org`, else
  // the active organization of this request (rounds 7–8).
  const currentOrg = await pageWorkspaceOf(searchParams);

  const t = await getTranslations("workforcePlanning");
  // Skill chips show the locale label; a slug the catalogue does not name
  // stays as written (same lookup as the CV page).
  const tSkill = await getTranslations("skillNames");
  const skillLabel = (slug: string) =>
    tSkill.has(slug as never) ? tSkill(slug as never) : slug;

  const header = (
    <header className="flex flex-col gap-1">
      <p className="font-mono text-meta uppercase tracking-label text-text-muted">
        {t("eyebrow")}
      </p>
      <PageTitle>{t("title")}</PageTitle>
    </header>
  );

  const result = await getWorkforce();
  if (result.status === "not-authed") {
    return (
      <div
        className="flex flex-col gap-6"
        data-testid="workforce-planning-page"
      >
        {header}
        <p className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted">
          {t("notAuthed")}
        </p>
      </div>
    );
  }

  // The move simulation reads the ACTIVE organization workspace (the employer
  // resolver); this page's lists follow the person's own organizations, so in
  // the personal workspace they render while the simulation has nothing to
  // read. There it offers the existing membership-checked switch into each
  // organization the simulation can read once it is the active one.
  let moveSimulationSwitch: ReactNode = null;
  if (currentOrg === null) {
    // The employer resolver's own rule, not the wider "may open the workspace":
    // a `member`, an engagement-only manager and an organization without a
    // company are answered "no company" after the switch too, so they are not
    // offered (`workspaceResolvesEmployerCompany`).
    const readable = (await getWorkspaceContext()).workspaces.filter(workspaceResolvesEmployerCompany);
    if (readable.length > 0) {
      const tOpen = await getTranslations("companyWorkHistory.business.workspace");
      const tChat = await getTranslations("conversation.chat");
      // One organization is the one way on; several are equal choices, so
      // none of them is the primary action.
      const variant = readable.length === 1 ? "primary" : "quiet";
      moveSimulationSwitch = (
        <ul className="flex flex-wrap gap-2" data-testid="move-simulation-switch">
          {readable.map((o) => (
            <li key={o.id}>
              <OpenWorkspaceButton
                organizationId={o.id}
                variant={variant}
                label={tOpen("open", { name: o.name.trim() || tChat("workspaceUnnamed") })}
                pendingLabel={tOpen("opening")}
                errorLabel={tOpen("error")}
              />
            </li>
          ))}
        </ul>
      );
    }
  }

  // Without an organization workspace nothing is read, so the source a door
  // asked for (`?move=`) is not handed over and the simulation does not open
  // itself. It is keyed by the workspace: after the switch it is a new
  // simulation (no notice or list of the previous one) and takes the source.
  const moveSimulationKey = currentOrg ?? "personal";
  const moveSimulationSource = currentOrg ? moveSource : null;

  // ── Market context (Contextual Intelligence UI v1): the org's OWN 90-day
  //    demand aggregates as a trust card — full trust report (derived
  //    confidence, freshness, limitations, timeline) when data exists, an
  //    honest unavailable state (why / requirement / disabled sources /
  //    after activation) otherwise. Never a fabricated number (§18).
  const demandIntel = await getCompanyDemandIntelligence();
  // W12 employer projection — approved unavailability for the workers this
  // caller manages. Degrades to nothing rather than blocking the page.
  const availability = await getEmployerWorkerAvailability();
  // Organization Today (V8 GAP 2) — the morning facts, composed here and
  // passed down pre-derived. not-authed/error renders NOTHING: an absent
  // panel must not impersonate "all clear".
  const organizationToday = await getOrganizationToday();
  const demandTrustCard = buildCompanyDemandTrustCard(
    demandIntel.kind === "ok"
      ? {
          demandAggregates: demandIntel.demandAggregates,
          windowStart: demandIntel.windowStart,
          windowEnd: demandIntel.windowEnd,
        }
      : null,
    Date.now(),
  );
  const intelContextCard = (
    <TrustInsightCard card={demandTrustCard} locale={locale} linkToWorkspace />
  );

  // CAL-9 — how much of the next four weeks the roster is already spoken
  // for. Same two authorized reads as the availability projection above, over
  // a window instead of at a moment; no new store and no invented working
  // pattern. The DENOMINATOR is calendar days and travels with the number.
  const rosterWorkerIds = result.workers.map((w) => w.workerId);
  const utilisation = await getRosterUtilisation(rosterWorkerIds);
  // Who is committed WHERE, by date — the same authorized commitment read
  // the ratio above sums, laid out per person (2026-09-19: the last core
  // planning question a real employer still answered in a spreadsheet).
  const commitments = await getRosterCommitments(rosterWorkerIds);
  const utilisationSummary =
    utilisation.status === "ok"
      ? summariseRosterUtilisation(utilisation.rows, utilisation.window.days)
      : null;

  const view = buildPlanningZoneView({
    entries: result.entries,
    plans: result.plans,
    workers: result.workers,
    assignments: result.assignments,
    brigades: result.brigades,
    sources: result.sources,
    catalog: {
      professions: Object.keys(PROFESSION_SKILLS),
      professionSkills: PROFESSION_SKILLS,
    },
  });

  const monthFmt = createUtcFormatter(locale, {
    month: "long",
    year: "numeric",
  });
  const dayFmt = createUtcFormatter(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  /* Who-is-where date column. Explicit branches: a dated range, a single
     day, an open-ended start, or "no dates" — never a date invented for a
     source that recorded none. */
  const formatCommitmentWhen = (startDate: string | null, endDate: string | null): string => {
    // An unparseable ISO day prints as itself — never as an empty column.
    const dd = (iso: string) => dayFmt(iso) ?? iso;
    if (startDate && endDate) {
      return endDate === startDate ? dd(startDate) : `${dd(startDate)} – ${dd(endDate)}`;
    }
    if (startDate) return t("committedWhere.openEnded", { start: dd(startDate) });
    return t("committedWhere.noDates");
  };
  const fmtMonth = (monthIso: string) => monthFmt(`${monthIso}-01`) ?? "";
  const fmtDay = (dayIso: string) => dayFmt(dayIso) ?? "";

  /** A person's page and a project's page, in the page's own workspace. */
  const personHref = (workerId: string) =>
    keepWorkspaceParam(`/dashboard/people/${workerId}` as "/dashboard", currentOrg);
  const projectHref = (projectId: string) =>
    keepWorkspaceParam(`/dashboard/projects/${projectId}` as "/dashboard", currentOrg);

  /** THE one primary CTA of the zone (guard-pinned single testid). Renders a
   *  real Link, the audited demand-intake server action, or nothing. */
  function PrimaryCta({
    label,
    target,
  }: {
    label: string;
    target: ZoneAction["target"] | { kind: "demand-intake" };
  }) {
    const testid = "planning-zone-primary-cta";
    if (target.kind === "route") {
      return (
        <Link
          href={keepWorkspaceParam(target.href as "/dashboard", currentOrg)}
          data-testid={testid}
          className={PRIMARY_CTA_CLASS}
        >
          {label} →
        </Link>
      );
    }
    if (target.kind === "demand-intake") {
      return (
        <form action={openDemandIntakeAsCompanyAction.bind(null, locale)}>
          <button
            type="submit"
            data-testid={testid}
            className={PRIMARY_CTA_CLASS}
          >
            {label} →
          </button>
        </form>
      );
    }
    // No existing surface performs this — the step as plain status, no
    // button-like element without an action (constitution §8).
    return (
      <p data-testid={testid} className="text-sm text-text-secondary">
        {label}
      </p>
    );
  }

  function CapacityBar({
    pct,
    riskLevel,
    label,
  }: {
    pct: number;
    riskLevel: GapRiskLevel;
    label: string;
  }) {
    return (
      <div
        role="img"
        aria-label={label}
        className="h-2 w-full overflow-hidden rounded-full bg-ink-700"
      >
        <div
          className={`h-full rounded-full ${BAR_TONE[riskLevel]}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    );
  }

  /** Equal-validity starting points (owner directive: multiple entry
   *  points, suggestions not coercion). Every target is a REAL existing
   *  surface; the demand form opens through the audited server action. */
  function EntryChoices() {
    const linkClass =
      "inline-flex min-h-11 items-center rounded-md border border-ink-500 px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
    const links: { key: string; href: string }[] = [
      { key: "project", href: keepWorkspaceParam("/dashboard/company/projects/new", currentOrg) },
      { key: "candidates", href: "/dashboard/candidates" },
      { key: "network", href: "/dashboard/network" },
    ];
    return (
      <div
        className="flex flex-wrap gap-2"
        data-testid="planning-zone-entry-choices"
      >
        <form action={openDemandIntakeAsCompanyAction.bind(null, locale)}>
          <button type="submit" className={linkClass}>
            {t("entries.demand")}
          </button>
        </form>
        {links.map((l) => (
          <Link
            key={l.key}
            href={l.href as "/dashboard"}
            className={linkClass}
            data-testid={`planning-zone-entry-choice-${l.key}`}
          >
            {t(`entries.${l.key}`)}
          </Link>
        ))}
      </div>
    );
  }

  function RiskChip({ level }: { level: GapRiskLevel }) {
    return <StatusChip variant={RISK_VARIANT[level]}>{t(`risk.level.${level}`)}</StatusChip>;
  }

  function EntryRow({ entry }: { entry: PlanningZoneEntry }) {
    const body = (
      <>
        <span className="flex flex-wrap items-center gap-2">
          <span className="inline-flex shrink-0 items-center rounded-full border border-ink-500 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted">
            {t(`timeline.source.${entry.source}`)}
          </span>
          <span className="min-w-0 break-words text-sm font-semibold text-text-primary">
            {entry.title ?? t("timeline.untitled")}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          {entry.startDate ? (
            <span>
              {fmtDay(entry.startDate)}
              {entry.endDate && entry.endDate !== entry.startDate
                ? ` – ${fmtDay(entry.endDate)}`
                : ""}
            </span>
          ) : (
            <span>{t("timeline.undated")}</span>
          )}
          {entry.requiredHeadcount > 0 ? (
            <span className="tabular-nums">
              {t("timeline.requiredShort", { count: entry.requiredHeadcount })}
              {" · "}
              {t("timeline.coveredShort", { count: entry.coveredHeadcount })}
            </span>
          ) : null}
        </span>
      </>
    );
    const rowClass =
      "flex flex-col gap-1 rounded-md border border-ink-500 bg-ink-800/30 px-4 py-3";
    return (
      <li>
        {entry.href ? (
          <Link
            href={keepWorkspaceParam(entry.href as "/dashboard", currentOrg)}
            data-testid={`planning-zone-entry-${entry.id}`}
            className={`${rowClass} transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue`}
          >
            {body}
          </Link>
        ) : (
          <div
            data-testid={`planning-zone-entry-${entry.id}`}
            className={rowClass}
          >
            {body}
          </div>
        )}
      </li>
    );
  }

  /* ---------------- empty state ---------------- */

  /* ── WHO IS UNAVAILABLE (W12 employer projection) ────────────────────
     The gap this closes: an employer could staff days a worker had approved
     leave for and nothing said so — the only employer-side absence read
     filters status='requested', an approval queue rather than a schedule.

     Minimum necessary, by owner decision: WHO and WHEN, never WHY. The reason
     and the absence type are not fetched at all (see
     lib/planning/employer-availability.ts) — not fetched-and-hidden. Rows are
     filtered by `worker_absences` RLS via caller_manages_worker, so an
     unrelated organisation receives nothing from the database.

     Built BEFORE the empty-state early return and rendered in both branches:
     an employer with no demand entered yet is exactly the one about to
     schedule somebody, and the first version of this shipped unreachable for
     them. */
  /* CAL-9 — the roster's committed share of the window.
     Three populations, always separately: measured, floor-only (something
     real could not be placed on a calendar) and unreadable. A percentage is
     shown ONLY when every worker was measured, because a roster percentage is
     the number people quote without reading the footnote. The denominator is
     named on the line itself — this product records no contracted hours, so
     "18 of 30 days" is measurable and "60% FTE" would be invented. */
  const utilisationSection =
    utilisationSummary && utilisationSummary.workers > 0 ? (
      <section
        className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/30 p-4"
        data-testid="roster-utilisation"
      >
        <h2 className="font-display text-base font-semibold text-text-primary">
          {t("utilisation.title")}
        </h2>
        {utilisationSummary.committedWorkerDays !== null &&
        utilisationSummary.countedWorkerDays !== null ? (
          <a
            href="#roster-commitments"
            className={`inline-flex min-h-11 w-fit items-center text-sm text-text-secondary ${TEXT_LINK}`}
            data-testid="roster-utilisation-days"
          >
            {t("utilisation.committedDays", {
              committed: utilisationSummary.committedWorkerDays,
              counted: utilisationSummary.countedWorkerDays,
              workers: utilisationSummary.measured + utilisationSummary.partial,
              days: utilisationSummary.windowDays,
            })}
          </a>
        ) : (
          <p className="text-sm text-text-muted" data-testid="roster-utilisation-uncounted">
            {t("utilisation.noneCounted")}
          </p>
        )}
        {utilisationSummary.partial > 0 ? (
          <p className="text-meta text-text-muted" data-testid="roster-utilisation-partial">
            {t("utilisation.partial", { count: utilisationSummary.partial })}
          </p>
        ) : null}
        {utilisationSummary.unknown > 0 ? (
          <p className="text-meta text-text-muted" data-testid="roster-utilisation-unknown">
            {t("utilisation.unknown", { count: utilisationSummary.unknown })}
          </p>
        ) : null}
      </section>
    ) : null;

  /* Who is committed where — per person, per date. Only the records the
     calendar and the capacity answer already use (project assignments,
     accepted bookings, approved trips). Undated work is named as undated;
     a person with nothing on record is counted, never called free. */
  const commitmentsSection =
    rosterWorkerIds.length === 0 ? null : commitments.status !== "ok" ? (
      <section
        className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/30 p-4"
        data-testid="roster-commitments-unavailable"
      >
        <h2 className="font-display text-base font-semibold text-text-primary">
          {t("committedWhere.title")}
        </h2>
        <p className="text-sm text-text-muted">{t("committedWhere.unavailable")}</p>
      </section>
    ) : (
      <section
        id="roster-commitments"
        className="flex scroll-mt-20 flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/30 p-4"
        data-testid="roster-commitments"
      >
        <h2 className="font-display text-base font-semibold text-text-primary">
          {t("committedWhere.title")}
        </h2>
        {commitments.rows.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {commitments.rows.map((row) => (
              <li
                key={row.workerId}
                className="flex flex-col gap-1 rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2"
                data-testid={`roster-commitment-${row.workerId}`}
              >
                <Link
                  href={personHref(row.workerId)}
                  className={`inline-flex min-h-11 w-fit items-center text-sm font-semibold text-text-primary ${TEXT_LINK}`}
                >
                  {row.workerName ?? t("availability.unnamedWorker")}
                </Link>
                <ul className="flex flex-col gap-1">
                  {row.commitments.map((c) => (
                    <li
                      key={`${c.kind}:${c.sourceId}`}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1"
                    >
                      <span className="font-mono text-meta uppercase tracking-label text-text-secondary">
                        {t(`committedWhere.kind.${c.kind}`)}
                      </span>
                      {c.kind === "project" ? (
                        <Link
                          href={projectHref(c.sourceId)}
                          className={`inline-flex min-h-11 items-center text-sm text-text-primary ${TEXT_LINK}`}
                          data-testid="roster-commitment-project"
                        >
                          {c.label ?? t("committedWhere.untitled")}
                        </Link>
                      ) : (
                        <span className="text-sm text-text-primary">
                          {c.label ?? t("committedWhere.untitled")}
                        </span>
                      )}
                      <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                        {formatCommitmentWhen(c.startDate, c.endDate)}
                      </span>
                      {/* Two committed rows on one day — the calendar's own
                          conflict token. A warning, never a prohibition
                          (SEP-2): both rows stay, nothing is hidden. */}
                      {c.conflict ? (
                        <TimeReality
                          kind="conflict"
                          label={t("committedWhere.conflict")}
                        />
                      ) : null}
                    </li>
                  ))}
                  {row.undatedProjects.map((u) => (
                    <li
                      key={`undated:${u.projectId}`}
                      className="text-meta text-text-muted"
                      data-testid="roster-commitment-undated"
                    >
                      <Link
                        href={projectHref(u.projectId)}
                        className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}
                      >
                        {t("committedWhere.undated", {
                          label: u.label ?? t("committedWhere.untitled"),
                        })}
                      </Link>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        ) : null}
        {commitments.rows.some((row) => row.overlaps > 0) ? (
          <p className="text-meta text-text-muted" data-testid="roster-commitments-conflict-note">
            {t("committedWhere.conflictNote")}
          </p>
        ) : null}
        {commitments.withoutCommitment > 0 ? (
          <p className="text-meta text-text-muted" data-testid="roster-commitments-without">
            {t("committedWhere.withoutCommitment", { count: commitments.withoutCommitment })}
          </p>
        ) : null}
      </section>
    );

  /* WHO IS WHERE, WHEN — the same commitments and approved absences laid out
     per person on one shared day axis. Busy / away / overlapping read at a
     glance; an empty stretch is "nothing on record", never "free". The window
     moves by whole four-week steps or jumps to any date (?from=). */
  const todayIso = (await viewerWorkToday()).todayIso;
  const timelineFrom = mondayOf(parseIsoDay(rawFrom) ?? todayIso);
  // Same data, two readings: by person (default) or by project.
  const byProject = rawBy === "project";
  const timelineHref = (from: string, by: "person" | "project" = byProject ? "project" : "person") => {
    const qs = new URLSearchParams();
    if (from !== mondayOf(todayIso)) qs.set("from", from);
    if (by === "project") qs.set("by", "project");
    const s = qs.toString();
    return keepWorkspaceParam((s ? `/dashboard/company/planning?${s}` : "/dashboard/company/planning") as "/dashboard", currentOrg);
  };
  const timeline =
    commitments.status === "ok" && rosterWorkerIds.length > 0
      ? buildRosterTimeline({
          rows: commitments.rows,
          absences:
            availability.status === "ok"
              ? availability.unavailability.map((u) => ({
                  workerId: u.workerId,
                  workerName: u.workerName,
                  sourceId: u.item.id,
                  startDate: u.item.startDate,
                  endDate: u.item.endDate,
                }))
              : [],
          from: timelineFrom,
          days: TIMELINE_DAYS,
          today: todayIso,
        })
      : null;
  const NAV_CHIP_BASE =
    "inline-flex min-h-11 items-center rounded-md border px-3 py-1.5 font-mono text-meta uppercase tracking-label transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
  const NAV_CHIP = `${NAV_CHIP_BASE} border-ink-500 text-text-secondary`;
  const tickFmt = createUtcFormatter(locale, { day: "numeric", month: "short" });
  const timelineSection =
    timeline && timeline.people.length > 0 ? (
      <section
        id="roster-timeline"
        className="flex scroll-mt-20 flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/30 p-4"
        data-testid="roster-timeline"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-display text-base font-semibold text-text-primary">
            {t("committedWhere.title")}
          </h2>
          <nav className="flex items-center gap-2" data-testid="roster-timeline-by">
            <Link
              href={timelineHref(timeline.from, "person")}
              aria-current={byProject ? undefined : "true"}
              className={chipLinkClassName(!byProject)}
            >
              {t("rosterTimeline.byPerson")}
            </Link>
            <Link
              href={timelineHref(timeline.from, "project")}
              aria-current={byProject ? "true" : undefined}
              data-testid="roster-timeline-by-project"
              className={chipLinkClassName(byProject)}
            >
              {t("rosterTimeline.byProject")}
            </Link>
          </nav>
          <Link
            href={timelineHref(shiftDay(timeline.from, -TIMELINE_DAYS))}
            aria-label={t("rosterTimeline.prev")}
            data-testid="roster-timeline-prev"
            className={NAV_CHIP}
          >
            ←
          </Link>
          <Link
            href={timelineHref(mondayOf(todayIso))}
            data-testid="roster-timeline-today"
            className={NAV_CHIP}
          >
            {t("rosterTimeline.today")}
          </Link>
          <Link
            href={timelineHref(shiftDay(timeline.from, TIMELINE_DAYS))}
            aria-label={t("rosterTimeline.next")}
            data-testid="roster-timeline-next"
            className={NAV_CHIP}
          >
            →
          </Link>
          <form
            action={`/${locale}/dashboard/company/planning`}
            method="get"
            className="flex items-center gap-2"
            data-testid="roster-timeline-jump"
          >
            {byProject ? <input type="hidden" name="by" value="project" /> : null}
            {/* A GET form: its `org` travels as a field (round 7). */}
            {currentOrg ? <input type="hidden" name="org" value={currentOrg} /> : null}
            <label className="sr-only" htmlFor="roster-timeline-date">
              {t("rosterTimeline.dateLabel")}
            </label>
            <input
              id="roster-timeline-date"
              type="date"
              name="from"
              defaultValue={timeline.from}
              max={LAST_DATE}
              className="min-h-11 rounded-md border border-ink-500 bg-ink-800/40 px-2 py-1.5 text-xs text-text-primary"
            />
            <button type="submit" className={NAV_CHIP}>
              {t("rosterTimeline.go")}
            </button>
          </form>
        </div>
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {fmtDay(timeline.from)} – {fmtDay(timeline.to)}
        </p>
        <div className="overflow-x-auto">
          <div className="flex min-w-[34rem] flex-col gap-1">
            <div className="flex">
              <div className="w-36 shrink-0 sm:w-48" />
              <div className="relative h-5 flex-1">
                {timeline.ticks.map((tick) => (
                  <span
                    key={tick.day}
                    className="absolute top-0 font-mono text-meta text-text-muted"
                    style={{ left: `${tick.leftPct}%` }}
                  >
                    {tickFmt(tick.day) ?? tick.day}
                  </span>
                ))}
              </div>
            </div>
            {byProject
              ? groupTimelineByProject(timeline).map((row) => (
                  <div
                    key={row.projectId}
                    className="flex items-center"
                    data-testid={`roster-timeline-project-${row.projectId}`}
                  >
                    <div className="w-36 shrink-0 break-words pr-2 text-xs font-semibold text-text-primary sm:w-48">
                      <Link
                        href={projectHref(row.projectId)}
                        className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}
                      >
                        {row.label ?? t("committedWhere.untitled")}
                      </Link>
                    </div>
                    <div
                      className="relative flex-1 rounded-md border border-ink-600 bg-ink-900/40"
                      style={{ height: `${Math.max(1, row.bars.length) * 1.75 + 0.25}rem` }}
                    >
                      {timeline.todayPct !== null ? (
                        <span
                          aria-hidden
                          className="absolute inset-y-0 w-px bg-brand-blue/60"
                          style={{ left: `${timeline.todayPct}%` }}
                        />
                      ) : null}
                      {row.bars.map((b, i) => (
                        <Link
                          key={b.key}
                          href={personHref(b.workerId)}
                          title={`${b.name ?? t("availability.unnamedWorker")} · ${formatCommitmentWhen(b.startDate, b.endDate)}`}
                          data-testid={`roster-timeline-project-bar-${b.key}`}
                          data-conflict={b.conflict ? "true" : undefined}
                          className={`absolute flex h-6 items-center overflow-hidden rounded border px-1 text-meta text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan ${TIMELINE_TONE.project} ${b.conflict ? "ring-2 ring-state-danger" : ""}`}
                          style={{
                            left: `${b.leftPct}%`,
                            width: `${b.widthPct}%`,
                            top: `${i * 1.75 + 0.25}rem`,
                          }}
                        >
                          <span className="truncate">{b.name ?? t("availability.unnamedWorker")}</span>
                        </Link>
                      ))}
                    </div>
                  </div>
                ))
              : null}
            {byProject
              ? null
              : timeline.people.map((p) => (
              <div
                key={p.workerId}
                className="flex items-center"
                data-testid={`roster-timeline-row-${p.workerId}`}
              >
                <div className="w-36 shrink-0 pr-2 sm:w-48">
                  {/* The one shared professional identity, at row density. */}
                  <PersonIdentityCard
                    variant="roster-person"
                    density="compact"
                    testid={`roster-timeline-identity-${p.workerId}`}
                    name={p.name ?? t("availability.unnamedWorker")}
                    nameHref={personHref(p.workerId)}
                    initials={playerInitials(p.name ?? "?")}
                    professions={[]}
                    meta={[]}
                  />
                </div>
                <div className="relative h-9 flex-1 rounded-md border border-ink-600 bg-ink-900/40">
                  {timeline.todayPct !== null ? (
                    <span
                      aria-hidden
                      className="absolute inset-y-0 w-px bg-brand-blue/60"
                      style={{ left: `${timeline.todayPct}%` }}
                    />
                  ) : null}
                  {p.bars.map((b, i) => (
                    <Link
                      key={b.key}
                      href={b.kind === "project" ? projectHref(b.key.slice("project:".length)) : personHref(p.workerId)}
                      title={`${b.kind === "absence" ? t("rosterTimeline.away") : (b.label ?? t("committedWhere.untitled"))} · ${formatCommitmentWhen(b.startDate, b.endDate)}`}
                      data-testid={`roster-timeline-bar-${b.key}`}
                      data-conflict={b.conflict ? "true" : undefined}
                      className={`absolute flex items-center overflow-hidden rounded border px-1 text-meta text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan ${TIMELINE_TONE[b.kind]} ${b.conflict ? "ring-2 ring-state-danger" : ""}`}
                      style={{
                        left: `${b.leftPct}%`,
                        width: `${b.widthPct}%`,
                        top: i % 2 === 0 ? "2px" : "auto",
                        bottom: i % 2 === 0 ? "auto" : "2px",
                        height: "calc(50% - 3px)",
                      }}
                    >
                      <span className="truncate">
                        {b.kind === "absence" ? t("rosterTimeline.away") : (b.label ?? t(`committedWhere.kind.${b.kind}`))}
                      </span>
                    </Link>
                  ))}
                  {p.bars.length === 0 ? (
                    <span className="absolute inset-0 flex items-center px-2 text-meta text-text-muted">
                      {t("rosterTimeline.nothing")}
                      {p.outsideWindow > 0 ? ` · ${t("rosterTimeline.outside", { count: p.outsideWindow })}` : ""}
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
        {timeline.people.some((p) => p.bars.some((b) => b.conflict)) ? (
          <p className="text-meta text-state-danger" data-testid="roster-timeline-conflict-note">
            {t("committedWhere.conflictNote")}
          </p>
        ) : null}
      </section>
    ) : null;

  const availabilitySection =
    availability.status === "ok" && availability.unavailability.length > 0 ? (
      <section
        className="flex flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/30 p-4"
        data-testid="employer-availability"
      >
        <h2 className="font-display text-base font-semibold text-text-primary">
          {t("availability.title")}
        </h2>
        <p className="text-meta text-text-muted">{t("availability.intro")}</p>
        <ul className="flex flex-col gap-2">
          {availability.unavailability.map((u) => (
            <li
              key={u.item.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-ink-600 bg-ink-800/30 px-3 py-2"
              data-testid={`employer-unavailable-${u.workerId}`}
            >
              <Link
                href={personHref(u.workerId)}
                className={`inline-flex min-h-11 items-center text-sm font-semibold text-text-primary ${TEXT_LINK}`}
              >
                {u.workerName ?? t("availability.unnamedWorker")}
              </Link>
              <span className="font-mono text-meta uppercase tracking-label text-text-secondary">
                {t("availability.unavailable")}
              </span>
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                {u.item.startDate ? dayFmt(u.item.startDate) : ""}
                {u.item.endDate && u.item.endDate !== u.item.startDate
                  ? ` – ${dayFmt(u.item.endDate)}`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>
    ) : null;

  if (view.isEmpty) {
    // Calm empty state with a CHOICE of starting points (owner directive:
    // no single funnel) — every option is an equal, real entry action.
    return (
      <div
        className="flex flex-col gap-6"
        data-testid="workforce-planning-page"
      >
        {header}
        {/* The morning facts stand at the top of the zone in BOTH branches —
            the manager with no demand entered still starts the day here. */}
        <OrganizationTodayPanel state={organizationToday} workspaceId={currentOrg} />
        <Notes notes={view.notes} />
        {/* Unavailability is independent of whether any demand has been
            entered — an employer with an empty planning zone is precisely the
            one about to schedule someone. */}
        {utilisationSection}
        {timelineSection}
        {commitmentsSection}
        <MoveSimulation key={moveSimulationKey} workspaceId={currentOrg} initialFromId={moveSimulationSource} switchWorkspace={moveSimulationSwitch} />
        {availabilitySection}
        <WorkPlanSection locale={locale} outcome={planOutcome} />
        <div
          className="flex flex-col gap-3 rounded-md border border-dashed border-ink-500 p-5"
          data-testid="planning-zone-empty"
        >
          <p className="text-sm text-text-secondary">{t("empty")}</p>
          <p className="text-xs font-semibold text-text-primary">
            {t("entries.chooseTitle")}
          </p>
          <EntryChoices />
        </div>
      </div>
    );
  }

  /* ---------------- populated zone ---------------- */

  const hoursShort =
    view.totals.shortfallHours !== null && view.totals.shortfallHours > 0
      ? view.totals.shortfallHours
      : null;

  return (
    <div className="flex flex-col gap-6" data-testid="workforce-planning-page">
      {header}

      {/* Organization Today (V8 GAP 2) — facts first, then the plan. */}
      <OrganizationTodayPanel state={organizationToday} workspaceId={currentOrg} />

      <Notes notes={view.notes} />

      {utilisationSection}
      {timelineSection}
      {commitmentsSection}
      <MoveSimulation key={moveSimulationKey} workspaceId={currentOrg} initialFromId={moveSimulationSource} switchWorkspace={moveSimulationSwitch} />
      {availabilitySection}
      <WorkPlanSection locale={locale} outcome={planOutcome} />

      {/* Capacity summary — short numbers + one bar, never a text wall. */}
      <section
        className="flex flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/30 p-4"
        data-testid="planning-zone-summary"
      >
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <a
            href="#planning-zone-timeline"
            className={`flex min-h-11 items-baseline gap-2 ${TEXT_LINK}`}
            data-testid="planning-zone-required"
          >
            <span className="font-display text-2xl font-bold tabular-nums text-text-primary">
              {view.totals.requiredHeadcount}
            </span>
            <span className="text-xs text-text-muted">
              {t("summary.required")}
            </span>
          </a>
          <a
            href="#planning-zone-timeline"
            className={`flex min-h-11 items-baseline gap-2 ${TEXT_LINK}`}
            data-testid="planning-zone-available"
          >
            <span className="font-display text-2xl font-bold tabular-nums text-text-primary">
              {view.totals.coveredHeadcount}
            </span>
            <span className="text-xs text-text-muted">
              {t("summary.available")}
            </span>
          </a>
          {view.totals.shortfall > 0 ? (
            <a
              href="#planning-zone-timeline"
              className="inline-flex min-h-11 items-center underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan font-mono text-meta uppercase tracking-label text-state-danger"
              data-testid="planning-zone-shortfall"
            >
              {t("summary.shortPeople", { count: view.totals.shortfall })}
              {hoursShort !== null
                ? ` · ${t("summary.shortHours", { count: hoursShort })}`
                : ""}
            </a>
          ) : (
            <span className="font-mono text-meta uppercase tracking-label text-state-success">
              {t("summary.coveredAll")}
            </span>
          )}
          {view.totals.unknownCapacityWorkers > 0 ? (
            <span
              className="font-mono text-meta uppercase tracking-label text-text-muted"
              data-testid="planning-zone-unknown-capacity"
            >
              {t("summary.unknownCapacity", {
                count: view.totals.unknownCapacityWorkers,
              })}
            </span>
          ) : null}
        </div>
        {/* Headcount provenance — the user's number is shown as the user's,
            a system placeholder as a labelled suggestion, confirmed as
            confirmed. Never merged into one anonymous figure. */}
        {view.totals.userEnteredHeadcount !== null ||
        view.totals.systemSuggestedHeadcount !== null ||
        view.totals.confirmedRequiredHeadcount !== null ? (
          <div
            className="flex flex-wrap gap-x-4 gap-y-1 text-meta text-text-muted"
            data-testid="planning-zone-headcount-provenance"
          >
            {view.totals.userEnteredHeadcount !== null ? (
              <span>
                {t("summary.userEntered", {
                  count: view.totals.userEnteredHeadcount,
                })}
              </span>
            ) : null}
            {view.totals.systemSuggestedHeadcount !== null ? (
              <span>
                {t("summary.systemSuggested", {
                  count: view.totals.systemSuggestedHeadcount,
                })}
              </span>
            ) : null}
            {view.totals.confirmedRequiredHeadcount !== null ? (
              <span>
                {t("summary.confirmedRequired", {
                  count: view.totals.confirmedRequiredHeadcount,
                })}
              </span>
            ) : null}
          </div>
        ) : null}
        {/* No demand, no percentage: with nothing required a bar can only say
            "100% covered", which is a claim about a need nobody stated. */}
        {view.totals.requiredHeadcount > 0 ? (
          <CapacityBar
            pct={view.totals.coveragePct}
            riskLevel={view.risk.level}
            label={`${t("summary.capacityLabel")}: ${view.totals.coveragePct}%`}
          />
        ) : null}
        {/* Risk date — text label + tone, never colour-only. Severity and
            date come from the proven shortfall only; with no proven risk
            but unknown capacity, the summary's unknown line is the answer
            and no all-clear is shown (SEP-7). */}
        {view.risk.riskDate || view.totals.unknownCapacityWorkers === 0 ? (
          <p
            className="flex flex-wrap items-center gap-2 text-sm text-text-secondary"
            data-testid="planning-zone-risk"
          >
            <RiskChip level={view.risk.level} />
            <span>
              {view.risk.riskDate
                ? t("risk.onDate", { date: fmtDay(view.risk.riskDate) })
                : t("risk.none")}
            </span>
          </p>
        ) : null}
      </section>

      {intelContextCard}

      {/* Skill gaps — chips, capped short. */}
      {view.missingSkills.length > 0 ? (
        <section
          className="flex flex-col gap-2"
          data-testid="planning-zone-skills"
        >
          <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
            {t("skills.title")}
          </h2>
          <div className="flex flex-wrap gap-2">
            {view.missingSkills.slice(0, 12).map((skill) => (
              <span
                key={skill}
                className={`${CHIP_BASE} border-state-warning/50 text-text-primary`}
              >
                {skillLabel(skill)}
              </span>
            ))}
            {view.missingSkills.length > 12 ? (
              <span className={`${CHIP_BASE} border-ink-500 text-text-muted`}>
                +{view.missingSkills.length - 12}
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Skills whose coverage could not be determined — unknown, never
          shown as missing (SEP-7). */}
      {view.unknownSkills.length > 0 ? (
        <section
          className="flex flex-col gap-2"
          data-testid="planning-zone-skills-unknown"
        >
          <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
            {t("skills.unknownTitle")}
          </h2>
          <div className="flex flex-wrap gap-2">
            {view.unknownSkills.slice(0, 12).map((skill) => (
              <span
                key={skill}
                className={`${CHIP_BASE} border-ink-500 text-text-muted`}
              >
                {skillLabel(skill)}
              </span>
            ))}
            {view.unknownSkills.length > 12 ? (
              <span className={`${CHIP_BASE} border-ink-500 text-text-muted`}>
                +{view.unknownSkills.length - 12}
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Recommendation — VISIBLY a suggestion (owner directive), never a
          command. The TOP recommendation is the ONE primary CTA; further
          recommendations are a quiet text list, and the equal-validity
          starting points below stay available regardless. */}
      <section
        className="flex flex-col gap-2"
        data-testid="planning-zone-action"
      >
        <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
          {t("action.title")}
        </h2>
        {view.primaryAction ? (
          <>
            <PrimaryCta
              label={t(`action.kind.${view.primaryAction.type}`)}
              target={view.primaryAction.target}
            />
            {view.primaryAction.entryTitle ? (
              <p className="text-xs text-text-muted">{view.primaryAction.entryTitle}</p>
            ) : null}
            {/* "TRY THESE DATES" — the other half of an alternative. The crew
                half has always been here (the CTA and the list above); the
                timeline knew when capacity was short and nothing said when it
                would not be. These are buckets the timeline ALREADY computed
                in which nothing is short — a filter over present readings, so
                it is a suggestion and never a forecast or a stored promise
                (SEP-1). Nothing renders when no window in the horizon is
                clear: offering the least-bad one is advice to walk into a
                known shortfall. */}
            {view.alternativeWindows.length > 0 ? (
              <div className="flex flex-col gap-1 pt-1" data-testid="planning-zone-alternative-windows">
                <p className="text-meta uppercase tracking-label text-text-muted">
                  {t("action.altWindowsTitle")}
                </p>
                <ul className="flex flex-col gap-0.5 text-xs text-text-secondary">
                  {view.alternativeWindows.map((w) => (
                    <li key={w.bucketStart} data-testid="planning-zone-alternative-window">
                      <Link
                        href={`${timelineHref(w.bucketStart)}#roster-timeline` as "/dashboard"}
                        className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}
                      >
                        {fmtDay(w.bucketStart)} — {fmtDay(w.bucketEnd)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {view.secondaryActions.length > 0 ? (
              <div className="flex flex-col gap-1 pt-1">
                <p className="text-meta uppercase tracking-label text-text-muted">
                  {t("action.secondaryTitle")}
                </p>
                <ul
                  className="flex flex-col gap-0.5 text-xs text-text-secondary"
                  data-testid="planning-zone-secondary-actions"
                >
                  {view.secondaryActions.map((a) => (
                    <li key={`${a.type}-${a.entryId}`}>
                      {a.target.kind === "route" ? (
                        <Link
                          href={keepWorkspaceParam(a.target.href as "/dashboard", currentOrg)}
                          className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}
                        >
                          {t(`action.kind.${a.type}`)}
                        </Link>
                      ) : (
                        t(`action.kind.${a.type}`)
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : planningActionEmptyState(view) === "none" ? (
          <p className="text-sm text-text-secondary">{t("action.none")}</p>
        ) : null}
        {/* Unknown capacity with no recommendation: the summary above already
            says so; no all-clear here and no repeat (decision 0032). */}
        {/* Other legitimate starting points — always available, no gating. */}
        <div className="flex flex-col gap-1 pt-2">
          <p className="text-meta uppercase tracking-label text-text-muted">
            {t("entries.title")}
          </p>
          <EntryChoices />
        </div>
      </section>

      {/* Upcoming work — vertical month-bucketed timeline. */}
      <section
        id="planning-zone-timeline"
        className="flex scroll-mt-20 flex-col gap-4"
        data-testid="planning-zone-timeline"
      >
        <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
          {t("timeline.title")}
        </h2>
        {view.months.map((m) => (
          <div key={m.monthIso} className="flex flex-col gap-2">
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold capitalize text-text-primary">
              {fmtMonth(m.monthIso)}
              {m.shortfall > 0 && m.riskLevel !== "ok" ? (
                <RiskChip level={m.riskLevel} />
              ) : null}
            </h3>
            {m.requiredHeadcount > 0 ? (
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <CapacityBar
                    pct={m.coveragePct}
                    riskLevel={m.riskLevel}
                    label={`${t("summary.capacityLabel")}: ${m.coveragePct}%`}
                  />
                </div>
                <span className="shrink-0 font-mono text-meta uppercase tracking-label tabular-nums text-text-muted">
                  {m.coveredHeadcount}/{m.requiredHeadcount}
                </span>
              </div>
            ) : null}
            <ul className="flex flex-col gap-2">
              {m.entries.map((e) => (
                <EntryRow key={e.id} entry={e} />
              ))}
            </ul>
          </div>
        ))}
        {view.undated.length > 0 ? (
          <div
            className="flex flex-col gap-2"
            data-testid="planning-zone-undated"
          >
            <h3 className="text-sm font-semibold text-text-primary">
              {t("timeline.undated")}
            </h3>
            <ul className="flex flex-col gap-2">
              {view.undated.map((e) => (
                <EntryRow key={e.id} entry={e} />
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    </div>
  );

  /** Quiet per-source honesty notes — one line each, never a crash. */
  function Notes({ notes }: { notes: readonly string[] }) {
    if (notes.length === 0) return null;
    return (
      <div className="flex flex-col gap-2" data-testid="planning-zone-notes">
        {notes.map((n) => (
          <p
            key={n}
            className="rounded-md border border-brand-blue/30 bg-brand-blue/5 px-3 py-2 text-xs text-text-secondary"
            data-testid={`planning-zone-note-${n}`}
          >
            {t(`notes.${n}`)}
          </p>
        ))}
      </div>
    );
  }
}
