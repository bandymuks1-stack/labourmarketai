import type { ExecResult } from "@/lib/conversation/executor-contract";
import { confirmableTerms, offerCrewReference, offerCrewToken, projectTermsVersion, withShownConfirmations } from "@/lib/market/team-offer-model";

/**
 * Agreeing to a brigade / company offer through an assistant: nobody agrees
 * to terms they were not shown. PREPARE reads the open terms; a caller that
 * does not name their version gets the terms back and NO token, whatever the
 * client (an older app or assistant included). Only a caller naming the open
 * version gets a token, which signs it; the database refuses any other.
 */
const ANSWER_NOTES = {
  prepareNote:
    "An acceptance of an offer with open terms must name their version as `expectedVersion`. Without it, or with another " +
    "version, it is refused with `terms_not_shown`, NO token, `currentTerms` and `termsVersion`: SHOW the person those terms, " +
    "then prepare again with that version. Pass the returned `input` unchanged.",
  confirmNote:
    "An acceptance agrees to exactly the terms version in the input; if the terms changed since, it is refused with " +
    "`terms_changed` and `currentTerms` (the new terms): show them and prepare again.",
} as const;

type Answer = { offerId: string; decision: "accepted" | "declined"; expectedVersion?: number | null };

type Prepared = { ok: true; input: unknown; shown: Record<string, unknown> } | Extract<ExecResult, { ok: false }>;

async function withCurrentOfferTerms(input: Answer): Promise<Prepared> {
  const { offerId, decision } = input;
  if (decision !== "accepted") return { ok: true, input: { offerId, decision }, shown: {} };
  const { listOfferTerms } = await import("@/lib/company/team-offer");
  const r = await listOfferTerms(offerId);
  if (r.status !== "ok") {
    return {
      ok: false,
      code: r.status,
      message: "The offer's terms could not be read, so they cannot be agreed to now. Nothing was changed.",
    };
  }
  const open = r.rows.find((v) => v.status === "proposed") ?? null;
  if (open?.mine) {
    return {
      ok: false,
      code: "awaiting_other_side",
      message: "The open terms are your own proposal; the other side answers them. Nothing was changed.",
      currentTerms: projectTermsVersion(open),
    };
  }
  if ((input.expectedVersion ?? null) !== (open?.version ?? null)) {
    return {
      ok: false,
      code: "terms_not_shown",
      message: open
        ? "The other side proposed terms the person must see first. Show `currentTerms`, then prepare again with `expectedVersion` set to `termsVersion`. Nothing was changed."
        : "The terms this names are no longer open. Read the offer again, then prepare without `expectedVersion`. Nothing was changed.",
      currentTerms: open ? projectTermsVersion(open) : null,
      termsVersion: open?.version ?? null,
    };
  }
  return {
    ok: true,
    input: { offerId, decision, ...(open ? { expectedVersion: open.version } : {}) },
    shown: { currentTerms: open ? projectTermsVersion(open) : null, termsVersion: open?.version ?? null },
  };
}

/** Confirming terms names the crew the person was shown, the same way. */
async function withCurrentCrew(input: { offerId: string; version: number }): Promise<Prepared> {
  const { loadOfferProgress, listOfferTerms } = await import("@/lib/company/team-offer");
  const r = await loadOfferProgress(input.offerId);
  const p = r.status === "ok" ? r.rows[0] : undefined;
  if (!p) {
    return {
      ok: false,
      code: r.status === "ok" ? "not_authorized" : r.status,
      message: "This offer could not be read for this account, so its terms cannot be confirmed now. Nothing was changed.",
    };
  }
  const crewToken = offerCrewToken(p);
  if (!crewToken || p.status !== "accepted") {
    return { ok: false, code: "unavailable", message: "Refresh this offer before confirming. Nothing was changed." };
  }
  const terms = await listOfferTerms(input.offerId);
  if (terms.status !== "ok") return { ok: false, code: terms.status };
  const newest = confirmableTerms(terms.rows);
  // Never an earlier crew's confirmation beside the crew shown here.
  const latest = newest && withShownConfirmations(newest, p);
  if (!latest || latest.version !== p.latestVersion || latest.version !== input.version) {
    return {
      ok: false, code: "terms_changed",
      message: "Read the current terms and prepare again. Nothing was confirmed.",
      currentTerms: latest ? projectTermsVersion(latest) : null,
    };
  }
  return {
    ok: true,
    input: { offerId: input.offerId, version: latest.version, crewToken },
    shown: {
      currentTerms: projectTermsVersion(latest), latestTermsVersion: latest.version,
      crewName: p.unitName, crewMemberCount: p.unitNamed ? p.unitMemberCount : null,
      crewReference: offerCrewReference(p),
    },
  };
}

/** Accepting a proposal through an assistant: the person is told first when
 *  another organization leads the placement (it learns their name). */
async function withPlacementLead(input: { bookingId: string; decision: string }): Promise<Prepared> {
  if (input.decision !== "accepted") return { ok: true, input, shown: {} };
  const { listMyBookings } = await import("@/lib/booking/booking-actions");
  const r = await listMyBookings(input.bookingId);
  const led = r.kind === "ok" ? (r.incoming.find((b) => b.id === input.bookingId)?.ledByOther ?? null) : "unknown";
  return {
    ok: true,
    input,
    shown: {
      placementLead:
        led === null
          ? null
          : led === "unknown"
            ? "It could not be checked whether another organization leads this placement."
            : `The person's agency ${led.agencyName} proposed them to another organization, which leads this placement and deals with the company. If they accept, that organization also learns their name.`,
    },
  };
}

/** Offer actions whose PREPARE step reads what the person must be shown and
 *  puts it into the input the confirmation token signs. */
export const OFFER_PREPARES: Readonly<
  Record<string, { prepareNote: string; confirmNote: string; read: (input: unknown) => Promise<Prepared> } | undefined>
> = {
  "company.respond-team-offer": { ...ANSWER_NOTES, read: (input) => withCurrentOfferTerms(input as Answer) },
  "company.confirm-offer-terms": {
    prepareNote:
      "It also returns the supplier's crew (`crewName`, `crewMemberCount`) and puts it into the returned `input` as " +
      "`crewToken`: SHOW the person that crew, and pass the returned input unchanged.",
    confirmNote:
      "If the crew changed since it was shown, it is refused with `crew_changed` and `currentCrew`: show it and prepare again.",
    read: (input) => withCurrentCrew(input as { offerId: string; version: number }),
  },
  "worker.respond-booking": {
    prepareNote:
      "For an acceptance it also returns `placementLead`: when it is not null, SHOW it to the person before they agree.",
    confirmNote: "It answers exactly the proposal that was shown.",
    read: (input) => withPlacementLead(input as { bookingId: string; decision: string }),
  },
};
