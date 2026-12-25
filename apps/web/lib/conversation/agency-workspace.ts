"use server";

import "server-only";

import { getTranslations } from "next-intl/server";

import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { getAccessibleCompanyById } from "@/lib/company/company-setup";
import { readActsAsAgency } from "@/lib/company/agency-capability-read";
import { listActiveCompanyWorkers } from "@/lib/company/company-workers";
import {
  listAgencyConnections,
  listAgencyOfferProgress,
  listSharedRequestsForAgency,
} from "@/lib/agency/bridge-read";
import { listAgencyPlacements } from "@/lib/agency/delegation-read";

import {
  AGENCY_CHAT_HUB_PATH,
  AGENCY_CHAT_LIST_LIMIT,
  type AgencyBridgeChatResult,
  type AgencyChatProgressRow,
  type AgencyChatRosterWorker,
  type AgencyChatSharedRequest,
} from "@/lib/conversation/agency-workspace-contract";

/**
 * Agency chat-workspace READ adapter (real recruiter pilot, 2026-09-04).
 *
 * ─── WHY THIS FILE EXISTS ───────────────────────────────────────────────────
 * The first real recruiter typed "noriu pakviesti klientą" and the chat had
 * nothing to say: the agency bridge (connections, shared requests, roster,
 * offer progress) existed only as a dashboard section. Chat-first doctrine
 * makes the sentence the entry point, so the chat needs the SAME rows the
 * section renders — read through the SAME canonical adapters, never a second
 * projection.
 *
 * Deliberately the thinnest thing that can be: the employer resolver (M-P0-3,
 * membership-validated — the same one every employer write uses), the
 * creator-or-governing-member company read, and the three bridge reads +
 * the roster read the company page already performs. No ranking, no
 * filtering beyond a display cap, no write.
 *
 * ─── WHAT IT MAY NEVER DO ───────────────────────────────────────────────────
 * No PII beyond what the bridge section itself shows the same caller (client
 * invitation e-mails and roster labels are already on that page under RLS).
 * Every degraded state is a named kind, never an empty list pretending to be
 * "no data".
 */
