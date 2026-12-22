"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import {
  addStageAction,
  updateStageDetailsAction,
  updateStageStatusAction,
  deleteStageAction,
  setStageResponsibleAction,
} from "@/lib/projects/stages-actions";
import {
  responsibleDisplayName,
  responsibleOutcomeKey,
  type ResponsibleOption,
  type ResponsibleOutcome,
} from "@/lib/projects/stage-responsible";
import {
  STAGE_STATUSES,
  editedStageFacts,
  localIsoDay,
  type ProjectStage,
  type ProjectStagesData,
  type StageStatus,
} from "@/lib/projects/stages-model";
import type { LearnedStageDurations } from "@/lib/projects/learned-stage-duration";
import { durationKey, type LearnedDuration } from "@/lib/workforce/learned-duration";
import { addDays } from "@/lib/planning/planning-model";
import { stageAnchorId } from "@/lib/projects/stage-gantt";

/**
 * Project stages panel (Wagon 6 — Project Operations Core, slice 1) on the
 * EXISTING manager-only project operations surface.
 *
 * Ordered sub-phases of the project. Managers add a stage, set its real status
 * (planned / in progress / blocked / done / cancelled) and record real planned
 * dates. NO fabricated progress percentage — the panel shows only real facts.
 * Pre-apply (owner-gated migration unapplied) it degrades to an honest "not
 * yet available" state; no stage is faked.
 */

const STATUS_TONE: Record<StageStatus, string> = {
  planned: "border-ink-500 text-text-secondary",
  in_progress: "border-brand-blue/40 text-brand-blue",
  blocked: "border-state-warning/40 text-state-warning",
  done: "border-state-success/40 text-state-success",
  cancelled: "border-ink-500 text-text-muted",
};

/**
 * CAL-10 — what comparable stages have really taken.
 *
 * A reading of the PAST, rendered beside the plan. It never says what this
 * stage will take: a forecast may not be presented as a fact (SEP-1), and
 * nothing here is stored — it is derived from finished stages on every
 * render. Provenance is on the line itself (how many, over what span), so
 * the number can always be asked where it came from.
 *
 * Renders nothing below the evidence threshold. A "typical" drawn from two
 * finished stages would be read as guidance no matter how it were captioned.
 */
function LearnedDurationLine({ reading }: { reading: LearnedDuration }) {
  const t = useTranslations("projectStages");
  if (reading.confidence === "insufficient" || reading.medianActualDays === null) return null;
  return (
    <p className="text-meta text-text-muted" data-testid="stage-learned-duration">
      {t("learned.median", {
        days: reading.medianActualDays,
        count: reading.observations,
      })}
      {reading.medianPlannedDays !== null
        ? ` · ${t("learned.vsPlan", { days: reading.medianPlannedDays })}`
        : ""}
      {reading.firstObservedOn && reading.lastObservedOn
        ? ` · ${reading.firstObservedOn} – ${reading.lastObservedOn}`
        : ""}
    </p>
  );
}

/** The reading for a stage, matched on the SAME normalized key the model
 *  groups by — never a second, looser match invented in the component. */
function learnedFor(
  learned: LearnedStageDurations | undefined,
  name: string,
): LearnedDuration | null {
  if (!learned || learned.status !== "ok") return null;
  const key = durationKey(name);
  if (!key) return null;
  return learned.readings.find((r) => r.key === key) ?? null;
}

/**
 * Who is responsible for this stage. Managers get a select of ONLY the
 * engagements ACTIVE in the project's organization (+ "no responsible", which
 * clears); everyone else sees the name as text. Honest states: saving, saved,
 * not authorised, setter not applied yet (calm one-liner, control disabled) —
 * never an error page and never a raw id.
 */
