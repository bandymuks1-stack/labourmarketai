import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/lib/i18n/navigation";
import type { QuickConfirmEntryView } from "@/components/app/quick-confirm-card";
import { QuickConfirmQueue } from "@/components/app/quick-confirm-queue";
import { quickConfirmEntryView } from "@/lib/journal/quick-confirm-model";
import { fetchQuickReviewQueue } from "@/lib/journal/review-queue";
import { groupByOrganization, outsideOrganizationQueueHref, REVIEW_ACCESS_HELP, reviewOrganizationAccess, reviewScopeOf, rowsInScope } from "@/lib/journal/review-scope";
import { Notice } from "@/components/ui/Notice";
import { UNKNOWN_REVIEW_ORGANIZATION } from "@/lib/journal/review-scope";
import {
  NO_PROJECT,
  chosenProject,
  projectChoices,
  rowsForProject,
  type ProjectChoice,
} from "@/lib/journal/review-project-filter";
import { Button } from "@/components/ui/Button";
import { chipLinkClassName } from "@/components/ui/Chip";
import { FilterBar } from "@/components/ui/FilterBar";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { getActiveOrganizationContext, getWorkspaceContext } from "@/lib/company/active-organization";
import { WorkspaceChangedNotice } from "@/components/app/organization/workspace-changed-notice";
import { workspaceNoticeLabels } from "@/lib/navigation/workspace-notice-labels";
import { fetchBatchExceptions } from "@/lib/journal/batch-review";
import { createClient } from "@/lib/supabase/server";
import { utcDayKey, utcTodayKey } from "@/lib/time/display";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { normalizeWorkspaceParam } from "@/lib/navigation/workspace-id";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/inbox/quick");


/** One-Tap Confirm (S3.5) — the manager's mobile-first confirm queue. Same
 *  gated reviewable set as the inbox, same write RPCs; this view only cuts
 *  the interaction down to one glance + one tap per entry (≤10s on a phone),
 *  with the reject path right next to it and a summarised batch confirm for
 *  the day. No auto-confirm: every confirmation is an explicit manager tap. */
