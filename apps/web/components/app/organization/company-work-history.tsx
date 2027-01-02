import { cache } from "react";
import { getTranslations } from "next-intl/server";

import { hoursKnown } from "@/components/app/work-in-numbers/format";
import { Card } from "@/components/ui/Card";
import { SemanticIcon } from "@/components/app/semantic-icon";
import { Stat as PremiumStat } from "@/components/app/premium/stat";
import { Link } from "@/lib/i18n/navigation";
import { journalReportHref } from "@/lib/journal/journal-report-href";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { formatUtcDate } from "@/lib/time/display";
import { formatHoursAsStated, recordWhen } from "@/lib/organization-evidence/period-provenance";
import {
  loadCompanyWorkHistory,
  type CompanyWorkHistoryLoad,
} from "@/lib/organization-evidence/company-work-history-read";
import { isPeriodRecord, peopleOfHistory, placesOfYear, type HistoryYear, type PlaceGroup } from "@/lib/organization-evidence/company-work-history";
import { isImportPlaceholderText, workDescription } from "@/lib/organization-evidence/import-placeholder-text";
import type { OrganizationProjects } from "@/lib/organization-evidence/organization-projects";
import type { OrganizationJournal } from "@/lib/organization-evidence/organization-journal";
import { recordedWithoutHours } from "@/lib/projects/recorded-work-words";
import type { WorkForClient } from "@/lib/organization-evidence/work-for-client";
import { BusinessHistoryOverview } from "@/components/app/organization/business-history-overview";
import { OpenWorkspaceButton } from "@/components/app/organization/open-workspace-button";
import { getWorkspaceContext } from "@/lib/company/active-organization";

/** One read per request: the overview and one place's detail render on the
 *  same page from the same history (React `cache`, keyed by locale and the
 *  named organization). */
const loadHistory = cache(loadCompanyWorkHistory);

/**
 * THE COMPANY'S IMPORTED WORK HISTORY — seen from the place (2026-10-01).
 *
 * A committed historical import used to be visible only as a flat record list
 * inside one import session. This is the same records, folded into what a
 * person thinks in: where the work was, when, who worked there, what was done,
 * how many hours. Read-only; one read (`loadCompanyWorkHistory`), RLS-scoped,
 * ACTIVE-organization only.
 *
 * It says exactly what the import carried and what it did not (customer,
 * address and project are shown as not in the source — never filled in), and
 * it never presents the work as work done through LabourMarket.ai or as
 * independently verified: it is the company's own timesheet.
 */

export const nf = (n: number) => formatHoursAsStated(Math.round(n * 100) / 100);

/** Hours of the records behind a figure (a place or a person always has some):
 *  a dash when none of them states hours, never "0". */
export const hoursFigure = (hours: number, records = 1) => (hoursKnown({ hours, entries: records }) ? nf(hours) : "—");
/** The same with its unit. */
export const hoursText = (hours: number, records = 1) => (hoursKnown({ hours, entries: records }) ? `${nf(hours)} h` : "—");

function Provenance({ t, name }: { t: Awaited<ReturnType<typeof getTranslations>>; name: string }) {
  return (
    <p
      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta leading-relaxed text-text-muted"
      data-testid="company-work-history-provenance"
    >
      <span className="inline-flex items-center gap-1 rounded-full border border-ink-500 px-2 py-0.5 font-mono uppercase tracking-label text-text-secondary">
        <SemanticIcon concept="historical" label={t("badge")} className="h-3 w-3" />
        {t("badge")}
      </span>
      <span>{t("provenance", { name })}</span>
    </p>
  );
}

/** The history figures use THE one Stat primitive (premium/stat). */
export function Stat({ concept, value, label, href }: { concept: "object" | "person" | "time" | "calendar"; value: string; label: string; href?: string }) {
  const figure = <PremiumStat concept={concept} value={value} label={label} className={href ? "h-full transition-colors group-hover:border-brand-blue" : undefined} />;
  return href ? (
    <Link
      href={href as "/dashboard"}
      prefetch={false}
      className="group block min-h-11 rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
    >
      {figure}
    </Link>
  ) : figure;
}

