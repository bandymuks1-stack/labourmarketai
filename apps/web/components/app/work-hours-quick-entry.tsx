"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { PersonName } from "@/components/app/identity/person-name";
import { TimesheetImportReview } from "@/components/app/timesheet-import-review";
import {
  recordAllocationAction,
  recordCorrectionAction,
} from "@/lib/work-hours/allocations-actions";
import type { AllocationActionState } from "@/lib/work-hours/allocations-actions";
import { duplicateSavePress } from "@/lib/work-hours/allocations-model";
import type {
  HoursPageEntry,
  HoursPageObject,
  HoursPageWorker,
} from "@/lib/work-hours/hours-page-data";
import { UnconnectedPeopleNotice } from "@/components/app/unconnected-people";
import { Link as LocaleLink } from "@/lib/i18n/navigation";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { DisplayedWorkspaceField } from "@/components/app/workspace/displayed-workspace-field";
import { LAST_DATE } from "@/lib/time/last-date";

/**
 * QUICK ENTRY — built for a site manager entering a whole crew on a phone.
 *
 * The shape of the real task drove every decision here. An operator does not
 * fill one form and leave; they enter twenty people, mostly on the same date
 * and often on the same object, standing up, with one thumb. So:
 *
 *   * DATE AND OBJECT PERSIST after a save. They are the fields that repeat
 *     across a crew, and re-picking them twenty times is the whole reason
 *     paper still wins.
 *   * ONLY THE WORKER AND HOURS RESET. Those are what actually differ per
 *     person, and leaving a previous worker selected is how somebody's hours
 *     get recorded against the wrong name.
 *   * "SAME WORKER — ANOTHER OBJECT" keeps the worker and clears the object,
 *     which is the exact Vitalii case: 8 h on 01, then 2 h on 05.
 *   * OBJECTS ARE TAP TARGETS, not a dropdown, tinted so they are told apart
 *     by colour before they are read.
 *
 * Convenience never writes anything by itself. Every allocation is one
 * deliberate Save, and an identical entry within two minutes raises a warning
 * the operator can override — because two identical allocations are also a
 * legitimate morning and afternoon shift, and only the person standing there
 * knows which it is.
 *
 * A WRONG NUMBER CAN BE PUT RIGHT, and nothing is destroyed doing it. Until
 * now every row on this list was final: `recordCorrectionAction` — which
 * writes a NEW row carrying `correction_of` and stamps the original's
 * `superseded_by`, so both numbers and the link between them survive — had no
 * control anywhere, and hours somebody is paid from could only ever be added.
 * Each entry now opens in place with its own values; saving supersedes the
 * original, which leaves the list because every read here already filters
 * `superseded_by is null`. There is still no delete path, here or in the
 * database.
 */

const INITIAL: AllocationActionState = { status: "idle" };

