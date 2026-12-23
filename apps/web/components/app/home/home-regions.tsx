import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { HomeEntityRow } from "@/components/app/home/home-entity-row";
import { HomeFirstValueView } from "@/components/app/home/home-first-value";
import { HomeRetry } from "@/components/app/home/home-retry";
import { LevelMark } from "@/components/app/premium/grammar";
import { StatusChip } from "@/components/app/status-chip";
import { VerifyEmailPrompt } from "@/components/app/verify-email-prompt";
import { hoursKnown, recordedHours, type Translate } from "@/components/app/work-in-numbers/format";
import { WorkerInterestButton } from "@/components/app/worker-interest-button";
import { buttonLinkClassName } from "@/components/ui/Button";
import {
  loadHomeBecause,
  loadHomeOutside,
  loadHomeRecord,
  loadHomeRunning,
  loadHomeWaiting,
} from "@/lib/home/home-server";
import { loadHomeFirstValue } from "@/lib/home/first-value-server";
import type { PersonalRecord } from "@/lib/home/personal-record";
import type {
  BecauseRegion,
  HomeChange,
  OutsideRegion,
  RunningRegion,
  WaitingRegion,
} from "@/lib/home/home-state";
import type { ActiveLocale } from "@/lib/i18n/config";
import { Link } from "@/lib/i18n/navigation";
import type { GrowthDirection } from "@/lib/journal/growth-reading";
import { opportunitiesHrefFor } from "@/lib/cv/cv-market-reach";
import { journalCheckRecordsHref, journalMonthRecordsHref } from "@/lib/journal/journal-record-selection";
import { FIT_BAND_ORDER, fitBandHref, type FitBand } from "@/lib/opportunities/fit-band";
import { LIVING_CV_HREF, type FocusRow, type OpportunityFocus } from "@/lib/home/opportunity-focus";
import type { SkillLearning } from "@/lib/home/skill-learning";
import { buildWorkTypeLabelMap } from "@/lib/taxonomy/work-categories";
import { formatUtcDate } from "@/lib/time/display";
import {
  isTodayGrowthShown,
  isTodayOpportunityShown,
  type TodayDoorKind,
  type TodayOpenItem,
} from "@/lib/today/today-model";
import { TODAY_STATIONS, type TodayStationId } from "@/lib/today/today-route";
import { cn } from "@/lib/utils";

/**
 * THE FOUR REGIONS of the worker's home — the owner-frozen design class
 * (4e695e261, branch feat/cc/visual-language-proof, commits 6207e9642 +
 * 487d3b5b9) re-ported onto main's own readers and primitives, and REWORKED
 * after the owner's D1 visual review (2026-10-14):
 *
 *   01 Laukia tavęs      WAITING  — the ONE next action + what waits on the
 *                                   person (offers, invitations, unread,
 *                                   journal items)
 *   02 Kas pasikeitė     TRACE    — the consequence trace (`home-trace.tsx`,
 *                                   Future Experience A, 2026-10-14): what the
 *                                   person did → what changed → what it opened
 *   03 Vyksta dabar      RUNNING  — recorded work as figures and a recorded /
 *                                   confirmed bar, assigned projects as
 *                                   tiles, one growth sentence
 *   04 Tavo galimybės    OUTSIDE  — the market as a fit-band bar
 *   05 Naujausi įvykiai  BECAUSE  — what happened; on the home only the PLAIN
 *                                   events (the causal chains moved to 02)
 *
 * Desktop uses its width: two columns (01+02 | 03+04) from `lg`. The phone
 * reads 01→04 in DOM order, titles sit inside the card head (no separate
 * title band), and the event list is short — everything else is one tap away.
 *
 * RESTRAINT (owner directions 2026-10-09/10): ONE gold action on the whole
 * screen (`today-next-cta`), structure over colour, sentence case — mono
 * only for numbers. Green appears ONLY for hours a manager/client approved
 * (a second party stands behind them); a state is a word in a shape.
 *
 * HONESTY (SEP-7): a reader that FAILED is named ("could not be read") with a
 * way to read again, never an empty list and never a zero; an EMPTY real
 * answer is calm and said once or left out. Every figure is a reader's own.
 *
 * Every direct action and test id the old ŠIANDIEN sections carried is kept.
 */

const stationHref = (id: TodayStationId): string => TODAY_STATIONS.find((s) => s.id === id)!.href;

/** At most this many projects are named on the home; the rest are one link away. */
export const HOME_PROJECTS_SHOWN = 4;
/** At most this many happenings on the home; the activity page keeps the rest. */
export const HOME_EVENTS_SHOWN = 3;
/** On a phone the list stops at two; the rest are one tap away. */
const HOME_EVENTS_SHOWN_PHONE = 2;

/** A whole row that is one door — the 44 px floor is part of the constant. */
const ROW_LINK =
  "flex min-h-11 group items-center justify-between gap-4 rounded-control px-3 -mx-3 py-2 text-support text-text-primary sm:py-2.5 sm:text-body transition-colors hover:bg-ink-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const ARROW = "shrink-0 text-text-muted transition-transform group-hover:translate-x-0.5";
const LABEL = "text-support font-medium text-text-muted";
const NOTE = "text-support text-text-secondary";
const NUMERAL = "font-display font-semibold tabular-nums tracking-tightest text-text-primary";
/** A secondary action: quiet bordered button, never gold. */
const SECONDARY = `${buttonLinkClassName("secondary")} shrink-0 max-md:w-full`;

function Reading({ label }: { readonly label: string }) {
  return (
    <p role="status" aria-live="polite" className="text-support text-text-muted">
      {label}
    </p>
  );
}

/**
 * HEIGHTS A PENDING REGION RESERVES (home CLS P0, 2026-10-26).
 *
 * The placeholder used to be one line in a padded box (~62 px). Every region
 * that then resolved grew by its whole body and pushed everything under it —
 * the next region, the stations, the greeting — while the person was reading
 * (production: CLS ≈ 0.55 on a phone, ≈ 0.31 on a desktop). Each placeholder
 * now has the region's own frame (the same padding and title row as
 * `Region`) and reserves the height of the region's SMALLEST usual answer,
 * so arriving data only ever adds the lines beyond it:
 *
 *   action  WAITING with its one next action — title, the action's sentence
 *           and its "why", and the full-width gold button on a phone (one row
 *           with the button beside it from md);
 *   region  a region with a title and two rows (TRACE, RUNNING, OUTSIDE,
 *           BECAUSE) — RUNNING usually grows past it, but it sits last in its
 *           column, so what it pushes is below it;
 *
 * and `HomeLinePending` reserves the compact employer-visibility line
 * (its status, sentence, private-data line and control).
 * Minimum heights only: nothing is clipped, nothing is hidden.
 */