export default async function QuickConfirmPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ project?: string | string[]; org?: string | string[]; organization?: string | string[] }>;
}) {
  const { locale } = await params;
  const sp = (await searchParams) ?? {};
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams, ["org", "organization"]);
  if (repeatedOrg) return repeatedOrg;
  const t = await getTranslations("journal");
  const tSkill = await getTranslations("skillNames");
  const tUnit = await getTranslations("productivityUnits");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  const scope = reviewScopeOf((await getActiveOrganizationContext()).activeOrganizationId);
  // `?org=` is the one workspace param (lib/navigation/workspace-href.ts);
  // `?organization=` is its older alias.
  // Parsed once (round 13): a UUID lowercased. A repeated or empty value
  // stays named (and matches nothing), never read as "no link".
  const rawNamed = sp.org ?? sp.organization;
  const named = rawNamed === undefined ? undefined : normalizeWorkspaceParam(rawNamed) ?? String(rawNamed);
  if (named !== undefined && (scope.kind !== "organization" || scope.organizationId !== named)) {
    const [review, labels] = await Promise.all([getTranslations("companyModel.today"), workspaceNoticeLabels()]);
    const workspace = await getWorkspaceContext();
    const target = workspace.workspaces.find((w) => w.kind === "organization" && w.id === named);
    // Not in an INCOMPLETE membership list: unknown, so try again, never
    // "unavailable" (decision 0022, PR #4014 round 6).
    return target
      ? <WorkspaceChangedNotice state="changed" organizationId={target.id} labels={labels}
          title={<h1>{review("reviewTitle")}</h1>} />
      : workspace.membershipsComplete === false
        ? <WorkspaceChangedNotice state="read-failed" labels={labels} title={<h1>{review("reviewTitle")}</h1>} />
      : <WorkspaceChangedNotice state="unavailable" labels={labels} title={<h1>{review("reviewTitle")}</h1>}
          unavailableDestination={{ href: REVIEW_ACCESS_HELP, label: review("reviewHelp") }} />;
  }
  if (named && scope.kind === "organization") {
    // The ONE review-organization check the detailed inbox runs (PR #4014
    // round 16): `reviewOrganizationAccess` → `reviewAuthorityForWorkspace`,
    // the review RPC's own rule (a governance role that operates OR a
    // managing engagement). An engagement-only read refused an authorized
    // governance reviewer here while the detailed inbox admitted them.
    const access = reviewOrganizationAccess(named, await getWorkspaceContext());
    if (access.kind === "no-review-access") {
      const review = await getTranslations("companyModel.today");
      return <Notice title={<h1>{review("reviewTitle")}</h1>}
        destination={{ href: REVIEW_ACCESS_HELP, label: review("reviewHelp") }}>{review("notReviewer")}</Notice>;
    }
    // Not answerable from the membership list (incomplete / not found):
    // unknown, never an empty queue (SEP-7).
    if (access.kind !== "active") {
      return <QuickConfirmQueue entries={[]} todays={[]} exceptions={{}} unavailable />;
    }
  }

  // FAILED ≠ EMPTY (SEP-7): a read that failed gets its own named state below,
  // never the "nothing to review" empty state.
  let queue: Awaited<ReturnType<typeof fetchQuickReviewQueue>> | null;
  try {
    queue = await fetchQuickReviewQueue();
  } catch {
    queue = null;
  }
  // ONE ORGANIZATION'S CONTEXT (decision 0024). The reviewable set spans every organization
  // the reader reviews. With an organization active, this page shows its entries only, the
  // same set its "waiting for approval" counts name, and says how many wait elsewhere.
  // With none active it shows every entry, grouped by organization and labelled on each
  // card, never one unlabelled pile.
  const scoped = rowsInScope(queue ?? [], scope);
  const coverage = scoped.unassigned > 0 ? await getTranslations("companyModel.today") : null;
  const groups = scope.kind === "all" ? groupByOrganization(scoped.rows) : [];
  const labelled = groups.length > 1 || groups.some((g) => g.organizationId === null);
  const organizationLabel = (name: string | null) => name ?? t("inbox.quick.unnamedOrganization");
  const inScope = scope.kind === "all" ? groups.flatMap((g) => g.rows) : scoped.rows;
  // BY PROJECT (?project=): the company reads one project's work reports. The
  // choices come from the queue itself; an unknown value shows everything.
  const choices = projectChoices(inScope);
  const chosen = chosenProject(sp.project, choices);
  const ordered = rowsForProject(inScope, chosen);
  // A card names its project whenever the list could mix projects.
  const projectLabelled = chosen === null && choices.length > 1;
  const projectLabel = (e: { projectId: string | null; projectName: string | null }) =>
    e.projectId
      ? t("inbox.quick.projectOnCard", { name: e.projectName ?? t("inbox.quick.projectUnnamed") })
      : t("inbox.quick.noProjectOnCard");
  const choiceLabel = (c: ProjectChoice) =>
    c.value === NO_PROJECT
      ? t("inbox.quick.projectNone", { n: c.count })
      : t("inbox.quick.projectOption", { name: c.name ?? t("inbox.quick.projectUnnamed"), n: c.count });
  const entries: QuickConfirmEntryView[] = ordered.map((e) => ({
    ...quickConfirmEntryView(e, tSkill, tUnit),
    ...(labelled ? { organization: organizationLabel(e.organizationName) } : {}),
    ...(projectLabelled ? { project: projectLabel(e) } : {}),
  }));

  // "Confirm all of today" — strictly the entries created today. "Today" is
  // the canonical UTC day (W12), the same day the entry is filed under
  // everywhere else; deriving it from the server's ambient zone made the batch
  // disagree with the date printed on the cards it was batching.
  const todayKey = utcTodayKey();
  const todays = entries.filter((e) => utcDayKey(e.createdAt) === todayKey);

  // Exceptions pyramid (DESIGN_SOUL §3): the REAL server-flagged exceptions
  // for the batch candidates, surfaced BEFORE the confirm click. RPC absent
  // → empty map (the write side then enforces nothing extra either).
  const exceptionMap =
    queue === null
      ? new Map<string, never>()
      : await fetchBatchExceptions(todays.map((e) => e.id));
  const exceptions = Object.fromEntries(exceptionMap);

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-5">
      <header className="flex flex-col gap-1.5">
        <PageTitle>{t("inbox.quick.title")}</PageTitle>
        <p className="text-xs leading-relaxed text-text-secondary">
          {t("inbox.quick.subtitle")}
        </p>
        {/* The detailed view of the SAME organization's queue (round 15): a
            quick queue opened for X (`org` / `organization`) leads to X's
            inbox (`/dashboard/inbox?org=X`, which reads `org` itself), so a
            switch made in another tab is answered there, never another
            organization's list. The account-wide inbox is not an
            organization destination, so `keepWorkspaceParam` would leave
            it bare: the binding is added directly. */}
        <Link
          href={(typeof named === "string" && named !== "" ? workspaceHref("/dashboard/inbox", named) : "/dashboard/inbox") as "/dashboard/inbox"}
          className={`${chipLinkClassName(false)} w-fit`}
          data-testid="quick-detailed-link"
        >
          {t("inbox.quick.detailedReview")} →
        </Link>
      </header>

      {labelled ? (
        <p className="text-sm leading-relaxed text-text-secondary" data-testid="quick-by-organization">
          {t("inbox.quick.byOrganization")}{" "}
          {groups.map((g) => `${organizationLabel(g.organizationName)}: ${g.rows.length}`).join(" · ")}
        </p>
      ) : null}
      {coverage && <Notice tone="warning" destination={{ href: UNKNOWN_REVIEW_ORGANIZATION, label: coverage("unassignedAction") }}>
        {coverage("unknownOrganization")}
      </Notice>}
      {scoped.elsewhere > 0 && scope.kind === "organization" ? (
        <Link href={outsideOrganizationQueueHref(scope.organizationId) as "/dashboard"} prefetch={false}
          className="flex min-h-11 items-center text-sm text-brand-blue hover:underline" data-testid="quick-elsewhere">
          {t("inbox.quick.elsewhere", { n: scoped.elsewhere })}
        </Link>
      ) : null}

      {/* Narrow to one project. A plain GET form: works without JavaScript,
          the choice is in the address and survives a reload. Shown only when
          there is something to choose between. */}
      {choices.length > 1 ? (
        <FilterBar
          as="form"
          method="get"
          label={t("inbox.quick.projectFilterLabel")}
          testId="quick-project-filter"
          filters={
            <div className="flex min-w-0 flex-col gap-1 max-sm:w-full">
              <Label htmlFor="quick-project">{t("inbox.quick.projectFilterLabel")}</Label>
              {typeof named === "string" && <input type="hidden" name="organization" value={named} />}
              <Select
                id="quick-project"
                name="project"
                defaultValue={chosen ?? ""}
                className="min-w-0 sm:w-72"
                data-testid="quick-project-select"
              >
                <option value="">{t("inbox.quick.projectAll", { n: inScope.length })}</option>
                {choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {choiceLabel(c)}
                  </option>
                ))}
              </Select>
            </div>
          }
          actions={
            <Button type="submit" variant="secondary" size="sm" data-testid="quick-project-show">
              {t("inbox.quick.projectShow")}
            </Button>
          }
          result={
            chosen !== null ? (
              <span data-testid="quick-project-result">
                {t("inbox.quick.projectResult", { shown: ordered.length, total: inScope.length })}
              </span>
            ) : undefined
          }
        />
      ) : null}

      {/* One client boundary that stays mounted across the post-tap
          revalidation, so the manager's receipt survives the queue emptying
          (empty state + batch + cards all live inside it). */}
      <QuickConfirmQueue
        entries={entries}
        todays={todays}
        exceptions={exceptions}
        unavailable={queue === null}
      />
    </div>
  );
}
