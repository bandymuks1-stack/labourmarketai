"use client";

import { ArrowLeft, ChevronRight, LayoutGrid, MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import {
  getCoreNavItems,
  getHeaderOverflowNavItems,
  type NavItem,
} from "@/lib/config/navigation";
import { customerHeaderDoors, organizationHeaderAreas, personalHeaderDoors } from "@/lib/navigation/work-areas";
import { isEducationInstitution } from "@/lib/organizations/capabilities";
import { isEducationFirstWorkspace } from "@/lib/conversation/education-home";
import { actingRoleForWorkspace } from "@/lib/company/organization-switch";
import { activeNavItem, headerPlaceLabelKey } from "@/lib/navigation/header-place";
import { NAV_ICONS } from "@/components/app/nav-icons";
import { NavLinkPending } from "@/components/app/nav-link-pending";
import { cn } from "@/lib/utils";
import { journalDayHref } from "@/lib/journal/day-choice";
import { GOAL_ACROSS_PAGES_KEY, keptAssistantJournalDay } from "@/lib/journal/assistant-day";
import { personCalendarDay } from "@/lib/time/person-calendar-day";
import { useAuthOptional } from "@/lib/auth/context";
import { HeaderSearch } from "@/components/app/header-search";
import { NotificationPanel } from "@/components/app/notification-panel";
import { AccountMenu } from "@/components/app/account-menu";
import { LocaleSwitcher } from "@/components/marketing/locale-switcher";
import { LmLogo } from "@/components/ui/lm-logo";
import { dashboardGoalHref, dashboardMenuGroupHref, type DashboardMenuGroup } from "@/lib/navigation/dashboard-goal";
import { menuAreaHref, phoneMenuAreas } from "@/lib/navigation/dashboard-menu-areas";
import { rememberGoalOpener } from "@/lib/navigation/goal-focus";
import { LocalizedDocumentLink } from "@/components/navigation/localized-document-link";
import { NavigationBack } from "@/components/navigation/navigation-back";
import { DashboardMenuGoals, DashboardMenuSharedPlaces, useDashboardGoalLabel, type DashboardGoalMenuGroups } from "@/components/navigation/dashboard-goal-choices";
import { WorkspaceChip } from "./workspace-chip";
import { iconControl } from "./icon-scale";

export type ConversationNavLabels = {
  chat: string;
  journal: string;
  messages: string;
  calendar: string;
  profile: string;
};

/**
 * THE ONE TOP BAR (owner audit §4.4 + §13; ONE navigation system, owner order
 * 2026-10-25). Every authenticated surface renders THIS header — the
 * conversation home (`conversation-chat.tsx`), every `panel` route AND the
 * internal operator console (`DashboardChrome`). There is no second header, no
 * second tab row and no second workspace selector anywhere in the product.
 *
 *   identity  ← back-home (contextual workspaces only) · the LabourMarket logo,
 *             a LINK to the canonical home from every route (decision 0017)
 *   where     the ACTIVE WORKSPACE chip (the ONE workspace selector) · the
 *             place crumb for surfaces the nav does not name
 *   go        the core work loop (chat · journal · calendar · messages) by
 *             PRIORITY, then "More" for every other destination the person
 *             may open (map, network, the admin console for admins)
 *   utility   search · language · notifications · ONE avatar
 *
 * RESPONSIVE BY PRIORITY, NEVER BY SIDEWAYS SCROLLING (owner production
 * screenshot 2026-10-25: a scroll strip with a scrollbar, the workspace chip
 * laid over "Mano erdvė", the logo cut to "Labour…"). Nothing in this bar
 * scrolls or truncates a label:
 *   · from `md` one row. The active destination is a filled pill and, from
 *     `lg`, shows its label (that is "where am I"); the other core items are
 *     44px icons with their label as the accessible name and tooltip, and
 *     name themselves too from `xl` (1280px — measured to fit the longest
 *     locale, ru, with the chip at full width). The place crumb joins at
 *     `2xl`; the "More" label and the wordmark beside the mark at ≥1800px.
 *     Below that the mark alone is the logo — never a cut wordmark.
 *   · below `md` two rows: identity + utilities, then the workspace chip and
 *     ONE area button that names where the person is and opens every
 *     destination in a separate directory.
 * The workspace chip is the one element allowed to give width back — it
 * truncates a long organization name (full name in its tooltip) instead of
 * pushing anything else out of the row.
 */
function useHeaderPlaces() {
  const auth = useAuthOptional();
  // THE NAV MODEL — one source (`lib/config/navigation.ts`), split by priority.
  // Admin is a permission dimension, not a catalogue feature: the admin
  // console joins "More" only for an admin who has not hidden admin chrome.
  const isAdmin = Boolean(auth?.isAdmin && !auth?.adminUiHidden);
  const primary = getCoreNavItems();
  // P0-2 (2026-11-03): the ACTIVE workspace's acting role decides what "More"
  // opens with — the organization's own doors for the person who runs it
  // (company / agency), nothing extra otherwise. The primary row above is the
  // A-03 core loop for everyone.
  const activeWorkspace =
    auth?.workspaces?.find((w) => w.id === auth.activeWorkspaceId) ?? auth?.workspaces?.[0] ?? null;
  const actingRole = actingRoleForWorkspace(activeWorkspace, auth?.roles ?? []);
  // An education institution's learning home joins them, by the organization
  // doors' own gate over the active organization's capabilities (UX_GAPS I-1).
  // It leads only for an organization that is first of all an institution.
  const capabilities = { roleSlugs: auth?.activeOrganizationCapabilities };
  const education = isEducationInstitution(capabilities);
  const educationFirst = isEducationFirstWorkspace(capabilities);
  const organizationAreas =
    actingRole === "company" || actingRole === "agency"
      ? organizationHeaderAreas(actingRole, { education, educationFirst })
      : [];
  // The customer's own door leads "More" for a person who HOLDS the customer
  // role outside an organization workspace — the /dashboard/buyer gate's own
  // rule (client-side; no new read).
  const customerDoors = customerHeaderDoors(auth?.roles ?? [], activeWorkspace);
  // Job search and offers lead "More" / the sheet for a worker in their own
  // workspace (coordinator 2026-11-22): they were in no header surface.
  const personalDoors =
    actingRole === "company" || actingRole === "agency" ? [] : personalHeaderDoors(auth?.roles ?? [], activeWorkspace);
  const overflow = [...personalDoors, ...organizationAreas, ...customerDoors, ...getHeaderOverflowNavItems({ isAdmin })];
  const allItems = [...primary, ...overflow];
  return { primary, overflow, allItems, actingRole, organizationAreas };
}

export function ConversationHeader({
  title,
  nav,
  mobile = false,
  journalDay,
  categoryLabel,
}: {
  title: string;
  nav: ConversationNavLabels;
  categoryLabel?: string | null;
  /** Force the phone layout (used by the mobile design preview). */
  mobile?: boolean;
  /** The chat's live answer to "which work day did the person name?" (the
   *  conversation passes it; other pages read the goal the chat kept). */
  journalDay?: () => string | null;
}) {
  const auth = useAuthOptional();
  const pathname = usePathname();
  const t = useTranslations();
  // Any simple-shell screen that is not the conversation itself is a
  // projection — it gets the one honest way back to the operating center.
  const isProjection = pathname !== "/dashboard" || Boolean(categoryLabel);

  const { primary, overflow, allItems, actingRole } = useHeaderPlaces();
  const active = categoryLabel ? null : activeNavItem(pathname, allItems);
  const activeOverflow = active && overflow.some((i) => i.id === active.id) ? active : null;
  const placeKey = headerPlaceLabelKey(pathname, allItems);
  const place = categoryLabel ?? (placeKey ? t(placeKey) : null);
  const badges = auth?.badges ?? {};
  const invitations = primary.some(item => item.id === "overview") ? badges.overview ?? 0 : 0;
  const badgeOf = (item: NavItem) => (item.id === "admin" ? 0 : (badges[item.id] ?? 0));
  const openJournal = useJournalTap(journalDay, `${auth?.user?.id ?? ""}:${auth?.activeWorkspaceId ?? ""}`);
  // ONE-TAP JOURNAL (owner P1 2026-11-22): in the person's own workspace the
  // work journal is one tap from the phone's top row too (from `md` it is
  // already one tap in the core loop below). An organization workspace keeps
  // its own doors; the area sheet keeps the journal for everyone.
  const journalItem = primary.find((i) => i.iconKey === "journal") ?? null;
  const showPhoneJournal = Boolean(auth && journalItem && actingRole !== "company" && actingRole !== "agency");

  return (
    <header
      data-testid="app-header"
      className={cn(
        "flex flex-none flex-wrap items-center gap-x-2 gap-y-2 border-b border-ink-600 bg-ink-900/80 px-4 py-2 backdrop-blur",
        "max-md:gap-y-1",
        !mobile && "md:py-2.5",
        !mobile && "md:flex-nowrap md:gap-x-3",
      )}
    >
      {/* IDENTITY — never shrinks, so the logo is never cut ("Labour…"). */}
      <span className={cn("order-1 flex flex-none items-center gap-1 md:gap-2", !mobile && "md:order-none")}>
        {isProjection && (
          <Link
            href="/dashboard"
            aria-label={nav.chat}
            data-testid="back-to-chat"
            className="flex size-11 flex-none items-center justify-center rounded-full border border-ink-500 text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary"
          >
            <ArrowLeft {...iconControl()} aria-hidden />
          </Link>
        )}
        {/* THE LOGO IS THE WAY HOME (owner decision 0017, 2026-09-22): from
            ANY authenticated route the LabourMarket mark leads to the
            canonical home — the conversation — for the current identity and
            context. Never the marketing landing, never a role-specific
            dashboard, never a nested surface. On the home itself it is a
            no-op link, not a dead span, so the affordance is the same
            everywhere. Pinned by lib/guards/logo-home-contract.test.ts. */}
        <Link
          href="/dashboard"
          data-testid="shell-logo-home"
          className="flex flex-none items-center relative justify-center gap-2 min-h-11 min-w-11 rounded-sm outline-none ring-brand-blue focus-visible:ring-2"
        >
          {/* The canonical mark (owner §19) — never a letter standing in for
              it. The visually hidden title already names the product. */}
          <span className="sr-only">{title}</span>
          <LmLogo title="" className="h-6 w-auto shrink-0" />
          <span aria-hidden className={`whitespace-nowrap font-display text-card-title font-bold tracking-tightest text-text-primary ${mobile ? "hidden" : "hidden min-[1800px]:inline"}`}>{title}</span>
          {invitations > 0 && (
            <span className={cn("pointer-events-none absolute inset-0", !mobile && "md:hidden")}>
              <span className="sr-only">{t("auth.notifications.types.pending_invitations")} ({invitations})</span>
              <span aria-hidden><NavBadge id="home-invitations" count={invitations} /></span>
            </span>
          )}
        </Link>
      </span>

      {/* WHERE — the ACTIVE WORKSPACE, always visible: the person must never
          guess which work context they are in. It is the ONE workspace
          selector of the product (the operator console's second, role-switcher
          copy of the same organization is gone). min-w-0 so the chip
          TRUNCATES on a narrow bar instead of ramming into its neighbours. */}
      {auth && (
        <span
          className={cn(
            // max-md:min-w-[8rem]: the chip keeps room for its longest word
            // beside the area button at 320px — "пространство" is 83px in
            // Inter and 87px in DejaVu Sans, the fallback a phone or the CI
            // runner draws Cyrillic with (Inter loads Latin subsets only).
            "order-4 flex min-w-0 flex-1 items-center gap-1.5 max-md:min-w-[8rem]",
            !mobile && "md:order-none md:flex-initial",
          )}
        >
          <WorkspaceChip />
          {place && (
            <span
              data-testid="header-place"
              className={cn(
                "hidden flex-none items-center gap-1 text-support font-medium text-text-primary",
                !mobile && "2xl:flex",
              )}
            >
              <ChevronRight {...iconControl("text-text-muted")} aria-hidden />
              <span className="whitespace-nowrap">{place}</span>
            </span>
          )}
        </span>
      )}

      {/* GO — the core work loop by priority, then "More".

          WHY THE CORE LIVES IN THIS BAR, measured rather than argued. Decision
          0017 removed the four-tab row on the reasoning that every destination
          still had a command in the search and a chip in the conversation.
          Walked by a real person on production 2026-09-27, that reasoning did
          not hold: THE CALENDAR COULD NOT BE FOUND AT ALL. The only surfaces
          that rendered the catalogue (`DashboardTabs`, `BottomNav`) mounted
          ONLY in the admin console's chrome. This header is the universal bar
          — the chat renders it on the home and `DashboardChrome` renders it on
          every other route — so this is the ONE place the catalogue becomes
          navigation, for everyone, from `getCoreNavItems()` (the catalogue is
          the only source; this component never spells a destination itself). */}
      {auth && (
        <nav
          aria-label={t("common.dashboardSections")}
          data-testid="header-core-nav"
          className={cn("hidden flex-none items-center gap-1", !mobile && "md:mx-auto md:flex")}
        >
          {primary.map((item) => (
            <HeaderNavLink
              key={item.id}
              item={item}
              label={t(item.tabLabelKey)}
              active={active?.id === item.id}
              badge={badgeOf(item)}
              testId={`header-core-nav-${item.id}`}
              onClick={item === journalItem ? openJournal : undefined}
            />
          ))}
          {overflow.length > 0 && (
            <AreaDirectoryLink testId="header-nav-more" items={overflow} activeItem={activeOverflow} place={categoryLabel} label={t("common.nav.more")} labelOf={(item) => t(item.tabLabelKey)} badgeOf={badgeOf} />
          )}
        </nav>
      )}

      {/* Phone only: the row break before the workspace + area row. */}
      <span aria-hidden className={cn("order-3 h-0 basis-full", !mobile && "md:hidden")} />

      {/* Phone: ONE area button — names where the person is, opens every
          destination they may reach in a separate directory. It SHARES the row with
          the workspace chip (owner phone report 2026-11-20): as `flex-none`
          with a one-line label it took the whole row ("Смотреть возможности"
          at 320px) and squeezed the chip to a dot. Both now start from zero
          width (so neither wraps to a third header row) and share the row
          1 : 1.4, the chip keeping its 8rem minimum; both labels may wrap to
          a second line inside 44px. Sized for the wider fallback font a
          phone draws Cyrillic with: "возможности" needs 99px in DejaVu Sans,
          and the button leaves 107px for it at 320px. */}
      {auth && (
        <AreaDirectoryLink
          phone
          testId="header-nav-sheet-trigger"
          className={cn("order-5 min-w-0 flex-[1.4_1_0%]", !mobile && "md:hidden")}
          items={allItems} activeItem={active} place={place}
          labelOf={(item) => t(item.tabLabelKey)} badgeOf={badgeOf} label={t("common.nav.menu")}
        />
      )}

      {/* UTILITY — a shrink-0 anchor of 44px controls. */}
      {/* Phone gaps are 2px (4px from `md`): back + logo + journal + search +
          bell + avatar = 282px, inside the 288px a 320px screen leaves (#3565). */}
      <div className={cn("order-2 ml-auto flex flex-none items-center gap-0.5 md:gap-1", !mobile && "md:order-none md:ml-0")}>
        {showPhoneJournal && journalItem && (
          <JournalShortcut
            item={journalItem}
            label={t(journalItem.tabLabelKey)}
            active={active?.id === journalItem.id}
            onClick={openJournal}
            className={mobile ? undefined : "md:hidden"}
          />
        )}
        {auth && (
          <HeaderSearch
            testId="chat-command-search"
            // Visible on EVERY width: search is one of the universal ways
            // (chat, search, the nav) to reach any projection.
            className="inline-flex size-11 items-center justify-center rounded-full border border-ink-500 text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary"
          />
        )}
        {/* Exactly ONE language control at every width: here from `md`, in
            the avatar menu below it (language-clarity.test.ts). On a
            width-starved bar it shows the locale CODE and grows to the native
            name once every label fits; its accessible name never shrinks. */}
        {auth && <LocaleSwitcher compactUntilWide className={mobile ? "hidden" : "hidden md:flex"} />}
        {auth && <NotificationPanel />}
        {/* THE one avatar. Profile, settings, theme, language, CV, the admin
            console (admins) and sign-out live inside the menu. */}
        {auth && <AccountMenu />}
      </div>
    </header>
  );
}

/** Label shown beside the icon on every item once the bar fits every locale. */
const WIDE_LABEL = "hidden min-[1800px]:inline";
/** The core loop names itself from `xl`: three-second clarity on a laptop. */
const CORE_LABEL = "hidden xl:inline";
/** The ACTIVE destination names itself as soon as the row has room for one
 *  label (`lg`); below that its filled pill is the "you are here" mark and the
 *  page title right under the bar names it. */
const ACTIVE_LABEL = "hidden lg:inline";
/** "More" carrying the active page names it from `2xl`. The core loop already
 *  names itself from `xl`, so between 1280 and 1535 px a named More was the
 *  item that pushed the row past the screen: the nav ran into the workspace
 *  chip (prod mobile-surfaces M-6 on the projects page, run 44977749659), or
 *  the chip shrank to a dot in Russian. Below `2xl` the filled pill with the
 *  page's icon is the "you are here" mark, and the page title names it. */
const OVERFLOW_ACTIVE_LABEL = "hidden 2xl:inline";

function NavBadge({ id, count }: { id: string; count: number }) {
  if (count <= 0) return null;
  return (
    <span
      data-testid={`header-nav-badge-${id}`}
      className="absolute -right-1.5 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-blue px-1 text-meta font-bold leading-none text-text-on-brand"
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}

/** Shared look of every destination in the bar — one pill, one active state. */
function navPill(active: boolean): string {
  return cn(
    "relative flex h-11 flex-none items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-support font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand-blue",
    active
      ? "bg-brand-blue/10 text-brand-blue ring-1 ring-inset ring-brand-blue/40"
      : "text-text-secondary hover:bg-ink-700/70 hover:text-text-primary",
  );
}

function HeaderNavLink({
  item,
  label,
  active,
  badge,
  testId,
  onClick,
}: {
  item: NavItem;
  label: string;
  active: boolean;
  badge: number;
  testId: string;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  const Icon = NAV_ICONS[item.iconKey];
  return (
    <Link
      href={item.href as "/dashboard"}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={label}
      title={label}
      data-testid={testId}
      className={navPill(active)}
    >
      <span className="relative flex">
        <Icon {...iconControl()} aria-hidden />
        <NavBadge id={item.id} count={badge} />
      </span>
      {/* The ACTIVE destination always names itself — that is "where am I". */}
      <span className={active ? ACTIVE_LABEL : CORE_LABEL}>{label}</span>
      <NavLinkPending />
    </Link>
  );
}

/**
 * The journal tap: opens the work day the person already named to the
 * assistant (live goal in the chat, the kept goal elsewhere), else the
 * journal's own default. A modified click (new tab, etc.) keeps the plain link.
 */
function useJournalTap(
  journalDay: (() => string | null) | undefined,
  owner: string,
): (e: React.MouseEvent<HTMLAnchorElement>) => void {
  const router = useRouter();
  return (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const today = personCalendarDay();
    let day: string | null = null;
    try {
      day = journalDay ? journalDay() : keptAssistantJournalDay(window.sessionStorage.getItem(GOAL_ACROSS_PAGES_KEY), owner, today);
    } catch {
      day = null;
    }
    if (!day) return;
    e.preventDefault();
    router.push(journalDayHref(day, false) as "/dashboard");
  };
}

/** Phone: the work journal as one 44px control in the top row. */
function JournalShortcut({
  item,
  label,
  active,
  onClick,
  className,
}: {
  item: NavItem;
  label: string;
  active: boolean;
  onClick: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  className?: string;
}) {
  const Icon = NAV_ICONS[item.iconKey];
  return (
    <Link
      href={item.href as "/dashboard"}
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-current={active ? "page" : undefined}
      data-testid="header-journal-shortcut"
      className={cn(
        "inline-flex size-11 flex-none items-center justify-center rounded-full border transition-colors",
        active
          ? "border-brand-blue bg-brand-blue/10 text-text-primary"
          : "border-ink-500 text-text-secondary hover:border-brand-blue hover:text-text-primary",
        className,
      )}
    >
      <Icon {...iconControl()} aria-hidden />
    </Link>
  );
}

function AreaDirectoryLink({ items, activeItem, label, place, labelOf, badgeOf, phone, className, testId }: {
  items: readonly NavItem[];
  activeItem: NavItem | null;
  label: string;
  place?: string | null;
  labelOf: (item: NavItem) => string;
  badgeOf: (item: NavItem) => number;
  phone?: boolean;
  className?: string;
  testId: string;
}) {
  const current = place ?? (activeItem ? labelOf(activeItem) : null);
  const Icon = !place && activeItem ? NAV_ICONS[activeItem.iconKey] : phone ? LayoutGrid : MoreHorizontal;
  const count = items.reduce((sum, item) => sum + badgeOf(item), 0);
  return (
    <Link
      href={dashboardGoalHref("menu")}
      data-testid={testId}
      aria-current={activeItem || place ? "page" : undefined}
      aria-label={current ? `${current} · ${label}` : label}
      title={label}
      className={phone ? cn("relative flex min-h-11 items-center gap-1 rounded-full border border-ink-500 px-2.5 text-support font-medium text-text-primary", className) : navPill(Boolean(activeItem))}
    >
      <span className={cn("relative flex", phone && "max-sm:hidden")}>
        <Icon {...iconControl(phone ? "flex-none text-brand-blue max-sm:hidden" : "")} aria-hidden />
        {!phone && !activeItem && <NavBadge id="more" count={count} />}
      </span>
      <span className={phone ? "min-w-0 flex-1 break-words text-left leading-tight" : activeItem ? OVERFLOW_ACTIVE_LABEL : WIDE_LABEL}>{current ?? label}</span>
      <ChevronRight {...iconControl(phone ? "flex-none text-text-muted" : "hidden lg:block")} aria-hidden />
      {phone && <NavBadge id="sheet" count={count} />}
    </Link>
  );
}

/** Rendered by the signed-in page in place of the previous function. */
export function DashboardAreaDirectory({ children, goalGroups, menuGroup, organizationRoutes = [] }: {
  children?: React.ReactNode;
  goalGroups?: DashboardGoalMenuGroups;
  menuGroup?: DashboardMenuGroup;
  organizationRoutes?: readonly string[];
}) {
  const t = useTranslations();
  const { primary, allItems, organizationAreas } = useHeaderPlaces();
  const auth = useAuthOptional();
  const openJournal = useJournalTap(undefined, `${auth?.user?.id ?? ""}:${auth?.activeWorkspaceId ?? ""}`);
  const phone = phoneMenuAreas(primary, allItems, organizationAreas, organizationRoutes);
  const active = menuGroup === "company" && !phone.company.length ? undefined : menuGroup;
  const placesLabel = useDashboardGoalLabel("menu") ?? t("common.nav.more");
  const companyLabel = t("companyModel.title");

  function areaLink(item: NavItem, child = false) {
    const Icon = NAV_ICONS[item.iconKey];
    const AreaLink = child ? LocalizedDocumentLink : Link;
    const rememberFocus = child || phone.directDirectories.includes(item);
    return (
      <AreaLink data-area-priority={primary.includes(item) ? "core" : "more"}
        href={menuAreaHref(item)}
        data-menu-area={rememberFocus ? item.id : undefined}
        {...(child ? {} : { prefetch: false })}
        data-testid={`header-area-${item.id}`}
        onClick={event => {
          if (rememberFocus && !event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            rememberGoalOpener(item.id, "menu-area");
          }
          if (item.iconKey === "journal") openJournal(event);
        }}
        className={cn(
          "relative flex h-full min-h-11 items-center gap-2 rounded-lg border border-ink-600 bg-ink-800 p-3 text-support font-medium text-text-primary hover:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue md:min-h-20",
          "max-md:gap-1.5 max-md:px-2 max-md:py-1",
        )}>
        <Icon {...iconControl("shrink-0 text-brand-blue")} aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">{t(item.tabLabelKey)}</span>
        <NavBadge id={item.id} count={item.id === "admin" ? 0 : auth?.badges?.[item.id] ?? 0} />
        <NavLinkPending />
      </AreaLink>
    );
  }

  function groupLink(group: DashboardMenuGroup, label: string) {
    return (
      <li className={group === "places" ? "col-span-2 min-w-0 md:hidden" : "col-span-6 md:hidden"}>
        <LocalizedDocumentLink href={dashboardMenuGroupHref(group)} data-menu-group={group}
          onClick={event => {
            if (!event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) rememberGoalOpener(group, "menu-group");
          }}
          className="flex h-full min-h-11 items-center gap-1.5 rounded-lg border border-ink-600 bg-ink-800 px-2 py-1 text-support font-medium text-text-primary hover:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label}</span>
          <ChevronRight {...iconControl("shrink-0")} aria-hidden />
        </LocalizedDocumentLink>
      </li>
    );
  }

  const headingClass = "font-display text-2xl font-bold max-md:text-xl";

  return (
    <section data-navigation-screen="menu" data-menu-pane={active ?? "root"} className="mx-auto grid max-w-5xl gap-4 max-md:gap-2">
      <NavigationBack href={active ? dashboardGoalHref("menu") : "/dashboard"}
        label={t("auth.onboarding.back")} testId="navigation-back" />
      {active
        ? <h1 className={headingClass}>{active === "company" ? companyLabel : placesLabel}</h1>
        : <h1 className={headingClass}>{t("common.nav.areas")}</h1>}
      {!active && <DashboardMenuGoals groups={goalGroups} phoneDirectory />}
      {!active && children && (
        <div className="contents" data-menu-area="organization" onClick={event => {
          if (!event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            rememberGoalOpener("organization", "menu-area");
          }
        }}>{children}</div>
      )}
      {active === "places" && <DashboardMenuSharedPlaces heading={false} />}
      <ul data-testid="header-nav-directory" className={cn(
        "grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-2",
        active ? "max-md:grid-cols-2 max-md:gap-1.5" : "max-md:grid-cols-6 max-md:gap-1.5",
      )}>
        {active
          ? phone[active].map(item => <li key={item.id} className="min-w-0">{areaLink(item, true)}</li>)
          : allItems.filter(item => item.id !== "overview").map(item => (
              <li key={item.id} className={cn(
                primary.includes(item) && "min-w-0 max-md:col-span-2 md:hidden",
                phone.directDirectories.includes(item)
                  ? "min-w-0 max-md:col-span-2"
                  : !primary.includes(item) && "hidden md:block",
              )}>
                {areaLink(item)}
              </li>
            ))}
        {!active && groupLink("places", placesLabel)}
        {!active && phone.company.length > 0 && groupLink("company", companyLabel)}
      </ul>
    </section>
  );
}
