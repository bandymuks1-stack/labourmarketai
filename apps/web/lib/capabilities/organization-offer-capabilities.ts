import { z } from "zod";

import type { ExecResult } from "@/lib/conversation/executor-contract";
import {
  answerableTerms,
  projectTermsVersion,
  startWorkBlockers,
  withShownConfirmations,
  type OfferableDemand,
  type SentTeamOffer,
} from "@/lib/market/team-offer-model";

import type { CapabilityAnnotations, CapabilityCaller, CapabilityDescriptor } from "./contract";
import { bridgeConversationActionAs, scopedCallerRefusal } from "./conversation-action-bridge";

/**
 * OI-195 — THE SUPPLY SIDE ANSWERING A NEED, for an authorized assistant.
 *
 * Owner requirement 2026-12-09: one organization may at the same time look
 * for workers, look for subcontractors, offer its own subcontracting
 * services, look for commercial orders and cooperate with agencies, with no
 * limit by organization type or by a single role. The web already lets any
 * company / agency organization browse other organizations' open needs and
 * offer ITSELF against one (`/dashboard/services`, the People door); an
 * assistant could not. These capabilities are that same live path, nothing
 * parallel:
 *
 *   open_needs.list                  → listOfferableDemand  → v3, then v2 or v1 when unapplied
 *   organization_offer.prepare/confirm → company.offer-organization (the ONE
 *                                      dispatcher)          → offer_team_to_demand_v1
 *   organization_offers.sent_list    → listSentOffers       → list_team_demand_offers_for_team_v1
 *   organization_offer.terms.get     → listOfferTerms       → list_team_demand_offer_terms_v1
 *   organization_offer.terms_propose.prepare/confirm
 *                                    → company.propose-offer-terms → propose_team_demand_offer_terms_v1
 *   organization_offer.progress.get  → loadOfferProgressAction → team_demand_offer_progress_v2
 *   organization_offer.withdraw / terms_confirm / crew_name / start_work (.prepare/.confirm)
 *                                    → the offer card's own actions, one dispatcher
 *
 * The offering organization is ALWAYS the caller's active workspace, resolved
 * by the one employer resolver (`requireEmployerCompany`); no organization id
 * is accepted from the client. Every rule (who may offer, which need is
 * offerable, who is a party) stays in the SECURITY DEFINER RPCs. The retired
 * agency board (`list_open_demand_for_agencies`) is not used.
 *
 * PRIVACY. The projections below are closed lists of the RPC fields that
 * describe WHAT is needed, never WHOSE it is: no client company, no title, no
 * description, no location finer than the country, no person. A field the
 * RPC does not return cannot appear, and a client field it does return (the
 * sent list's company name after acceptance) is not carried.
 */

const READ: CapabilityAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const NO_ORG =
  "The caller is not acting for an organization they manage. Use context_list and context_switch to choose one. Nothing was read.";

/** The four cases of demand_create_draft (OI-194), seen from this family. */
const DIRECTION =
  "Direction: this is the SUPPLY side answering a NEED. A need is published by another organization with " +
  "demand_create_draft (looking for workers, or looking for a subcontractor); this family lets YOUR " +
  "organization find such needs and offer itself as the supplier or subcontractor. To publish your own need use " +
  "demand_create_draft; to advertise your services without answering a specific need use service_offering_create.";

// ── Projections (pure, pinned by the unit test) ────────────────────────────

/** One open need as an offering organization may see it: what, never whose. */
export function projectOpenNeed(d: OfferableDemand) {
  return {
    requestId: d.requestId,
    roleOrWorkType: d.roleText,
    opportunityType: d.opportunityType,
    targetSupply: d.targetSupply,
    engagementForm: d.engagementForm,
    country: d.country,
    teamSize: d.teamSize,
    start: d.startPeriod,
    duration: d.duration,
    languageRequirement: d.languageRequirement,
    skills: [...d.needSkillSlugs],
    tools: [...d.requiredTools],
    yourOpenOfferId: d.openOfferId,
    yourOpenOfferStatus: d.openOfferStatus,
  };
}

/** One of the organization's own offers. The client's name is not carried. */
export function projectSentOffer(o: SentTeamOffer) {
  return {
    offerId: o.offerId,
    requestId: o.requestId,
    roleOrWorkType: o.roleText,
    country: o.country,
    status: o.status,
    offeredAt: o.offeredAt,
    respondedAt: o.respondedAt,
  };
}

// ── Shared plumbing ────────────────────────────────────────────────────────

type OrgResolution = { ok: true; organizationId: string; organizationName: string } | { ok: false; refusal: ExecResult };

/** The offering organization = the caller's active workspace, through the one
 *  employer resolver. A missing context is a refusal; an infrastructure
 *  failure is `unavailable`, never "no organization". */
