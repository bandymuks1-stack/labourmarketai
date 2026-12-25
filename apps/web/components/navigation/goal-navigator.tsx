"use client";

import { useEffect, useMemo, useState } from "react";

import { Link } from "@/lib/i18n/navigation";
import {
  ASSISTANT_HREF,
  goalFromFragment,
  publicNavigationHref,
  type PublicIntentId,
} from "@/lib/navigation/public-intents";
import { dashboardGoalHref } from "@/lib/navigation/dashboard-goal";
import { CardRail, type RailCard } from "@/components/navigation/card-rail";
import { NavigationBack } from "@/components/navigation/navigation-back";
import { cn } from "@/lib/utils";

export type NavigatorGoal = RailCard & {
  /** The goal's full name, shown as the panel title. */
  readonly title: string;
  readonly functions: readonly RailCard[];
  /** True when the goal has a profession catalogue. */
  readonly hasCatalogue: boolean;
};

export type NavigatorProfession = RailCard & { readonly sector: string };

export type NavigatorLabels = {
  readonly heading: string;
  readonly previous: string;
  readonly next: string;
  readonly close: string;
  readonly functions: string;
  readonly professions: string;
  readonly searchLabel: string;
  readonly searchPlaceholder: string;
  readonly searchSubmit: string;
  readonly allSectors: string;
  readonly fullList: string;
  readonly viewAll: string;
};

const NAVIGATOR_ID = "goals";
const PANEL_CLASS = "min-w-0 flex-col gap-4 rounded-2xl border border-ink-600 bg-ink-900/60 p-4 sm:p-6";
const PANEL_TITLE_CLASS = "font-display text-lg font-semibold text-text-primary sm:text-xl";
const TAB_CLASS =
  "inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium transition-colors motion-reduce:transition-none";
const TAB_ON_CLASS = "bg-brand-blue text-text-on-brand";
const TAB_OFF_CLASS = "text-text-secondary hover:text-text-primary";