export function ResponsibleControl({
  stage,
  options,
  canManage,
  onDone,
}: {
  stage: ProjectStage;
  options: readonly ResponsibleOption[] | null;
  canManage: boolean;
  onDone?: (msg: string) => void;
}) {
  const t = useTranslations("projectStages");
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useState<string>(stage.responsibleEngagementId ?? "");
  const [state, setState] = useState<ResponsibleOutcome | "saving" | null>(null);
  const list = options ?? [];
  const currentName = responsibleDisplayName(list, value || null);
  const listed = value === "" || list.some((o) => o.engagementId === value);

  function save(next: string) {
    const prev = value;
    setValue(next);
    setState("saving");
    startTransition(async () => {
      const res = await setStageResponsibleAction({
        stageId: stage.id,
        engagementId: next || null,
      });
      const outcome = responsibleOutcomeKey(res);
      if (outcome !== "saved") setValue(prev); // no fake success
      setState(outcome);
      if (outcome === "saved") onDone?.(t("responsible.saved"));
    });
  }

  const text =
    currentName ?? (value ? t("responsible.unreadable") : t("responsible.none"));

  if (!canManage || options === null) {
    return (
      <p
        className="min-w-0 break-words text-xs text-text-secondary"
        data-testid="project-stage-responsible-readonly"
      >
        <span className="text-text-muted">{t("responsible.label")}: </span>
        {text}
      </p>
    );
  }

  const blocked = state === "needs_migration";
  return (
    <div className="flex flex-col gap-1" data-testid="project-stage-responsible">
      <div className="flex flex-wrap items-center gap-2">
        <label
          className="min-w-0 break-words text-meta text-text-secondary"
          htmlFor={`stage-responsible-${stage.id}`}
        >
          {t("responsible.label")}
        </label>
        <Select
          id={`stage-responsible-${stage.id}`}
          className="w-auto min-h-11 min-w-0 max-w-full max-sm:text-base"
          value={value}
          disabled={pending || blocked}
          onChange={(e) => save(e.target.value)}
          data-testid="project-stage-responsible-select"
        >
          <option value="">{t("responsible.none")}</option>
          {!listed ? <option value={value}>{t("responsible.unreadable")}</option> : null}
          {list.map((o) => (
            <option key={o.engagementId} value={o.engagementId}>
              {o.name}
            </option>
          ))}
        </Select>
      </div>
      {list.length === 0 ? (
        <p className="break-words text-meta text-text-muted" data-testid="project-stage-responsible-empty">
          {t("responsible.noOptions")}
        </p>
      ) : null}
      {state ? (
        <p
          role="status"
          className="break-words text-meta text-text-muted"
          data-testid="project-stage-responsible-state"
        >
          {state === "saving"
            ? t("responsible.saving")
            : t(`responsible.outcome.${state}`)}
        </p>
      ) : null}
    </div>
  );
}

type StageFact = "name" | "dates";

/** One recorded fact of a stage. Whoever manages the project presses it and
 *  its own fields open right under it; everyone else reads it as text. */
function StageFactButton({
  fact,
  editing,
  onPress,
  controls,
  className,
  children,
}: {
  fact: StageFact;
  editing: StageFact | null;
  onPress: (fact: StageFact, button: HTMLButtonElement) => void;
  controls: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-expanded={editing === fact}
      aria-controls={editing === fact ? controls : undefined}
      onClick={(e) => onPress(fact, e.currentTarget)}
      className={`min-h-11 min-w-0 !justify-start !px-0 text-left underline-offset-4 [overflow-wrap:anywhere] hover:!text-brand-blue hover:underline ${className}`}
      data-testid={`project-stage-edit-${fact}`}
    >
      {children}
    </Button>
  );
}