async function offeringOrganization(): Promise<OrgResolution> {
  const { requireEmployerCompany, isEmployerContextFailure } = await import(
    "@/lib/company/employer-company-context"
  );
  const company = await requireEmployerCompany();
  if (company.ok) {
    return { ok: true, organizationId: company.organizationId, organizationName: company.organizationName };
  }
  if (isEmployerContextFailure(company.reason)) {
    return { ok: false, refusal: { ok: false, code: "unavailable", message: "The organization could not be read right now. Nothing was read." } };
  }
  return { ok: false, refusal: { ok: false, code: "no_organization_context", message: NO_ORG } };
}

function readFailure(status: "needs_migration" | "unavailable"): ExecResult {
  return status === "needs_migration"
    ? { ok: false, code: "needs_migration", message: "This part of the platform is not enabled yet. Nothing was read." }
    : {
        ok: false,
        code: "unavailable",
        message: "This could not be read right now. That is not the same as 'nothing' — try again.",
      };
}

function read<S extends z.ZodTypeAny>(
  id: string,
  title: string,
  description: string,
  inputSchema: S,
  load: (input: z.infer<S>, org: { organizationId: string; organizationName: string }) => Promise<ExecResult>,
): CapabilityDescriptor {
  return {
    id,
    kind: "read",
    title,
    description: `${description} Acts for the caller's ACTIVE organization (see context_list); the database decides who may read. Writes nothing.`,
    exposed: true,
    annotations: READ,
    inputSchema,
    run: async (caller: CapabilityCaller, input): Promise<ExecResult> => {
      const refused = await scopedCallerRefusal(caller);
      if (refused) return refused;
      const org = await offeringOrganization();
      if (!org.ok) return org.refusal;
      return load(inputSchema.parse(input), org);
    },
  };
}

const none = z.object({}).strict();

// ── The family ─────────────────────────────────────────────────────────────

const openNeedsList = read(
  "open_needs.list",
  "Open needs of other organizations we can offer on",
  "OTHER organizations' open needs for workers or for a subcontractor that YOUR active organization may offer " +
    "itself against — the same board as the web page 'What we offer' (/dashboard/services). Any company or agency " +
    "organization you manage may use it; no agency role is required. Each row says WHAT is needed: requestId, " +
    "roleOrWorkType (a catalogue slug), country (the finest location given), teamSize, start, duration, " +
    "languageRequirement, skills and tools (catalogue slugs), and your own open offer on it if any. It NEVER says " +
    "whose need it is: no client company, no title, no description, no address, no person. Only needs of verified " +
    "organizations appear, and never your own. To offer, call organization_offer_prepare with the requestId. " +
    DIRECTION,
  none,
  async (_input, org) => {
    const { listOfferableDemand } = await import("@/lib/company/team-offer");
    const r = await listOfferableDemand(org.organizationId);
    if (r.status !== "ok") return readFailure(r.status);
    return {
      ok: true,
      data: { actingFor: org.organizationName, count: r.rows.length, needs: r.rows.map(projectOpenNeed) },
    };
  },
);

const sentOffersList = read(
  "organization_offers.sent_list",
  "Offers our organization has sent",
  "The offers YOUR active organization has made against other organizations' needs, each with its status: " +
    "offered (waiting for the need owner), accepted (agreed in principle — not a signed contract), assigned (work started on the client's project), " +
    "declined, withdrawn. Each row: offerId, requestId, roleOrWorkType, country, status, offeredAt, respondedAt. The client's " +
    "identity is not carried. Read the negotiated terms with organization_offer_terms_get. " +
    DIRECTION,
  none,
  async (_input, org) => {
    const { listSentOffers } = await import("@/lib/company/team-offer");
    const r = await listSentOffers(org.organizationId);
    if (r.status !== "ok") return readFailure(r.status);
    return {
      ok: true,
      data: { actingFor: org.organizationName, count: r.rows.length, offers: r.rows.map(projectSentOffer) },
    };
  },
);

