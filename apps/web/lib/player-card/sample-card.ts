import type { WorkerPlayerCard } from "@/lib/player-card/player-card";
import { EVIDENCE_TIMELINE_MONTHS } from "@/lib/player-card/player-card";
import {
  deriveEvidenceTimeline,
  deriveSkillEvidence,
} from "@/lib/player-card/evidence-visuals";
import { deriveProvenance } from "@/lib/evidence/provenance";
import type { WorkPeriodTotals } from "@/lib/journal/work-intelligence";

/**
 * THE one public sample Player Card (S3 player-card honesty).
 *
 * Every public surface that demonstrates the worker card (the landing
 * `PlayerCardShowcase` and `/for-workers`) builds its sample from THIS module,
 * so there is exactly one sample persona and it can never drift into a
 * second, prettier marketing card. The rules carried over from the landing
 * showcase (owner audit §3.7 + addendum §4 "landing negali meluoti"):
 *
 *  - the sample feeds the SAME canonical `WorkerPlayerCard` component the
 *    product renders inside the journal, the profile and the conversation —
 *    no medal tiers, no universal human score, no 0–99 OVR, no empty frames;
 *  - every number is the kind of explainable fact the real card carries
 *    (declared skills, journal-supported skills, real confirmations,
 *    availability) — never a rating;
 *  - both chart series go through the SAME pure derivers the signed-in card
 *    uses, from the same shape of input rows, so a public page physically
 *    cannot render a separately-styled marketing chart;
 *  - the persona is a cook — deliberately not construction (§3.3) — and the
 *    caller must keep a visible line saying it is a sample, not a real person.
 */

/**
 * The sample's own work-journal rhythm: how many entries fall in each of the
 * trailing months, newest month first. Real zeros included — the public chart
 * must show the same honest gaps a real card shows, not a smooth marketing
 * curve. 23 entries in total, matching `evidenceEntries` below.
 */
const SAMPLE_MONTHLY_ENTRIES = [3, 4, 2, 0, 3, 1, 2, 0, 3, 2, 2, 1] as const;

/** Timestamps for the sample series, built relative to `now` so the chart's
 *  month axis stays meaningful. Deterministic within a render. */
function sampleEntryTimestamps(now: Date): string[] {
  const out: string[] = [];
  SAMPLE_MONTHLY_ENTRIES.forEach((count, monthsAgo) => {
    for (let i = 0; i < count; i += 1) {
      out.push(
        new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 2 + i * 3),
        ).toISOString(),
      );
    }
  });
  return out;
}

/** Build the fixed, honest sample card. The display strings a locale owns
 *  (persona name, organization) come in resolved — the caller reads them from
 *  the `playercards` namespace so the copy stays in the i18n catalogs. */
/**
 * The data states a card can truthfully be in. Fixtures are part of design
 * proof: a screenshot must never communicate a state the real data model would
 * reject, so each state below is internally consistent — the provenance is
 * DERIVED (not typed in) from the same rows the other fields describe.
 *
 *  - `confirmed`: recorded work AND manager confirmations (the public sample).
 *  - `recorded`:  recorded work, NO confirmation yet.
 *  - `empty`:     nothing recorded at all (a person who has just started).
 */
export type SampleCardState = "confirmed" | "recorded" | "empty";

export function buildSampleWorkerPlayerCard(opts: {
  sampleName: string;
  sampleOrganization: string;
  now: Date;
  state?: SampleCardState;
}): WorkerPlayerCard {
  const { sampleName, sampleOrganization, now } = opts;
  const state = opts.state ?? "confirmed";
  const base = buildConfirmedSample(sampleName, sampleOrganization, now);
  if (state === "confirmed") return base;
  if (state === "recorded") {
    return {
      ...base,
      workCardConfirmed: false,
      verifiedSkills: [],
      managerConfirmations: 0,
      provenance: deriveProvenance({
        journalEntries: base.evidenceEntries,
        skill: { verified: false, source: "work_journal" },
      }),
    };
  }
  return {
    ...base,
    journalSupportedSkills: 0,
    candidateSkills: 0,
    evidenceEntries: 0,
    workCardConfirmed: false,
    verifiedSkills: [],
    managerConfirmations: 0,
    latestEvidenceAt: null,
    latestEvidenceId: null,
    workHistory: [],
    evidenceTimeline: deriveEvidenceTimeline([], now, EVIDENCE_TIMELINE_MONTHS),
    skillEvidence: deriveSkillEvidence(
      [],
      [
        { slug: "cooking", verified: false, source: "self" },
        { slug: "kitchen-help", verified: false, source: "self" },
      ],
    ),
    provenance: deriveProvenance({ journalEntries: 0 }),
  };
}