export function span(first: string | null, last: string | null, locale: string): string | null {
  if (!first) return null;
  const opts: Intl.DateTimeFormatOptions = { month: "short", year: "numeric" };
  const a = formatUtcDate(first, locale, opts);
  const b = last ? formatUtcDate(last, locale, opts) : null;
  return b && b !== a ? `${a} – ${b}` : a;
}

export async function CompanyWorkHistory({
  locale,
  organizationId = null,
  workspaceNotice = true,
}: {
  locale: string;
  /** `?org=` — an organization the caller belongs to, opened by name. */
  organizationId?: string | null;
  /** False when the page already shows the one workspace notice above (round 9). */
  workspaceNotice?: boolean;
}) {
  const load = await loadHistory(locale, organizationId);
  if (load.kind === "hidden") return null;
  const t = await getTranslations("companyWorkHistory");

  if (load.kind === "unavailable") {
    return (
      <p className="text-meta leading-relaxed text-text-muted" data-testid="company-work-history-unavailable">
        {t("unavailable")}
      </p>
    );
  }

  const { history, organizationName, elsewhere, attributedCount } = load;
  const journalListedIn = load.journal !== null && (await isActiveOrganization(load.organizationId)) ? load.organizationId : null;

  if (history.totalRecords === 0) {
    return (
      <section className="flex flex-col gap-2" data-testid="company-work-history" data-state="empty">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("title")}</h2>
        <Card variant="empty" compact>
          <p className="text-sm text-text-secondary">{t("empty", { name: organizationName })}</p>
          {elsewhere.map((e) => (
            <p
              key={e.id}
              className="mt-2 text-sm text-text-primary"
              data-testid="company-work-history-elsewhere"
              data-count={e.count}
            >
              {t("elsewhere", { name: e.name, count: e.count })}
            </p>
          ))}
        </Card>
        {/* A company with no imported history can still have real projects
            and journal work. */}
        <OrganizationJournalBlock journal={load.journal} listedIn={journalListedIn} t={t} locale={locale} />
        <WorkForClientBlock work={load.forClient} unreadable={load.partnerWorkUnreadable} t={t} locale={locale} />
        <ClientsBlock clients={load.clients} t={t} />
        <OrganizationProjectsBlock projects={load.projects} organizationId={load.organizationId} readOnly={load.readOnly} t={t} />
      </section>
    );
  }

  const placed = history.places.filter((p) => p.kind !== "none");
  const none = history.places.find((p) => p.kind === "none");
  const maxHours = Math.max(1, ...placed.map((p) => p.dayHours));

  return (
    <section
      className="flex flex-col gap-4"
      data-testid="company-work-history"
      data-state="ready"
      data-records={history.totalRecords}
      data-places={placed.length}
    >
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-2xl font-bold tracking-tightest text-text-primary">
          {t("title")}
        </h2>
        <p className="text-sm text-text-secondary">{t("subtitle", { name: organizationName })}</p>
        <Provenance t={t} name={organizationName} />
        {load.truncated ? (
          <p className="text-meta leading-relaxed text-text-muted" data-testid="company-work-history-truncated">
            {t("truncated", { count: history.totalRecords })}
          </p>
        ) : null}
        {attributedCount > 0 ? (
          <p className="text-meta leading-relaxed text-text-muted" data-testid="company-work-history-attributed">
            {t("attributedNote", { count: attributedCount })}
          </p>
        ) : null}
      </header>

      {/* Opened for a named organization that is not the active workspace:
          the people / projects doors read the ACTIVE one, so offer the switch. */}
      {organizationId && workspaceNotice ? <WorkspaceNotice organizationId={load.organizationId} name={organizationName} /> : null}

      <BusinessHistoryOverview
        business={load.business}
        organizationId={load.organizationId}
        organizationName={organizationName}
        identity={load.identity}
        clients={load.clients}
        performedAsSubcontractor={load.performedAsSubcontractor}
        locale={locale}
      />

      {/* ONE set of totals (owner P0 2026-11-24): the overview above is the
          figure; no second stat row with a different scope beside it. */}

      <ClientsBlock clients={load.clients} t={t} />

      <WorkForClientBlock work={load.forClient} unreadable={load.partnerWorkUnreadable} t={t} locale={locale} />

      <OrganizationJournalBlock journal={load.journal} listedIn={journalListedIn} t={t} locale={locale} />

      <OrganizationProjectsBlock projects={load.projects} organizationId={load.organizationId} readOnly={load.readOnly} t={t} />

      <ul id="company-work-history-places" className="grid grid-cols-1 scroll-mt-20 gap-3 md:grid-cols-2" data-testid="company-work-history-places">
        {placed.map((p) => (
          <li key={p.key} className="min-w-0">
            {/* Bound to the organization this read RESOLVED (round 12): a page
                opened without `org` still rendered one organization's places. */}
            <PlaceTile p={p} t={t} locale={locale} maxHours={maxHours} organizationId={load.organizationId} />
          </li>
        ))}
      </ul>

      {none ? (
        <p className="text-sm text-text-muted" data-testid="company-work-history-noplace">
          <Link
            href={placeHref(none.key, load.organizationId) as "/dashboard"}
            className="inline-flex min-h-11 items-center underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
          >
            {t("noPlace", { count: none.records.length, hours: hoursFigure(none.dayHours) })}
          </Link>
        </p>
      ) : null}

      <Card compact data-testid="company-work-history-scope">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">{t("scope.title")}</p>
        <p className="mt-1 text-sm leading-relaxed text-text-secondary">{t("scope.carried")}</p>
        <p className="mt-1 text-sm leading-relaxed text-text-secondary">
          {t("scope.missing")}
        </p>
      </Card>
    </section>
  );
}