export function WorkHoursQuickEntry({
  workDate,
  workers,
  objects,
  entries,
  dayTotal,
}: {
  workDate: string;
  workers: readonly HoursPageWorker[];
  objects: readonly HoursPageObject[];
  entries: readonly HoursPageEntry[];
  dayTotal: number;
}) {
  const t = useTranslations("workHours");
  const router = useRouter();
  const searchParams = useSearchParams();
  const [state, action, pending] = useActionState(recordAllocationAction, INITIAL);
  const [correction, correctAction, correctPending] = useActionState(
    recordCorrectionAction,
    INITIAL,
  );
  /** The entry open for correction — one at a time, never a bulk edit. */
  const [correcting, setCorrecting] = useState<string | null>(null);

  const [date, setDate] = useState(workDate);
  const [workerId, setWorkerId] = useState("");
  const [objectId, setObjectId] = useState("");
  const [hours, setHours] = useState("");
  const [note, setNote] = useState("");
  const hoursRef = useRef<HTMLInputElement>(null);

  // What the operator just saved, so a repeat of the SAME shape can be
  // questioned once rather than blocked forever.
  const lastSaved = useRef<string | null>(null);
  const [duplicateArmed, setDuplicateArmed] = useState(false);
  const signature = `${workerId}|${date}|${objectId}|${hours}`;

  useEffect(() => {
    if (state.status !== "saved") return;
    lastSaved.current = signature;
    setDuplicateArmed(false);
    // Keep date + object (they repeat across a crew); clear who and how much.
    setWorkerId("");
    setHours("");
    setNote("");
    router.refresh();
    // signature is intentionally not a dependency: this must run once per
    // save, not whenever the operator edits a field afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, router]);

  useEffect(() => {
    if (correction.status !== "saved") return;
    setCorrecting(null);
    router.refresh();
  }, [correction, router]);

  const workersById = useMemo(
    () => new Map(workers.map((w) => [w.workerId, w])),
    [workers],
  );
  const selectedWorker = workersById.get(workerId) ?? null;

  const wouldRepeatLastSave =
    lastSaved.current !== null && lastSaved.current === signature;
  const blockedByDuplicate = wouldRepeatLastSave && !duplicateArmed;

  const errorText = (s: AllocationActionState): string | null => {
    if (s.status === "invalid") {
      if (s.field === "hours") {
        return s.problem === "not-a-quarter"
          ? t("errors.quarter")
          : t("errors.hours");
      }
      return t(`errors.${s.field}`);
    }
    if (s.status === "not-authorized") return t("errors.notAuthorized");
    if (s.status === "needs-migration") return t("states.needsMigration");
    if (s.status === "error") return t("errors.generic");
    return null;
  };
  const error = errorText(state);
  // A refused correction reports in its own row, never on the entry form.
  const correctionError = errorText(correction);

  // `?import=1` swaps the entry form for the TIMESHEET IMPORT surface — the
  // same screen, because a historical monthly grid and today's quick entry
  // produce the exact same canonical facts (work_hour_allocations), just in
  // bulk and with a human-reviewed interpretation step in between. It renders
  // only here, on the employer/manager `ok` branch this component requires.
  // With nobody connected there is no one to match a row to, so neither the
  // import nor the entry form is offered: the screen says so instead.
  const noWorkers = workers.length === 0;
  if (searchParams.get("import") === "1" && !noWorkers) {
    return (
      <div className="flex w-full flex-col gap-5">
        <Link
          href={`?d=${workDate}`}
          className="self-start text-sm underline underline-offset-4"
          data-testid="hours-import-back"
        >
          {t("import.backToEntry")}
        </Link>
        <TimesheetImportReview workers={workers} objects={objects} />
      </div>
    );
  }

  return (
    // `grid-cols-1` (= minmax(0, 1fr)) is load-bearing: with no template the
    // phone got one implicit `auto` column that grew to the min-content of
    // the widest child, so a day with one long entry line made the whole
    // screen 620px wide at 390px and pushed Save off-screen (UX review
    // 2026-10-24).
    <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:items-start">
      <div className="flex flex-wrap gap-x-6 gap-y-2 lg:col-span-2">
        {noWorkers ? null : (
          <Link
            href="?import=1"
            className="self-start text-sm underline underline-offset-4"
            data-testid="hours-import-link"
          >
            {t("import.entryLink")}
          </Link>
        )}
        <LocaleLink
          href={keepWorkspaceParam("/dashboard/reports?view=hours", searchParams.get("org")) as "/dashboard"}
          className="self-start text-sm underline underline-offset-4"
          data-testid="hours-export-link"
        >
          {t("exportLink")}
        </LocaleLink>
      </div>
      {noWorkers ? <UnconnectedPeopleNotice noWorkers /> : <form
        action={action}
        className="flex flex-col gap-4 rounded-card border border-ink-600 bg-surface-1/40 p-4 sm:p-5"
      >
        <DisplayedWorkspaceField />
        {/* The server reads only these. `entered_by` is never a form field —
            it is taken from the session, so an operator cannot be recorded as
            somebody else. */}
        <input type="hidden" name="work_date" value={date} />
        <input type="hidden" name="worker_id" value={workerId} />
        <input type="hidden" name="work_object_id" value={objectId} />

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t("date")}</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            max={LAST_DATE}
            className="min-h-12 rounded-md border border-border-subtle bg-surface-1 px-3 text-base"
          />
        </label>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="hours-worker" className="text-sm font-medium">
            {t("worker")}
          </label>
          <select
            id="hours-worker"
            value={workerId}
            onChange={(e) => setWorkerId(e.target.value)}
            className="min-h-12 rounded-md border border-border-subtle bg-surface-1 px-3 text-base"
            data-testid="hours-worker-select"
          >
            <option value="">{t("selectWorker")}</option>
            {workers.map((w) => (
              <option key={w.workerId} value={w.workerId}>
                {w.name}
                {w.dayTotal > 0 ? ` · ${w.dayTotal} h` : ""}
              </option>
            ))}
          </select>
          {selectedWorker && selectedWorker.dayTotal > 0 ? (
            // The running total for this person today — the number that tells
            // an operator whether they have already entered them.
            <span className="text-xs text-text-secondary" data-testid="hours-worker-day-total">
              {t("dayTotal")}: {selectedWorker.dayTotal} h
            </span>
          ) : null}
          <UnconnectedPeopleNotice noWorkers={false} />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t("object")}</span>
          <div className="flex flex-wrap gap-2" data-testid="hours-object-picker">
            {objects.map((o) => {
              const selected = o.id === objectId;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setObjectId(selected ? "" : o.id)}
                  aria-pressed={selected}
                  data-testid={`hours-object-${o.id}`}
                  className={`min-h-12 min-w-16 rounded-md border-2 px-4 text-base font-semibold transition ${
                    selected ? "text-white" : "bg-surface-1 text-text-primary"
                  }`}
                  style={{
                    borderColor: o.tint,
                    backgroundColor: selected ? o.tint : undefined,
                  }}
                >
                  {o.name}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t("hours")}</span>
          <input
            ref={hoursRef}
            name="hours"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            // `decimal` rather than `numeric`: a Lithuanian phone keypad must
            // be able to produce the comma this form accepts.
            inputMode="decimal"
            placeholder={t("hoursHint")}
            className="min-h-12 rounded-md border border-border-subtle bg-surface-1 px-3 text-base"
            data-testid="hours-input"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t("note")}</span>
          <input
            name="note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="min-h-12 rounded-md border border-border-subtle bg-surface-1 px-3 text-base"
            data-testid="hours-note"
          />
        </label>

        {blockedByDuplicate ? (
          <p
            className="rounded-md border border-dashed border-state-warning/50 px-3 py-2 text-sm"
            data-testid="hours-duplicate-warning"
            role="status"
          >
            {t("duplicateWarning")}
          </p>
        ) : null}

        {error ? (
          <p className="text-sm text-state-danger" role="alert" data-testid="hours-error">
            {error}
          </p>
        ) : null}
        {state.status === "saved" && !error ? (
          <p className="text-sm text-state-success" role="status" data-testid="hours-saved">
            {t("saved")}
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <button
            type="submit"
            disabled={pending}
            onClick={(e) => {
              // A repeat of the exact last save arms the warning instead of
              // writing. The SECOND press goes through — the operator, not the
              // form, decides whether it is a mistake or a second shift.
              if (duplicateSavePress(wouldRepeatLastSave, duplicateArmed) === "arm") {
                e.preventDefault();
                setDuplicateArmed(true);
              }
            }}
            className="min-h-12 rounded-md bg-brand-blue px-4 text-base font-semibold text-text-on-brand disabled:opacity-60"
            data-testid="hours-save"
          >
            {pending ? t("saving") : t("save")}
          </button>

          {state.status === "saved" ? (
            <button
              type="button"
              onClick={() => {
                // The Vitalii case, as one tap: keep the person, clear where.
                setWorkerId(state.workerId);
                setObjectId("");
                setHours("");
                hoursRef.current?.focus();
              }}
              className="min-h-12 rounded-md border border-border-subtle px-4 text-base"
              data-testid="hours-add-another"
            >
              {t("addAnother")}
            </button>
          ) : null}
        </div>
      </form>}

      <section
        className="flex flex-col gap-3 rounded-card border border-ink-600 bg-surface-1/40 p-4 sm:p-5"
        data-testid="hours-entries"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-lg font-semibold tracking-tight text-text-primary">{t("entriesTitle")}</h2>
          <span
            className="rounded-full border border-ink-500 px-2.5 py-1 font-mono text-meta tabular-nums text-text-primary"
            data-testid="hours-day-total"
          >
            {t("dayTotal")}: {dayTotal} h
          </span>
        </div>
        {entries.length === 0 ? (
          <p className="text-sm text-text-secondary">{t("noEntries")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {entries.map((e) => (
              <li
                key={e.id}
                className="flex flex-col gap-2 rounded-md border border-border-subtle p-3"
                data-testid="hours-entry"
              >
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden
                    className="h-8 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: e.objectTint }}
                  />
                  {/* The entry WRAPS rather than truncates: the note is the
                      operator's own words and is read here, not opened. */}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <PersonName name={e.workerName} workerId={e.workerId} className="break-words text-sm font-medium" />
                    <span className="break-words text-xs text-text-secondary">
                      {e.objectName}
                      {e.note ? ` · ${e.note}` : ""}
                      {e.enteredForSomeoneElse ? ` · ${t("enteredForSomeoneElse")}` : ""}
                      {e.rejected ? ` · ${t("rejectedNotCounted")}` : ""}
                    </span>
                  </span>
                  <span
                    className={`ml-auto shrink-0 text-base font-semibold tabular-nums ${e.rejected ? "text-text-muted line-through" : ""}`}
                  >
                    {e.hours} h
                  </span>
                  <button
                    type="button"
                    onClick={() => setCorrecting(correcting === e.id ? null : e.id)}
                    data-testid={`hours-correct-${e.id}`}
                    aria-expanded={correcting === e.id}
                    className="shrink-0 rounded-md border border-border-subtle px-2 py-1 text-xs text-text-secondary underline-offset-4 hover:underline"
                  >
                    {correcting === e.id ? t("correctCancel") : t("correct")}
                  </button>
                </div>

                {correcting === e.id ? (
                  <form
                    action={correctAction}
                    className="flex flex-col gap-2 border-t border-border-subtle pt-2"
                    data-testid="hours-correction-form"
                  >
                    {/* Nothing here re-opens WHO or WHEN: a correction fixes
                        what was recorded, and moving a record onto another
                        person or day is a different act entirely. */}
                    <input type="hidden" name="original_id" value={e.id} />
                    <input type="hidden" name="worker_id" value={e.workerId} />
                    <input type="hidden" name="work_date" value={workDate} />
                    <p className="text-xs text-text-secondary">{t("correctHint")}</p>
                    <div className="flex flex-wrap gap-2">
                      <label className="flex flex-col gap-1 text-xs">
                        {t("object")}
                        <select
                          name="work_object_id"
                          defaultValue={e.workObjectId}
                          className="rounded-md border border-border-subtle bg-transparent px-2 py-1.5 text-sm"
                        >
                          {objects.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="flex flex-col gap-1 text-xs">
                        {t("hours")}
                        <input
                          name="hours"
                          type="text"
                          inputMode="decimal"
                          defaultValue={String(e.hours)}
                          className="w-24 rounded-md border border-border-subtle bg-transparent px-2 py-1.5 text-sm tabular-nums"
                        />
                      </label>
                      <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs">
                        {t("note")}
                        <input
                          name="note"
                          type="text"
                          defaultValue={e.note ?? ""}
                          className="rounded-md border border-border-subtle bg-transparent px-2 py-1.5 text-sm"
                        />
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={correctPending}
                      data-testid="hours-correction-save"
                      className="self-start rounded-md border border-border-subtle px-3 py-1.5 text-sm font-medium disabled:opacity-60"
                    >
                      {correctPending ? t("saving") : t("save")}
                    </button>
                    {correctionError ? (
                      <p className="text-xs text-state-danger" role="alert">
                        {correctionError}
                      </p>
                    ) : null}
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
