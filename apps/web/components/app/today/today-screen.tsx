import { Suspense } from "react";
import { getTranslations } from "next-intl/server";

import { HomeTrace } from "@/components/app/home/home-trace";
import { HomeEmployerVisibility } from "@/components/app/home/home-employer-visibility";
import { HomeAgencySuggestion } from "@/components/app/home/home-agency-suggestion";
import {
  HomeAvailability,
  HomeBecause,
  HomeLinePending,
  HomeOutside,
  HomeRegionPending,
  HomeRunning,
  HomeWaiting,
} from "@/components/app/home/home-regions";
import type { ActiveLocale } from "@/lib/i18n/config";
import { Link } from "@/lib/i18n/navigation";
import { journalRecordReviewHref } from "@/lib/journal/journal-record-selection";
import { AreaSwitcher } from "@/components/app/area-switcher";
import { fmtHours, hoursKnown } from "@/components/app/work-in-numbers/format";
import { SignedInGoalNavigation } from "@/components/navigation/signed-in-goal-navigation";
import { TodayIdentity, TodayPortrait } from "@/components/app/today/today-identity";
import { getWorkerCoreRow } from "@/lib/data/worker-core";
import { getOwnAvatar } from "@/lib/profile/avatar";
import { utcTodayKey } from "@/lib/time/display";
import { deriveStatedWorkFacts } from "@/lib/today/stated-work-facts";
import { workCardValuesFromRow } from "@/lib/worker/work-card";
import { workCardFieldLabels } from "@/lib/worker/work-card-labels";
import { statedWorkFactLines } from "@/lib/today/stated-work-facts-labels";
import { deriveTodayState } from "@/lib/today/today-model";
import { PERSONAL_WORK_AREAS } from "@/lib/navigation/work-areas";
import { professionDisplayName } from "@/lib/worker/self-declared-profession";
import {
  loadTodayDisplayName,
  loadTodayProfessions,
  loadTodayWorkIntelligence,
} from "@/lib/today/today-server";

/**
 * ŠIANDIEN — the worker's OPENING CONTEXT inside the ONE conversation
 * (owner decision 0017, 2026-09-22; composition from
 * `docs/design/final/01-WORKER-MOBILE-IA-2026-09-13.md` §2, §5).
 *
 * It is not a page and not a second home: the conversation's thread renders
 * it ABOVE the greeting while the conversation is opening, and the composer
 * sits right under it — the person reads their "now" and types into the same
 * screen. The first real turn replaces it with the conversation. Top to
 * bottom:
 *
 *   1. header      name · profession · today's state
 *                  (replaces the opening intro card for the worker)
 *   2. WAITING     the work-card's ONE next action (the one gold action) +
 *                  what is waiting on the person (offers · invitations ·
 *                  unread · journal items)
 *   3. RUNNING     recorded work · assigned projects · one growth sentence
 *   4. BECAUSE     what happened and — only where the event's own fact IS a
 *                  state change — event → consequence → state
 *   5. OUTSIDE     the market: one opportunity sentence with band counts
 *   6. stations    the contextual workspaces, as text links, one tap —
 *                  opportunities (the former PASAULIS tab) first
 *
 * Regions 2–5 are the owner-FROZEN four-region home (design class
 * 4e695e261), re-ported through main's readers and the restraint directives
 * (`components/app/home/home-regions.tsx`, model `lib/home/home-state.ts`):
 * each streams from its own loader; a growth sentence, an opportunity line
 * and an empty "because" are ABSENT when they have nothing to say ("Tuščia =
 * tvarkinga", owner §20); a read that failed is still named
 * (`isTodayGrowthShown`, `isTodayOpportunityShown` in the pure model).
 *
 * MOBILE IS COMPOSED SEPARATELY (the frozen class's own rule): on a phone
 * the WAITING region — which holds the one primary action — follows the
 * header directly, and the market line comes before the "because" ledger
 * (the ledger is also the activity page; the market line is a door). From
 * md up the regions read in their canonical order.
 *
 * There is no "ask" door any more: the composer IS the door, and the
 * conversation is the home (the former PAKLAUSK tab is retired).
 *
 * Every figure is a reader's figure (`lib/today/today-server.ts`) read
 * through the pure model (`lib/today/today-model.ts`); a reader that could
 * not answer is rendered as "could not read", never as zero (SEP-7).
 *
 * Secondary actions are quiet links or bordered buttons, never gold (IA
 * §5.1, owner restraint 2026-10-09). No quick-nav strip — the one top bar,
 * the station links and the conversation carry navigation.
 */
