"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check, X, Sparkles } from "lucide-react";
import { Link } from "@/lib/i18n/navigation";
import { HomeRetry } from "@/components/app/home/home-retry";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { journalRecordHref } from "@/lib/journal/journal-record-selection";
import {
  applyAutoConfirmation,
  setReviewItemStatus,
} from "@/lib/learning/learning";
import { reviewReply, type LearningMutateResult, type ManagerSettableStatus } from "@/lib/learning/learning-shared";
import type {
  LearningPolicyRow,
  ReviewItemRow,
  ReviewStatus,
  SuggestionKind,
} from "@/lib/learning/learning-shared";

/**
 * W6 — Human-in-loop learning review surface (Phase 1). Real data only — every
 * row comes from the caller's own RLS-scoped rows (worker sees own; manager sees
 * org). There are NO seed/demo rows. When the migration is not applied yet the
 * parent passes `needsMigration` and we show a calm "not available yet" state,
 * never an error.
 *
 * A queue item is a SUGGESTION, never a confirmation. Approving marks intent; the
 * actual confirmation only happens through the audited spine RPC
 * (applyAutoConfirmation), which re-checks live manager authority server-side.
 * Worker-facing copy stays neutral; manager-only controls live under labels.manager.
 */

export type LearningLabels = {
  notAvailable: string;
  empty: string;
  readFailed: string;
  retry: string;
  retrying: string;
  workerHeading: string;
  workerIntro: string;
  kind: Record<SuggestionKind, string>;
  skillFallback: string;
  workerFallback: string;
  noteLabel: string;
  managerContextLink: string;
  ownContextLink: string;
  manager: {
    queueHeading: string;
    approve: string;
    reject: string;
    applyPolicy: string;
    policyHeading: string;
    policyState: string;
    policyOff: string;
    policyOn: string;
    note: string;
    statusLabel: Record<ReviewStatus, string>;
  };
  errorGeneric: string;
  checkStatus: string;
  policyDeclined: string;
  /** Honest terminal copy when the source entry was edited/removed. */
  staleEntry: string;
};

const STATUS_RING: Record<ReviewStatus, string> = {
  pending: "border-ink-500 bg-ink-800/40 text-text-muted",
  approved: "border-brand-blue/40 bg-brand-blue/5 text-brand-blue",
  rejected: "border-state-warning/40 bg-state-warning/5 text-state-warning",
  superseded: "border-ink-500 bg-ink-800/40 text-text-muted",
  auto_actioned: "border-ink-500 bg-ink-800/40 text-text-secondary",
};