function buildConfirmedSample(sampleName: string, sampleOrganization: string, now: Date): WorkerPlayerCard {
  return {
    displayName: sampleName,
    skillsDeclared: 9,
    journalSupportedSkills: 4,
    candidateSkills: 1,
    evidenceEntries: 23,
    attentionInstructions: 0,
    workCardConfirmed: true,
    verifiedSkills: [
      { slug: "cooking", iconSlug: null },
      { slug: "kitchen-help", iconSlug: null },
    ],
    managerConfirmations: 7,
    availabilityStatus: "available",
    availableFrom: null,
    professionSlug: "cook",
    professionOwnWords: null,
    professions: [{ slug: "cook", label: null }],
    // §5.2 on public surfaces too — the SAME fields the signed-in card shows.
    locationCountry: "LT",
    // A sample has nothing to read, so nothing about it is unreadable.
    unavailable: [],
    documents: { total: 3, expiring: 0 },
    latestEvidenceAt: "2026-07-21T09:00:00Z",
    latestEvidenceId: null,
    workHistory: [
      {
        id: "sample-engagement",
        title: null,
        organizationName: sampleOrganization,
        relationshipSlug: "employee",
        kind: "employment",
        startedAt: "2025-03-01",
        endedAt: null,
        current: true,
        countryCode: "LT",
      },
    ],
    /**
     * §5.2 + addendum §4 — a public page may NOT have a different or prettier
     * card than the product. Both series go through the SAME pure derivers the
     * signed-in card uses. The two declared-but-unproven skills are deliberate:
     * the honest gap a real card shows must be visible here too.
     */
    evidenceTimeline: deriveEvidenceTimeline(
      sampleEntryTimestamps(now),
      now,
      EVIDENCE_TIMELINE_MONTHS,
    ),
    skillEvidence: deriveSkillEvidence(
      [
        ...Array.from({ length: 9 }, () => ({ slug: "cooking" })),
        ...Array.from({ length: 6 }, () => ({ slug: "kitchen-help" })),
        ...Array.from({ length: 4 }, () => ({ slug: "dishwashing" })),
      ],
      [
        { slug: "cooking", verified: true, source: "work_journal" },
        { slug: "kitchen-help", verified: true, source: "work_journal" },
        { slug: "dishwashing", verified: false, source: "work_journal" },
        { slug: "cleaning-services", verified: false, source: "self" },
        { slug: "customer-service", verified: false, source: "self" },
      ],
    ),
    /**
     * P6 — the sample's provenance goes through THE SAME derivation the
     * signed-in card uses, from the sample's own declared facts (no confirmation
     * rows exist for a sample, so the class comes from its verified skills
     * only and renders without a confirmer or a date — never an invented one).
     */
    provenance: deriveProvenance({
      journalEntries: 23,
      skill: { verified: true, source: "work_journal" },
    }),
  };
}

/**
 * The sample persona's all-time totals for the identity fact strip. Explainable,
 * not a rating: the 23 sample journal entries (see SAMPLE_MONTHLY_ENTRIES) at a
 * standard 8 h day, 7 of them on days a manager approved. The caller keeps its
 * visible "example, not a real person" line.
 */
export function buildSampleAllTime(now: Date, state: SampleCardState = "confirmed"): WorkPeriodTotals | null {
  if (state === "empty") return null;
  return {
    key: "all",
    startIso: null,
    endIso: now.toISOString(),
    hours: 23 * 8,
    dayUnits: 0,
    // Consistent with the card's `managerConfirmations: 7`: seven approved
    // eight-hour days. (It was 12 days once — a fixture that disagreed with
    // the card it sat on.)
    confirmedHours: state === "confirmed" ? 7 * 8 : 0,
    confirmedDayUnits: 0,
    entries: 23,
    entriesWithoutDuration: 0,
    entriesDayInferred: 0,
    daysWorked: 23,
  };
}