/**
 * LAYOUT STABILITY — THE FRAME PAINTS FIRST (home CLS P0, 2026-10-26).
 *
 * Measured in production: cumulative layout shift ≈ 0.55 on a phone and
 * ≈ 0.31 on a desktop, in every locale. The largest single shift (0.154 in
 * the owner's own Chrome, t≈8.0 s) was THIS component: the head awaited
 * `loadTodayHead()` — the whole player card plus a second `workers` select —
 * only to print a name and a profession, so for the full card read the home
 * showed a three-line placeholder (~90 px) and then swapped in the entire
 * ŠIANDIEN frame (554 px on a desktop, past 1300 px on a phone), pushing the
 * greeting and the conversation below it down and out of view.
 *
 * Now the head awaits only what it already has: the translations and the
 * request-cached session name. Everything slow streams INSIDE a frame whose
 * size is known from the first paint:
 *   - the profession and today's state are inline text in ONE header line,
 *     each behind its own boundary with a same-line placeholder;
 *   - every region keeps its own boundary (#1011: no read holds the surface)
 *     and every pending state is a region-shaped placeholder that RESERVES
 *     the region's typical height — none of them is `fallback={null}` above
 *     the stations, so nothing appears out of nothing and pushes the screen;
 *   - the stations are rendered at once (their track is a fixed `h-40`).
 *
 * The pending component below is what the boundary shows in the rare case
 * the head has not resolved by the first flush. It draws the SAME footprint
 * (header · the two region columns · the stations), so even that swap moves
 * nothing the person can see.
 */
function TodayScreenPending() {
  return (
    <div
      aria-hidden
      data-testid="today-screen-pending"
      className="mx-auto flex w-full max-w-6xl flex-col gap-4 sm:gap-5 lg:gap-6"
    >
      {/* The person's card: portrait row + the three facts. */}
      <div className="flex min-h-72 flex-col gap-1 rounded-card border border-ink-600/70 bg-ink-800/40 p-4 sm:min-h-64 sm:p-6">
        <span className="h-5 w-24 animate-pulse rounded bg-ink-700 motion-reduce:animate-none" />
        <span className="h-9 w-56 animate-pulse rounded bg-ink-700 motion-reduce:animate-none sm:h-10" />
        <span className="h-5 w-40 animate-pulse rounded bg-ink-700 motion-reduce:animate-none" />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 sm:gap-5 lg:grid-cols-12 lg:gap-6">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5 lg:col-span-7 lg:gap-6">
          <HomeRegionPending size="action" />
          <HomeLinePending />
          <HomeRegionPending />
          <HomeRegionPending />
        </div>
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5 lg:col-span-5 lg:gap-6">
          <HomeRegionPending />
        </div>
      </div>
      <div data-testid="today-stations-pending" className="border-t border-ink-600/70 pt-4 sm:pt-5">
        <span className="block h-5 w-32 animate-pulse rounded bg-ink-700 motion-reduce:animate-none" />
        <div className="mt-2 h-40" />
      </div>
    </div>
  );
}

export function TodayScreen({ locale }: { locale: ActiveLocale }) {
  return (
    <Suspense fallback={<TodayScreenPending />}>
      <TodayScreenHead locale={locale} />
    </Suspense>
  );
}

/** Awaits NOTHING slow — translations, the request-cached session name and
 *  the request-cached worker row, which the dashboard page starts as soon
 *  as it knows this is the worker home, ahead of its own read batch
 *  (`home-cls-stability.test.ts` pins both, and that no player-card read is
 *  awaited here). The slow readers stream inside the frame it draws. */
