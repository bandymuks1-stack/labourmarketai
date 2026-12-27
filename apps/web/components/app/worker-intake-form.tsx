"use client";

import { useActionState, useEffect, useRef } from "react";
import {
  submitWorkerIntakeAction,
  type WorkerIntakeFormState,
} from "@/lib/staffing/worker-intake-form-actions";
import type { WorkCategoryOptionGroup } from "@/lib/taxonomy/work-categories";
import { keepWorkerIntakeDraftField, readWorkerIntakeDraftFields } from "@/lib/staffing/worker-intake-draft";
import { NumberInput, setFieldText } from "@/components/ui/NumberInput";
import { LAST_DATE } from "@/lib/time/last-date";

/**
 * Worker intake form (Staffing Operating Model v1, PR10 UI). Posts the intake
 * FormData to the server action, which runs the worker_profile AI agent and
 * returns a labelled SUGGESTION. The draft is clearly marked "AI suggestion —
 * review before saving — not verified"; nothing is persisted by this form.
 */
export interface WorkerIntakeFormLabels {
  readonly title: string;
  readonly subtitle: string;
  readonly fullName: string;
  readonly profession: string;
  /** The empty choice of the trade select — words, never a bare dash. */
  readonly professionPlaceholder: string;
  readonly targetCountries: string;
  readonly targetCountriesHelp: string;
  readonly availableFrom: string;
  readonly accommodation: string;
  readonly accNeeds: string;
  readonly accHasOwn: string;
  readonly accHelp: string;
  readonly accShare: string;
  readonly transport: string;
  readonly trHas: string;
  readonly trLicence: string;
  readonly trPickup: string;
  readonly trNone: string;
  readonly engagement: string;
  readonly engEmployee: string;
  readonly engZzp: string;
  readonly engSubcontractor: string;
  readonly engBrigade: string;
  readonly engAgency: string;
  readonly languages: string;
  readonly languagesHelp: string;
  readonly comment: string;
  readonly commentHelp: string;
  readonly submit: string;
  readonly aiBadge: string;
  readonly aiNotVerified: string;
  readonly aiDisabled: string;
  readonly aiHeadline: string;
  readonly aiSkills: string;
  readonly aiMissing: string;
  readonly aiNone: string;
  readonly statusInvalid: string;
  readonly statusError: string;
  // ZZP / brigade (PR5)
  readonly zzpHeading: string;
  readonly zzpNote: string;
  readonly businessName: string;
  readonly vatNumber: string;
  readonly teamSize: string;
  readonly teamProfessions: string;
  readonly teamProfessionsHelp: string;
  readonly tools: string;
  readonly toolsHelp: string;
  readonly insurance: string;
  readonly invoiceReady: string;
  readonly invoiceYes: string;
  readonly invoiceNo: string;
}

const FIELD =
  "rounded-md border border-border-default bg-surface-1 px-3 py-2 text-sm text-text-primary outline-none focus:border-brand-blue";
const LABEL = "flex flex-col gap-1 text-xs";
const HELP = "text-meta text-text-muted";

