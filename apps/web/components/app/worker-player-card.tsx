import {
  Shield,
  CalendarCheck2,
  Sparkle,
  Thermometer,
} from "lucide-react";

import type { ReactNode } from "react";
import type { WorkerPlayerCard as WorkerPlayerCardData } from "@/lib/player-card/player-card";
import { statedIsoText } from "@/lib/cv/period-dates";
import { CountUp } from "@/components/app/today/count-up";
import { SkillIcon } from "@/components/app/today/skill-icon";
import { ReadinessRing } from "@/components/app/readiness-ring";
import {
  EvidenceTimelineChart,
  type EvidenceChartLabels,
} from "@/components/app/player-card/evidence-timeline-chart";
import {
  SkillEvidenceChart,
  type SkillEvidenceLabels,
} from "@/components/app/player-card/skill-evidence-chart";
import {
  WorkHistoryTimeline,
  type HistoryTimelineLabels,
} from "@/components/app/player-card/work-history-timeline";
import { deriveWorkHistoryTimeline } from "@/lib/player-card/evidence-visuals";
import { shownWorkHistory } from "@/lib/player-card/work-history-model";
import {
  deriveWorkerReadiness,
  missingReadinessPillars,
  type ReadinessLevel,
} from "@/lib/player-card/readiness";
import { buildPlayerCardMinimum } from "@/lib/identity/player-card-minimum";
import { ProvenanceEdge, ProvenanceLine } from "@/components/app/provenance/provenance-edge";
import type { ProvenanceClass } from "@/lib/evidence/provenance";
import { cn } from "@/lib/utils";
import { INSTRUCTION_ATTENTION_HREF } from "@/lib/instructions/instruction-destinations";
import { Link } from "@/lib/i18n/navigation";
import { DIRECTION_TAB_HREF, MARKET_MAP_HREF } from "@/lib/navigation/cross-surface-doors";
import { IdentityStage, OWN_IDENTITY_HREFS, type IdentityFact } from "@/components/app/player-card/identity-stage";
import { PlayerCardModeButton, PlayerCardModes } from "@/components/app/player-card/player-card-modes";
import { WorkCardEditorLink } from "@/components/app/work-card-editor-link";
import { readinessNextSteps } from "@/lib/player-card/readiness-steps";
import { WORK_CARD_EDITOR_ID } from "@/lib/worker/work-card-anchor";
import type { PlayerCardMode } from "@/lib/player-card/card-modes";

/**
 * Worker player-card — the premium scouting card (TASK 07 slice
 * design-soul-scouting-ui-v1; logic and honest counters from slice
 * worker-player-card-v1 unchanged).
 *
 * DESIGN_SOUL §1 (vienas kūnas): every glow on this card is the skin of a
 * real internal fact — a skill badge glows ONLY for worker_skills rows a
 * manager really verified. Zero is shown as a plain zero with a gentle next
 * step, never inflated; skills are labelled self-declared (not verified);
 * nothing here implies AI or employer interest.
 *
 * P6 (frozen design contract 2026-09-05 §2.9, §5 P6-subset; design system
 * F "K1 passport with an edge", M): the card carries the person's PROVENANCE
 * EDGE — the ONE place gold may appear on a person, and only for the
 * EMPLOYER_CONFIRMED class DERIVED from a real confirmation row (scorecard
 * X.28 "gold only for a confirmation"). The material lives in ONE component
 * (`ProvenanceEdge`); this file never names a gold class itself, and the edge
 * is always paired with its text equivalent (`ProvenanceLine`).
 */