const PENDING_RESERVE = {
  action: "min-h-48 md:min-h-36",
  region: "min-h-36 sm:min-h-40",
} as const;

/** The streaming placeholder a region shows while its reader is read — the
 *  region's own frame at its reserved height. With a `label` it says that a
 *  read is in progress (the region boundaries); without one it is a silent
 *  shape (the frame-level pending, `TodayScreenPending`). */
export function HomeRegionPending({
  label,
  size = "region",
}: {
  readonly label?: string;
  readonly size?: keyof typeof PENDING_RESERVE;
}) {
  return (
    <div
      data-testid="home-region-pending"
      data-reserve={size}
      className={cn(
        "flex flex-col gap-3 rounded-card border border-ink-600/70 bg-ink-800/40 p-4 sm:gap-4 sm:p-6",
        PENDING_RESERVE[size],
      )}
    >
      <span aria-hidden className="h-6 w-40 animate-pulse rounded bg-ink-700/70 motion-reduce:animate-none sm:h-7" />
      {label ? <Reading label={label} /> : null}
    </div>
  );
}

/** The pending state of the compact employer-visibility line (a compact
 *  `Card`: the status line, its one- or two-line sentence, the private-data
 *  line and its one 44 px control).
 *
 *  SIZED FROM A MEASUREMENT (phone LCP/CLS pass, 2026-12-02). The reserve
 *  was one line (96 px); ux-metrics phone 46922586504 measured the resolved
 *  block at 221–261 px on a 390 px phone in every locale, and it was the
 *  block that moved most (`cls_top=home-employer-visibility`, growth
 *  97–179 px) on six of the eleven worker home loads. It now reserves the
 *  smallest usual answer — 208 px on a phone, where the sentences wrap to
 *  two or three lines, 160 px from `sm`, where they fit on one or two.
 *  An account with no worker row keeps the one-line reserve: its answer is
 *  nothing (or the failed-read line), so the big reserve would collapse. */
export const LINE_PENDING_RESERVE = {
  /** The consent block a worker row answers with. */
  consent: "min-h-52 sm:min-h-40",
  /** No worker row: nothing, or the one-line "could not be read" answer. */
  line: "min-h-24",
} as const;

export function HomeLinePending({
  reserve = "consent",
}: {
  readonly reserve?: keyof typeof LINE_PENDING_RESERVE;
}) {
  return (
    <div
      aria-hidden
      data-testid="home-line-pending"
      data-reserve={reserve}
      className={cn("rounded-card border border-ink-600/70 bg-ink-800/40 p-4", LINE_PENDING_RESERVE[reserve])}
    >
      <span className="block h-5 w-3/4 animate-pulse rounded bg-ink-700/70 motion-reduce:animate-none" />
    </div>
  );
}

export { Region, Unreadable, retryLabels, type RetryLabels } from "@/components/app/home/region-frame";
import { Region, Unreadable, retryLabels, type RetryLabels } from "@/components/app/home/region-frame";

// ───────────────────────── 01 · WAITING ─────────────────────────

export async function HomeWaiting({ locale }: { readonly locale: ActiveLocale }) {
  const { region, unknownDoors, mailboxProof } = await loadHomeWaiting();
  return <HomeWaitingView locale={locale} region={region} unknownDoors={unknownDoors} mailboxProof={mailboxProof} />;
}

/** Data-driven view, so every state is provable without a database
 *  (`lib/home/home-regions-render.test.ts`). */
