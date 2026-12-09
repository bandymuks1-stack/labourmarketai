import { redirect } from "next/navigation";
import {
  Activity, BadgeCheck, Bot, Building, ChartNoAxesColumnIncreasing, ClipboardCheck,
  ClipboardList, ContactRound, CreditCard, FileText, FlaskConical, Gauge, Globe,
  Headset, Inbox, KeyRound, Languages, ListChecks, ListTodo, ListTree, LockKeyhole,
  MessagesSquare, Rocket, Rss, ScanLine, Settings, ShieldCheck, Target, TrendingUp,
  UserSearch, Users, Waypoints, Workflow,
} from "lucide-react";
import { setRequestLocale, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Link } from "@/lib/i18n/navigation";
import { PrivacyRequestsSection } from "@/components/admin/privacy-requests-section";
import { VacancySourcesSection } from "@/components/admin/vacancy-sources-section";
import { listCompanyNeedIntakes } from "@/lib/admin/company-need-intakes";
import { intakeOverdueHours, unhandledIntakeSummary } from "@/lib/admin/company-need-intake-shared";
import { listDeliveryProblems } from "@/lib/email/platform-email-delivery-store";
import { requireSuperadmin } from "@/lib/auth/superadmin";
import { createClient } from "@/lib/supabase/server";
import { getDemandDraftCounts } from "@/lib/demand/demand-drafts";
import { countRequestsForAdminReview, listRequestsForAdminReview } from "@/lib/buyer/admin-request-review";
import { getFollowUpQueue } from "@/lib/followup/follow-up-tasks";
import { getLeadIntakeOverview } from "@/lib/sales/lead-intake";
import { getLaunchSignals } from "@/lib/admin/launch-signals";
import { AdminLaunchBoard } from "@/components/app/admin-launch-board";
import {
  ExperienceModerationPanel,
  ExperienceQueueLinks,
  selectedExperienceQueue,
} from "./experience-moderation-panel";
import { FollowUpQueuePanel } from "@/components/app/follow-up-queue-panel";
import { SalesIntakePanel } from "@/components/app/sales-intake-panel";
import type { AdminReviewPriorityStatus } from "@/lib/buyer/admin-review-priority";
import type { ExtractionReadiness } from "@/lib/buyer/attachment-readiness";
import { HashTabRedirect } from "@/components/app/hash-tab-redirect";
import { PageBack } from "@/components/app/premium/page-back";
import { PremiumActionDeck, type PremiumActionIcon } from "@/components/ui/premium-action-card";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

type AdminQuery = {
  area?: string | string[];
  view?: string | string[];
  item?: string | string[];
  deletionPlanFor?: string | string[];
  privacyReviewNotice?: string | string[];
};

type AdminPageProps = {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<AdminQuery>;
};

type InlineView =
  | "overview"
  | "people"
  | "request-review"
  | "draft-demand"
  | "vacancy-sources"
  | "launch"
  | "privacy"
  | "follow-ups"
  | "sales-intake";

type AdminLink = {
  labelKey: string;
  icon: PremiumActionIcon;
  testId?: string;
  internal?: boolean;
} & ({ view: InlineView } | { href: string });

type AdminArea = {
  key: string;
  labelKey: string;
  icon: PremiumActionIcon;
  links: readonly AdminLink[];
};

const ADMIN_PATH = "/dashboard/admin";
const VIEW_BY_ANCHOR = {
  "request-review": "request-review",
  "admin-recent-users": "people",
  "admin-privacy-requests-heading": "privacy",
};

const OVERVIEW_LINK = {
  view: "overview",
  labelKey: "admin.room.groups.overview.title",
  icon: Activity,
} as const satisfies AdminLink;
const OVERVIEW_HREF = `${ADMIN_PATH}?view=${OVERVIEW_LINK.view}`;

