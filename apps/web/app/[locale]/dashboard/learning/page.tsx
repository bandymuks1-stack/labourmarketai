import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { Link } from "@/lib/i18n/navigation";
import { repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { reviewOrganizationAccess } from "@/lib/journal/review-scope";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { workspaceNoticeLabels } from "@/lib/navigation/workspace-notice-labels";
import { WorkspaceChangedNotice } from "@/components/app/organization/workspace-changed-notice";
import { Notice } from "@/components/ui/Notice";
import { setRequestLocale, getTranslations } from "next-intl/server";

import { createClient } from "@/lib/supabase/server";
import {
  listVisibleReviewItems,
  listManagedLearningPolicies,
} from "@/lib/learning/learning";
import { getManagedOrganizationIds } from "@/lib/company/managed-organizations";
import {
  LearningReviewSection,
  type LearningLabels,
} from "@/components/app/learning-review-section";
import { PageTitle } from "@/components/app/premium/page-title";
import { Explain } from "@/components/app/premium/grammar";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/learning", "learning.pageTitle");


/** A successful lookup with no worker is distinct from an unknown identity. */
async function readViewerWorkerId(supabase: Awaited<ReturnType<typeof createClient>>, profileId: string) {
  try {
    const { data, error } = await supabase.from("workers").select("id").eq("profile_id", profileId).maybeSingle();
    if (error) return undefined;
    return data === null ? null : data?.id;
  } catch {
    return undefined;
  }
}

/**
 * Learning — human-in-loop learning review surface (W6 Phase 1). Authenticated
 * dashboard surface: a worker sees suggestions about their own work
 * (transparency); an org manager reviews their org's queue and sees the
 * (default-OFF) auto-confirmation policy. RLS scopes every row to the caller.
 *
 * Honest degradation: until the owner applies the human_in_loop_learning
 * migration, the actions return `needs-migration` and the section shows a calm
 * "not available yet" state — never an error, never a fake suggestion. Learning
 * never confirms; only the audited spine RPC does, gated by live manager
 * authority.
 */
export default async function LearningPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{
    learningReview?: string | string[]; org?: string | string[];
    view?: string | string[]; after?: string | string[];
  }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = await searchParams;
  if (query?.learningReview !== undefined) {
    const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams);
    if (repeatedOrg) return repeatedOrg;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login?next=/${locale}/dashboard/learning`);

  const t = await getTranslations("learning");
  const tDisclosure = await getTranslations("common.disclosure");
  const tNotice = await getTranslations("auth.notifications");
  const unavailable = () => (
    <Notice title={<h1>{t("pageTitle")}</h1>} tone="warning" testId="learning-suggestion-unavailable"
      destination={{ href: "/dashboard/learning", label: t("allSuggestions") }}>
      {tNotice("recordUnavailable")}
    </Notice>
  );
  let focus: { reviewId: string; organizationId: string } | undefined;
  if (query?.learningReview !== undefined) {
    if (!isUuid(query.learningReview) || !isUuid(query.org)) return unavailable();
    const access = reviewOrganizationAccess(query.org, await getWorkspaceContext());
    if (access.kind === "changed" || access.kind === "read-failed") {
      const labels = await workspaceNoticeLabels();
      const title = <h1>{t("pageTitle")}</h1>;
      return access.kind === "changed"
        ? <WorkspaceChangedNotice state="changed" organizationId={access.organizationId} labels={labels} title={title} />
        : <WorkspaceChangedNotice state="read-failed" labels={labels} title={title} />;
    }
    if (access.kind !== "active") return unavailable();
    focus = { reviewId: query.learningReview.toLowerCase(), organizationId: query.org.toLowerCase() };
  }
  // A journal return is always exact. Neither a filter nor a continuation
  // can replace that linked suggestion with another person's decision.
  const pendingOnly = !focus && query?.view === "pending";
  const after = focus ? undefined : query?.after;
  if (!focus && query?.view !== undefined && !pendingOnly) return unavailable();
  if (after !== undefined && (typeof after !== "string" || !after)) return unavailable();
  const itemsResult = focus
    ? await listVisibleReviewItems(focus)
    : pendingOnly || typeof after === "string"
      ? await listVisibleReviewItems(undefined, { pendingOnly, after })
      : await listVisibleReviewItems();
  const nextCursor = itemsResult.kind === "ok" ? itemsResult.nextCursor : null;
  const policiesResult = focus ? await listManagedLearningPolicies(focus.organizationId) : await listManagedLearningPolicies();

  // The caller's own workers.id — rows about the viewer render as read-only
  // transparency rows (a subject never reviews suggestions about themselves).
  const items = itemsResult.kind === "ok" ? itemsResult.rows : null;
  const viewerWorkerId = items?.length ? await readViewerWorkerId(supabase, user.id) : null;
  const needsMigration =
    itemsResult.kind === "needs-migration" || policiesResult.kind === "needs-migration";
  if (focus && items && (items.length !== 1 || items[0]?.id !== focus.reviewId ||
      items[0].organizationId !== focus.organizationId || items[0].subjectWorkerId === viewerWorkerId)) {
    return unavailable();
  }
  const policies = policiesResult.kind === "ok"
    ? policiesResult.rows.filter((row) => !focus || row.organizationId === focus.organizationId)
    : [];
  const policiesUnreadable = policiesResult.kind !== "ok";

  // Manager authority comes from the app-side mirror of manages_organization()
  // — the same rule the learning_policy_settings RLS applies — NOT from the
  // presence of policy rows: a policy row exists only after someone set it, so
  // a manager of an organization with the untouched default (Off) has none.
  // A visible policy row also proves authority (RLS shows it only to a
  // manager or admin), so either signal counts.
  const isManager = policies.length > 0 || await getManagedOrganizationIds().then(
    (ids) => focus ? ids.includes(focus.organizationId) : ids.length > 0,
    () => false,
  );
  const tRetry = await getTranslations("homeRegions");
  const tPages = await getTranslations("projects.archiveToggle");
  const emptyContinuation = after && items?.length === 0 && !needsMigration
    ? (await getTranslations("cvOrganizationHistory"))("none")
    : null;

  const labels: LearningLabels = {
    notAvailable: t("notAvailable"),
    empty: t("empty"),
    readFailed: tNotice("recordReadFailed"),
    retry: tRetry("retry"),
    retrying: tRetry("retrying"),
    workerHeading: t("worker.heading"),
    workerIntro: t("worker.intro"),
    kind: {
      confirm_skill: t("kind.confirm_skill"),
      review_skill: t("kind.review_skill"),
      dismiss: t("kind.dismiss"),
    },
    skillFallback: t("skillFallback"),
    workerFallback: t("workerFallback"),
    noteLabel: t("noteLabel"),
    managerContextLink: t("managerContextLink"),
    ownContextLink: t("ownContextLink"),
    manager: {
      queueHeading: focus ? t("selectedSuggestion") : t("manager.queueHeading"),
      approve: t("manager.approve"),
      reject: t("manager.reject"),
      applyPolicy: t("manager.applyPolicy"),
      policyHeading: t("manager.policyHeading"),
      policyState: t("manager.policyState"),
      policyOff: t("manager.policyOff"),
      policyOn: t("manager.policyOn"),
      note: t("manager.note"),
      statusLabel: {
        pending: t("manager.status.pending"),
        approved: t("manager.status.approved"),
        rejected: t("manager.status.rejected"),
        superseded: t("manager.status.superseded"),
        auto_actioned: t("manager.status.auto_actioned"),
      },
    },
    errorGeneric: t("errorGeneric"),
    checkStatus: t("checkStatus"),
    policyDeclined: t("policyDeclined"),
    staleEntry: t("staleEntry"),
  };

  return (
    <div className="flex flex-col gap-4" data-testid="learning-page">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("pageTitle")}</PageTitle>
        <Explain summary={tDisclosure("details")}>
          <p>{t("pageLead")}</p>
          <p>{t("lead")}</p>
        </Explain>
      </header>
      {(focus || pendingOnly || after) && (
        <Link
          href="/dashboard/learning"
          className="ui-link inline-flex min-h-11 w-fit max-w-full items-center gap-2 text-sm font-medium text-brand-blue underline underline-offset-4"
        >
          <ArrowLeft aria-hidden className="size-4 shrink-0" />
          {t("allSuggestions")}
        </Link>
      )}
      {pendingOnly && !after && (
        <p className="text-sm font-medium text-text-primary">{t("manager.status.pending")}</p>
      )}
      {!focus && !needsMigration && items && viewerWorkerId !== undefined && ((!pendingOnly && isManager) || (pendingOnly && after)) && (
        <Link
          href="/dashboard/learning?view=pending"
          prefetch={false}
          className="ui-link inline-flex min-h-11 w-fit max-w-full items-center text-sm font-medium text-brand-blue underline underline-offset-4"
        >
          {t("manager.status.pending")}
        </Link>
      )}
      <LearningReviewSection
        partialPage={!!(nextCursor || after)}
        emptyContinuation={emptyContinuation && (tPages("next") + " · " + emptyContinuation)}
        initialItems={viewerWorkerId === undefined ? null : items}
        policies={policies}
        policiesUnreadable={policiesUnreadable}
        isManager={isManager}
        needsMigration={needsMigration}
        labels={labels}
        viewerWorkerId={viewerWorkerId ?? null}
      />
      {nextCursor && !needsMigration && viewerWorkerId !== undefined && (
        <Link
          href={`/dashboard/learning?${pendingOnly ? "view=pending&" : ""}after=${nextCursor}` as "/dashboard/learning"}
          prefetch={false}
          data-testid="learning-older"
          className="ui-link inline-flex min-h-11 w-fit max-w-full items-center text-sm font-medium text-brand-blue underline underline-offset-4"
        >
          {tPages("next")}
        </Link>
      )}
    </div>
  );
}
