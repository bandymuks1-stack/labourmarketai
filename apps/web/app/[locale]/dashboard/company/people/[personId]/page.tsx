import { notFound } from "next/navigation";
import { PageTitle } from "@/components/app/premium/page-title";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { requireCompanyOrHistoryGrant } from "@/lib/organization-evidence/history-read-access";
import { requireRoleOrRedirect } from "@/lib/auth/require-role";
import { linkedWorkspaceNotice } from "@/lib/navigation/linked-workspace-notice";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { Card } from "@/components/ui/Card";
import { SemanticIcon } from "@/components/app/semantic-icon";
import { PersonImportedHistory } from "@/components/app/people/person-imported-history";
import { CvComparison } from "@/components/app/organization/cv-comparison";
import { PersonHistorySummaryBlock } from "@/components/app/organization/person-history-summary";
import { EvidenceMediaStrip } from "@/components/app/evidence-media-strip";
import { LinkedDocuments } from "@/components/app/linked-documents";
import { HistoricalPersonProfileBlock } from "@/components/app/organization/historical-person-profile";
import {
  filterPersonRecords,
  parsePersonRecordFilter,
  personRecordsHref,
} from "@/lib/organization-evidence/person-history-summary";
import { formatUtcDate } from "@/lib/time/display";
import { loadCompanyPerson } from "@/lib/organization-evidence/company-person-read";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { normalizeWorkspaceParam } from "@/lib/navigation/workspace-id";
import { repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/company/people/[personId]");


export const dynamic = "force-dynamic";

/**
 * THE HISTORICAL PERSON CARD — company side, keyed on the ROSTER ROW
 * (`organization_people.id`), not on an account (2026-10-07).
 *
 * Owner invariant: organization-provided historical worker data exists BEFORE
 * account claim. A person the organization recorded — with no account at all —
 * therefore has a card here: who they were to the organization, every record it
 * supplied (including records tied to no known project or place), the stated
 * hours, the work by place, and the skills the organization's own words point
 * to. Claiming later links an account and gives the PERSON control; nothing on
 * this page waits for it, and nothing here asks for a fee or for any
 * third-party or owner sign-off.
 *
 * Authority: managers of the SUPPLYING organization only. The roster row is
 * read under the caller's RLS and bound to the caller's active governed
 * organization; another organization's manager (or an id from another
 * organization) gets a 404, never data. Read-only.
 *
 * Honesty: every figure is labelled "organization-provided, not independently
 * verified"; a failed read is said, never rendered as "no history".
 */
export default async function CompanyPersonHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; personId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, personId } = await params;
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams);
  if (repeatedOrg) return repeatedOrg;
  const sp = (await searchParams) ?? {};
  const org = normalizeWorkspaceParam(sp.org);
  // A `?org=A` link from a workspace without the company space, naming an
  // organization the person governs, is admitted as "recovery" (PR #4014
  // round 12 — the same rule as the dashboard layout and the history page).
  const access = await requireCompanyOrHistoryGrant(locale, { linkedOrganization: org });
  if (access === "recovery") {
    // ONLY the switch renders — nothing of the card. Opening it re-renders
    // this page under that workspace, where the ordinary gate decides.
    const recovery = org ? await linkedWorkspaceNotice(org, { testId: "company-person-workspace-notice" }) : null;
    if (!recovery) {
      await requireRoleOrRedirect(locale, "company");
      return null;
    }
    return (
      <div className="flex flex-col gap-4" data-testid="company-person" data-state="workspace-recovery">
        {recovery}
      </div>
    );
  }
  // A history READ grant (20261124053000) sees the recorded history only: no
  // link to the person's own profile, no photos, no documents, and the way
  // back is the company history, the one other page the grant opens.
  const readGrant = access === "grant";

  const t = await getTranslations("companyPerson");
  const tRel = await getTranslations("evidenceImport.relationship");
  const tLinked = await getTranslations("linkedDocuments");

  const load = await loadCompanyPerson(locale, personId, org);
  if (load.kind === "hidden" || load.kind === "not-found") notFound();
  // THE GRANT'S SCOPE, WHICHEVER WAY IT WAS REACHED (PR #4014 round 15): a
  // manager of B reading A's card through A's history read grant (`?org=A`,
  // `load.readOnly`) has the same scope as a grant-only reader — the recorded
  // history. No link to the person's own profile (B's manager may see that
  // profile through B; A's card must not lead there), no photos, no
  // documents, and the way back is A's history.
  const grantScoped = readGrant || (load.kind === "ready" && load.readOnly === true);

  const back = (
    <Link
      href={
        (grantScoped
          ? `/dashboard/company/history${org ? `?org=${encodeURIComponent(org)}` : ""}`
          : "/dashboard/company/people") as "/dashboard"
      }
      className="inline-flex w-fit items-center gap-1.5 text-sm text-text-secondary hover:text-text-primary"
      data-testid="company-person-back"
    >
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
      {t("back")}
    </Link>
  );

  if (load.kind === "unavailable") {
    return (
      <div className="flex flex-col gap-4" data-testid="company-person" data-state="unavailable">
        {back}
        <Card variant="error" compact>
          <p className="text-sm text-text-secondary" data-testid="company-person-unavailable">
            {t("unavailable")}
          </p>
        </Card>
      </div>
    );
  }

  // THE CARD'S ORGANIZATION IS THE ACTIVE ONE (PR #4014 round 13). A manager
  // of A and B who reopens A's card (`?org=A`) after switching to B must not
  // see A's record under B's workspace: a governed card of another
  // organization renders only the "your workspace changed, open A" notice,
  // nothing of the record. A read-grant card is not a workspace's and is not
  // compared.
  if (!load.readOnly) {
    const active = (await getWorkspaceContext()).activeWorkspaceId ?? "";
    if (load.organizationId.toLowerCase() !== active.toLowerCase()) {
      const changed = await linkedWorkspaceNotice(load.organizationId, { testId: "company-person-workspace-notice" });
      return (
        <div className="flex flex-col gap-4" data-testid="company-person" data-state="workspace-changed">
          {changed ?? (
            <Card variant="error" compact>
              <p className="text-sm text-text-secondary" data-testid="company-person-unavailable">
                {t("unavailable")}
              </p>
            </Card>
          )}
        </div>
      );
    }
  }

  const { person, organizationName } = load;
  // A month, a place or a skill of the card opens its own records below.
  const filter = parsePersonRecordFilter(sp);
  const skills = load.signals.kind === "ok" ? load.signals.signals : [];
  const tSkill = await getTranslations("skillNames");
  const filterLabel =
    filter === null
      ? null
      : filter.kind === "month"
        ? (formatUtcDate(`${filter.value}-01`, locale, { month: "long", year: "numeric" }) ?? filter.value)
        : filter.kind === "place"
          ? (load.summary.history.places.find((p) => p.key === filter.value)?.name ?? t("places.none"))
          : tSkill.has(filter.value)
            ? tSkill(filter.value)
            : filter.value;
  // What the card may SAY about the account link: "linked" only on the person's
  // own confirmation (the open-profile link has the same rule). An older row
  // marked linked without it reads as a link that still awaits the person.
  const claimState = person.linkedWorkerId
    ? "linked"
    : person.linkState === "linked"
      ? "link_proposed"
      : person.linkState;
  const relationship = person.relationshipKind
    ? tRel.has(person.relationshipKind)
      ? tRel(person.relationshipKind)
      : person.relationshipKind
    : null;

  return (
    <div
      className="flex flex-col gap-6"
      data-testid="company-person"
      data-state="ready"
      data-link-state={person.linkState}
    >
      {back}
      <header className="flex flex-col gap-2">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">{t("eyebrow")}</p>
        <PageTitle data-testid="company-person-name">{person.name || "—"}</PageTitle>
        {relationship ? (
          <p className="text-sm text-text-secondary" data-testid="company-person-relationship">
            {relationship}
          </p>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta leading-relaxed text-text-muted" data-testid="company-person-provenance">
          <span className="inline-flex items-center gap-1 rounded-full border border-ink-500 px-2 py-0.5 font-mono uppercase tracking-label text-text-secondary">
            <SemanticIcon concept="historical" label={t("badge")} className="h-3 w-3" />
            {t("badge")}
          </span>
          <span>{t("provenance", { name: organizationName })}</span>
        </p>
        {/* THE CLAIM STATUS — information, never a gate on the history. */}
        <p className="text-sm text-text-secondary" data-testid="company-person-claim" data-link-state={claimState}>
          {t(`claim.${claimState}` as never)}
          {person.linkedWorkerId && !grantScoped ? (
            <>
              {" "}
              <Link
                href={`/dashboard/people/${person.linkedWorkerId}` as "/dashboard"}
                className="font-medium text-brand-blue hover:underline"
                data-testid="company-person-open-profile"
              >
                {t("claim.openProfile")} →
              </Link>
            </>
          ) : null}
        </p>
      </header>

      {load.truncated ? (
        <p className="text-meta text-text-muted" data-testid="company-person-truncated">
          {t("truncated", { count: load.records.length })}
        </p>
      ) : null}

      <PersonHistorySummaryBlock
        summary={load.summary}
        signals={load.signals}
        locale={locale}
        personId={person.id}
        organizationId={load.organizationId}
      />

      {/* THE SAME PERSON, TWO CVs — the organization's own view of the
          history it recorded (not the person's public profile). */}
      <CvComparison
        personName={person.name || "—"}
        relationship={relationship}
        organizationName={organizationName}
        summary={load.summary}
        signals={load.signals}
        locale={locale}
        personId={person.id}
        organizationId={load.organizationId}
      />

      {/* THE LIVING PROFILE - Work Intelligence, the Living CV's organization
          history and the fit to this organization's own needs, built from the
          same history before any claim (decision 0020). */}
      {load.profile ? (
        <HistoricalPersonProfileBlock profile={load.profile} locale={locale} personId={person.id}
          grantOrganizationId={grantScoped ? load.organizationId : null}
          organizationId={load.organizationId} />
      ) : null}

      <PersonImportedHistory
        organizationPersonIds={[person.id]}
        records={{ list: filterPersonRecords(load.records, filter, skills), truncated: false }}
        narrowed={
          filterLabel
            ? {
                label: filterLabel,
                clearLabel: (await getTranslations("marketplace"))("filterClear"),
                clearHref: personRecordsHref(person.id, load.organizationId, null),
              }
            : undefined
        }
        showEmpty
        locale={locale}
      />

      {/* Photos the organization supplied for this person, by their stated anchor. */}
      {grantScoped ? null : (
        <EvidenceMediaStrip locale={locale} anchor={{ kind: "person", organizationPersonId: person.id }} />
      )}

      {/* Register documents linked to the person's WORKER record. Documents attach to a worker,
          so this exists only once the roster record is linked - said, not hidden. */}
      {grantScoped ? null : person.linkedWorkerId ? (
        <LinkedDocuments
          organizationId={load.organizationId}
          scope={{ kind: "worker", workerId: person.linkedWorkerId }}
        />
      ) : (
        <p className="text-meta text-text-muted" data-testid="linked-documents-not-linked">
          {tLinked("personNotLinked")}
        </p>
      )}
    </div>
  );
}
