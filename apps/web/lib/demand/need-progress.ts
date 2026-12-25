import { deriveCandidatePipelineStage } from "@/lib/pipeline/candidate-pipeline";

/**
 * NEED PROGRESS — how far each of the employer's own needs has moved, read
 * from the facts the scouting page already uses (P4 pipeline), so the needs
 * list answers "where is this need?" without opening every need in turn.
 *
 * PURE: no IO. The facts come from `need-progress-read.ts`. The buckets come
 * from the ONE canonical pipeline derivation (`deriveCandidatePipelineStage`),
 * never a parallel status model, so a count on the needs list is the same
 * person the scouting card shows in that stage:
 *   - reviewing:   stage `reviewing` (any shortlist decision except not_fit);
 *   - awaiting:    stage `offer` (a booking proposal not answered yet);
 *   - agreed:      stage `accepted` (the person agreed to the dates);
 *   - declined:    the person declined the booking proposal. A company's own
 *                  `not_fit` triage is NOT counted here: it is not news.
 * Each person counts once per need (the highest stage wins, as on the card).
 *
 * The conversation fact is pair-level and not read here, so it never moves a
 * person between these buckets: someone reviewing and in conversation
 * stays "reviewing", as the scouting card without that fact would say.
 */

export interface NeedProgressFact {
  readonly requestId: string;
  readonly workerId: string | null;
  readonly bookingId?: string;
  readonly shortlistStatus: string | null;
  readonly bookingStatus: string | null;
}

export interface NeedProgress {
  readonly reviewing: number;
  readonly awaiting: number;
  readonly agreed: number;
  readonly declined: number;
}

export const EMPTY_NEED_PROGRESS: NeedProgress = { reviewing: 0, awaiting: 0, agreed: 0, declined: 0 };

export function needProgressIsEmpty(p: NeedProgress): boolean {
  return p.reviewing + p.awaiting + p.agreed + p.declined === 0;
}

export function summarizeNeedProgress(
  facts: readonly NeedProgressFact[],
): ReadonlyMap<string, NeedProgress> {
  // One (need, person) pair → one merged fact: the shortlist row and the
  // booking row of the same pair arrive separately.
  const pairs = new Map<string, { requestId: string; shortlist: string | null; booking: string | null }>();
  for (const f of facts) {
    if (!f.requestId || (!f.workerId && !f.bookingId)) continue;
    // Anonymous booking activity must never change a known person’s shortlist stage.
    const key = f.workerId ? `${f.requestId}:worker:${f.workerId}` : `${f.requestId}:booking:${f.bookingId}`;
    const pair = pairs.get(key) ?? { requestId: f.requestId, shortlist: null, booking: null };
    if (f.shortlistStatus) pair.shortlist = f.shortlistStatus;
    if (f.bookingStatus && pair.booking !== "accepted") pair.booking = f.bookingStatus;
    pairs.set(key, pair);
  }

  const out = new Map<string, { reviewing: number; awaiting: number; agreed: number; declined: number }>();
  for (const pair of pairs.values()) {
    const stage = deriveCandidatePipelineStage({
      shortlistStatus: pair.shortlist,
      interestStatus: null,
      bookingStatus: pair.booking,
      conversationExists: false,
    });
    const bucket = out.get(pair.requestId) ?? { reviewing: 0, awaiting: 0, agreed: 0, declined: 0 };
    if (stage === "accepted") bucket.agreed += 1;
    else if (stage === "offer") bucket.awaiting += 1;
    else if (stage === "rejected" && pair.booking === "declined") bucket.declined += 1;
    else if (stage === "reviewing") bucket.reviewing += 1;
    else continue;
    out.set(pair.requestId, bucket);
  }
  return out;
}