const termsGet = read(
  "organization_offer.terms.get",
  "Terms of one offer",
  "Every version of the commercial terms of ONE offer made against a need (capacity, rate as written, start and " +
    "end date, place, scope, conditions), newest first, for either party of that offer: the supplier that offered or the " +
    "organization whose need it is. Each version says which side proposed it (supplier / receiver), whether it is " +
    "yours, its status (proposed, superseded, accepted, declined), and whether each side has confirmed it " +
    "(supplierConfirmed, receiverConfirmed; both on the latest version = agreed terms); `answerableVersion` is the open version the " +
    "OTHER side proposed, if any. No person is named. Anyone who is not a party gets no versions. Propose the next " +
    "version with organization_offer_terms_propose_prepare; the need owner agrees with " +
    "company_respond-team-offer_prepare.",
  z.object({ offerId: z.string().uuid() }).strict(),
  async ({ offerId }) => {
    const { listOfferTerms, loadOfferProgress } = await import("@/lib/company/team-offer");
    const r = await listOfferTerms(offerId);
    if (r.status !== "ok") return readFailure(r.status);
    // A stored confirmation may be of a crew that has changed since: the
    // progress read says which of them still stand.
    let rows = r.rows;
    if (rows.some((v) => v.supplierConfirmed || v.receiverConfirmed)) {
      const now = await loadOfferProgress(offerId);
      if (now.status !== "ok") return readFailure(now.status);
      // No row: the caller stopped being a party between the two reads, and
      // a caller who is not a party gets no versions.
      const progress = now.rows[0];
      rows = progress ? rows.map((v) => withShownConfirmations(v, progress)) : [];
    }
    return {
      ok: true,
      data: {
        offerId,
        versions: rows.map(projectTermsVersion),
        answerableVersion: answerableTerms(rows)?.version ?? null,
      },
    };
  },
);

const offerPair = bridgeConversationActionAs("company.offer-organization", {
  prepareId: "organization_offer.prepare",
  confirmId: "organization_offer.confirm",
  description:
    "YOUR active organization offers ITSELF as the supplier or subcontractor for ONE open need of another " +
    "organization (requestId from open_needs_list), with an optional short note and an optional first version of " +
    "the terms. Any company or agency organization you manage may offer; no agency role is required. The need " +
    "owner sees your organization's offer and answers it; nothing is agreed until they accept, and an accepted " +
    "offer is agreed in principle, never a contract. Offering the same need twice answers already_offered. " +
    "Refusals keep their stable word (demand_not_offerable, previously_declined, offer_limit_reached). " +
    DIRECTION,
});

const termsProposePair = bridgeConversationActionAs("company.propose-offer-terms", {
  prepareId: "organization_offer.terms_propose.prepare",
  confirmId: "organization_offer.terms_propose.confirm",
  description:
    "Proposes the NEXT version of the commercial terms of ONE offer (offerId from organization_offers_sent_list, " +
    "or an offer received on your own need): capacity, rate as written, start and end date, place, scope, conditions. " +
    "Either party may propose while the offer is open; the other side then agrees or proposes again. The terms are " +
    "shown to the other party of that offer only. Read the current versions first with organization_offer_terms_get.",
});

const progressGet = read(
  "organization_offer.progress.get",
  "Where one offer stands on the way to work",
  "Where ONE offer stands between agreement and the start of work, for either party: your side (supplier / " +
    "receiver), the offer's status, the latest terms version and whether each side confirmed it (both = agreed), " +
    "and whether the supplier named its crew (crewName, crewMemberCount). `missing` lists what still blocks the start (terms_not_agreed, " +
    "unit_not_named). The supplier also gets `crews`, its own crews it may name (for " +
    "organization_offer_crew_name_prepare); the client also gets `projects`, its own open projects the work could " +
    "start on (for organization_offer_start_work_prepare); `notRead` names a list that could not be read, which is not an empty one. No worker is named. Anyone who is not a party gets nothing.",
  z.object({ offerId: z.string().uuid() }).strict(),
  async ({ offerId }) => {
    const { loadOfferProgressAction } = await import("@/lib/company/team-offer-actions");
    const r = await loadOfferProgressAction({ offerId });
    if (r.status !== "ok") return readFailure(r.status === "needs_migration" ? "needs_migration" : "unavailable");
    const p = r.progress;
    return {
      ok: true,
      data: {
        offerId,
        yourSide: p.mySide,
        offerKind: p.offerKind,
        status: p.status,
        latestTermsVersion: p.latestVersion,
        supplierConfirmed: p.supplierConfirmed,
        receiverConfirmed: p.receiverConfirmed,
        agreed: p.agreed,
        crewNamed: p.unitNamed,
        crewName: p.unitNamed ? p.unitName : null,
        crewMemberCount: p.unitNamed ? p.unitMemberCount : null,
        missing: p.status === "assigned" ? [] : [...startWorkBlockers(p)],
        crews: r.crews.map((c) => ({ crewId: c.id, name: c.name, memberCount: c.memberCount })),
        projects: (r.projects ?? []).map((x) => ({ projectId: x.id, title: x.title })),
        ...(r.projects === null ? { notRead: ["projects"] } : {}),
      },
    };
  },
);

const withdrawPair = bridgeConversationActionAs("company.withdraw-team-offer", {
  prepareId: "organization_offer.withdraw.prepare",
  confirmId: "organization_offer.withdraw.confirm",
  description:
    "The SUPPLIER takes back ONE offer its organization made (offerId from organization_offers_sent_list), while it " +
    "is offered or accepted and work has not started. The organization whose need it is gets a notification. Only " +
    "someone who manages the offering organization may withdraw it.",
});

