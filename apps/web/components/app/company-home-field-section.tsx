import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { keepWorkspaceParam, workspaceLinkHref } from "@/lib/navigation/workspace-href";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Bell,
  Briefcase,
  CheckCircle2,
  CircleDashed,
  FileWarning,
  Handshake,
  Play,
  UserPlus,
  Users,
} from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { NeedDoorLink } from "@/components/app/need-door-link";
import { Card } from "@/components/ui/Card";
import { buttonLinkClassName } from "@/components/ui/Button";
import { isFirstNeed } from "@/lib/company/need-door";
import { resolveNeedsAudience } from "@/lib/company/agency-capability";
import { PersonIdentityCard } from "@/components/app/identity/person-identity-card";
import { personMonogram } from "@/lib/visual/avatar-monogram";
import { createUtcFormatter } from "@/lib/time/display";
import { CAPABILITY_CHOICES } from "@/lib/organizations/capability-choices";
import { resolveDemandTitle } from "@/lib/demand/sanitize-demand-title";
import type { ClientConnectionInvite } from "@/lib/agency/bridge-model";
import type { AgencyClient } from "@/lib/agency/clients-model";
import {
  COMPANY_HOME_BLOCK_LIMIT,
  COMPANY_OFFERS_HREF,
  COMPANY_OFFER_INTAKE_HREF,
  attentionChipHref,
  attentionChipInPageAnchor,
  lineDoorHref,
  riskSignalHref,
  teamCardHref,
  deriveHomeOffers,
  deriveNeedFit,
  deriveOutlookGaps,
  selectOpenNeeds,
  type HomeOffersState,
  type HomeReadbackSlice,
  type RiskSignal,
} from "@/lib/company/company-home-field-model";
import type { CompanyHomeField, HomeProjectRow } from "@/lib/company/company-home-field";
import { WORKER_INVITE_HREF } from "@/lib/navigation/work-areas";

/**
 * THE ORGANISATION'S HOME — projects in time × who is free (frozen design
 * contract §2.6 C1, §5 P5; design system §I): capabilities strip → each active
 * project as ONE row [now | next (derived) | risk] → four objects: who is free
 * now · missing within 4 weeks · needs you · partners.
 *
 * An in-page section of the declared company surface (the #1453 shape), not a
 * standalone card and not a second dashboard. NO conversation here — the chat
 * stays on demand; every object leads to the SAME page or action the chat
 * would dispatch (open project / operations / the need / planning / invite),
 * so nothing is visual-only. No KPI tiles: a number appears only where it
 * leads to an action. Empty states say what is true and offer the one next
 * step. State is never carried by colour alone (edge + icon + text).
 */

type Tone = "now" | "next" | "risk" | "ok" | "quiet";

const TONE_EDGE: Record<Tone, string> = {
  now: "border-l-4 border-l-brand-cyan",
  next: "border-l-4 border-l-ink-500 border-dashed",
  risk: "border-l-4 border-l-state-amber",
  ok: "border-l-4 border-l-state-success",
  quiet: "border-l-4 border-l-ink-600",
};

const ACTION_LINK =
  "inline-flex min-h-11 items-center gap-1.5 rounded-control border border-ink-500 bg-ink-800/40 px-3 py-2 text-xs font-medium text-text-primary transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";
/** The whole row is the link: one door, 44 px, visible focus. */
const ROW_LINK =
  "min-h-11 transition-colors hover:bg-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";
/** A row's own button covers the row, so pressing anywhere on it does the same. */
const STRETCHED = "after:absolute after:inset-0 after:content-['']";
const PARTNER_ROW = `flex flex-wrap items-center justify-between gap-1 rounded-control bg-ink-900/40 px-2.5 py-1.5 ${ROW_LINK}`;
const PRIMARY_LINK =
  "inline-flex min-h-11 items-center gap-1.5 rounded-control border border-brand-blue/50 bg-brand-blue/10 px-3 py-2 text-xs font-semibold text-brand-blue transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";

/**
 * FIRST, A NEED (activation audit 2026-10-26 §2, fix #3) — the card shown
 * ABOVE the home field while the company has stated no need yet
 * (`isFirstNeed`, decided inside `CompanyHomeFieldSection` from the reads the
 * page already hands it). It holds the screen's ONE primary action: the shared,
 * tracked need door. The calm line under it is for a company with nothing to
 * ask for yet, and it uses the existing invitation door — no new system.
 */
export async function CompanyFirstNeedCard() {
  const t = await getTranslations("roleDashboards.company.needDoor");
  return (
    <section aria-labelledby="company-first-need-title" data-testid="company-first-need">
      <Card className="flex flex-col gap-3">
        <h2
          id="company-first-need-title"
          className="font-display text-xl font-semibold tracking-tightest text-text-primary"
        >
          {t("firstTitle")}
        </h2>
        <p className="max-w-prose text-sm leading-relaxed text-text-secondary">{t("firstBody")}</p>
        <NeedDoorLink
          surface="company_home_first"
          testId="company-first-need-door"
          className={`${buttonLinkClassName("primary", "sm")} w-fit max-md:w-full`}
        />
        <p className="text-sm text-text-secondary" data-testid="company-first-need-none">
          {t("noNeedYet")}{" "}
          <Link
            href={WORKER_INVITE_HREF as "/dashboard"}
            className="font-medium text-brand-blue underline-offset-2 hover:underline"
            data-testid="company-first-need-invite"
          >
            {t("noNeedYetInvite")} →
          </Link>
        </p>
      </Card>
    </section>
  );
}

/**
 * WHAT YOU OFFER (activation audit 2026-10-26 §2) — an agency's saved item is
 * an OFFER, and until now its home showed only needs, so after saving it found
 * nothing where it landed. The rows are the SAME canonical read the Needs door
 * lists (`listOwnCustomerRequests`, direction `supply`), handed down by the
 * page — no second read, no second store. Each state says what is true; the
 * links are quiet (the screen keeps one primary action) and lead to the Needs
 * door's own list of offers, or, with none yet, to the offer intake.
 */
