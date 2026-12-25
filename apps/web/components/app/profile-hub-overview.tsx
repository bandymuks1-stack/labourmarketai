import { getLocale, getTranslations } from "next-intl/server";
import { CheckCircle2, Circle } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { journalRecordReviewHref } from "@/lib/journal/journal-record-selection";
import { WORK_EXPERIENCE_HREF } from "@/lib/worker/editor-anchor";
import { StatusChip } from "@/components/app/status-chip";
import { statedIsoText } from "@/lib/cv/period-dates";
import { deriveProfileNextAction } from "@/lib/dashboard/next-action";
import { skillEvidenceStatus } from "@/lib/profile/skill-evidence";
import { getWorkerPlayerCard } from "@/lib/player-card/player-card";
import { WorkContextSection } from "@/components/app/work-world/work-context-section";
import { getProfileOpportunitySignal } from "@/lib/player-card/opportunity-signal";
import { countTodayJournalEntries } from "@/lib/player-card/today-activity";
import {
  deriveWorkerReadiness,
  missingReadinessPillars,
  type ReadinessPillarKey,
} from "@/lib/player-card/readiness";
import { countCurrentEngagements, isCurrentWork, shownWorkHistory } from "@/lib/player-card/work-history-model";
import { contextHoursById } from "@/lib/player-card/context-hours";
import type { ContextWorkTime } from "@/lib/journal/work-intelligence";
import { buildWorkTypeLabelMap } from "@/lib/taxonomy/work-categories";
import {
  buildPlayerCardMinimum,
  type PlayerCardMinimumSource,
} from "@/lib/identity/player-card-minimum";
import { IdentityStage, OWN_IDENTITY_HREFS } from "@/components/app/player-card/identity-stage";
import { buildIdentityFacts } from "@/lib/player-card/identity-facts";
import { playerInitials } from "@/lib/identity/player-identity";
import { professionDisplayName } from "@/lib/worker/self-declared-profession";
import type { WorkPeriodTotals } from "@/lib/journal/work-intelligence";
import { DiscoverabilityConsent } from "@/components/app/discoverability-consent";
import { getMyDiscoverabilityState } from "@/lib/privacy/discoverability-actions";
import { PROFILE_DISCOVERABILITY_V1 } from "@/lib/privacy/consent-definitions";
import { buildOwnDiscoverabilityPreview } from "@/lib/privacy/discoverability-preview";
import {
  discoverabilityConsentLabels,
  discoverabilityPreviewFields,
  toConsentLocale,
} from "@/lib/privacy/discoverability-view";
import { employerVisibilityOf } from "@/lib/privacy/employer-visibility";
import {
  CvCompletenessGrid,
  type CvSectionCard,
} from "@/components/app/cv-completeness-grid";
import { formatUtcDate, utcDayKey } from "@/lib/time/display";
import {
  PlacePrecision,
  PlaceTimeStamp,
  WorkSpine,
  WorkSpineNode,
} from "@/components/app/work-world/primitives";

/**
 * THE PROFILE HUB — the ONE overview on `/dashboard/profile` (W7-S1).
 *
 * ── WHY THIS COMPONENT ABSORBED FOUR OTHERS ──────────────────────────────
 * The W7 P1-4 inventory measured SIX components on this page all answering
 * "how complete / ready is my profile?", stacked before the first editable
 * field: `ProfileStateStrip` (readiness word + freshness + today's count),
 * `LiveProfileSection` (missing list + work history + evidence line +
 * opportunity signal), `WorkerSetupJourney` (5 steps), `CvCompletenessGrid`
 * (10 CV sections), `SkillsReviewBanner` (unsupported-skill count) and this
 * hub (4 pillars). Together ≈1350 px — a fifth of the desktop page and one and a
 * half mobile screens — with four separate renderings of the SAME
 * `deriveWorkerReadiness` output and three of the same journal counts.
 *
 * This is a consolidation, NOT a removal: every fact and every action those
 * components carried is reachable here. The old→new map is recorded in
 * `docs/audits/W7_S1_PROFILE_HUB_OVERVIEW.md` §5.
 *
 * ── THE SHAPE ────────────────────────────────────────────────────────────
 * One reading order, the same one for every identity:
 *
 *   WHO AM I  →  STATUS  →  WHAT IS MISSING  →  WHAT TO DO NEXT
 *                                              →  (disclosure) WHAT IS DONE
 *
 * Required work is the visible list. Optional improvement (the CV section
 * grid), completed steps, work history, evidence counts, today's activity and
 * the opportunity signal live behind ONE disclosure — present, findable, and
 * not competing with the thing the person still has to do.
 *
 * ── HONESTY (unchanged from every absorbed component) ────────────────────
 *  - No rating. Doctrine §19(a) forbids a global person rating; every number
 *    here answers "how many of what", never "how good is this person".
 *  - Skills are SELF-DECLARED and labelled so.
 *  - Every done-state comes from the ONE canonical readiness model
 *    (`deriveWorkerReadiness`) — never a second computation.
 *  - A read that fails degrades to its empty state, never to an invented one.
 *
 * ── DATA ─────────────────────────────────────────────────────────────────
 * `getWorkerPlayerCard()` is `cache()`d, so the three absorbed components
 * shared one read; this component makes that literal — ONE call site. The
 * only DB round trip it owns is today's journal-entry count, inherited from
 * the state strip.
 *
 * Server component. No client JS of its own, no writes, no new route.
 */

