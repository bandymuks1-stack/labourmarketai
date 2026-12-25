"use client";

import { startTransition, useActionState, useState } from "react";
import {
  previewMatchAction,
  type MatchPreviewState,
} from "@/lib/staffing/match-preview-actions";
import type { WorkCategoryOptionGroup } from "@/lib/taxonomy/work-categories";
import { LAST_DATE } from "@/lib/time/last-date";

/**
 * Match preview form (Staffing Operating Model v1, PR8). NON-PERSISTED: enter a
 * worker's facts + a company need, see the deterministic fit + an AI fit
 * explanation. Clearly marked "preview only — not booked / not saved as a
 * booking request". No booking, no persistence, no contact.
 */
export interface MatchPreviewLabels {
  readonly title: string;
  readonly subtitle: string;
  readonly previewOnly: string;
  readonly workerSection: string;
  readonly needSection: string;
  readonly trade: string;
  readonly wAvailable: string;
  readonly wAccommodation: string;
  readonly wAccNeeds: string;
  readonly wAccOwn: string;
  readonly wTransport: string;
  readonly wTrHas: string;
  readonly wTrPickup: string;
  readonly wLanguages: string;
  readonly nCountry: string;
  readonly nStart: string;
  readonly nAccommodation: string;
  readonly nAccProvided: string;
  readonly nAccNone: string;
  readonly nTransport: string;
  readonly nLanguages: string;
  readonly nAcceptsNonEnglish: string;
  readonly yes: string;
  readonly no: string;
  readonly submit: string;
  readonly scoreTitle: string;
  readonly fit: string;
  readonly mismatch: string;
  readonly unknown: string;
  readonly of: string;
  readonly dimProfession: string;
  readonly dimAccommodation: string;
  readonly dimTransport: string;
  readonly dimLanguage: string;
  readonly dimStartDate: string;
  readonly verdictFit: string;
  readonly verdictMismatch: string;
  readonly verdictUnknown: string;
  readonly blockersTitle: string;
  readonly aiBadge: string;
  readonly aiExplanationTitle: string;
  readonly aiDisabled: string;
  readonly aiNone: string;
  readonly statusInvalid: string;
  readonly reasons: Readonly<Record<string, string>>;
}

const FIELD =
  "min-h-11 w-full min-w-0 rounded-md border border-border-default bg-surface-1 px-2 py-1.5 text-sm text-text-primary outline-none focus:border-brand-blue";
const LBL = "flex flex-col gap-1 text-xs";

