import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Button } from "@/components/ui/Button";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { Link } from "@/lib/i18n/navigation";
import { FeatureNote } from "@/components/app/feature-note";
import { createClient } from "@/lib/supabase/server";
import { type Role } from "@/lib/auth/actions";
import {
  ROLE_BY_ID,
  type LabourMarketRoleId,
  isLiveRoleId,
  roleStatusChipKey,
} from "@/lib/config/roles";
import { RoleIcon } from "@/components/app/role-icon";
import { IdCard } from "lucide-react";
import { deriveIsAdmin } from "@/lib/auth/admin-signal";
import { readActiveProfileRoles } from "@/lib/auth/profile-roles";
import { readAdminUiHidden } from "@/lib/auth/admin-ui-pref";
import { LmcBalanceSection } from "@/components/app/lmc-balance-section";
import { AccountBillingSection } from "@/components/app/account-billing-section";
import { PilotPassSection } from "@/components/app/pilot-pass-section";
import { ConnectedAppsSection } from "@/components/app/connected-apps-section";
import { parseConnectedAppsFeedback } from "@/lib/auth/connected-apps";
import { AdminUiToggle } from "@/components/app/admin-ui-toggle";
import { PRICING_READINESS_STATE } from "@/lib/billing/readiness";
import { isStripeActive } from "@/lib/billing/config-core";
import { getBillingConfigFor } from "@/lib/billing/config";
import { resolveBillingSubject } from "@/lib/billing/billing-subject";
import { wouldBillForOrganization } from "@/lib/company/would-bill-for-organization";
import { readOpenNeedsUsage } from "@/lib/billing/open-needs-usage-read";
import { accountPlanNotice } from "@/lib/navigation/account-plan-view";
import {
  NotificationPreferencesSection,
  type NotificationPreferenceRowView,
} from "@/components/app/notification-preferences-section";
import { NOTIFICATION_EVENT_TYPES } from "@/lib/notifications/events";
import { NOTIFICATION_EMAIL_INCAPABLE_TYPES } from "@/lib/notifications/email-dispatch";
import {
  readNotificationPreferencesFor,
  resolveEffectivePreferences,
  resolvePushOptIn,
} from "@/lib/notifications/notification-preferences";
import { webPushClientConfig } from "@/lib/notifications/web-push-config";
import { WebPushOptIn } from "@/components/app/web-push-opt-in";
import { isTransactionalEmailConfigured } from "@/lib/email/transactional";
import { CommunicationLocaleSection } from "@/components/app/communication-locale-select";
import { readCommunicationLocale } from "@/lib/i18n/communication-locale";
import { PageTitle } from "@/components/app/premium/page-title";
import { Fold } from "@/components/app/premium/grammar";
import { DetailsHashOpener } from "@/components/app/details-hash-opener";
import { Notice } from "@/components/ui/Notice";
import { HomeRetry } from "@/components/app/home/home-retry";
import { WorkspaceChangedNotice } from "@/components/app/organization/workspace-changed-notice";
import { workspaceNoticeLabels } from "@/lib/navigation/workspace-notice-labels";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/account", "auth.dashboard.tabs.account");


/**
 * Account — SETTINGS ONLY (marketplace IA cleanup 2026-06-25).
 *
 * Account is no longer a second dashboard: the cross-space catalogue, the
 * future-module grid and the identity/action launcher were removed (they
 * belong to the dashboard overview + the role switcher). This page now carries
 * only settings: identity (email + edit-profile link), preferences (appearance,
 * language, admin UI), the account's roles (informational), and sign-out.
 * Switching/adding an identity is the header role switcher; the person↔company
 * actions live on the dashboard overview.
 */