export async function HomeWaitingView({
  locale,
  region,
  unknownDoors,
  mailboxProof = false,
}: {
  readonly locale: ActiveLocale;
  readonly region: WaitingRegion;
  readonly unknownDoors: readonly TodayDoorKind[];
  /** Invitations wait on the person proving their mailbox (W-1): the
   *  existing proof prompt, never "could not be read". */
  readonly mailboxProof?: boolean;
}) {
  const [t, tRegion, tCard, tJournal, tUnits] = await Promise.all([
    getTranslations("todayScreen.home"),
    getTranslations("homeRegions.waiting"),
    getTranslations("auth.dashboard.workCard"),
    getTranslations("journal.intelligence"),
    getTranslations("productivityUnits"),
  ]);
  const rl = await retryLabels();
  const fmtHours = (h: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(h);
  const unitName = (slug: string) => (tUnits.has(slug) ? tUnits(slug) : slug);

  const openItemHref = (item: TodayOpenItem): string =>
    item.kind === "check" ? journalCheckRecordsHref(item.check) : item.href;
  const openItemText = (item: TodayOpenItem): string => {
    switch (item.kind) {
      case "offers":
        return t("open.offers", { n: item.count });
      case "invitations":
        return t("open.invitations", { n: item.count });
      case "referral":
        return t("open.referralReview", { n: item.count });
      case "unread":
        return t("open.unread", { n: item.count });
      case "untimed":
        return t("open.untimed", { n: item.entries });
      case "unlabelled":
        return t("open.unlabelled", { n: item.entries });
      case "check": {
        const c = item.check;
        return (
          tJournal(`checks.${c.code}`, {
            hours: fmtHours(c.hours),
            day: c.day,
            entries: c.entryIds.length,
            title: c.title ?? tJournal("checks.untitled"),
            ignored: c.ignored ? `${fmtHours(c.ignored.value)} ${unitName(c.ignored.unit)}` : "",
          }) +
          (c.organizationHours > 0
            ? ` ${tJournal("checks.organizationHours", { hours: fmtHours(c.organizationHours) })}`
            : "")
        );
      }
    }
  };

  if (region.kind === "unknown") {
    return (
      <Region id="waiting" index="01" title={tRegion("title")} state="unknown">
        <Unreadable text={tRegion("unknown")} testid="today-next-unknown" labels={rl} />
      </Region>
    );
  }

  const next = region.items.find((i) => i.kind === "next");
  const open = region.items.filter((i): i is Extract<typeof i, { kind: "open" }> => i.kind === "open");
  const openUnknown = region.openUnknown || unknownDoors.length > 0;
  const count = open.length + (next ? 1 : 0);

  return (
    <Region
      id="waiting"
      index="01"
      title={tRegion("title")}
      state="known"
      featured={Boolean(next)}
      aside={
        count > 0 ? (
          <span className="rounded-full border border-ink-500 px-2.5 py-0.5 font-mono text-meta tabular-nums text-text-secondary" data-testid="home-waiting-count">
            {count}
          </span>
        ) : null
      }
    >
      {next ? (
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between" data-testid="today-next">
          <div className="min-w-0">
            <p className="font-display text-body font-semibold text-text-primary sm:text-card-title">{tCard(`next.${next.next.dim}`)}</p>
            {/* No "why" line under the action (owner decisions 0032 and 0034:
                no explanatory text; the action names itself). The chat's
                player card still says why when asked. */}
            {next.next.stale ? (
              <p className={`mt-1 ${NOTE}`} data-testid="today-next-stale">
                {tCard("stale.body")}
              </p>
            ) : null}
            {/* EVIDENCE FIRST keeps what it displaced reachable: the
                profession / profile (or another unmet card dimension) as a
                QUIET text link — never a second gold action. */}
            {next.next.secondary ? (
              <Link
                href={next.next.secondary.href as "/dashboard"}
                data-testid="today-next-secondary"
                data-dim={next.next.secondary.dim}
                className="mt-1 inline-flex min-h-11 items-center text-support font-medium text-text-secondary underline-offset-4 hover:text-text-primary hover:underline"
                prefetch={false}
              >
                {tCard(`next.${next.next.secondary.dim}`)} →
              </Link>
            ) : null}
          </div>
          {/* THE ONE GOLD ACTION on the whole home. */}
          <Link
            href={next.next.href as "/dashboard"}
            data-testid="today-next-cta"
            className={`${buttonLinkClassName("primary")} shrink-0 max-md:w-full`}
            prefetch={false}
          >
            {tCard(`next.${next.next.dim}`)}
          </Link>
        </div>
      ) : null}

      {region.nextUnknown ? (
        <p className={NOTE} data-testid="today-next-unknown" role="status">
          {t("next.unknown")}
        </p>
      ) : null}

      {open.length > 0 ? (
        <ul
          className={cn("flex flex-col", next && "border-t border-ink-600/60 pt-2")}
          data-testid="today-open"
          data-attention-unknown={unknownDoors.length > 0 ? unknownDoors.join(" ") : undefined}
        >
          {open.map(({ item }, i) => (
            <li key={item.kind === "check" ? item.check.key : `${item.kind}-${i}`}>
              <Link href={openItemHref(item) as "/dashboard"} data-testid={`today-open-${item.kind}`} className={ROW_LINK} prefetch={false}>
                <span className="flex min-w-0 items-center gap-3">
                  <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-text-muted" />
                  <span className="min-w-0">{openItemText(item)}</span>
                </span>
                <span aria-hidden className={ARROW}>
                  →
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      {openUnknown ? (
        <div
          className={cn(open.length > 0 || next ? "border-t border-ink-600/60 pt-3" : "")}
          // Which reading is unknown (no text): the journal's, and/or the door
          // counters that could not be given (UX gap W-1 diagnosis).
          data-journal-unknown={region.openUnknown ? "true" : undefined}
          data-doors-unknown={unknownDoors.length > 0 ? unknownDoors.join(" ") : undefined}
        >
          <Unreadable text={t("open.unknown")} testid="today-open-unknown" labels={rl} />
        </div>
      ) : null}

      {/* Invitations reach only a proven mailbox (network page, the same
          prompt and words): offered here instead of a false "could not be
          read", and never as "no invitations" (W-1, 2026-11-19). */}
      {mailboxProof ? (
        <div className={cn(open.length > 0 || next || openUnknown ? "border-t border-ink-600/60 pt-3" : "")} data-testid="home-mailbox-proof">
          <VerifyEmailPrompt locale={locale} next="/dashboard" />
        </div>
      ) : null}

      {!next && open.length === 0 && !openUnknown && !mailboxProof && !region.nextUnknown ? (
        <p className={NOTE} data-testid="home-waiting-clear">
          {tRegion("clear")}
        </p>
      ) : null}
    </Region>
  );
}

// ───────────────────────── 02 · RUNNING ─────────────────────────

export async function HomeRunning({ locale }: { readonly locale: ActiveLocale }) {
  const [running, record] = await Promise.all([loadHomeRunning(), loadHomeRecord()]);
  return <HomeRunningView locale={locale} running={running} record={record} />;
}

export async function HomeRunningView({
  locale,
  running,
  record,
}: {
  readonly locale: ActiveLocale;
  readonly running: RunningRegion;
  /** The person's own record — self-only; absent/none/unknown draws nothing. */
  readonly record?: PersonalRecord;
}) {
  const [t, tRegion, tSkill, tProf] = await Promise.all([
    getTranslations("todayScreen.home"),
    getTranslations("homeRegions.running"),
    getTranslations("skillNames"),
    getTranslations("professions"),
  ]);
  const rl = await retryLabels();
  const fmtHours = (h: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(h);
  const fmtPct = (share: number) =>
    new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(share);
  const skillName = (slug: string) => (tSkill.has(slug) ? tSkill(slug) : slug);
  const professionName = (id: string) => (tProf.has(id) ? tProf(id) : id);
  const journalLink = (
    <Link href="/dashboard/journal" data-testid="today-work-open" className={`${buttonLinkClassName("secondary")} shrink-0`} prefetch={false}>
      {t("stations.journal")}
    </Link>
  );

  if (running.kind === "unknown") {
    return (
      <Region id="running" index="03" title={tRegion("title")} state="unknown" aside={journalLink}>
        <Unreadable text={t("work.unknown")} testid="today-work-unknown" labels={rl} />
      </Region>
    );
  }

  const { work, projects, growth } = running;
  const periodHours = (p: { readonly hours: number; readonly entries: number }) =>
    `${work.kind === "known" && work.truncated && hoursKnown(p) ? "≥ " : ""}${recordedHours(p, locale, tRegion as unknown as Translate)}`;
  const growthShown = isTodayGrowthShown(growth);
  const growthText = (d: GrowthDirection): string => {
    switch (d.kind) {
      case "core_strength":
        return t("growth.core_strength", {
          skill: skillName(d.slug),
          hours: fmtHours(d.why.attributedHours),
          percent: fmtPct(d.why.share),
        });
      case "growing":
        return t("growth.growing", { skill: skillName(d.slug), hours: fmtHours(d.why.attributedHours) });
      case "underused":
        return t("growth.underused", { skill: skillName(d.slug), days: d.why.dormantDays });
      case "self_stated":
        return t("growth.self_stated", { skill: skillName(d.slug) });
      case "adjacent_opportunity":
        return t("growth.adjacent_opportunity", {
          profession: professionName(d.professionId),
          shared: d.why.sharedCount,
          total: d.why.sharedSkills.length + d.why.missingSkills.length,
        });
    }
  };

  return (
    <Region id="running" index="03" title={tRegion("title")} state="known" aside={journalLink}>
      {/* RECORDED WORK — the journal model's own period figures, drawn as
          figures and one recorded/confirmed bar; a failed journal read is
          named, never "0 h". */}
      <div data-testid="today-work" data-state={work.kind}>
        {work.kind === "known" ? (
          <div className="flex flex-col gap-3 sm:gap-4">
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              <WorkTile
                testid="today-work-today"
                // Nothing recorded today: the tile opens the recorder.
                href={work.today.recordsHref ?? (work.today.entries === 0 ? "/dashboard/journal#journal-composer" : undefined)}
                label={tRegion("today")}
                figure={periodHours(work.today)}
                note={work.today.entries === 0 ? tRegion("noEntriesToday") : tRegion("entries", { n: work.today.entries })}
              />
              <WorkTile
                testid="today-work-week"
                href={work.week.recordsHref}
                label={tRegion("week")}
                figure={periodHours(work.week)}
                note={tRegion("entries", { n: work.week.entries })}
              />
            </div>
            <ConfirmedBar
              recorded={work.week.hours}
              confirmed={work.week.confirmedHours}
              href={work.week.confirmedHref}
              labels={{
                bar: tRegion("barLabel"),
                confirmed: (h) => tRegion("confirmed", { hours: fmtHours(h) }),
                none: tRegion("confirmedNone"),
              }}
            />
            {record?.kind === "record" ? (
              <PersonalRecordLine
                record={record}
                labels={{
                  line: tRegion("record.line", {
                    best: fmtHours(record.best.confirmedHours),
                    month: formatUtcDate(`${record.best.month}-01`, locale, { month: "long", year: "numeric" }) ?? record.best.month,
                    current: fmtHours(record.current.confirmedHours),
                  }),
                  reached: tRegion("record.reached", { hours: fmtHours(record.current.confirmedHours) }),
                  onlyYou: tRegion("record.onlyYou"),
                  bar: tRegion("record.barLabel"),
                }}
              />
            ) : null}
            {work.today.untimed > 0 ? (
              <Fact href={work.today.untimedHref} className="text-meta text-text-muted" testid="today-work-untimed">
                {t("work.untimed", { n: work.today.untimed })}
              </Fact>
            ) : null}
          </div>
        ) : (
          <Unreadable text={t("work.unknown")} testid="today-work-unknown" labels={rl} />
        )}
      </div>

      {/* WHERE I WORK — the active assignments as tiles, one tap each to the
          SAME project page; a FAILED read is named, never "no projects". */}
      {projects === null ? (
        <div className="border-t border-ink-600/60 pt-4">
          <Unreadable text={tRegion("projectsUnknown")} testid="home-projects-unknown" labels={rl} />
        </div>
      ) : projects.length > 0 ? (
        <div className="border-t border-ink-600/60 pt-3 sm:pt-4">
          <p className={LABEL}>{t("projects.title")}</p>
          <ul data-testid="today-projects" className="mt-1 grid gap-0 sm:mt-2 sm:grid-cols-2 sm:gap-2">
            {projects.slice(0, HOME_PROJECTS_SHOWN).map((p) => (
              <li key={p.projectId}>
                <Link
                  href={`/dashboard/projects/${p.projectId}` as "/dashboard"}
                  data-testid={`today-project-${p.projectId}`}
                  className="group -mx-3 flex min-h-11 h-full items-center justify-between gap-3 rounded-control px-3 py-2 transition-colors sm:mx-0 sm:items-start sm:border sm:border-ink-600/60 sm:bg-ink-900/30 sm:px-3.5 sm:py-3 hover:border-ink-500 hover:bg-ink-700/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                  prefetch={false}
                >
                  <span className="flex min-w-0 items-baseline gap-2 sm:flex-col sm:gap-0">
                    <span className="truncate text-support font-medium text-text-primary sm:text-body">{p.title?.trim() || t("projects.untitled")}</span>
                    {p.city ? <span className="truncate text-meta text-text-muted">{p.city}</span> : null}
                  </span>
                  <span aria-hidden className={ARROW}>
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {projects.length > HOME_PROJECTS_SHOWN ? (
            <Link href="/dashboard/projects" data-testid="today-projects-all" className={`${ROW_LINK} mt-1 text-support text-text-secondary`} prefetch={false}>
              <span>{t("projects.all", { count: projects.length })}</span>
              <span aria-hidden className={ARROW}>
                →
              </span>
            </Link>
          ) : null}
        </div>
      ) : null}

      {/* ONE GROWTH SENTENCE — a reading of the person's own rows, said so.
          An EMPTY reading is left out; a FAILED read is still named. */}
      {growthShown && (
        <div className="flex flex-col gap-3 border-t border-ink-600/60 pt-4 sm:flex-row sm:items-center sm:justify-between" data-testid="today-growth" data-state={growth.kind}>
          <div className="min-w-0">
            <p className={LABEL}>{t("growth.title")}</p>
            {growth.kind === "direction" ? (
              <>
                <Fact
                  href={growthHref(growth.direction)}
                  className="mt-1 text-body text-text-primary"
                  testid="today-growth-direction"
                  kind={growth.direction.kind}
                >
                  {growthText(growth.direction)}
                </Fact>
                <p className="text-meta text-text-muted">{t("growth.derived")}</p>
              </>
            ) : (
              <p className={`mt-1 ${NOTE}`}>{t("growth.unknown")}</p>
            )}
          </div>
          <Link href={stationHref("numbers")} data-testid="today-growth-open" className={SECONDARY} prefetch={false}>
            {t("stations.numbers")}
          </Link>
        </div>
      )}
    </Region>
  );
}

/** What a growth sentence is about: the skill's own records, the declared
 *  skill where it is kept, or the open work of the neighbouring trade. */
function growthHref(d: GrowthDirection): string {
  switch (d.kind) {
    case "self_stated":
      return "/dashboard/profile?tab=skills#capabilities";
    case "adjacent_opportunity":
      return opportunitiesHrefFor(d.professionId);
    default:
      return `/dashboard/journal?skill=${encodeURIComponent(d.slug)}#journal-entries`;
  }
}

const FACT_LINK =
  "rounded-control transition-colors hover:text-text-primary hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

/** A stated fact; with an address it opens the records behind it. */
function Fact({
  href,
  className,
  testid,
  kind,
  children,
}: {
  readonly href?: string;
  readonly className: string;
  readonly testid: string;
  readonly kind?: string;
  readonly children: ReactNode;
}) {
  if (!href) {
    return (
      <p className={className} data-testid={testid} data-kind={kind}>
        {children}
      </p>
    );
  }
  return (
    <Link href={href as "/dashboard"} className={cn(className, FACT_LINK, "flex min-h-11 items-center")} data-testid={testid} data-kind={kind} prefetch={false}>
      <span>{children}</span>
    </Link>
  );
}

/** One period's figure; the whole tile opens the records it was counted from. */
function WorkTile({
  href,
  label,
  figure,
  note,
  testid,
}: {
  readonly href?: string;
  readonly label: string;
  readonly figure: string;
  readonly note: string;
  readonly testid: string;
}) {
  const box = "flex flex-col rounded-control border border-ink-600/60 bg-ink-900/40 px-3 py-2.5 sm:px-4 sm:py-3";
  const body = (
    <>
      <span className={`${LABEL} truncate`}>{label}</span>
      <span className={`mt-1 text-title leading-none sm:text-title-lg ${NUMERAL}`}>{figure}</span>
      <span className="mt-1.5 text-meta text-text-muted">{note}</span>
    </>
  );
  return href ? (
    <Link
      href={href as "/dashboard"}
      data-testid={testid}
      className={`${box} min-h-11 transition-colors hover:border-ink-500 hover:bg-ink-700/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue`}
      prefetch={false}
    >
      {body}
    </Link>
  ) : (
    <div data-testid={testid} className={box}>
      {body}
    </div>
  );
}

/**
 * The last 7 days as one bar: all recorded hours, and — in green, the only
 * green on the home — the part a manager/client APPROVED. Recorded is the
 * person's own statement (neutral); confirmed is a second party's.
 */
function ConfirmedBar({
  recorded,
  confirmed,
  href,
  labels,
}: {
  readonly recorded: number;
  readonly confirmed: number | undefined;
  /** The confirmed records themselves. */
  readonly href?: string;
  readonly labels: { readonly bar: string; readonly confirmed: (h: number) => string; readonly none: string };
}) {
  if (recorded <= 0) return null;
  const c = Math.max(0, Math.min(confirmed ?? 0, recorded));
  const share = c / recorded;
  // Nothing confirmed yet: a full neutral bar would read as "100 % of
  // something" — say it in one line instead.
  if (c === 0) {
    return (
      <p className="text-meta text-text-muted" data-testid="home-work-bar" data-confirmed-share="0.00">
        {labels.none}
      </p>
    );
  }
  const body = (
    <>
      <span
        role="img"
        aria-label={`${labels.bar}: ${labels.confirmed(c)}`}
        className="block h-2 w-full overflow-hidden rounded-full bg-ink-600/70"
      >
        <span className="block h-full rounded-full bg-text-muted/70" style={{ width: "100%" }}>
          <span className="block h-full rounded-full bg-state-success" style={{ width: `${Math.max(share * 100, 3)}%` }} />
        </span>
      </span>
      <span className="text-meta text-text-muted">{labels.confirmed(c)}</span>
    </>
  );
  return href ? (
    <Link href={href as "/dashboard"} className={`flex min-h-11 flex-col justify-center gap-1.5 ${FACT_LINK}`} data-testid="home-work-bar" data-confirmed-share={share.toFixed(2)} prefetch={false}>
      {body}
    </Link>
  ) : (
    <div className="flex flex-col gap-1.5" data-testid="home-work-bar" data-confirmed-share={share.toFixed(2)}>
      {body}
    </div>
  );
}

/**
 * THE PERSONAL RECORD — the person's best month of CONFIRMED hours beside
 * this month (`derivePersonalRecord`). Their own history only: no other
 * person, no average, no rank. Said "only you see this", and drawn quietly:
 * a neutral bar toward their own best, never gold (gold is an action) and
 * never green (green is a second party's confirmation of one entry).
 */
function PersonalRecordLine({
  record,
  labels,
}: {
  readonly record: Extract<PersonalRecord, { kind: "record" }>;
  readonly labels: { readonly line: string; readonly reached: string; readonly onlyYou: string; readonly bar: string };
}) {
  const share = Math.max(0, Math.min(record.current.confirmedHours / record.best.confirmedHours, 1));
  return (
    <Link
      href={journalMonthRecordsHref("confirmed", record.best.month) as "/dashboard"}
      className="flex min-h-11 flex-col gap-1.5 border-t border-ink-600/60 pt-3 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
      data-testid="home-personal-record"
      data-record-month={record.isRecordMonth ? "true" : undefined}
      prefetch={false}
    >
      <span role="img" aria-label={`${labels.bar}: ${Math.round(share * 100)}%`} className="block h-1.5 w-full overflow-hidden rounded-full bg-ink-600/70">
        <span className={cn("block h-full rounded-full bg-text-secondary", record.isRecordMonth && "ua-confirmed")} style={{ width: `${Math.max(share * 100, 2)}%` }} />
      </span>
      <span className="flex items-center gap-2 text-support text-text-primary">
        {/* Private to the person: a lock, named for assistive tech. */}
        <Lock aria-label={labels.onlyYou} role="img" className="size-3.5 flex-none text-text-muted" data-testid="home-personal-record-private" />
        {record.isRecordMonth ? labels.reached : labels.line}
      </span>
    </Link>
  );
}

// ───────────────────────── 03 · OUTSIDE (Tavo galimybės) ─────────────────────────

export async function HomeOutside({ locale }: { readonly locale?: ActiveLocale } = {}) {
  // FIRST VALUE (owner direction 2026-12-14): for a person who has just
  // arrived — no trade from the catalogue, or fewer than three skills — the
  // "start here" block stands above this region, inside the SAME boundary, so
  // no new placeholder appears or collapses on anyone else's home. It reads in
  // parallel and is left out once read when it has nothing to say.
  const [outside, start] = await Promise.all([loadHomeOutside(), loadHomeFirstValue()]);
  const market = <HomeOutsideView outside={outside} locale={locale} />;
  if (start.view.kind === "hidden") return market;
  return (
    <>
      <HomeFirstValueView start={start} locale={locale} />
      {market}
    </>
  );
}

/** Fit bands as luminance steps — strongest brightest; never gold, never green. */
const BAND_TONE: Record<string, string> = {
  strong: "bg-text-primary",
  possible: "bg-text-secondary/70",
  missing_requirement: "bg-text-muted/60",
  conflict: "bg-state-warning/60",
  not_assessed: "bg-ink-500",
};

export async function HomeOutsideView({
  outside,
  locale,
}: {
  readonly outside: OutsideRegion;
  /** Names the role of a match in the reader's language; without it a row
   *  is headed by the company (or the honest "role unknown"). */
  readonly locale?: ActiveLocale;
}) {
  const [t, tResults, tRegion] = await Promise.all([
    getTranslations("todayScreen.home"),
    getTranslations("conversation.results"),
    getTranslations("homeRegions.outside"),
  ]);
  const rl = await retryLabels();

  // A FAILED read is the region's "unknown" state — named, not dropped.
  const o = outside.kind === "unknown" ? ({ kind: "unknown" } as const) : outside.opportunity;
  // none / no-worker are EMPTY answers: left out, not stated.
  if (!isTodayOpportunityShown(o)) return null;

  const openLink = (
    <Link href="/dashboard/opportunities" data-testid="today-opportunity-open" className={`${buttonLinkClassName("secondary")} shrink-0`} prefetch={false}>
      {t("opportunity.open")}
    </Link>
  );

  // Resolved here, not as a nested async component: the region stays one
  // awaited view (the render proofs draw it to static markup).
  const focusBlock =
    o.kind === "bands" && outside.kind === "known" && outside.focus
      ? await opportunityFocusBlock(outside.focus, locale)
      : null;

  let body: ReactNode;
  switch (o.kind) {
    case "bands": {
      const bands = FIT_BAND_ORDER.filter((band) => o.counts[band] > 0);
      const total = bands.reduce((s, b) => s + o.counts[b], 0);
      const parts = bands.map((band) => t(`opportunity.band.${band}`, { n: o.counts[band] }));
      if (o.more > 0) parts.push(t("opportunity.more", { n: o.more }));
      body = (
        <div className="flex flex-col gap-3">
          {o.discoveryOnly ? <p className={LABEL}>{tResults("opportunities.titleDiscovery")}</p> : null}
          {total > 0 ? (
            <Link
              href="/dashboard/opportunities?view=all"
              data-testid="home-opportunity-bar-link"
              className="flex min-h-11 items-center rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
              prefetch={false}
            >
              <span role="img" aria-label={`${tRegion("barLabel")}: ${parts.join(", ")}`} className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full" data-testid="home-opportunity-bar">
                {bands.map((band) => (
                  <span key={band} className={cn("h-full first:rounded-l-full last:rounded-r-full", BAND_TONE[band] ?? "bg-ink-500")} style={{ flexGrow: o.counts[band] }} />
                ))}
              </span>
            </Link>
          ) : null}
          <ul className="flex flex-wrap gap-x-4 gap-y-1 sm:flex-col sm:gap-1.5" data-testid="today-opportunity-line">
            {bands.map((band) => (
              <li key={band}>
                <Link
                  href={fitBandHref(band) as "/dashboard"}
                  className={`flex min-h-11 items-center gap-2 text-support text-text-primary sm:gap-2.5 sm:text-body ${FACT_LINK}`}
                  prefetch={false}
                >
                  <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", BAND_TONE[band] ?? "bg-ink-500")} />
                  {t(`opportunity.band.${band}`, { n: o.counts[band] })}
                </Link>
              </li>
            ))}
            {o.more > 0 ? <li className="text-support text-text-muted sm:pl-5">{t("opportunity.more", { n: o.more })}</li> : null}
          </ul>
          {focusBlock}
        </div>
      );
      break;
    }
    case "unavailable":
      body = (
        <p className="text-body text-text-primary" data-testid="today-opportunity-line">
          {t("opportunity.unavailable")}
        </p>
      );
      break;
    case "unknown":
      body = (
        <div data-testid="today-opportunity-line">
          <Unreadable text={t("opportunity.unknown")} testid="home-opportunity-unknown" labels={rl} />
        </div>
      );
      break;
  }

  return (
    <Region
      id="outside"
      index="04"
      title={tRegion("title")}
      state={o.kind}
      testId="today-opportunity"
      aside={openLink}
      extra={{ "data-discovery-only": o.kind === "bands" && o.discoveryOnly ? "true" : undefined }}
    >
      {body}
    </Region>
  );
}

/** The band → chip word, the SAME five words the board and the
 *  conversation's result use (`conversation.findWork.fit*`). */
const FOCUS_BAND_LABEL: Record<FitBand, string> = {
  strong: "fitStrong",
  possible: "fitPossible",
  missing_requirement: "fitMissingRequirement",
  conflict: "fitConflict",
  not_assessed: "fitNotAssessed",
};

/**
 * THE SAME ROWS IN NAMES (owner priority 2026-12-14): which opportunities are
 * open for the person now, which of THEIR skills earn them, and the one step
 * that opens more — every word from the reader's rows
 * (`lib/home/opportunity-focus.ts`). Quiet links only: the one gold action of
 * the home stays the work card's.
 */
async function opportunityFocusBlock(
  focus: OpportunityFocus,
  locale: ActiveLocale | undefined,
): Promise<ReactNode> {
  const [tFocus, tFind, tSkill, tOpp, tlm, tProf] = await Promise.all([
    getTranslations("homeRegions.outside"),
    getTranslations("conversation.findWork"),
    getTranslations("skillNames"),
    getTranslations("opportunities"),
    getTranslations("labourMarket"),
    getTranslations("professions"),
  ]);
  const professionName = (slug: string) => (tProf.has(slug) ? tProf(slug) : slug);
  // LEARNING GROUPS FOR THE NEXT SKILL (`lib/home/skill-learning.ts`): the open
  // learning groups whose programme prepares for a profession that uses the
  // skill, each opening the EXISTING join request on the profile. No group →
  // said plainly, with the journal route; a failed read → named, not hidden.
  const learnBlock = (learn: SkillLearning): ReactNode => (
    <div className="flex flex-col gap-2 border-t border-ink-600/60 pt-3" data-testid="home-skill-learning" data-state={learn.kind}>
      <p className={LABEL}>{tFocus("learnTitle")}</p>
      {learn.kind === "unknown" ? (
        <p className="text-meta text-text-muted" data-testid="home-skill-learning-unknown">{tFocus("learnUnknown")}</p>
      ) : learn.kind === "none" ? (
        <p className="text-meta text-text-muted" data-testid="home-skill-learning-none">{tFocus("learnNone")}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1" data-testid="home-skill-learning-groups">
            {learn.groups.map((g) => (
              <li key={g.cohortId}>
                <Link
                  href={g.href as "/dashboard"}
                  data-testid="home-skill-learning-group"
                  data-cohort={g.cohortId}
                  className="group -mx-3 flex min-h-11 items-start justify-between gap-4 rounded-control px-3 py-2 text-support text-text-primary transition-colors hover:bg-ink-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue sm:py-2.5 sm:text-body"
                  prefetch={false}
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium">{g.programName}</span>
                    <span className="text-meta text-text-muted">
                      {[g.cohortName, g.institutionName, g.startsOn ? tFocus("learnStarts", { date: formatUtcDate(g.startsOn, locale ?? "en") ?? g.startsOn }) : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span className="text-meta text-text-secondary">
                      {tFocus("learnPrepares", { profession: professionName(g.professionSlug) })}
                      {" · "}
                      {g.requested ? tFocus("learnRequested") : tFocus("learnAsk")}
                    </span>
                  </span>
                  <span aria-hidden className={ARROW}>
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {learn.total > learn.groups.length ? (
            <Link
              href={learn.allHref as "/dashboard"}
              data-testid="home-skill-learning-all"
              className="inline-flex min-h-11 items-center text-support text-text-secondary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
              prefetch={false}
            >
              {tFocus("learnAll", { n: learn.total })}
            </Link>
          ) : null}
        </>
      )}
    </div>
  );
  const workLabels: Record<string, string> = locale ? buildWorkTypeLabelMap(locale) : {};
  const skillName = (slug: string) => (tSkill.has(slug) ? tSkill(slug) : slug);
  const countryName = (code: string | null) =>
    code && tlm.has(`countryNames.${code}`) ? tlm(`countryNames.${code}`) : code;
  const rowText = (row: FocusRow): { heading: string; sub: string } => {
    if (row.kind === "match") {
      const role = (row.roleSlug && workLabels[row.roleSlug]) || null;
      const heading = role ?? row.companyName ?? tOpp("fieldRoleUnknown");
      const place = [row.locationLabel, countryName(row.country)].filter(Boolean).join(" · ");
      const sub = [role ? row.companyName : null, place].filter(Boolean).join(" · ");
      return { heading, sub };
    }
    const place = [row.city, countryName(row.country)].filter(Boolean).join(" · ");
    return { heading: row.title, sub: [row.employerName, place].filter(Boolean).join(" · ") };
  };

  return (
    <div className="flex flex-col gap-4 border-t border-ink-600/60 pt-4" data-testid="home-opportunity-focus">
      {focus.rows.length > 0 ? (
        <div>
          <p className={LABEL}>{tFocus("namedTitle")}</p>
          <ul className="mt-1 flex flex-col" data-testid="home-opportunity-named">
            {focus.rows.map((row) => {
              const { heading, sub } = rowText(row);
              return (
                <li key={row.key}>
                  {/* Inside the workspace the row opens its entity in the
                      Context Panel (a need as the worker's `job`, an imported
                      ad as its `vacancy`); on its own it is the same link. */}
                  <HomeEntityRow
                    entity={
                      row.kind === "match"
                        ? { type: "job", id: row.requestId }
                        : row.vacancyId
                          ? { type: "vacancy", id: row.vacancyId }
                          : null
                    }
                    href={row.href}
                    testId={`home-opportunity-row-${row.kind}`}
                    band={row.band}
                    className="group -mx-3 flex min-h-11 items-start justify-between gap-4 rounded-control px-3 py-2 text-support text-text-primary transition-colors hover:bg-ink-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue sm:py-2.5 sm:text-body"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="min-w-0 break-words font-medium text-text-primary">{heading}</span>
                        {row.kind === "match" && row.isNew ? (
                          <span className="text-meta font-semibold text-text-secondary">{tFocus("newMark")}</span>
                        ) : null}
                      </span>
                      {sub ? <span className="text-meta text-text-muted">{sub}</span> : null}
                      <span className="text-meta text-text-secondary">
                        {tFind(FOCUS_BAND_LABEL[row.band])}
                        {row.kind === "match" && row.need > 0
                          ? ` · ${tFocus("matchBasis", { matched: row.matched, need: row.need })}`
                          : null}
                      </span>
                      {row.kind === "external" && row.attributionText ? (
                        <span className="text-meta text-text-muted" data-testid="home-opportunity-attribution">
                          {row.attributionText}
                        </span>
                      ) : null}
                    </span>
                    <span aria-hidden className={ARROW}>
                      →
                    </span>
                  </HomeEntityRow>
                  {/* ONE TAP FROM THE HOME: the SAME canonical control the
                      board, the conversation and the context panel render —
                      its own server action, its own honest copy (what the
                      employer sees, internal signal only), seeded with the
                      person's real status. Secondary, never gold. */}
                  {row.kind === "match" && focus.interest && locale ? (
                    <div className="pb-2 sm:pl-0" data-testid="home-opportunity-interest">
                      <WorkerInterestButton
                        locale={locale}
                        requestId={row.requestId}
                        initialStatus={row.interestStatus}
                        labels={focus.interest}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {focus.strengths.length > 0 ? (
        <div data-testid="home-opportunity-strengths">
          <p className={LABEL}>{tFocus("strengthsTitle")}</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {focus.strengths.map((slug) => (
              <li key={slug}>
                <Link
                  href="/dashboard/profile?tab=skills#capabilities"
                  className="inline-flex min-h-11 items-center rounded-control border border-ink-600/70 bg-ink-900/40 px-2.5 py-1 text-meta text-text-primary transition-colors hover:border-ink-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                  prefetch={false}
                >
                  {skillName(slug)}
                </Link>
              </li>
            ))}
          </ul>
          <Link
            href={LIVING_CV_HREF as "/dashboard"}
            data-testid="home-opportunity-cv"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-3 text-support text-text-secondary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue sm:justify-start mt-1 -ml-3"
            prefetch={false}
          >
            {tFocus("cvLink")} <span aria-hidden>→</span>
          </Link>
        </div>
      ) : null}

      {focus.unlock ? (
        <div
          className="flex flex-col gap-2 rounded-control border border-ink-600/60 bg-ink-900/30 p-3 sm:p-4"
          data-testid="home-opportunity-unlock"
          data-skill={focus.unlock.skillSlug}
        >
          <p className={LABEL}>{tFocus("unlockTitle")}</p>
          <p className="text-body text-text-primary">
            {tFocus("unlock", { skill: skillName(focus.unlock.skillSlug), opens: focus.unlock.opens })}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Link
              href={focus.unlock.logWorkHref as "/dashboard"}
              data-testid="home-opportunity-unlock-log"
              className={SECONDARY}
              prefetch={false}
            >
              {tFocus("unlockLogWork")}
            </Link>
            <Link
              href={focus.unlock.profileHref as "/dashboard"}
              data-testid="home-opportunity-unlock-profile"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-3 text-support text-text-secondary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue sm:justify-start"
              prefetch={false}
            >
              {tFocus("unlockProfile")}
            </Link>
          </div>
          {focus.unlock.learn ? learnBlock(focus.unlock.learn) : null}
        </div>
      ) : null}
    </div>
  );
}

// ───────────────────────── 04 · BECAUSE (Naujausi įvykiai) ─────────────────────────

/** On the home the causal chains live in the consequence trace ("Kas
 *  pasikeitė", `home-trace.tsx`); this region then keeps only the PLAIN
 *  events (messages, alerts, decisions without a stated consequence), so no
 *  fact is drawn twice. */
export async function HomeBecause({ locale, plainOnly = false }: { readonly locale: ActiveLocale; readonly plainOnly?: boolean }) {
  return <HomeBecauseView locale={locale} because={await loadHomeBecause()} plainOnly={plainOnly} />;
}

export async function HomeBecauseView({
  locale,
  because,
  plainOnly = false,
}: {
  readonly locale: ActiveLocale;
  readonly because: BecauseRegion;
  /** The trace draws the causal chains — list only the plain events. */
  readonly plainOnly?: boolean;
}) {
  const [tRegion, tChain, tTypes] = await Promise.all([
    getTranslations("homeRegions.because"),
    getTranslations("homeRegions.chain"),
    getTranslations("auth.notifications.types"),
  ]);
  const rl = await retryLabels();
  const allLink = (
    <Link href="/dashboard/activity" data-testid="home-because-all" className="inline-flex min-h-11 items-center text-support text-text-secondary underline-offset-4 hover:text-text-primary hover:underline" prefetch={false}>
      {tRegion("all")}
    </Link>
  );

  if (because.kind === "unknown") {
    return (
      <Region id="because" index="05" title={tRegion("title")} state="unknown" aside={allLink}>
        <Unreadable text={tRegion("unknown")} testid="home-because-unknown" labels={rl} />
      </Region>
    );
  }
  // Nothing happened that the feed carries → the region is left out.
  if ((plainOnly || because.causes.length === 0) && because.events.length === 0) return null;

  // The SAME label the bell and the activity page use — never a second wording.
  const label = (c: HomeChange) => (tTypes.has(c.renderedType) ? tTypes(c.renderedType) : tTypes("generic"));
  const when = (c: HomeChange) => formatUtcDate(c.occurredAt.slice(0, 10), locale) ?? "—";
  const causes = plainOnly ? [] : because.causes.slice(0, HOME_EVENTS_SHOWN);
  const events = because.events.slice(0, Math.max(0, HOME_EVENTS_SHOWN - causes.length));

  return (
    <Region id="because" index="05" title={tRegion("title")} state="known" aside={allLink}>
      <ol className="relative flex flex-col gap-1 before:absolute before:bottom-3 before:left-[5px] before:top-3 before:w-px before:bg-ink-600" data-testid="home-causes">
        {causes.map((c, i) => (
          <li key={c.id} className={cn("relative pl-6", i >= HOME_EVENTS_SHOWN_PHONE && "max-sm:hidden")}>
            <span aria-hidden className="absolute left-0 top-3.5 h-[11px] w-[11px] rounded-full border-2 border-ink-800 bg-text-secondary" />
            <Link href={c.href as "/dashboard"} data-testid={`home-cause-${c.eventType}`} className="group -mx-3 flex min-h-11 items-start justify-between gap-4 rounded-control px-3 py-2 text-support text-text-primary transition-colors hover:bg-ink-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue sm:py-2.5 sm:text-body" prefetch={false}>
              <span className="flex min-w-0 flex-col gap-1.5">
                <span className="font-medium">{label(c)}</span>
                {/* EVENT → CONSEQUENCE → STATE — drawn only because the
                    event's own fact IS this state change. */}
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-support text-text-secondary">
                  <span data-testid="home-cause-consequence">{tChain(`consequence.${c.chain.consequenceKey}`)}</span>
                  <span aria-hidden className="text-text-muted">
                    →
                  </span>
                  <StatusChip variant="neutral" testid="home-cause-state">
                    {tChain(`state.${c.chain.stateKey}`)}
                  </StatusChip>
                </span>
              </span>
              <span className="shrink-0 pt-0.5 font-mono text-meta tabular-nums text-text-muted">{when(c)}</span>
            </Link>
          </li>
        ))}
        {events.map((c, i) => (
          <li key={c.id} className={cn("relative pl-6", causes.length + i >= HOME_EVENTS_SHOWN_PHONE && "max-sm:hidden")} data-testid="home-events">
            <Link href={c.href as "/dashboard"} className={`${ROW_LINK} text-support`} prefetch={false}>
              <span className="flex min-w-0 items-center gap-2">
                {/* A journal entry someone else confirmed: the grammar's
                    solid mark (a second party stands behind it). */}
                {c.renderedType === "event_journal_review_decided_approved" ? <LevelMark level="confirmed" /> : null}
                {label(c)}
              </span>
              <span className="shrink-0 font-mono text-meta tabular-nums text-text-muted">{when(c)}</span>
            </Link>
          </li>
        ))}
      </ol>
    </Region>
  );
}

// ───────────────────────── AVAILABILITY (partial vs total) ─────────────────────────

/**
 * One line ABOVE the regions that tells partial from total unavailability:
 * every reader failed → "we could not read your data right now" with one
 * retry; some failed → "part of your data is temporarily unavailable (n of 4)".
 * All readers answered → nothing. Uses the SAME request-cached loaders the
 * regions stream, so it adds no reads.
 */
export async function HomeAvailability() {
  const [waiting, running, because, outside] = await Promise.all([
    loadHomeWaiting(),
    loadHomeRunning(),
    loadHomeBecause(),
    loadHomeOutside(),
  ]);
  return (
    <HomeAvailabilityView
      unknown={[waiting.region.kind, running.kind, because.kind, outside.kind].filter((k) => k === "unknown").length}
    />
  );
}

export async function HomeAvailabilityView({ unknown }: { readonly unknown: number }) {
  if (unknown === 0) return null;
  const t = await getTranslations("homeRegions");
  const total = unknown >= 4;
  return (
    <div
      role="status"
      data-testid="home-availability"
      data-availability={total ? "none" : "partial"}
      className={cn(
        "flex flex-col gap-3 rounded-card border px-5 py-4 sm:flex-row sm:items-center sm:justify-between",
        total ? "border-state-warning/40 bg-state-warning/5" : "border-ink-600/70 bg-ink-800/40",
      )}
    >
      <div className="min-w-0">
        <p className="text-body font-semibold text-text-primary">
          {total ? t("availability.totalTitle") : t("availability.partial", { count: unknown })}
        </p>
        {total ? <p className={`mt-0.5 ${NOTE}`}>{t("availability.totalBody")}</p> : null}
      </div>
      <HomeRetry label={t("retry")} pendingLabel={t("retrying")} testid="home-availability-retry" prominent />
    </div>
  );
}
