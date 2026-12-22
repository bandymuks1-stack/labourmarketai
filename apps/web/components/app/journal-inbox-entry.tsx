"use client";

import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  reviewJournalEntry,
  confirmEntrySkills,
  type ReviewActionState,
  type ConfirmSkillsState,
} from "@/lib/journal/review-actions";
import { Link } from "@/lib/i18n/navigation";
import { formatUtcDate } from "@/lib/time/display";

export type InboxSkill = { id: string; name: string; verified: boolean };

export type InboxEntry = {
  id: string;
  originalText: string;
  workerName: string;
  /** The person's page, when the viewer may read that person; else null. */
  personHref?: string | null;
  createdAt: string;
  /** The day the work was done (YYYY-MM-DD), when the worker stated one. */
  workDate?: string | null;
  /** False when the viewer can see this entry but holds no reviewer engagement
   *  in its organization — the actions are replaced by the reason. The server
   *  RPC remains the authority; this only avoids offering a refused action. */
  canApprove?: boolean;
  metrics: { label: string; value: string }[];
  skills: InboxSkill[];
  /** Deterministic work items recognized from the entry text (display only),
   *  each with the evidence phrase it was matched on. */
  recognized: { slug: string; name: string; evidence: string | null }[];
  /** Single detected total time; `certain` is false when the entry mentions
   *  more than one time fragment (hours shown but flagged for clarification). */
  hours: { value: number; unit: string; certain: boolean } | null;
  /** Coarse recognition confidence for the whole entry. */
  certainty: "clear" | "partial" | "unclear";
  /** True when the parser could not fully scope hours/works (partial/unclear). */
  needsClarification: boolean;
};

/**
 * One reviewable entry in the manager inbox. The manager reviews a worker's
 * journal entry and either:
 *   - CONFIRMS the declared skills it proves → those skills become verified via
 *     the SECURITY DEFINER `confirm_entry_and_verify_skills` RPC (the keystone
 *     verified-proof path; the only path that can flip worker_skills), or
 *   - rejects / requests changes (evidence-only, no verification) via
 *     `review_journal_entry`.
 * No fake state: every write is re-checked server-side (manager scope +
 * journal_review_enabled).
 */