/** The confirmed hours as said. Beside work without hours a "0 h confirmed"
 *  reads as "nothing confirmed", so none is said; confirmed entries that state
 *  no hours are a dash. */
export const journalConfirmedText = (
  journal: Pick<OrganizationJournal, "hours" | "dayUnits" | "entriesWithoutDuration" | "confirmedHours" | "confirmedEntries">,
): string | null =>
  recordedWithoutHours(journal) ? null : hoursText(journal.confirmedHours, journal.confirmedEntries);

/** THE ORGANIZATION'S JOURNAL WORK (#3354, contract rule 2): what its people
 *  recorded under its engagements, as one aggregate. A separate ledger from
 *  the imported history above, never added to it; no name and no per-person
 *  line. An unreadable ledger says so, never "0 h". Each figure opens its
 *  entries in the journal report, which reads the ACTIVE organization: for
 *  another one the figures stay plain. */
export function OrganizationJournalBlock({
  journal,
  listedIn,
  t,
  locale,
}: {
  journal: OrganizationJournal | null;
  listedIn: string | null;
  t: Awaited<ReturnType<typeof getTranslations>>;
  locale: string;
}) {
  if (!journal) {
    return (
      <p className="text-meta leading-relaxed text-text-muted" data-testid="company-work-history-journal-unavailable">
        {t("journal.unavailable")}
      </p>
    );
  }
  if (journal.entries === 0) return null;
  const confirmed = journalConfirmedText(journal);
  const entriesHref = listedIn ? journalReportHref({ organizationId: listedIn, window: "all" }) : undefined;
  const confirmedHref = listedIn && journal.confirmedEntries > 0 ? journalReportHref({ organizationId: listedIn, window: "all", confirmed: true }) : undefined;
  const when = span(journal.firstMonth ? `${journal.firstMonth}-01` : null, journal.lastMonth ? `${journal.lastMonth}-01` : null, locale);
  return (
    <section
      className="flex flex-col gap-2"
      data-testid="company-work-history-journal"
      data-hours={journal.hours}
      data-confirmed-hours={journal.confirmedHours}
      data-people={journal.people}
      aria-label={t("journal.title")}
    >
      <h3 className="font-display text-lg font-semibold text-text-primary">{t("journal.title")}</h3>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Stat concept="time" value={hoursText(journal.hours, journal.entries)} label={t("journal.hours")} href={entriesHref} />
        {confirmed !== null ? (
          <Stat concept="time" value={confirmed} label={t("journal.confirmed")} href={confirmedHref} />
        ) : journal.confirmedEntries > 0 ? (
          <Stat concept="object" value={String(journal.confirmedEntries)} label={t("forClient.confirmed")} href={confirmedHref} />
        ) : null}
        <Stat concept="person" value={String(journal.people)} label={t("journal.people")} href={entriesHref} />
        <Stat concept="calendar" value={when ?? "—"} label={t("journal.period")} />
      </div>
      <p className="text-meta leading-relaxed text-text-muted" data-testid="company-work-history-journal-basis">
        {t("journal.basis", { entries: journal.entries })}
      </p>
    </section>
  );
}

