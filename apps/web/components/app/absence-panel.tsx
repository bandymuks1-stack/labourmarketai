"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/Button";
import { PersonName } from "@/components/app/identity/person-name";
import { HomeRetry } from "@/components/app/home/home-retry";
import {
  cancelAbsenceAction,
  requestAbsenceAction,
  reviewAbsenceAction,
} from "@/lib/leave/absences-actions";
import {
  ABSENCE_TYPES,
  type AbsenceStatus,
  type AbsenceType,
  type ManagerAbsencesData,
  type MyAbsencesData,
} from "@/lib/leave/absences-model";
import { StatusChip, type StatusChipVariant } from "@/components/app/status-chip";
import { LAST_DATE } from "@/lib/time/last-date";

/** Absence status -> the one StatusChip pattern (word + shape, semantic tokens). */
const STATUS_VARIANT: Record<AbsenceStatus, StatusChipVariant> = {
  requested: "waiting",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
};

function AbsenceStatusChip({ status, label }: { status: AbsenceStatus; label: string }) {
  return <StatusChip variant={STATUS_VARIANT[status]}>{label}</StatusChip>;
}

/** Worker: request an absence + see own requests. */
export function MyAbsencesPanel({ data, showRequestForm = true }: { data: MyAbsencesData; showRequestForm?: boolean }) {
  const router = useRouter();
  const t = useTranslations("absences");
  const [pending, startTransition] = useTransition();
  const [absenceType, setAbsenceType] = useState<AbsenceType>("annual_leave");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [halfDay, setHalfDay] = useState(false);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  function report(m: string) {
    setMsg(m);
    router.refresh();
  }

  function submit() {
    if (!data.applied || !data.workerId) return;
    setMsg(null);
    startTransition(async () => {
      const res = await requestAbsenceAction({
        workerId: data.workerId as string,
        absenceType,
        startDate,
        endDate,
        halfDay,
        note: note.trim() || undefined,
      });
      if (res.ok) {
        setStartDate("");
        setEndDate("");
        setNote("");
        report(t("outcome.requested"));
      } else {
        report(t(`outcome.${res.code}`));
      }
    });
  }

  function cancel(id: string) {
    startTransition(async () => {
      const res = await cancelAbsenceAction({ absenceId: id });
      report(res.ok ? t("outcome.cancelled") : t(`outcome.${res.code}`));
    });
  }

  return (
    <section className="card-border flex flex-col gap-4 p-5" data-testid="my-absences-panel">
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-lg font-semibold text-text-primary">{t("myTitle")}</h2>
      </header>

      {!data.applied ? (
        <p className="text-sm text-text-muted" data-testid="absences-preapply">{t("preApply")}</p>
      ) : !data.workerId ? (
        <p className="text-sm text-text-secondary" data-testid="absences-no-worker">{t("noWorker")}</p>
      ) : (
        <>
          {data.absences.length === 0 ? (
            <p className="text-sm text-text-secondary" data-testid="my-absences-empty">{t("myEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="my-absences-list">
              {data.absences.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-md border border-ink-600 bg-ink-800/40 p-3">
                  <span className="text-sm text-text-primary">{t(`types.${a.absenceType}`)}</span>
                  <span className="font-mono text-meta text-text-muted">{a.startDate} → {a.endDate}{a.halfDay ? ` · ${t("halfDay")}` : ""}</span>
                  <AbsenceStatusChip status={a.status} label={t(`statuses.${a.status}`)} />
                  {(a.status === "requested" || a.status === "approved") && (
                    <button type="button" onClick={() => cancel(a.id)} disabled={pending}
                      className="ml-auto rounded-md border border-ink-500 px-2 py-1 text-meta text-text-muted hover:border-state-danger hover:text-state-danger"
                      data-testid="absence-cancel">
                      {t("cancel")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {showRequestForm && <div className="flex flex-col gap-2 border-t border-ink-600 pt-3">
            <span className="font-mono text-meta uppercase tracking-label text-text-muted">{t("requestHeading")}</span>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label={t("typeLabel")} value={absenceType} disabled={pending}
                onChange={(e) => setAbsenceType(e.target.value as AbsenceType)}
                className="rounded-md border border-ink-500 bg-ink-800 px-2 py-1 text-xs text-text-primary" data-testid="absence-type">
                {ABSENCE_TYPES.map((tp) => (<option key={tp} value={tp}>{t(`types.${tp}`)}</option>))}
              </select>
              <input type="date" aria-label={t("startLabel")} value={startDate} onChange={(e) => setStartDate(e.target.value)}
                max={LAST_DATE}
                className="rounded-md border border-ink-500 bg-ink-800 px-2 py-1 text-xs text-text-primary" data-testid="absence-start" />
              <input type="date" aria-label={t("endLabel")} value={endDate} onChange={(e) => setEndDate(e.target.value)}
                max={LAST_DATE}
                className="rounded-md border border-ink-500 bg-ink-800 px-2 py-1 text-xs text-text-primary" data-testid="absence-end" />
              <label className="flex items-center gap-1 text-xs text-text-secondary">
                <input type="checkbox" checked={halfDay} onChange={(e) => setHalfDay(e.target.checked)} data-testid="absence-halfday" />
                {t("halfDay")}
              </label>
            </div>
            <input aria-label={t("noteLabel")} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)}
              placeholder={t("notePlaceholder")}
              className="rounded-md border border-ink-500 bg-ink-800 px-2 py-1 text-sm text-text-primary" data-testid="absence-note" />
            <div>
              <Button type="button" size="sm" disabled={pending || !startDate || !endDate} onClick={submit} data-testid="absence-submit">
                {pending ? t("saving") : t("requestButton")}
              </Button>
            </div>
          </div>}
        </>
      )}
      {msg && <p className="text-xs text-text-secondary" data-testid="absences-msg">{msg}</p>}
    </section>
  );
}

/** Advisory context beside one pending review row: how many days the
 *  request asks for and — when exactly one org policy applies — the
 *  worker's derived remaining balance. NEVER a block; managers decide. */
export type AbsenceAdvisory = {
  readonly requestedDays: number;
  readonly remainingDays: number | null;
  readonly exceeds: boolean;
};

/** Manager: approve / reject pending requests for workers they manage. */
export function ManagerAbsencesPanel({
  data,
  advisories = {},
  retryLabels,
  focused = false,
}: {
  data: ManagerAbsencesData;
  advisories?: Record<string, AbsenceAdvisory>;
  retryLabels: { label: string; pendingLabel: string };
  focused?: boolean;
}) {
  const router = useRouter();
  const t = useTranslations("absences");
  const tNotice = useTranslations("auth.notifications");
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [resolvedId, setResolvedId] = useState<string | null>(null);

  function review(id: string, decision: "approved" | "rejected") {
    setMsg(null);
    startTransition(async () => {
      const res = await reviewAbsenceAction({ absenceId: id, decision });
      setMsg(res.ok ? t(`outcome.${decision}`) : t(`outcome.${res.code}`));
      if (res.ok && focused) setResolvedId(id);
      else router.refresh();
    });
  }

  return (
    <section id="pending-absence-reviews" className="card-border flex scroll-mt-20 flex-col gap-4 p-5" data-testid="manager-absences-panel">
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-lg font-semibold text-text-primary">{t("managerTitle")}</h2>
        <p className="text-meta leading-relaxed text-text-muted">{t("managerNote")}</p>
      </header>
      {!data.applied ? (
        data.readFailed ? (
          <div className="flex flex-wrap items-center gap-2" role="status" data-testid="manager-absences-read-failed">
            <p className="text-sm text-text-secondary">{tNotice("recordReadFailed")}</p>
            <HomeRetry {...retryLabels} testid="manager-absences-retry" />
          </div>
        ) : (
          <p className="text-sm text-text-muted" data-testid="manager-absences-preapply">{t("preApply")}</p>
        )
      ) : data.pending.length === 0 ? (
        <p className="text-sm text-text-secondary" data-testid="manager-absences-empty">{t("managerEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="manager-absences-list">
          {data.pending.filter((a) => a.id !== resolvedId).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-md border border-ink-600 bg-ink-800/40 p-3" data-testid="manager-absence-row">
              <PersonName name={a.workerName ?? t("unknownWorker")} workerId={a.workerId} className="text-sm font-semibold text-text-primary" />
              <span className="text-sm text-text-secondary">{t(`types.${a.absenceType}`)}</span>
              <span className="font-mono text-meta text-text-muted">{a.startDate} → {a.endDate}{a.halfDay ? ` · ${t("halfDay")}` : ""}</span>
              {advisories[a.id] ? (
                <span className="font-mono text-meta tabular-nums text-text-muted" data-testid="absence-advisory">
                  {t("balance.requestedDays", { days: advisories[a.id].requestedDays })}
                  {advisories[a.id].remainingDays !== null
                    ? ` · ${t("balance.remainingShort", { days: advisories[a.id].remainingDays as number })}`
                    : ""}
                </span>
              ) : null}
              {advisories[a.id]?.exceeds ? (
                <span className="inline-flex items-center rounded-full border border-state-warning/50 bg-state-warning/10 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-state-warning" data-testid="absence-advisory-exceeds">
                  {t("balance.exceedsNote")}
                </span>
              ) : null}
              <div className="ml-auto flex gap-2">
                <Button type="button" size="sm" disabled={pending} onClick={() => review(a.id, "approved")} data-testid="absence-approve">
                  {t("approve")}
                </Button>
                <button type="button" disabled={pending} onClick={() => review(a.id, "rejected")}
                  className="rounded-md border border-ink-500 px-3 py-1 text-xs text-text-muted hover:border-state-danger hover:text-state-danger" data-testid="absence-reject">
                  {t("reject")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {msg && <p role="status" className="text-xs text-text-secondary" data-testid="manager-absences-msg">{msg}</p>}
    </section>
  );
}