/** The URL chooses the view. Both the home cards and category actions are real links. */
export function GoalNavigator({
  goals,
  selectedGoal,
  requestedGroup,
  publicDirectory = false,
  backLabel,
  professions,
  sectors,
  labels,
  locale,
  headingLevel = "h2",
  lead,
}: {
  goals: readonly NavigatorGoal[];
  selectedGoal?: PublicIntentId;
  requestedGroup?: string | string[];
  publicDirectory?: boolean;
  backLabel?: string;
  professions: readonly NavigatorProfession[];
  sectors: ReadonlyArray<{ readonly key: string; readonly label: string }>;
  labels: NavigatorLabels;
  locale: string;
  headingLevel?: "h1" | "h2";
  /** One supporting line directly under the heading: who it is for and what
   *  is free. Above the goals, so it is read before the choice. */
  lead?: string;
}) {
  const active = goals.find(goal => goal.id === selectedGoal);
  useEffect(() => {
    if (!publicDirectory || selectedGoal) return;
    const openLegacyLink = () => {
      const id = goalFromFragment(window.location.hash);
      if (id) window.location.replace(`/${locale}${publicNavigationHref(id)}`);
    };
    openLegacyLink();
    window.addEventListener("hashchange", openLegacyLink);
    return () => window.removeEventListener("hashchange", openLegacyLink);
  }, [locale, publicDirectory, selectedGoal]);

  const [tab, setTab] = useState<"functions" | "professions">("functions");
  const [sector, setSector] = useState<string | null>(null);
  const [fullList, setFullList] = useState(false);
  const Heading = headingLevel;
  const PanelHeading = selectedGoal ? "h1" : "h2";

  const shown = useMemo(
    () => (sector ? professions.filter((p) => p.sector === sector) : professions),
    [professions, sector],
  );
  const showProfessions = active?.hasCatalogue && tab === "professions";
  const chip =
    "inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium transition-colors motion-reduce:transition-none";

  return (
    <section
      id={NAVIGATOR_ID}
      data-testid="goal-navigator"
      className={cn("relative flex min-w-0 scroll-mt-32 flex-col", !selectedGoal && lead ? "gap-1 sm:gap-4" : "gap-4")}
    >
      {!selectedGoal && (
        <>
          <Heading className="font-display text-xl font-bold tracking-tightest text-text-primary sm:text-2xl">
            {labels.heading}
          </Heading>
          {lead && (
            <p
              data-testid="goal-lead"
              className="max-w-3xl text-sm leading-snug text-text-secondary sm:-mt-2 sm:text-base"
            >
              {lead}
            </p>
          )}

          <CardRail
            label={labels.heading}
            testId="goal-rail"
            size="compact"
            cards={goals}
            layout="grid"
            prevLabel={labels.previous}
            nextLabel={labels.next}
          />
        </>
      )}

      {active && (
        <div data-testid="goal-panel" data-goal={active.id} data-navigation-screen={selectedGoal} className={cn("flex", PANEL_CLASS)}>
          {selectedGoal && <NavigationBack href={publicDirectory ? publicNavigationHref("menu") : ASSISTANT_HREF} label={backLabel ?? labels.close} testId="goal-panel-close" />}
          <div className="flex items-start justify-between gap-3">
            <PanelHeading aria-live="polite" className={PANEL_TITLE_CLASS}>
              {active.title}
            </PanelHeading>
          </div>

          {active.hasCatalogue && (
            <div role="group" aria-label={active.title} className="flex w-fit rounded-full border border-ink-600 p-1">
              {(["functions", "professions"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={tab === key}
                  onClick={() => setTab(key)}
                  data-testid={`goal-tab-${key}`}
                  className={cn(TAB_CLASS, tab === key ? TAB_ON_CLASS : TAB_OFF_CLASS)}
                >
                  {labels[key]}
                </button>
              ))}
            </div>
          )}

          {!showProfessions && (
            <CardRail
              label={labels.functions}
              testId="function-rail"
              layout="grid"
              size={publicDirectory ? "regular" : "compact"}
              horizontalPhoneCards={publicDirectory}
              cards={active.functions}
              mobileGroups={selectedGoal && !publicDirectory ? {
                href: dashboardGoalHref(selectedGoal), requestedGroup,
              } : undefined}
              prevLabel={labels.previous}
              nextLabel={labels.next}
            />
          )}

          {showProfessions && (
            <div className="flex min-w-0 flex-col gap-3" data-testid="profession-box">
              {/* A plain GET form to the board: search works without JS. */}
              <form action={`/${locale}/jobs`} method="get" className="flex gap-2">
                <label htmlFor="goal-q" className="sr-only">
                  {labels.searchLabel}
                </label>
                <input
                  id="goal-q"
                  name="q"
                  type="search"
                  maxLength={120}
                  placeholder={labels.searchPlaceholder}
                  className="min-h-11 min-w-0 flex-1 rounded-control border border-ink-500 bg-ink-900 px-3 text-sm text-text-primary placeholder:text-text-muted"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-11 shrink-0 items-center rounded-control bg-brand-blue px-4 text-sm font-semibold text-text-on-brand transition-colors hover:bg-brand-champagne motion-reduce:transition-none"
                >
                  {labels.searchSubmit}
                </button>
              </form>

              <div
                className="flex flex-wrap gap-2 py-1"
                data-testid="sector-chips"
              >
                <button
                  type="button"
                  aria-pressed={sector === null}
                  onClick={() => setSector(null)}
                  className={cn(chip, sector === null ? "border-brand-blue bg-ink-800 text-text-primary" : "border-ink-600 text-text-secondary")}
                >
                  {labels.allSectors}
                </button>
                {sectors.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={sector === s.key}
                    onClick={() => setSector(s.key)}
                    data-testid={`sector-chip-${s.key}`}
                    className={cn(chip, sector === s.key ? "border-brand-blue bg-ink-800 text-text-primary" : "border-ink-600 text-text-secondary")}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {!fullList && (
                <CardRail
                  label={labels.professions}
                  layout="grid"
                  testId="profession-rail"
                  cards={shown}
                  prevLabel={labels.previous}
                  nextLabel={labels.next}
                />
              )}
              {fullList && (
                <ul
                  data-testid="profession-list"
                  className="grid grid-cols-2 gap-x-4 sm:grid-cols-3 lg:grid-cols-4"
                >
                  {shown.map((p) => (
                    <li key={p.id}>
                      <Link
                        href={p.href}
                        className="flex min-h-11 items-center text-sm text-text-secondary underline-offset-4 hover:text-text-primary hover:underline"
                      >
                        {p.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex flex-wrap items-center gap-x-4">
                <button
                  type="button"
                  aria-pressed={fullList}
                  onClick={() => setFullList((v) => !v)}
                  data-testid="profession-full-list"
                  className="inline-flex min-h-11 items-center text-sm font-medium text-text-primary underline underline-offset-4 hover:text-brand-blue"
                >
                  {labels.fullList}
                </button>
                <Link
                  href="/jobs"
                  data-testid="goal-view-all"
                  className="inline-flex min-h-11 items-center text-sm font-medium text-text-secondary underline underline-offset-4 hover:text-text-primary"
                >
                  {labels.viewAll}
                </Link>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