export interface PlayerCardLabels {
  /** Identity stage: EVERY profession's display name, primary-first (0/1/N). */
  professionNames: string[];
  /** Organizations of the CURRENT engagements only. */
  currentWork: string[];
  currentWorkLabel: string;
  portraitActions: { upload: string; change: string };
  /** The journal's own all-time figures; empty when not read by this mount. */
  identityFacts: IdentityFact[];
  /** The card's mode rail — the same person, seen as work / skills / … */
  modes: {
    label: string;
    identity: string;
    work: string;
    skills: string;
    evidence: string;
    history: string;
    next: string;
    nextOpportunities: string;
    doorCalendar: string;
    doorJournal: string;
    doorCv: string;
    /** The profile's direction block and the map, by their own names. */
    doorDirection: string;
    doorMap: string;
  };
  title: string;
  subtitle: string;
  /** P6 — the provenance class + its already-localised text equivalent
   *  ("patvirtino <org>, <date>" / "iš CV, nepatvirtinta" …). The class rides
   *  with the text so the edge and the words can never disagree. */
  provenance: {
    class: ProvenanceClass;
    /** The small eyebrow word ("Kilmė" / "Source"). */
    label: string;
    text: string;
  };
  skillsLabel: string;
  skillsHint: string;
  /** Identity truth: the declared-skills read failed — said, not zeroed. */
  skillsUnavailable: string;
  candidateLabel: string;
  candidateHint: string;
  evidenceLabel: string;
  evidenceHint: string;
  attentionLabel: string;
  attentionHint: string;
  attentionZero: string;
  attentionUnavailable: string;
  workCardLabel: string;
  workCardConfirmed: string;
  workCardPending: string;
  namePlaceholder: string;
  /** Resolved profession name, or null when none is set yet. */
  professionName: string | null;
  /** Resolved availability label, or null when not saved yet. */
  availabilityLabel: string | null;
  /** "Available from {date}" with a locale-formatted date, or null when no
   *  available-from date is set. Real `workers.available_from` only. */
  availabilityFrom: string | null;
  /** §5.2 LOCATION — resolved country NAME for the worker's stated country
   *  code, or null when no location is stated. Country precision only. */
  locationName: string | null;
  /** MOBILITY — the label, the country names the worker would work in
   *  (empty when none are stated) and the relocation words (null unless the
   *  worker said yes). */
  mobilityLabel?: string;
  mobilityCountries?: readonly string[];
  relocateLabel?: string | null;
  /** §5.2 DOCUMENTS — resolved status line, or null when the documents
   *  surface is unavailable for this account (honest absence). */
  documentsLabel: string | null;
  documentsValue: string | null;
  /** §5.2 REPUTATION — what other people really confirmed about this work.
   *  `reputationValue` is null when nothing has been confirmed yet, and the
   *  empty copy states that instead of showing a zero as a verdict. */
  reputationLabel: string;
  reputationValue: string | null;
  reputationEmpty: string;
  reputationHint: string;
  /** §5.2 WORK HISTORY — section label + the two fallbacks it may need. */
  workHistoryLabel: string;
  workHistoryUnnamed: string;
  workHistoryCurrent: string;
  verifiedTitle: string;
  verifiedEmpty: string;
  /** Identity truth: the confirmed-skills read failed — said, not "none yet". */
  verifiedUnavailable: string;
  journalSupportedLabel: string;
  journalSupportedHint: string;
  /** Resolved names for the verified skill badges (parallel to card data). */
  verifiedSkillNames: string[];
  latestEvidenceLabel: string;
  /** Formatted date of the newest entry, or null when there is none yet. */
  latestEvidenceValue: string | null;
  latestEvidenceEmpty: string;
  thermoLabel: string;
  thermoHint: string;
  thermoMissingPosition: string;
  thermoMissingMarket: string;
  thermoMissingBoth: string;
  thermoSmallSample: string;
  /** Readiness ring + signal line (real met/total signals, never a rating). */
  readiness: {
    label: string;
    hint: string;
    levelReady: string;
    levelBuilding: string;
    levelStart: string;
    /** "{met}/{total} signals met" with values interpolated by the caller-free
     *  component — stored as a template the component fills. */
    signalsTemplate: string;
    pillars: {
      profession: string;
      availability: string;
      skills: string;
      journal: string;
      evidence: string;
      workCard: string;
    };
    nextLabel: string;
  };
  /**
   * §5.2 VISUALIZATIONS — resolved copy for the three real data views. Built
   * in ONE place (`buildPlayerCardLabels`) so every mount of the card carries
   * the same charts with the same words.
   */
  visuals: {
    evidence: EvidenceChartLabels;
    skills: SkillEvidenceLabels;
    history: HistoryTimelineLabels;
  };
}

// Top-accent by readiness level. NOT gold: gold stays the reserved trust accent
// (real work-card confirmation), so the readiness accent uses premium brand
// tokens instead (DESIGN_SOUL §1; player-card-honesty guard).
const LEVEL_ACCENT: Record<ReadinessLevel, string> = {
  ready: "border-brand-cyan/40",
  building: "border-brand-blue/30",
  start: "border-ink-500",
};

/** Thermometer view-model (S4). A score renders ONLY when both formula
 *  components existed server-side; otherwise the honest insufficient-data
 *  state names the missing component. Never an invented number. */
export type ThermometerView =
  | { kind: "score"; scoreEur: number; smallSample: boolean }
  | { kind: "insufficient_data"; missing: "position" | "market" | "both" };

/** Dead-UI rule D (owner smoke 2026-07-05): every counter tile NAVIGATES to
 *  the surface it counts — a real Link with hover/focus affordance. A SAMPLE
 *  card (`inert`) counts nobody's surface, so its tiles are plain boxes. */
function Stat({
  value,
  label,
  hint,
  testid,
  href,
  inert = false,
}: {
  value: string;
  label: string;
  hint: string;
  testid: string;
  href: string;
  inert?: boolean;
}) {
  if (!inert) {
    return (
      <Link
        href={href as "/dashboard"}
        className="flex min-h-11 flex-col gap-0.5 rounded-md border border-ink-600 bg-ink-800/40 p-3 transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
        data-testid={testid}
      >
        <StatBody value={value} label={label} hint={hint} />
      </Link>
    );
  }
  return (
    <div
      className="flex min-h-11 flex-col gap-0.5 rounded-md border border-ink-600 bg-ink-800/40 p-3"
      data-testid={testid}
    >
      <StatBody value={value} label={label} hint={hint} />
    </div>
  );
}

