"use client";

import { useActionState, useRef, useState } from "react";

import { InlineConfirm } from "@/components/ui/InlineConfirm";

import {
  createCohortAction,
  createProgramAction,
  decideCohortJoinAction,
  setCohortJoinRequestsAction,
  setCohortMemberAction,
  updateProgramAction,
  type ProgramActionState,
} from "@/lib/education/program-actions";

const IDLE: ProgramActionState = { status: "idle" };

export type ProgramFormLabels = {
  readonly programName: string;
  readonly targetProfession: string;
  readonly noProfession: string;
  readonly educationType: string;
  readonly noType: string;
  readonly description: string;
  readonly createProgram: string;
  readonly editProgram: string;
  readonly saveProgram: string;
  readonly setDirectionHint: string;
  readonly cohortName: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly createCohort: string;
  readonly assignLearner: string;
  readonly chooseLearner: string;
  readonly assign: string;
  readonly remove: string;
  readonly openRequests: string;
  readonly closeRequests: string;
  readonly requestsOpenHint: string;
  readonly accept: string;
  readonly acceptConfirm: string;
  readonly cancel: string;
  readonly decline: string;
  readonly saving: string;
  readonly saved: string;
  readonly forbidden: string;
  readonly invalid: string;
  readonly error: string;
};

const inputCls =
  "min-h-11 w-full rounded-md border border-ink-500 bg-ink-800 px-3 py-2 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-brand-blue";
const btnCls =
  "inline-flex min-h-11 items-center rounded-md bg-gradient-cta px-3 py-1.5 text-xs font-semibold text-text-on-brand transition-opacity hover:opacity-90 disabled:opacity-60";

function StateLine({ state, labels }: { state: ProgramActionState; labels: ProgramFormLabels }) {
  if (state.status === "idle") return null;
  if (state.status === "ok") return <p className="text-xs text-text-secondary" data-testid="program-form-saved">{labels.saved}</p>;
  if (state.status === "forbidden") return <p className="text-xs text-state-danger" role="alert">{labels.forbidden}</p>;
  if (state.status === "invalid") return <p className="text-xs text-state-danger" role="alert">{labels.invalid}</p>;
  return <p className="text-xs text-state-danger" role="alert">{labels.error}</p>;
}

