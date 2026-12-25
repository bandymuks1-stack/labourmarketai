"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Link, useRouter } from "@/lib/i18n/navigation";
import { ChatAction, ChatActionRow } from "@/components/app/conversation/chat/chat-action";
import { useRecordWorldChange } from "@/components/app/world-state/world-state-provider";
import { ABSENCE_TYPES, type AbsenceType } from "@/lib/leave/absences-model";
import {
  leaveCalendarDays,
  overlappingLeave,
  type LeaveStatement,
} from "@/lib/conversation/leave-statement";
import {
  sendLeaveFromChatAction,
  type LeaveChatSendResult,
  type LeaveRow,
} from "@/lib/conversation/leave-request-chat";
import { LAST_DATE } from "@/lib/time/last-date";

/**
 * THE LEAVE REQUEST THE CONVERSATION PREPARED — check, change, send.
 *
 * The assistant filled in what the person's sentence said (kind, days, half
 * day); every field stays editable and nothing is sent until the person has
 * seen the exact request and pressed the second, explicit button. The send
 * is `sendLeaveFromChatAction` → `requestAbsenceAction`, the leave page's own
 * write, and "sent" is said only after the stored request is read back.
 *
 * Days the person already asked for (requested or approved) are named before
 * sending; they do not block it — the database decides what it accepts.
 */

type Phase =
  | { kind: "edit" }
  | { kind: "confirm" }
  | { kind: "done"; verified: boolean }
  | { kind: "error"; code: Extract<LeaveChatSendResult, { ok: false }>["code"] }
  | { kind: "dismissed" };

const FIELD =
  "min-h-11 rounded-control border border-ink-500 bg-ink-800 px-3 text-support text-text-primary disabled:opacity-60";