export function JournalInboxEntry({ entry }: { entry: InboxEntry }) {
  const t = useTranslations("journal");
  const locale = useLocale();
  const [mode, setMode] = useState<
    "idle" | "confirm" | "rejected" | "changes_requested"
  >("idle");
  const [reviewState, reviewAction, reviewPending] = useActionState<
    ReviewActionState | null,
    FormData
  >(reviewJournalEntry, null);
  const [confirmState, confirmAction, confirmPending] = useActionState<
    ConfirmSkillsState | null,
    FormData
  >(confirmEntrySkills, null);

  const declaredUnverified = entry.skills.filter((s) => !s.verified);
  const alreadyVerified = entry.skills.filter((s) => s.verified);

  // Reviewer correction loop (v3): when recognition is partial/unclear, offer a
  // ready clarification message the reviewer can copy or send via the existing
  // request-changes flow. No new storage — this only prefills the note field.
  const recognizedNames = entry.recognized.map((r) => r.name);
  const clarificationSuggestion =
    recognizedNames.length > 0
      ? `${t("inbox.clarifySuggestionPrefix")} ${recognizedNames.join(", ")}.`
      : t("inbox.clarifyGeneric");
  const [copied, setCopied] = useState(false);
  const copySuggestion = async () => {
    try {
      await navigator.clipboard.writeText(clarificationSuggestion);
      setCopied(true);
    } catch {
      // Clipboard unavailable (e.g. insecure context) — the reviewer can still
      // read and retype the suggestion; no error surfaced.
    }
  };

  const resultMessage: { text: string; ok: boolean } | null = (() => {
    if (confirmState) {
      if (confirmState.ok) {
        return { text: t("inbox.result.skillsVerified", { count: confirmState.verified }), ok: true };
      }
      switch (confirmState.code) {
        case "entry_superseded":
          return { text: t("inbox.result.entrySuperseded"), ok: false };
        case "entry_deleted":
          return { text: t("inbox.result.entryDeleted"), ok: false };
        case "review_not_enabled":
          return { text: t("inbox.result.reviewNotEnabled"), ok: false };
        case "not_authorized":
          return { text: t("inbox.result.notAuthorized"), ok: false };
        // R-4: the manager may SEE the entry (membership) but confirming
        // needs a reviewer engagement the owner grants — its own truth.
        case "no_reviewer_engagement":
          return { text: t("inbox.result.noReviewerEngagement"), ok: false };
        case "self_review_not_allowed":
          return { text: t("inbox.result.selfReviewNotAllowed"), ok: false };
        case "review_authority_not_established":
          return { text: t("inbox.result.reviewAuthorityNotEstablished"), ok: false };
        case "already_accepted":
          return { text: t("inbox.result.alreadyAccepted"), ok: false };
        case "skill_not_owned":
          return { text: t("inbox.result.skillNotOwned"), ok: false };
        case "no_skills":
          return { text: t("inbox.result.noSkillsSelected"), ok: false };
        default:
          return { text: t("inbox.result.error"), ok: false };
      }
    }
    if (reviewState) {
      if (reviewState.ok) {
        const key =
          reviewState.decision === "rejected"
            ? "result.rejected"
            : reviewState.decision === "approved"
              ? "result.approved"
              : "result.changesRequested";
        return { text: t(`inbox.${key}`), ok: true };
      }
      switch (reviewState.code) {
        case "entry_superseded":
          return { text: t("inbox.result.entrySuperseded"), ok: false };
        case "entry_deleted":
          return { text: t("inbox.result.entryDeleted"), ok: false };
        case "review_not_enabled":
          return { text: t("inbox.result.reviewNotEnabled"), ok: false };
        case "not_authorized":
          return { text: t("inbox.result.notAuthorized"), ok: false };
        // R-4: the manager may SEE the entry (membership) but confirming
        // needs a reviewer engagement the owner grants — its own truth.
        case "no_reviewer_engagement":
          return { text: t("inbox.result.noReviewerEngagement"), ok: false };
        case "self_review_not_allowed":
          return { text: t("inbox.result.selfReviewNotAllowed"), ok: false };
        case "review_authority_not_established":
          return { text: t("inbox.result.reviewAuthorityNotEstablished"), ok: false };
        case "already_accepted":
          return { text: t("inbox.result.alreadyAccepted"), ok: false };
        case "needs_migration":
          return { text: t("inbox.result.needsMigration"), ok: false };
        default:
          return { text: t("inbox.result.error"), ok: false };
      }
    }
    return null;
  })();

  const done = confirmState?.ok === true || reviewState?.ok === true;
  const isPending = reviewPending || confirmPending;

  // A permission denial is TERMINAL for this card. When the server says the
  // reviewer cannot act on this entry (not their org / no active reviewer
  // engagement / review not enabled), we hide the action buttons so the UI
  // never shows "Approve / Reject" right next to "Neturite teisės peržiūrėti
  // šio įrašo" (owner mobile review found this contradiction). The single
  // honest reason (`resultMessage`) is what remains. No fake approval, and no
  // backend change — the buttons simply stop pretending an action is available
  // when the real permission path already refused it.
  // W1 (owner-hold v5): a stale card (entry edited/deleted mid-review) is
  // equally TERMINAL — Approve/Reject can only repeat the same refusal, so
  // the actions disappear and the honest reason remains; the server-side
  // revalidation removes the card and updates the inbox count without a
  // manual reload. Genuine temporary failures (generic "error") keep the
  // buttons for a normal retry.
  const blockedCodes = [
    "not_authorized",
    "no_reviewer_engagement",
    "self_review_not_allowed",
    "review_authority_not_established",
    "already_accepted",
    "review_not_enabled",
    "entry_superseded",
    "entry_deleted",
  ] as const;
  const isBlocked = (code: string | undefined) =>
    code != null && (blockedCodes as readonly string[]).includes(code);
  const permissionBlocked =
    (confirmState?.ok === false && isBlocked(confirmState.code)) ||
    (reviewState?.ok === false && isBlocked(reviewState.code));
  // Whether the reviewer may still act (drives every action surface below).
  const noApproveRight = entry.canApprove === false;
  const canAct = !done && !permissionBlocked && !noApproveRight;

  return (
    // The anchor the learning review queue links to (FN-11.2 S8), so the
    // manager lands on this entry, not on the top of the inbox.
    <li id={`inbox-entry-${entry.id}`} className="card-border flex scroll-mt-20 flex-col gap-3 p-4" data-testid={`inbox-entry-${entry.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          {entry.personHref ? (
            <Link
              href={entry.personHref as "/dashboard"}
              data-testid={`inbox-person-${entry.id}`}
              className="inline-flex min-h-11 min-w-0 items-center [overflow-wrap:anywhere] font-display text-sm font-semibold text-text-primary underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
            >
              {entry.workerName}
            </Link>
          ) : (
            <p className="font-display text-sm font-semibold text-text-primary">
              {entry.workerName}
            </p>
          )}
          <p className="mt-0.5 text-meta text-text-muted">
            {formatUtcDate(entry.workDate ?? entry.createdAt, locale)}
          </p>
        </div>
      </div>

      <p className="whitespace-pre-wrap break-words text-sm text-text-primary">
        {entry.originalText}
      </p>

      {entry.metrics.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-meta text-text-muted">
          {entry.metrics.map((m) => (
            <span key={m.label}>
              <span className="uppercase tracking-label">{m.label}:</span> {m.value}
            </span>
          ))}
        </div>
      )}

      {/* Recognized work items from the text — deterministic suggestions, not
          verified facts. Shows the evidence phrase, the detected total time
          (flagged when ambiguous), and an honest certainty band so the
          reviewer can ask for clarification instead of trusting a guess. */}
      {entry.recognized.length > 0 ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-brand-blue/30 bg-brand-blue/[0.04] p-3"
          data-testid={`inbox-recognized-${entry.id}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
              {t("inbox.recognizedWorks")}
            </span>
            <span className="text-meta text-text-muted">· {t("inbox.suggestedFromEntry")}</span>
            <span
              className={`ml-auto rounded-full px-2 py-0.5 text-meta font-medium ${
                entry.certainty === "clear"
                  ? "bg-state-success/10 text-state-success"
                  : "bg-state-warning/10 text-state-warning"
              }`}
            >
              {entry.certainty === "clear"
                ? t("inbox.clear")
                : t("inbox.needsClarification")}
            </span>
          </div>
          <ul className="flex flex-col gap-1.5">
            {entry.recognized.map((s) => (
              <li key={s.slug} className="flex flex-col gap-0.5">
                <span className="w-fit rounded-full border border-brand-blue/40 bg-brand-blue/10 px-2 py-0.5 text-meta text-brand-blue">
                  {s.name}
                </span>
                {s.evidence && (
                  <span className="pl-1 text-meta text-text-muted break-words">
                    {t("inbox.evidenceLabel")}: “{s.evidence}”
                  </span>
                )}
              </li>
            ))}
          </ul>
          {entry.hours && (
            <p className="text-meta text-text-secondary">
              {t("inbox.hoursLabel")}: {entry.hours.value} {entry.hours.unit}{" "}
              <span
                className={
                  entry.hours.certain ? "text-state-success" : "text-state-warning"
                }
              >
                ({entry.hours.certain ? t("inbox.hoursClear") : t("inbox.hoursUnclear")})
              </span>
            </p>
          )}
          {entry.needsClarification && (
            <p className="text-meta leading-relaxed text-state-warning">
              {t("inbox.clarifyHint")}
            </p>
          )}
        </div>
      ) : declaredUnverified.length === 0 && alreadyVerified.length === 0 ? (
        <p
          className="text-meta leading-relaxed text-text-muted"
          data-testid={`inbox-no-recognition-${entry.id}`}
        >
          {t("inbox.noSkillsRecognized")} {t("inbox.writeConcreteWorks")}
        </p>
      ) : null}

      {/* Skills already verified on this worker (context for the reviewer). */}
      {alreadyVerified.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("inbox.alreadyVerified")}
          </span>
          {alreadyVerified.map((s) => (
            <span
              key={s.id}
              className="rounded-full border border-state-success/40 bg-state-success/10 px-2 py-0.5 text-meta text-state-success"
            >
              ✓ {s.name}
            </span>
          ))}
        </div>
      )}

      {canAct && mode === "idle" ? (
        <div className="flex flex-wrap items-center gap-2">
          {/* Approve the entry (acknowledge the real work) — no skill
              verification required; works even with no declared skills. */}
          <form action={reviewAction}>
            <input type="hidden" name="entry_id" value={entry.id} />
            <input type="hidden" name="decision" value="approved" />
            <input type="hidden" name="locale" value={locale} />
            <Button
              type="submit"
              size="sm"
              className="min-h-11"
              variant="primary"
              disabled={isPending}
              data-testid={`journal-approve-entry-${entry.id}`}
            >
              {t("inbox.confirmEntry")}
            </Button>
          </form>
          {declaredUnverified.length > 0 ? (
            <Button
              type="button"
              size="sm"
              className="min-h-11"
              variant="secondary"
              onClick={() => setMode("confirm")}
              data-testid={`journal-confirm-skills-${entry.id}`}
            >
              {t("inbox.confirmSkills")}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            className="min-h-11"
            variant="secondary"
            onClick={() => setMode("changes_requested")}
            data-testid={`journal-review-request-changes-${entry.id}`}
          >
            {t("inbox.requestChanges")}
          </Button>
          <Button
            type="button"
            size="sm"
            className="min-h-11"
            variant="ghost"
            onClick={() => setMode("rejected")}
            data-testid={`journal-review-reject-${entry.id}`}
          >
            {t("inbox.reject")}
          </Button>
        </div>
      ) : null}

      {/* Review clarity — what each action does to the worker's evidence, so
          the reviewer confirms with intent. Shown only in the idle state to
          avoid overloading the open forms. */}
      {canAct && mode === "idle" ? (
        <div
          className="flex flex-col gap-0.5 text-meta leading-relaxed text-text-muted"
          data-testid={`inbox-review-clarity-${entry.id}`}
        >
          <span className="font-mono uppercase tracking-label">
            {t("inbox.reviewClarity.actionsTitle")}
          </span>
          <span>{t("inbox.reviewClarity.approveMeans")}</span>
          {declaredUnverified.length > 0 ? (
            <span>{t("inbox.reviewClarity.confirmSkillsMeans")}</span>
          ) : null}
          <span>{t("inbox.reviewClarity.requestChangesMeans")}</span>
          <span>{t("inbox.reviewClarity.rejectMeans")}</span>
        </div>
      ) : null}

      {/* Confirm-skills: pick which declared skills this entry proves → verify. */}
      {canAct && mode === "confirm" ? (
        declaredUnverified.length === 0 ? (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-text-muted">{t("inbox.noSkillsToConfirm")}</p>
            <Button type="button" size="sm" className="min-h-11" variant="ghost" onClick={() => setMode("idle")}>
              {t("inbox.cancel")}
            </Button>
          </div>
        ) : (
          <form action={confirmAction} className="flex flex-col gap-2">
            <input type="hidden" name="entry_id" value={entry.id} />
            <input type="hidden" name="locale" value={locale} />
            <p className="text-xs text-text-secondary">{t("inbox.confirmSkillsHint")}</p>
            <div className="flex flex-col gap-1">
              {declaredUnverified.map((s) => (
                <label key={s.id} className="flex min-h-11 items-center gap-2 text-sm text-text-primary">
                  <input
                    type="checkbox"
                    name="skill_id"
                    value={s.id}
                    data-testid={`confirm-skill-${entry.id}-${s.id}`}
                  />
                  {s.name}
                </label>
              ))}
            </div>
            <Input name="note" placeholder={t("inbox.confirmNote")} />
            <div className="flex items-center gap-2">
              <Button
                type="submit"
                size="sm"
                className="min-h-11"
                variant="primary"
                disabled={isPending}
                data-testid={`journal-confirm-submit-${entry.id}`}
              >
                {t("inbox.confirmSubmit")}
              </Button>
              <Button type="button" size="sm" className="min-h-11" variant="ghost" onClick={() => setMode("idle")}>
                {t("inbox.cancel")}
              </Button>
            </div>
          </form>
        )
      ) : null}

      {canAct && (mode === "rejected" || mode === "changes_requested") ? (
        <form action={reviewAction} className="flex flex-col gap-2">
          <input type="hidden" name="entry_id" value={entry.id} />
          <input type="hidden" name="decision" value={mode} />
          <input type="hidden" name="locale" value={locale} />
          {mode === "changes_requested" && entry.needsClarification ? (
            <div
              className="flex flex-col gap-1.5 rounded-lg border border-state-warning/30 bg-state-warning/5 p-2.5"
              data-testid={`journal-clarify-suggestion-${entry.id}`}
            >
              {entry.hours && !entry.hours.certain && (
                <p className="text-meta leading-relaxed text-state-warning">
                  {t("inbox.clarifyHoursIntro")}
                </p>
              )}
              <p className="text-meta leading-relaxed text-text-secondary">
                {clarificationSuggestion}
              </p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={copySuggestion}
                className="min-h-11 w-fit"
              >
                {copied ? t("inbox.copied") : t("inbox.copySuggestion")}
              </Button>
            </div>
          ) : null}
          <Input
            key={mode}
            name="note"
            defaultValue={
              mode === "changes_requested" && entry.needsClarification
                ? clarificationSuggestion
                : ""
            }
            placeholder={mode === "rejected" ? t("inbox.rejectReason") : t("inbox.changesNote")}
            required
            data-testid={`journal-review-note-${entry.id}`}
          />
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" className="min-h-11" variant="secondary" disabled={isPending}>
              {mode === "rejected" ? t("inbox.reject") : t("inbox.requestChanges")}
            </Button>
            <Button type="button" size="sm" className="min-h-11" variant="ghost" onClick={() => setMode("idle")}>
              {t("inbox.cancel")}
            </Button>
          </div>
        </form>
      ) : null}

      {noApproveRight && !resultMessage ? (
        <p
          className="rounded-md border border-state-warning bg-state-warning/10 px-2 py-1 text-xs text-state-warning"
          role="status"
          data-testid={`journal-review-no-right-${entry.id}`}
        >
          {t("inbox.result.noReviewerEngagement")}
        </p>
      ) : null}

      {resultMessage ? (
        <p
          className={
            resultMessage.ok
              ? "verified-pop rounded-md border border-state-success bg-state-success/10 px-2 py-1 text-xs text-state-success"
              : "rounded-md border border-state-warning bg-state-warning/10 px-2 py-1 text-xs text-state-warning"
          }
          role="status"
          data-testid={`journal-review-result-${entry.id}`}
        >
          {resultMessage.text}
        </p>
      ) : null}
    </li>
  );
}
