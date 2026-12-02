"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth/context";
import { type Role } from "@/lib/auth/actions";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { routeRequirement } from "@/lib/auth/role-gated-routes";
import { workspaceOpensCompanySpace } from "@/lib/company/organization-authority";
import { isHistoryGrantPath } from "@/lib/organization-evidence/history-grant-paths";
import { accessNoticeMessageKey } from "@/lib/auth/access-notice";
import { MobileSheet } from "@/components/ui/MobileSheet";
import { AnchoredOverlay } from "@/components/ui/anchored-overlay";
import { cn } from "@/lib/utils";
import { RoleIcon } from "@/components/app/role-icon";

/** Authenticated-header notifications dropdown.
 *
 *  REAL derived signals (audit PR5) — the layout feeds the bell the same
 *  per-surface truths the dashboard cards use (unread threads, pending
 *  requests/bookings, responses since last seen). Each signal row LINKS the
 *  exact surface that clears it; visiting is the read event, so there is no
 *  local "mark read" for signals and the bell never claims attention that
 *  isn't real. The cross-role architecture stays wired for future stored
 *  notifications: a notification tagged for role Y while the user is in
 *  role X renders a "Switch to Y to view" CTA. */
export function NotificationPanel() {
  const t = useTranslations("auth.notifications");
  const tRole = useTranslations("auth.signup.role");
  const { notifications, activeRole, roles, workspaces, activeWorkspaceId, switchRole, markAllRead, markAsRead } =
    useAuth();
  const companyWorkspace = Boolean(activeWorkspaceId && workspaceOpensCompanySpace({
    workspaces: workspaces ?? [], activeWorkspaceId,
  }));
  const [open, setOpen] = useState(false);
  const unread = notifications.filter((n) => !n.read_at).length;

  // Outside-click + Escape live in AnchoredOverlay (the ONE portal root,
  // owner audit P0.3): the popover renders at document.body, so the header's
  // backdrop-blur stacking context can never trap it under the map again.
  // Route change still closes it (owner smoke fix), and ✕ stays.
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const pathname = usePathname();
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={t("label")}
        data-testid="notification-bell"
        data-unread={unread > 0 ? "true" : "false"}
        // size-11 = 44px, the floor `account-menu.tsx` describes as the one
        // "every header control keeps" — while this button, its immediate
        // neighbour in the same cluster, measured 36x36. Measured at 375px on
        // /lt/dashboard/profile it was the only sub-floor control left in the
        // dashboard header. The icon inside is unchanged; only the hit box grew.
        className="relative inline-flex size-11 items-center justify-center rounded-md border border-ink-500 bg-ink-800 text-text-secondary hover:border-brand-blue hover:text-text-primary"
      >
        <svg
          aria-hidden
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        <span
          aria-hidden
          className={cn(
            "absolute right-1.5 top-1.5 h-2 w-2 rounded-full",
            unread > 0 ? "bg-state-live" : "bg-ink-500",
          )}
        />
      </button>

      {/* Desktop: a right-anchored popover through the ONE portal root; on
          phones the same content renders inside a MobileSheet instead. */}
      <AnchoredOverlay
        anchorRef={rootRef}
        open={open}
        onClose={close}
        align="right"
        className="hidden md:block"
      >
        <div
          role="dialog"
          aria-label={t("label")}
          className="max-h-[28rem] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border border-ink-500 bg-ink-900/95 shadow-card"
        >
          <div className="flex justify-end border-b border-ink-600 px-2 py-1.5">
            <button
              type="button"
              onClick={close}
              aria-label={t("close")}
              data-testid="notification-panel-close"
              className="inline-flex size-11 items-center justify-center rounded-md border border-ink-500 font-mono text-meta uppercase tracking-label text-text-secondary hover:border-brand-blue hover:text-text-primary"
            >
              ✕
            </button>
          </div>
          <NotificationsBody
            label={t("label")}
            emptyTitle={t("emptyTitle")}
            emptyBody={t("emptyBody")}
            markAllReadLabel={t("markAllRead")}
            switchRoleLabel={(role) => t("switchRoleCta", { role: tRole(role) })}
            notifications={notifications}
            activeRole={activeRole}
            roles={roles}
            companyWorkspace={companyWorkspace}
            onOpenDestination={close}
            switchRole={switchRole}
            markAllRead={markAllRead}
            markAsRead={markAsRead}
          />
        </div>
      </AnchoredOverlay>

      <MobileSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t("label")}
        closeLabel={t("close")}
      >
        <NotificationsBody
          label={t("label")}
          emptyTitle={t("emptyTitle")}
          emptyBody={t("emptyBody")}
          markAllReadLabel={t("markAllRead")}
          switchRoleLabel={(role) => t("switchRoleCta", { role: tRole(role) })}
          notifications={notifications}
          activeRole={activeRole}
          roles={roles}
          companyWorkspace={companyWorkspace}
          onOpenDestination={close}
          switchRole={switchRole}
          markAllRead={markAllRead}
          markAsRead={markAsRead}
          chromeless
        />
      </MobileSheet>
    </div>
  );
}