export function LeaveRequestAction({
  draft,
  rows,
}: {
  draft: LeaveStatement;
  rows: readonly LeaveRow[];
}) {
  const t = useTranslations("conversation.leave");
  const tAbs = useTranslations("absences");
  const router = useRouter();
  const recordWorldChange = useRecordWorldChange();
  const [pending, start] = useTransition();
  const [phase, setPhase] = useState<Phase>({ kind: "edit" });
  const [absenceType, setAbsenceType] = useState<AbsenceType>(draft.absenceType ?? "annual_leave");
  const [startDate, setStartDate] = useState(draft.startDate ?? "");
  const [endDate, setEndDate] = useState(draft.endDate ?? "");
  const [halfDay, setHalfDay] = useState(draft.halfDay);
  const [note, setNote] = useState("");

  const days = leaveCalendarDays(startDate || null, endDate || null);
  const ready = days > 0 && (!halfDay || days === 1);
  const overlaps = overlappingLeave(rows, startDate || null, endDate || null);
  const locked = pending || phase.kind === "confirm";

  function send() {
    start(async () => {
      const res = await sendLeaveFromChatAction({ absenceType, startDate, endDate, halfDay, note });
      if (res.ok) {
        setPhase({ kind: "done", verified: res.verified });
        // The workspace's own reads (the work context's day, the map) read
        // again; `refresh` reaches the server-rendered page around them.
        recordWorldChange();
        router.refresh();
      } else {
        setPhase({ kind: "error", code: res.code });
      }
    });
  }

  if (phase.kind === "dismissed") return null;

  if (phase.kind === "done") {
    return (
      <div
        className={`flex max-w-xl flex-col gap-2 rounded-card border px-4 py-3 ${
          phase.verified
            ? "border-state-success/40 bg-state-success/5"
            : "border-state-warning/40 bg-state-warning/5"
        }`}
        data-testid="conversation-leave-done"
        data-verified={phase.verified ? "yes" : "no"}
      >
        <p className={`text-support font-semibold ${phase.verified ? "text-state-success" : "text-state-warning"}`}>
          {phase.verified
            ? t("sent", { type: tAbs(`types.${absenceType}`), start: startDate, end: endDate })
            : t("sentUnverified")}
        </p>
        <Link href="/dashboard/absences" className="text-support font-semibold text-brand-blue hover:underline" data-testid="conversation-leave-open">
          {t("open")}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex max-w-xl flex-col gap-3 rounded-card border border-ink-500 bg-ink-800/40 p-3" data-testid="conversation-leave-action">
      <p className="text-basis font-semibold text-text-primary">{t("title")}</p>
      <p className="text-support text-text-secondary">
        {draft.startDate || draft.endDate ? t("understood") : t("datesMissing")}
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-meta text-text-muted">
          {tAbs("typeLabel")}
          <select
            value={absenceType}
            disabled={locked}
            onChange={(e) => setAbsenceType(e.target.value as AbsenceType)}
            className={FIELD}
            data-testid="conversation-leave-type"
          >
            {ABSENCE_TYPES.map((tp) => (
              <option key={tp} value={tp}>
                {tAbs(`types.${tp}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-meta text-text-muted">
          {tAbs("startLabel")}
          <input
            type="date"
            value={startDate}
            disabled={locked}
            onChange={(e) => setStartDate(e.target.value)}
            max={LAST_DATE}
            className={FIELD}
            data-testid="conversation-leave-start"
          />
        </label>
        <label className="flex flex-col gap-1 text-meta text-text-muted">
          {tAbs("endLabel")}
          <input
            type="date"
            value={endDate}
            disabled={locked}
            onChange={(e) => setEndDate(e.target.value)}
            max={LAST_DATE}
            className={FIELD}
            data-testid="conversation-leave-end"
          />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-support text-text-secondary">
          <input
            type="checkbox"
            checked={halfDay}
            disabled={locked}
            onChange={(e) => setHalfDay(e.target.checked)}
            data-testid="conversation-leave-halfday"
          />
          {tAbs("halfDay")}
        </label>
      </div>
      <label className="flex flex-col gap-1 text-meta text-text-muted">
        {tAbs("noteLabel")}
        <input
          value={note}
          maxLength={500}
          disabled={locked}
          onChange={(e) => setNote(e.target.value)}
          placeholder={tAbs("notePlaceholder")}
          className={FIELD}
          data-testid="conversation-leave-note"
        />
      </label>

      {days > 0 ? (
        <p className="text-support text-text-primary" data-testid="conversation-leave-days">
          {halfDay ? tAbs("halfDay") : t("days", { count: days })}
        </p>
      ) : null}
      {overlaps.length > 0 ? (
        <p className="text-support text-state-warning" data-testid="conversation-leave-overlap">
          {t("overlap", {
            dates: overlaps.map((r) => `${r.startDate} → ${r.endDate}`).join(", "),
          })}
        </p>
      ) : null}

      {phase.kind === "confirm" ? (
        <div className="flex flex-col gap-2 rounded-md border border-state-amber/40 bg-state-amber/5 p-2.5" data-testid="conversation-leave-confirm-box">
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">{t("confirmTitle")}</p>
          <p className="text-support text-text-primary">
            {t("confirmLine", { type: tAbs(`types.${absenceType}`), start: startDate, end: endDate })}
          </p>
          <p className="text-support text-text-secondary">{t("confirmNote")}</p>
          <ChatActionRow>
            <ChatAction tone="primary" onClick={send} loading={pending} testId="conversation-leave-send">
              {t("send")}
            </ChatAction>
            <ChatAction onClick={() => setPhase({ kind: "edit" })} disabled={pending} testId="conversation-leave-change">
              {t("change")}
            </ChatAction>
          </ChatActionRow>
        </div>
      ) : (
        <ChatActionRow>
          <ChatAction
            tone="primary"
            onClick={() => setPhase({ kind: "confirm" })}
            disabled={!ready || pending}
            testId="conversation-leave-check"
          >
            {t("check")}
          </ChatAction>
          <ChatAction onClick={() => setPhase({ kind: "dismissed" })} disabled={pending} testId="conversation-leave-later">
            {t("later")}
          </ChatAction>
        </ChatActionRow>
      )}

      {phase.kind === "error" ? (
        <p className="text-support text-state-danger" role="alert" data-testid="conversation-leave-error">
          {phase.code === "no_worker" ? tAbs("noWorker") : tAbs(`outcome.${phase.code}`)}
        </p>
      ) : null}
    </div>
  );
}
