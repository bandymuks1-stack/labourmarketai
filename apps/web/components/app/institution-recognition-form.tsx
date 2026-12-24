"use client";

import { useActionState, useState } from "react";

import { Link } from "@/lib/i18n/navigation";

import { recordRecognitionAction } from "@/lib/education/recognition-actions";
import type { EvidenceBySubject } from "@/lib/education/recognition-evidence-model";
import type { RecognitionActionState } from "@/lib/education/recognition-model";
import {
  filterRequirementOptions,
  requirementKeyMode,
  type RequirementCatalogue,
  type RequirementKind,
  type RequirementTruncation,
} from "@/lib/education/recognition-requirements-model";
import { LAST_DATE } from "@/lib/time/last-date";

const IDLE: RecognitionActionState = { status: "idle" };

export type RecognitionFormLabels = {
  readonly title: string;
  readonly hint: string;
  readonly subject: string;
  readonly chooseSubject: string;
  readonly kind: string;
  readonly kindDocument: string;
  readonly kindSkill: string;
  readonly kindProfession: string;
  readonly key: string;
  /** Label of the search box that narrows the requirement list. */
  readonly keySearch: string;
  /** First, disabled option of the requirement list. */
  readonly keyChoose: string;
  /** Said when the search leaves nothing to choose. */
  readonly keyNoMatch: string;
  /** Said when the registry of this kind could not be read: the key is typed instead. */
  readonly keyCatalogueUnavailable: string;
  /** Button: leave the list and type the key by hand. */
  readonly keyManual: string;
  /** Button: go back to choosing from the list. */
  readonly keyUseList: string;
  /** Under the typed key when a list exists: what the box accepts. */
  readonly keyManualHint: string;
  /** Said when a registry holds more rows than the list shows. */
  readonly keyListCapped: string;
  readonly country: string;
  readonly evidence: string;
  readonly evidenceHint: string;
  readonly evidenceChooseLearner: string;
  readonly evidenceNone: string;
  /** The way out of "nothing signed off yet": the review inbox. */
  readonly evidenceReviewLink: string;
  readonly evidenceUnavailable: string;
  readonly evidenceRecorded: string;
  readonly evidenceConfirmed: string;
  readonly decision: string;
  readonly recognised: string;
  readonly notRecognised: string;
  readonly validFrom: string;
  readonly validUntil: string;
  readonly note: string;
  readonly submit: string;
  readonly saving: string;
  readonly ok: string;
  readonly needsMigration: string;
  readonly forbidden: string;
  readonly invalid: string;
  readonly error: string;
};

const inputCls =
  "min-h-11 w-full rounded-md border border-ink-500 bg-ink-800 px-3 py-2 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-brand-blue";
const btnCls =
  "inline-flex min-h-11 items-center rounded-md bg-gradient-cta px-3 py-1.5 text-xs font-semibold text-text-on-brand transition-opacity hover:opacity-90 disabled:opacity-60";

function Outcome({ state, labels }: { state: RecognitionActionState; labels: RecognitionFormLabels }) {
  switch (state.status) {
    case "idle":
      return null;
    case "ok":
      return <p className="text-xs text-text-secondary" data-testid="recognition-ok">{labels.ok}</p>;
    case "needs_migration":
      return <p className="text-xs text-state-warning" role="alert" data-testid="recognition-needs-migration">{labels.needsMigration}</p>;
    case "forbidden":
      return <p className="text-xs text-state-danger" role="alert">{labels.forbidden}</p>;
    case "invalid":
      return <p className="text-xs text-state-danger" role="alert">{labels.invalid}</p>;
    default:
      return <p className="text-xs text-state-danger" role="alert">{labels.error}</p>;
  }
}

/**
 * SKL-9 assessor form. Shows, before anything is submitted, that the register
 * behind it is not switched on: a submission is refused with an explicit
 * `needs_migration` outcome, never reported as saved.
 */