const ADMIN_AREAS: readonly AdminArea[] = [
  {
    key: "people",
    labelKey: "admin.room.groups.people.title",
    icon: Users,
    links: [{ view: "people", labelKey: "admin.recent.title", icon: ContactRound }],
  },
  {
    key: "companies",
    labelKey: "admin.room.groups.companies.title",
    icon: Building,
    links: [
      { href: "/dashboard/admin/company-verification", labelKey: "admin.hub.companyVerification", icon: BadgeCheck, testId: "admin-tools-hub-company-verification" },
    ],
  },
  {
    key: "demand",
    labelKey: "admin.room.groups.demand.title",
    icon: ClipboardList,
    links: [
      { view: "request-review", labelKey: "admin.requestReview.title", icon: ClipboardCheck },
      { view: "draft-demand", labelKey: "admin.drafts.title", icon: FileText },
      { href: "/dashboard/admin/need-structuring", labelKey: "needStructuring.pageTitle", icon: ListTree, testId: "admin-tools-hub-need-structuring" },
      { href: "/dashboard/admin/company-need-intakes", labelKey: "admin.companyNeedIntakes.title", icon: Inbox, testId: "admin-tools-hub-company-need-intakes" },
      { href: "/dashboard/admin/pipeline", labelKey: "crmPipeline.title", icon: Workflow, testId: "admin-tools-hub-pipeline" },
    ],
  },
  {
    key: "matching",
    labelKey: "admin.room.groups.matching.title",
    icon: Waypoints,
    links: [
      { href: "/dashboard/admin/matching", labelKey: "admin.hub.matching", icon: Target, testId: "admin-tools-hub-matching" },
      { href: "/dashboard/admin/candidate-pool", labelKey: "candidatePool.title", icon: UserSearch, testId: "admin-tools-hub-candidate-pool" },
    ],
  },
  {
    key: "marketSignals",
    labelKey: "admin.room.groups.marketSignals.title",
    icon: ChartNoAxesColumnIncreasing,
    links: [
      { href: "/dashboard/admin/market", labelKey: "admin.hub.market", icon: TrendingUp, testId: "admin-tools-hub-market" },
      { href: "/dashboard/admin/league", labelKey: "admin.hub.league", icon: Globe, testId: "admin-tools-hub-league" },
      { view: "vacancy-sources", labelKey: "vacancySources.admin.title", icon: Rss },
    ],
  },
  {
    key: "quality",
    labelKey: "admin.room.groups.quality.title",
    icon: ShieldCheck,
    links: [
      { view: "launch", labelKey: "admin.launch.title", icon: Rocket },
      { href: "/dashboard/admin/launch-readiness", labelKey: "adminLaunchReadiness.title", icon: ListChecks, testId: "admin-tools-hub-launch-readiness" },
      { href: "/dashboard/admin/readiness", labelKey: "admin.hub.readiness", icon: Gauge, testId: "admin-tools-hub-readiness" },
      { href: "/dashboard/admin/telemetry", labelKey: "admin.hub.telemetry", icon: Activity, internal: true },
      { href: "/dashboard/admin/pilots", labelKey: "adminPilots.title", icon: FlaskConical, testId: "admin-tools-hub-pilots", internal: true },
      { href: "/dashboard/admin/language-feedback", labelKey: "admin.hub.languageFeedback", icon: Languages },
      { href: "/dashboard/admin/project-truth", labelKey: "admin.hub.projectTruth", icon: ScanLine, testId: "admin-tools-hub-project-truth", internal: true },
    ],
  },
  {
    key: "operations",
    labelKey: "admin.room.groups.operations.title",
    icon: Settings,
    links: [
      { view: "privacy", labelKey: "admin.privacyRequests.title", icon: LockKeyhole },
      { view: "follow-ups", labelKey: "followUp.title", icon: ListTodo, internal: true },
      { view: "sales-intake", labelKey: "salesIntake.title", icon: Inbox },
      { href: "/dashboard/admin/support", labelKey: "admin.hub.support", icon: Headset },
      { href: "/dashboard/admin/billing", labelKey: "admin.hub.billing", icon: CreditCard, testId: "admin-tools-hub-billing" },
      { href: "/dashboard/admin/agent-os", labelKey: "admin.hub.agentOs", icon: Bot, internal: true },
      { href: "/dashboard/communication", labelKey: "admin.hub.communication", icon: MessagesSquare },
      { href: "/legal/data-access#matrix", labelKey: "admin.hub.permissionMatrix", icon: KeyRound, testId: "admin-tools-hub-permission-matrix" },
    ],
  },
];

function findAdminFunction(value: unknown) {
  if (value === OVERVIEW_LINK.view) return { area: null, link: OVERVIEW_LINK };
  for (const area of ADMIN_AREAS) {
    for (const link of area.links) {
      if ("view" in link && link.view === value) return { area, link };
    }
  }
}