function StatBody({ value, label, hint }: { value: string; label: string; hint: string }) {
  return (
    <>
      <CountUp
        text={value}
        className="font-mono text-2xl font-bold tracking-tightest text-text-primary"
      />
      <span className="font-mono text-meta uppercase tracking-label text-text-muted">
        {label}
      </span>
      <span className="text-meta leading-relaxed text-text-secondary">{hint}</span>
    </>
  );
}

const FACT_LINK =
  "transition-colors hover:border-brand-blue hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

/** A fact on the card, and the door to where the person keeps or records it.
 *  `href` null (the public sample) = the fact alone. An address naming the
 *  work-card editor opens that editor in place when it is on this screen. */
function CardFact({
  href,
  className,
  testid,
  children,
}: {
  href: string | null;
  className: string;
  testid?: string;
  children: ReactNode;
}) {
  if (!href) {
    return (
      <span className={className} data-testid={testid}>
        {children}
      </span>
    );
  }
  const linked = cn(className, "min-h-11", FACT_LINK);
  return href.endsWith(`#${WORK_CARD_EDITOR_ID}`) ? (
    <WorkCardEditorLink className={linked} testid={testid ?? "player-card-fact-link"}>
      {children}
    </WorkCardEditorLink>
  ) : (
    <Link href={href as "/dashboard"} className={linked} data-testid={testid} prefetch={false}>
      {children}
    </Link>
  );
}

const EDIT_WORK_CARD_HREF = `/dashboard/profile#${WORK_CARD_EDITOR_ID}`;

