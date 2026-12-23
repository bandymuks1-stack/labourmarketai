"use client";

import { createContext, useContext, useEffect, type MouseEvent, type PropsWithChildren } from "react";
import { useTranslations } from "next-intl";

import { NAV_ICONS } from "@/components/app/nav-icons";
import { LinkPendingMark } from "@/components/app/nav-link-pending";
import { CardRail, type RailCard } from "@/components/navigation/card-rail";
import { LocalizedDocumentLink } from "@/components/navigation/localized-document-link";
import { NAV_CARD_ICONS } from "@/components/navigation/nav-card-icon";
import { useAuthOptional } from "@/lib/auth/context";
import { getDashboardModule, getModuleRoute } from "@/lib/dashboard/dashboard-module-registry";
import { ADMIN_NAV_ITEM } from "@/lib/config/navigation";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { selectedDashboardMenuGroup } from "@/lib/navigation/dashboard-goal";
import { goalCardGroupHref, type GoalCardGroup } from "@/lib/navigation/goal-card-groups";
import { focusWhenRendered, rememberGoalOpener } from "@/lib/navigation/goal-focus";

type GoalMenu = {
  heading: string;
  otherPlaces: string;
  organization: string;
  previous: string;
  next: string;
  cards: readonly RailCard[];
};

export type DashboardGoalMenuGroups = Readonly<Record<string, readonly GoalCardGroup[]>>;

const MenuContext = createContext<GoalMenu | null>(null);