/** WORK PARTNERS DID FOR THIS ORGANIZATION (decision 0033): records in their
 *  books naming it as client, as one aggregate. No person, place or partner
 *  name; never added to the organization's own work. */
function WorkForClientBlock({
  work,
  unreadable,
  t,
  locale,
}: {
  work: WorkForClient | null;
  /** The partners' books could not be read: UNKNOWN, never "none" (SEP-7). */
  unreadable: boolean;
  t: Awaited<ReturnType<typeof getTranslations>>;
  locale: string;
}) {
  const note = unreadable ? (
    <p className="text-meta leading-relaxed text-text-muted" data-testid="company-work-history-for-client-unreadable">
      {t("forClient.unreadable")}
    </p>
  ) : null;
  if (!work) return note;
  const when = span(work.firstDate, work.lastDate, locale);
  return (
    <section
      className="flex flex-col gap-2"
      data-testid="company-work-history-for-client"
      data-records={work.records}
      data-confirmed={work.confirmed}
      aria-label={t("forClient.title")}
    >
      <h3 className="font-display text-lg font-semibold text-text-primary">{t("forClient.title")}</h3>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Stat concept="time" value={hoursText(work.hours, work.records)} label={t("stats.hours")} />
        <Stat concept="calendar" value={when ?? "—"} label={t("stats.period")} />
        <Stat concept="object" value={String(work.confirmed)} label={t("forClient.confirmed")} />
        <Stat concept="object" value={String(work.unconfirmed)} label={t("forClient.unconfirmed")} />
      </div>
      <p className="text-meta leading-relaxed text-text-muted" data-testid="company-work-history-for-client-basis">
        {t("forClient.basis", { count: work.records })}
      </p>
      {note}
    </section>
  );
}

