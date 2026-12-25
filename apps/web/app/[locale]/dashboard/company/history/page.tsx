import { setRequestLocale, getTranslations } from "next-intl/server";
import { FileSpreadsheet, ClipboardList } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { hasLiveHistoryReadGrantFor, requireCompanyOrHistoryGrant } from "@/lib/organization-evidence/history-read-access";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { EvidenceImportSection } from "@/components/app/evidence-import-section";
import { CompanyHistoryPeople, CompanyWorkHistory, CompanyPlaceHistory, CompanyYearHistory } from "@/components/app/organization/company-work-history";
import { PerformingCompanyPanel } from "@/components/app/organization/performing-company-panel";
import { EvidenceImportSessions } from "@/components/app/organization/evidence-import-sessions";
import { HistoricalPhotoImport } from "@/components/app/organization/historical-photo-import";
import { PageTitle } from "@/components/app/premium/page-title";
import { Fold } from "@/components/app/premium/grammar";
import { DetailsHashOpener } from "@/components/app/details-hash-opener";
import { HistoryQualitySection } from "@/components/app/organization/history-quality-section";
import { HistoryDuplicateReview } from "@/components/app/organization/history-duplicate-review";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { linkedWorkspaceNotice } from "@/lib/navigation/linked-workspace-notice";
import { linkedOrganizationOf } from "@/lib/auth/org-link-recovery";
import { rowWorkspaceOf } from "@/lib/navigation/workspace-href";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { parseHistoryYear } from "@/lib/organization-evidence/company-work-history";
import { normalizeWorkspaceParam } from "@/lib/navigation/workspace-id";
import { repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/history");


/**
 * ISTORIJA — the historical import door (owner IA correction 2026-09-16,
 * design/final/03 §2, §3 P0).
 *
 * THE canonical destination of "noriu įkelti istorinius duomenis". One
 * import engine (`lib/organization-evidence/import-core.ts`) stands behind
 * it: upload → inspect → detect structure → identify people / sites / dates /
 * hours / work → match what exists → PREPARE what is missing → detect
 * duplicates and contradictions → one preview → the human decides only the
 * real ambiguities → explicit commit → canonical records with provenance.
 *
 * The monthly hours grid (person × day) is a FORMAT this same engine reads
 * (`rowsFromTimesheetProposals`), so the operator's day-to-day hours surface
 * is linked from here as a neighbour, never as a second importer.
 *
 * `?evidenceSession=` keeps a staged source bookmarkable, exactly as the hub
 * did — the section itself decides everything else.
 */
export default async function CompanyHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams);
  if (repeatedOrg) return repeatedOrg;
  const sp = (await searchParams) ?? {};
  const rawOrg = normalizeWorkspaceParam(sp.org);
  // A legacy bookmark names the organization by NAME (round 10): resolved
  // only among the viewer's own workspaces, by exact name, to its id — so the
  // active organization's name opens the full page, never "unavailable".
  const org = rawOrg
    ? linkedOrganizationOf("/dashboard/company/history", rawOrg, await getWorkspaceContext())
    : null;
  // The access gate admits a `?org=` link to an organization the person
  // governs, from a workspace without the company space, as "recovery"
  // (round 11 — the same rule as the dashboard layout).
  const access = await requireCompanyOrHistoryGrant(locale, { linkedOrganization: org });
  const evidenceSession =
    typeof sp.evidenceSession === "string" && sp.evidenceSession.trim() !== ""
      ? sp.evidenceSession.trim()
      : undefined;
  const year = parseHistoryYear(sp.year);
  const people = sp.people === "1";
  const place =
    typeof sp.place === "string" && sp.place.trim() !== "" ? sp.place : undefined;
  const t = await getTranslations("organizationDoors.pages.history");
  const tQuality = await getTranslations("historyQuality");
  const tDup = await getTranslations("historyDuplicates");

  // A history READ grant (20261124053000): the recorded history only. No
  // quality fixes, duplicate decisions, performing-company panel, import,
  // sessions, photo import or neighbour doors: those act or lead to pages the
  // grant does not open.
  // A READ GRANT TO ANOTHER ORGANIZATION (round 12): a manager of B holding
  // a live grant to A, opening `?org=A`. A is not one of their workspaces, so
  // the membership notice below would say "unavailable"; the grant is
  // resolved FIRST and opens A's history read-only — the same view as a
  // grant-only reader: no write control, import or neighbour door.
  const readThroughGrant =
    access === "grant" ||
    (access === "full" &&
      org !== null &&
      rowWorkspaceOf(org, (await getWorkspaceContext()).workspaces) === null &&
      (await hasLiveHistoryReadGrantFor(org)));
  if (readThroughGrant) {
    return (
      <div className="flex flex-col gap-6" data-testid="company-history" data-access="read-grant">
        <header className="flex flex-col gap-1">
          <PageTitle>{t("title")}</PageTitle>
        </header>
        {/* A grant opens no workspace: no "open the workspace" switch here. */}
        <CompanyWorkHistory locale={locale} organizationId={org} workspaceNotice={false} />
        {place ? (
          <section id="company-place-detail" className="scroll-mt-20" data-testid="company-place-detail">
            <CompanyPlaceHistory locale={locale} placeKey={place} organizationId={org} year={year} />
          </section>
        ) : year !== null ? (
          <section id="company-year-detail" className="scroll-mt-20" data-testid="company-year-detail">
            <CompanyYearHistory locale={locale} year={year} organizationId={org} />
          </section>
        ) : people ? (
          <section id="company-people-detail" className="scroll-mt-20" data-testid="company-people-detail">
            <CompanyHistoryPeople locale={locale} organizationId={org} />
          </section>
        ) : null}
      </div>
    );
  }

  // RECOVERY (round 11): no company space here, but the link named an
  // organization the person governs. ONLY the switch renders — no history of
  // any organization, no import door. Opening it re-renders this page under
  // that workspace, where the ordinary gate decides.
  if (access === "recovery") {
    const recovery = org
      ? await linkedWorkspaceNotice(org, { testId: "company-history-workspace-notice" })
      : null;
    if (!recovery) {
      await requireRoleOrRedirect(locale, "company");
      return null;
    }
    return (
      <div className="flex flex-col gap-6" data-testid="company-history" data-access="workspace-recovery">
        <header className="flex flex-col gap-1">
          <PageTitle>{t("title")}</PageTitle>
        </header>
        {recovery}
      </div>
    );
  }

  // OPENED FOR ANOTHER WORKSPACE (PR #4014 round 9): a link named
  // organization A (`?org=`) while B is the active workspace. The recorded
  // history is A's read (the loader checks the caller may read A), but every
  // write below — quality fixes, duplicate decisions, the performing-company
  // panel, the import, its sessions and the photo import — acts on the ACTIVE
  // workspace, B. So they are not rendered: the page shows A's history under
  // the one "your workspace changed, open A" notice, and the import doors
  // return once A is the active workspace.
  const otherWorkspace = org
    ? await linkedWorkspaceNotice(org, { testId: "company-history-workspace-notice" })
    : null;
  if (otherWorkspace) {
    // The history read only for an organization that is STILL one of the
    // person's workspaces (round 11): a link to A after access to A was
    // revoked mid-session answers "unavailable" and renders no history.
    const stillTheirs = org ? rowWorkspaceOf(org, (await getWorkspaceContext()).workspaces) !== null : false;
    return (
      <div className="flex flex-col gap-6" data-testid="company-history" data-access="other-workspace">
        <header className="flex flex-col gap-1">
          <PageTitle>{t("title")}</PageTitle>
        </header>
        {otherWorkspace}
        {stillTheirs ? (
          <>
            <CompanyWorkHistory locale={locale} organizationId={org} workspaceNotice={false} />
            {place ? (
              <section id="company-place-detail" className="scroll-mt-20" data-testid="company-place-detail">
                <CompanyPlaceHistory locale={locale} placeKey={place} organizationId={org} year={year} />
              </section>
            ) : year !== null ? (
              <section id="company-year-detail" className="scroll-mt-20" data-testid="company-year-detail">
                <CompanyYearHistory locale={locale} year={year} organizationId={org} />
              </section>
            ) : people ? (
              <section id="company-people-detail" className="scroll-mt-20" data-testid="company-people-detail">
                <CompanyHistoryPeople locale={locale} organizationId={org} />
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6" data-testid="company-history">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("title")}</PageTitle>
        <a
          href="#history-quality"
          className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline"
          data-testid="company-history-quality-link"
        >
          {tQuality("link")} ↓
        </a>
      </header>

      {/* WHAT IS ALREADY ON RECORD — the committed history seen by place,
          before the door for adding more. */}
      <CompanyWorkHistory locale={locale} organizationId={org} />

      {/* ONE PLACE — the detail every place tile links to (`?place=` +
          #company-place-detail): who worked there, when, what, hours. Without
          it the tiles reloaded the same page and the people were unreachable. */}
      {place ? (
        <section id="company-place-detail" className="scroll-mt-20" data-testid="company-place-detail">
          <CompanyPlaceHistory locale={locale} placeKey={place} organizationId={org} year={year} />
        </section>
      ) : year !== null ? (
        <section id="company-year-detail" className="scroll-mt-20" data-testid="company-year-detail">
          <CompanyYearHistory locale={locale} year={year} organizationId={org} />
        </section>
      ) : people ? (
        <section id="company-people-detail" className="scroll-mt-20" data-testid="company-people-detail">
          <CompanyHistoryPeople locale={locale} organizationId={org} />
        </section>
      ) : null}

      {/* DATA QUALITY — what the import produced vs what was recognised,
          every recorded mismatch and its undo (owner 2026-10-14). */}
      <DetailsHashOpener targetId="history-quality" />
      <Fold id="history-quality" title={tQuality("title")} testId="history-quality-fold">
        <HistoryQualitySection locale={locale} />
      </Fold>

      {/* POSSIBLE DUPLICATES — the organization decides record by record;
          nothing changes automatically (owner 2026-10-21). */}
      <DetailsHashOpener targetId="history-duplicates" />
      <Fold id="history-duplicates" title={tDup("title")} testId="history-duplicates-fold">
        <HistoryDuplicateReview locale={locale} />
      </Fold>

      {/* WHO PERFORMED IT — only when this organization's books hold work that
          another organization of the same caller performed. */}
      <PerformingCompanyPanel locale={locale} />

      <div id="evidence-import-zone" className="scroll-mt-20">
        <EvidenceImportSection locale={locale} sessionId={evidenceSession} />
      </div>

      {/* YOUR IMPORTS — every source this organization has read, newest
          first, each a way back into the section above. Without it a session
          was reachable only by its bookmark (class F: rendered ≠ reachable). */}
      <EvidenceImportSessions locale={locale} activeSessionId={evidenceSession ?? null} />

      {/* HISTORICAL PHOTOS — source image files attached to a STATED record,
          place, person or the organization; provenance + date basis kept. */}
      <HistoricalPhotoImport />

      {/* Neighbouring doors of the same evidence: the hours surface (whose
          grid this engine also reads) and the evidence reports. */}
      <nav
        aria-label={t("hoursGridTitle")}
        className="grid gap-2 sm:grid-cols-2"
        data-testid="company-history-neighbours"
      >
        <Link
          href="/dashboard/hours"
          data-testid="company-history-hours-door"
          className="flex items-start gap-3 rounded-card border border-ink-600 bg-ink-800/40 px-4 py-3 transition-colors hover:border-brand-blue"
        >
          <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-brand-cyan" aria-hidden />
          <span className="font-semibold text-text-primary">{t("hoursDoor")} →</span>
        </Link>
        <Link
          href="/dashboard/reports/evidence"
          data-testid="company-history-evidence-reports-door"
          className="flex items-start gap-3 rounded-card border border-ink-600 bg-ink-800/40 px-4 py-3 transition-colors hover:border-brand-blue"
        >
          <ClipboardList className="mt-0.5 h-5 w-5 shrink-0 text-brand-cyan" aria-hidden />
          <span className="font-semibold text-text-primary">
            {t("evidenceReportsDoor")} →
          </span>
        </Link>
      </nav>
    </div>
  );
}