export function LearningReviewSection({
  initialItems,
  partialPage = false,
  emptyContinuation,
  policies,
  policiesUnreadable = false,
  isManager,
  needsMigration,
  labels,
  viewerWorkerId,
}: {
  /** null means the queue or the identity needed to classify its rows could not be read. */
  initialItems: ReviewItemRow[] | null;
  partialPage?: boolean;
  emptyContinuation?: string | null;
  policies: LearningPolicyRow[];
  /** The policy read failed: show no state rather than a false "Off". */
  policiesUnreadable?: boolean;
  /** The viewer manages an organization (real manager authority, decided by
   *  the page) — NOT inferred from policy rows, which exist only once set. */
  isManager: boolean;
  needsMigration: boolean;
  labels: LearningLabels;
  /** The caller's own workers.id (null when the viewer has no worker profile).
   *  Rows about the viewer are transparency rows — never reviewable by them. */
  viewerWorkerId: string | null;
}) {
  const router = useRouter();
  const tSkillNames = useTranslations("skillNames");
  const [pending, startTransition] = useTransition();
  // React disables buttons on the next render. Reserve a row synchronously
  // across all three actions, including a click before that render.
  const submitted = useRef(new Set<string>());
  const [replies, setReplies] = useState<ReadonlyMap<string, ReturnType<typeof reviewReply>>>(new Map());
  /** Locally-known terminal stale items: the server refused the decision and
   *  closed the item. Their controls disappear IMMEDIATELY, before the refresh
   *  lands, so a manager cannot fire a second doomed click. */
  const [staleIds, setStaleIds] = useState<ReadonlySet<string>>(new Set());

  const skillName = (slug: string | null) =>
    slug ? (tSkillNames.has(slug) ? tSkillNames(slug) : slug) : labels.skillFallback;

  const ownItems = initialItems ? initialItems.filter((i) => i.subjectWorkerId === viewerWorkerId) : [];
  const orgItems = initialItems ? initialItems.filter((i) => i.subjectWorkerId !== viewerWorkerId) : [];

  if (needsMigration) {
    return (
      <div
        data-testid="learning-not-available"
        className="rounded-lg border border-ink-500 bg-ink-800/40 p-6 text-sm text-text-muted"
      >
        {labels.notAvailable}
      </div>
    );
  }

  const markStale = (id: string) =>
    setStaleIds((prev) => new Set(prev).add(id));

  function review(id: string, decision: ManagerSettableStatus | "policy") {
    if (submitted.current.has(id)) return;
    submitted.current.add(id);
    startTransition(async () => {
      let res: LearningMutateResult | undefined;
      try {
        res = decision === "policy"
          ? await applyAutoConfirmation(id)
          : await setReviewItemStatus(id, decision);
      } catch {
        // The server might already have recorded the decision. Only read it back.
      }
      if (res && res.kind === "stale") {
        markStale(id);
        router.refresh();
        return;
      }
      const reply = reviewReply(decision, res);
      setReplies((prev) => new Map(prev).set(id, reply));
      if (reply === "declined") submitted.current.delete(id);
      if (reply !== "unknown") router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      {/* No second head here: the page title names the surface and the
          queue below has its own heading; the explanation sits one tap away
          on the page (decision 0032). */}

      {/* Manager auto-confirmation policy state — DEFAULT OFF, shown honestly.
          Only for someone who manages a policy: a student or a worker has no
          policy to read, so the panel was noise on their page (FN-11.2 S11).
          A manager whose organization never set a policy has no row: that is
          the default, shown as Off. An unreadable policy shows no state. */}
      {isManager && (
      <section className="rounded-lg border border-ink-500 bg-ink-800/30 p-4" data-testid="learning-policy-panel">
        <h2 className="text-sm font-medium text-text-secondary">{labels.manager.policyHeading}</h2>
        {!policiesUnreadable && (
        <ul className="mt-2 space-y-1 text-sm text-text-muted">
          {policies.map((p) => (
            <li key={p.id} data-testid="learning-policy-row">
              {labels.manager.policyState}:{" "}
              <span className={p.enabled ? "text-brand-blue" : "text-text-muted"}>
                {p.enabled ? labels.manager.policyOn : labels.manager.policyOff}
              </span>
            </li>
          ))}
          {policies.length === 0 && (
            <li data-testid="learning-policy-row-default">
              {labels.manager.policyState}:{" "}
              <span className="text-text-muted">{labels.manager.policyOff}</span>
            </li>
          )}
        </ul>
        )}
        <p className="mt-2 text-xs text-text-muted">{labels.manager.note}</p>
      </section>
      )}

      {/* Worker transparency list — the viewer's OWN rows. Read-only by design:
          a subject never reviews suggestions about themselves; the confirmation
          authority lives with the org manager. */}
      {ownItems.length > 0 && (
        <section className="space-y-2" data-testid="learning-own-section">
          <h2 className="text-sm font-medium text-text-secondary">{labels.workerHeading}</h2>
          <p className="text-xs text-text-muted">{labels.workerIntro}</p>
          <ul className="space-y-2">
            {ownItems.map((item) => (
              <li
                key={item.id}
                data-testid="learning-own-row"
                className="flex flex-col gap-1.5 rounded-lg border border-ink-500 bg-ink-800/30 p-3"
              >
                <ItemSummary item={item} labels={labels} skillName={skillName} />
                {item.journalEntryId && (
                  <Link
                    href={journalRecordHref(item.journalEntryId) as "/dashboard"}
                    className="inline-flex min-h-11 w-fit items-center text-xs text-brand-blue hover:underline"
                    data-testid="learning-own-context-link"
                  >
                    {labels.ownContextLink}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Manager review queue — rows about OTHER workers in the caller's org.
          Every row states WHAT is suggested, ABOUT WHOM, and links the journal
          review context before offering a decision (never a blind approve). */}
      {!(partialPage && ownItems.length > 0 && orgItems.length === 0) && (
      <section className="space-y-2">
        <h2 className="text-sm font-medium text-text-secondary">{labels.manager.queueHeading}</h2>
        {initialItems === null ? (
          <div role="status" data-testid="learning-queue-unreadable">
            <p className="text-sm text-text-secondary">{labels.readFailed}</p>
            <HomeRetry label={labels.retry} pendingLabel={labels.retrying} testid="learning-queue-retry" />
          </div>
        ) : emptyContinuation ? (
          <p role="status" data-testid="learning-no-older" className="text-sm text-text-secondary">
            {emptyContinuation}
          </p>
        ) : orgItems.length === 0 ? (
          <div
            data-testid="learning-empty"
            className="rounded-lg border border-ink-500 bg-ink-800/40 p-6 text-sm text-text-muted"
          >
            <p>{labels.empty}</p>
            {/* Not a dead end: a manager goes to the review inbox, anyone
                else to their own journal, where suggestions come from. */}
            <Link
              href={(isManager ? "/dashboard/inbox" : "/dashboard/journal") as "/dashboard"}
              className="mt-2 inline-flex min-h-11 items-center text-brand-blue hover:underline"
              data-testid="learning-empty-action"
            >
              {isManager ? labels.managerContextLink : labels.ownContextLink}
            </Link>
          </div>
        ) : (
          <ul className="space-y-2">
            {orgItems.map((item) => (
              <li
                key={item.id}
                id={`learning-review-${item.id}`}
                tabIndex={-1}
                data-testid="learning-review-row"
                className="flex scroll-mt-24 flex-col gap-2 rounded-lg border border-ink-500 bg-ink-800/30 p-3 target:ring-2 target:ring-brand-blue"
              >
                <ItemSummary item={item} labels={labels} skillName={skillName} />
                {item.journalEntryId && (
                  <Link
                    href={workspaceHref(`/dashboard/inbox?learningReview=${item.id}#inbox-entry-${item.journalEntryId}`, item.organizationId) as "/dashboard"}
                    className="inline-flex min-h-11 w-fit items-center text-xs text-brand-blue hover:underline"
                    data-testid="learning-review-context-link"
                  >
                    {labels.managerContextLink}
                  </Link>
                )}
                {item.status === "pending" &&
                  (item.entryStale || staleIds.has(item.id)) && (
                    <span
                      className="text-meta text-text-muted"
                      data-testid={`learning-item-stale-${item.id}`}
                    >
                      {labels.staleEntry}
                    </span>
                  )}
                {item.status === "pending" &&
                  !item.entryStale &&
                  !staleIds.has(item.id) &&
                  (replies.get(item.id) === "unknown" || replies.get(item.id) === "recorded") && (
                    // A fresh document read also works from the very same focused URL.
                    // Never resend an action to find out what happened.
                    <form method="get" className="space-y-2" data-testid="learning-check-status">
                      <input type="hidden" name="learningReview" value={item.id} />
                      <input type="hidden" name="org" value={item.organizationId} />
                      {replies.get(item.id) === "unknown" && (
                        <p role="alert" className="text-sm text-state-warning">{labels.errorGeneric}</p>
                      )}
                      <button type="submit" className="inline-flex min-h-11 items-center text-sm text-brand-blue underline">
                        {labels.checkStatus}
                      </button>
                    </form>
                  )}
                {item.status === "pending" &&
                  !item.entryStale &&
                  !staleIds.has(item.id) &&
                  (!replies.has(item.id) || replies.get(item.id) === "declined") && (
                  <div
                    className="flex flex-wrap items-center gap-2"
                    data-testid={`learning-item-actions-${item.id}`}
                  >
                    {replies.get(item.id) === "declined" && (
                      <p role="status" className="w-full text-sm text-text-secondary">{labels.policyDeclined}</p>
                    )}
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => review(item.id, "approved")}
                      className="inline-flex min-h-11 items-center gap-1 rounded-md border border-brand-blue/40 px-3 py-1.5 text-xs text-brand-blue disabled:opacity-50"
                    >
                      <Check className="h-3 w-3" /> {labels.manager.approve}
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => review(item.id, "rejected")}
                      className="inline-flex min-h-11 items-center gap-1 rounded-md border border-ink-500 px-3 py-1.5 text-xs text-text-muted disabled:opacity-50"
                    >
                      <X className="h-3 w-3" /> {labels.manager.reject}
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => review(item.id, "policy")}
                      className="inline-flex min-h-11 items-center gap-1 rounded-md border border-ink-500 px-3 py-1.5 text-xs text-text-secondary disabled:opacity-50"
                    >
                      <Sparkles className="h-3 w-3" /> {labels.manager.applyPolicy}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

    </div>
  );
}

/** WHAT is suggested, ABOUT WHOM, on which skill — the facts a reviewer needs
 *  before any decision button. Shared by the worker-transparency and manager
 *  queue rows. */
function ItemSummary({
  item,
  labels,
  skillName,
}: {
  item: ReviewItemRow;
  labels: LearningLabels;
  skillName: (slug: string | null) => string;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-block shrink-0 rounded-full border px-2 py-0.5 text-xs ${STATUS_RING[item.status]}`}
        >
          {labels.manager.statusLabel[item.status]}
        </span>
        <span className="text-sm font-medium text-text-primary" data-testid="learning-item-kind">
          {labels.kind[item.suggestionKind]}
        </span>
      </div>
      <p className="text-sm text-text-secondary" data-testid="learning-item-subject">
        {skillName(item.subjectSkillSlug)} · {item.subjectWorkerName ?? labels.workerFallback}
      </p>
      {item.reviewNote && (
        <p className="text-xs text-text-muted">
          {labels.noteLabel}: {item.reviewNote}
        </p>
      )}
    </div>
  );
}