/** WHO THIS ORGANIZATION WORKED FOR: the clients its own records name. */
function ClientsBlock({
  clients,
  t,
}: {
  clients: Extract<CompanyWorkHistoryLoad, { kind: "ready" }>["clients"];
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  if (clients.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" data-testid="company-work-history-clients" aria-label={t("clients.title")}>
      <h3 className="font-display text-lg font-semibold text-text-primary">{t("clients.title")}</h3>
      <ul className="flex flex-col gap-1">
        {clients.map((c) => (
          <li
            key={c.organizationId}
            className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"
            data-testid="company-work-history-client"
            data-records={c.records}
          >
            <span className="font-medium text-text-primary">{c.name ?? t("clients.unnamed")}</span>
            <span className="tabular-nums text-text-secondary">{t("clients.records", { count: c.records })}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** THE ORGANIZATION'S PROJECTS (#3354): what it ran on the platform, each one
 *  door to its project page. A track record, not a person's: no hours or
 *  skills of anyone are shown or carried here. */
function OrganizationProjectsBlock({
  projects,
  organizationId,
  readOnly,
  t,
}: {
  projects: OrganizationProjects | null;
  organizationId: string;
  readOnly: boolean;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  if (!projects || projects.total === 0) return null;
  return (
    <section className="flex flex-col gap-2" data-testid="company-work-history-projects" aria-label={t("projects.title")}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-lg font-semibold text-text-primary">{t("projects.title")}</h3>
        <p className="text-meta text-text-muted" data-testid="company-work-history-projects-counts">
          {projects.truncated
            ? t("projects.limited")
            : t("projects.counts", { running: projects.running, completed: projects.completed })}
        </p>
      </header>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {projects.items.map((p) => (
          <li key={p.id} className="min-w-0">
            <Link
              href={workspaceHref(`/dashboard/projects/${p.id}`, organizationId) as "/dashboard"}
              className="flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-card border border-ink-600 bg-ink-800/40 px-4 py-2.5 transition-colors hover:border-brand-blue"
              data-testid="company-work-history-project"
              data-project={p.id}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-text-primary">
                  {p.title ?? t("projects.untitled")}
                </span>
                {p.city ? <span className="block truncate text-meta text-text-muted">{p.city}</span> : null}
              </span>
              <span className="shrink-0 font-mono text-meta uppercase tracking-label text-text-muted">
                {p.completed ? t("projects.completed") : t("projects.running")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {/* History includes completed projects. A history-only grant opens no workspace. */}
      {readOnly === false && projects.total > projects.items.length ? (
        <Link
          href={workspaceHref("/dashboard/projects?status=all", organizationId) as "/dashboard"}
          className="inline-flex min-h-11 w-fit max-w-full items-center text-sm font-semibold text-brand-blue hover:underline"
          data-testid="company-work-history-projects-all"
        >
          {projects.truncated ? t("projects.title") : t("projects.all", { count: projects.total })} →
        </Link>
      ) : null}
    </section>
  );
}

/** One place's detail on the same page. A named organization (`?org=`) is
 *  kept, so the detail reads the organization whose history was opened. */
export function placeHref(key: string, organizationId: string | null = null, year: HistoryYear | null = null): string {
  const org = organizationId ? `&org=${encodeURIComponent(organizationId)}` : "";
  const inYear = year === null ? "" : `&year=${year}`;
  return `/dashboard/company/history?place=${encodeURIComponent(key)}${inYear}${org}#company-place-detail`;
}

async function isActiveOrganization(organizationId: string): Promise<boolean> {
  try {
    return (await getWorkspaceContext()).activeWorkspaceId === organizationId;
  } catch {
    return false;
  }
}

/** Who the records name, with their hours; each opens the company's card. */
async function whoWorked({
  people,
  load,
  t,
}: {
  people: PlaceGroup["people"];
  load: Extract<CompanyWorkHistoryLoad, { kind: "ready" }>;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  // The company card reads the ACTIVE organization's roster, so a person
  // opens there only when the history shown IS the active organization's.
  const cardsOpen = await isActiveOrganization(load.organizationId);

  return (
    <ul className="flex flex-wrap gap-2">
      {people.map((pp) => {
        const chip = (
          <span className="inline-flex items-center gap-2 rounded-full border border-ink-600 bg-ink-800/40 px-3 py-1 text-sm text-text-primary">
            <SemanticIcon concept="person" label={t("stats.people")} className="h-3.5 w-3.5 text-brand-cyan" />
            {pp.name ?? "—"}
            <span className="font-mono text-meta text-text-muted">
              {[
                pp.dayHours > 0 || pp.periodHours <= 0 ? hoursText(pp.dayHours) : null,
                pp.periodHours > 0 ? t("periodShort", { hours: nf(pp.periodHours) }) : null,
              ].filter(Boolean).join(" + ")}
            </span>
          </span>
        );
        return (
          <li key={pp.id}>
            {/* A person on THIS organization's roster opens the company's
                card for that roster row — the history it recorded, and,
                only when the person confirmed the link themselves, the
                way on to their own page. The card reads the ACTIVE
                organization, so it is offered only when the history shown
                is the active one. A person from ANOTHER organization's
                roster (a record that organization attributes here), or a
                card that would not open, is shown by name: never a link
                that cannot open. */}
            {load.ownPeople[pp.id] && cardsOpen ? (
              <Link
                href={`/dashboard/company/people/${pp.id}?org=${encodeURIComponent(load.organizationId)}` as "/dashboard"}
                data-testid="company-place-person-history-link"
                data-linked={load.linkedWorkers[pp.id] ? "confirmed" : "no"}
              >
                {chip}
              </Link>
            ) : load.ownPeople[pp.id] ? (
              <span data-testid="company-place-person-other-workspace">{chip}</span>
            ) : (
              <span data-testid="company-place-person-other-roster">{chip}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Everybody the count of people in the history holds. */
export async function CompanyHistoryPeople({
  locale,
  organizationId = null,
}: {
  locale: string;
  organizationId?: string | null;
}) {
  const load = await loadHistory(locale, organizationId);
  if (load.kind !== "ready") return null;
  const t = await getTranslations("companyWorkHistory");
  const people = peopleOfHistory(load.history.places, load.organizationId).map((p) => ({ ...p, id: p.personId }));
  return (
    <div className="flex flex-col gap-4" data-testid="company-history-people" data-people={people.length}>
      <h2 className="font-display text-2xl font-semibold text-text-primary">{t("stats.people")}</h2>
      {await whoWorked({ people, load, t })}
    </div>
  );
}

/** What one year of the timeline is made of: the places worked at that year,
 *  each opening its own records of that year. */
export async function CompanyYearHistory({
  locale,
  year,
  organizationId = null,
}: {
  locale: string;
  year: HistoryYear;
  organizationId?: string | null;
}) {
  const load = await loadHistory(locale, organizationId);
  if (load.kind !== "ready") return null;
  const t = await getTranslations("companyWorkHistory");
  const places = placesOfYear(load.history.places, year, load.organizationId);
  if (places.length === 0) {
    return (
      <Card variant="empty" compact data-testid="company-year-missing">
        <p className="text-sm text-text-secondary">{t("empty", { name: load.organizationName })}</p>
      </Card>
    );
  }
  const maxHours = Math.max(1, ...places.map((p) => p.dayHours));
  return (
    <div className="flex flex-col gap-4" data-testid="company-year" data-year={year}>
      <h2 className="font-display text-2xl font-semibold text-text-primary">
        {year === "undated" ? t("business.spanUnknown") : year}
      </h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {places.map((p) => (
          <li key={p.key} className="min-w-0">
            <PlaceTile p={p} t={t} locale={locale} maxHours={maxHours} organizationId={load.organizationId} year={year} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function PlaceTile({
  p,
  t,
  locale,
  maxHours,
  organizationId,
  year = null,
}: {
  p: PlaceGroup;
  t: Awaited<ReturnType<typeof getTranslations>>;
  locale: string;
  maxHours: number;
  organizationId: string | null;
  year?: HistoryYear | null;
}) {
  const hours = p.dayHours;
  const when = span(p.firstDate, p.lastDate, locale);
  const latest = p.records.map((r) => workDescription(r.text)).find((d) => d !== null) ?? null;
  return (
    <Link
      href={placeHref(p.key, organizationId, year) as "/dashboard"}
      data-testid="company-work-history-place"
      data-place={p.key}
      className="group flex h-full min-w-0 flex-col gap-3 rounded-card border border-ink-600 bg-ink-800/40 p-4 transition-colors hover:border-brand-blue"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2">
          <SemanticIcon concept="object" label={t("place")} className="h-5 w-5 shrink-0 text-brand-cyan" />
          <span className="truncate font-display text-lg font-semibold text-text-primary">{p.name ?? t("noPlaceName")}</span>
        </span>
        <span className="shrink-0 font-mono text-sm text-text-primary">{hoursText(hours)}</span>
      </span>
      <span
        className="h-1.5 w-full overflow-hidden rounded-full bg-ink-700"
        role="img"
        aria-label={t("hoursShare", { hours: hoursFigure(hours) })}
      >
        <span
          className="block h-full rounded-full bg-brand-cyan/70"
          style={{ width: `${Math.max(4, Math.round((hours / maxHours) * 100))}%` }}
        />
      </span>
      <span className="flex flex-wrap gap-x-4 gap-y-1 text-meta text-text-muted">
        {when ? <span>{when}</span> : null}
        <span>{t("people", { count: p.people.length })}</span>
        <span>{t("entries", { count: p.records.length })}</span>
        {p.periodHours > 0 ? (
          <span data-testid="company-work-history-place-period">
            {t("periodShort", { hours: nf(p.periodHours) })}
          </span>
        ) : null}
      </span>
      {latest ? (
        <span className="line-clamp-2 break-words text-sm leading-relaxed text-text-secondary">{latest}</span>
      ) : null}
      <span className="mt-auto text-meta font-semibold text-brand-blue">{t("open")} →</span>
    </Link>
  );
}

/** Detail of ONE place: who, when, what was done, hours — the same records,
 *  newest first, grouped by month, every one carrying its provenance. */
export async function CompanyPlaceHistory({
  locale,
  placeKey,
  organizationId = null,
  year = null,
  load: preloaded,
}: {
  locale: string;
  placeKey: string;
  /** Same rule as the overview: a named organization, else the active one. */
  organizationId?: string | null;
  /** Only this year's records of the place, when it was opened from a year. */
  year?: HistoryYear | null;
  load?: CompanyWorkHistoryLoad;
}) {
  const load = preloaded ?? (await loadHistory(locale, organizationId));
  if (load.kind === "hidden") return null;
  const t = await getTranslations("companyWorkHistory");
  if (load.kind === "unavailable") {
    return <p className="text-sm text-text-muted">{t("unavailable")}</p>;
  }
  const places = year === null ? load.history.places : placesOfYear(load.history.places, year, load.organizationId);
  const place = places.find((p) => p.key === placeKey);
  if (!place) {
    return (
      <Card variant="empty" compact data-testid="company-place-missing">
        <p className="text-sm text-text-secondary">{t("placeMissing")}</p>
      </Card>
    );
  }

  const byMonth = new Map<string, typeof place.records>();
  for (const r of place.records) {
    const m = (r.activityDate ?? r.periodStart ?? "").slice(0, 7) || "—";
    byMonth.set(m, [...(byMonth.get(m) ?? []), r]);
  }
  const when = span(place.firstDate, place.lastDate, locale);

  return (
    <div className="flex flex-col gap-5" data-testid="company-place" data-place={place.key}>
      <header className="flex flex-col gap-2">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">{t("place")}</p>
        <h2 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
          {place.name ?? t("noPlaceName")}
        </h2>
        <Provenance t={t} name={load.organizationName} />
        {load.truncated ? (
          <p className="text-meta leading-relaxed text-text-muted" data-testid="company-place-truncated">
            {t("truncated", { count: load.history.totalRecords })}
          </p>
        ) : null}
      </header>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Stat concept="time" value={hoursText(place.dayHours)} label={t("stats.dayHours")} />
        <Stat concept="person" value={String(place.people.length)} label={t("stats.people")} />
        <Stat concept="calendar" value={when ?? "—"} label={t("stats.period")} />
      </div>
      {place.periodHours > 0 ? (
        <p className="text-sm text-text-muted" data-testid="company-place-period">
          {t("periodAside", { hours: nf(place.periodHours) })}
        </p>
      ) : null}

      <Card compact data-testid="company-place-facts">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          {(
            [
              ["customer", false],
              ["address", place.scope.hasAddress],
              ["project", place.scope.hasProject],
            ] as const
          ).map(([k, present]) => (
            <div key={k} className="flex flex-col">
              <dt className="font-mono text-meta uppercase tracking-label text-text-muted">{t(`facts.${k}`)}</dt>
              <dd className="text-text-secondary">
                {k === "project" && place.scope.projectId ? (
                  /* The place's project, one door away (#3354). */
                  <Link
                    href={workspaceHref(`/dashboard/projects/${place.scope.projectId}`, load.organizationId) as "/dashboard"}
                    className="font-medium text-brand-blue hover:underline"
                    data-testid="company-place-project-link"
                  >
                    {t("facts.openProject")} →
                  </Link>
                ) : k === "address" && place.scope.addressText ? (
                  place.scope.addressText
                ) : present ? (
                  t("facts.linked")
                ) : (
                  t("facts.notInSource")
                )}
              </dd>
            </div>
          ))}
        </dl>
      </Card>

      <section className="flex flex-col gap-2" aria-label={t("whoWorked")} data-testid="company-place-people">
        <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("whoWorked")}</h3>
        {await whoWorked({ people: place.people, load, t })}
      </section>

      <section className="flex flex-col gap-4" aria-label={t("timeline")} data-testid="company-place-timeline">
        <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("timeline")}</h3>
        {[...byMonth.entries()].map(([month, recs]) => (
          <div key={month} className="flex flex-col gap-2">
            <h4 className="font-display text-lg font-semibold text-text-primary">
              {formatUtcDate(`${month}-01`, locale, { month: "long", year: "numeric" }) ?? month}
              <span className="ml-3 font-mono text-meta font-normal text-text-muted">
                {hoursText(recs.filter((r) => !isPeriodRecord(r)).reduce((s, r) => s + (r.hours ?? 0), 0))}
              </span>
            </h4>
            <ul className="flex flex-col gap-2">
              {recs.map((r) => (
                <li
                  key={r.id}
                  data-testid="company-place-entry"
                  className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-card border border-ink-600 bg-ink-800/40 px-4 py-3 sm:grid-cols-[8rem_1fr_auto]"
                >
                  <span className="font-mono text-meta text-text-muted">{recordWhen(r, locale) ?? "—"}</span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-medium text-text-primary">{r.personName ?? "—"}</span>
                    {workDescription(r.text) ? (
                      <span className="text-sm leading-relaxed text-text-secondary">{r.text}</span>
                    ) : isImportPlaceholderText(r.text) ? (
                      <span className="text-meta text-text-muted" data-testid="company-place-entry-no-description">
                        {t("descriptionNotInSource")}
                      </span>
                    ) : null}
                  </span>
                  <span className="font-mono text-sm text-text-primary">
                    {r.hours !== null ? `${formatHoursAsStated(r.hours)} h` : "—"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}

async function WorkspaceNotice({ organizationId, name }: { organizationId: string; name: string }) {
  let active: string | null = null;
  try {
    active = (await getWorkspaceContext()).activeWorkspaceId;
  } catch {
    active = null;
  }
  if (active === organizationId) return null;
  const t = await getTranslations("companyWorkHistory.business.workspace");
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-orange/40 bg-brand-orange/5 px-4 py-3"
      data-testid="business-history-workspace-notice"
    >
      <p className="text-sm text-text-secondary">{t("note", { name })}</p>
      <OpenWorkspaceButton
        organizationId={organizationId}
        label={t("open", { name })}
        pendingLabel={t("opening")}
        errorLabel={t("error")}
      />
    </div>
  );
}