export async function loadAgencyBridgeForChat(): Promise<AgencyBridgeChatResult> {
  const company = await requireEmployerCompany();
  if (!company.ok) return { kind: "no-company" };
  // The hub chip is NOT bound to the active organization (PR #4014 round
  // 13): the shared requests, offer progress and placements below are read
  // for the ACCOUNT (every agency it runs), so naming the active one would
  // claim a scope the answer was not read in.
  const hubHref = AGENCY_CHAT_HUB_PATH;
  // A READ (the chat's bridge summary): the manager the resolver accepted
  // may read it; the owner/admin-only read answered them "no company".
  const companyRead = await getAccessibleCompanyById(company.companyId);
  if (companyRead.kind === "needs-migration") return { kind: "needs-migration", hubHref };
  if (companyRead.kind !== "ok" || !companyRead.row) return { kind: "no-company" };
  // The ONE agency rule (lib/company/agency-capability): type OR declared role.
  if (!(await readActsAsAgency(companyRead.row.companyType, company.organizationId))) {
    return { kind: "not-agency", hubHref };
  }
  const agencyCompanyId = companyRead.row.id;

  const [connections, shared, progress, roster, tBridge, tChat, placements, tLifecycle] = await Promise.all([
    listAgencyConnections(agencyCompanyId),
    listSharedRequestsForAgency(),
    listAgencyOfferProgress(),
    listActiveCompanyWorkers(agencyCompanyId),
    getTranslations("agencyBridge"),
    // P2 object language (L1): a person or a need the rows cannot name is
    // said in ordinary words, never as a raw id fragment.
    getTranslations("conversation.chat"),
    // THE PLACEMENT'S OWN OUTCOME (production chat walk 2026-09-29): the
    // progress list said "Pasiūlyta · Klientas priėmė" for a placement the
    // worker had DECLINED and "Rezervacija priimta" for one that had ENDED —
    // the partners page already showed both. Same read (lifecycle only).
    listAgencyPlacements(),
    getTranslations("agencyDelegation.lifecycle"),
  ]);
  const outcomeByOffer = new Map<string, string>();
  if (placements.kind === "ok") {
    for (const pl of placements.rows) {
      const label =
        pl.engagementStatus === "ended" || pl.engagementEndedAt
          ? tLifecycle("engagementEnded")
          : pl.assignmentEndedAt
            ? tLifecycle("assignmentEnded")
            : pl.bookingStatus === "declined"
              ? tLifecycle("workerDeclined")
              : pl.bookingStatus === "withdrawn"
                ? tLifecycle("booking_withdrawn")
                : pl.bookingStatus === "expired"
                  ? tLifecycle("booking_expired")
                  : pl.assignmentStatus === "active"
                    ? tLifecycle("assigned")
                    : pl.bookingStatus === "accepted"
                      ? tLifecycle("workerAccepted")
                      : null;
      if (label) outcomeByOffer.set(pl.offerId, label);
    }
  }

  if (
    connections.kind === "needs-migration" ||
    shared.kind === "needs-migration" ||
    progress.kind === "needs-migration" ||
    roster.kind === "needs-migration"
  ) {
    return { kind: "needs-migration", hubHref };
  }
  if (connections.kind !== "ok" || shared.kind !== "ok" || progress.kind !== "ok" || roster.kind !== "ok") {
    return { kind: "error", hubHref };
  }

  const rosterRows: AgencyChatRosterWorker[] = roster.rows
    .filter((w) => w.status === "active")
    .map((w) => ({
      workerId: w.workerId,
      label: w.displayName ?? (w.email ? w.email.split("@")[0] : tChat("unnamedPerson")),
    }));
  const rosterLabel = new Map(rosterRows.map((w) => [w.workerId, w.label]));

  // `SharedRequestRow.status` is the REQUEST's lifecycle status (submitted /
  // in_review / needs_followup / closed) — the share and the connection are
  // already filtered to `active` inside the RPC. Filtering here on
  // `status === "active"` (a value a request never has) hid EVERY shared
  // need from the chat: found on production 2026-09-04 when a client had
  // shared a submitted request and "pasiūlyk kandidatą" answered "no client
  // shared a need yet". A closed request is the one thing not to propose on.
  const sharedRows: AgencyChatSharedRequest[] = shared.rows
    .filter((s) => s.status !== "closed")
    .slice(0, AGENCY_CHAT_LIST_LIMIT)
    .map((s) => ({ shareId: s.shareId, requestId: s.requestId, title: s.title }));
  const titleByRequest = new Map(shared.rows.map((s) => [s.requestId, s.title]));

  const stage = (slug: string) => (tBridge.has(`stage.${slug}` as never) ? tBridge(`stage.${slug}` as never) : slug);
  const progressRows: AgencyChatProgressRow[] = progress.rows.slice(0, AGENCY_CHAT_LIST_LIMIT).map((p) => ({
    offerId: p.offerId,
    requestId: p.requestId,
    title: titleByRequest.get(p.requestId) ?? tChat("unnamedNeed"),
    workerLabel: (p.workerId ? rosterLabel.get(p.workerId) : null) ?? tChat("unnamedPerson"),
    stageLabel: stage(p.reviewStage),
    decisionLabel:
      p.offerStatus === "accepted" || p.offerStatus === "declined"
        ? [stage(`decision_${p.offerStatus}`), outcomeByOffer.get(p.offerId)].filter(Boolean).join(" · ")
        : null,
    offerStatus: p.offerStatus,
  }));

  return {
    kind: "ok",
    hubHref,
    agencyCompanyId,
    connections: connections.rows
      .slice(0, AGENCY_CHAT_LIST_LIMIT)
      .map((c) => ({ id: c.id, invitedEmail: c.invitedEmail, status: c.status })),
    shared: sharedRows,
    roster: rosterRows,
    progress: progressRows,
  };
}