export default async function AccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ billing?: string; apps?: string; pilot_pass?: string; pilot_pass_refused?: string; org?: string }>;
}) {
  const { locale } = await params;
  // Native-nav `?billing=` return feedback (same idiom as planning's plain
  // searchParams): the TEST billing routes send the user back here with
  // `?billing=test_success` / `portal_return`, and until now nothing read it.
  // `?apps=revoked|error` — the Connected Apps disconnect action's return
  // feedback (same idiom); anything else is ignored.
  // `?org=` — a plan-limit refusal names the organization that refused
  // (components/app/plan-limit-link.tsx). That view is READ-ONLY: the named
  // organization's plan status and limits, or the existing switch /
  // "unavailable" notice — never a purchase, refresh or LMC control (those
  // stay on the plain account page, unchanged).
  const { billing, apps, pilot_pass, pilot_pass_refused, org } = await searchParams;
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams);
  if (repeatedOrg) return repeatedOrg;
  const t = await getTranslations("auth.dashboard");
  const tRoot = await getTranslations();
  const tRole = await getTranslations("auth.signup.role");
  const tSwitcher = await getTranslations("auth.roleSwitcher");
  const tProfile = await getTranslations("auth.dashboard.tabs");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  const { data: profile } = await supabase
    .from("profiles")
    .select("email, active_role")
    .eq("id", user.id)
    .single();
  // This page RENDERS the list below as "your roles". A swallowed read error
  // used to render that list empty — telling the user their account holds no
  // roles because a query hiccupped (#1314). The shared reader retries once and
  // then throws to the error boundary instead of printing a false answer.
  const rolesRows = await readActiveProfileRoles(() =>
    supabase
      .from("profile_roles")
      .select("role, added_at, is_active")
      .eq("profile_id", user.id)
      .order("added_at", { ascending: true }),
  );

  const isAdmin = deriveIsAdmin({
    activeRole: profile?.active_role ?? null,
    profileRoles: rolesRows ?? [],
  });
  const adminUiHidden = isAdmin ? await readAdminUiHidden() : false;

  // COMM-1: the language this person prefers to READ work messages in — the
  // stored value on their own profiles row (owner-gated migration
  // 20261118100100). `unavailable` while the column is not applied: the
  // section then says so and disables the control instead of pretending.
  const communicationLocale = await readCommunicationLocale(supabase, user.id);
  const tComm = await getTranslations("communicationLocale");

  // Notification preferences (completion v1, M5 closure): the caller's own
  // stored rows resolved against the channel defaults (in-app ON, email OFF
  // — consent-first, migration §4). An unreadable table resolves to the
  // defaults here; a save then reports its honest feature_unavailable.
  const prefsRead = await readNotificationPreferencesFor(supabase, user.id);
  const effectivePrefs = resolveEffectivePreferences(
    prefsRead.kind === "ok" ? prefsRead.rows : [],
    NOTIFICATION_EVENT_TYPES,
  );
  const tNotifTypes = await getTranslations("auth.notifications.types");
  const tPrefs = await getTranslations("notificationPrefs");
  // COM-3 push channel: OFF unless the owner switched it on (flag + VAPID
  // keys). While off, the opt-in below is not rendered at all.
  const push = webPushClientConfig();
  const pushOptedIn = prefsRead.kind === "ok" && resolvePushOptIn(prefsRead.rows);
  const prefRows: NotificationPreferenceRowView[] = effectivePrefs.map((p) => ({
    type: p.notificationType,
    label: tNotifTypes.has(`event_${p.notificationType}` as never)
      ? tNotifTypes(`event_${p.notificationType}` as never)
      : tNotifTypes("generic"),
    inApp: p.channels.in_app,
    // Types with no email dispatch path get NO email toggle (null → dash).
    email: NOTIFICATION_EMAIL_INCAPABLE_TYPES.includes(p.notificationType)
      ? null
      : p.channels.email,
  }));

  // Security & access (security docs step 1 — benefit-based, never coercive).
  // Everything shown is REAL: sign-in methods come from the user's identity
  // providers; the extra-protection status comes from a live listFactors()
  // read (null on any error → no status claim rather than a guessed one).
  // Enrollment itself is the next PR in the docs' sequence — the setup line
  // says so honestly instead of rendering a button that pretends to work.
  const identityProviders = new Set(
    (user.identities ?? []).map((i) => i.provider),
  );
  const hasPasswordSignIn = identityProviders.has("email");
  const hasGoogleSignIn = identityProviders.has("google");
  let mfaFactorCount: number | null = null;
  try {
    const { data: factorData, error: factorError } =
      await supabase.auth.mfa.listFactors();
    if (!factorError && factorData) {
      mfaFactorCount = factorData.all.filter(
        (f) => f.status === "verified",
      ).length;
    }
  } catch {
    // Honest degradation: unknown status → show no status line at all.
  }

  // Live billing is configured → the "payments not active yet" copy would
  // contradict the real order control below. Same gate as /pricing.
  const billingWorkspace = (await resolveBillingSubject()).subject;
  // The link named an organization (`?org=`): the plan below is shown ONLY
  // when the resolved billing subject IS that organization. Otherwise (another
  // workspace is active, or the named one is active but the caller no longer
  // bills for it — e.g. the employer role is gone while an engagement keeps
  // the workspace, so billing resolves to the personal account) nothing of
  // the plan, billing or balance is shown. Either the person can still open
  // the named one (the existing switch), or it is said plainly that it is not
  // available — never a silent fall back to another subject's plan.
  const planElsewhere =
    !!org && !(billingWorkspace?.type === "organization" && billingWorkspace.id === org);
  const planWorkspace = planElsewhere ? await getWorkspaceContext() : null;
  const planNamedActive = !!planWorkspace && org === planWorkspace.activeWorkspaceId;
  const planCandidate =
    planWorkspace && org !== planWorkspace.activeWorkspaceId
      ? planWorkspace.workspaces.find((w) => w.kind === "organization" && w.id === org) ?? null
      : null;
  // The switch is offered only where it SHOWS that plan: the same role
  // predicate the billing subject uses. Membership alone (an engagement kept
  // after the employer role ended) would switch into "unavailable". When the
  // named organization is already ACTIVE yet billing fell back to personal,
  // the same check tells a real "no" from a governance read that failed.
  const planVerdict = planCandidate
    ? await wouldBillForOrganization(planCandidate.id)
    : planNamedActive && org ? await wouldBillForOrganization(org) : null;
  // A read that FAILED is not a denial (decision 0022): "try again", never
  // "this workspace is unavailable to your account" and never the personal
  // plan in place of the organization's (lib/navigation/account-plan-view.ts).
  const planNotice = planWorkspace
    ? accountPlanNotice({
        namedIsActive: planNamedActive,
        namedInList: !!planCandidate,
        verdict: planVerdict,
        membershipsComplete: planWorkspace.membershipsComplete,
      })
    : null;
  const planTarget = planNotice === "switch" ? planCandidate : null;
  const planReadFailed = planNotice === "read-failed";
  const tReview = planElsewhere ? await getTranslations("companyModel.today") : null;
  const tOpenWorkspace = planTarget ? await getTranslations("companyWorkHistory.business.workspace") : null;
  const planNoticeLabels = planTarget ? await workspaceNoticeLabels() : null;
  const tBillingRead = planReadFailed ? await getTranslations("accountBilling.refresh") : null;
  const tRetry = planReadFailed ? await getTranslations("homeRegions") : null;
  // The named organization IS the billing subject: its plan is shown
  // read-only, with the active-position use the submit gate enforces (the
  // same read the needs page shows; it degrades to nothing on any failure).
  const planUsage = org && !planElsewhere ? await readOpenNeedsUsage() : null;
  const billingLive = isStripeActive(
    getBillingConfigFor(billingWorkspace?.type === "organization" ? billingWorkspace.id : null),
  );

  return (
    <div className="flex flex-col gap-5">
      <header>
        <PageTitle>{t("tabs.account")}</PageTitle>
        <p className="mt-2 text-sm text-text-secondary">
          {t("empty.account_intro")}
        </p>
      </header>

      {/* Organization pilot pass (1 € once → the paid plan for the pilot
          period) — first on the page, never inside the collapsed plan fold
          (owner measured 2026-10-22: the pay control could not be found
          there). Renders nothing unless the owner switched it on and billing
          is active for an organization this person can act for. */}
      {/* The organization-scoped view (`?org=`) is read-only: no purchase. */}
      {org ? null : <PilotPassSection result={pilot_pass ?? null} refused={pilot_pass_refused ?? null} />}

      {/* Plan, billing and balance are ONE question ("what am I on?") and
          payments are not live — one line, open on demand (owner 2026-10-10). */}
      {/* Open while billing is live: the plan and its order/portal controls are
          then real, and a closed fold hid them (owner, 2026-10-22). */}
      {/* `#lmc` lives INSIDE this fold. The chat's "Kiek turiu LMC?" chip and
          the command finder link `/dashboard/account#lmc`; a client-side
          navigation never expands a closed <details> (only a full page load
          does, and only in some browsers), so without the opener the person
          lands on a shut bar with the balance hidden — measured 2026-10-23 on
          the local stack with billing off, which is every worker outside the
          billing pilot. */}
      <DetailsHashOpener targetId="account-plan" />
      <Fold id="account-plan" title={tRoot("accountPlan.title")} testId="account-plan-fold" defaultOpen={billingLive}>
        {planElsewhere && tReview ? (
          planTarget && tOpenWorkspace && planNoticeLabels ? (
            <WorkspaceChangedNotice state="changed" organizationId={planTarget.id} labels={planNoticeLabels}
              testId="account-plan-workspace-changed"
              openLabel={planTarget.name ? tOpenWorkspace("open", { name: planTarget.name }) : undefined} />
          ) : planReadFailed && tBillingRead && tRetry ? (
            // The check itself failed: try again, never "unavailable". The retry
            // re-runs the server reads (router.refresh) — a link to this same
            // URL + #account-plan was only a fragment jump that read nothing.
            <Notice tone="warning" testId="account-plan-workspace-read-failed"
              action={<HomeRetry label={tRetry("retry")} pendingLabel={tRetry("retrying")} testid="account-plan-workspace-retry" />}>{tBillingRead("tryLater")}</Notice>
          ) : (
            // The lawful next step: home, where the workspace switcher lists
            // the workspaces this account still has.
            <Notice testId="account-plan-workspace-unavailable"
              destination={{ href: "/dashboard", label: tRoot("common.backHome"), testId: "account-plan-workspace-home" }}>{tReview("workspaceUnavailable")}</Notice>
          )
        ) : null}
        {/* Another organization's plan was asked for: none of the active
            workspace's plan, billing or balance is shown under that notice. */}
        {planElsewhere ? null : (<>
        {/* Honest payment readiness — payments are not active yet (billing
            disabled). No pay-now, no subscription-active, no paid unlock. */}
        {!billingLive && (
          <FeatureNote testId="account-payment-readiness">
            {tRoot("featureNotes.paymentReadiness")}
          </FeatureNote>
        )}

        {/* Your plan — billing readiness status (CR train WAGON 4). Settings-
            appropriate honest section reusing the WAGON 2 pattern: free pilot,
            paid plans prepared-not-purchasable, no payment method needed. The
            readiness line reuses the guarded owner-editable state copy from
            planBoundary (single source — no drifting duplicate). */}
        <section
          className="card-border p-5"
          data-testid="account-plan-status"
          data-state={PRICING_READINESS_STATE}
        >
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {tRoot("accountPlan.title")}
          </p>
          {!billingLive && (
            <>
              {/* "Everything is free" is true only while billing is off; with
                  live billing the plan state below is the truth. */}
              <p className="mt-2 text-sm text-text-primary">
                {tRoot("accountPlan.freePilot")}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-text-secondary">
                {tRoot("accountPlan.prepared")}
              </p>
              <p className="mt-2 text-meta text-text-muted">
                {tRoot(`planBoundary.readiness.${PRICING_READINESS_STATE}`)}
              </p>
            </>
          )}
          <Link
            href="/pricing"
            className="mt-3 flex min-h-11 items-center justify-between gap-3 text-sm text-text-primary hover:text-brand-blue"
          >
            <span>{tRoot("accountPlan.pricingLink")}</span>
            <span aria-hidden className="text-text-muted">→</span>
          </Link>
        </section>

        {/* Billing/subscription state + billing-return feedback (commercial
            safe-prep v1). Honest about the disabled state; the return notice
            never activates anything — state syncs via the signature-verified
            webhook only. */}
        {/* `?org=`: the named organization's plan and status only, read-only —
            no order, refresh or portal control, no payment-return notice. */}
        <AccountBillingSection billingReturn={org ? null : billing ?? null} readOnly={!!org} openNeedsUsage={planUsage} />

        {/* LMC — placed directly under the plan line because they answer the same
            question at two depths: what this account is entitled to, and what it
            actually holds. The ledger was proven correct on production months ago
            and no screen showed a single number of it; this is that number, read
            server-side under the caller's own RLS. */}
        {/* LMC is the signed-in PERSON's own ledger (lmc_account_balances by
            profile_id), not the organization's: the read-only org-scoped view
            (`?org=`) shows only the named organization's plan, so it is left out. */}
        {org ? null : <LmcBalanceSection locale={locale} />}
        </>)}

      </Fold>

      <section className="card-border p-5">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("account.email_label")}
        </p>
        <p className="mt-2 break-words text-sm text-text-primary">
          {profile?.email ?? user.email}
        </p>
      </section>

      {/* Security & access (quality-train PR F / security docs step 1).
          Benefit-based framing only — protection is offered, never demanded.
          Real data only: providers from identities, protection status from
          listFactors(), the change-password link is the existing real reset
          flow. Enrollment UI ships in its own PR (docs §3 step 2) — until
          then the copy says setup is coming; no fake button, no fake state. */}
      <section className="card-border p-5" data-testid="account-security">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("account.security.title")}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-text-secondary">
          {t("account.security.intro")}
        </p>

        <div className="mt-4 flex flex-col gap-1">
          <p className="text-xs text-text-muted">
            {t("account.security.signin.label")}
          </p>
          <p className="text-sm text-text-primary" data-testid="account-signin-methods">
            {[
              hasPasswordSignIn ? t("account.security.signin.password") : null,
              hasGoogleSignIn ? t("account.security.signin.google") : null,
            ]
              .filter(Boolean)
              .join(" · ") || "—"}
          </p>
          {hasPasswordSignIn && (
            <Link
              href="/auth/forgot-password"
              data-testid="account-change-password"
              className="mt-1 flex min-h-11 w-fit items-center gap-2 text-sm text-text-primary hover:text-brand-blue"
            >
              <span>{t("account.security.signin.changePassword")}</span>
              <span aria-hidden className="text-text-muted">→</span>
            </Link>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-1 border-t border-ink-600 pt-4">
          <p className="flex items-center gap-2 text-xs text-text-muted">
            {t("account.security.mfa.title")}
            {mfaFactorCount !== null && (
              <span
                data-testid="account-mfa-status"
                className={`rounded-sm border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${
                  mfaFactorCount > 0
                    ? "border-state-success/40 bg-state-success/5 text-state-success"
                    : "border-ink-500 bg-ink-800/40 text-text-muted"
                }`}
              >
                {mfaFactorCount > 0
                  ? t("account.security.mfa.active")
                  : t("account.security.mfa.notActive")}
              </span>
            )}
          </p>
          <p className="text-sm leading-relaxed text-text-primary">
            {t("account.security.mfa.benefit")}
          </p>
          <p className="text-xs leading-relaxed text-text-muted">
            {t("account.security.mfa.setupComing")}
          </p>
        </div>

        <div className="mt-4 flex flex-col gap-1 border-t border-ink-600 pt-4">
          <p className="text-xs text-text-muted">
            {t("account.security.recovery.label")}
          </p>
          <p className="text-sm text-text-primary">
            {t("account.security.recovery.note", {
              email: profile?.email ?? user.email ?? "—",
            })}
          </p>
          <p className="text-xs leading-relaxed text-text-muted">
            {t("account.security.comingLater")}
          </p>
        </div>
      </section>

      {/* Connected apps (FINAL COMPLETION Train A slice 2, 2026-09-02): which
          external applications / assistants hold delegated access, with what
          permissions, since when — and an explicit Disconnect. Data is
          GoTrue's own grant list; the web logout never revokes (#1412). */}
      <ConnectedAppsSection
        locale={locale}
        feedback={parseConnectedAppsFeedback(apps)}
      />

      {/* Notification preferences (completion v1, M5 closure) — per-type ×
          per-channel toggles over the applied notification_preferences
          table. Settings-appropriate: a collapsed disclosure, real stored
          state only, and the email column tells the truth about delivery
          (consent stored now, sends begin when the owner configures a
          provider). */}
      <NotificationPreferencesSection
        rows={prefRows}
        emailDeliveryActive={isTransactionalEmailConfigured()}
        labels={{
          title: tPrefs("title"),
          intro: tPrefs("intro"),
          inAppHeader: tPrefs("inAppHeader"),
          emailHeader: tPrefs("emailHeader"),
          emailConsentNote: tPrefs("emailConsentNote"),
          emailInactiveNote: tPrefs("emailInactiveNote"),
          error: tPrefs("error"),
          unavailable: tPrefs("unavailable"),
          saving: tPrefs("saving"),
          saved: tPrefs("saved"),
        }}
      />
      {push.active && push.publicKey ? (
        <WebPushOptIn
          publicKey={push.publicKey}
          optedIn={pushOptedIn}
          labels={{
            title: tPrefs("push.title"),
            intro: tPrefs("push.intro"),
            turnOn: tPrefs("push.turnOn"),
            turnOff: tPrefs("push.turnOff"),
            working: tPrefs("push.working"),
            on: tPrefs("push.on"),
            off: tPrefs("push.off"),
            unsupported: tPrefs("push.unsupported"),
            blocked: tPrefs("push.blocked"),
            error: tPrefs("push.error"),
          }}
        />
      ) : null}

      {/* Identity is edited on the Profilis surface; a single settings link
          (not a launcher grid) keeps account = settings while the profile-cv
          guard's canonical /dashboard/profile reference stays satisfied. */}
      <section className="card-border p-5">
        <Link
          href="/dashboard/profile"
          className="flex min-h-11 items-center justify-between gap-3 text-sm text-text-primary hover:text-brand-blue"
          data-testid="account-edit-identity-link"
        >
          <span className="flex items-center gap-2">
            <IdCard className="h-4 w-4 text-text-secondary" strokeWidth={1.75} aria-hidden />
            {tProfile("profile")}
          </span>
          <span aria-hidden className="text-text-muted">
            →
          </span>
        </Link>
      </section>

      <Fold title={tRoot("legal.accountSection.title")} testId="account-privacy-fold">
        {/* Privacy & data explanations (CR train WAGON 2): settings-appropriate
            LINKS ONLY (no catalogue/launcher grid — account stays settings-only).
            Points at the public explanation pack so a signed-in user can find
            what the platform is, what data it uses and who can see it. */}
        <section className="card-border p-5" data-testid="account-privacy-data">
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {tRoot("legal.accountSection.title")}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-text-secondary">
            {tRoot("legal.accountSection.intro")}
          </p>
          <ul className="mt-3 flex flex-col gap-2">
            {/* Privacy self-service (PR G): real export download + reviewed
                deletion request live on /dashboard/privacy. */}
            <li>
              <Link
                href="/dashboard/privacy"
                data-testid="account-privacy-self-service-link"
                className="flex min-h-11 items-center justify-between gap-3 text-sm text-text-primary hover:text-brand-blue"
              >
                <span>{tRoot("privacySelfService.accountLink")}</span>
                <span aria-hidden className="text-text-muted">→</span>
              </Link>
            </li>
            <li>
              <Link
                href="/about"
                className="flex min-h-11 items-center justify-between gap-3 text-sm text-text-primary hover:text-brand-blue"
              >
                <span>{tRoot("about.navLabel")}</span>
                <span aria-hidden className="text-text-muted">→</span>
              </Link>
            </li>
            <li>
              <Link
                href="/legal/privacy"
                className="flex min-h-11 items-center justify-between gap-3 text-sm text-text-primary hover:text-brand-blue"
              >
                <span>{tRoot("legal.privacy.title")}</span>
                <span aria-hidden className="text-text-muted">→</span>
              </Link>
            </li>
            <li>
              <Link
                href="/legal/data-access"
                className="flex min-h-11 items-center justify-between gap-3 text-sm text-text-primary hover:text-brand-blue"
              >
                <span>{tRoot("legal.dataAccess.title")}</span>
                <span aria-hidden className="text-text-muted">→</span>
              </Link>
            </li>
            <li>
              <Link
                href="/legal/data-protection"
                className="flex min-h-11 items-center justify-between gap-3 text-sm text-text-primary hover:text-brand-blue"
              >
                <span>{tRoot("legal.dataProtection.title")}</span>
                <span aria-hidden className="text-text-muted">→</span>
              </Link>
            </li>
          </ul>
        </section>

      </Fold>

      {isAdmin && (
        <AdminUiToggle
          hidden={adminUiHidden}
          labels={{
            title: t("account.adminUi.title"),
            description: t("account.adminUi.description"),
            statusShown: t("account.adminUi.statusShown"),
            statusHidden: t("account.adminUi.statusHidden"),
            show: t("account.adminUi.show"),
            hide: t("account.adminUi.hide"),
          }}
        />
      )}

      <section className="card-border p-5">
        <p className="mb-3 font-mono text-meta uppercase tracking-label text-text-muted">
          {t("account.theme.appearance")}
        </p>
        <ThemeToggle
          labels={{
            appearance: t("account.theme.help"),
            toDark: t("account.theme.toDark"),
            toLight: t("account.theme.toLight"),
          }}
        />
      </section>

      {/* COMM-1 — "I read messages in …" (UI_LANGUAGE ≠ COMMUNICATION_
          LANGUAGE, owner contract RED-1). One control over the 13-language
          communication set, every language named in itself; "same as the
          interface" is the empty choice and today's behaviour. Real stored
          state only: a refused save reverts and says so; an unapplied column
          disables the control and says so. */}
      <CommunicationLocaleSection
        value={communicationLocale.kind === "ok" ? communicationLocale.value : null}
        available={communicationLocale.kind !== "unavailable"}
        labels={{
          title: tComm("title"),
          intro: tComm("intro"),
          label: tComm("label"),
          sameAsInterface: tComm("sameAsInterface"),
          saved: tComm("saved"),
          error: tComm("error"),
          unavailable: tComm("unavailable"),
        }}
      />

      {/* Role / context management — collapsed by default (compression pass):
          settings stay practical, not a product dashboard. The rolesIntro +
          per-role chips (roleStatusChipKey) remain in the source. */}
      <details className="card-border group p-5" data-testid="account-roles-details">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted hover:text-text-primary">
          <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
          {t("account.roles_label")}
        </summary>
        <p className="mt-2 text-xs leading-relaxed text-text-secondary">
          {t("account.rolesIntro")}
        </p>
        <ul className="mt-3 flex flex-col gap-2">
          {(rolesRows ?? []).map((r) => {
            const isActiveView = r.role === profile?.active_role;
            const role = r.role as Role;
            const cfg = ROLE_BY_ID[role as LabourMarketRoleId];
            const isAdminRole = r.role === "admin";
            // A role this person HOLDS in a live workspace (worker, company,
            // agency, customer) works for them: its chip says so. The catalogue
            // availability answers a different question — whether the role is
            // OFFERED to people who do not hold it (agency and customer are
            // hidden from add-role surfaces by owner directive, company is
            // "start") — and showed a holder "start" or nothing (owner P0
            // 2026-11-10).
            const heldLive = !isAdminRole && isLiveRoleId(r.role);
            const chipKey = isAdminRole
              ? isAdmin
                ? "roles.status.active"
                : null
              : heldLive
                ? "roles.status.active"
                : cfg && cfg.availability !== "active"
                  ? roleStatusChipKey(cfg.availability)
                  : null;
            const chipTone =
              isAdminRole || heldLive || cfg?.availability === "active"
                ? "border-state-success/40 bg-state-success/5 text-state-success"
                : cfg?.availability === "start-available"
                  ? "border-brand-blue/40 bg-brand-blue/5 text-brand-blue"
                  : "border-state-warning/40 bg-state-warning/5 text-state-warning";
            return (
              <li
                key={r.role}
                className="flex items-center justify-between gap-3 rounded-md border border-ink-500 px-3 py-2"
              >
                <span className="flex items-center gap-2 text-sm text-text-primary">
                  <RoleIcon role={role} className="h-4 w-4 text-text-secondary" />
                  {tRole(role)}
                </span>
                <span className="flex items-center gap-2">
                  {chipKey && (
                    <span
                      className={`rounded-sm border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${chipTone}`}
                    >
                      {tRoot(chipKey)}
                    </span>
                  )}
                  {isActiveView && (
                    <span className="font-mono text-meta uppercase tracking-label text-state-live">
                      ● {tSwitcher("active_label")}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </details>

      <section className="card-border p-5">
        <form action={`/${locale}/auth/logout`} method="post">
          <Button type="submit" variant="secondary">
            {t("account.logout")}
          </Button>
        </form>
      </section>
    </div>
  );
}
