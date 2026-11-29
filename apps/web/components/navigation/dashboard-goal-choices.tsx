"use client";

import { createContext, useContext, useEffect, type PropsWithChildren } from "react";
import { useTranslations } from "next-intl";

import { NAV_ICONS } from "@/components/app/nav-icons";
import { CardRail, type RailCard } from "@/components/navigation/card-rail";
import { LocalizedDocumentLink } from "@/components/navigation/localized-document-link";
import { NAV_CARD_ICONS } from "@/components/navigation/nav-card-icon";
import { useAuthOptional } from "@/lib/auth/context";
import { getDashboardModule, getModuleRoute } from "@/lib/dashboard/dashboard-module-registry";
import { ADMIN_NAV_ITEM } from "@/lib/config/navigation";
import { Link } from "@/lib/i18n/navigation";
import { focusWhenRendered, rememberGoalOpener } from "@/lib/navigation/goal-focus";

type GoalMenu = {
  heading: string;
  otherPlaces: string;
  organization: string;
  previous: string;
  next: string;
  cards: readonly RailCard[];
};

const MenuContext = createContext<GoalMenu | null>(null);

export function DashboardGoalMenuProvider({ menu, children }: PropsWithChildren<{ menu: GoalMenu }>) {
  useEffect(() => {
    let stop: (() => void) | undefined;

    function restore() {
      stop?.();
      const opener = window.history.state?.goalOpener;
      if (!opener || !menu.cards.some(card => card.id === opener.id)) return;
      const surface = opener.location === "home" ? "goal-rail" : "header-goal-choices";
      stop = focusWhenRendered(() => {
        const current = window.history.state;
        if (current?.goalOpener?.id !== opener.id || current?.goalOpener?.location !== opener.location) return;
        const entry = Array.from(document.querySelectorAll<HTMLAnchorElement>(`[data-testid="${surface}"] a[data-card-id]`))
          .find(link => link.dataset.cardId === opener.id && link.getClientRects().length > 0);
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

function MenuCardList({ cards, documentLinks = false }: { cards: readonly RailCard[]; documentLinks?: boolean }) {
  const CardLink = documentLinks ? LocalizedDocumentLink : Link;
  return (
    <ul className="grid grid-cols-2 gap-1.5">
      {cards.map((card) => {
        const Icon = NAV_CARD_ICONS[card.iconKey];
        return (
          <li key={card.id}>
            <CardLink
              href={card.href}
              {...(documentLinks ? {} : { prefetch: false })}
              data-card-id={card.id}
              onClick={documentLinks ? event => {
                if (!event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                  rememberGoalOpener(card.id, "menu");
                }
              } : undefined}
              className="flex h-full min-h-11 items-center gap-2 rounded-lg border border-ink-600 px-2 py-1.5 text-support font-medium text-text-primary hover:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue"
            >
              <Icon className="size-4 shrink-0 text-brand-blue" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{card.label}</span>
            </CardLink>
          </li>
        );
      })}
    </ul>
  );
}

/** The same category links are reachable through the existing wide and phone menus. */
export function DashboardMenuGoals() {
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
    <>
      <nav aria-label={menu.heading} className="mb-3" data-testid="header-goal-choices">
        <h2 className="mb-2 text-sm font-semibold text-text-primary">{menu.heading}</h2>
        <MenuCardList cards={menu.cards} documentLinks />
      </nav>
      <nav aria-label={menu.otherPlaces} className="mb-2" data-testid="header-shared-places">
        <h2 className="mb-2 text-sm font-semibold text-text-primary">{menu.otherPlaces}</h2>
        <MenuCardList cards={sharedPlaces} />
      </nav>
    </>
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
      <CardRail layout="grid" label={menu.heading} cards={menu.cards} documentLinks rememberGoalEntry size="compact" prevLabel={menu.previous} nextLabel={menu.next} testId="goal-rail" />
    </section>
  );
}
