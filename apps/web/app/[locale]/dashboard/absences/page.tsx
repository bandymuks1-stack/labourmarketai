import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { getSessionProfile } from "@/lib/auth/session-profile";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { workToolsManagerSide } from "@/lib/company/organization-authority";
import { createClient } from "@/lib/supabase/server";
import { getMyAbsences, getManagerPendingAbsences, readAbsenceNotice } from "@/lib/leave/absences";
import {
  getMyLeaveBalances,
  getPendingAbsenceAdvisories,
} from "@/lib/leave/balances";
import {
  absentOn,
  absentWithinDays,
  getEmployerWorkerAvailability,
} from "@/lib/planning/employer-availability";
import { MyAbsencesPanel, ManagerAbsencesPanel } from "@/components/app/absence-panel";
import { AbsentNowPanel } from "@/components/app/absent-now-panel";
import { LeaveBalancePanel } from "./balance-panel";
import { PageTitle } from "@/components/app/premium/page-title";
import { Notice } from "@/components/ui/Notice";
import { HomeRetry } from "@/components/app/home/home-retry";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/absences", "absences.pageTitle");


export const dynamic = "force-dynamic";

/**
 * Workforce — Leave & Absence (Wagon 7 slice). One role-aware surface:
 * every signed-in worker can request leave and see their own requests; a
 * manager additionally reviews the pending requests of the workers they
 * manage. Reachable through normal navigation + the command finder.
 */
export default async function AbsencesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ absence?: string | string[]; view?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("absences");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  const retry = await getTranslations("homeRegions");
  const retryLabels = { label: retry("retry"), pendingLabel: retry("retrying") };

  // The layout already read this row through the ONE request-cached reader;
  // re-reading it here was one more serial round trip per page view.
  const { profile, profileRead } = await getSessionProfile();
  // `workToolsManagerSide` is the one predicate of the three work-tool pages
  // and of the bell's review count: a manager who joined by invitation holds
  // no `company` role and used to get the worker view of their own company.
  //
  // The review queue and "absent now" below stay ACCOUNT-WIDE on purpose
  // (PR #4014 rounds 3-4, `lib/navigation/workspace-href.ts`): a leave request
  // belongs to a worker, not to an organization (`worker_absences` carries no
  // organization key), and the bell counts every request the person may
  // decide, so this page lists the same set. Its gate is account-wide too
  // (`reviewsLeave`): managing any organization opens it from every workspace.
  const workspace = await getWorkspaceContext();
  const isManager = workToolsManagerSide(profile?.active_role, workspace).reviewsLeave;
  const { absence, view } = (await searchParams) ?? {};
  if (absence !== undefined) {
    const record = await readAbsenceNotice(absence, user.id, isManager);
    const notices = await getTranslations("auth.notifications");
    if (record.kind === "unavailable") {
      return <Notice title={<h1>{t("pageTitle")}</h1>} destination={{ href: "/dashboard/absences", label: notices("openMyAbsences") }}>
        {notices("recordUnavailable")}
      </Notice>;
    }
    if (record.kind === "read-failed") {
      return <Notice tone="warning" title={<h1>{t("pageTitle")}</h1>}
        action={<HomeRetry {...retryLabels} testid="absence-notice-retry" />}>
        {notices("recordReadFailed")}
      </Notice>;
    }
    if (record.kind === "own") return <><PageTitle>{t("pageTitle")}</PageTitle>
      <MyAbsencesPanel showRequestForm={false} data={{ applied: true, workerId: record.absence.workerId, absences: [record.absence] }} /></>;
    if (record.kind === "review") {
      const pending = [record.absence];
      return <><PageTitle>{t("pageTitle")}</PageTitle><ManagerAbsencesPanel focused retryLabels={retryLabels} data={{ applied: true, pending }}
        advisories={Object.fromEntries(await getPendingAbsenceAdvisories(pending))} /></>;
    }
  }
  if (view === "pending") {
    // A profile or membership list that did not answer is unknown, never "not a reviewer".
    if (profileRead === "failed" || (!isManager && workspace.membershipsComplete === false)) {
      return <><PageTitle>{t("pageTitle")}</PageTitle><ManagerAbsencesPanel retryLabels={retryLabels} data={{ applied: false, readFailed: true }} /></>;
    }
    if (!isManager) {
      const notices = await getTranslations("auth.notifications");
      const workspaceCopy = await getTranslations("workspace");
      return <Notice title={<h1>{t("managerTitle")}</h1>}
        destination={{ href: "/dashboard/start", label: workspaceCopy("accessNotice.setupCta") }}>{notices("absenceReviewerRequired")}</Notice>;
    }
    const data = await getManagerPendingAbsences();
    return <><PageTitle>{t("pageTitle")}</PageTitle><ManagerAbsencesPanel retryLabels={retryLabels} data={data}
      advisories={data.applied ? Object.fromEntries(await getPendingAbsenceAdvisories(data.pending)) : {}} /></>;
  }

  const [my, managerPending, availability, myBalances] = await Promise.all([
    getMyAbsences(),
    isManager ? getManagerPendingAbsences() : Promise.resolve(null),
    isManager ? getEmployerWorkerAvailability() : Promise.resolve(null),
    getMyLeaveBalances(),
  ]);

  // ADVISORY context for the review list (derived at render time; never a
  // block — managers decide). Plain object because the manager panel is a
  // client component.
  const advisories: Record<
    string,
    { requestedDays: number; remainingDays: number | null; exceeds: boolean }
  > = {};
  if (isManager && managerPending?.applied) {
    const map = await getPendingAbsenceAdvisories(managerPending.pending);
    for (const [id, adv] of map) {
      advisories[id] = {
        requestedDays: adv.requestedDays,
        remainingDays: adv.remainingDays,
        exceeds: adv.exceeds,
      };
    }
  }

  // "Who is absent NOW" (V8 GAP 3): derived from the SAME minimised
  // availability read the planning zone uses; dates in this domain are
  // date-only, so "today" is the UTC calendar day (W12 doctrine). A failed
  // read renders nothing — an error must not impersonate "nobody is absent";
  // the schedule-not-applied state renders its honest line instead.
  const todayIso = new Date().toISOString().slice(0, 10);
  const absentNow =
    availability === null || availability.status === "error" || availability.status === "not-authed"
      ? null
      : availability.status === "unavailable"
        ? ({ kind: "unavailable" } as const)
        : ({
            kind: "ok",
            today: absentOn(todayIso, availability.unavailability),
            week: absentWithinDays(todayIso, 7, availability.unavailability),
            managedWorkerCount: availability.managedWorkerCount,
          } as const);

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("pageTitle")}</PageTitle>
      </header>

      {isManager && absentNow ? <AbsentNowPanel state={absentNow} /> : null}
      {isManager && managerPending ? (
        <ManagerAbsencesPanel retryLabels={retryLabels} data={managerPending} advisories={advisories} />
      ) : null}
      <LeaveBalancePanel data={myBalances} />
      <MyAbsencesPanel data={my} />
    </div>
  );
}