export function RecordRecognitionForm({
  organizationId,
  learners,
  evidence,
  requirements,
  requirementsTruncated,
  initialRequirement,
  labels,
}: {
  readonly organizationId: string;
  readonly learners: ReadonlyArray<{ profileId: string; label: string }>;
  /** Citable entries per learner; `null` when they could not be read. */
  readonly evidence: EvidenceBySubject | null;
  /** The existing registries per kind; `null` for a kind that could not be read. */
  readonly requirements: RequirementCatalogue;
  /** Per kind: the registry holds more rows than the list shows. */
  readonly requirementsTruncated?: RequirementTruncation;
  /**
   * A requirement already recorded (when an existing recognition is edited).
   * A key not in the list opens the manual box with that key, so it is kept.
   */
  readonly initialRequirement?: { readonly kind: RequirementKind; readonly key: string };
  readonly labels: RecognitionFormLabels;
}) {
  const [state, action, pending] = useActionState(recordRecognitionAction, IDLE);
  const [subject, setSubject] = useState("");
  // Picks belong to one learner: changing the learner clears them, so an entry
  // of person A can never ride along on a decision about person B.
  const [picked, setPicked] = useState<readonly string[]>([]);
  // The requirement is chosen from the registry of its kind, so the key is a
  // slug that exists and the learner's CV names it; changing the kind clears it.
  // The list is the main path; "enter the key manually" keeps every key that
  // could be typed before (free-typed, deactivated, beyond the list) enterable.
  const [kind, setKind] = useState<RequirementKind>(initialRequirement?.kind ?? "document_type");
  const [key, setKey] = useState(initialRequirement?.key ?? "");
  const [query, setQuery] = useState("");
  const [manual, setManual] = useState(
    () => requirementKeyMode(requirements[initialRequirement?.kind ?? "document_type"], initialRequirement?.key ?? "") === "manual",
  );
  const catalogue = requirements[kind];
  const hasList = catalogue !== null && catalogue.length > 0;
  const capped = hasList && requirementsTruncated?.[kind] === true;
  const shownRequirements = catalogue ? filterRequirementOptions(catalogue, query, key) : [];
  if (learners.length === 0) return null;
  const options = subject && evidence ? (evidence[subject] ?? []) : [];
  const togglePick = (id: string) =>
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  return (
    <section aria-labelledby="institution-recognition-title" data-testid="record-recognition">
      <h1 id="institution-recognition-title" className="font-display text-lg font-semibold text-text-primary">{labels.title}</h1>
      <form action={action} className="mt-3 flex flex-col gap-2">
        <p className="text-sm leading-relaxed text-text-secondary">{labels.hint}</p>
        <input type="hidden" name="assessorOrganizationId" value={organizationId} readOnly />
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          {labels.subject}
          <select
            name="subjectProfileId"
            required
            className={inputCls}
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setPicked([]);
            }}
          >
            <option value="" disabled>{labels.chooseSubject}</option>
            {learners.map((l) => (
              <option key={l.profileId} value={l.profileId}>{l.label}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          {labels.kind}
          <select
            name="requirementKind"
            required
            className={inputCls}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as RequirementKind);
              setKey("");
              setQuery("");
              setManual(false);
            }}
            data-testid="recognition-requirement-kind"
          >
            <option value="document_type">{labels.kindDocument}</option>
            <option value="skill">{labels.kindSkill}</option>
            <option value="profession">{labels.kindProfession}</option>
          </select>
        </label>
        {hasList && !manual ? (
          <div className="flex flex-col gap-1" data-testid="recognition-requirement-picker">
            <label className="flex flex-col gap-1 text-xs text-text-secondary">
              {labels.keySearch}
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoComplete="off"
                className={inputCls}
                data-testid="recognition-requirement-search"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-text-secondary">
              {labels.key}
              <select
                name="requirementKey"
                required
                className={inputCls}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                data-testid="recognition-requirement-key"
              >
                <option value="" disabled>{labels.keyChoose}</option>
                {shownRequirements.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            {shownRequirements.length === 0 ? (
              <p className="text-meta text-text-muted" role="status" data-testid="recognition-requirement-no-match">
                {labels.keyNoMatch}
              </p>
            ) : null}
            {capped ? (
              <p className="text-meta text-state-warning" role="status" data-testid="recognition-requirement-capped">
                {labels.keyListCapped}
              </p>
            ) : null}
            <button
              type="button"
              className="inline-flex min-h-11 w-fit items-center text-xs text-brand-blue hover:underline"
              onClick={() => setManual(true)}
              data-testid="recognition-requirement-manual"
            >
              {labels.keyManual}
            </button>
          </div>
        ) : (
          // Typed key: chosen by the assessor, or the registry of this kind
          // could not be read (or holds nothing) — then the form says why.
          <div className="flex flex-col gap-1">
            <label className="flex flex-col gap-1 text-xs text-text-secondary">
              {labels.key}
              <input
                name="requirementKey"
                required
                maxLength={80}
                className={inputCls}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                data-testid="recognition-requirement-key-typed"
              />
            </label>
            {hasList ? (
              <>
                <span className="text-meta text-text-muted" data-testid="recognition-requirement-manual-hint">
                  {labels.keyManualHint}
                </span>
                <button
                  type="button"
                  className="inline-flex min-h-11 w-fit items-center text-xs text-brand-blue hover:underline"
                  onClick={() => {
                    // Back to the list: a typed key the list does not hold is not carried into the select.
                    if (catalogue && !catalogue.some((o) => o.value === key.trim())) setKey("");
                    else setKey(key.trim());
                    setManual(false);
                  }}
                  data-testid="recognition-requirement-use-list"
                >
                  {labels.keyUseList}
                </button>
              </>
            ) : (
              <span className="text-meta text-state-warning" data-testid="recognition-requirement-unavailable">
                {labels.keyCatalogueUnavailable}
              </span>
            )}
          </div>
        )}
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          {labels.country}
          <input name="requirementCountry" required minLength={2} maxLength={2} className={inputCls} defaultValue="LT" />
        </label>
        <fieldset className="flex flex-col gap-1 text-xs text-text-secondary" data-testid="recognition-evidence">
          <legend className="mb-1">{labels.evidence}</legend>
          <span className="text-meta text-text-muted">{labels.evidenceHint}</span>
          {/* The ids the RPC needs travel as one hidden value; nobody types a uuid. */}
          <input type="hidden" name="evidenceEntryIds" value={picked.join(",")} readOnly />
          {!subject ? (
            <p className="text-meta text-text-muted">{labels.evidenceChooseLearner}</p>
          ) : evidence === null ? (
            <p className="text-meta text-state-warning" role="alert">{labels.evidenceUnavailable}</p>
          ) : options.length === 0 ? (
            // Submit stays disabled until an entry is cited, so this state
            // names where the sign-off happens instead of ending the path.
            <div className="flex flex-col gap-1" data-testid="recognition-evidence-none">
              <p className="text-meta text-text-muted">{labels.evidenceNone}</p>
              <Link
                href="/dashboard/inbox"
                className="inline-flex min-h-11 w-fit items-center text-xs text-brand-blue hover:underline"
                data-testid="recognition-evidence-review-link"
              >
                {labels.evidenceReviewLink}
              </Link>
            </div>
          ) : (
            <ul className="flex flex-col gap-1">
              {options.map((o) => (
                <li key={o.entryId}>
                  <label className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={picked.includes(o.entryId)}
                      onChange={() => togglePick(o.entryId)}
                      className="size-5 shrink-0"
                      data-testid="recognition-evidence-option"
                    />
                    <span className="flex flex-col">
                      <span className="text-text-primary">{o.excerpt || o.entryType}</span>
                      <span className="text-meta text-text-muted">
                        {labels.evidenceRecorded} {o.recordedOn} · {labels.evidenceConfirmed} {o.confirmedOn}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          {labels.decision}
          <select name="decision" required className={inputCls} defaultValue="recognised">
            <option value="recognised">{labels.recognised}</option>
            <option value="not_recognised">{labels.notRecognised}</option>
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            {labels.validFrom}
            <input name="validFrom" type="date" max={LAST_DATE} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            {labels.validUntil}
            <input name="validUntil" type="date" max={LAST_DATE} className={inputCls} />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          {labels.note}
          <textarea name="note" rows={2} maxLength={2000} className={inputCls} />
        </label>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={pending || picked.length === 0} className={btnCls}>
            {pending ? labels.saving : labels.submit}
          </button>
          <Outcome state={state} labels={labels} />
        </div>
      </form>
    </section>
  );
}