export function DashboardGoalMenuProvider({ menu, children }: PropsWithChildren<{ menu: GoalMenu }>) {
  useEffect(() => {
    let stop: (() => void) | undefined;

    function restore() {
      stop?.();
      const opener = window.history.state?.goalOpener;
      if (!opener) return;
      const surface = opener.location === "home" ? "goal-rail"
        : opener.location === "menu" ? "header-goal-choices" : "header-nav-directory";
      if (opener.location === "menu-group" ? !selectedDashboardMenuGroup(opener.id)
        : opener.location !== "menu-area" && !menu.cards.some(card => card.id === opener.id)) return;
      stop = focusWhenRendered(() => {
        const current = window.history.state;
        if (current?.goalOpener?.id !== opener.id || current?.goalOpener?.location !== opener.location ||
          current?.goalOpener?.page !== opener.page) return;
        const selector = opener.location === "menu-area"
          ? "[data-menu-pane] a[data-menu-area], [data-menu-pane] [data-menu-area] a" : `[data-testid="${surface}"] a`;
        const visible = Array.from(document.querySelectorAll<HTMLAnchorElement>(selector))
          .filter(link => {
            const id = opener.location === "menu-group" ? link.dataset.menuGroup
              : opener.location === "menu-area" ? link.closest<HTMLElement>("[data-menu-area]")?.dataset.menuArea
                : link.dataset.cardId ?? link.dataset.goalId;
            return id === opener.id && link.getClientRects().length > 0;
          });
        const entry = visible.find(link => link.dataset.goalGroup === (opener.page ? String(opener.page) : undefined)) ??
          visible.find(link => !link.dataset.goalGroup);
        if (entry) {
          const state = { ...current };
          delete state.goalOpener;
          window.history.replaceState(state, "");
        }
        return entry;
      });
    }

    function pageShow(event: PageTransitionEvent) {
      if (event.persisted) restore();
    }

    if ((performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "back_forward") restore();
    window.addEventListener("popstate", restore);
    window.addEventListener("pageshow", pageShow);
    return () => {
      stop?.();
      window.removeEventListener("popstate", restore);
      window.removeEventListener("pageshow", pageShow);
    };
  }, [menu.cards]);

  return <MenuContext.Provider value={menu}>{children}</MenuContext.Provider>;
}

export function useDashboardGoalLabel(id: string | null): string | null {
  const menu = useContext(MenuContext);
  if (id === "organization") return menu?.organization ?? null;
  if (id === "menu") return menu?.otherPlaces ?? null;
  return menu?.cards.find((card) => card.id === id)?.label ?? null;
}

function rememberMenuOpener(event: MouseEvent<HTMLAnchorElement>, id: string, page?: number) {
  if (!event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    rememberGoalOpener(id, "menu", page);
  }
}

function MenuCardList({ cards, documentLinks = false, groups, areaDirectory = false }: {
  cards: readonly RailCard[];
  documentLinks?: boolean;
  groups?: DashboardGoalMenuGroups;
  areaDirectory?: boolean;
}) {
  const CardLink = documentLinks || areaDirectory ? LocalizedDocumentLink : Link;
  return (
    <ul className="grid grid-cols-2 gap-1.5">
      {cards.map((card) => {
        const Icon = NAV_CARD_ICONS[card.iconKey];
        const overflow = groups?.[card.id];
        return (
          <li key={card.id} className={cn(overflow && "min-w-0 max-sm:flex max-sm:flex-col max-sm:gap-1")}>
            <CardLink
              href={card.href}
              {...(documentLinks || areaDirectory ? {} : { prefetch: false })}
              data-card-id={card.id}
              data-menu-area={areaDirectory ? card.id : undefined}
              onClick={documentLinks || areaDirectory ? event => {
                if (areaDirectory) {
                  if (!event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                    rememberGoalOpener(card.id, "menu-area");
                  }
                } else rememberMenuOpener(event, card.id);
              } : undefined}
              className={cn(
                "relative flex h-full min-h-11 items-center gap-2 rounded-lg border border-ink-600 px-2 py-1.5 text-support font-medium text-text-primary hover:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue",
                overflow && "max-sm:h-auto max-sm:flex-1",
              )}
            >
              <Icon className="size-4 shrink-0 text-brand-blue" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{card.label}</span>
              <LinkPendingMark />
            </CardLink>
            {overflow?.map(group => (
              <LocalizedDocumentLink
                key={group.page}
                href={goalCardGroupHref(card.href, group.page)}
                data-goal-id={card.id}
                data-goal-group={group.page}
                aria-label={`${group.range}, ${group.labels} · ${card.label}`}
                onClick={event => rememberMenuOpener(event, card.id, group.page)}
                className="flex min-h-11 min-w-0 items-center gap-1.5 rounded-lg border border-ink-600 px-2 py-1 font-medium text-xs text-text-secondary hover:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue sm:hidden"
              >
                <span className="shrink-0 rounded-sm bg-ink-700/70 px-1 tabular-nums">{group.range}</span>
                <span className="min-w-0 hyphens-auto [overflow-wrap:anywhere]">{group.firstLabel}</span>
              </LocalizedDocumentLink>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

/** The same category links are reachable through the existing wide and phone menus. */
export function DashboardMenuGoals({ groups, phoneDirectory = false }: {
  groups?: DashboardGoalMenuGroups;
  phoneDirectory?: boolean;
}) {
  const menu = useContext(MenuContext);
  if (!menu) return null;
  return (
    <>
      <nav aria-label={menu.heading} className={cn("mb-3", phoneDirectory && "max-md:mb-0")} data-testid="header-goal-choices">
        <h2 className="mb-2 text-sm font-semibold text-text-primary">{menu.heading}</h2>
        <MenuCardList cards={menu.cards} documentLinks groups={groups} />
      </nav>
      <DashboardMenuSharedPlaces hideOnPhone={phoneDirectory} />
    </>
  );
}

export function DashboardMenuSharedPlaces({ hideOnPhone = false, heading = true }: {
  hideOnPhone?: boolean;
  heading?: boolean;
}) {
  const menu = useContext(MenuContext);
  const t = useTranslations();
  if (!menu) return null;
  // Both of these catalogue modules are shared by all four participating roles.
  const sharedPlaces: RailCard[] = (["tasks", "documents"] as const).map((id) => ({
    id,
    href: getModuleRoute(id),
    label: t(getDashboardModule(id).labelKey as never),
    iconKey: id === "tasks" ? "clipboardCheck" : "fileText",
  }));
  return (
    <nav aria-label={menu.otherPlaces} className={cn("mb-2", hideOnPhone && "hidden md:block")} data-testid="header-shared-places">
      {heading && <h2 className="mb-2 text-sm font-semibold text-text-primary">{menu.otherPlaces}</h2>}
      <MenuCardList cards={sharedPlaces} areaDirectory={!heading} />
    </nav>
  );
}

/** Personal, organization and fallback homes all use the same six-card rail. */
export function DashboardGoalRail() {
  const menu = useContext(MenuContext);
  const auth = useAuthOptional();
  const t = useTranslations();
  if (!menu) return null;
  const Icon = NAV_ICONS[ADMIN_NAV_ITEM.iconKey];
  return (
    <section id="goals" data-testid="goal-navigator" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-bold tracking-tightest text-text-primary sm:text-2xl">{menu.heading}</h2>
        {auth?.isAdmin && !auth.adminUiHidden && (
          <Link
            href={ADMIN_NAV_ITEM.href}
            prefetch={false}
            data-testid="home-admin-card"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-brand-blue/40 px-3 text-sm font-semibold text-text-primary hover:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue"
          >
            <Icon className="size-5 text-brand-blue" aria-hidden />
            {t(ADMIN_NAV_ITEM.tabLabelKey)}
          </Link>
        )}
      </div>
      {/* Home → category is a DOCUMENT load (production walk M-6): the one tap
          that switches the dashboard from the conversation home to the panel
          chrome. Menu → category stays a client navigation (MenuCardList). */}
      <CardRail layout="grid" label={menu.heading} cards={menu.cards} documentLinks="native" rememberGoalEntry size="compact" prevLabel={menu.previous} nextLabel={menu.next} testId="goal-rail" />
    </section>
  );
}
