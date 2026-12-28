"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { REVIEW_NOTICE_VERSION, showsStaffReviewNotice } from "@/lib/operations/auto-review-model";
import { StaffReviewNotice } from "@/components/app/staff-review-notice";
import { useRouter } from "@/lib/i18n/navigation";
import { Check, Copy } from "lucide-react";

import {
  acceptInvitationByIdAction,
  declineInvitationByIdAction,
  resendInvitationAction,
  revokeInvitationAction,
} from "@/lib/invitations/actions";
import type {
  IncomingInvitationRow,
  SentInvitationRow,
} from "@/lib/invitations/network";
import { formatUtcDate } from "@/lib/time/display";
import {
  answeredBySamePartner,
  focusedInvitationGoneNoteShown,
  incomingRowRevived,
} from "@/lib/invitations/model";
// The ONE list that says "this happened and it was a placement, not a job".
import { PRACTICE_RELATIONSHIPS } from "@/lib/player-card/work-history-model";

/**
 * Sent-invitation manager + incoming-invitation cards (core-network area B).
 * Every state shown is the REAL stored state; resend rotates the token and
 * shows the fresh link once; revoke kills the link immediately.
 */

export function SentInvitationList({
  items,
  locale,
}: {
  items: SentInvitationRow[];
  locale: string;
}) {
  const t = useTranslations("network.sent");
  const tTypes = useTranslations("network.invite.types");
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [freshLinks, setFreshLinks] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function onRevoke(id: string) {
    setBusyId(id);
    setNotice(null);
    try {
      const r = await revokeInvitationAction({ invitationId: id, locale });
      setNotice(r.status === "ok" ? t(`notices.${r.outcome}`) : t("notices.error"));
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function onResend(row: SentInvitationRow) {
    setBusyId(row.id);
    setNotice(null);
    try {
      const r = await resendInvitationAction({
        invitationId: row.id,
        email: row.invitedEmail ?? "",
        locale,
        // A resend keeps the invitation's stored RECIPIENT language.
        recipientLocale: row.recipientLocale,
        invitationType: row.invitationType,
        personalMessage: row.personalMessage,
      });
      if (r.status === "ok" && r.inviteLink) {
        setFreshLinks((m) => ({ ...m, [row.id]: r.inviteLink as string }));
      }
      setNotice(r.status === "ok" ? t(`notices.${r.outcome}`) : t("notices.error"));
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(link);
      setTimeout(() => setCopied(null), 2500);
    } catch {
      /* clipboard unavailable — link stays visible */
    }
  }

  if (items.length === 0) {
    return (
      <p className="text-xs text-text-muted" data-testid="sent-invitations-empty">
        {t("empty")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {notice && (
        <p role="status" className="text-xs text-text-secondary" data-testid="sent-invitations-notice">
          {notice}
        </p>
      )}
      <ul className="flex flex-col gap-2" data-testid="sent-invitations">
        {items.map((row) => (
          <li
            key={row.id}
            className="flex flex-col gap-1.5 rounded-md border border-ink-600 bg-ink-800/30 px-3 py-2"
            data-testid={`sent-invitation-${row.id}`}
          >
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 break-all font-medium text-text-primary">
                {row.invitedName ? `${row.invitedName} · ` : ""}
                {row.invitedEmail ??
                  (row.campaignLabel
                    ? row.campaignLabel
                    : row.maxUses > 1
                      ? t("campaignLink")
                      : t("openLink"))}
              </span>
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                {tTypes(row.invitationType)}
              </span>
            </div>
            {/* INVITER STATUS — only what is evidenced: seats, opens counted
                by the landing, joins from the acceptance ledger. Never a
                score, never a name of who opened. */}
            {(row.maxUses > 1 || row.openCount > 0 || row.acceptedCount > 0 || row.declinedCount > 0) && (
              <div
                className="flex flex-wrap items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted"
                data-testid={`sent-invitation-funnel-${row.id}`}
              >
                {row.maxUses > 1 && (
                  <span>{t("seats", { used: row.useCount, max: row.maxUses })}</span>
                )}
                <span>{t("opened", { count: row.openCount })}</span>
                <span className={row.acceptedCount > 0 ? "text-state-success" : ""}>
                  {t("joined", { count: row.acceptedCount })}
                </span>
                {row.declinedCount > 0 && (
                  <span>{t("declinedCount", { count: row.declinedCount })}</span>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 font-mono text-meta uppercase tracking-label">
              <span
                className={
                  row.status === "accepted"
                    ? "text-state-success"
                    : row.status === "pending"
                      ? "text-brand-blue"
                      : "text-text-muted"
                }
                data-testid={`sent-invitation-status-${row.id}`}
              >
                {t(`status.${row.status}`)}
              </span>
              {row.status === "pending" && (
                <span
                  className={
                    row.deliveryStatus === "sent"
                      ? "text-state-success"
                      : row.deliveryStatus === "delivery_failed"
                        ? "text-state-danger"
                        : "text-text-muted"
                  }
                  data-testid={`sent-invitation-delivery-${row.id}`}
                >
                  {t(`delivery.${row.deliveryStatus}`)}
                </span>
              )}
              <span className="text-text-muted">
                {formatUtcDate(row.createdAt, locale)}
              </span>
            </div>
            {row.status === "pending" && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onResend(row)}
                  disabled={busyId === row.id}
                  data-testid={`sent-invitation-resend-${row.id}`}
                  // Nothing was ever e-mailed: the button does not "send again",
                  // it issues a NEW link and kills the one already handed over.
                  title={row.deliveryStatus === "sent" ? undefined : t("newLinkHint")}
                  className="inline-flex items-center rounded border border-ink-500 px-2 py-1 text-meta text-text-secondary hover:border-brand-blue hover:text-text-primary disabled:opacity-50"
                >
                  {row.deliveryStatus === "sent" ? t("resend") : t("newLink")}
                </button>
                <button
                  type="button"
                  onClick={() => onRevoke(row.id)}
                  disabled={busyId === row.id}
                  data-testid={`sent-invitation-revoke-${row.id}`}
                  className="inline-flex items-center rounded border border-state-danger/40 px-2 py-1 text-meta text-state-danger hover:border-state-danger disabled:opacity-50"
                >
                  {t("revoke")}
                </button>
                {freshLinks[row.id] && (
                  <button
                    type="button"
                    onClick={() => copyLink(freshLinks[row.id])}
                    data-testid={`sent-invitation-copy-${row.id}`}
                    className="inline-flex items-center gap-1 rounded border border-ink-500 px-2 py-1 text-meta text-text-secondary hover:border-brand-blue hover:text-text-primary"
                  >
                    {copied === freshLinks[row.id] ? (
                      <Check className="h-3 w-3" aria-hidden />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden />
                    )}
                    {copied === freshLinks[row.id] ? t("copied") : t("copyNewLink")}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** THE shared predicate (owner decision 1): the same rule the invite page uses. */
function rowShowsReviewNotice(row: IncomingInvitationRow): boolean {
  return showsStaffReviewNotice({
    invitationType: row.invitationType,
    relationshipSlug: row.relationshipSlug,
    organizationName: row.organizationName,
  });
}

export function IncomingInvitationList({
  items,
  locale,
  focusedId = null,
  focusedGone = false,
  focusedUnread = false,
  emptyLabel,
}: {
  items: IncomingInvitationRow[];
  locale: string;
  /** The invitation the URL opened the list on (`invitation=`), if any. */
  focusedId?: string | null;
  /** The server no longer lists that invitation (review round 21). */
  focusedGone?: boolean;
  /** The list was full and that invitation's own read did not answer
   *  (review round 28): the read-failed note, never silence. */
  focusedUnread?: boolean;
  /** Only the destination that has checked every invitation source can declare it empty. */
  emptyLabel?: string;
}) {
  const t = useTranslations("network.incoming");
  const tTypes = useTranslations("network.invite.types");
  const tPage = useTranslations("network.invitePage");
  // The ONE localized relationship vocabulary — the words the CV also prints.
  const tRelationships = useTranslations("relationshipTypes");
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Partner -> the referral accepted on this page a moment ago (before the
  // refreshed read marks its siblings `sameSourceAccepted`).
  const [acceptedSources, setAcceptedSources] = useState<ReadonlyMap<string, string>>(new Map());
  // Rows answered on this page: the refreshed focused URL no longer lists
  // such a row, and its success notice - not "not found" - says why
  // (review round 27).
  const [answeredIds, setAnsweredIds] = useState<ReadonlySet<string>>(new Set());

  async function onAccept(row: IncomingInvitationRow) {
    const id = row.id;
    setBusyId(id);
    setNotice(null);
    try {
      const r = await acceptInvitationByIdAction({
        invitationId: id,
        locale,
        // The person accepts THIS row here: a revived referral may be accepted.
        allowRevival: true,
        noticeSurface: "network",
        // Only when this row showed the review sentence (rendered below).
        reviewNotice: rowShowsReviewNotice(row) ? REVIEW_NOTICE_VERSION : null,
      });
      setNotice(
        r.status === "ok" ? t(`notices.${r.outcome}`) : t("notices.error"),
      );
      if (r.status === "ok") setAnsweredIds((s) => new Set(s).add(id));
      const slug = row.externalSourceSlug;
      if (r.status === "ok" && slug && (r.outcome === "accepted" || r.outcome === "already_accepted")) {
        setAcceptedSources((m) => new Map(m).set(slug, id));
      }
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  // A REVIVED row (review round 19) has no link on this list: it is declined
  // here, by id, under the same database rule that lets it be accepted.
  async function onDecline(row: IncomingInvitationRow) {
    setBusyId(row.id);
    setNotice(null);
    try {
      const r = await declineInvitationByIdAction({ invitationId: row.id, locale });
      setNotice(r.status === "ok" ? t(`notices.${r.outcome}`) : t("notices.error"));
      if (r.status === "ok") setAnsweredIds((s) => new Set(s).add(row.id));
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  const goneNote = focusedInvitationGoneNoteShown(focusedGone, focusedId, answeredIds);
  const unreadNote = focusedUnread && Boolean(focusedId) && !goneNote;
  if (items.length === 0 && !notice && !goneNote && !unreadNote) {
    return emptyLabel ? <p role="status" className="text-sm text-text-secondary">{emptyLabel}</p> : null;
  }

  return (
    <div className="flex flex-col gap-2">
      {goneNote && (
        <p role="status" className="text-sm text-text-secondary" data-testid="network-invitation-gone">
          {t("notices.not_found")}
        </p>
      )}
      {unreadNote && (
        <p role="status" className="text-sm text-text-secondary" data-testid="network-invitation-unread">
          {t("notices.error")}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-text-secondary" data-testid="incoming-invitations-notice">
          {notice}
        </p>
      )}
      {items.length > 0 && (
      <ul className="flex flex-col gap-2" data-testid="incoming-invitations">
        {items.map((row) => (
          <li
            key={row.id}
            id={`incoming-invitation-${row.id}`}
            className="flex scroll-mt-20 flex-col gap-1.5 rounded-md border border-brand-blue/40 bg-brand-blue/5 px-3 py-2"
            data-testid={`incoming-invitation-${row.id}`}
          >
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium text-text-primary">
                {tTypes(row.invitationType)}
              </span>
              {(row.organizationName ?? row.projectTitle) && (
                <span className="text-text-secondary">
                  {row.organizationName ?? row.projectTitle}
                </span>
              )}
              {row.inviterName && (
                <span className="text-meta text-text-muted">
                  {t("from", { name: row.inviterName })}
                </span>
              )}
            </div>
            {/* WHAT YOU ARE ABOUT TO BECOME. Accepting creates a real,
                attributable relationship, and the type alone ("Join my
                company") does not say whether that is employment or a
                placement. Resolved through the shared `relationshipTypes`
                catalogue so no slug reaches the reader. Absent on invitations
                created before 20260827200000, which is exactly when the
                historical default applies. */}
            {row.relationshipSlug && (
              <p
                className="text-xs text-text-secondary"
                data-testid={`incoming-invitation-relationship-${row.id}`}
              >
                {tPage("capacity", {
                  capacity: tRelationships(row.relationshipSlug),
                })}
                {(PRACTICE_RELATIONSHIPS as readonly string[]).includes(
                  row.relationshipSlug,
                ) && (
                  <span className="ml-1 text-text-muted">
                    {tPage("capacityNotEmployment")}
                  </span>
                )}
              </p>
            )}
            {row.personalMessage && (
              <p className="text-xs text-text-secondary">
                &ldquo;{row.personalMessage}&rdquo;
              </p>
            )}
            {rowShowsReviewNotice(row) && (
              <StaffReviewNotice
                text={tPage("reviewNotice", { organization: row.organizationName ?? "" })}
                testId={`incoming-invitation-review-notice-${row.id}`}
              />
            )}
            {answeredBySamePartner(row, acceptedSources) ? (
              <p
                className="text-xs text-text-secondary"
                data-testid={`incoming-invitation-answered-${row.id}`}
              >
                {t("notices.same_partner_already_accepted")}
              </p>
            ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onAccept(row)}
                disabled={busyId === row.id}
                data-testid={`incoming-invitation-accept-${row.id}`}
                className="inline-flex min-h-9 items-center rounded-md bg-gradient-cta px-3 py-1.5 text-xs font-semibold text-text-on-brand transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {busyId === row.id ? t("accepting") : t("accept")}
              </button>
              {incomingRowRevived(row) && (
                <button
                  type="button"
                  onClick={() => onDecline(row)}
                  disabled={busyId === row.id}
                  data-testid={`incoming-invitation-decline-${row.id}`}
                  className="inline-flex min-h-9 items-center rounded-md border border-ink-500 px-3 py-1.5 text-xs text-text-secondary hover:border-brand-blue hover:text-text-primary disabled:opacity-50"
                >
                  {tPage("decline")}
                </button>
              )}
              {/* A row past its date is on this list only because it is
                  revivable (registered in time): the date shown is the end of
                  its acceptance window, never the past one (review round 5),
                  as the SERVER read gives it - never the browser clock
                  (review round 6). */}
              <span className="text-meta text-text-muted">
                {t("expires", {
                  date: formatUtcDate(row.acceptUntil ?? row.expiresAt, locale) ?? "",
                })}
              </span>
            </div>
            )}
          </li>
        ))}
      </ul>
      )}
    </div>
  );
}
