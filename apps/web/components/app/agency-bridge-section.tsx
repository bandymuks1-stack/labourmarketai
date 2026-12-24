"use client";

import { useActionState, useEffect, useState } from "react";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { useDisplayedWorkspaceId } from "@/components/app/workspace/displayed-workspace-field";
import { useTranslations } from "next-intl";
import {
  ArrowUpRight,
  Check,
  Copy,
  Link2,
  MessageSquare,
  RefreshCw,
  Trash2,
  UserPlus,
} from "lucide-react";

import {
  isOpenNeedConnection,
  clientInviteRowState,
  deliveryByEmail,
  effectiveReviewStage,
  reviewStageTone,
  type AgencyConnectionsState,
  type BridgeInviteDelivery,
  type ClientInviteDeliveriesState,
  type OfferProgressState,
  type SharedRequestsState,
} from "@/lib/agency/bridge-model";
import {
  inviteClientAction,
  refreshClientInviteLinkAction,
  revokeConnectionAction,
  submitOfferAction,
  withdrawOfferAction,
  type BridgeActionState,
} from "@/lib/agency/bridge-actions";
import { openAgencyConnectionConversationAction } from "@/lib/agency/bridge-conversation";
import { TelemetryView } from "@/components/app/telemetry-view";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { DisplayedWorkspaceField } from "@/components/app/workspace/displayed-workspace-field";
import { ReservationNotice, useReservationLabels } from "@/components/app/project-assignment-manager";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";

/**
 * Agency side of the REAL two-subject bridge (issue #859). The staffing agency
 * invites a REAL client company, sees only the requests that client explicitly
 * shared, offers an active roster worker, and sees the DERIVED review stage —
 * but can NEVER act as the client. Renders only in the staffing_agency block.
 *
 * DELIVERY (2026-09-24). An invite used to end in a connection row nobody
 * could see. The invite action now also creates the invitation through the
 * ONE invitation primitive, and this section shows what actually happened:
 * the link (copy it), whether an e-mail went out (only when a provider
 * acknowledged it — `created` means "link ready, NOT e-mailed"), a fresh
 * link for a pending invitation, and — once the client accepted — the
 * conversation with the person who accepted.
 */
export interface AgencyBridgeLabels {
  readonly title: string;
  readonly subtitle: string;
  readonly gatedHeading: string;
  readonly gatedBody: string;
  readonly connectionsHeading: string;
  /** A connection made by the client choosing a candidate on an open need (no address). */
  readonly openNeedClient: string;
  readonly inviteEmailLabel: string;
  readonly inviteButton: string;
  readonly revokeButton: string;
  readonly noConnections: string;
  readonly sharedHeading: string;
  readonly noShared: string;
  readonly workerLabel: string;
  readonly noteLabel: string;
  readonly inviteLinkLabel: string;
  readonly workerPlaceholder: string;
  readonly offerButton: string;
  readonly noRoster: string;
  /** Link text beside `noRoster` — jumps to the roster section. */
  readonly goToRoster: string;
  /** Shown when an action rejected its input (e.g. a malformed client e-mail). */
  readonly invalidLabel: string;
  readonly progressHeading: string;
  readonly noOffers: string;
  readonly withdrawButton: string;
  readonly openScouting: string;
  readonly errorLabel: string;
  /** Too many offers in a short time, on one need or in 24 h. */
  readonly offerLimitLabel: string;
  /** The worker forbade this agency to propose them (OI-198). */
  readonly statusLabels: Record<string, string>;
  readonly stageLabels: Record<string, string>;
  // Delivery through the invitation primitive.
  readonly deliveryHeading: string;
  readonly deliveryCreated: string;
  readonly deliverySent: string;
  readonly deliveryFailed: string;
  readonly deliveryDuplicate: string;
  readonly deliveryRefused: string;
  readonly deliveryUnavailable: string;
  /** The fourth per-row state: delivered AND accepted by the client, whose
   *  confirmation of the connection on their partners door is now awaited. */
  readonly deliveryAccepted: string;
  /** The primitive's own word for an accepted invitation (network.sent.status). */
  readonly statusAccepted: string;
  readonly noInvitationYet: string;
  readonly getLink: string;
  readonly newLink: string;
  readonly messageButton: string;
  readonly copyLink: string;
  readonly copied: string;
  /** The primitive's own localized outcome words (network.invite.outcomes). */
  readonly outcomeLabels: Record<string, string>;
}