function selectedAdminFunction(query: AdminQuery) {
  return findAdminFunction(query.view)
    ?? (typeof query.deletionPlanFor === "string" || typeof query.privacyReviewNotice === "string"
      ? findAdminFunction("privacy")
      : undefined);
}

function selectedAdminArea(value: unknown) {
  return ADMIN_AREAS.find((area) => area.key === value);
}

export async function generateMetadata(props: AdminPageProps) {
  const query = (await props.searchParams) ?? {};
  const view = selectedExperienceQueue(query.view)
    ?? selectedAdminFunction(query)?.link
    ?? (query.area === OVERVIEW_LINK.view ? OVERVIEW_LINK : selectedAdminArea(query.area))
    ?? { labelKey: "admin.title" };
  return dashboardPageMetadata("/dashboard/admin", view?.labelKey)(props);
}

/** Stable display order for the file-readiness summary. */
const READINESS_KINDS: readonly ExtractionReadiness[] = [
  "future_readable_text_file",
  "future_pdf_reader_needed",
  "future_ocr_needed",
  "manual_review_only",
];

/** Priority-chip tone for the admin manual-review list. */
const REVIEW_PRIORITY_CHIP: Record<AdminReviewPriorityStatus, string> = {
  review_ready:
    "rounded-full bg-state-success/15 px-2 py-0.5 text-meta text-state-success",
  manual_review_needed:
    "rounded-full bg-brand-blue/15 px-2 py-0.5 text-meta text-brand-blue",
  missing_description:
    "rounded-full bg-state-warning/15 px-2 py-0.5 text-meta text-state-warning",
  missing_files:
    "rounded-full bg-ink-700/40 px-2 py-0.5 text-meta text-text-muted",
};

/**
 * Type-escape for the `profile_skill_claims` table — the generated `Database`
 * type doesn't carry it until `pnpm db:types` re-runs against prod. Same
 * pattern as `lib/profile/profile-skill-claims.ts`.
 */
function claims(supabase: SupabaseClient) {
  return (
    supabase as unknown as {
      from: (name: string) => ReturnType<SupabaseClient["from"]>;
    }
  ).from("profile_skill_claims");
}

/** Select the operator's destination after admission and before any private reader runs. */
export default async function AdminDashboardPage({ params, searchParams }: AdminPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireSuperadmin(locale);
  const query = (await searchParams) ?? {};
  const moderation = selectedExperienceQueue(query.view);
  const selected = selectedAdminFunction(query);
  const area = selectedAdminArea(query.area);
  if (!moderation && !selected && query.area === OVERVIEW_LINK.view) {
    redirect(`/${locale}${OVERVIEW_HREF}`);
  }
  const t = await getTranslations();
  const current = moderation?.id ?? selected?.link.view ?? "directory";

  return (
    <div className={`flex min-w-0 flex-col ${!moderation && !selected && !area ? "gap-2 sm:gap-6" : "gap-6"}`} data-testid="admin-dashboard">
      <HashTabRedirect tabByAnchor={VIEW_BY_ANCHOR} current={current} param="view" />
      {moderation ? (
        <ExperienceModerationPanel view={moderation} item={query.item} />
      ) : selected ? (
        <>
          <PageBack href={selected.area ? `${ADMIN_PATH}?area=${selected.area.key}` : ADMIN_PATH} prefetch={false} data-testid="admin-function-back">
            {t(selected.area?.labelKey ?? "admin.title")}
          </PageBack>
          <AdminFunction view={selected.link.view} locale={locale} query={query} />
        </>
      ) : area ? (
        <>
          <header className="flex flex-col gap-3">
            <PageBack href={ADMIN_PATH} prefetch={false} data-testid="admin-area-back">{t("admin.title")}</PageBack>
            <PageTitle>{t(area.labelKey)}</PageTitle>
          </header>
          <PremiumActionDeck
            ariaLabel={t(area.labelKey)}
            layout="list"
            testId="admin-area-functions"
            items={area.links.map((link) => {
              const href = "view" in link ? `${ADMIN_PATH}?view=${link.view}` : link.href;
              return {
                key: href,
                href,
                label: t(link.labelKey),
                icon: link.icon,
                hint: link.internal ? t("admin.room.internalBadge") : undefined,
                hintAlways: true,
                prefetch: false,
                testId: "view" in link ? `admin-function-${link.view}` : link.testId,
              };
            })}
          />
        </>
      ) : (
        <>
          <PageTitle>{t("admin.title")}</PageTitle>
          <ExperienceQueueLinks />
          <PremiumActionDeck
            ariaLabel={t("admin.title")}
            layout="directory"
            testId="admin-control-areas"
            items={[
              {
                key: OVERVIEW_LINK.view,
                href: OVERVIEW_HREF,
                label: t(OVERVIEW_LINK.labelKey),
                icon: OVERVIEW_LINK.icon,
                prefetch: false,
                testId: "admin-function-overview",
              },
              ...ADMIN_AREAS.map((entry) => ({
                key: entry.key,
                href: `${ADMIN_PATH}?area=${entry.key}`,
                label: t(entry.labelKey),
                icon: entry.icon,
                prefetch: false,
                testId: `admin-area-${entry.key}`,
              })),
            ]}
          />
        </>
      )}
    </div>
  );
}