type Notif = {
  id: string;
  role: Role;
  type: string;
  read_at: string | null;
  /**
   * WHEN it happened — a real stored timestamp for durable rows, and the
   * empty string for derived signals, which are live counts with no event
   * time at all (`spine-signals.ts` sets `""` deliberately). Rendering it
   * only when it is non-empty keeps UNKNOWN out of the "0" bucket (SEP-7).
   */
  created_at?: string;
  /** The stored row's safe render hints — country / roleSlug / startDate. */
  payload?: Record<string, unknown>;
  /** Derived signals carry a real count + the surface that clears them. */
  count?: number;
  href?: string;
  /** Stored event whose read state persists — the only kind "mark all read"
   *  may touch. Independent of `href`: a durable row can also link out. */
  durable?: boolean;
};

/** Body shared between the desktop popover and the mobile sheet. `chromeless`
 *  hides the redundant header bar when wrapped inside MobileSheet (which has
 *  its own title row already). */
function NotificationsBody({
  label,
  emptyTitle,
  emptyBody,
  markAllReadLabel,
  switchRoleLabel,
  notifications,
  activeRole,
  roles,
  companyWorkspace,
  onOpenDestination,
  switchRole,
  markAllRead,
  markAsRead,
  chromeless = false,
}: {
  label: string;
  emptyTitle: string;
  emptyBody: string;
  markAllReadLabel: string;
  switchRoleLabel: (role: Role) => string;
  notifications: Notif[];
  activeRole: Role | null;
  roles: readonly Role[];
  companyWorkspace: boolean;
  onOpenDestination: () => void;
  switchRole: (r: Role) => Promise<void>;
  markAllRead: () => void;
  markAsRead: (id: string) => void;
  chromeless?: boolean;
}) {
  // Localized notification-type labels (dead-UI repair: never the raw enum).
  const tTypes = useTranslations("auth.notifications.types");
  const tPanel = useTranslations("auth.notifications");
  const tWorkspace = useTranslations("workspace");
  const router = useRouter();
  const [opening, setOpening] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  async function openWithRole(n: Notif, role: Role) {
    if (opening !== null || !roles.includes(role)) return;
    setOpening(n.id);
    setFailed(null);
    try {
      await switchRole(role);
      if (n.href) {
        if (n.durable) markAsRead(n.id);
        router.push(n.href as "/dashboard");
        onOpenDestination();
      }
    } catch {
      setFailed(n.id);
    } finally {
      setOpening(null);
    }
  }
  // Country NAMES, never the raw ISO code — the same catalogue every other
  // authenticated surface reads.
  const tLm = useTranslations("labourMarket");
  return (
    <>
      {!chromeless && (
        <header className="flex items-center justify-between border-b border-ink-600 px-3 py-2">
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {label}
          </p>
          {/* "Mark all read" applies only to stored notifications — derived
              signals clear by visiting their surface; faking them read would
              just be a lie the next page-load reverts.

              Keyed off `durable`, NOT off a missing href. The two were
              conflated before, which meant a stored row could only keep the
              mark-all-read control by having nowhere to go — so every durable
              notification shipped without a destination. */}
          {notifications.some((n) => n.durable) && (
            <button
              type="button"
              onClick={markAllRead}
              data-testid="notification-mark-all-read"
              className="font-mono text-meta uppercase tracking-label text-brand-blue hover:text-brand-champagne"
            >
              {markAllReadLabel}
            </button>
          )}
        </header>
      )}
      {/* The phone sheet has its own title row, so the header above is hidden
          there — and "mark all read" went with it: on a phone a stored event
          could only ever be cleared one click-through at a time. The control
          stays, in a row of its own. */}
      {chromeless && notifications.some((n) => n.durable) && (
        <div className="flex justify-end border-b border-ink-600 px-3 py-2">
          <button
            type="button"
            onClick={markAllRead}
            data-testid="notification-mark-all-read"
            className="inline-flex min-h-11 items-center font-mono text-meta uppercase tracking-label text-brand-blue hover:text-brand-champagne"
          >
            {markAllReadLabel}
          </button>
        </div>
      )}

      {notifications.length === 0 ? (
        // F4: a real empty inbox is REAL product state, not fabricated data —
        // it renders one compact honest line, never a dev "Placeholder" chip
        // (§18 markers are for fabricated VALUES, e.g. concept cards).
        <div className="p-5 text-sm" data-testid="notification-empty-state">
          <p className="font-display font-semibold text-text-primary">
            {emptyTitle}
          </p>
          <p className="mt-1.5 text-text-secondary">{emptyBody}</p>
        </div>
      ) : (
        <ul className="flex flex-col">
          {notifications.map((n) => {
            const path = n.href?.split(/[?#]/, 1)[0];
            const required = path ? routeRequirement(path) : null;
            const targetRole = required?.kind === "role" ? required.role : null;
            // The server also admits a governed company workspace or a scoped history grant.
            // Only the destination can validate the latter, so always let it check.
            const admittedWithoutRole = targetRole === "company" && (companyWorkspace || isHistoryGrantPath(path));
            const missing = targetRole !== null && !roles.includes(targetRole) && !admittedWithoutRole;
            const crossRole = targetRole !== null && activeRole !== targetRole && !admittedWithoutRole && roles.includes(targetRole);
            // WHEN + IN WHICH CONTEXT (owner window 11 §28). Production showed
            // two identical "Darbuotojas pareiškė susidomėjimą jūsų poreikiu"
            // rows; nothing on either said when it happened or which market it
            // belonged to, so they read as one duplicated line. Both facts were
            // already on the stored row — `created_at` was carried all the way
            // into this component and never rendered, and `/dashboard/activity`
            // has printed the timestamp for the same rows since completion v1.
            // This is the bell catching up with its own data, not new data.
            const country =
              typeof n.payload?.country === "string" ? n.payload.country : null;
            const when = n.created_at ? n.created_at.slice(0, 16).replace("T", " ") : null;
            const rowBody = (
              <span className="flex flex-col gap-0.5">
                <span className="flex items-center gap-2 text-xs text-text-secondary">
                  <RoleIcon role={n.role} className="h-4 w-4" />
                  {/* Dead-UI repair: never print the raw type enum — map to a
                      localized label, neutral fallback for unknown types. */}
                  <span className="text-text-primary">
                    {tTypes.has(n.type) ? tTypes(n.type as never) : tTypes("generic")}
                  </span>
                  {typeof n.count === "number" && (
                    <span className="ml-auto inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-orange px-1.5 text-meta font-bold text-text-on-brand tabular-nums">
                      {n.count}
                    </span>
                  )}
                </span>
                {/* JOB ALERT first layer (stream N): the position and, only when
                    the ad stated it, its EUR pay. Public-ad facts from the
                    stored row; no matching reasoning in the main text. */}
                {typeof n.payload?.title === "string" && n.payload.title && (
                  <span
                    data-testid={`notification-job-${n.id}`}
                    className="pl-6 text-sm font-medium text-text-primary"
                  >
                    {n.payload.title}
                    {typeof n.payload.salary === "string" && n.payload.salary && (
                      <span className="ml-2 font-normal text-text-secondary tabular-nums">
                        {n.payload.salary}
                      </span>
                    )}
                  </span>
                )}
                {(when || country) && (
                  <span
                    data-testid={`notification-context-${n.id}`}
                    className="flex items-center gap-2 pl-6 font-mono text-meta uppercase tracking-label text-text-muted"
                  >
                    {when && <span className="tabular-nums">{when}</span>}
                    {country && (
                      <span>
                        {tLm.has(`countryNames.${country}`)
                          ? tLm(`countryNames.${country}` as never)
                          : country}
                      </span>
                    )}
                  </span>
                )}
              </span>
            );
            return (
              <li
                key={n.id}
                data-testid="notification-row"
                data-notification-type={n.type}
                data-durable={n.durable ? "true" : "false"}
                data-read={n.read_at ? "true" : "false"}
                className={cn(
                  "border-b border-ink-600 last:border-b-0",
                  !n.read_at && "bg-ink-800/40",
                )}
              >
                {missing && targetRole ? (
                  <Link href="/dashboard/start" onNavigate={onOpenDestination} className="block min-h-11 px-3 py-3 hover:bg-ink-800/70">
                    {rowBody}
                    <span className="block text-sm text-text-secondary">{tWorkspace(accessNoticeMessageKey(targetRole))}</span>
                    <span className="text-sm font-medium text-brand-blue">{tWorkspace("accessNotice.setupCta")} →</span>
                  </Link>
                ) : crossRole ? (
                  <button type="button" onClick={() => void openWithRole(n, targetRole)} disabled={opening !== null}
                    data-testid="notification-switch-role" className="block min-h-11 w-full px-3 py-3 text-left hover:bg-ink-800/70">
                    {rowBody}
                    <span className="text-sm font-medium text-brand-blue">{switchRoleLabel(targetRole)} →</span>
                  </button>
                ) : n.href ? (
                  // A derived signal IS a next action — the row navigates to
                  // the exact surface that clears it (audit PR5). A DURABLE
                  // row additionally persists its read marker on the click
                  // (completion v1): opening the entity is the read event,
                  // and the mark survives the next hydration. Derived rows
                  // pass no id — their clearing stays the visit itself.
                  <Link
                    href={n.href as "/dashboard"}
                    data-testid={`notification-signal-${n.id}`}
                    onNavigate={() => {
                      if (n.durable) markAsRead(n.id);
                      onOpenDestination();
                    }}
                    className="block px-3 py-3 transition-colors hover:bg-ink-800/70"
                  >
                    {rowBody}
                  </Link>
                ) : (
                  <div className="px-3 py-3">{rowBody}</div>
                )}
                {failed === n.id && <p role="alert" className="px-3 pb-3 text-sm">{tPanel("switchFailed")}</p>}
              </li>
            );
          })}
        </ul>
      )}

      {/* Control room PR C: one footer link to the unified activity centre —
          the full cross-module view of the SAME spine signals (with filters
          and per-signal read semantics). Panel behaviour is otherwise
          unchanged; the popover already closes on route change. */}
      <footer className="border-t border-ink-600 px-3 py-2">
        <Link
          href={"/dashboard/activity" as "/dashboard"}
          data-testid="notification-panel-view-all"
          onNavigate={onOpenDestination}
          className="rounded-sm font-mono text-meta uppercase tracking-label text-brand-blue hover:text-brand-champagne focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
        >
          {tPanel("viewAll")} →
        </Link>
      </footer>
    </>
  );
}