export function CreateProgramForm({
  organizationId,
  professions,
  educationTypes,
  labels,
}: {
  readonly organizationId: string;
  readonly professions: ReadonlyArray<{ slug: string; label: string }>;
  readonly educationTypes: ReadonlyArray<{ slug: string; label: string }>;
  readonly labels: ProgramFormLabels;
}) {
  const [state, action, pending] = useActionState(createProgramAction, IDLE);
  return (
    <form action={action} className="flex flex-col gap-2" data-testid="create-program-form">
      <input type="hidden" name="organizationId" value={organizationId} readOnly />
      <label className="flex flex-col gap-1 text-xs text-text-secondary">
        {labels.programName}
        <input name="name" required minLength={2} maxLength={160} className={inputCls} data-testid="program-name" />
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-secondary">
        {labels.targetProfession}
        <select name="targetProfessionSlug" className={inputCls} data-testid="program-profession" defaultValue="">
          <option value="">{labels.noProfession}</option>
          {professions.map((p) => (
            <option key={p.slug} value={p.slug}>{p.label}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-secondary">
        {labels.educationType}
        <select name="educationTypeSlug" className={inputCls} defaultValue="">
          <option value="">{labels.noType}</option>
          {educationTypes.map((e) => (
            <option key={e.slug} value={e.slug}>{e.label}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-secondary">
        {labels.description}
        <textarea name="description" maxLength={2000} rows={2} className={inputCls} />
      </label>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={btnCls} data-testid="program-create">
          {pending ? labels.saving : labels.createProgram}
        </button>
        <StateLine state={state} labels={labels} />
      </div>
    </form>
  );
}

/**
 * CORRECT a programme that already exists.
 *
 * `education_programs` had one writer and no update path, so every field was
 * fixed at creation. That is not cosmetic: the target profession is what
 * activates the live employer-demand count beside the programme, and an
 * institution that skipped it once could never aim at the market afterwards.
 *
 * Collapsed by default — correcting is the rarer act, and an always-open edit
 * form would read as the programme being unfinished. The fields are prefilled
 * with what is there now, and an empty select CLEARS the value, because the
 * form always submits all four.
 */
export function EditProgramForm({
  program,
  professions,
  educationTypes,
  labels,
}: {
  readonly program: {
    readonly id: string;
    readonly name: string;
    readonly targetProfessionSlug: string | null;
    readonly educationTypeSlug: string | null;
    readonly description: string | null;
  };
  readonly professions: ReadonlyArray<{ slug: string; label: string }>;
  readonly educationTypes: ReadonlyArray<{ slug: string; label: string }>;
  readonly labels: ProgramFormLabels;
}) {
  const [state, action, pending] = useActionState(updateProgramAction, IDLE);
  return (
    <details className="rounded-md border border-ink-600 p-2" data-testid={`edit-program-${program.id}`}>
      <summary className="min-h-11 cursor-pointer content-center text-xs text-text-secondary">{labels.editProgram}</summary>
      <form action={action} className="mt-2 flex flex-col gap-2">
        <input type="hidden" name="programId" value={program.id} readOnly />
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          {labels.programName}
          <input
            name="name"
            required
            minLength={2}
            maxLength={160}
            defaultValue={program.name}
            className={inputCls}
            data-testid={`edit-program-name-${program.id}`}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          {labels.targetProfession}
          <select
            name="targetProfessionSlug"
            className={inputCls}
            defaultValue={program.targetProfessionSlug ?? ""}
            data-testid={`edit-program-profession-${program.id}`}
          >
            <option value="">{labels.noProfession}</option>
            {professions.map((p) => (
              <option key={p.slug} value={p.slug}>{p.label}</option>
            ))}
          </select>
        </label>
        {/* Says what the empty field COSTS, at the moment it can be filled.
            Without this the programme reads "no direction" and the person is
            never told that a direction is what shows them live market demand. */}
        {program.targetProfessionSlug === null ? (
          <p className="text-xs leading-relaxed text-text-muted" data-testid={`edit-program-direction-hint-${program.id}`}>
            {labels.setDirectionHint}
          </p>
        ) : null}
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          {labels.educationType}
          <select
            name="educationTypeSlug"
            className={inputCls}
            defaultValue={program.educationTypeSlug ?? ""}
          >
            <option value="">{labels.noType}</option>
            {educationTypes.map((e) => (
              <option key={e.slug} value={e.slug}>{e.label}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          {labels.description}
          <textarea name="description" maxLength={2000} rows={2} defaultValue={program.description ?? ""} className={inputCls} />
        </label>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={pending} className={btnCls} data-testid={`edit-program-save-${program.id}`}>
            {pending ? labels.saving : labels.saveProgram}
          </button>
          <StateLine state={state} labels={labels} />
        </div>
      </form>
    </details>
  );
}

export function CreateCohortForm({ programId, labels }: { readonly programId: string; readonly labels: ProgramFormLabels }) {
  const [state, action, pending] = useActionState(createCohortAction, IDLE);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2" data-testid={`create-cohort-form-${programId}`}>
      <input type="hidden" name="programId" value={programId} readOnly />
      <label className="flex min-w-[10rem] flex-1 flex-col gap-1 text-xs text-text-secondary">
        {labels.cohortName}
        <input name="name" required minLength={1} maxLength={120} className={inputCls} data-testid={`cohort-name-${programId}`} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-secondary">
        {labels.startsOn}
        <input name="startsOn" type="date" className={inputCls} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-secondary">
        {labels.endsOn}
        <input name="endsOn" type="date" className={inputCls} />
      </label>
      <button type="submit" disabled={pending} className={btnCls} data-testid={`cohort-create-${programId}`}>
        {pending ? labels.saving : labels.createCohort}
      </button>
      <StateLine state={state} labels={labels} />
    </form>
  );
}

export function AssignLearnerForm({
  cohortId,
  learners,
  labels,
}: {
  readonly cohortId: string;
  readonly learners: ReadonlyArray<{ profileId: string; label: string }>;
  readonly labels: ProgramFormLabels;
}) {
  const [state, action, pending] = useActionState(setCohortMemberAction, IDLE);
  if (learners.length === 0) return null;
  return (
    <form action={action} className="flex flex-wrap items-end gap-2" data-testid={`assign-learner-form-${cohortId}`}>
      <input type="hidden" name="cohortId" value={cohortId} readOnly />
      <input type="hidden" name="status" value="active" readOnly />
      <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs text-text-secondary">
        {labels.assignLearner}
        <select name="profileId" required className={inputCls} defaultValue="" data-testid={`assign-learner-select-${cohortId}`}>
          <option value="" disabled>{labels.chooseLearner}</option>
          {learners.map((l) => (
            <option key={l.profileId} value={l.profileId}>{l.label}</option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={pending} className={btnCls} data-testid={`assign-learner-submit-${cohortId}`}>
        {pending ? labels.saving : labels.assign}
      </button>
      <StateLine state={state} labels={labels} />
    </form>
  );
}

/**
 * Takes a learner out of a group. Named after the member (every chip used to
 * carry the same bare "remove"), 44 px, and behind the ONE inline
 * confirmation, because a misplaced tap on a phone ended a membership.
 */
export function RemoveMemberButton({
  cohortId,
  profileId,
  removeName,
  removeQuestion,
  labels,
}: {
  readonly cohortId: string;
  readonly profileId: string;
  /** "Remove {name}" — the control's accessible name. */
  readonly removeName: string;
  /** "Remove {name} from this group?" — the confirm step's question. */
  readonly removeQuestion: string;
  readonly labels: ProgramFormLabels;
}) {
  const [, action, pending] = useActionState(setCohortMemberAction, IDLE);
  const formRef = useRef<HTMLFormElement | null>(null);
  return (
    <form ref={formRef} action={action} className="inline-flex">
      <input type="hidden" name="cohortId" value={cohortId} readOnly />
      <input type="hidden" name="profileId" value={profileId} readOnly />
      <input type="hidden" name="status" value="left" readOnly />
      <InlineConfirm
        label={labels.remove}
        ariaLabel={removeName}
        question={removeQuestion}
        confirmLabel={labels.remove}
        cancelLabel={labels.cancel}
        onConfirm={() => formRef.current?.requestSubmit()}
        disabled={pending}
        touch
        className="inline-flex min-h-11 min-w-11 items-center justify-center text-xs text-text-muted hover:text-text-secondary hover:underline"
        testId={`cohort-member-remove-${cohortId}-${profileId}`}
      />
    </form>
  );
}

/** J-12: open or close this group for learners' join requests. */
export function JoinRequestsToggle({
  cohortId,
  open,
  labels,
}: {
  readonly cohortId: string;
  readonly open: boolean;
  readonly labels: ProgramFormLabels;
}) {
  const [state, action, pending] = useActionState(setCohortJoinRequestsAction, IDLE);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2" data-testid={`cohort-join-toggle-${cohortId}`}>
      <input type="hidden" name="cohortId" value={cohortId} readOnly />
      <input type="hidden" name="open" value={open ? "false" : "true"} readOnly />
      {open ? <span className="text-meta text-text-secondary">{labels.requestsOpenHint}</span> : null}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex min-h-11 items-center text-xs text-brand-blue hover:underline disabled:opacity-60"
        data-testid={`cohort-join-toggle-submit-${cohortId}`}
      >
        {pending ? labels.saving : open ? labels.closeRequests : labels.openRequests}
      </button>
      <StateLine state={state} labels={labels} />
    </form>
  );
}

/** J-12: the institution's authorised person accepts or declines one learner's request. */
export function DecideJoinRequest({
  cohortId,
  profileId,
  labels,
}: {
  readonly cohortId: string;
  readonly profileId: string;
  readonly labels: ProgramFormLabels;
}) {
  const [state, action, pending] = useActionState(decideCohortJoinAction, IDLE);
  // Accepting creates a student relationship, so it takes a second, explicit
  // click; declining stays one click.
  //
  // Every button has its own `key`, and the two toggles prevent the default:
  // without that React REUSES the clicked DOM <button> for the button that
  // replaces it in the same position. The state flip runs inside the click, so
  // the browser's default action then saw a `type="submit"` button — "Accept"
  // submitted the accept at once (no confirm step), and "Cancel" would have
  // submitted a DECLINE (production walk 41603432961).
  const [confirming, setConfirming] = useState(false);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2" data-testid={`cohort-join-decide-${cohortId}-${profileId}`}>
      <input type="hidden" name="cohortId" value={cohortId} readOnly />
      <input type="hidden" name="profileId" value={profileId} readOnly />
      {confirming ? (
        <>
          <button
            key="accept-confirm"
            type="submit"
            name="decision"
            value="accept"
            disabled={pending}
            className={btnCls}
            data-testid={`cohort-join-accept-confirm-${cohortId}-${profileId}`}
          >
            {labels.acceptConfirm}
          </button>
          <button
            key="accept-cancel"
            type="button"
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              setConfirming(false);
            }}
            className="inline-flex min-h-11 items-center text-xs text-text-muted hover:text-text-secondary hover:underline disabled:opacity-60"
          >
            {labels.cancel}
          </button>
        </>
      ) : (
        <>
          <button
            key="accept"
            type="button"
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              setConfirming(true);
            }}
            className={btnCls}
            data-testid={`cohort-join-accept-${cohortId}-${profileId}`}
          >
            {labels.accept}
          </button>
          <button
            key="decline"
            type="submit"
            name="decision"
            value="decline"
            disabled={pending}
            className="inline-flex min-h-11 items-center text-xs text-text-muted hover:text-text-secondary hover:underline disabled:opacity-60"
            data-testid={`cohort-join-decline-${cohortId}-${profileId}`}
          >
            {labels.decline}
          </button>
        </>
      )}
      <StateLine state={state} labels={labels} />
    </form>
  );
}