export function WorkerPlayerCard({
  card,
  labels,
  thermometer,
  avatarUrl = null,
  sample = false,
  initialMode = "identity",
  directionDoor = false,
  divisions = null,
}: {
  card: WorkerPlayerCardData;
  labels: PlayerCardLabels;
  thermometer?: ThermometerView | null;
  /** Short-lived signed URL of the worker's own consented photo. When present
   *  the scouting card shows the real face; otherwise the honest initials
   *  monogram — never a synthesised or placeholder face (DESIGN_SOUL §1). */
  avatarUrl?: string | null;
  /**
   * The card is the public SAMPLE (landing showcase, /for-workers), not a
   * person's own card. Its counters and skill bars then link NOWHERE: they
   * describe a sample persona, so a tile that opened "your journal" would
   * send an anonymous visitor into /dashboard for a record that is not
   * theirs (owner directive 2026-09-23, landing §22). Same component, same
   * render — only the links are withheld.
   */
  sample?: boolean;
  /** The mode the card opens in (a page's `?card=`, the chat's request). */
  initialMode?: PlayerCardMode;
  /** The person has a direction block on their profile (a worker row): the
   *  NEXT lens then leads to it. The mount says so from its own read. */
  directionDoor?: boolean;
  /** The person's divisions (`CardDivisions`), from the mount's own reading.
   *  They lead the WORK lens; a mount without the reading shows none. */
  divisions?: ReactNode;
}) {
  const confirmed = card.workCardConfirmed;
  // Honest readiness signals (real met/total), drives the status ring + line.
  const readiness = deriveWorkerReadiness(card);
  const levelLabel =
    readiness.level === "ready"
      ? labels.readiness.levelReady
      : readiness.level === "building"
        ? labels.readiness.levelBuilding
        : labels.readiness.levelStart;
  const missing = missingReadinessPillars(readiness);
  const own = (href: string) => (sample ? null : href);
  const stepHref = new Map(readinessNextSteps(readiness).map((s) => [s.pillar, s.href]));
  // A skill with recorded work opens that work; a stated one, where it is kept.
  const recordedSlugs = new Set(card.skillEvidence.filter((s) => s.entries > 0).map((s) => s.slug));
  const skillHref = (slug: string) =>
    own(
      recordedSlugs.has(slug)
        ? `/dashboard/journal?skill=${encodeURIComponent(slug)}#journal-entries`
        : "/dashboard/profile#capabilities",
    );
  // Identity tile (avatar + name + initials) sourced through the ONE minimum
  // Player Card contract, so the fallback rules are identical to every other
  // surface — no private monogram copy, no fabricated identity. Initials still
  // resolve to the shared personMonogram (playerInitials), so the visual output
  // is unchanged.
  const identity = buildPlayerCardMinimum({
    avatarUrl,
    fullName: card.displayName,
    headline: labels.professionName,
    skillsDeclared: card.skillsDeclared,
    skillsVerified: card.verifiedSkills.length,
  });
  const name = identity.displayName ?? labels.namePlaceholder;
  /**
   * §5.2 work history, premium self-check (production screenshot): rows with
   * NO organization name and NO title rendered the generic fallback word, so
   * the card showed "Work context" twice — repeated placeholder nouns, which
   * is exactly the empty-row pattern the owner rejected. A row that cannot
   * name where the work happened carries no information, so it is dropped;
   * the section disappears entirely when none of them can.
   */
  // The card's display bound, applied here at render time: the model holds
  // the whole history (decision 0025), the card shows its newest rows.
  const shownHistory = shownWorkHistory(card.workHistory);
  const namedHistory = shownHistory.filter(
    (h) => (h.organizationName ?? h.title ?? "").trim().length > 0,
  );
  /**
   * §5.2 the work history also becomes a real time band. Derived here from the
   * SAME rows the text list uses, so the picture and the list can never
   * disagree; the deriver is pure and unit-tested.
   */
  const historyTimeline = deriveWorkHistoryTimeline(shownHistory, new Date());
  /**
   * Premium self-check (owner post-deploy review): the card used to print the
   * work history twice — once as a text list and, after this stage, once as a
   * time band. The list now carries ONLY what the band cannot place (a named
   * engagement with no start date), so no fact is stated twice and no row is
   * filler.
   */
  const placedHistoryIds = new Set(historyTimeline.lanes.map((l) => l.id));
  const unplacedHistory = namedHistory.filter((h) => !placedHistoryIds.has(h.id));
  /**
   * IDENTITY TRUTH (SEP-7): a dimension whose READ failed keeps its empty
   * shape in the model and is listed in `card.unavailable`. The card must
   * then say "could not be read" — never "no history yet" / "none confirmed
   * yet" / "0 skills" about a read that did not happen.
   */
  const historyUnavailable = card.unavailable.includes("workHistory");
  const verifiedUnavailable = card.unavailable.includes("verifiedSkills");
  const skillsUnavailable = card.unavailable.includes("skillsDeclared");
  const evidenceUnavailable = card.unavailable.includes("evidenceEntries");
  const candidateUnavailable = card.unavailable.includes("candidateSkills");
  const provenanceUnknown = card.unavailable.includes("provenance");
  const secA = (
    <>
        {/* ── Readiness signal line: what is met + what to do next (honest) ── */}
        <div
          id="player-card-work"
          className="flex scroll-mt-20 flex-col gap-1.5 rounded-md border border-ink-600 bg-ink-800/40 p-3"
          data-testid="player-card-readiness"
          data-readiness-level={readiness.level}
        >
          <span className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
            {labels.readiness.label}
            <span className="text-text-secondary">
              {readiness.met}/{readiness.total} {labels.readiness.signalsTemplate}
            </span>
          </span>
          {missing.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1.5 text-meta leading-relaxed text-text-secondary">
              <span className="text-text-muted">{labels.readiness.nextLabel}</span>
              {missing.map((k) => (
                <CardFact
                  key={k}
                  href={own(stepHref.get(k) ?? "/dashboard/profile")}
                  testid={`player-card-missing-${k}`}
                  className="inline-flex items-center rounded-sm border border-ink-500 px-1.5 py-0.5 text-meta text-text-secondary"
                >
                  {labels.readiness.pillars[k]}
                </CardFact>
              ))}
            </span>
          ) : readiness.pillars.some((p) => p.unknown) ? (
            // Never "All set." while a pillar could not be read (SEP-7).
            <span className="text-meta leading-relaxed text-text-secondary" data-testid="player-card-readiness-unknown">
              {labels.skillsUnavailable}
            </span>
          ) : (
            <span className="text-meta leading-relaxed text-text-secondary">
              {labels.readiness.hint}
            </span>
          )}
        </div>
    </>
  );
  const secB = (
    <>
        {/* ── Real-state chips: availability + work-card confirmation ── */}
        <div className="flex flex-wrap items-center gap-2">
          {labels.availabilityLabel ? (
            <CardFact
              href={own(EDIT_WORK_CARD_HREF)}
              className="inline-flex min-h-7 items-center gap-2 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary"
              testid="player-card-availability"
            >
              {card.availabilityStatus === "available" ? (
                <span className="live-dot" aria-hidden />
              ) : null}
              {labels.availabilityLabel}
            </CardFact>
          ) : null}
          {labels.availabilityFrom ? (
            <CardFact
              href={own(EDIT_WORK_CARD_HREF)}
              className="inline-flex min-h-7 items-center rounded-full border border-ink-500 bg-ink-800 px-3 py-1 text-meta text-text-secondary"
              testid="player-card-available-from"
            >
              {labels.availabilityFrom}
            </CardFact>
          ) : null}
          <CardFact
            href={own(EDIT_WORK_CARD_HREF)}
            className="inline-flex min-h-7 items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary"
            testid="player-card-workcard"
          >
            <Shield className="h-3.5 w-3.5" aria-hidden />
            {confirmed ? labels.workCardConfirmed : labels.workCardPending}
            <span className="sr-only">{labels.workCardLabel}</span>
          </CardFact>
        </div>
    </>
  );
  const secC = (
    <>
        {/* ── Skill signals: neutral list (silent-trust rule). No green
            "verified" glow, no certification badge — confirmation stays an
            internal signal and is never advertised on this self-view card. ── */}
        <div id="player-card-skills" className="flex scroll-mt-20 flex-col gap-2" data-testid="player-card-skill-signals">
          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
            {labels.verifiedTitle}
          </span>
          {verifiedUnavailable ? (
            <p
              role="status"
              data-testid="player-card-verified-unavailable"
              className="rounded-md border border-dashed border-ink-500 px-3 py-2 text-meta leading-relaxed text-text-secondary"
            >
              {labels.verifiedUnavailable}
            </p>
          ) : card.verifiedSkills.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {card.verifiedSkills.map((s, i) => (
                <li key={s.slug} className="inline-flex">
                  <CardFact
                    href={skillHref(s.slug)}
                    testid={`player-card-verified-${s.slug}`}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-ink-500 bg-ink-800 px-2.5 py-1.5 text-xs font-medium text-text-secondary"
                  >
                    <SkillIcon slug={s.iconSlug} className="h-3.5 w-3.5" />
                    {labels.verifiedSkillNames[i] ?? s.slug}
                  </CardFact>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-md border border-dashed border-ink-500 px-3 py-2 text-meta leading-relaxed text-text-muted">
              {labels.verifiedEmpty}
            </p>
          )}
          {/* Evidence ladder middle rung: work-journal-supported skills. Shown
              ONLY when there are any — a calm cyan tone (NOT the green
              manager-verified glow, NOT the gold trust ring), so the three
              tiers stay visually distinct and honest (DESIGN_SOUL §1). */}
          {card.journalSupportedSkills > 0 ? (
            <CardFact
              href={own("/dashboard/profile#capabilities")}
              className="inline-flex items-center gap-2 self-start rounded-md border border-brand-cyan/30 bg-brand-cyan/10 px-2.5 py-1.5 text-meta leading-relaxed text-brand-cyan"
              testid="player-card-journal-supported"
            >
              <Sparkle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="font-mono font-bold">{card.journalSupportedSkills}</span>
              <span>· {labels.journalSupportedLabel}</span>
              <span className="sr-only">{labels.journalSupportedHint}</span>
            </CardFact>
          ) : null}
        </div>
    </>
  );
  const secE = (
    <>
        {/* ── §5.2 WORK HISTORY as a real time band (the text list follows) ── */}
        <span id="player-card-history" aria-hidden className="block scroll-mt-20" />
        <WorkHistoryTimeline
          timeline={historyTimeline}
          labels={labels.visuals.history}
          readState={historyUnavailable ? "unavailable" : "ok"}
          lanesHref={own("/dashboard/profile#cv-background")}
        />
    </>
  );
  const secF = (
    <>
        {/* ── Honest dimensions (real counts, plain zeros — and a named
              "could not be read" where the read failed, never a zero) ── */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat
            testid="player-card-skills"
            value={skillsUnavailable ? "—" : String(card.skillsDeclared)}
            label={labels.skillsLabel}
            hint={skillsUnavailable ? labels.skillsUnavailable : labels.skillsHint}
            href="/dashboard/profile#capabilities"
            inert={sample}
          />
          <Stat
            testid="player-card-candidate"
            value={candidateUnavailable ? "—" : String(card.candidateSkills)}
            label={labels.candidateLabel}
            hint={candidateUnavailable ? labels.skillsUnavailable : labels.candidateHint}
            href="/dashboard/profile#candidate-skills"
            inert={sample}
          />
          <Stat
            testid="player-card-evidence"
            value={evidenceUnavailable ? "—" : String(card.evidenceEntries)}
            label={labels.evidenceLabel}
            hint={evidenceUnavailable ? labels.skillsUnavailable : labels.evidenceHint}
            href="/dashboard/journal#journal-entries"
            inert={sample}
          />
          <Stat
            testid="player-card-attention"
            value={card.attentionInstructions === null ? "—" : String(card.attentionInstructions)}
            label={labels.attentionLabel}
            hint={card.attentionInstructions === null ? labels.attentionUnavailable : card.attentionInstructions === 0 ? labels.attentionZero : labels.attentionHint}
            href={INSTRUCTION_ATTENTION_HREF}
            inert={sample}
          />
        </div>
    </>
  );
  const secG = (
    <>
        {/* ── §5.2 WORK HISTORY — WHERE the work happened, from the canonical
              engagement spine. Newest first, bounded to the most recent few:
              the card states a history, it does not become a CV page. An empty
              history renders nothing (it is a fact, not a gap to pad). */}
        {unplacedHistory.length > 0 ? (
          <div className="flex flex-col gap-1.5" data-testid="player-card-work-history">
            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
              {labels.workHistoryLabel}
            </span>
            <ul className="flex flex-col gap-1">
              {unplacedHistory.slice(0, 3).map((h) => (
                <li
                  key={h.id}
                  className="flex flex-wrap items-baseline gap-x-2 text-basis text-text-primary"
                >
                  <CardFact href={own("/dashboard/profile#cv-background")} className="inline-flex items-center rounded-control font-medium" testid="player-card-history-row">
                    {h.organizationName ?? h.title}
                  </CardFact>
                  {h.startedAt ? (
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {h.organizationName ? h.startedAt : statedIsoText(h.startedAt, "start")}
                      {h.current
                        ? ` — ${labels.workHistoryCurrent}`
                        : h.endedAt
                          ? ` — ${h.organizationName ? h.endedAt : statedIsoText(h.endedAt, "end")}`
                          : ""}
                    </span>
                  ) : null}
                  {labels.visuals.history.hoursById?.[h.id] ? (
                    <span
                      className="text-meta leading-relaxed text-text-secondary"
                      data-testid="player-card-history-hours"
                    >
                      {labels.visuals.history.hoursById[h.id]}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
    </>
  );
  const secH = (
    <>
        {/* ── §5.2 DOCUMENTS + REPUTATION ──────────────────────────────────
              Two facts other people actually care about, both from real rows:
              how many of the worker's documents are currently valid (with the
              genuinely-expiring ones called out), and what other people have
              really CONFIRMED about this work. There is no universal human
              score here and no medal tier — a reputation with nothing
              confirmed yet says exactly that. */}
        <div className="grid gap-3 sm:grid-cols-2">
          {labels.documentsLabel && labels.documentsValue ? (
            <CardFact
              href={own("/dashboard/documents")}
              className="flex flex-col gap-1 rounded-md border border-ink-600 bg-ink-800/40 p-3"
              testid="player-card-documents"
            >
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                {labels.documentsLabel}
              </span>
              <span className="text-sm text-text-primary">{labels.documentsValue}</span>
            </CardFact>
          ) : null}
          <CardFact
            href={own("/cv?tab=reviews#cv-proof")}
            className="flex flex-col gap-1 rounded-md border border-ink-600 bg-ink-800/40 p-3"
            testid="player-card-reputation"
          >
            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
              {labels.reputationLabel}
            </span>
            <span className="text-sm text-text-primary">
              {labels.reputationValue ?? labels.reputationEmpty}
            </span>
            <span className="text-meta leading-relaxed text-text-muted">
              {labels.reputationHint}
            </span>
          </CardFact>
        </div>
    </>
  );
  const secI = (
    <>
        {/* ── Thermometer (S4) — owner-locked formula; a number ONLY when both
              components exist, otherwise the honest missing-data state ── */}
        {thermometer ? (
          <div
            className="flex flex-col gap-1 rounded-md border border-ink-600 bg-ink-800/40 p-3"
            data-testid="player-card-thermometer"
          >
            <span className="inline-flex items-center gap-1.5 font-mono text-meta uppercase tracking-label text-text-muted">
              <Thermometer className="h-3.5 w-3.5" aria-hidden />
              {labels.thermoLabel}
            </span>
            {thermometer.kind === "score" ? (
              <>
                <span className="font-mono text-2xl font-bold tracking-tightest text-text-primary">
                  ~{thermometer.scoreEur} €
                </span>
                {thermometer.smallSample ? (
                  <span
                    className="text-meta leading-relaxed text-state-warning"
                    data-testid="player-card-thermometer-small-sample"
                  >
                    {labels.thermoSmallSample}
                  </span>
                ) : null}
                <span className="text-meta leading-relaxed text-text-secondary">
                  {labels.thermoHint}
                </span>
              </>
            ) : (
              <span
                className="text-meta leading-relaxed text-text-muted"
                data-testid="player-card-thermometer-missing"
              >
                {thermometer.missing === "position"
                  ? labels.thermoMissingPosition
                  : thermometer.missing === "market"
                    ? labels.thermoMissingMarket
                    : labels.thermoMissingBoth}
              </span>
            )}
          </div>
        ) : null}
    </>
  );
  const secJ = (
    <>
        {/* ── Latest work proof (real entry or honest emptiness) ── */}
        <CardFact
          href={own(
            card.latestEvidenceAt
              ? `/dashboard/journal?date=${card.latestEvidenceAt.slice(0, 10)}#journal-entries`
              : "/dashboard/journal#journal-entries",
          )}
          className="flex items-center gap-2 border-t border-ink-600 pt-4 text-xs text-text-secondary"
          testid="player-card-latest-evidence"
        >
          {labels.latestEvidenceValue ? (
            <CalendarCheck2 className="h-4 w-4 shrink-0 text-brand-cyan" aria-hidden />
          ) : (
            <Sparkle className="h-4 w-4 shrink-0 text-text-muted" aria-hidden />
          )}
          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
            {labels.latestEvidenceLabel}
          </span>
          <span className="text-text-primary">
            {labels.latestEvidenceValue ?? labels.latestEvidenceEmpty}
          </span>
        </CardFact>
    </>
  );
  // MOBILITY — where the person can go next: the countries they would work
  // in and whether they would relocate, in their own stated words. Nothing
  // is rendered for facts they have not given (an empty list is not a claim).
  const mobilityCountries = labels.mobilityCountries ?? [];
  const secMobility =
    mobilityCountries.length > 0 || labels.relocateLabel ? (
      <div className="flex flex-col gap-1.5" data-testid="player-card-mobility">
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.mobilityLabel}
        </span>
        <CardFact
          href={own(EDIT_WORK_CARD_HREF)}
          testid="player-card-mobility-facts"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-control text-sm text-text-primary"
        >
          {mobilityCountries.map((c, i) => (
            <span key={`${c}-${i}`} className="inline-flex items-center gap-2">
              {i > 0 ? <span aria-hidden className="h-px w-4 bg-text-muted/60" /> : null}
              {c}
            </span>
          ))}
          {labels.relocateLabel ? (
            <span className="text-text-secondary" data-testid="player-card-relocate">
              {mobilityCountries.length > 0 ? "· " : ""}
              {labels.relocateLabel}
            </span>
          ) : null}
        </CardFact>
      </div>
    ) : null;
  // A series whose read did not answer is not drawn as a row of zeros (SEP-7).
  const secEvidenceChart = card.unavailable.includes("evidenceTimeline") ? (
    <p className="text-xs text-text-secondary" data-testid="player-card-evidence-chart-unavailable">
      <span className="font-medium text-text-primary">{labels.visuals.evidence.title}</span> · {labels.skillsUnavailable}
    </p>
  ) : (
    <EvidenceTimelineChart
            months={card.evidenceTimeline}
            linkMonths={!sample}
            labels={labels.visuals.evidence}
          />
  );
  const secSkillChart = card.unavailable.includes("skillEvidence") ? (
    <p className="text-xs text-text-secondary" data-testid="player-card-skill-chart-unavailable">
      <span className="font-medium text-text-primary">{labels.visuals.skills.title}</span> · {labels.skillsUnavailable}
    </p>
  ) : (
    <SkillEvidenceChart
            skills={card.skillEvidence}
            labels={labels.visuals.skills}
            // W5 slice 3: this card renders the worker's OWN rows only, so the
            // drill-down never widens visibility — it opens their own journal.
            // A sample card has no journal behind it, so it never drills down.
            linkBarsToJournal={!sample}
          />
  );
  // NEXT: what would open the next step — the readiness still missing, the
  // market pay reading, and the door to where the person can go.
  // ONE SYSTEM (owner 2026-09-29 item 5): each lens opens the surface that
  // OWNS its facts — the week's work in the calendar, the records in the
  // journal, the history in the Living CV. Never on the public sample.
  const door = (href: string, testid: string, text: string) =>
    sample ? null : (
      <Link href={href as "/dashboard"} data-testid={testid} className={"inline-flex min-h-11 w-fit items-center rounded-full border border-brand-blue/50 px-4 text-sm font-medium text-brand-blue transition-colors hover:bg-brand-blue/10"}>
        {text} →
      </Link>
    );
  const secWorkDoor = door("/dashboard/planning?view=week", "player-card-work-calendar", labels.modes.doorCalendar);
  const secRecordsDoor = door("/dashboard/journal#journal-entries", "player-card-records-journal", labels.modes.doorJournal);
  const secHistoryDoor = door("/cv?tab=experience#cv-work-history", "player-card-history-cv", labels.modes.doorCv);
  // WHERE NEXT, on the same facts: the opportunities, the person's direction
  // (goal, neighbouring professions) and the map of where the work is
  // (FN-11.3). One row of doors closes the lens.
  const secNextDoor = sample ? null : (
    <div className="flex flex-wrap gap-2" data-testid="player-card-next-doors">
      <Link
        href={"/dashboard/opportunities" as "/dashboard"}
        data-testid="player-card-next-opportunities"
        className="inline-flex min-h-11 w-fit items-center rounded-full border border-brand-blue/50 px-4 text-sm font-medium text-brand-blue transition-colors hover:bg-brand-blue/10"
      >
        {labels.modes.nextOpportunities} →
      </Link>
      {directionDoor ? door(DIRECTION_TAB_HREF, "player-card-next-direction", labels.modes.doorDirection) : null}
      {door(MARKET_MAP_HREF, "player-card-next-map", labels.modes.doorMap)}
    </div>
  );

  return (
    <section
      className={cn(
        // Premium scouting chrome shared with the landing card — but NO hover
        // lift on the card itself (dead-UI rule B: the section is not
        // clickable; the stat tiles inside now are).
        "card-border bg-card-glow rise-in flex flex-col gap-5 border-t-2 p-5 sm:p-6",
        LEVEL_ACCENT[readiness.level],
        // No gold trust ring or gold accent on the card chrome itself: the
        // only gold a person may carry is the provenance EDGE below, and only
        // when a real confirmation row derives EMPLOYER_CONFIRMED (P6).
      )}
      data-testid="worker-player-card"
      data-provenance={card.provenance.class}
      // The class above may be understated when its reads did not answer:
      // machine readers (e2e, assistive tooling) must not take it as fact.
      data-provenance-unread={provenanceUnknown ? "yes" : undefined}
    >
      {/* ── THE SAME PERSON, SEEN AS … — the card's modes (owner 2026-09-29
            §9). IDENTITY is the whole card as it was (the floor); each other
            mode brings forward the sections that answer it, under the SAME
            identity stage. Server-rendered slots; the switcher reads nothing. */}
      <PlayerCardModes
        // ── THE PERSON: the identity stage — name, EVERY profession, where
        // they work now and the journal's own figures, under the card. The
        // provenance edge stays THIS card's (gold only when derived from a
        // real confirmation, P6); the words sit under the name.
        stage={
          <IdentityStage
            name={name}
            avatarUrl={identity.avatarUrl}
            initials={identity.initials}
            editPortraitLabel={sample ? undefined : identity.avatarUrl ? labels.portraitActions.change : labels.portraitActions.upload}
            avatarTestids={{ photo: "player-card-avatar-photo", monogram: "player-card-avatar-monogram" }}
            // No coloured edge for a class that could not be derived (SEP-7).
            edge={provenanceUnknown ? undefined : <ProvenanceEdge provenanceClass={card.provenance.class} />}
            eyebrow={
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                {labels.title}
              </span>
            }
            heading={
              <h2 className="break-words font-display text-2xl font-bold leading-[1.05] tracking-tightest text-text-primary sm:text-4xl">
                {name}
              </h2>
            }
            professions={
              labels.professionNames.length > 0
                ? labels.professionNames
                : labels.professionName
                  ? [labels.professionName]
                  : []
            }
            // WHERE, closed: said here once (the NEXT lens no longer repeats it).
            location={labels.locationName}
            availability={null}
            currentWork={labels.currentWork}
            currentWorkLabel={labels.currentWorkLabel}
            facts={sample ? labels.identityFacts.map((f) => ({ ...f, href: undefined })) : labels.identityFacts}
            ownHrefs={sample ? undefined : OWN_IDENTITY_HREFS}
            trailing={
              // The ring counts signals; the NEXT lens lists each of them.
              <PlayerCardModeButton mode="next" label={`${labels.readiness.label} ${readiness.met}/${readiness.total}`}>
                <ReadinessRing
                  met={readiness.met}
                  total={readiness.total}
                  level={readiness.level}
                  levelLabel={levelLabel}
                  size="md"
                />
              </PlayerCardModeButton>
            }
          >
            {labels.professionNames.length === 0 && !labels.professionName ? (
              <p className="text-xs leading-relaxed text-text-secondary">{labels.subtitle}</p>
            ) : null}
            {/* P6 — the SAME fact as the edge, in words (a11y: state is never
                colour alone). The words WRAP — never truncate (prod walk c893557b). */}
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <span className="shrink-0 font-mono text-meta uppercase tracking-label text-text-muted">
                {labels.provenance.label}
              </span>
              <ProvenanceLine
                provenanceClass={card.provenance.class}
                text={labels.provenance.text}
                testid="player-card-provenance"
                className="min-w-0 break-words"
              />
            </p>
          </IdentityStage>
        }
        label={labels.modes.label}
        initialMode={initialMode}
        syncUrl={!sample}
        modeLabels={{
          identity: labels.modes.identity,
          work: labels.modes.work,
          skills: labels.modes.skills,
          evidence: labels.modes.evidence,
          history: labels.modes.history,
          next: labels.modes.next,
        }}
        sections={{
          // CLOSED (owner direction 2026-09-30): the person IS the card. The
          // identity stage above says who, what, where now and what the real
          // work adds up to; nothing else competes with it. Every section
          // below is one lens away, and each lens opens in the owner's order:
          // real work → projects/objects → hours → skills/evidence →
          // availability → mobility → progression.
          identity: null,
          work: (
            <>
              {divisions}
              {secJ}
              {secG}
              {secEvidenceChart}
              {secF}
              {secWorkDoor}
            </>
          ),
          skills: (
            <>
              {secC}
              {secSkillChart}
            </>
          ),
          evidence: (
            <>
              {secEvidenceChart}
              {secH}
              {secJ}
              {secRecordsDoor}
            </>
          ),
          history: (
            <>
              {secE}
              {secG}
              {secHistoryDoor}
            </>
          ),
          next: (
            <>
              {secB}
              {secMobility}
              {secA}
              {secI}
              {secNextDoor}
            </>
          ),
        }}
      />
    </section>
  );
}