function ProfessionSelect({ name, id, categories, defaultValue }: {
  name: string;
  id?: string;
  defaultValue?: string;
  categories: readonly WorkCategoryOptionGroup[];
}) {
  return (
    <select name={name} id={id} required defaultValue={defaultValue ?? ""} className={FIELD}>
      <option value="" disabled>—</option>
      {categories.map((c) => (
        <optgroup key={c.key} label={c.sector}>
          {c.options.map((o) => (
            <option key={o.slug} value={o.slug}>{o.label}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

// The frozen preview action sends English diagnostic text. Translate that output;
// the three dynamic messages also have their submitted values in the comparison.
const REASON_KEYS: Readonly<Record<string, string>> = {
  "worker has own accommodation": "ownAccommodation",
  "worker needs accommodation; company provides none": "missingAccommodation",
  "company provides accommodation": "providedAccommodation",
  "accommodation not fully specified": "unknownAccommodation",
  "worker has own transport": "ownTransport",
  "worker needs pickup; company provides no transport": "missingTransport",
  "company provides transport": "providedTransport",
  "transport not specified": "unknownTransport",
  "no language requirement": "noLanguageRequirement",
  "worker meets a required language": "sharedLanguage",
  "required language not evidenced, but company accepts non-English": "languageFlexible",
  "required language not evidenced and company does not accept non-English": "languageRequired",
  "start/availability date missing": "missingDate",
  "available by the start date": "availableByStart",
};

function localizedReason(detail: string, reasons: MatchPreviewLabels["reasons"]) {
  if (detail.startsWith("same trade: ")) return reasons.sameTrade;
  if (detail.startsWith("worker trade ")) return reasons.differentTrade;
  if (detail.startsWith("worker available ")) return reasons.availableAfterStart;
  const key = REASON_KEYS[detail];
  return key && reasons[key];
}

// Display the submitted inputs in the page language. The server supplies every verdict.
function comparisonFacts(
  answers: NonNullable<MatchPreviewState["answers"]>,
  labels: MatchPreviewLabels,
  categories: readonly WorkCategoryOptionGroup[],
) {
  const options = categories.flatMap((group) => group.options);
  const profession = (slug: string) => options.find((option) => option.slug === slug)?.label ?? "—";
  const selectedLabel = (value: string, first: string, firstLabel: string, second: string, secondLabel: string) =>
    value === first ? firstLabel : value === second ? secondLabel : "—";
  const yesNo = (value: string) => selectedLabel(value, "yes", labels.yes, "no", labels.no);
  const facts: Record<string, { worker: string; need: string }> = {
    profession: { worker: profession(answers.w_profession), need: profession(answers.n_profession) },
    accommodation: {
      worker: selectedLabel(answers.w_accommodation, "needs_accommodation", labels.wAccNeeds, "has_own_accommodation", labels.wAccOwn),
      need: selectedLabel(answers.n_accommodation, "provided_free", labels.nAccProvided, "not_provided", labels.nAccNone),
    },
    transport: {
      worker: selectedLabel(answers.w_transport, "needs_pickup", labels.wTrPickup, "has_transport", labels.wTrHas),
      need: `${labels.nTransport}: ${yesNo(answers.n_transport_provided)}`,
    },
    language: {
      worker: answers.w_languages || "—",
      need: `${answers.n_languages || "—"} · ${labels.nAcceptsNonEnglish}: ${yesNo(answers.n_accepts_non_english)}`,
    },
    start_date: { worker: answers.w_available_from || "—", need: answers.n_start_date || "—" },
  };
  return facts;
}

export function MatchPreviewForm({
  labels,
  categories,
}: {
  readonly labels: MatchPreviewLabels;
  readonly categories: readonly WorkCategoryOptionGroup[];
}) {
  const [state, formAction, isPending] = useActionState<
    MatchPreviewState | null,
    FormData
  >(previewMatchAction, null);

  // An edit invalidates even a preview that is still in flight.
  const [submission, setSubmission] = useState<{
    previous: MatchPreviewState | null;
  } | "edited" | null>(null);
  const showResult = !isPending && submission !== "edited" && state !== submission?.previous;
  const facts = state?.ok && state.answers ? comparisonFacts(state.answers, labels, categories) : undefined;
  // Only the native response initializes the controls. Hydrated results may
  // arrive after further edits and must never overwrite those edits.
  const [initialAnswers] = useState(() => state?.answers);

  const dimLabel: Record<string, string> = {
    profession: labels.dimProfession,
    accommodation: labels.dimAccommodation,
    transport: labels.dimTransport,
    language: labels.dimLanguage,
    start_date: labels.dimStartDate,
  };
  const verdictLabel: Record<string, string> = {
    fit: labels.verdictFit,
    mismatch: labels.verdictMismatch,
    unknown: labels.verdictUnknown,
  };
  /** Did an AI run actually produce the explanation on screen? */
  const aiProduced =
    state?.ok === true &&
    state.explanationStatus === "suggestion" &&
    typeof state.explanation === "string" &&
    state.explanation.length > 0;
  const verdictTone: Record<string, string> = {
    fit: "text-state-success",
    mismatch: "text-state-warning",
    unknown: "text-text-muted",
  };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-bold text-text-primary">{labels.title}</h1>
        <p className="text-sm text-text-secondary">{labels.subtitle}</p>
      </header>
      <p className="rounded-md border border-brand-blue/30 bg-brand-blue/10 px-3 py-2 text-xs font-semibold text-brand-blue">
        {labels.previewOnly}
      </p>

      <form
        action={formAction}
        // After its own `action` run React resets the form, and refusing the
        // reset event did not keep the chosen list values (browser check,
        // #4111). Sending the answers ourselves starts no reset.
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          setSubmission({ previous: state });
          const answers = new FormData(form);
          startTransition(() => formAction(answers));
        }}
        onChange={() => setSubmission("edited")}
        className="grid gap-6 md:grid-cols-2"
        data-testid="match-preview-form"
      >
        <fieldset className="flex flex-col gap-3 rounded-xl border border-border-default p-4">
          <legend className="px-1 text-xs font-semibold text-text-secondary">{labels.workerSection}</legend>
          <label className={LBL}><span className="text-text-secondary">{labels.trade}</span><ProfessionSelect name="w_profession" defaultValue={initialAnswers?.w_profession} categories={categories} /></label>
          <label className={LBL}><span className="text-text-secondary">{labels.wAvailable}</span><input type="date" name="w_available_from" defaultValue={initialAnswers?.w_available_from} max={LAST_DATE} className={FIELD} /></label>
          <label className={LBL}><span className="text-text-secondary">{labels.wAccommodation}</span>
            <select name="w_accommodation" defaultValue={initialAnswers?.w_accommodation ?? "needs_accommodation"} className={FIELD}>
              <option value="" disabled hidden>—</option>
              <option value="needs_accommodation">{labels.wAccNeeds}</option>
              <option value="has_own_accommodation">{labels.wAccOwn}</option>
            </select>
          </label>
          <label className={LBL}><span className="text-text-secondary">{labels.wTransport}</span>
            <select name="w_transport" defaultValue={initialAnswers?.w_transport ?? "has_transport"} className={FIELD}>
              <option value="" disabled hidden>—</option>
              <option value="has_transport">{labels.wTrHas}</option>
              <option value="needs_pickup">{labels.wTrPickup}</option>
            </select>
          </label>
          <label className={LBL}><span className="text-text-secondary">{labels.wLanguages}</span><input type="text" name="w_languages" defaultValue={initialAnswers?.w_languages} placeholder="en, lt" className={FIELD} /></label>
        </fieldset>

        <fieldset className="flex flex-col gap-3 rounded-xl border border-border-default p-4">
          <legend className="px-1 text-xs font-semibold text-text-secondary">{labels.needSection}</legend>
          <label className={LBL}><span className="text-text-secondary">{labels.trade}</span><ProfessionSelect name="n_profession" defaultValue={initialAnswers?.n_profession} id="match-need-profession" categories={categories} /></label>
          <label className={LBL}><span className="text-text-secondary">{labels.nCountry}</span><input type="text" name="n_country" defaultValue={initialAnswers?.n_country} required maxLength={2} placeholder="NL" className={FIELD} /></label>
          <label className={LBL}><span className="text-text-secondary">{labels.nStart}</span><input type="date" name="n_start_date" defaultValue={initialAnswers?.n_start_date} id="match-need-start_date" max={LAST_DATE} className={FIELD} /></label>
          <label className={LBL}><span className="text-text-secondary">{labels.nAccommodation}</span>
            <select name="n_accommodation" id="match-need-accommodation" defaultValue={initialAnswers?.n_accommodation ?? "not_provided"} className={FIELD}>
              <option value="" disabled hidden>—</option>
              <option value="provided_free">{labels.nAccProvided}</option>
              <option value="not_provided">{labels.nAccNone}</option>
            </select>
          </label>
          <label className={LBL}><span className="text-text-secondary">{labels.nTransport}</span>
            <select name="n_transport_provided" id="match-need-transport" defaultValue={initialAnswers?.n_transport_provided ?? "no"} className={FIELD}>
              <option value="" disabled hidden>—</option>
              <option value="yes">{labels.yes}</option>
              <option value="no">{labels.no}</option>
            </select>
          </label>
          <label className={LBL}><span className="text-text-secondary">{labels.nLanguages}</span><input type="text" name="n_languages" defaultValue={initialAnswers?.n_languages} id="match-need-language" placeholder="en, nl" className={FIELD} /></label>
          <label className={LBL}><span className="text-text-secondary">{labels.nAcceptsNonEnglish}</span>
            <select name="n_accepts_non_english" defaultValue={initialAnswers?.n_accepts_non_english ?? "yes"} className={FIELD}>
              <option value="" disabled hidden>—</option>
              <option value="yes">{labels.yes}</option>
              <option value="no">{labels.no}</option>
            </select>
          </label>
        </fieldset>

        <div className="md:col-span-2">
          <button type="submit" disabled={isPending} className="min-h-11 rounded-md bg-brand-blue px-4 py-2 text-sm font-semibold text-text-on-brand hover:bg-brand-blue/80 disabled:opacity-50" data-testid="match-preview-submit">
            {labels.submit}
          </button>
        </div>
      </form>

      {state && showResult ? (
        <section className="rounded-xl border border-border-default bg-surface-1 p-4" role="status" data-testid="match-preview-result">
          {!state.ok ? (
            <p className="text-xs text-state-warning">{labels.statusInvalid}</p>
          ) : (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-text-primary">
                <span className="font-semibold">{labels.scoreTitle}: </span>
                {state.score!.fit} {labels.of} {state.score!.total} {labels.fit}
                {state.score!.mismatch > 0 ? ` · ${state.score!.mismatch} ${labels.mismatch}` : ""}
                {state.score!.unknown > 0 ? ` · ${state.score!.unknown} ${labels.unknown}` : ""}
              </p>
              <ul className="divide-y divide-border-subtle text-sm">
                {state.dimensions!.map((d) => (
                  <li key={d.dimension} className="py-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-semibold">{dimLabel[d.dimension] ?? labels.unknown}</span>
                      <span className={verdictTone[d.verdict]}>{verdictLabel[d.verdict] ?? labels.unknown}</span>
                    </div>
                    <p className="text-sm text-text-secondary">{localizedReason(d.detail, labels.reasons)}</p>
                    {facts?.[d.dimension] ? (
                      <dl className="mt-1 grid gap-x-4 gap-y-1 break-words text-xs sm:grid-cols-2">
                        <div><dt className="text-text-muted">{labels.workerSection}</dt><dd>{facts[d.dimension].worker}</dd></div>
                        <div><dt className="text-text-muted">{labels.needSection}</dt><dd>{facts[d.dimension].need}</dd></div>
                      </dl>
                    ) : null}
                  </li>
                ))}
              </ul>
              {state.blockers?.length ? (
                <div className="text-sm text-state-warning">
                  <span className="font-semibold">{labels.blockersTitle}</span>
                  <ul className="flex flex-wrap gap-x-4">
                    {state.dimensions!.filter((d) => d.verdict === "mismatch").map((d) => (
                      <li key={d.dimension}>
                        <a className="inline-flex min-h-11 items-center underline" href={`#match-need-${d.dimension}`}>
                          {dimLabel[d.dimension] ?? labels.unknown}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="rounded-md border border-border-subtle bg-surface-2 p-3" data-testid="match-preview-explanation">
                <div className="flex items-center gap-2">
                  {/* NO FAKE AI (doctrine §7): the badge claims an AI run, so it
                      shows only when one produced this explanation. With the
                      runtime off, throttled or refusing, there is no badge —
                      the line below says plainly that nothing was generated. */}
                  {aiProduced ? (
                    <span
                      className="rounded-full bg-brand-blue/15 px-2 py-0.5 text-meta font-semibold uppercase tracking-label text-brand-blue"
                      data-testid="match-preview-ai-badge"
                    >
                      {labels.aiBadge}
                    </span>
                  ) : null}
                  <span className="text-meta text-text-muted">{labels.aiExplanationTitle}</span>
                </div>
                <p className="mt-2 text-sm text-text-secondary">
                  {aiProduced
                    ? state.explanation
                    : state.explanationStatus === "disabled"
                      ? labels.aiDisabled
                      : labels.aiNone}
                </p>
              </div>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