async function TodayScreenHead({ locale }: { locale: ActiveLocale }) {
  const [t, tNav, tCard, tDemand, tAvatar, displayName, workerRow] = await Promise.all([
    getTranslations("todayScreen.home"),
    getTranslations("common.nav"),
    getTranslations("auth.dashboard.workCard"),
    getTranslations("structuredDemand"),
    getTranslations("profileAvatar"),
    loadTodayDisplayName(),
    getWorkerCoreRow(),
  ]);

  return (
    <div data-testid="today-screen" className="mx-auto flex w-full max-w-6xl flex-col gap-4 sm:gap-5 lg:gap-6">
      {/* 1 · THE PERSON — portrait, name, what they do, where today stands,
          then what they said about their next job. The name and the facts are
          in hand at once; the photo, the profession and the state each
          stream into a box or line that is already there, so the card's
          height is settled from the first paint. */}
      <header
        data-testid="today-header"
        className="overflow-hidden rounded-card border border-ink-600/70 bg-ink-800 shadow-card"
      >
        <TodayIdentity
          eyebrow={t("eyebrow")}
          name={displayName ?? t("headerNoName")}
          portrait={
            <Suspense fallback={<TodayPortrait name={displayName} />}>
              <TodayOwnPhoto name={displayName} />
            </Suspense>
          }
          line={
            <>
              <Suspense fallback={<InlinePending />}>
                <TodayProfession />
              </Suspense>
              <span aria-hidden className="text-text-muted max-sm:hidden">
                ·
              </span>
              <Suspense fallback={<Reading label={t("reading")} />}>
                <TodayStateLine locale={locale} />
              </Suspense>
            </>
          }
          facts={statedWorkFactLines(deriveStatedWorkFacts(workerRow, utcTodayKey()), locale, tCard)}
          values={workCardValuesFromRow(workerRow)}
          labels={workCardFieldLabels(tCard, tDemand, tAvatar("remove"), locale)}
        />
      </header>

      {/* THE FOUR REGIONS — two columns from lg (01+02 | 03+04), one column
          on a phone in DOM order 01→04 (the one primary action first). Each
          streams from its own loader behind a placeholder that RESERVES the
          region's typical height (`HomeRegionPending` / `HomeLinePending`),
          so a region resolving late grows by a few lines at most instead of
          appearing out of nothing.

          `grid-cols-1` is load-bearing, not decoration: without an explicit
          template the phone gets ONE IMPLICIT `auto` column, which grows to
          the min-content of its widest child. A `truncate`d trace title is
          min-content = the whole unwrapped line, so the column (and every
          region in it) rendered 816px wide inside a 390px phone and the
          clipped overflow hid the buttons, counts and "Visa veikla"
          (UX review 2026-10-24). `grid-cols-1` is `minmax(0, 1fr)`; the
          columns carry `min-w-0` for the same reason on lg. */}
      <div data-testid="today-regions" className="grid grid-cols-1 items-start gap-4 [counter-reset:home-region] sm:gap-5 lg:grid-cols-12 lg:gap-6">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5 lg:col-span-7 lg:gap-6">
          <Suspense fallback={<HomeRegionPending label={t("reading")} size="action" />}>
            <HomeWaiting locale={locale} />
          </Suspense>

          {/* CAN EMPLOYERS FIND ME? — the status line and its ONE action, on
              every visit, directly under the one primary action (which stays
              first on a phone — IA 2026-09-13 §5). Owner goal 2026-10-24,
              "matchability". It replaced the once-only ask, which vanished
              after any decision: a findable worker never saw on the home that
              they were findable, and "not now" removed the question for good.
              The SAME consent component as every other door (compact, source
              "home"); streams on its own, never blocks the regions. It renders
              for every worker row, so its pending state reserves the compact
              line's height — arriving out of nothing, it pushed the trace,
              the running region and the stations down. */}
          {/* The reserve follows what the line will be: with a worker row it
              is the consent block (≈220 px on a phone); without one it is
              either nothing or the one-line "could not be read" answer, so
              it keeps the one-line reserve and a collapse moves no more
              than it did before. */}
          <Suspense fallback={<HomeLinePending reserve={workerRow ? "consent" : "line"} />}>
            <HomeEmployerVisibility locale={locale} />
          </Suspense>

          {/* KAS PASIKEITĖ — the consequence trace (Future Experience A,
              owner 2026-10-14): what the person did → what changed → what it
              opened, from the ONE read-only trace reader. Directly under the
              one action, so the screen reads "what now · what my work did". */}
          <Suspense fallback={<HomeRegionPending label={t("reading")} />}>
            <HomeTrace locale={locale} />
          </Suspense>

          <Suspense fallback={<HomeRegionPending label={t("reading")} />}>
            <HomeRunning locale={locale} />
          </Suspense>
        </div>

        {/* The right column on lg; under the left column on a phone. A
            region with nothing to say is still left out once read ("Tuščia =
            tvarkinga"); while it reads it is a placeholder, never a nothing
            that then appears above the stations. */}
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5 lg:col-span-5 lg:gap-6">
          <Suspense fallback={<HomeRegionPending label={t("reading")} />}>
            <HomeOutside locale={locale} />
          </Suspense>
          <Suspense fallback={<HomeRegionPending label={t("reading")} />}>
            <HomeBecause locale={locale} plainOnly />
          </Suspense>
        </div>
      </div>

      {/* THE SIX GOALS — the public home's goal navigator, signed in
          (owner P0 2026-11-23, CAROUSEL_NAVIGATION_SPEC N4): the same six
          goals for every role, each opening the functions this person may
          use. After the regions, so the one primary action stays on the
          first screen of a phone; directly above the stations it replaces
          in N6. Streams behind a box of the rail's height, so nothing below
          moves when it arrives. */}
      <Suspense fallback={<div data-testid="signed-in-goals-pending" className="min-h-[13rem]" aria-hidden />}>
        <SignedInGoalNavigation />
      </Suspense>

      {/* 6 · STATIONS — the contextual workspaces, one tap each, as the light
          3D area switcher (owner order 2026-10-25): cards with depth, the
          chosen one in front, from the ONE area model (`PERSONAL_WORK_AREAS`,
          derived from TODAY_STATIONS — opportunities first). Rendered at once:
          no read stands behind it, and its track is a fixed height. */}
      <div data-testid="today-stations" className="border-t border-ink-600/70 pt-4 sm:pt-5">
        <AreaSwitcher
          title={t("stations.title")}
          prevLabel={tNav("previous")}
          nextLabel={tNav("next")}
          hereLabel={tNav("youAreHere")}
          testId="today-area-switcher"
          items={PERSONAL_WORK_AREAS.map((s) => ({
            id: s.id,
            href: s.href,
            iconKey: s.iconKey,
            label: t(`stations.${s.id}`),
            testId: `today-station-${s.id}`,
          }))}
        />
      </div>

      {/* PARTIAL vs TOTAL unavailability — from the same request-cached
          loaders (no extra reads). It can only be known once the SLOWEST
          region has answered, and it renders only when one of them failed —
          each of which already names its own failure with a retry in place.
          So it closes the frame, AFTER the stations: a line arriving late
          there can no longer push the painted home down, as it did from
          above the regions (it was the one `fallback={null}` boundary that
          could move everything). */}
      {/* A RECRUITMENT AGENCY the worker may choose to join (admin-kept list,
          database-gated: only a worker no agency represents, never again after
          they left that agency). Never pre-selected, never blocking. AFTER the
          stations, so arriving late it moves nothing that is already painted;
          for everyone else it renders nothing. */}
      <Suspense fallback={null}>
        <HomeAgencySuggestion />
      </Suspense>

      <Suspense fallback={null}>
        <HomeAvailability />
      </Suspense>
    </div>
  );
}