/** The 5 plain-language setup steps, preserved verbatim from the absorbed
 *  `WorkerSetupJourney`: same keys, same copy namespace, same canonical
 *  destinations. A step is done only when its real readiness signal exists. */
type StepKey = "goal" | "experience" | "review" | "location" | "availability";

/** Readiness pillars the 5 steps do NOT cover. Surfaced with the existing
 *  action-wording copy so no missing signal disappears with the old
 *  `LiveProfileSection` missing-list. */
const STEPLESS_PILLARS: readonly ReadinessPillarKey[] = ["journal", "evidence"];

/**
 * `workCard` is an IN-PAGE anchor (2026-09-23). It used to send the person
 * from this page to the conversation's player-card result, whose own "open"
 * control sent them straight back here — a ping-pong between two homes for
 * one editor. Since 2026-09-19 the profile renders the SAME `WorkCardEditor`
 * (same loader, same save RPCs) at `#cv-availability`, which the page's
 * `DetailsHashOpener` opens on arrival. The player-card RESULT stays reachable
 * from the chat, ŠIANDIEN and the account menu.
 */
const PILLAR_HREF: Readonly<Record<ReadinessPillarKey, string>> = {
  profession: "#profile-edit",
  skills: "#profile-edit",
  availability: "#cv-availability",
  workCard: "#cv-availability",
  journal: "/dashboard/journal",
  evidence: "/dashboard/journal",
};

/**
 * THE HUB'S READS, startable by the page (phone LCP 2026-12-02). They need
 * only the worker id, yet they used to start when the hub began to render —
 * after every stage of the page — and were the last three waves of the
 * profile (consent, the own-row preview chain, today's count). The page
 * starts them as soon as it knows the worker and hands the promise in; the
 * hub awaits it in the same place. Rendered without one, the hub starts them
 * itself. Same reads, same inputs, called once per render.
 */
export function startProfileHubReads({
  workerId,
  hasWorker,
}: {
  readonly workerId: string | null;
  readonly hasWorker: boolean;
}) {
  return Promise.all([
    getWorkerPlayerCard(),
    getProfileOpportunitySignal(),
    workerId ? countTodayJournalEntries(workerId) : Promise.resolve(0),
    // The profile-discoverability consent (capability matrix P0: 57 of 59
    // workers were invisible to all supply matching, the switch reachable
    // only behind "More"). Same stage — no new serial await. Workers only:
    // it is the worker profile an employer could find.
    hasWorker ? getMyDiscoverabilityState() : Promise.resolve(null),
    // "This is how companies would see your profile" — the own-row preview the
    // consent text points at. Same stage, workers only.
    hasWorker ? buildOwnDiscoverabilityPreview() : Promise.resolve([]),
  ]);
}