async function AdminFunction({ view, locale, query }: { view: InlineView; locale: string; query: AdminQuery }) {
  switch (view) {
    case "overview":
      return <AdminOverview />;
    case "people":
      return <AdminRecentPeople />;
    case "request-review":
      return <AdminRequestReview />;
    case "draft-demand":
      return <AdminDemandDrafts />;
    case "follow-ups":
      return <FollowUpQueuePanel data={await getFollowUpQueue()} />;
    case "sales-intake":
      return <SalesIntakePanel data={await getLeadIntakeOverview()} />;
    case "launch":
      return <AdminLaunchBoard signals={await getLaunchSignals(await createClient())} />;
    case "vacancy-sources":
      return <VacancySourcesSection />;
    case "privacy":
      return <PrivacyRequestsSection
        locale={locale}
        deletionPlanFor={typeof query.deletionPlanFor === "string" ? query.deletionPlanFor : null}
        reviewNotice={typeof query.privacyReviewNotice === "string" ? query.privacyReviewNotice : null}
      />;
  }
}

const PREVIEW_COUNT = 5;

async function AdminOverview() {
  const t = await getTranslations("admin");
  const supabase = await createClient();

  // Aggregate counts. Single head queries; admin RLS allows broad SELECT.
  const { count: profileCount } = await supabase
    .from("profiles")
    .select("id", { count: "exact", head: true });

  // Honest "incomplete" proxy: profiles with no profile_text yet.
  const { count: incompleteCount } = await supabase
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .is("profile_text", null);

  // Companies count — defensive: if the read is unavailable, render "—".
  const { count: companyCount, error: companyErr } = await supabase
    .from("companies")
    .select("id", { count: "exact", head: true });

  const { count: claimsTotal } = await claims(supabase).select("id", {
    count: "exact",
    head: true,
  });

  const draftCounts = await getDemandDraftCounts();
  const draftsTotal =
    draftCounts.company_request +
    draftCounts.agency_offer +
    draftCounts.buyer_request;

  const reviewCount = await countRequestsForAdminReview(supabase);

  const num = (n: number | null | undefined) =>
    typeof n === "number" ? n.toLocaleString() : "—";

  // UNHANDLED REQUESTS and E-MAILS THAT DID NOT GO OUT (owner P0 2026-11-13).
  // Both read 0 when their source cannot be read here — the queue page itself
  // names that state; this band never invents urgency.
  const intakeList = await listCompanyNeedIntakes();
  const intakeOverdueAfter = intakeOverdueHours();
  const unhandledRequests = unhandledIntakeSummary(
    intakeList.kind === "ok" ? intakeList.rows : [],
    Date.now(),
    intakeOverdueAfter,
  );
  const deliveryProblems = await listDeliveryProblems();
  const failedEmails = deliveryProblems.kind === "ok" ? deliveryProblems.failed : [];
  const waitingEmails = deliveryProblems.kind === "ok" ? deliveryProblems.waiting : [];
  const waitedLabel = (hours: number | null): string =>
    hours === null
      ? "—"
      : hours < 48
        ? t("companyNeedIntakes.age.hours", { count: hours })
        : t("companyNeedIntakes.age.days", { count: Math.floor(hours / 24) });

  // Each nonzero count links to its operator queue.
  const attention: { key: string; label: string; count: number; href: string; note?: string; overdue?: boolean }[] = [
    {
      key: "unhandledRequests",
      label: t("room.kpi.unhandledRequests"),
      count: unhandledRequests.count,
      href: "/dashboard/admin/company-need-intakes",
      note:
        unhandledRequests.overdueCount > 0
          ? t("companyNeedIntakes.overdueCount", { count: unhandledRequests.overdueCount, hours: intakeOverdueAfter })
          : t("companyNeedIntakes.oldestWaiting", { age: waitedLabel(unhandledRequests.oldestWaitingHours) }),
      overdue: unhandledRequests.overdueCount > 0,
    },
    {
      key: "emailFailures",
      label: t("room.kpi.emailFailures"),
      count: failedEmails.length,
      href: "/dashboard/admin?view=overview#admin-email-delivery",
      overdue: true,
    },
    {
      key: "reviewQueue",
      label: t("room.kpi.reviewQueue"),
      count: reviewCount,
      href: "/dashboard/admin?view=request-review#request-review",
    },
    {
      key: "peopleIncomplete",
      label: t("room.kpi.peopleIncomplete"),
      count: incompleteCount ?? 0,
      href: "/dashboard/admin?view=people#admin-recent-users",
    },
    {
      key: "demand",
      label: t("room.kpi.demand"),
      count: draftsTotal,
      href: "/dashboard/admin/need-structuring",
    },
  ].filter((a) => a.count > 0);

  return (
    <>
      <PageTitle>{t("room.groups.overview.title")}</PageTitle>
      {/* THE PLATFORM'S SIZE — one sentence, no tiles. */}
      <p
        className="font-mono text-meta text-text-muted tabular-nums"
        data-testid="admin-platform-summary"
      >
        {t("room.attention.summary", {
          people: num(profileCount),
          companies: companyErr ? "—" : num(companyCount),
          drafts: num(draftsTotal),
          claims: num(claimsTotal),
        })}
      </p>

      <section className="flex flex-col gap-2" data-testid="admin-attention">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("room.attention.title")}
        </p>
        {attention.length === 0 ? (
          <p className="text-sm text-text-secondary" data-testid="admin-attention-none">
            {t("room.attention.none")}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {attention.map((a) => (
              <Link
                key={a.key}
                href={a.href as "/dashboard"}
                prefetch={false}
                data-testid={`admin-attention-${a.key}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-md border border-brand-orange/40 bg-brand-orange/5 px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:border-brand-orange"
              >
                <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-orange px-1.5 text-xs font-bold text-text-on-brand tabular-nums">
                  {num(a.count)}
                </span>
                {a.label}
                {a.note ? (
                  <span
                    className={a.overdue ? "text-xs font-semibold text-state-warning" : "text-xs text-text-secondary"}
                    data-testid={`admin-attention-${a.key}-note`}
                  >
                    {a.note}
                  </span>
                ) : null}
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* E-MAILS THAT DID NOT GO OUT. Shown only when there is one: a failed
          registration notice, welcome e-mail, request alert or operator reminder
          stays listed here until a person has dealt with it — it is never
          silently dropped. The record holds no address and no name, so none is shown. */}
      {failedEmails.length + waitingEmails.length > 0 ? (
        <section
          id="admin-email-delivery"
          className="flex flex-col gap-2 scroll-mt-20"
          data-testid="admin-email-delivery"
        >
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("room.emailDelivery.title")}
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {[...failedEmails, ...waitingEmails].map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1"
                data-testid={`admin-email-delivery-${d.status}`}
                data-kind={d.kind}
              >
                <span
                  className={
                    d.status === "failed"
                      ? "font-semibold text-state-warning"
                      : "text-text-secondary"
                  }
                >
                  {t(`room.emailDelivery.status.${d.status === "failed" ? "failed" : "retry_wait"}`)}
                </span>
                <span className="text-text-primary">
                  {t(`room.emailDelivery.kind.${d.kind}`)}
                </span>
                <span className="font-mono text-meta text-text-muted tabular-nums">
                  {d.createdAt.slice(0, 16).replace("T", " ")} ·{" "}
                  {t("room.emailDelivery.attempts", { count: d.attempts })}
                  {d.lastError ? ` · ${d.lastError}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

async function AdminRequestReview() {
  const tReview = await getTranslations("admin.requestReview");
  // Buyer requests needing manual review (deterministic priority).
  const adminReview = await listRequestsForAdminReview();
  const reviewRows = adminReview.kind === "ok" ? adminReview.rows : [];
  const reviewMigrationNeeded = adminReview.kind === "needs-migration";

  const renderReviewRow = (r: (typeof reviewRows)[number]) => {
    const hasDescription = Boolean(r.needSummary?.trim());
    const fileSummary =
      r.attachmentCount === 0
        ? tReview("noFiles")
        : READINESS_KINDS.filter((k) => r.fileReadiness[k] > 0)
            .map(
              (k) =>
                `${tReview(`fileKinds.${k}`)}: ${r.fileReadiness[k]}`,
            )
            .join(" · ");
    return (
      <li
        key={r.id}
        className="card-border flex flex-col gap-2 p-3"
        data-testid={`admin-request-review-row-${r.id}`}
        data-priority={r.priority}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-semibold text-text-primary">
              {r.title}
            </span>
            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
              {tReview("created")}: {r.createdAt.slice(0, 10)} ·{" "}
              {tReview("filesLabel")}: {r.attachmentCount}
            </span>
          </div>
          <span className={REVIEW_PRIORITY_CHIP[r.priority]}>
            {tReview(`priority.${r.priority}`)}
          </span>
        </div>
        <p
          className={
            hasDescription
              ? "line-clamp-2 text-xs text-text-secondary"
              : "text-xs italic text-text-muted"
          }
        >
          {hasDescription ? r.needSummary : tReview("noDescription")}
        </p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta">
          <span className="text-text-muted">
            {tReview("descriptionSignalHeading")}:
          </span>
          <span
            className={
              r.hasUsefulDescription
                ? "text-state-success"
                : "text-state-warning"
            }
          >
            {r.hasUsefulDescription
              ? tReview("descriptionSignal.present")
              : tReview("descriptionSignal.thin")}
          </span>
          <span className="text-text-muted">
            · {tReview("fileReadinessHeading")}:
          </span>
          <span className="text-text-secondary">{fileSummary}</span>
        </div>
        <p className="text-meta font-medium text-text-primary">
          {tReview(`action.${r.priority}`)}
        </p>
        {/* Dead-UI P0 fix: the action queue must give a click
            path — id-only pointer to the existing inspect page. */}
        {r.profileId ? (
          <Link
            href={`/dashboard/admin/users/${r.profileId}?from=request-review`}
            prefetch={false}
            className="inline-flex min-h-11 w-fit items-center gap-1 rounded-md border border-brand-blue/40 px-3 py-1.5 text-xs font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10"
            data-testid={`admin-request-review-open-${r.id}`}
          >
            {tReview("openRequester")} →
          </Link>
        ) : null}
      </li>
    );
  };

  return (
    <section
      id="request-review"
      className="flex flex-col gap-3 scroll-mt-20"
      data-testid="admin-request-review"
    >
      <div className="flex flex-col gap-0.5">
        <PageTitle>{tReview("title")}</PageTitle>
        {/* How the order is decided is contextual help, not persistent
            prose (owner directive 2026-09-16 §10): the guarantee stays,
            one tap away. */}
        <details data-testid="admin-request-review-how">
          <summary className="cursor-pointer list-none text-xs font-medium text-brand-blue hover:underline">
            {tReview("howTitle")}
          </summary>
          <p className="pt-1 text-xs text-text-secondary">{tReview("help")}</p>
        </details>
      </div>
      {reviewMigrationNeeded ? (
        <p
          className="rounded-md border border-state-warning bg-state-warning/10 px-3 py-2 text-xs text-state-warning"
          data-testid="admin-request-review-migration-blocker"
        >
          {tReview("migrationBlocker")}
        </p>
      ) : reviewRows.length === 0 ? (
        <p className="rounded-md border border-dashed border-ink-500 p-3 text-xs text-text-muted">
          {tReview("empty")}
        </p>
      ) : (
          <>
          <ul
            className="flex flex-col gap-2"
            data-testid="admin-request-review-list"
          >
          {reviewRows.slice(0, PREVIEW_COUNT).map(renderReviewRow)}
          </ul>
          {reviewRows.length > PREVIEW_COUNT && (
            <details data-testid="admin-request-review-more">
              <summary className="cursor-pointer list-none py-1 text-xs font-medium text-brand-blue hover:underline">
                {tReview("showAll", { n: reviewRows.length })}
              </summary>
              <ul className="flex flex-col gap-2 pt-2">
                {reviewRows.slice(PREVIEW_COUNT).map(renderReviewRow)}
              </ul>
            </details>
          )}
          </>
      )}
    </section>
  );
}

async function AdminDemandDrafts() {
  const t = await getTranslations("admin");
  const draftCounts = await getDemandDraftCounts();
  const draftsTotal =
    draftCounts.company_request +
    draftCounts.agency_offer +
    draftCounts.buyer_request;

  return (
    <section className="flex flex-col gap-3" data-testid="admin-pilot-drafts">
      <div className="flex flex-col gap-0.5">
        <PageTitle>{t("drafts.title")}</PageTitle>
        <p className="text-xs text-text-secondary">{t("drafts.help")}</p>
      </div>
      {/* Drafts live on the organization / buyer surfaces; the console only
          watches them. One sentence of counts, not four tiles. */}
      <p
        className="font-mono text-meta text-text-secondary tabular-nums"
        data-testid="admin-drafts-summary"
      >
        {t("drafts.summary", {
          total: draftsTotal,
          company: draftCounts.company_request,
          agency: draftCounts.agency_offer,
          buyer: draftCounts.buyer_request,
        })}
      </p>
    </section>
  );
}

async function AdminRecentPeople() {
  const t = await getTranslations("admin");
  const supabase = await createClient();

  // 10 most recent profile rows.
  const { data: recent } = await supabase
    .from("profiles")
    .select("id, email, full_name, active_role, profile_text, created_at")
    .order("created_at", { ascending: false })
    .limit(10);

  const recentIds = (recent ?? []).map((p) => p.id);
  const claimsByProfile = new Map<string, number>();
  if (recentIds.length > 0) {
    const { data: claimRows } = await claims(supabase)
      .select("profile_id")
      .in("profile_id", recentIds);
    for (const row of (claimRows ?? []) as { profile_id: string }[]) {
      const pid = row.profile_id;
      claimsByProfile.set(pid, (claimsByProfile.get(pid) ?? 0) + 1);
    }
  }

  // Mask emails so a shared screenshot doesn't leak full addresses.
  function maskEmail(email: string | null): string {
    if (!email) return "—";
    const [name = "", domain = ""] = email.split("@");
    if (!domain) return email;
    const visible = name.slice(0, 2);
    return `${visible}${name.length > 2 ? "***" : ""}@${domain}`;
  }

  const renderRecentPerson = (p: NonNullable<typeof recent>[number]) => {
    const hasText = (p.profile_text ?? "").length > 0;
    const claimCount = claimsByProfile.get(p.id) ?? 0;
    return (
      <li key={p.id} className="card-border flex flex-col gap-1 p-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-semibold text-text-primary">
            {maskEmail(p.email)}
          </p>
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {p.active_role ?? "—"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary">
          <span>
            {t("recent.profileText")}:{" "}
            <span
              className={
                hasText ? "text-state-success" : "text-text-muted"
              }
            >
              {hasText ? t("recent.yes") : t("recent.no")}
            </span>
          </span>
          <span>
            {t("recent.claims")}: {claimCount}
          </span>
          <Link
            href={`/dashboard/admin/users/${p.id}?from=people`}
            prefetch={false}
            className="text-brand-blue hover:underline"
          >
            {t("recent.inspect")}
          </Link>
        </div>
      </li>
    );
  };

  return (
    <section className="flex flex-col gap-3 scroll-mt-20" id="admin-recent-users">
      <div className="flex flex-col gap-0.5">
        <PageTitle>{t("recent.title")}</PageTitle>
        <p className="text-xs text-text-secondary">{t("recent.help")}</p>
      </div>
      <ul className="flex flex-col gap-2" data-testid="admin-recent-users">
        {(recent ?? []).slice(0, PREVIEW_COUNT).map(renderRecentPerson)}
      </ul>
      {(recent ?? []).length > PREVIEW_COUNT && (
        <details data-testid="admin-recent-users-more">
          <summary className="cursor-pointer list-none py-1 text-xs font-medium text-brand-blue hover:underline">
            {t("requestReview.showAll", { n: (recent ?? []).length })}
          </summary>
          <ul className="flex flex-col gap-2 pt-2">
            {(recent ?? []).slice(PREVIEW_COUNT).map(renderRecentPerson)}
          </ul>
        </details>
      )}
    </section>
  );
}