/** A header fact is also its door; the vertical padding makes it a full touch
 *  target without moving the line it sits in. */
const LINE_LINK =
  "-my-3 inline-flex items-center rounded-control underline-offset-4 hover:text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

/** The person's own photo, or their monogram — never a stand-in face. */
async function TodayOwnPhoto({ name }: { name: string | null }) {
  const [avatar, t] = await Promise.all([getOwnAvatar(), getTranslations("profileAvatar")]);
  return (
    <Link
      href="/dashboard/profile?tab=details#profile-identity"
      aria-label={t(avatar.signedUrl ? "change" : "upload")}
      data-testid="today-portrait-change"
      className="min-h-11 shrink-0 rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
      prefetch={false}
    >
      <TodayPortrait name={name} url={avatar.signedUrl} />
    </Link>
  );
}

/** The person's profession, in the header line — from the ONE cached
 *  profession read (`loadTodayProfessions`), never the player card. The first
 *  profession this person holds that can be named — a registry one through
 *  the catalogue, or their OWN WORDS exactly as typed. The registry primary
 *  still leads when there is one; nothing here interprets the words. */
async function TodayProfession() {
  const [t, tProf, head] = await Promise.all([
    getTranslations("todayScreen.home"),
    getTranslations("professions"),
    loadTodayProfessions(),
  ]);
  const professionLabel =
    head.professions
      .map((entry) =>
        professionDisplayName(entry, (slug) => (tProf.has(slug) ? tProf(slug) : null)),
      )
      .find((name): name is string => !!name) ??
    (head.professionSlug && tProf.has(head.professionSlug)
      ? tProf(head.professionSlug)
      : null);
  return (
    <Link href="/dashboard/profile?tab=edit#profile-edit" data-testid="today-profession" className={`min-h-11 ${LINE_LINK}`} prefetch={false}>
      {professionLabel ?? t("professionUnknown")}
    </Link>
  );
}

