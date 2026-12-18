import type { ExecResult } from "@/lib/conversation/executor-contract";
import { offerCrewToken, projectTermsVersion } from "@/lib/market/team-offer-model";

/**
 * Agreeing to a brigade / company offer through an assistant: nobody agrees
 * to terms they were not shown. PREPARE reads the open terms, returns them
 * and puts their version into the input the token signs; CONFIRM carries
 * that exact version and the database refuses any other.
 */
const ANSWER_NOTES = {
  prepareNote:
    "For an acceptance it also returns `currentTerms` (the open terms, or null when none were proposed) and `termsVersion`, " +
    "and puts that version into the returned `input` as `expectedVersion`: SHOW the person those terms first, and pass that " +
    "returned input unchanged.",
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
  return {
    ok: true,
    input: { offerId, decision, ...(open ? { expectedVersion: open.version } : {}) },
    shown: { currentTerms: open ? projectTermsVersion(open) : null, termsVersion: open?.version ?? null },
  };
}

/** Confirming terms names the crew the person was shown, the same way. */
async function withCurrentCrew(input: { offerId: string; version: number }): Promise<Prepared> {
  const { loadOfferProgress } = await import("@/lib/company/team-offer");
  const r = await loadOfferProgress(input.offerId);
  const p = r.status === "ok" ? r.rows[0] : undefined;
  if (!p) {
    return {
      ok: false,
      code: r.status === "ok" ? "not_authorized" : r.status,
      message: "This offer could not be read for this account, so its terms cannot be confirmed now. Nothing was changed.",
    };
  }
  return {
    ok: true,
    input: { offerId: input.offerId, version: input.version, crewToken: offerCrewToken(p) },
    shown: { crewName: p.unitName, crewMemberCount: p.unitNamed ? p.unitMemberCount : null, latestTermsVersion: p.latestVersion },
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