export async function ProfileHubOverview({
  reads,
  cvProvided,
  selfDeclaredCount,
  hasWorker,
  skillEvidence,
  cardSource,
  personName,
  avatarUrl,
  cvSections,
  workerId,
  workContexts = null,
  workAllTime = null,
  organizationHistoryHours = null,
  professionalExperienceHours = null,
  professionalExperienceMinHours = null,
  unrecordedHours = null,
}: {
  /** The hub's reads, already started by the page (`startProfileHubReads`). */
  reads?: ReturnType<typeof startProfileHubReads>;
  cvProvided: boolean;
  selfDeclaredCount: number;
  hasWorker: boolean;
  /** Evidence-support summary for workers (journal → skill linkage v1).
   *  Omitted for non-workers (no work-journal access yet). */
  skillEvidence?: { declared: number; supported: number; unsupported: number };
  /** Already-fetched identity fields. When provided, the CV(about) + skills
   *  pillar presence is sourced from the ONE minimum Player Card contract
   *  (`buildPlayerCardMinimum().missing`) — the single source of "what's
   *  missing", so this hub and the player card never disagree. No new
   *  checklist, no percentage. Falls back to the raw booleans when omitted. */
  cardSource?: PlayerCardMinimumSource;
  /** Identity, so the overview can answer "who am I here?" without the reader
   *  scrolling to the avatar editor. Read-only — the editor stays below. */
  personName: string;
  avatarUrl: string | null;
  /** The 10 CV sections with their real filled/empty state, computed by the
   *  page from data it already read. Optional improvement, not required work
   *  — so it lives inside the disclosure. */
  cvSections?: readonly CvSectionCard[];
  /** The worker row id, when the viewer has one. Only used to scope today's
   *  journal-entry count — the same prop the absorbed state strip took. */
  workerId?: string | null;
  /** The journal's per-engagement figures (`WorkIntelligence.contexts`) the
   *  page already loaded — joined on engagement id so each history row can
   *  say "recorded h / confirmed h". Null = not loaded → no hours line. */
  workContexts?: readonly ContextWorkTime[] | null;
  /** The journal's ALL-TIME period row the page already loaded (and whether
   *  that read was truncated) — the identity stage's fact strip. Null → no
   *  strip (the journal was not read), never zeros. */
  workAllTime?: { readonly totals: WorkPeriodTotals; readonly truncated: boolean } | null;
  /** All-time hours organizations recorded (day + period records), #2169. */
  organizationHistoryHours?: number | null;
  /** The one continuous professional history's total (decision 0025). */
  professionalExperienceHours?: number | null;
  /** Its lower end when same-day records may be the same work (a range). */
  professionalExperienceMinHours?: number | null;
  /** Entries whose written hours were never recorded as time, and the
   *  earliest such work day (lib/journal/unrecorded-hours.ts). */
  unrecordedHours?: { readonly entries: number; readonly earliestDay: string } | null;
}) {
  /**
   * W7-S3: seven namespaces and the locale in ONE stage. They were eight
   * consecutive awaits over the same already-loaded bundle — sequential in
   * syntax only, and each one parked the render before the reads below could
   * even be started. `tReview` is the absorbed SkillsReviewBanner's own copy,
   * reused verbatim — the message and destination the worker already knows.
   */
  const [t, tStep, tState, tLive, tAction, tReview, tSkill, tVisuals, tConsent, tProf, tIdentity, tAvatar, locale] =
    await Promise.all([
      getTranslations("profileHub"),
      getTranslations("setupJourney"),
      getTranslations("profileState"),
      getTranslations("playerCard.live"),
      getTranslations("playerCard.readinessSteps.action"),
      getTranslations("skills.reviewBanner"),
      getTranslations("skillNames"),
      // The card's own "recorded h / confirmed h" sentence — ONE key, shared
      // with the player card's history band.
      getTranslations("playerCard.visuals"),
      // "Matomas darbdaviams" — the ONE consent component's labels, the same
      // map the privacy screen, onboarding and the conversation use.
      getTranslations("privacyConsent"),
      // The identity stage: every profession's name + the fact strip's words.
      getTranslations("professions"),
      getTranslations("playerCard.identity"),
      getTranslations("profileAvatar"),
      getLocale(),
    ]);

  // Consolidation (launch audit §7.3): identity-essential presence flows through
  // the contract's `missing` list, not a parallel ad-hoc computation.
  const card = cardSource ? buildPlayerCardMinimum(cardSource) : null;
  const aboutOk = card ? !card.missing.includes("about") : cvProvided;
  const skillsOk = card
    ? !card.missing.includes("skills")
    : selfDeclaredCount > 0;

  // ONE deterministic next action from real signals (no AI/network/random).
  const nextAction = deriveProfileNextAction({
    cvProvided,
    selfDeclaredCount,
    hasWorker,
    unsupportedSkillCount: skillEvidence?.unsupported ?? 0,
  });
  const journalIsPrimary = nextAction.href === "/dashboard/journal";

  /**
   * ── THE READS (absorbed from three components) ─────────────────────────
   *
   * ONE parallel stage, not three serial awaits. All three are independent:
   * the card and the opportunity signal take no argument, and today's count
   * needs only the `workerId` PROP. Absorbing three sibling components into
   * one would otherwise have SERIALISED reads that React could previously
   * start together — measured as a real TTFB regression before this batch was
   * introduced, which is exactly the trap this slice exists to avoid.
   */
  const [playerCard, signalOrNull, todayCount, discoverability, visibilityPreview] =
    await (reads ?? startProfileHubReads({ workerId: workerId ?? null, hasWorker }));
  // SEP-7: a failed read is `unknown`, never `off`.
  const visibility = hasWorker ? employerVisibilityOf(discoverability) : null;
  const readiness = playerCard ? deriveWorkerReadiness(playerCard) : null;
  // Hours per engagement — the journal's own per-context figures, joined on
  // engagement id (no second ledger; nothing summed across engagements).
  const historyHours = playerCard
    ? contextHoursById(playerCard.workHistory, workContexts)
    : new Map<string, never>();
  const hoursFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const pillarMet = (key: ReadinessPillarKey): boolean =>
    readiness?.pillars.find((p) => p.key === key)?.met ?? false;

  const steps: Array<{ key: StepKey; done: boolean; href: string }> = playerCard
    ? [
        // The key is LEGACY and narrower than the fact: this step is completed
        // by the PROFESSION pillar, not by anything about a job being sought
        // (§5, 2026-09-27). Its copy therefore asks onboarding's own profession
        // question; `lib/guards/one-surface-one-name.test.ts` pins that they stay
        // the same question, so the key cannot drag the copy back to "Kokio
        // darbo ieškai?" — a different fact this step does not record.
        { key: "goal", done: pillarMet("profession"), href: "#profile-edit" },
        {
          key: "experience",
          // CV import or answering the questions ends in declared skills /
          // journal-backed evidence — the same canonical outcome either way.
          done:
            playerCard.skillsDeclared > 0 ||
            playerCard.journalSupportedSkills > 0,
          href: "#profile-edit",
        },
        // Reviewing "what we found" = confirming the suggestions; confirmed
        // claims are exactly the declared-skills signal. Sourced from the ONE
        // minimum Player Card contract (launch audit §7.3) so this list and
        // the player card can never disagree about what is still missing.
        { key: "review", done: skillsOk, href: "#profile-edit" },
        // The work card carries location + preferred countries. Its ONE
        // editor (`WorkCardEditor`) is on this very page at
        // `#cv-availability` since 2026-09-19 — the player-card result
        // renders the same component. Linking out to the result and back
        // was a ping-pong; the anchor opens the editor in place.
        {
          key: "location",
          done: pillarMet("workCard"),
          href: "#cv-availability",
        },
        {
          key: "availability",
          done: pillarMet("availability"),
          href: "#cv-availability",
        },
      ]
    : [];
  // `doneCount` (steps done, out of 5) was removed with the step-subset
  // fraction it fed — the progress line now counts the canonical readiness.
  // `doneSteps` stays: the "what is already done" list is per-STEP by design.
  const missingSteps = steps.filter((s) => !s.done);
  const doneSteps = steps.filter((s) => s.done);
  // Completeness is a NAMED list, never a percentage (§19). The canonical
  // helper decides what is missing; this only drops the pillars a plain-
  // language step already covers, so nothing is stated twice.
  const missingSteplessAll = readiness
    ? missingReadinessPillars(readiness).filter((k) =>
        STEPLESS_PILLARS.includes(k),
      )
    : [];
  // "Rašyti įrašą" and "Pridėti darbo įrašą" both open the journal: one row
  // for one action (coordinator decision 2026-11-22 13:05 UTC). Evidence shows
  // alone only once the journal itself is no longer missing.
  const missingStepless = missingSteplessAll.includes("journal")
    ? missingSteplessAll.filter((k) => k !== "evidence")
    : missingSteplessAll;
  const nothingMissing =
    steps.length > 0 &&
    missingSteps.length === 0 &&
    missingStepless.length === 0 &&
    // Never "nothing missing" while a pillar could not be read (SEP-7).
    !(readiness?.pillars.some((p) => p.unknown) ?? false);

  // ── freshness + today's activity (absorbed from ProfileStateStrip) ──────
  const dayKey = (d: Date): string => utcDayKey(d) ?? "";
  const now = new Date();
  const latest = playerCard?.latestEvidenceAt
    ? new Date(playerCard.latestEvidenceAt)
    : null;
  // An unread date is "could not be read", never "no evidence yet" (SEP-7).
  const latestUnread = (playerCard?.unavailable ?? []).includes("latestEvidence");
  // "No entries yet" is a sentence about the person's own journal. When
  // organizations recorded work about them (the history the facts above
  // state, decision 0025) it is left out: never a denial of that history.
  const historyWithoutJournal = !latestUnread && !latest && (organizationHistoryHours ?? 0) > 0;
  let freshness: string | null = latestUnread
    ? tState("freshness.unread")
    : historyWithoutJournal
      ? null
      : tState("freshness.none");
  if (latest && !Number.isNaN(latest.getTime())) {
    const k = dayKey(latest);
    freshness =
      k === dayKey(now)
        ? tState("freshness.today")
        : k === dayKey(new Date(now.getTime() - 86_400_000))
          ? tState("freshness.yesterday")
          : tState("freshness.onDate", {
              date:
                formatUtcDate(latest, locale, {
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                }) ?? "",
            });
  }

  // The opportunity signal only means something for a worker; it was resolved
  // in the batch above (it takes no argument), so gating it here costs nothing.
  const signal = playerCard ? signalOrNull : null;
  const workTypes = buildWorkTypeLabelMap(locale);
  const currentCount = playerCard
    ? countCurrentEngagements(playerCard.workHistory)
    : 0;

  const rowCls =
    "flex min-h-11 items-start gap-3 rounded-md border border-border-subtle p-3 transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

  const factLinkCls =
    "inline-flex min-h-11 items-center rounded-control underline-offset-4 transition-colors hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

  /** A step / pillar row. Internal anchors stay <a>; routes use <Link>. */
  const row = (
    key: string,
    testId: string,
    href: string,
    title: string,
    hint: string | null,
    done: boolean,
  ) => {
    const body = (
      <>
        {done ? (
          <CheckCircle2
            className="mt-0.5 h-5 w-5 shrink-0 text-state-success"
            aria-hidden
          />
        ) : (
          <Circle
            className="mt-0.5 h-5 w-5 shrink-0 text-text-muted"
            aria-hidden
          />
        )}
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium text-text-primary">{title}</span>
          {hint && (
            <span className="text-xs leading-relaxed text-text-secondary">
              {hint}
            </span>
          )}
        </span>
        {/* Status is never colour-only: the icon carries a shape AND the row
            exposes a machine- and AT-readable state word. */}
        <span className="sr-only">
          {done ? t("state.done") : t("state.todo")}
        </span>
      </>
    );
    return (
      <li key={key}>
        {href.startsWith("#") ? (
          <a
            href={href}
            data-testid={testId}
            data-done={done}
            className={rowCls}
          >
            {body}
          </a>
        ) : (
          <Link
            href={href as "/dashboard"}
            data-testid={testId}
            data-done={done}
            className={rowCls}
          >
            {body}
          </Link>
        )}
      </li>
    );
  };

  return (
    /**
     * `id="setup-journey"` is INHERITED, not decorative: the
     * `/dashboard/profile#setup-journey` deep link is what the chat's profile
     * chip and older links reach (`completeOnboarding` sent every fresh
     * worker here until 2026-09-06; it now lands them in the conversation —
     * lib/auth/actions.ts). The absorbed journey owned that anchor; the hub
     * owns it now, so the deep link still lands on the steps.
     */
    <section
      id="setup-journey"
      className="card-border flex scroll-mt-20 flex-col gap-4 p-5"
      data-testid="profile-hub-overview"
    >
      {/* ── WHO AM I ─────────────────────────────────────────────────────── */}
      {/* ── WHO AM I — the identity stage (premium Player Card, 2026-09-29):
          the person at portrait scale, EVERY profession, where they work now
          and the journal's own figures. The status line below is unchanged. */}
      <IdentityStage
        name={personName}
        avatarUrl={avatarUrl}
        initials={playerInitials(personName)}
        editPortraitLabel={avatarUrl ? tAvatar("change") : tAvatar("upload")}
        heading={
          <h2 className="break-words font-display text-2xl font-bold leading-tight tracking-tightest text-text-primary [overflow-wrap:anywhere] sm:text-4xl">
            {personName}
          </h2>
        }
        professions={[
          ...new Set(
            (playerCard?.professions ?? [])
              .map((e) =>
                professionDisplayName(e, (slug) =>
                  tProf.has(slug as never) ? tProf(slug as never) : null,
                ),
              )
              .filter((n): n is string => Boolean(n)),
          ),
        ]}
        location={null}
        availability={null}
        currentWork={[
          ...new Set(
            (playerCard?.workHistory ?? [])
              .filter(isCurrentWork)
              .map((h) => (h.organizationName ?? "").trim())
              .filter((n) => n.length > 0),
          ),
        ]}
        currentWorkLabel={tIdentity("currentWork")}
        ownHrefs={OWN_IDENTITY_HREFS}
        facts={buildIdentityFacts({
          own: true,
          allTime: workAllTime?.totals,
          truncated: workAllTime?.truncated ?? false,
          organizationHistoryHours,
          professionalExperienceHours,
          professionalExperienceMinHours,
          locale,
          t: (key, values) => tIdentity(key, values),
        })}
      >
        <div className="flex min-w-0 flex-col gap-0.5">
            {/* The hours above are what was RECORDED. Older entries whose
                written hours were dropped before 2026-08-20 are named here,
                with the way to their day — never added to the total. */}
            {unrecordedHours ? (
              <Link
                href={`/dashboard/journal?date=${unrecordedHours.earliestDay}`}
                className="text-meta leading-relaxed text-state-warning underline underline-offset-2"
                data-testid="profile-hub-unrecorded-hours"
                data-entries={unrecordedHours.entries}
              >
                {t("unrecordedHours", { count: unrecordedHours.entries })}
              </Link>
            ) : null}
            {readiness ? (
              <p
                className="text-sm text-text-secondary"
                data-testid="profile-hub-status"
              >
                <span
                  data-status={readiness.level}
                  className={
                    readiness.level === "ready"
                      ? "font-medium text-state-success"
                      : "font-medium text-text-primary"
                  }
                >
                  {tState(`readiness.${readiness.level}`)}
                </span>
                {" · "}
                {/* ONE READINESS, ONE DENOMINATOR (§8, 2026-09-27).
                    This read `{ done: doneCount, total: steps.length }` — a
                    fraction over the 5 actionable STEPS — and it was wrong twice.
                    Against ITSELF: this component separately lists the two
                    `STEPLESS_PILLARS` (journal, evidence) as missing, so the
                    progress number excluded two things the same screen was
                    telling the person they still had to do. And against the REST
                    OF THE PRODUCT: the player card renders `readiness.met`/
                    `readiness.total` over all 6 pillars, so a person moving
                    between the hub and their card met two different
                    denominators — "0 iš 5" here and "0/6" there — for one
                    underlying fact, with nothing explaining the difference.
                    The canonical readiness is `deriveWorkerReadiness`, so it is
                    the denominator everywhere. The 5 steps are unchanged and
                    still the ACTIONABLE list; only the count is canonical now. */}
                {tStep("progress", {
                  done: readiness.met,
                  total: readiness.total,
                })}
                {freshness !== null ? (
                  <>
                    {" · "}
                    <span data-testid="profile-hub-freshness">{freshness}</span>
                  </>
                ) : null}
              </p>
            ) : null}
        </div>
      </IdentityStage>

      {/* ── CAN EMPLOYERS FIND ME? ─────────────────────────────────────────
          Owner goal 2026-10-24 ("matchability"): the most important worker
          question is answered right under the identity — the status line and
          the ONE action in place (the SAME consent component as the privacy
          screen, source "profile"), not a door to another page below the
          fold. A choice, not a missing step: it sits beside the checklist,
          never inside it (consent must be freely given). SEP-7: an unknown
          read renders the component's "could not check", never "off". */}
      {visibility && discoverability && (
        <div
          id="visibility"
          className="scroll-mt-20 rounded-md border border-border-subtle p-4"
          data-testid="profile-hub-employer-visibility"
          data-visibility={visibility}
        >
          <DiscoverabilityConsent
            compact
            locale={locale}
            source="profile"
            state={discoverability}
            legal={PROFILE_DISCOVERABILITY_V1.texts[toConsentLocale(locale)]}
            preview={discoverabilityPreviewFields(visibilityPreview, tConsent)}
            labels={discoverabilityConsentLabels(tConsent, locale)}
          />
        </div>
      )}

      {/* ── WHAT IS MISSING ──────────────────────────────────────────────── */}
      {steps.length > 0 && (
        <div className="flex flex-col gap-2">
          {nothingMissing ? null : (
            <>
              <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">
                {tLive("missingTitle")}
              </h3>
              <ul
                className="flex flex-col gap-2"
                data-testid="profile-hub-missing"
                // Honest, machine-checkable view of the identity-card essentials
                // still missing — sourced from the ONE contract, never a
                // percentage and never a rating.
                data-card-missing={card ? card.missing.join(",") : undefined}
              >
                {missingSteps.map((s, i) =>
                  row(
                    s.key,
                    `setup-step-${s.key}`,
                    s.href,
                    `${i + 1}. ${tStep(`steps.${s.key}.title`)}`,
                    // Only the profession step keeps its line: it says several
                    // are allowed (owner §5); every other title is the question.
                    s.key === "goal" ? tStep("steps.goal.hint") : null,
                    false,
                  ),
                )}
                {/* Readiness signals with no setup step of their own — the
                    absorbed LiveProfileSection's missing-list, same copy. */}
                {/* One list, one count: these rows continue the steps'
                    numbers (the profile read "1. … 5." and then an unnumbered
                    "Rašyti įrašą", design audit 2026-11-22). */}
                {missingStepless.map((k, j) =>
                  row(
                    k,
                    `profile-hub-missing-${k}`,
                    PILLAR_HREF[k],
                    `${missingSteps.length + j + 1}. ${tAction(k)}`,
                    null,
                    false,
                  ),
                )}
              </ul>
            </>
          )}
          {/* The absorbed SkillsReviewBanner: declared skills not yet backed by
              work evidence. Same real count, same destination, no second card
              and no duplicate "complete your profile" CTA. */}
          {skillEvidence && skillEvidence.unsupported > 0 && (
            <p
              className="text-xs leading-relaxed text-text-secondary"
              data-testid="profile-hub-review-note"
            >
              {/* The count is of SKILLS not yet backed by work entries — say
                  so in the same sentence (production 2026-10-25 read
                  "24 — Kai kurie įrašai dar neaiškūs", a count of skills
                  glued to a sentence about entries). */}
              <span data-testid="profile-hub-review-count">
                {skillEvidence.unsupported}
              </span>{" "}
              {tReview("noteLead", { count: skillEvidence.unsupported })}{" "}
              <a
                href="#profile-edit"
                className="font-medium text-text-primary underline underline-offset-4 hover:no-underline"
                data-testid="profile-hub-review-cta"
              >
                {tReview("cta")} ↓
              </a>
            </p>
          )}
        </div>
      )}

      {/* The single honest evidence state for the unified profile: a chip,
          never a sentence (owner rule 2026-12-20). */}
      <StatusChip variant="neutral" testid="profile-hub-not-verified">
        {t("notVerified")}
      </StatusChip>

      {/* ── WHAT TO DO NEXT ──────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-3">
        {/* ONE primary next action — contextual, from the deterministic helper. */}
        {journalIsPrimary ? (
          <Link
            href="/dashboard/journal"
            className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md bg-gradient-cta px-3.5 text-sm font-semibold text-text-on-brand transition-opacity hover:opacity-90"
            data-testid="profile-hub-primary-action"
          >
            {t(nextAction.labelKey)} →
          </Link>
        ) : (
          <a
            href="#profile-edit"
            className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md bg-gradient-cta px-3.5 text-sm font-semibold text-text-on-brand transition-opacity hover:opacity-90"
            data-testid="profile-hub-primary-action"
          >
            {t(nextAction.labelKey)} ↓
          </a>
        )}
        {/* Chat-first bridge. Chat is the primary control surface, so the
            profile must not be a dead end: this opens the SAME conversation
            (`/dashboard`) where the person can ask about their profile in
            their own words. Deliberately NOT a seeded-prompt deep link —
            `?result=` is the only deep-link the workspace actually honours,
            and a seeded-prompt query parameter that nothing reads would be a
            control promising behaviour the product does not have. No second
            assistant, no parallel workflow. */}
        <Link
          href="/dashboard"
          className="inline-flex min-h-11 w-fit items-center gap-1 text-sm font-medium text-text-secondary transition-colors hover:text-text-primary"
          data-testid="profile-hub-ask-workspace"
        >
          {t("askWorkspace")} →
        </Link>
        {/* Secondary bridge to the Work Journal — only when it is NOT already
            the primary action, so there is never a duplicate journal link. */}
        {hasWorker && !journalIsPrimary && (
          <Link
            href="/dashboard/journal"
            className="inline-flex min-h-11 w-fit items-center gap-1 text-sm font-medium text-text-secondary transition-colors hover:text-text-primary"
            data-testid="profile-hub-journal-link"
          >
            {t("journalLink")} →
          </Link>
        )}
        {/* The EXISTING CV import path, shown only when no CV text is saved
            and the primary action is the journal. When the primary action is
            "add what is missing ↓" it already opens this same editor
            (#profile-edit), so a second link there was a duplicate. At most two
            quiet links follow the primary action (owner orders 2026-11-21/22,
            decision 0032; coordinator decision 2026-11-22 13:05 UTC). The
            opportunities link went too: the page header carries "Man tinkamos
            galimybės" (`profile-opportunities-link`). */}
        {!aboutOk && journalIsPrimary && (
          <a
            href="#profile-edit"
            className="inline-flex min-h-11 w-fit items-center gap-1 text-sm font-medium text-text-secondary transition-colors hover:text-text-primary"
            data-testid="profile-hub-cv-import-link"
          >
            {t("cvImportLink")} ↓
          </a>
        )}
      </div>

      {/* ── WHAT HAVE I ACTUALLY DONE, WHERE, AND WHAT BACKS IT ─────────────
          Visible ON ARRIVAL (owner target 2026-09-17: person · identity ·
          attested work history · capabilities · current work · evidence ·
          opportunities; editing secondary). These four blocks used to sit
          inside the closed "what is already done" disclosure below — the
          same closed-details class the first human walk flagged on the
          roster offer (#1770), the organization history (#1771) and the
          cohort context (#1773). The checklist and the CV grid stay behind
          the bar; a person's history, evidence and opportunities do not. */}
      {playerCard && (
        <div
          className="flex flex-col gap-5 rounded-md border border-border-subtle px-3 py-4"
          data-testid="profile-hub-work-world"
        >
            {/* LIVE WORK GRAPH, LEVEL 2 — the person at the centre; the same card
                data (no second source) as one path from working now to what is
                next. Every node opens the surface that owns its facts. */}
            <WorkContextSection card={playerCard} name={personName} avatarUrl={avatarUrl} />

            {/* today's activity — absorbed from ProfileStateStrip */}
            <p className="text-sm text-text-secondary">
              <Link
                href={
                  (todayCount > 0
                    ? journalRecordReviewHref("filed", { startIso: dayKey(now), endIso: dayKey(now) })
                    : "/dashboard/journal#journal-composer") as "/dashboard"
                }
                className={factLinkCls}
                data-testid="profile-hub-activity"
              >
                {todayCount > 0
                  ? tState("activity.count", { n: todayCount })
                  : tState("activity.none")}
              </Link>
            </p>

            {/* where the work happened — absorbed from LiveProfileSection */}
            <div>
              <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">
                {tLive("historyTitle")}
              </h3>
              {playerCard.unavailable.includes("workHistory") ? (
                // IDENTITY TRUTH: the read failed — say so, never "none yet".
                <p
                  role="status"
                  className="mt-1.5 text-basis text-text-secondary"
                  data-testid="live-profile-history-unavailable"
                >
                  {tLive("historyUnavailable")}
                </p>
              ) : playerCard.workHistory.length === 0 ? (
                <p
                  className="mt-1.5 text-basis text-text-muted"
                  data-testid="live-profile-history-empty"
                >
                  {tLive("historyEmpty")}
                </p>
              ) : (
                <>
                  {/* WHERE / FOR WHOM / WHEN as ONE work spine (work-world
                      grammar) — the same line the journal, history and
                      chat context draw. A node per real engagement; no
                      standing is claimed on the node (the row carries no
                      provenance), the dates are a mono stamp, and the
                      country — the only place the row knows — is the
                      dashed country-level chip, never a city. */}
                  <div className="mt-1.5" data-testid="live-profile-history">
                    <WorkSpine>
                      {shownWorkHistory(playerCard.workHistory).map((e) => (
                        <WorkSpineNode key={e.id}>
                          <Link
                            href={WORK_EXPERIENCE_HREF as "/dashboard"}
                            className="flex min-h-11 flex-col justify-center gap-0.5 rounded-control text-basis text-text-primary transition-colors hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                            data-testid="live-profile-history-row"
                          >
                            <span>
                              {/* An unknown employer or date renders as an
                                  honest gap, not a guess — the model already
                                  nulled them. */}
                              {/* A self-declared job with no organization record
                                  (chat history entry, 2026-09-29) is its own
                                  title — "(organizacija nerodoma)" read as if an
                                  employer were being hidden. */}
                              {e.organizationName ? (
                                <span>{e.organizationName}</span>
                              ) : e.title ? null : (
                                <span>{tLive("orgUnknown")}</span>
                              )}
                              {e.title ? (
                                <span className={e.organizationName ? "text-text-secondary" : undefined}>
                                  {e.organizationName ? " — " : ""}
                                  {e.title}
                                </span>
                              ) : null}
                            </span>
                            <span className="flex flex-wrap items-center gap-2">
                              <PlaceTimeStamp>
                                {(e.organizationName ? e.startedAt : statedIsoText(e.startedAt, "start")) ??
                                  tLive("dateUnknown")}
                                {e.current
                                  ? ` · ${tLive("current")}`
                                  : e.endedAt
                                    ? ` — ${e.organizationName ? e.endedAt : statedIsoText(e.endedAt, "end")}`
                                    : ""}
                              </PlaceTimeStamp>
                              {/* The journal's hours in THIS engagement —
                                  recorded, and how many someone confirmed.
                                  Only where entries exist; never summed. */}
                              {historyHours.has(e.id) ? (
                                <span
                                  className="text-meta leading-relaxed text-text-secondary"
                                  data-testid="live-profile-history-hours"
                                >
                                  {tVisuals("historyHours", {
                                    hours: hoursFmt.format(historyHours.get(e.id)!.hours),
                                    confirmed: hoursFmt.format(
                                      historyHours.get(e.id)!.confirmedHours,
                                    ),
                                  })}
                                </span>
                              ) : null}
                              {e.countryCode ? (
                                <PlacePrecision kind="country" label={e.countryCode} />
                              ) : null}
                            </span>
                          </Link>
                        </WorkSpineNode>
                      ))}
                    </WorkSpine>
                  </div>
                  {currentCount > 0 && (
                    <p className="mt-1 text-meta text-text-muted">
                      {tLive("currentCount", { count: currentCount })}
                    </p>
                  )}
                </>
              )}
            </div>

            {/* what the journal backs — three DISTINCT populations, never
                blended (F9). Absorbed from LiveProfileSection + the hub's own
                evidence block, which stated the same fact twice. */}
            <div>
              <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">
                {tLive("evidenceTitle")}
              </h3>
              <Link
                href="/dashboard/profile?tab=skills#capabilities"
                className={cn(factLinkCls, "mt-1.5 text-basis text-text-secondary")}
                data-testid="live-profile-evidence"
              >
                {tLive("evidenceLine", {
                  declared: playerCard.skillsDeclared,
                  journal: playerCard.journalSupportedSkills,
                  confirmed: playerCard.verifiedSkills.length,
                  entries: playerCard.unavailable.includes("evidenceEntries") ? "—" : playerCard.evidenceEntries,
                })}
              </Link>
              {/* Journal → skill evidence-support layer (v1), kept verbatim
                  from the pre-W7-S1 hub. It is NOT the same fact as the line
                  above: that one counts skill POPULATIONS on the card, this
                  one is the stored per-skill provenance from
                  `deriveSkillEvidence`. Honest "supported by work entries" vs
                  "not yet supported" — never a verification claim. */}
              {skillEvidence && skillEvidence.declared > 0 && (
                <div className="mt-2" data-testid="profile-hub-skill-evidence">
                  <Link href="/dashboard/profile?tab=skills#capabilities" className={cn(factLinkCls, "text-xs font-medium text-text-primary")}>
                    {t("evidence.supported", {
                      supported: skillEvidence.supported,
                      declared: skillEvidence.declared,
                    })}
                  </Link>
                  {/* systemic-ux-skills-v1: ONE deterministic status line that
                      always agrees with the count above. */}
                  {(() => {
                    const status = skillEvidenceStatus(skillEvidence);
                    if (!status) return null;
                    return (
                      <p
                        className="text-meta leading-relaxed text-text-muted"
                        data-testid="profile-hub-skill-evidence-status"
                        data-status={status}
                      >
                        {t(`evidence.status_${status}`)}
                      </p>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* the opportunity signal — absorbed from LiveProfileSection */}
            {signal && (
              <div>
                <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {tLive("opportunityTitle")}
                </h3>
                {signal.matchingCount === null ? (
                  <p
                    className="mt-1.5 text-basis text-text-muted"
                    data-testid="live-profile-opportunity-unavailable"
                  >
                    {signal.unavailableReason === "board-unavailable"
                      ? tLive("opportunityUnavailable")
                      : tLive("opportunityNoWorker")}
                  </p>
                ) : (
                  <div data-testid="live-profile-opportunity">
                    <Link href="/dashboard/opportunities?view=all" className={cn(factLinkCls, "mt-1.5 text-basis text-text-primary")} data-testid="live-profile-opportunity-count">
                      {tLive("opportunityCount", {
                        count: signal.matchingCount,
                      })}
                    </Link>
                    {signal.closest && (
                      <>
                        {/* The §19 form: a basis tied to ONE concrete need,
                            with its counts. Never a standalone percentage. */}
                        <Link
                          href={`/dashboard/opportunities?view=all#opp-${signal.closest.requestId}` as "/dashboard"}
                          className={cn(factLinkCls, "mt-1 text-basis text-text-secondary")}
                          data-testid="live-profile-closest"
                        >
                          {tLive("closestBasis", {
                            what:
                              signal.closest.companyName ??
                              (signal.closest.roleSlug
                                ? (workTypes[signal.closest.roleSlug] ??
                                  signal.closest.roleSlug)
                                : tLive("orgUnknown")),
                            matched: signal.closest.matchedSkills,
                            required: signal.closest.requiredSkills,
                            confirmed: signal.closest.confirmedSkills,
                          })}
                        </Link>
                        {signal.closest.matchedSkillSlugs.length > 0 && (
                          <ul
                            className="mt-1.5 flex flex-wrap gap-1.5"
                            data-testid="live-profile-matched-skills"
                          >
                            {signal.closest.matchedSkillSlugs.map((slug) => (
                              <li
                                key={slug}
                                className="rounded-md border border-state-success/30 bg-state-success/10 px-2 py-0.5 text-meta text-state-success"
                              >
                                {tSkill.has(slug) ? tSkill(slug) : slug}
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

        </div>
      )}

      {/* ── WHAT IS ALREADY DONE (progressive disclosure) ────────────────── */}
      {playerCard && (
        <details className="group rounded-md border border-border-subtle">
          <summary
            className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 font-mono text-meta uppercase tracking-label text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
            data-testid="profile-hub-done-summary"
          >
            <span
              aria-hidden
              className="transition-transform group-open:rotate-90"
            >
              ›
            </span>
            {t("doneDisclosure")}
          </summary>
          <div className="flex flex-col gap-5 px-3 pb-4 pt-1">
            {/* completed steps */}
            {doneSteps.length > 0 && (
              <ul
                className="flex flex-col gap-2"
                data-testid="profile-hub-done-steps"
              >
                {doneSteps.map((s) =>
                  row(
                    s.key,
                    `setup-step-${s.key}`,
                    s.href,
                    tStep(`steps.${s.key}.title`),
                    null,
                    true,
                  ),
                )}
              </ul>
            )}

            {/* OPTIONAL improvement, explicitly separated from the required
                work above: the 10 CV sections, each still linking to its own
                editor. Absorbed from the standalone CvCompletenessGrid. */}
            {cvSections && cvSections.length > 0 && (
              <CvCompletenessGrid sections={[...cvSections]} nested />
            )}
          </div>
        </details>
      )}
    </section>
  );
}