export function WorkerIntakeForm({
  labels,
  categories,
}: {
  readonly labels: WorkerIntakeFormLabels;
  readonly categories: readonly WorkCategoryOptionGroup[];
}) {
  const [state, formAction, isPending] = useActionState<
    WorkerIntakeFormState | null,
    FormData
  >(submitWorkerIntakeAction, null);

  // What the person types is kept in this browser (owner P0 2026-11-15, F2):
  // sign-up carries the profile builder as `next`, and the builder places
  // this text in its composer for the person to read and send. Only fields
  // they filled or changed are kept; an untouched default is not their word.
  // Kept PER FIELD: only the field that changed is written, so the form's
  // reset after its answer (or a reload, or going back) never wipes what was
  // typed before; the kept fields are put back into the form. Emptying a
  // field removes it.
  const fieldLabel: Readonly<Record<string, string>> = {
    full_name: labels.fullName,
    profession: labels.profession,
    target_countries: labels.targetCountries,
    available_from: labels.availableFrom,
    accommodation: labels.accommodation,
    transport: labels.transport,
    engagement_type: labels.engagement,
    languages: labels.languages,
    business_name: labels.businessName,
    vat_number: labels.vatNumber,
    team_size: labels.teamSize,
    insurance: labels.insurance,
    team_professions: labels.teamProfessions,
    tools: labels.tools,
    invoice_ready: labels.invoiceReady,
    comment: labels.comment,
  };
  const fieldOrder = Object.keys(fieldLabel);
  const keepDraft = (el: EventTarget) => {
    if (el instanceof HTMLSelectElement) {
      if (!(el.name in fieldLabel)) return;
      const opt = el.selectedOptions[0];
      const chosen = opt && !opt.defaultSelected && opt.value ? opt.text : "";
      keepWorkerIntakeDraftField(el.name, { label: fieldLabel[el.name], value: chosen, raw: el.value }, fieldOrder);
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (!(el.name in fieldLabel)) return;
      const typed = el.value !== el.defaultValue ? el.value : "";
      keepWorkerIntakeDraftField(el.name, { label: fieldLabel[el.name], value: typed, raw: el.value }, fieldOrder);
    }
  };
  // Put the kept fields back: on arrival (reload, back) and after each
  // answer, when the form has been reset (the `reset` event fires before the
  // values are cleared, so the refill waits a microtask).
  const formRef = useRef<HTMLFormElement>(null);
  const refill = () => {
    const form = formRef.current;
    if (!form) return;
    for (const [name, field] of Object.entries(readWorkerIntakeDraftFields())) {
      const el = form.elements.namedItem(name);
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        setFieldText(el, field.raw);
      }
    }
  };
  useEffect(() => {
    refill();
  }, [state]);

  return (
    <div className="flex flex-col gap-6">
      <form
        ref={formRef}
        action={formAction}
        onInput={(e) => keepDraft(e.target)}
        onChange={(e) => keepDraft(e.target)}
        onReset={() => queueMicrotask(refill)}
        className="flex flex-col gap-4"
        data-testid="worker-intake-form"
      >
        <header className="flex flex-col gap-1">
          {/* The page's one title (2026-10-18 design pass): same scale as every public page title. */}
          <h1 className="font-display text-3xl font-semibold tracking-tight text-text-primary sm:text-4xl">
            {labels.title}
          </h1>
          <p className="text-sm text-text-secondary">{labels.subtitle}</p>
        </header>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.fullName}</span>
          <input type="text" name="full_name" required minLength={1} maxLength={160} className={FIELD} />
        </label>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.profession}</span>
          <select name="profession" required defaultValue="" className={FIELD}>
            <option value="" disabled>{labels.professionPlaceholder}</option>
            {categories.map((c) => (
              <optgroup key={c.key} label={c.sector}>
                {c.options.map((o) => (
                  <option key={o.slug} value={o.slug}>{o.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.targetCountries}</span>
          <input type="text" name="target_countries" maxLength={120} className={FIELD} />
          <span className={HELP}>{labels.targetCountriesHelp}</span>
        </label>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.availableFrom}</span>
          <input type="date" name="available_from" max={LAST_DATE} className={FIELD} />
        </label>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.accommodation}</span>
          <select name="accommodation" defaultValue="needs_accommodation" className={FIELD}>
            <option value="needs_accommodation">{labels.accNeeds}</option>
            <option value="has_own_accommodation">{labels.accHasOwn}</option>
            <option value="needs_help_finding">{labels.accHelp}</option>
            <option value="can_share_room">{labels.accShare}</option>
          </select>
        </label>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.transport}</span>
          <select name="transport" defaultValue="none" className={FIELD}>
            <option value="has_transport">{labels.trHas}</option>
            <option value="has_driving_licence">{labels.trLicence}</option>
            <option value="needs_pickup">{labels.trPickup}</option>
            <option value="none">{labels.trNone}</option>
          </select>
        </label>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.engagement}</span>
          <select name="engagement_type" defaultValue="employee" className={FIELD}>
            <option value="employee">{labels.engEmployee}</option>
            <option value="zzp_self_employed">{labels.engZzp}</option>
            <option value="subcontractor">{labels.engSubcontractor}</option>
            <option value="brigade">{labels.engBrigade}</option>
            <option value="agency_supplied">{labels.engAgency}</option>
          </select>
        </label>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.languages}</span>
          <input type="text" name="languages" maxLength={120} className={FIELD} />
          <span className={HELP}>{labels.languagesHelp}</span>
        </label>

        <fieldset className="flex flex-col gap-4 rounded-xl border border-border-default p-4">
          <legend className="px-1 text-xs font-semibold text-text-secondary">
            {labels.zzpHeading}
          </legend>
          <p className={HELP}>{labels.zzpNote}</p>
          <div className="grid grid-cols-2 gap-4">
            <label className={LABEL}>
              <span className="text-text-secondary">{labels.businessName}</span>
              <input type="text" name="business_name" maxLength={200} className={FIELD} />
            </label>
            <label className={LABEL}>
              <span className="text-text-secondary">{labels.vatNumber}</span>
              <input type="text" name="vat_number" maxLength={40} className={FIELD} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <label className={LABEL}>
              <span className="text-text-secondary">{labels.teamSize}</span>
              <NumberInput bare decimals={0} name="team_size" min={1} max={200} className={FIELD} />
            </label>
            <label className={LABEL}>
              <span className="text-text-secondary">{labels.insurance}</span>
              <input type="text" name="insurance" maxLength={200} className={FIELD} />
            </label>
          </div>
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.teamProfessions}</span>
            <input type="text" name="team_professions" maxLength={300} className={FIELD} />
            <span className={HELP}>{labels.teamProfessionsHelp}</span>
          </label>
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.tools}</span>
            <input type="text" name="tools" maxLength={300} className={FIELD} />
            <span className={HELP}>{labels.toolsHelp}</span>
          </label>
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.invoiceReady}</span>
            <select name="invoice_ready" defaultValue="no" className={FIELD}>
              <option value="yes">{labels.invoiceYes}</option>
              <option value="no">{labels.invoiceNo}</option>
            </select>
          </label>
        </fieldset>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.comment}</span>
          <textarea name="comment" rows={4} maxLength={8000} className={FIELD} />
          <span className={HELP}>{labels.commentHelp}</span>
        </label>

        <button
          type="submit"
          disabled={isPending}
          className="min-h-11 self-start rounded-md bg-brand-blue px-4 py-2 text-sm font-semibold text-text-on-brand hover:bg-brand-blue/80 disabled:opacity-50"
          data-testid="worker-intake-submit"
        >
          {labels.submit}
        </button>
      </form>

      {state ? (
        <section
          className="rounded-xl border border-border-default bg-surface-1 p-4"
          role="status"
          data-testid="worker-intake-result"
        >
          {!state.ok ? (
            <p className="text-xs text-state-warning">
              {state.code === "invalid" ? labels.statusInvalid : labels.statusError}
            </p>
          ) : state.draftStatus === "disabled" ? (
            <p className="text-xs text-text-secondary">{labels.aiDisabled}</p>
          ) : state.draftStatus === "needs_review" ? (
            <p className="text-xs text-text-secondary">{labels.aiNone}</p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-brand-blue/15 px-2 py-0.5 text-meta font-semibold uppercase tracking-label text-brand-blue">
                  {labels.aiBadge}
                </span>
                <span className="text-meta text-text-muted">{labels.aiNotVerified}</span>
              </div>
              {state.headline ? (
                <p className="text-sm text-text-primary">
                  <span className="text-text-muted">{labels.aiHeadline}: </span>
                  {state.headline}
                </p>
              ) : null}
              {state.skills && state.skills.length ? (
                <p className="text-sm text-text-secondary">
                  <span className="text-text-muted">{labels.aiSkills}: </span>
                  {state.skills.join(", ")}
                </p>
              ) : null}
              {state.missing && state.missing.length ? (
                <p className="text-sm text-text-secondary">
                  <span className="text-text-muted">{labels.aiMissing}: </span>
                  {state.missing.join(", ")}
                </p>
              ) : null}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