function StageFactForm({
  id,
  stage,
  fact,
  onSaved,
  onClose,
}: {
  id: string;
  stage: ProjectStage;
  fact: StageFact;
  onSaved: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("projectStages");
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(stage.name);
  const [start, setStart] = useState(stage.plannedStart ?? "");
  const [end, setEnd] = useState(stage.plannedEnd ?? "");
  const [error, setError] = useState<string | null>(null);

  function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const edited = editedStageFacts(stage, fact === "name" ? { name } : { plannedStart: start, plannedEnd: end });
    if (!edited) return onClose();
    startTransition(async () => {
      const res = await updateStageDetailsAction({ stageId: stage.id, ...edited });
      if (res.ok) onSaved();
      else setError(t(`outcome.${res.code}`));
    });
  }

  return (
    <form
      id={id}
      onSubmit={save}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className="flex flex-wrap items-center gap-2"
      data-testid={`project-stage-form-${fact}`}
    >
      {fact === "name" ? (
        <Input
          autoFocus
          required
          aria-label={t("nameLabel")}
          value={name}
          maxLength={160}
          onChange={(e) => setName(e.target.value)}
          className="w-auto min-w-40 flex-1 max-sm:min-h-11 max-sm:text-base"
        />
      ) : (
        <>
          {/* A recorded date can be moved, not removed (the update keeps the
              stored value for an empty one): left cleared, it comes back. Not
              while typing: a day half typed also reads as empty. */}
          <Input
            autoFocus
            type="date"
            required={stage.plannedStart !== null}
            aria-label={t("plannedStartLabel")}
            value={start}
            onChange={(e) => setStart(e.target.value)}
            onBlur={(e) => {
              if (!e.target.value && !e.target.validity.badInput) setStart(stage.plannedStart ?? "");
            }}
            className="w-auto max-sm:min-h-11 max-sm:text-base"
          />
          <Input
            type="date"
            required={stage.plannedEnd !== null}
            aria-label={t("plannedEndLabel")}
            value={end}
            min={start || undefined}
            onChange={(e) => setEnd(e.target.value)}
            onBlur={(e) => {
              if (!e.target.value && !e.target.validity.badInput) setEnd(stage.plannedEnd ?? "");
            }}
            className="w-auto max-sm:min-h-11 max-sm:text-base"
          />
        </>
      )}
      <Button className="min-h-11" type="submit" size="sm" disabled={pending}>
        {pending ? t("saving") : t("saveBlocked")}
      </Button>
      {error ? (
        <p role="alert" className="w-full text-xs text-state-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function StageRow({
  stage,
  learned,
  onDone,
  responsibleOptions,
  canManage,
}: {
  stage: ProjectStage;
  learned: LearnedDuration | null;
  onDone: (msg: string) => void;
  responsibleOptions: readonly ResponsibleOption[] | null;
  canManage: boolean;
}) {
  const t = useTranslations("projectStages");
  const [pending, startTransition] = useTransition();
  // `status` is what the select shows (a choice may still be waiting for a
  // blocked reason); `saved` is what the database holds, and only it drives
  // the badge — a status that was never saved is never shown as the stage's.
  const [status, setStatus] = useState<StageStatus>(stage.status);
  const [saved, setSaved] = useState<StageStatus>(stage.status);
  const [blockedReason, setBlockedReason] = useState(stage.blockedReason ?? "");
  const [editing, setEditing] = useState<StageFact | null>(null);
  const pressed = useRef<HTMLButtonElement | null>(null);
  const formId = `stage-edit-${stage.id}`;

  function press(fact: StageFact, button: HTMLButtonElement) {
    pressed.current = button;
    setEditing(editing === fact ? null : fact);
  }

  function closeForm() {
    pressed.current?.focus();
    setEditing(null);
  }

  const form = (fact: StageFact) =>
    editing === fact ? (
      <StageFactForm
        id={formId}
        stage={stage}
        fact={fact}
        onClose={closeForm}
        onSaved={() => {
          closeForm();
          onDone(t("outcome.updated"));
        }}
      />
    ) : null;
  const planned = `${t("plannedLabel")}: ${stage.plannedStart ?? "—"} → ${stage.plannedEnd ?? "—"}`;

  function applyStatus(next: StageStatus) {
    setStatus(next);
    if (next === "blocked" && !blockedReason.trim()) return; // wait for a reason
    startTransition(async () => {
      const res = await updateStageStatusAction({
        stageId: stage.id,
        status: next,
        blockedReason: next === "blocked" ? blockedReason.trim() : undefined,
        today: localIsoDay(),
      });
      if (res.ok) setSaved(next);
      else setStatus(saved); // no fake success — the select returns to the saved status
      onDone(res.ok ? t("outcome.updated") : t(`outcome.${res.code}`));
    });
  }

  function remove() {
    startTransition(async () => {
      const res = await deleteStageAction({ stageId: stage.id });
      onDone(res.ok ? t("outcome.deleted") : t(`outcome.${res.code}`));
    });
  }

  return (
    <li
      id={stageAnchorId(stage.id)}
      className="flex scroll-mt-24 flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/40 p-3 target:border-brand-blue target:ring-1 target:ring-brand-blue"
      data-testid="project-stage-row"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-meta text-text-muted">
          #{stage.stageOrder}
        </span>
        {canManage ? (
          <StageFactButton
            fact="name"
            editing={editing}
            onPress={press}
            controls={formId}
            className="flex-1 !text-text-primary"
          >
            {stage.name}
          </StageFactButton>
        ) : (
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-text-primary">
            {stage.name}
          </span>
        )}
        <span
          className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${STATUS_TONE[saved]}`}
          data-testid="project-stage-status-badge"
          data-status={saved}
        >
          {t(`statuses.${saved}`)}
        </span>
      </div>
      {form("name")}

      {learned ? <LearnedDurationLine reading={learned} /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <label className="text-meta text-text-secondary" htmlFor={`stage-status-${stage.id}`}>
          {t("statusLabel")}
        </label>
        <Select
          id={`stage-status-${stage.id}`}
          className="w-auto max-sm:min-h-11 max-sm:text-base"
          value={status}
          disabled={pending}
          onChange={(e) => applyStatus(e.target.value as StageStatus)}
          data-testid="project-stage-status-select"
        >
          {STAGE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`statuses.${s}`)}
            </option>
          ))}
        </Select>
        {canManage ? (
          <StageFactButton
            fact="dates"
            editing={editing}
            onPress={press}
            controls={formId}
            className="font-mono !text-meta !font-normal uppercase tracking-label !text-text-muted"
          >
            {planned}
          </StageFactButton>
        ) : (stage.plannedStart || stage.plannedEnd) ? (
          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
            {planned}
          </span>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={remove}
          disabled={pending}
          className="ml-auto min-h-11 text-text-muted hover:border-state-danger hover:text-state-danger"
          data-testid="project-stage-delete"
        >
          {t("delete")}
        </Button>
      </div>
      {form("dates")}

      <ResponsibleControl
        stage={stage}
        options={responsibleOptions}
        canManage={canManage}
        onDone={onDone}
      />

      {status === "blocked" && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label={t("blockedReasonLabel")}
            value={blockedReason}
            maxLength={500}
            onChange={(e) => setBlockedReason(e.target.value)}
            placeholder={t("blockedReasonPlaceholder")}
            className="w-auto flex-1 border-state-warning/40 max-sm:min-h-11 max-sm:text-base"
            data-testid="project-stage-blocked-reason"
          />
          <Button
            className="min-h-11"
            type="button"
            size="sm"
            disabled={pending || !blockedReason.trim()}
            onClick={() => applyStatus("blocked")}
          >
            {t("saveBlocked")}
          </Button>
        </div>
      )}
    </li>
  );
}

export function ProjectStagesPanel({
  projectId,
  data,
  learned,
  canManage = false,
  responsibleOptions = null,
}: {
  projectId: string;
  data: ProjectStagesData;
  /** Mirrors can_manage_project (the page's manage facts). Default false =
   *  read-only text: a surface that has not wired it never shows the picker. */
  canManage?: boolean;
  /** Eligible engagements (active in the project's organization); null = not
   *  readable → the responsible shows as text only. */
  responsibleOptions?: readonly ResponsibleOption[] | null;
  /** CAL-10. Optional: a surface that has not wired the read yet simply
   *  shows no comparison, which asserts nothing either way. */
  learned?: LearnedStageDurations;
}) {
  const router = useRouter();
  const t = useTranslations("projectStages");
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [plannedStart, setPlannedStart] = useState("");
  const [plannedEnd, setPlannedEnd] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  /**
   * CARRYING THE READING FORWARD, WITHOUT IT BECOMING A RECORD (SEP-1).
   *
   * The learned durations were already READ and already shown beside each
   * stage — what comparable finished stages actually took. Nothing carried
   * that to the moment a planner types the NEXT stage, so the loop stopped at
   * observation.
   *
   * This suggests an end date and DOES NOT FILL ONE IN. Prefilling would store
   * a forecast as a plan the instant they saved, and the plan is a commitment
   * the organization is held to. The planner clicks, or ignores it: what ends
   * up in the record is their decision, and the median that informed it stays
   * a reading.
   */
  const suggestion = (() => {
    const typed = name.trim();
    if (typed.length === 0 || plannedStart === "") return null;
    const reading = learnedFor(learned, typed);
    if (!reading || reading.medianActualDays === null) return null;
    // Inclusive day span: a 1-day stage starts and ends the same day.
    return {
      reading,
      endDate: addDays(plannedStart, reading.medianActualDays - 1),
    };
  })();

  function report(m: string) {
    setMsg(m);
    router.refresh();
  }

  function add() {
    setMsg(null);
    startTransition(async () => {
      const res = await addStageAction({
        projectId,
        name: name.trim(),
        plannedStart: plannedStart || undefined,
        plannedEnd: plannedEnd || undefined,
      });
      if (res.ok) {
        setName("");
        setPlannedStart("");
        setPlannedEnd("");
        report(t("outcome.added"));
      } else {
        report(t(`outcome.${res.code}`));
      }
    });
  }

  return (
    <section
      id="project-stages"
      className="card-border flex scroll-mt-24 flex-col gap-4 p-5"
      data-testid="project-stages-panel"
    >
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-lg font-semibold text-text-primary">
          {t("title")}
        </h2>
        {learned?.status === "unavailable" ? (
          <p className="text-meta text-text-muted" data-testid="stage-learned-unavailable">
            {t("learned.unavailable")}
          </p>
        ) : null}
      </header>

      {!data.applied ? (
        <p className="text-sm text-text-muted" data-testid="project-stages-preapply">
          {t("preApply")}
        </p>
      ) : (
        <>
          {data.stages.length === 0 ? (
            <p className="text-sm text-text-secondary" data-testid="project-stages-empty">
              {t("empty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="project-stages-list">
              {data.stages.map((s) => (
                <StageRow
                  key={s.id}
                  stage={s}
                  learned={learnedFor(learned, s.name)}
                  onDone={report}
                  responsibleOptions={responsibleOptions}
                  canManage={canManage}
                />
              ))}
            </ul>
          )}

          <div className="flex flex-col gap-2 border-t border-ink-600 pt-3">
            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
              {t("addHeading")}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label={t("nameLabel")}
                value={name}
                maxLength={160}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
                className="w-auto min-w-40 flex-1 max-sm:min-h-11 max-sm:text-base"
                data-testid="project-stage-name"
              />
              <Input
                type="date"
                aria-label={t("plannedStartLabel")}
                value={plannedStart}
                onChange={(e) => setPlannedStart(e.target.value)}
                className="w-auto max-sm:min-h-11 max-sm:text-base"
                data-testid="project-stage-planned-start"
              />
              <Input
                type="date"
                aria-label={t("plannedEndLabel")}
                value={plannedEnd}
                onChange={(e) => setPlannedEnd(e.target.value)}
                className="w-auto max-sm:min-h-11 max-sm:text-base"
                data-testid="project-stage-planned-end"
              />
              {suggestion ? (
                <div
                  className="flex flex-wrap items-center gap-2 text-meta text-text-muted"
                  data-testid="project-stage-duration-suggestion"
                >
                  <span>
                    {t("learned.suggest", {
                      days: suggestion.reading.medianActualDays as number,
                      observations: suggestion.reading.observations,
                      date: suggestion.endDate,
                    })}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setPlannedEnd(suggestion.endDate)}
                    data-testid="project-stage-duration-suggestion-apply"
                    className="min-h-11"
                  >
                    {t("learned.suggestApply")}
                  </Button>
                </div>
              ) : null}
              <Button
                className="min-h-11"
                type="button"
                size="sm"
                disabled={pending || name.trim().length === 0}
                onClick={add}
                data-testid="project-stage-add"
              >
                {pending ? t("saving") : t("add")}
              </Button>
            </div>
          </div>
        </>
      )}

      {msg && (
        <p className="text-xs text-text-secondary" data-testid="project-stages-msg">
          {msg}
        </p>
      )}
    </section>
  );
}