const IDLE: BridgeActionState = { status: "idle" };
const TONE: Record<ReturnType<typeof reviewStageTone>, string> = {
  muted: "border-ink-500 text-text-muted",
  info: "border-brand-blue/50 text-brand-blue",
  warning: "border-state-warning/50 text-state-warning",
  success: "border-state-success/50 text-state-success",
};

/** Every non-ok outcome an action can return — none may be silent. */
function failed(s: BridgeActionState): boolean {
  return (
    s.status === "error" ||
    s.status === "forbidden" ||
    s.status === "invalid" ||
    s.status === "not-found" ||
    s.status === "rate-limited" ||
    s.status === "worker-unavailable"
  );
}

export function AgencyBridgeSection({
  agencyCompanyId,
  connections,
  shared,
  sharedReadMessage,
  progress,
  roster,
  deliveries,
  labels,
  locale,
  workerOutcomeByOffer = {},
}: {
  /** The WORKER's answer to the booking an accepted offer proposed, as a
   *  display label (from the agency's bounded placement read). Where the
   *  booking did not go ahead it replaces the stale review stage — the
   *  client's own decision stays beside it as history. */
  workerOutcomeByOffer?: Readonly<Record<string, { label: string; closed: boolean }>>;
  agencyCompanyId: string;
  connections: AgencyConnectionsState;
  shared: SharedRequestsState;
  sharedReadMessage?: string | null;
  progress: OfferProgressState;
  roster: readonly { workerId: string; label: string }[];
  /** The agency's sent connection invitations (the primitive's rows), so a
   *  pending connection can show its real delivery state and offer a link. */
  deliveries: ClientInviteDeliveriesState;
  labels: AgencyBridgeLabels;
  locale: string;
}) {
  const workspaceId = useDisplayedWorkspaceId() ?? null;
  const tRecheck = useTranslations("candidatePipeline.recheck");
  const [inviteState, inviteAction, invitePending] = useActionState(inviteClientAction, IDLE);
  const [revokeState, revokeAction] = useActionState(revokeConnectionAction, IDLE);
  const [offerState, offerAction, offerPending] = useActionState(submitOfferAction, IDLE);
  const reservationLabels = useReservationLabels();
  // CAL-7: after an offer, whether the offered worker is already held on the
  // need's days. A need without dates says nothing (there is nothing to
  // compare); a clash or an unreadable calendar is named under that need.
  const offerReservation =
    offerState.status === "ok" &&
    offerState.reservation &&
    (offerState.reservation.verdict.state === "collides" ||
      (offerState.reservation.verdict.state === "unknown" &&
        offerState.reservation.verdict.gaps.some((g) => g.reason !== "undated_window")))
      ? offerState.reservation
      : null;
  const [withdrawState, withdrawAction] = useActionState(withdrawOfferAction, IDLE);
  const [linkState, linkAction, linkPending] = useActionState(refreshClientInviteLinkAction, IDLE);

  // The most recent delivery result (an invite OR a fresh link) — shown once,
  // with the link, until the next one replaces it.
  const [delivery, setDelivery] = useState<BridgeInviteDelivery | null>(null);
  useEffect(() => {
    if (inviteState.status === "ok" && inviteState.invite) setDelivery(inviteState.invite);
  }, [inviteState]);
  useEffect(() => {
    if (linkState.status === "ok" && linkState.invite) setDelivery(linkState.invite);
  }, [linkState]);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(link);
    } catch {
      /* clipboard unavailable — the link stays visible for manual copy */
    }
  }

  const gated =
    connections.kind === "needs-migration" ||
    shared.kind === "needs-migration" ||
    inviteState.status === "needs-migration" ||
    offerState.status === "needs-migration";

  const connRows = connections.kind === "ok" ? connections.rows : [];
  const sharedRows = shared.kind === "ok" ? shared.rows : [];
  const progressRows = progress.kind === "ok" ? progress.rows : [];
  const stageByWorker = new Map(progressRows.map((p) => [`${p.requestId}:${p.workerId}`, p]));
  // Each progress row names WHO was offered for WHICH need — several offers
  // to the same client must never read as one (owner 2026-10-12 §4).
  const workerLabel = new Map(roster.map((w) => [w.workerId, w.label]));
  const needTitle = new Map(sharedRows.map((s) => [s.requestId, s.title]));
  // UNKNOWN is not "no invitation": only an ok read says whether a pending
  // connection has an invitation behind it.
  //
  // SCOPE: PER INVITER. `deliveries` is the primitive's sent list pinned to
  // the signed-in person (`listMySentInvitations`: inviter_profile_id = me),
  // so an invitation a colleague of the same agency sent is NOT in it: for
  // that row this section reads "no invitation link yet" and "Get link"
  // mints one more invitation, under this inviter. That is the primitive's
  // idempotency key (inviter + address + type), not a bridge choice;
  // widening the read to the organization is the primitive's decision.
  const liveInvitations =
    deliveries.kind === "ok" ? deliveryByEmail(deliveries.rows) : null;

  // TIME_TO_EXTERNAL_HUMAN_RESPONSE for the agency: another person acted on
  // what the agency did - a client accepted the connection, shared a request
  // or decided on a candidate - and the agency is looking at it now. Emitted
  // once per tab session (TelemetryView dedup), no ids.
  const humanResponseVisible =
    connRows.some((c) => c.status === "active") ||
    sharedRows.length > 0 ||
    progressRows.some((p) => p.offerStatus === "accepted" || p.offerStatus === "declined");

  const deliveryHint = (d: BridgeInviteDelivery): string => {
    switch (d.outcome) {
      case "created":
        return labels.deliveryCreated;
      case "sent":
        return labels.deliverySent;
      case "delivery_failed":
        return labels.deliveryFailed;
      case "duplicate_pending":
        return labels.deliveryDuplicate;
      case "refused":
        return labels.deliveryRefused;
      default:
        return labels.deliveryUnavailable;
    }
  };
  const deliveryOutcomeLabel = (d: BridgeInviteDelivery): string | null => {
    if (d.outcome === "unavailable") return null;
    const key = d.outcome === "refused" ? (d.reason ?? "error") : d.outcome;
    return labels.outcomeLabels[key] ?? labels.outcomeLabels.error ?? null;
  };

  return (
    <section className="card-border flex flex-col gap-4 p-5" data-testid="agency-bridge-section">
      {humanResponseVisible ? (
        <TelemetryView
          event={FUNNEL_EVENTS.firstRealResult}
          metadata={{ surface: "agency_bridge", step: "human", role_context: "agency" }}
        />
      ) : null}
      <header className="flex flex-col gap-1">
        <h2 className="inline-flex items-center gap-2 font-display text-lg font-semibold text-text-primary">
          <Link2 className="h-4 w-4 text-brand-blue" aria-hidden />
          {labels.title}
        </h2>
        <p className="text-sm text-text-secondary">{labels.subtitle}</p>
      </header>

      {gated ? (
        <div className="rounded-md border border-state-warning bg-state-warning/10 p-3" data-testid="agency-bridge-gated">
          <p className="font-mono text-meta uppercase tracking-label text-state-warning">{labels.gatedHeading}</p>
          <p className="mt-1 text-xs text-text-secondary">{labels.gatedBody}</p>
        </div>
      ) : (
        <>
          {/* Connections + invite */}
          <div className="flex flex-col gap-2" data-testid="agency-bridge-connections">
            <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{labels.connectionsHeading}</h3>
            {connRows.length === 0 ? (
              <p className="text-xs text-text-muted">{labels.noConnections}</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {connRows.map((c) => {
                  const invitation = liveInvitations?.get(c.invitedEmail.toLowerCase()) ?? null;
                  const rowState = clientInviteRowState(invitation);
                  return (
                    <li key={c.id} className="flex flex-col gap-1.5 rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2" data-testid="agency-bridge-connection-row">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm text-text-primary">
                          {isOpenNeedConnection(c.invitedEmail) ? labels.openNeedClient : c.invitedEmail}
                        </span>
                        <span className="shrink-0 rounded-full border border-ink-500 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted">
                          {labels.statusLabels[c.status] ?? c.status}
                        </span>
                        {c.status === "active" && (
                          // The conversation with the person who accepted —
                          // the action re-verifies the active connection and
                          // the caller's side server-side before opening.
                          <form action={openAgencyConnectionConversationAction} className="shrink-0">
                            <DisplayedWorkspaceField />
                            <input type="hidden" name="connectionId" value={c.id} />
                            <input type="hidden" name="locale" value={locale} />
                            <Button type="submit" variant="secondary" size="sm" className="min-h-11" data-testid={`agency-bridge-message-${c.id}`}>
                              <MessageSquare className="h-3.5 w-3.5" aria-hidden /> {labels.messageButton}
                            </Button>
                          </form>
                        )}
                        {(c.status === "pending" || c.status === "active") && (
                          <form action={revokeAction} className="shrink-0">
                            <input type="hidden" name="connectionId" value={c.id} />
                            <Button type="submit" variant="secondary" size="sm" className="min-h-11 min-w-11 text-text-muted hover:border-state-danger hover:text-state-danger"
                              title={labels.revokeButton} aria-label={labels.revokeButton}>
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            </Button>
                          </form>
                        )}
                      </div>
                      {/* A PENDING connection is only real once the invitation
                          reached the person. Four states from the primitive's
                          own row (an unknown read shows nothing):
                            accepted — delivered and accepted; the client's
                                       confirmation of the connection is what
                                       is awaited, so NO link control;
                            created / sent / delivery_failed — a pending
                                       invitation's delivery state + a fresh link;
                            none     — no live invitation: mint one. */}
                      {c.status === "pending" && liveInvitations !== null && (
                        <div className="flex flex-wrap items-center gap-2" data-testid="agency-bridge-delivery-row"
                          data-delivery={rowState}>
                          {rowState === "accepted" ? (
                            <>
                              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                                {labels.statusAccepted}
                              </span>
                              <span className="text-xs text-text-muted">{labels.deliveryAccepted}</span>
                            </>
                          ) : invitation ? (
                            <>
                              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                                {labels.outcomeLabels[rowState]}
                              </span>
                              <form action={linkAction} className="shrink-0">
                                <input type="hidden" name="invitationId" value={invitation.invitationId} />
                                <input type="hidden" name="email" value={c.invitedEmail} />
                                <input type="hidden" name="locale" value={locale} />
                                <Button type="submit" variant="secondary" size="sm" className="min-h-11" disabled={linkPending} data-testid={`agency-bridge-new-link-${c.id}`}>
                                  <RefreshCw className="h-3 w-3" aria-hidden /> {labels.newLink}
                                </Button>
                              </form>
                            </>
                          ) : (
                            <>
                              <span className="text-xs text-text-muted">{labels.noInvitationYet}</span>
                              {/* ONLY when no pending or accepted invitation
                                  exists for this address (from this inviter).
                                  Idempotent: the connection RPC reuses the
                                  row; only the invitation is new. */}
                              <form action={inviteAction} className="shrink-0">
                                <input type="hidden" name="agencyCompanyId" value={agencyCompanyId} />
                                <input type="hidden" name="email" value={c.invitedEmail} />
                                <input type="hidden" name="locale" value={locale} />
                                <Button type="submit" variant="secondary" size="sm" className="min-h-11" disabled={invitePending} data-testid={`agency-bridge-get-link-${c.id}`}>
                                  <Link2 className="h-3 w-3" aria-hidden /> {labels.getLink}
                                </Button>
                              </form>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <form id="invite-client" action={inviteAction} className="flex scroll-mt-20 flex-col gap-2 sm:flex-row sm:items-end" data-testid="agency-bridge-invite-form">
              <input type="hidden" name="agencyCompanyId" value={agencyCompanyId} />
              <input type="hidden" name="locale" value={locale} />
              <label className="flex min-w-48 flex-1 flex-col gap-1">
                <span className="text-xs font-medium text-text-secondary">{labels.inviteEmailLabel}</span>
                <Input type="email" name="email" required maxLength={254} />
              </label>
              <Button type="submit" variant="primary" size="sm" className="min-h-11" disabled={invitePending} data-testid="agency-bridge-invite-submit">
                <UserPlus className="h-4 w-4" aria-hidden /> {labels.inviteButton}
              </Button>
            </form>
            {/* WHAT HAPPENED to the invitation: the primitive's own outcome
                word, what to do about it, and the link when one was minted.
                `created` is stated as "link ready", never as "sent". */}
            {delivery && (
              <div className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/40 p-3"
                data-testid="agency-bridge-delivery" data-outcome={delivery.outcome}>
                <p className="font-mono text-meta uppercase tracking-label text-text-muted">{labels.deliveryHeading}</p>
                <p className="text-xs text-text-secondary">
                  <span className="text-text-primary">{delivery.email}</span>
                  {deliveryOutcomeLabel(delivery) ? ` · ${deliveryOutcomeLabel(delivery)}` : null}
                </p>
                <p className="text-xs text-text-secondary">{deliveryHint(delivery)}</p>
                {delivery.inviteLink && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input readOnly value={delivery.inviteLink} data-testid="agency-bridge-invite-link"
                      aria-label={labels.inviteLinkLabel}
                      onFocus={(e) => e.currentTarget.select()}
                      className="min-w-0 flex-1 font-mono text-meta" />
                    <Button type="button" variant="secondary" size="sm" className="min-h-11" onClick={() => copyLink(delivery.inviteLink as string)} data-testid="agency-bridge-copy-link">
                      {copiedLink === delivery.inviteLink ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
                      {copiedLink === delivery.inviteLink ? labels.copied : labels.copyLink}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Shared requests + offer form */}
          <div id="shared-requests-awaiting-offer" className="flex scroll-mt-20 flex-col gap-2" data-testid="agency-bridge-shared">
            <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{labels.sharedHeading}</h3>
            {sharedReadMessage ? (
              <p role="status" className="text-xs text-text-muted">{sharedReadMessage}</p>
            ) : sharedRows.length === 0 ? (
              <p className="text-xs text-text-muted">{labels.noShared}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {sharedRows.map((s) => (
                  <li key={s.shareId} className="card-border flex flex-col gap-2 p-3" data-testid="agency-bridge-shared-row">
                    <a
                      href={keepWorkspaceParam(`/${locale}/dashboard/company/scouting?request=${s.requestId}`, workspaceId)}
                      className="inline-flex min-h-11 w-fit max-w-full items-center truncate text-sm font-semibold text-text-primary underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                      data-testid="agency-bridge-shared-open"
                    >
                      {s.title}
                    </a>
                    {roster.length === 0 ? (
                      <p className="text-xs text-text-muted">
                        {labels.noRoster}{" "}
                        {/* The roster lives on the people page — "#company-team"
                            alone pointed at an anchor this page does not have. */}
                        <a href={`/${locale}/dashboard/company/people#company-team`} className="text-brand-blue hover:underline" data-testid="agency-bridge-no-roster-link">
                          {labels.goToRoster} →
                        </a>
                      </p>
                    ) : (
                      <form action={offerAction} className="flex flex-col gap-2 sm:flex-row sm:items-end" data-testid="agency-bridge-offer-form">
                        <input type="hidden" name="shareId" value={s.shareId} />
                        <label className="flex min-w-44 flex-1 flex-col gap-1">
                          <span className="text-xs font-medium text-text-secondary">{labels.workerLabel}</span>
                          <Select name="workerId" required defaultValue="">
                            <option value="" disabled>{labels.workerPlaceholder}</option>
                            {roster.map((w) => (
                              <option key={w.workerId} value={w.workerId}>{w.label}</option>
                            ))}
                          </Select>
                        </label>
                        <Input type="text" name="note" maxLength={500} placeholder=""
                          aria-label={labels.noteLabel}
                          className="min-w-40 flex-1" />
                        <Button type="submit" variant="primary" size="sm" className="min-h-11" disabled={offerPending} data-testid="agency-bridge-offer-submit">
                          {labels.offerButton}
                        </Button>
                      </form>
                    )}
                    {offerReservation?.shareId === s.shareId ? (
                      <ReservationNotice verdict={offerReservation.verdict} labels={reservationLabels} />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Offer progress (derived review stage) */}
          <div className="flex flex-col gap-2" data-testid="agency-bridge-progress">
            <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{labels.progressHeading}</h3>
            {progressRows.length === 0 ? (
              <p className="text-xs text-text-muted">{labels.noOffers}</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {progressRows.map((p) => {
                  void stageByWorker;
                  const stage = effectiveReviewStage(p.offerStatus, p.reviewStage);
                  return (
                    <li key={p.offerId} className="flex flex-wrap items-center gap-2 rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2" data-testid="agency-bridge-progress-row" data-stage={stage}>
                      {workerOutcomeByOffer[p.offerId]?.closed ? (
                        <span
                          className="shrink-0 rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted"
                          data-testid="agency-bridge-worker-outcome"
                        >
                          {workerOutcomeByOffer[p.offerId].label}
                        </span>
                      ) : (
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${TONE[reviewStageTone(stage)]}`}>
                        {labels.stageLabels[stage] ?? stage}
                      </span>
                      )}
                      <span className="min-w-0 text-sm text-text-primary" data-testid="agency-bridge-progress-who">
                        {p.workerId && workerLabel.has(p.workerId) ? (
                        <a
                          href={`/${locale}/dashboard/people/${p.workerId}`}
                          className="inline-flex min-h-11 items-center underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                        >
                          {workerLabel.get(p.workerId)}
                        </a>
                      ) : (
                        "—"
                      )}
                        {needTitle.get(p.requestId) ? (
                          <span className="text-text-muted"> · {needTitle.get(p.requestId)}</span>
                        ) : null}
                      </span>
                      {/* The CLIENT's explicit decision on this candidate
                          (migration 20260903101000): accepted → a booking was
                          proposed to the worker; declined → closed. Shown
                          beside the derived review stage, never instead of it. */}
                      {p.offerStatus === "accepted" || p.offerStatus === "declined" ? (
                        <span
                          className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${
                            p.offerStatus === "accepted"
                              ? "border-state-success/40 bg-state-success/10 text-text-primary"
                              : "border-ink-500 bg-ink-800 text-text-muted"
                          }`}
                          data-testid={`agency-bridge-decision-${p.offerStatus}`}
                        >
                          {labels.stageLabels[`decision_${p.offerStatus}`] ?? p.offerStatus}
                        </span>
                      ) : null}
                      <a href={`/${locale}/dashboard/company/scouting?request=${p.requestId}`}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-brand-blue hover:underline">
                        {labels.openScouting} <ArrowUpRight className="h-3 w-3" aria-hidden />
                      </a>
                      {p.offerStatus === "offered" && (
                        <form action={withdrawAction} className="ml-auto shrink-0">
                          <input type="hidden" name="offerId" value={p.offerId} />
                          <Button type="submit" variant="secondary" size="sm" className="min-h-11 min-w-11 text-text-muted hover:border-state-danger hover:text-state-danger"
                            title={labels.withdrawButton} aria-label={labels.withdrawButton}>
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          </Button>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {/* Every non-ok outcome the actions can return is surfaced — an
              invalid client e-mail or a vanished share used to produce no
              feedback at all, and a failed revoke / withdraw / link refresh
              was discarded outright (its action state was never read). */}
          {[inviteState, offerState, revokeState, withdrawState, linkState].some(failed) && (
            <p className="text-xs text-state-danger" role="alert" data-testid="agency-bridge-error">
              {[inviteState, offerState, revokeState, withdrawState, linkState].some((s) => s.status === "invalid")
                ? labels.invalidLabel
                : offerState.status === "rate-limited"
                  ? labels.offerLimitLabel
                  : offerState.status === "worker-unavailable"
                    ? // The worker withdrew from this need (20261210091000).
                      tRecheck("notAvailable")
                    : labels.errorLabel}
            </p>
          )}
        </>
      )}
    </section>
  );
}