export async function CompanyHomeOffers({ state }: { readonly state: HomeOffersState }) {
  if (state.kind === "hidden") return null;
  const t = await getTranslations("companyHome");
  const tReadback = await getTranslations("demandReadback");
  // The offer intake keeps the ONE label it already has on the Needs door.
  const tOffer = await getTranslations("auth.dashboard.wow.demand.partner");
  const synthetic = {
    hiringWorkers: tReadback("syntheticTitle.hiringWorkers"),
    agencyPartnership: tReadback("syntheticTitle.agencyPartnership"),
  };
  return (
    <section
      aria-labelledby="company-home-offers-title"
      data-testid="company-home-offers"
      data-state={state.kind}
      className="flex min-w-0 flex-col gap-2 rounded-card border border-ink-600 bg-ink-800/40 p-3"
    >
      <h3 id="company-home-offers-title" className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-text-primary">
        <Briefcase className="h-4 w-4 text-brand-cyan" aria-hidden />
        {t("offers.heading")}
      </h3>
      {state.kind === "unreadable" ? (
        <p className="text-sm text-text-muted" data-testid="company-home-offers-unreadable">{t("offers.unreadable")}</p>
      ) : state.kind === "none" ? (
        <>
          <p className="text-sm text-text-secondary" data-testid="company-home-offers-empty">{t("offers.empty")}</p>
          <Link href={COMPANY_OFFER_INTAKE_HREF as "/dashboard"} className={`${ACTION_LINK} w-fit`} data-testid="company-home-offers-new">
            {tOffer("cta")}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </>
      ) : (
        <>
          {state.kind === "none-open" ? (
            <p className="text-sm text-text-secondary" data-testid="company-home-offers-none-open">
              {t("offers.noneOpen")}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {state.rows.map((o) => (
                <li
                  key={o.id}
                  className={`relative flex flex-col gap-1 rounded-control bg-ink-900/40 px-2.5 py-1.5 ${TONE_EDGE.now}`}
                  data-testid="company-home-offer"
                  data-status={o.status}
                >
                  <Link
                    href={COMPANY_OFFERS_HREF as "/dashboard"}
                    className={`min-w-0 break-words text-sm text-text-primary hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan ${STRETCHED}`}
                  >
                    {resolveDemandTitle(o.title, synthetic)}
                  </Link>
                  <span className="flex flex-wrap items-center gap-1.5 font-mono text-meta text-text-muted">
                    <span
                      className="rounded-sm border border-ink-600 px-1.5 py-0.5 uppercase tracking-label"
                      data-testid="company-home-offer-not-public"
                    >
                      {t("offers.notPublic")}
                    </span>
                    {[
                      t(`missing.status.${o.status}`),
                      o.teamSize ? t("missing.people", { count: o.teamSize }) : null,
                      o.startPeriod ? t("missing.from", { period: o.startPeriod }) : null,
                      o.location ?? null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {state.kind === "list" && state.more > 0 ? (
            <p className="text-meta text-text-muted" data-testid="company-home-offers-more">
              {t("offers.more", { count: state.more })}
            </p>
          ) : null}
          <Link href={COMPANY_OFFERS_HREF as "/dashboard"} className={`${ACTION_LINK} w-fit`} data-testid="company-home-offers-open">
            {t("offers.open")}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </>
      )}
    </section>
  );
}

/** A counted risk across projects: pressing it lists the projects it counts. */
function RiskGroup({
  testId,
  icon,
  tone,
  count,
  rows,
  children,
}: {
  readonly testId: string;
  readonly icon: ReactNode;
  readonly tone: string;
  readonly count: string;
  readonly rows: readonly { readonly id: string; readonly title: string; readonly href: string }[];
  readonly children: ReactNode;
}) {
  return (
    <li data-testid={testId}>
      <details>
        <summary className={`flex cursor-pointer list-none items-center gap-2 rounded-control text-sm [&::-webkit-details-marker]:hidden ${tone} ${ROW_LINK}`}>
          {icon}
          <span className="min-w-0 break-words">
            {children}
            <span className="ml-2 font-mono text-meta text-text-muted tabular-nums">{count}</span>
          </span>
        </summary>
        <ul className="flex flex-col pl-6">
          {rows.map((p) => (
            <li key={p.id}>
              <Link
                href={p.href as "/dashboard"}
                className={`flex items-center break-words rounded-control text-sm text-brand-blue hover:underline ${ROW_LINK}`}
              >
                {p.title}
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

export interface CompanyHomePartners {
  /** Agencies connected to (or inviting) this company — client side of the bridge. */
  readonly agencies: readonly ClientConnectionInvite[] | null;
  /** The agency's own client records — staffing-agency mode only. */
  readonly clients: readonly AgencyClient[] | null;
  /** The company's own teams (brigades), when the model is applied. */
  readonly teams: readonly { readonly id: string; readonly name: string; readonly members: number }[] | null;
}

/** Open needs the home names before the rest fold away. */
const HOME_NEEDS_VISIBLE = 5;
/** People the home names in "who is free"; the counts line above holds the
 *  whole roster and the planning page lists everyone (responsive pass
 *  2026-11-22: eight 66 px rows made this block 860 px at 390 px). */
const HOME_CAPACITY_VISIBLE = 4;

export async function CompanyHomeFieldSection({
  locale,
  capabilities,
  capabilityOrgId,
  field: fieldRead,
  needs: needsRead,
  offers: offersRead,
  partners: partnersRead,
  companyType = null,
}: {
  /** The company's stored type — with `capabilities`, it decides whose Needs
   *  door opens on a need (not an agency offer), the same rule that page uses. */
  readonly companyType?: string | null;
  readonly locale: string;
  readonly capabilities: readonly string[];
  readonly capabilityOrgId: string | null | undefined;
  /** Pending reads are awaited here, inside the section's own boundary. */
  readonly field: CompanyHomeField | Promise<CompanyHomeField>;
  readonly needs: HomeReadbackSlice | Promise<HomeReadbackSlice>;
  /** The SAME read's supply rows — the organisation's own saved offers. */
  readonly offers: HomeReadbackSlice | Promise<HomeReadbackSlice>;
  readonly partners: CompanyHomePartners | Promise<CompanyHomePartners>;
}) {
  const [field, needs, offers, partners] = await Promise.all([fieldRead, needsRead, offersRead, partnersRead]);
  const t = await getTranslations("companyHome");
  const tDisclosure = await getTranslations("common.disclosure");
  // FIRST, A NEED: no need stated yet → the first-need card stands above the
  // field and holds the screen's ONE primary action, so the field's own need
  // door and "create the first project" step down to the quiet grammar —
  // both stay, neither competes. A failed needs read keeps the field as is.
  const needsDoor = resolveNeedsAudience({ companyType, capabilities });
  const needFirst = isFirstNeed({
    hasCompany: true,
    audience: needsDoor.audience,
    readback: needs,
  });
  // WHAT YOU OFFER: the same audience rule decides whether the block shows.
  const offersState = deriveHomeOffers({ ...needsDoor, offers });
  // An organisation whose Needs door opens on an OFFER is not shown a door
  // labelled "Aprašyti poreikį" that lands on the offer form — its door to the
  // offer form lives in the offers block (one label, one meaning).
  const showNeedDoor = needsDoor.audience !== "offer";
  const tRoot = await getTranslations();
  const tStatus = await getTranslations("projects.map.status");
  // UTC-pinned (W12): the canonical formatter handles date-only strings and
  // returns null for absent/invalid input, so every empty state stays intact.
  const day = createUtcFormatter(locale, { day: "numeric", month: "short" });

  const declared = CAPABILITY_CHOICES.filter((c) => capabilities.includes(c.slug));
  const statusLabel = (s: HomeProjectRow["status"]): string =>
    s ? tStatus(s) : t("projects.status.unknown");

  const riskLine = (s: RiskSignal): string => {
    switch (s.code) {
      case "overdue_tasks":
        return t("projects.riskOverdue", { count: s.count });
      case "blocked_stages":
        return t("projects.riskBlocked", { count: s.count });
      case "missing_documents":
        return t("projects.riskDocs", { count: s.count });
      case "nobody_on_live_project":
        return t("projects.riskNobody");
    }
  };

  // ── missing within 4 weeks: open needs + document gaps (already read) ──
  const openNeeds = needs.kind === "ok" ? selectOpenNeeds(needs.rows) : [];
  const docGaps =
    field.projects.kind === "ok"
      ? field.projects.rows
          .map((r) => ({
            projectId: r.projectId,
            title: r.title,
            count: r.risk.find((s) => s.code === "missing_documents")?.count ?? 0,
          }))
          .filter((g) => g.count > 0)
      : [];

  // ── capacity x needs: DERIVED from the SAME outlook the capacity box shows ──
  const outlook = field.capacity.kind === "ok" ? (field.capacity.outlook ?? null) : null;
  // No absence data: a free person reads "free (no leave data)" with a dimmed dot.
  const absencesKnown = field.capacity.kind === "ok" ? field.capacity.absencesKnown : true;
  const gaps = deriveOutlookGaps(outlook);
  const opportunityHref = "/dashboard/opportunities" as "/dashboard";

  // ── partners: only from reads that exist for this company; omitted otherwise ──
  const agencyRows = (partners.agencies ?? []).slice(0, COMPANY_HOME_BLOCK_LIMIT);
  const clientRows = (partners.clients ?? []).slice(0, COMPANY_HOME_BLOCK_LIMIT);
  const teamRows = (partners.teams ?? []).slice(0, COMPANY_HOME_BLOCK_LIMIT);
  const partnersReadable =
    partners.agencies !== null || partners.clients !== null || partners.teams !== null;
  const partnerCount = agencyRows.length + clientRows.length + teamRows.length;

  /** Every door names the organization this home was read for. */
  const own = (href: string) => keepWorkspaceParam(href, capabilityOrgId) as "/dashboard";
  const projectsHref = own("/dashboard/projects");
  const planningHref = own("/dashboard/company/planning");
  const inviteHref = WORKER_INVITE_HREF as "/dashboard";
  const teamHref = own("/dashboard/company/people#company-team");
  /** The planning timeline, opened on the week that holds this day. */
  const weekHref = (iso: string) => own(`/dashboard/company/planning?from=${iso.slice(0, 10)}#roster-timeline`);
  // An agency invites a CLIENT on the partners door (the agency bridge): the
  // invitation there also creates the agency-client connection the client
  // confirms. The generic invite page would send a bare company invitation
  // that never connects the two (first-time agency walk, 2026-12-13).
  // `partners.clients` is read only in agency mode (the company page).
  const partnerInviteHref = (
    partners.clients !== null ? "/dashboard/company/partners#company-agency" : "/dashboard/network"
  ) as "/dashboard";
  // The doors (IA 2026-09-16): a need is asked for on the Needs door, a
  // partner's invitation is answered on the Partners door — never an anchor
  // into a section this screen no longer holds.
  const needsHref = own("/dashboard/company/needs#demand-intake");
  const partnersHref = own("/dashboard/company/partners#company-partners-bridge");

  return (
    <>
    {needFirst ? <CompanyFirstNeedCard /> : null}
    <section
      aria-labelledby="company-home-field-title"
      data-testid="company-home-field"
      className="flex flex-col gap-5 rounded-card border border-ink-600 border-t-2 border-t-brand-blue/50 bg-surface-1/40 p-4 sm:p-5"
    >
      {/* ── capabilities strip: what the organisation does, all at once ── */}
      <header className="flex flex-col gap-2">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("eyebrow")}
        </p>
        <h2
          id="company-home-field-title"
          className="font-display text-xl font-semibold tracking-tightest text-text-primary"
        >
          {t("title")}
        </h2>
        <div className="relative flex w-fit flex-wrap items-center gap-1.5" data-testid="company-home-roles">
          <span className="sr-only">{t("rolesLabel")}</span>
          {declared.length > 0 ? (
            declared.map((c) => (
              <span
                key={c.slug}
                data-testid={`company-home-role-${c.slug}`}
                className="rounded-full border border-ink-600 bg-surface-2/40 px-2.5 py-1 text-meta font-medium text-text-primary"
              >
                {tRoot(c.labelKey)}
              </span>
            ))
          ) : (
            <span className="text-meta text-text-muted">{t("rolesNone")}</span>
          )}
          {/* The capability card lives on the settings door, not on this
              screen: a bare `#company-capabilities` anchor here went nowhere. */}
          {capabilityOrgId ? (
            <Link
              href={workspaceLinkHref("/dashboard/company/settings#company-capabilities", capabilityOrgId) as "/dashboard"}
              className="ml-1 inline-flex min-h-11 items-center text-meta font-medium text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan after:absolute after:inset-0 after:content-['']"
              data-testid="company-home-roles-edit"
            >
              {t("rolesDeclare")} →
            </Link>
          ) : null}
        </div>
      </header>

      {/* ── what this organisation offers: an agency's saved offers ── */}
      <CompanyHomeOffers state={offersState} />

      {/* ── projects in time: one row per active project ── */}
      <div className="flex flex-col gap-2" data-testid="company-home-projects">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-text-primary">
            {t("projects.heading")}
          </h3>
          {field.projects.kind === "ok" && field.projects.total > field.projects.rows.length ? (
            <Link
              href={projectsHref}
              className="text-meta font-medium text-brand-blue hover:underline"
              data-testid="company-home-projects-more"
            >
              {t("projects.more", { count: field.projects.total - field.projects.rows.length })} →
            </Link>
          ) : null}
        </div>

        {field.projects.kind === "ok" ? (
          <>
          {(() => {
            const prs = field.projects.rows;
            const unknown = prs.filter((p) => !p.riskKnown);
            const codes = ["overdue_tasks", "blocked_stages", "missing_documents", "nobody_on_live_project"] as const;
            const groups = codes
              .map((code) => {
                const hit = prs.filter((p) => p.riskKnown && p.risk.some((s) => s.code === code));
                const total = hit.reduce((n, p) => n + (p.risk.find((s) => s.code === code)?.count ?? 0), 0);
                return { code, projects: hit.length, total, rows: hit };
              })
              .filter((g) => g.projects > 0);
            return (
              <div
                className="flex flex-col gap-2 rounded-card border border-ink-600 bg-ink-800/30 p-3"
                data-testid="company-home-projects-summary"
              >
                {groups.length === 0 && unknown.length === 0 ? (
                  <p className="inline-flex items-center gap-1.5 text-sm text-text-secondary">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-state-success" aria-hidden />
                    {t("projects.riskNone")}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {groups.map((g) => (
                      <RiskGroup
                        key={g.code}
                        testId={`company-home-risk-group-${g.code}`}
                        icon={<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-state-amber" aria-hidden />}
                        tone="text-text-primary"
                        count={`${g.projects}/${prs.length}`}
                        rows={g.rows.map((p) => ({
                          id: p.projectId,
                          title: p.title,
                          href: own(riskSignalHref(p.projectId, g.code)),
                        }))}
                      >
                        {riskLine(
                          g.code === "nobody_on_live_project"
                            ? { code: g.code, count: 1 }
                            : { code: g.code, count: g.total },
                        )}
                      </RiskGroup>
                    ))}
                    {unknown.length > 0 ? (
                      <RiskGroup
                        testId="company-home-risk-group-unknown"
                        icon={<CircleDashed className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
                        tone="text-text-muted"
                        count={`${unknown.length}/${prs.length}`}
                        rows={unknown.map((p) => ({
                          id: p.projectId,
                          title: p.title,
                          href: own(`/dashboard/projects/${p.projectId}/operations`),
                        }))}
                      >
                        {t("projects.riskUnknown")}
                      </RiskGroup>
                    ) : null}
                  </ul>
                )}
              </div>
            );
          })()}
          {(() => {
            const sorted = [...field.projects.rows].sort(
              (a, b) => (b.riskKnown ? b.risk.length : 0) - (a.riskKnown ? a.risk.length : 0),
            );
            const VISIBLE = 4;
            const render = (p: HomeProjectRow) => {
              const nowTone: Tone =
                p.timeline.now.kind === "in_progress"
                  ? "now"
                  : p.timeline.now.kind === "blocked"
                    ? "risk"
                    : "quiet";
              const riskTone: Tone = !p.riskKnown ? "quiet" : p.risk.length > 0 ? "risk" : "ok";
              const summary = [
                p.title,
                statusLabel(p.status),
                p.timeline.now.kind === "in_progress" || p.timeline.now.kind === "blocked"
                  ? `${t("projects.now")}: ${p.timeline.now.name}`
                  : t("projects.nowNone"),
                p.riskKnown && p.risk.length > 0
                  ? `${t("projects.risk")}: ${p.risk.map(riskLine).join(", ")}`
                  : null,
                t("projects.operations"),
              ]
                .filter(Boolean)
                .join(" · ");
              // A risk that most projects share is said ONCE in the summary above;
              // the row names only what is particular to it.
              const shared = (code: RiskSignal["code"]): boolean => {
                const n = field.projects.kind === "ok"
                  ? field.projects.rows.filter((r) => r.riskKnown && r.risk.some((s) => s.code === code)).length
                  : 0;
                const total = field.projects.kind === "ok" ? field.projects.rows.length : 0;
                return total >= 3 && n >= 3 && n / total >= 0.6;
              };
              const ownRisk = p.riskKnown ? p.risk.filter((s) => !shared(s.code)) : [];
              return (
                <li key={p.projectId}>
                  <article
                    aria-label={summary}
                    data-testid={`company-home-project-${p.projectId}`}
                    className="flex min-w-0 flex-col gap-2 rounded-card border border-ink-600 bg-ink-800/40 p-3"
                  >
                    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    {/* identity: name · status · people chips */}
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={own(`/dashboard/projects/${p.projectId}`)}
                          className="min-w-0 break-words font-display text-base font-semibold text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                          data-testid="company-home-project-open"
                        >
                          {p.title}
                        </Link>
                        <span className="rounded-full border border-ink-500 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-secondary">
                          {statusLabel(p.status)}
                        </span>
                      </div>
                      <Link
                        href={own(`/dashboard/projects/${p.projectId}#stadium-field`)}
                        className={`flex w-fit flex-wrap items-center gap-1.5 rounded-control ${ROW_LINK}`}
                        data-testid="company-home-project-people"
                      >
                        <Users className="h-3.5 w-3.5 text-text-muted" aria-hidden />
                        <span className="text-meta text-text-secondary">
                          {t("projects.peopleCount", { count: p.people })}
                        </span>
                        {p.peopleNames.map((n, i) => (
                          <span
                            key={`${p.projectId}-${i}`}
                            className="rounded-full bg-ink-700 px-2 py-0.5 text-meta text-text-primary"
                          >
                            {n}
                          </span>
                        ))}
                        {p.people > p.peopleNames.length ? (
                          <span className="text-meta text-text-muted">
                            +{p.people - p.peopleNames.length}
                          </span>
                        ) : null}
                      </Link>
                      {ownRisk.length > 0 ? (
                        <ul className="flex flex-col gap-0.5">
                          {ownRisk.map((s) => (
                            <li key={s.code}>
                              <Link
                                href={own(riskSignalHref(p.projectId, s.code))}
                                className={`inline-flex items-center gap-1.5 rounded-control text-meta text-text-primary ${ROW_LINK}`}
                                data-testid="company-home-project-risk"
                              >
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-state-amber" aria-hidden />
                                <span className="min-w-0 break-words">{riskLine(s)}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                        <Link
                          href={own(`/dashboard/projects/${p.projectId}/operations`)}
                          className={PRIMARY_LINK}
                          data-testid="company-home-project-operations"
                        >
                          {t("projects.operations")}
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                    </div>
                    </div>
                    <details className="group" data-testid="company-home-project-detail">
                      <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 font-mono text-meta uppercase tracking-label text-text-muted hover:text-text-primary">
                        {t("projects.now")} · {t("projects.next")} · {t("projects.risk")}
                      </summary>
                      <div className="mt-2 grid gap-3 md:grid-cols-3">
                    {/* NOW — a fact from stage status */}
                    <Link
                      href={own(`/dashboard/projects/${p.projectId}/operations#project-stages`)}
                      className={`flex min-w-0 flex-col gap-1 rounded-control bg-ink-900/40 px-3 py-2 ${TONE_EDGE[nowTone]} ${ROW_LINK}`}
                    >
                      <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                        {t("projects.now")}
                      </span>
                      {p.timeline.now.kind === "in_progress" ? (
                        <span className="inline-flex items-start gap-1.5 text-sm text-text-primary">
                          <Play className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-cyan" aria-hidden />
                          <span className="min-w-0 break-words">{p.timeline.now.name}</span>
                        </span>
                      ) : p.timeline.now.kind === "blocked" ? (
                        <span className="inline-flex items-start gap-1.5 text-sm text-text-primary">
                          <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-state-amber" aria-hidden />
                          <span className="min-w-0 break-words">
                            {t("projects.nowBlocked", { name: p.timeline.now.name })}
                          </span>
                        </span>
                      ) : p.timeline.now.kind === "unavailable" ? (
                        <span className="text-sm text-text-muted">{t("projects.stagesUnavailable")}</span>
                      ) : (
                        <span className="text-sm text-text-muted">{t("projects.nowNone")}</span>
                      )}
                      {p.timeline.total > 0 ? (
                        <span className="font-mono text-meta text-text-muted tabular-nums">
                          {t("projects.stagesDone", { done: p.timeline.done, total: p.timeline.total })}
                        </span>
                      ) : null}
                    </Link>

                    {/* NEXT — derived from the stage order, said so */}
                    <Link
                      href={own(`/dashboard/projects/${p.projectId}/operations#project-stages`)}
                      className={`flex min-w-0 flex-col gap-1 rounded-control bg-ink-900/40 px-3 py-2 ${TONE_EDGE.next} ${ROW_LINK}`}
                    >
                      <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                        {t("projects.next")}
                      </span>
                      {p.timeline.next.kind === "derived" ? (
                        <>
                          <span className="inline-flex items-start gap-1.5 text-sm text-text-primary">
                            <CircleDashed className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-secondary" aria-hidden />
                            <span className="min-w-0 break-words">
                              {p.timeline.next.name}
                              {day(p.timeline.next.plannedStart)
                                ? ` · ${t("projects.nextFrom", { date: day(p.timeline.next.plannedStart) ?? "" })}`
                                : ""}
                            </span>
                          </span>
                          <span className="text-meta italic text-text-muted" data-testid="company-home-next-derived">
                            {t("projects.nextDerived")}
                          </span>
                        </>
                      ) : p.timeline.next.kind === "unavailable" ? (
                        <span className="text-sm text-text-muted">{t("projects.stagesUnavailable")}</span>
                      ) : (
                        <span className="text-sm text-text-muted">{t("projects.nextNone")}</span>
                      )}
                    </Link>

                    {/* RISK — the chat's project-risk facts, organisation context only */}
                    <div className={`flex min-w-0 flex-col gap-1 rounded-control bg-ink-900/40 px-3 py-2 ${TONE_EDGE[riskTone]}`}>
                      <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                        {t("projects.risk")}
                      </span>
                      {!p.riskKnown ? (
                        <span className="text-sm text-text-muted">{t("projects.riskUnknown")}</span>
                      ) : p.risk.length === 0 ? (
                        <span className="inline-flex items-center gap-1.5 text-sm text-text-secondary">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-state-success" aria-hidden />
                          {t("projects.riskNone")}
                        </span>
                      ) : (
                        <ul className="flex flex-col gap-0.5">
                          {p.risk.map((s) => (
                            <li key={s.code}>
                              <Link
                                href={own(riskSignalHref(p.projectId, s.code))}
                                className={`inline-flex items-center gap-1.5 rounded-control text-sm text-text-primary ${ROW_LINK}`}
                                data-testid="company-home-project-risk"
                              >
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-state-amber" aria-hidden />
                                <span className="min-w-0 break-words">{riskLine(s)}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {p.people === 0 ? (
                          <Link
                            href={
                              `/dashboard/network?invite=1&type=join_project&project=${p.projectId}` as "/dashboard"
                            }
                            className={ACTION_LINK}
                            data-testid="company-home-project-invite"
                          >
                            <UserPlus className="h-3.5 w-3.5" aria-hidden />
                            {t("projects.invite")}
                          </Link>
                        ) : null}
                      </div>
                    </details>
                  </article>
                </li>
              );
            };
            const rest = sorted.slice(VISIBLE);
            return (
              <>
                <ol className="flex flex-col gap-2">{sorted.slice(0, VISIBLE).map(render)}</ol>
                {rest.length > 0 ? (
                  <details className="group" data-testid="company-home-projects-rest">
                    <summary className="inline-flex min-h-11 cursor-pointer items-center font-mono text-meta uppercase tracking-label text-text-secondary hover:text-text-primary">
                      {t("projects.more", { count: rest.length })}
                    </summary>
                    <ol className="mt-2 flex flex-col gap-2">{rest.map(render)}</ol>
                  </details>
                ) : null}
              </>
            );
          })()}
          </>
        ) : field.projects.kind === "empty" ? (
          <div className="flex flex-col gap-2 rounded-card border border-dashed border-ink-500 p-4" data-testid="company-home-projects-empty">
            <p className="text-sm text-text-secondary">{t("projects.empty")}</p>
            <Link
              href="/dashboard/company/projects/new"
              className={`${needFirst ? ACTION_LINK : PRIMARY_LINK} w-fit`}
              data-testid="company-home-projects-empty-cta"
            >
              {t("projects.emptyCta")}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        ) : field.projects.kind === "no-company" ? (
          <p className="text-sm text-text-muted">{t("projects.noCompany")}</p>
        ) : (
          <p className="text-sm text-text-muted" data-testid="company-home-projects-error">
            {t("projects.error")}
          </p>
        )}
      </div>

      {/* ── four objects ── */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {/* capacity now — the chat's who-is-free read */}
        <section
          aria-labelledby="company-home-capacity-title"
          data-testid="company-home-capacity"
          className="flex min-w-0 flex-col gap-2 rounded-card border border-ink-600 bg-ink-800/40 p-3"
        >
          <h3 id="company-home-capacity-title" className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-text-primary">
            <Users className="h-4 w-4 text-brand-cyan" aria-hidden />
            {t("capacity.heading")}
          </h3>
          {field.capacity.kind === "ok" ? (
            <>
              <p className="font-mono text-meta text-text-muted">
                {day(field.capacity.from) ?? field.capacity.from} – {day(field.capacity.to) ?? field.capacity.to}
              </p>
              {field.capacity.counts ? (
                <Link
                  href={teamHref}
                  className={`inline-flex w-fit items-center rounded-control text-sm text-text-primary hover:text-brand-blue ${ROW_LINK}`}
                  data-testid="company-home-capacity-summary"
                >
                  {t("capacity.summary", {
                    free: field.capacity.counts.free,
                    committed: field.capacity.counts.committed,
                    away: field.capacity.counts.unavailable,
                  })}
                </Link>
              ) : null}
              <ul className="flex flex-col gap-1">
                {field.capacity.rows.slice(0, HOME_CAPACITY_VISIBLE).map((w) => {
                  // The state in words — the same strings the row always carried.
                  const stateText =
                    w.state === "free"
                      ? absencesKnown ? t("capacity.free") : t("capacity.freeNoLeaveData")
                      : w.state === "committed"
                        ? [
                            w.committedTo
                              ? t("capacity.onWork", { project: w.committedTo })
                              : t("capacity.booked"),
                            w.undated
                              ? t("capacity.undated")
                              : w.unavailableUntil
                                ? t("capacity.until", { date: day(w.unavailableUntil) ?? w.unavailableUntil })
                                : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : w.unavailableUntil
                          ? t("capacity.awayUntil", { date: day(w.unavailableUntil) ?? w.unavailableUntil })
                          : t("capacity.away");
                  return (
                    <li
                      key={w.workerId}
                      className={`min-w-0 rounded-control bg-ink-900/40 px-2.5 py-1.5 ${w.state === "free" ? TONE_EDGE.ok : TONE_EDGE.quiet}`}
                      data-testid={`company-home-capacity-${w.state}`}
                    >
                      {/* ONE professional identity, compact: the same card the
                          team list and the application read use. The state
                          rides in its meta line; nothing else is invented. */}
                      <PersonIdentityCard
                        variant="roster-person"
                        density="compact"
                        testid={`company-home-capacity-identity-${w.workerId}`}
                        name={w.label}
                        nameHref={`/dashboard/people/${w.workerId}`}
                        initials={personMonogram(w.label)}
                        professions={[]}
                        meta={[
                          {
                            key: "state",
                            kind: w.state === "committed" ? "assignment" : "availability",
                            label: stateText,
                            live: w.state === "free" && absencesKnown,
                          },
                        ]}
                      />
                    </li>
                  );
                })}
              </ul>
              {field.capacity.outlook ? (
                <div className="flex flex-col gap-1" data-testid="company-home-outlook">
                  <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                    {t("capacity.outlookHeading")}
                  </p>
                  <ol className="grid grid-cols-4 gap-1">
                    {field.capacity.outlook.map((w) => (
                      <li key={w.from}>
                        <Link
                          href={weekHref(w.from)}
                          className={`flex flex-col items-center rounded-control bg-ink-900/40 px-1 py-1.5 ${TONE_EDGE.quiet} ${ROW_LINK}`}
                          aria-label={t("capacity.outlookWeek", {
                            date: day(w.from) ?? w.from,
                            free: w.free,
                            total: field.capacity.kind === "ok" ? field.capacity.rosterTotal : 0,
                          })}
                          data-testid="company-home-outlook-week"
                        >
                          <span className="font-mono text-base font-semibold tabular-nums text-text-primary">
                            {w.free}
                          </span>
                          <span className="text-meta text-text-muted">{day(w.from) ?? w.from}</span>
                        </Link>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}
              {field.capacity.rosterTotal > Math.min(field.capacity.rows.length, HOME_CAPACITY_VISIBLE) ? (
                <Link
                  href={teamHref}
                  className={`inline-flex w-fit items-center rounded-control text-meta text-text-muted hover:text-brand-blue ${ROW_LINK}`}
                  data-testid="company-home-capacity-more"
                >
                  {t("capacity.more", {
                    count: field.capacity.rosterTotal - Math.min(field.capacity.rows.length, HOME_CAPACITY_VISIBLE),
                  })}
                </Link>
              ) : null}
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                <Link href={projectsHref} className={PRIMARY_LINK} data-testid="company-home-capacity-assign">
                  {t("capacity.assign")}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
                <Link href={planningHref} className={ACTION_LINK}>
                  {t("capacity.plan")}
                </Link>
              </div>
            </>
          ) : field.capacity.kind === "empty" ? (
            <>
              <p className="text-sm text-text-secondary">{t("capacity.empty")}</p>
              <Link href={inviteHref} className={`${PRIMARY_LINK} mt-auto w-fit`} data-testid="company-home-capacity-invite">
                <UserPlus className="h-3.5 w-3.5" aria-hidden />
                {t("capacity.emptyCta")}
              </Link>
            </>
          ) : (
            <p className="text-sm text-text-muted">{t("capacity.error")}</p>
          )}
        </section>

        {/* missing within 4 weeks — open needs + document gaps */}
        <section
          aria-labelledby="company-home-missing-title"
          data-testid="company-home-missing"
          className="flex min-w-0 flex-col gap-2 rounded-card border border-ink-600 bg-ink-800/40 p-3"
        >
          <h3 id="company-home-missing-title" className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-text-primary">
            <CircleDashed className="h-4 w-4 text-state-amber" aria-hidden />
            {t("missing.heading")}
          </h3>
          {gaps && (gaps.firstEmptyWeek || gaps.unclear > 0) ? (
            <ul className="flex flex-col gap-1" data-testid="company-home-capacity-gaps">
              {gaps.firstEmptyWeek ? (
                <li>
                  <Link
                    href={weekHref(gaps.firstEmptyWeek)}
                    className={`flex items-center rounded-control bg-ink-900/40 px-2.5 py-1.5 text-sm text-text-primary ${TONE_EDGE.risk} ${ROW_LINK}`}
                  >
                    {t("missing.noOneFrom", { date: day(gaps.firstEmptyWeek) ?? gaps.firstEmptyWeek })}
                  </Link>
                </li>
              ) : null}
              {gaps.unclear > 0 ? (
                <li>
                  <Link
                    href={planningHref}
                    className={`flex items-center rounded-control bg-ink-900/40 px-2.5 py-1.5 text-sm text-text-secondary ${TONE_EDGE.quiet} ${ROW_LINK}`}
                  >
                    {t("missing.unclear", { count: gaps.unclear })}
                  </Link>
                </li>
              ) : null}
            </ul>
          ) : null}
          {openNeeds.length === 0 && docGaps.length === 0 && !(gaps && gaps.firstEmptyWeek) ? (
            <p className="text-sm text-text-secondary">{t("missing.nothing")}</p>
          ) : null}
          {openNeeds.length > 0 ? (
            (() => {
              // The home names the first few; the rest open in place (responsive
              // pass 2026-11-22: 20 needs made this block 2,400 px at 390 px).
              const renderNeed = (n: (typeof openNeeds)[number]) => (
              <li
                key={n.id}
                className="relative flex flex-col gap-1 rounded-control border border-dashed border-ink-500 bg-ink-900/40 px-2.5 py-1.5 transition-colors hover:border-brand-blue"
                data-testid="company-home-need"
              >
                <span className="min-w-0 break-words text-sm text-text-primary">{n.title}</span>
                <span className="font-mono text-meta text-text-muted">
                  {[
                    n.teamSize ? t("missing.people", { count: n.teamSize }) : null,
                    n.startPeriod ? t("missing.from", { period: n.startPeriod }) : null,
                    n.location ?? null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || t(`missing.status.${n.status}`)}
                </span>
                {n.status !== "draft" && n.status !== "approved" ? (
                  <span className="text-meta italic text-text-muted" data-testid="company-home-need-fit">
                    {(() => {
                      const fit = deriveNeedFit(n.teamSize, outlook);
                      return fit.kind === "fits"
                        ? t("missing.fit.fits")
                        : fit.kind === "some"
                          ? t("missing.fit.some")
                          : fit.kind === "from"
                          ? t("missing.fit.from", { date: day(fit.date) ?? fit.date })
                          : fit.kind === "short"
                            ? t("missing.fit.short", { count: fit.short })
                            : t("missing.fit.unknown");
                    })()}
                  </span>
                ) : null}
                {n.status === "draft" ? (
                  <Link href={needsHref} className={`${ACTION_LINK} w-fit ${STRETCHED}`} data-testid="company-home-need-continue">
                    {t("missing.continueDraft")}
                  </Link>
                ) : (
                  <Link
                    href={own(`/dashboard/company/scouting?request=${n.id}`)}
                    className={`${ACTION_LINK} w-fit ${STRETCHED}`}
                    data-testid="company-home-need-open"
                  >
                    {t("missing.openNeed")}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                )}
              </li>
              );
              const shown = openNeeds.slice(0, HOME_NEEDS_VISIBLE);
              const rest = openNeeds.slice(HOME_NEEDS_VISIBLE);
              return (
                <>
                  <ul className="flex flex-col gap-1">{shown.map(renderNeed)}</ul>
                  {rest.length > 0 ? (
                    <details className="group" data-testid="company-home-needs-rest">
                      <summary className="flex min-h-11 cursor-pointer list-none items-center text-xs font-medium text-brand-blue [&::-webkit-details-marker]:hidden">
                        {tDisclosure("showAll", { count: openNeeds.length })}
                      </summary>
                      <ul className="mt-1 flex flex-col gap-1">{rest.map(renderNeed)}</ul>
                    </details>
                  ) : null}
                </>
              );
            })()
          ) : null}
          {docGaps.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {docGaps.map((g) => (
                <li
                  key={g.projectId}
                  className={`relative flex flex-col gap-1 rounded-control bg-ink-900/40 px-2.5 py-1.5 ${TONE_EDGE.risk}`}
                  data-testid="company-home-doc-gap"
                >
                  <span className="inline-flex items-start gap-1.5 text-sm text-text-primary">
                    <FileWarning className="mt-0.5 h-3.5 w-3.5 shrink-0 text-state-amber" aria-hidden />
                    <span className="min-w-0 break-words">
                      {t("missing.gapsRow", { count: g.count, project: g.title })}
                    </span>
                  </span>
                  <Link
                    href={own(riskSignalHref(g.projectId, "missing_documents"))}
                    className={`${ACTION_LINK} w-fit ${STRETCHED}`}
                  >
                    {t("missing.gapsCta")}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          {field.interest.kind === "ok" && field.interest.waiting > 0 ? (
            <div className="flex flex-col gap-1" data-testid="company-home-interest">
              <span className="text-sm text-text-primary">
                {t("missing.interest", { count: field.interest.waiting })}
              </span>
              <Link href={"/dashboard/company/scouting" as "/dashboard"} className={`${ACTION_LINK} w-fit`}>
                {t("missing.interestCta")}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          ) : null}
          {gaps && gaps.peakFree > 0 && gaps.peakFreeFrom && openNeeds.every((n) => deriveNeedFit(n.teamSize, outlook).kind !== "short") ? (
            <div className="flex flex-col gap-1" data-testid="company-home-opportunity">
              <span className="text-sm text-text-primary">
                {t("missing.opportunity", { count: gaps.peakFree, date: day(gaps.peakFreeFrom) ?? gaps.peakFreeFrom })}
              </span>
              <Link href={opportunityHref} className={`${ACTION_LINK} w-fit`}>
                {t("missing.opportunityCta")}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          ) : null}
          {showNeedDoor ? (
            <NeedDoorLink
              surface="company_home_field"
              testId="company-home-need-new"
              className={`${needFirst ? ACTION_LINK : PRIMARY_LINK} mt-auto w-fit`}
            />
          ) : null}
        </section>

        {/* needs you — the chat's opening brief, without the chat */}
        <section
          aria-labelledby="company-home-attention-title"
          data-testid="company-home-attention"
          className="flex min-w-0 flex-col gap-2 rounded-card border border-ink-600 bg-ink-800/40 p-3"
        >
          <h3 id="company-home-attention-title" className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-text-primary">
            <Bell className="h-4 w-4 text-brand-orange" aria-hidden />
            {t("attention.heading")}
          </h3>
          {field.attention.kind === "brief" ? (
            <>
              <ul className="flex flex-col gap-1">
                {field.attention.lines.map((line, i) => {
                  // A line that names one queue is itself the door to it (its chip's href).
                  const door = field.attention.kind === "brief" ? lineDoorHref(field.attention.chips, i) : null;
                  return (
                    <li
                      key={i}
                      className={`rounded-control bg-ink-900/40 px-2.5 py-1.5 text-sm text-text-primary ${TONE_EDGE.risk}`}
                      data-testid="company-home-attention-line"
                    >
                      {door ? (
                        <Link
                          href={door as "/dashboard"}
                          className="underline decoration-ink-500 underline-offset-2 hover:decoration-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                        >
                          {line}
                        </Link>
                      ) : (
                        line
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                {field.attention.chips.map((chip) => {
                  const href = attentionChipHref(chip.id);
                  if (!href) return null;
                  const anchor = attentionChipInPageAnchor(href);
                  return anchor ? (
                    <a key={chip.id} href={anchor} className={ACTION_LINK}>
                      {chip.label}
                    </a>
                  ) : (
                    <Link key={chip.id} href={href as "/dashboard"} className={ACTION_LINK}>
                      {chip.label}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                    </Link>
                  );
                })}
              </div>
            </>
          ) : field.attention.kind === "unavailable" ? (
            <p className="inline-flex items-center gap-1.5 text-sm text-text-secondary" data-testid="company-home-attention-unavailable">
              <AlertTriangle className="h-3.5 w-3.5 text-state-amber" aria-hidden />
              {t("attention.unavailable")}
            </p>
          ) : (
            <p className="inline-flex items-center gap-1.5 text-sm text-text-secondary" data-testid="company-home-attention-none">
              <CheckCircle2 className="h-3.5 w-3.5 text-state-success" aria-hidden />
              {t("attention.none")}
            </p>
          )}
        </section>

        {/* partners — only from reads that exist; omitted when none does */}
        {partnersReadable ? (
          <section
            aria-labelledby="company-home-partners-title"
            data-testid="company-home-partners"
            className="flex min-w-0 flex-col gap-2 rounded-card border border-ink-600 bg-ink-800/40 p-3"
          >
            <h3 id="company-home-partners-title" className="inline-flex items-center gap-1.5 font-display text-sm font-semibold text-text-primary">
              <Handshake className="h-4 w-4 text-brand-blue" aria-hidden />
              {t("partners.heading")}
            </h3>
            {partnerCount === 0 ? (
              <p className="text-sm text-text-secondary">{t("partners.empty")}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {agencyRows.map((a) => (
                  <li key={a.id} data-testid="company-home-partner-agency">
                    <Link href={partnersHref} className={`${PARTNER_ROW} ${a.status === "pending" ? TONE_EDGE.risk : TONE_EDGE.quiet}`}>
                      <span className="min-w-0 break-words text-sm text-text-primary">{a.agencyName}</span>
                      <span className="text-meta text-text-secondary">
                        {t("partners.agency")} · {a.status === "pending" ? t("partners.pending") : t(`partners.status.${a.status}`)}
                      </span>
                    </Link>
                  </li>
                ))}
                {clientRows.map((c) => (
                  <li key={c.id} data-testid="company-home-partner-client">
                    <Link href={own(`/dashboard/company/partners#agency-client-${c.id}`)} className={`${PARTNER_ROW} ${TONE_EDGE.quiet}`}>
                      <span className="min-w-0 break-words text-sm text-text-primary">{c.name}</span>
                      <span className="text-meta text-text-secondary">{t("partners.client")}</span>
                    </Link>
                  </li>
                ))}
                {teamRows.map((tm) => (
                  <li key={tm.id} data-testid="company-home-partner-team">
                    <Link href={own(teamCardHref(tm.id))} className={`${PARTNER_ROW} ${TONE_EDGE.quiet}`}>
                      <span className="min-w-0 break-words text-sm text-text-primary">{tm.name}</span>
                      <span className="text-meta text-text-secondary">
                        {t("partners.team")} · {t("partners.members", { count: tm.members })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-auto flex flex-wrap gap-2 pt-1">
              {agencyRows.some((a) => a.status === "pending") ? (
                <Link href={partnersHref} className={PRIMARY_LINK} data-testid="company-home-partners-answer">
                  {t("partners.answer")}
                </Link>
              ) : null}
              <Link href={partnerInviteHref} className={ACTION_LINK} data-testid="company-home-partners-invite">
                <UserPlus className="h-3.5 w-3.5" aria-hidden />
                {t("partners.invite")}
              </Link>
            </div>
          </section>
        ) : null}
      </div>
    </section>
    </>
  );
}