const termsConfirmPair = bridgeConversationActionAs("company.confirm-offer-terms", {
  prepareId: "organization_offer.terms_confirm.prepare",
  confirmId: "organization_offer.terms_confirm.confirm",
  description:
    "Either party confirms ONE version of an ACCEPTED offer's terms. Read the terms first with " +
    "organization_offer_terms_get, show that version to the person, and pass its number as `version`; if a newer one " +
    "exists the answer is terms_changed and nothing is confirmed. When both sides confirmed the same latest version " +
    "the terms are agreed. This is an agreement in the product, not a signed contract.",
});

const crewNamePair = bridgeConversationActionAs("company.name-offer-crew", {
  prepareId: "organization_offer.crew_name.prepare",
  confirmId: "organization_offer.crew_name.confirm",
  description:
    "The SUPPLIER names which of its own crews will do the work of one offer (crewId from " +
    "organization_offer_progress_get). Naming a different crew clears both sides' confirmations of the terms, so both " +
    "confirm again (confirmationsCleared).",
});

const startWorkPair = bridgeConversationActionAs("company.start-offer-work", {
  prepareId: "organization_offer.start_work.prepare",
  confirmId: "organization_offer.start_work.confirm",
  description:
    "The CLIENT starts the work of an accepted company offer: the supplier's named crew is put on ONE of the client's " +
    "own projects, in the active workspace, which must be the one the need belongs to. Pass `projectId` (from organization_offer_progress_get) for an existing project, or `projectTitle` " +
    "to create a new one; ask the person which. Refused with terms_not_agreed or unit_not_named until both sides " +
    "confirmed the terms and the crew is named. Needs the right to manage projects.",
});

/** The conversation id inside the route the canonical opener returns. */
export function threadIdFromRoute(route: string | null): string | null {
  const m = route?.match(/\/dashboard\/communication\/([0-9a-f-]{36})(?:[?#]|$)/i);
  return m ? m[1]! : null;
}

/**
 * The offer's negotiation thread (owner decision 2026-12-09, audit F6
 * REJECTED: the supplier must be able to ask, clarify, negotiate and revise
 * BEFORE the client accepts). The SAME opener the web button and the web chat
 * run (`openTeamOfferThreadForChat` → `team_offer_thread_party_v1` →
 * `evaluateTeamOfferContact`): only the two parties of an existing offer, and
 * only while it is live (offered / accepted / assigned). The thread is the
 * existing direct conversation, so `conversation_get` and `message_send_*`
 * then work on it with their own participant check and the shared §8.2 caps.
 * The counterpart's profile id never leaves the server.
 */
const threadOpen: CapabilityDescriptor = {
  id: "organization_offer.thread_open",
  kind: "execute",
  title: "Open the thread of one offer",
  description:
    "Opens (or reopens) the in-app conversation between the two parties of ONE offer made against a need " +
    "(offerId from organization_offers_sent_list, or an offer received on your own need), so the supplier and the " +
    "organization whose need it is can ask questions, clarify the need, negotiate the price and send a revised " +
    "offer. It works while the offer is offered, accepted or assigned - acceptance is the agreement stage, not " +
    "permission to talk. Only the two parties can open it; anyone else is refused. It sends no message and " +
    "discloses no contact details: it returns the conversationId. Like every in-app conversation, the thread " +
    "itself shows each party the other's account name. Read it with conversation_get and " +
    "write with message_send_draft / message_send_confirm (the normal sending limits apply). Opening the same " +
    "offer's thread twice returns the same conversation.",
  exposed: true,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ offerId: z.string().uuid() }).strict(),
  run: async (caller, input): Promise<ExecResult> => {
    const refused = await scopedCallerRefusal(caller);
    if (refused) return refused;
    const { offerId } = z.object({ offerId: z.string().uuid() }).strict().parse(input);
    const { openTeamOfferThreadForChat } = await import("@/lib/company/team-offer-conversation");
    const { route } = await openTeamOfferThreadForChat({ offerId, locale: caller.locale });
    const conversationId = threadIdFromRoute(route);
    if (!conversationId) {
      return {
        ok: false,
        code: "not_available",
        message:
          "This offer's thread cannot be opened for this account: the caller is not one of its two parties, the " +
          "offer is no longer live (withdrawn or declined), or a sending limit was reached. Nothing was changed.",
      };
    }
    return {
      ok: true,
      data: { offerId, conversationId, structuredDestination: `/dashboard/communication/${conversationId}?offer=${offerId}` },
    };
  },
};

export const ORGANIZATION_OFFER_CAPABILITIES: readonly CapabilityDescriptor[] = [
  openNeedsList,
  ...offerPair,
  sentOffersList,
  termsGet,
  ...termsProposePair,
  progressGet,
  ...withdrawPair,
  ...termsConfirmPair,
  ...crewNamePair,
  ...startWorkPair,
  threadOpen,
];
