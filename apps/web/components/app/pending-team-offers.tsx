"use client";

import { useActionState, useMemo, useRef, useState } from "react";

import {
  KeptOfferAnswersContext,
  OfferAnswerStatus,
  UNANSWERED,
  useOfferAnswerWords,
  type KeptOfferAnswers,
  type LeftOffer,
} from "@/components/app/offer-answers-kept";
import { TeamOffersReceived } from "@/components/app/team-offers-received";
import { useDisplayedWorkspaceId } from "@/components/app/workspace/displayed-workspace-field";
import { respondToTeamOfferAction } from "@/lib/company/team-offer-actions";
import type { ReceivedTeamOffer } from "@/lib/market/team-offer-model";

export type PendingOfferGroup = {
  readonly demandId: string;
  readonly title: string;
  readonly country?: string | null;
  readonly offers: readonly ReceivedTeamOffer[];
};

/** `now`, with each item of `before` that left it and `stays`, where it was. */
function inPlace<T>(before: readonly T[], now: readonly T[], id: (item: T) => string, stays: (item: T) => T | null): T[] {
  const out = [...now];
  before.forEach((item, i) => {
    if (now.some((n) => id(n) === id(item))) return;
    const kept = stays(item);
    if (!kept) return;
    // After the nearest earlier neighbour that is still there, else first.
    const previous = before.slice(0, i).reverse().find((b) => out.some((o) => id(o) === id(b)));
    out.splice(previous ? out.findIndex((o) => id(o) === id(previous)) + 1 : 0, 0, kept);
  });
  return out;
}

/** The offers waiting now, and those answered on this page in their places. */
export function withAnsweredInPlace(
  before: readonly PendingOfferGroup[],
  now: readonly PendingOfferGroup[],
  answered: (offerId: string) => boolean,
): PendingOfferGroup[] {
  const offerId = (o: ReceivedTeamOffer) => o.offerId;
  const ifAnswered = (o: ReceivedTeamOffer) => (answered(o.offerId) ? o : null);
  return inPlace(
    before,
    now,
    (g) => g.demandId,
    (g) => {
      const offers = g.offers.filter((o) => answered(o.offerId));
      return offers.length > 0 ? { ...g, offers } : null;
    },
  ).map((g) => {
    const was = before.find((b) => b.demandId === g.demandId);
    return was ? { ...g, offers: inPlace(was.offers, g.offers, offerId, ifAnswered) } : g;
  });
}

/**
 * The team offers waiting for an answer. An answered offer leaves this list in
 * the very response that answers it; its card stays where it was and says the
 * outcome, so nothing is lost and the next offer's buttons do not move.
 */
export function PendingTeamOffers({ groups }: { groups: readonly PendingOfferGroup[] }) {
  // Another organization's list starts anew.
  return <PendingList key={useDisplayedWorkspaceId() ?? ""} groups={groups} />;
}

function PendingList({ groups }: { groups: readonly PendingOfferGroup[] }) {
  const words = useOfferAnswerWords();
  const [state, post] = useActionState(respondToTeamOfferAction, UNANSWERED);
  const [answered, setAnswered] = useState<Readonly<Record<string, LeftOffer>>>({});
  const [read, setRead] = useState(groups);
  const [shown, setShown] = useState(groups);
  if (read !== groups) {
    setRead(groups);
    setShown(withAnsweredInPlace(shown, groups, (id) => id in answered));
  }

  const list = useRef<HTMLDivElement>(null);
  const kept = useMemo<KeptOfferAnswers>(() => {
    const answering = (offerId: string) => {
      const card = list.current?.querySelector<HTMLElement>(`[data-testid="team-offer-received-${offerId}"]`);
      // Unfolded terms go with the answer; their room is not kept.
      const terms = card?.querySelector<HTMLElement>(`[data-testid="team-offer-terms-${offerId}"]`);
      const unfolded = terms?.matches("[open]") ? terms.offsetHeight - (terms.querySelector("summary")?.offsetHeight ?? 0) : 0;
      setAnswered((a) => ({ ...a, [offerId]: { height: (card?.offsetHeight ?? 0) - unfolded, told: null } }));
    };
    const say = (offerId: string, ok: boolean, text: string) =>
      setAnswered((a) => ({ ...a, [offerId]: { height: a[offerId]?.height ?? 0, told: { ok, text } } }));
    return { posted: [state, post], answering, say };
  }, [state, post]);

  const waiting = new Set(groups.flatMap((g) => g.offers.map((o) => o.offerId)));
  const here = shown.some((g) => g.offers.some((o) => o.offerId === state.offerId));
  return (
    <KeptOfferAnswersContext.Provider value={kept}>
      <OfferAnswerStatus said={state.offerId && !here ? words(state) : null} ok={state.status === "ok"} answer={state} />
      <div ref={list} className="flex flex-col gap-4">
        {shown.map(({ demandId, title, country, offers }) => (
          <TeamOffersReceived
            key={demandId}
            requestId={demandId}
            demandTitle={title}
            workCountry={country}
            offers={offers.map((offer) => ({
              offer,
              match: null,
              left: waiting.has(offer.offerId) ? null : answered[offer.offerId],
            }))}
            projects={[]}
            needOpen
          />
        ))}
      </div>
    </KeptOfferAnswersContext.Provider>
  );
}