/** A same-line placeholder for an inline header fact: it holds the line's
 *  height and about a word's width, says nothing, and is hidden from
 *  assistive tech (the state line beside it announces the read). */
function InlinePending() {
  return (
    <span
      aria-hidden
      className="inline-block h-[1em] w-24 animate-pulse rounded bg-ink-700 align-middle motion-reduce:animate-none"
    />
  );
}

/** Today's state under the name — from the SAME journal read the RUNNING
 *  region streams (request-cached), so the header and the figures can never
 *  disagree. */
async function TodayStateLine({ locale }: { locale: ActiveLocale }) {
  const [t, tRegion, wi] = await Promise.all([
    getTranslations("todayScreen.home"),
    getTranslations("homeRegions.running"),
    loadTodayWorkIntelligence(),
  ]);
  const state = deriveTodayState(wi);
  const today = wi?.periods.find((p) => p.key === "today");
  const href =
    state.kind === "recorded" && today
      ? journalRecordReviewHref("recorded", today)
      : state.kind === "nothing"
        ? "/dashboard/journal#journal-composer"
        : null;
  const text =
    state.kind === "recorded"
      ? hoursKnown(state)
        ? t("state.recorded", { entries: state.entries, hours: fmtHours(state.hours, locale) })
        : `${tRegion("today")}: ${tRegion("entries", { n: state.entries })}`
      : state.kind === "nothing"
        ? t("state.nothing")
        : t("state.unknown");
  return href ? (
    <Link href={href as "/dashboard"} className={`min-h-11 text-text-secondary ${LINE_LINK}`} data-testid="today-state" data-state={state.kind} prefetch={false}>
      {text}
    </Link>
  ) : (
    <span className="text-text-secondary" data-testid="today-state" data-state={state.kind}>
      {text}
    </span>
  );
}

/** The honest streaming placeholder: a sentence that says a read is in
 *  progress — never an empty box that reads as "nothing here". */
function Reading({ label }: { label: string }) {
  return (
    <span role="status" aria-live="polite" className="text-support text-text-muted">
      {label}
    </span>
  );
}
