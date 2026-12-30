"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { clearNeedText, readNeedText, updateNeedText } from "@/lib/staffing/company-need-return-draft";
import { parseCompanyNeedPrefill } from "@/lib/staffing/company-need-prefill";
import {
  submitCompanyNeedAction,
  type CompanyNeedFormState,
} from "@/lib/staffing/company-need-form-actions";
import type { WorkCategoryOptionGroup } from "@/lib/taxonomy/work-categories";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { trackFunnel } from "@/lib/telemetry/task";
import {
  captureFirstTouchAttribution,
  getFirstTouchAttribution,
} from "@/lib/telemetry/attribution";
import { NumberInput, setFieldText } from "@/components/ui/NumberInput";
import { LAST_DATE } from "@/lib/time/last-date";

/**
 * Company need / vacancy form (Staffing Operating Model v1, PR4 UI / PR10).
 * Posts the need FormData to the server action, which runs the company_need AI
 * agent and returns a labelled vacancy SUGGESTION ("AI suggestion — review
 * before publishing — not verified"). Nothing is published by this form.
 */
export interface CompanyNeedFormLabels {
  readonly title: string;
  readonly subtitle: string;
  readonly requiredHint: string;
  readonly companyName: string;
  readonly contactPerson: string;
  readonly contactPersonHelp: string;
  readonly contactEmail: string;
  readonly emailExample: string;
  readonly profession: string;
  readonly country: string;
  readonly countryHelp: string;
  readonly cityRegion: string;
  readonly cityRegionHelp: string;
  readonly numberOfWorkers: string;
  readonly startDate: string;
  readonly expectedDuration: string;
  readonly expectedDurationHelp: string;
  readonly urgency: string;
  readonly urgencyAsap: string;
  readonly urgencyWeeks: string;
  readonly urgencyFlexible: string;
  readonly preparedTitle: string;
  readonly preparedBody: string;
  readonly receivedTitle: string;
  readonly receivedBody: string;
  readonly partnerRouteTitle: string;
  readonly partnerRouteBody: string;
  readonly accommodation: string;
  readonly accFree: string;
  readonly accPaid: string;
  readonly accDeducted: string;
  readonly accNone: string;
  readonly transport: string;
  readonly transportYes: string;
  readonly transportNo: string;
  readonly languages: string;
  readonly languagesHelp: string;
  readonly engagement: string;
  readonly engEmployment: string;
  readonly engSubcontracting: string;
  readonly engAgency: string;
  readonly description: string;
  readonly descriptionHelp: string;
  readonly submit: string;
  readonly aiBadge: string;
  readonly aiNotVerified: string;
  readonly aiDisabled: string;
  readonly aiRole: string;
  readonly aiSkills: string;
  readonly aiDocs: string;
  readonly aiMissing: string;
  readonly aiBlockers: string;
  readonly aiNone: string;
  readonly statusInvalid: string;
  readonly statusError: string;
  readonly moreDetails: string;
  readonly changeLanguageQuestion: string;
  readonly changeLanguageDiscard: string;
  readonly changeLanguageCancel: string;
}

const FIELD =
  "max-sm:min-h-11 rounded-md border border-border-default bg-surface-1 px-3 py-2 text-sm text-text-primary outline-none focus:border-brand-blue";
const LABEL = "flex flex-col gap-1 text-xs";
const HELP = "text-meta text-text-muted";
const REQUIRED = <span aria-hidden="true" className="font-semibold text-text-primary">*</span>;

export function CompanyNeedForm({
  labels,
  categories,
  countryOptions,
  phone,
  notice,
  honestNote,
  partnerUrl,
}: {
  readonly labels: CompanyNeedFormLabels;
  /** The phone field's label and its "optional" mark: the landing request
   *  door's own words, now that this form is the one worker-need entry. */
  readonly phone: { readonly label: string; readonly optional: string };
  /** The privacy notice shown before sending (the request door's, unchanged). */
  readonly notice: ReactNode;
  /** What sending does not do: nothing is published. Read where it is decided. */
  readonly honestNote: string;
  /** The recommended partner's own inquiry page, in the reader's language. */
  readonly partnerUrl: string;
  readonly categories: readonly WorkCategoryOptionGroup[];
  /** Constrained target-market list (code + localized name) — no free-text codes. */
  readonly countryOptions: ReadonlyArray<{ code: string; label: string }>;
}) {
  const [state, formAction, isPending] = useActionState<
    CompanyNeedFormState | null,
    FormData
  >(submitCompanyNeedAction, null);

  // Funnel instrumentation (Pre-Advertising Launch Readiness v1). Fires the
  // public "company_need_started" once the visitor first interacts, and the
  // "company_need_submitted" conversion (with first-touch campaign
  // attribution) only when the need was really persisted. All PII-safe:
  // no field values are captured, only bounded funnel dimensions.
  const startedRef = useRef(false);
  const submittedRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  // Which public button opened the form (`?from=`), sent with the inquiry.
  // Kept in a ref and written at submit time, like the fill-time stamp below.
  const entryRef = useRef("");
  const entryInputRef = useRef<HTMLInputElement>(null);
  const prefilledValues = useRef(new Map<string, string>());
  const moreRef = useRef<HTMLDetailsElement>(null);

  // Optional bounded prefill from query params (calculator bridge v1) — only
  // fields the server action already accepts, validated by the adapter and
  // applied AFTER hydration so the static page markup stays untouched. The
  // user still reviews and submits every value; nothing is auto-submitted.
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const params = new URLSearchParams(window.location.search);
    const prefill = parseCompanyNeedPrefill(params);
    const draft = readNeedText(params);
    const setIf = (name: string, value: string | undefined, emptyValues: string[]) => {
      if (value == null) return;
      const el = form.elements.namedItem(name);
      if (
        (el instanceof HTMLInputElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLTextAreaElement) &&
        emptyValues.includes(el.value)
      ) {
        setFieldText(el, value);
        prefilledValues.current.set(name, el.value);
      }
    };
    setIf(
      "number_of_workers",
      prefill.numberOfWorkers != null ? String(prefill.numberOfWorkers) : undefined,
      ["", "1"], // 1 is the untouched default
    );
    setIf("country", prefill.country, [""]);
    setIf("profession", prefill.profession, [""]);
    setIf("expected_duration", draft?.expectedDuration ?? prefill.expectedDuration, [""]);
    // A value the person did not type is never left out of sight.
    if ((draft?.expectedDuration || prefill.expectedDuration) && moreRef.current) moreRef.current.open = true;
    setIf("description", draft?.description ?? prefill.description, [""]);
    // The returned draft is the user's writing. Changing languages must
    // still ask before discarding it, unlike preselected public options.
    if (draft) {
      prefilledValues.current.delete("description");
      prefilledValues.current.delete("expected_duration");
    }
    entryRef.current = prefill.entry ?? "";
    if (entryInputRef.current) entryInputRef.current.value = entryRef.current;
    setIf("engagement_model", prefill.engagement, ["employment"]); // employment is the untouched default

    // Compare at the moment of navigation, including browser autofill and edits
    // made before hydration. Only URL defaults live in the map.
    const skipDiscardPromptIfClean = (event: Event) => {
      const edited = Array.from(form.elements).some((el) => {
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return false;
        if (!el.name || el.type === "hidden" || el.hasAttribute("aria-hidden")) return false;
        // Native date/number controls can display a partial value while .value is empty.
        if (el instanceof HTMLInputElement && el.validity.badInput) return true;
        const initial = el instanceof HTMLSelectElement
          ? Array.from(el.options).find((option) => option.defaultSelected)?.value ?? el.options[0]?.value
          : el.defaultValue;
        return el.value !== (prefilledValues.current.get(el.name) ?? initial);
      });
      if (!edited) event.preventDefault();
    };
    form.addEventListener("locale-discard-prompt", skipDiscardPromptIfClean);
    const discard = () => clearNeedText(params);
    const keepEdits = (event: Event) => {
      const field = event.target;
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        updateNeedText(params, field.name, field.value);
      }
    };
    if (draft) {
      form.addEventListener("input", keepEdits);
      form.addEventListener("locale-discard-confirmed", discard);
    }
    return () => {
      form.removeEventListener("locale-discard-prompt", skipDiscardPromptIfClean);
      form.removeEventListener("input", keepEdits);
      form.removeEventListener("locale-discard-confirmed", discard);
    };
  }, []);

  // Spam guard: when the form appeared, sent in a hidden field. Taken after
  // hydration (the page is static markup), written after every answer (React
  // resets the form after a send) AND again at submit time, before React builds
  // the action's FormData: the field carries no React value or defaultValue,
  // because React re-applying defaultValue="" on any re-render blanks a hidden
  // input's value — every JS visitor was then stored as no-JS. The form keeps
  // `action={formAction}` so it still posts WITHOUT JavaScript: the field then
  // stays empty and the server stores the need marked for review
  // (lib/security/public-form-guard.ts). A client wrapper as the action would
  // render `javascript:` in the static markup and a no-JS send could not post.
  const shownAt = useRef(0);
  const stampRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (shownAt.current === 0) shownAt.current = Date.now();
    if (stampRef.current) stampRef.current.value = String(shownAt.current);
  }, [state]);
  // WHAT WAS TYPED SURVIVES A REFUSED SEND (owner P0 2026-11-22): React
  // resets an action form after every send, so the visible fields are taken
  // at submit and put back when the send did not succeed. Hidden fields keep
  // their own handling above; a successful send stays reset.
  const typedRef = useRef<Array<{ name: string; value: string; checked?: boolean }>>([]);
  function stampOnSubmit() {
    if (stampRef.current && shownAt.current > 0) stampRef.current.value = String(shownAt.current);
    if (entryInputRef.current) entryInputRef.current.value = entryRef.current;
    const form = formRef.current;
    typedRef.current = form
      ? Array.from(form.elements).flatMap((el) => {
          if (el instanceof HTMLInputElement) {
            // Nor the field no person sees: put back, it would refuse every later send.
            if (!el.name || el.type === "hidden" || el.hasAttribute("aria-hidden")) return [];
            return [{ name: el.name, value: el.value, checked: el.type === "checkbox" || el.type === "radio" ? el.checked : undefined }];
          }
          if ((el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) && el.name) {
            return [{ name: el.name, value: el.value }];
          }
          return [];
        })
      : [];
  }
  useEffect(() => {
    if (!state) return;
    if (state.ok && state.persisted) {
      clearNeedText(new URLSearchParams(window.location.search));
      typedRef.current = [];
      prefilledValues.current.clear();
      return;
    }
    const form = formRef.current;
    if (!form) return;
    const refill = () => {
      for (const f of typedRef.current) {
        for (const el of Array.from(form.elements)) {
          if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) continue;
          if (el.name !== f.name) continue;
          if (el instanceof HTMLInputElement && f.checked !== undefined) {
            if (el.value === f.value || el.type === "checkbox") el.checked = f.checked;
          } else {
            setFieldText(el, f.value);
          }
        }
      }
    };
    refill();
    // React's own reset can land after this effect in the same commit.
    queueMicrotask(refill);
  }, [state]);

  function handleFirstInteraction() {
    if (startedRef.current) return;
    startedRef.current = true;
    captureFirstTouchAttribution();
    trackFunnel(FUNNEL_EVENTS.companyNeedStarted, {
      audience: "companies",
      role_context: "company",
    });
  }

  useEffect(() => {
    if (submittedRef.current) return;
    if (state?.ok && state.persisted) {
      submittedRef.current = true;
      trackFunnel(FUNNEL_EVENTS.companyNeedSubmitted, {
        audience: "companies",
        role_context: "company",
        entity_type: "company_request",
        success: true,
        ...getFirstTouchAttribution(),
      });
    }
  }, [state]);

  return (
    <div className="flex flex-col gap-6">
      <form
        ref={formRef}
        action={formAction}
        className="flex flex-col gap-4"
        data-testid="company-need-form"
        data-locale-discard-question={labels.changeLanguageQuestion}
        data-locale-discard-confirm={labels.changeLanguageDiscard}
        data-locale-discard-cancel={labels.changeLanguageCancel}
        onFocusCapture={handleFirstInteraction}
        onSubmitCapture={stampOnSubmit}
      >
        {/* <h1>, not <h2>: this form carries the only title on /company-need,
            and the page had NO top-level heading at all (V5.1 finding). The
            component is rendered on that one route, so promoting the level
            fixes the document outline without competing with another h1.
            Visual size is unchanged — text-lg is kept deliberately. */}
        <header className="flex flex-col gap-1">
          <h1 className="font-display text-lg font-semibold text-text-primary">{labels.title}</h1>
          <p className="text-sm text-text-secondary">{labels.subtitle}</p>
          <p className="text-xs text-text-secondary">{labels.requiredHint}</p>
        </header>

        {/* Left empty by a person: out of sight, out of the tab order, not autofilled. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
        <input type="hidden" name="started" ref={stampRef} />
        <input type="hidden" name="from" ref={entryInputRef} />

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.companyName} {REQUIRED}</span>
          <input type="text" name="company_name" required minLength={1} maxLength={200} autoComplete="organization" className={FIELD} />
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.contactPerson}</span>
            <input type="text" name="contact_person" maxLength={160} autoComplete="name" className={FIELD} />
            <span className={HELP}>{labels.contactPersonHelp}</span>
          </label>
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.contactEmail} {REQUIRED}</span>
            <input type="email" name="contact_email" required maxLength={254} autoComplete="email" pattern=".+@.+[.].+" placeholder={labels.emailExample} className={FIELD} />
          </label>
        </div>

        <label className={LABEL}>
          <span className="text-text-secondary">
            {phone.label} <span className="text-text-muted">({phone.optional})</span>
          </span>
          <input type="tel" name="contact_phone" maxLength={40} autoComplete="tel" className={FIELD} />
        </label>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.profession} {REQUIRED}</span>
          <select name="profession" required defaultValue="" className={FIELD}>
            <option value="" disabled>—</option>
            {categories.map((c) => (
              <optgroup key={c.key} label={c.sector}>
                {c.options.map((o) => (
                  <option key={o.slug} value={o.slug}>{o.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.country} {REQUIRED}</span>
            <select name="country" required defaultValue="" className={FIELD} data-testid="company-need-country">
              <option value="" disabled>—</option>
              {countryOptions.map((c) => (
                <option key={c.code} value={c.code}>{c.label}</option>
              ))}
            </select>
            <span className={HELP}>{labels.countryHelp}</span>
          </label>
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.numberOfWorkers}</span>
            <NumberInput bare decimals={0} name="number_of_workers" min={1} max={100000} defaultValue={1} className={FIELD} />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.cityRegion}</span>
            <input type="text" name="city_region" maxLength={160} className={FIELD} />
            <span className={HELP}>{labels.cityRegionHelp}</span>
          </label>
          <label className={LABEL}>
            <span className="text-text-secondary">
              {labels.startDate} <span className="text-text-muted">({phone.optional})</span>
            </span>
            <input type="date" name="start_date" max={LAST_DATE} className={FIELD} />
          </label>
        </div>

        {/* These three always store an answer, so they stay in sight. */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <label className={LABEL + " sm:col-span-2"}>
            <span className="text-text-secondary">{labels.urgency}</span>
            <select name="urgency" defaultValue="flexible" className={FIELD}>
              <option value="asap">{labels.urgencyAsap}</option>
              <option value="weeks">{labels.urgencyWeeks}</option>
              <option value="flexible">{labels.urgencyFlexible}</option>
            </select>
          </label>
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.accommodation}</span>
            <select name="accommodation" defaultValue="not_provided" className={FIELD}>
              <option value="provided_free">{labels.accFree}</option>
              <option value="provided_paid">{labels.accPaid}</option>
              <option value="provided_deducted">{labels.accDeducted}</option>
              <option value="not_provided">{labels.accNone}</option>
            </select>
          </label>
          <label className={LABEL}>
            <span className="text-text-secondary">{labels.transport}</span>
            <select name="transport_provided" defaultValue="no" className={FIELD}>
              <option value="yes">{labels.transportYes}</option>
              <option value="no">{labels.transportNo}</option>
            </select>
          </label>
        </div>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.engagement}</span>
          <select name="engagement_model" defaultValue="employment" className={FIELD}>
            <option value="employment">{labels.engEmployment}</option>
            <option value="subcontracting">{labels.engSubcontracting}</option>
            <option value="agency_supply">{labels.engAgency}</option>
          </select>
        </label>

        <label className={LABEL}>
          <span className="text-text-secondary">{labels.description} {REQUIRED}</span>
          <textarea name="description" required rows={4} maxLength={8000} className={FIELD} />
          <span className={HELP}>{labels.descriptionHelp}</span>
        </label>

        {/* Optional and empty unless typed, so nothing unsaid is ever sent. */}
        <details ref={moreRef} className="flex flex-col" data-testid="company-need-more">
          <summary className="min-h-11 cursor-pointer content-center text-sm text-text-secondary hover:text-text-primary">
            {labels.moreDetails}
          </summary>
          <div className="flex flex-col gap-4 pt-2">
            <label className={LABEL}>
              <span className="text-text-secondary">{labels.expectedDuration}</span>
              <input type="text" name="expected_duration" maxLength={120} className={FIELD} />
              <span className={HELP}>{labels.expectedDurationHelp}</span>
            </label>

            <label className={LABEL}>
              <span className="text-text-secondary">{labels.languages}</span>
              <input type="text" name="languages" maxLength={120} placeholder="en, nl" className={FIELD} />
              <span className={HELP}>{labels.languagesHelp}</span>
            </label>
          </div>
        </details>

        <div className="flex flex-col gap-1">
          <p className="text-xs leading-relaxed text-text-muted" data-testid="company-need-honest-note">{honestNote}</p>
          <p className="text-xs leading-relaxed text-text-muted" data-testid="company-need-privacy-notice">{notice}</p>
        </div>

        <button
          type="submit"
          disabled={isPending}
          // 44 px tap floor and full width on a phone (UX friction batch
          // 2026-10-28): the form's own action was a 36 px chip at the end of
          // a long form; from sm up it keeps its inline size.
          className="min-h-11 w-full rounded-md bg-brand-blue px-4 py-2 text-sm font-semibold text-text-on-brand hover:bg-brand-blue/80 disabled:opacity-50 sm:w-auto sm:self-start"
          data-testid="company-need-submit"
        >
          {labels.submit}
        </button>
      </form>

      {state ? (
        <section
          className="rounded-xl border border-border-default bg-surface-1 p-4"
          role="status"
          data-testid="company-need-result"
        >
          {!state.ok ? (
            <p className="text-xs text-state-warning">
              {state.code === "invalid" ? labels.statusInvalid : labels.statusError}
            </p>
          ) : (
            // Two honest success shapes, never a dead-end:
            //  · persisted  → the structured need was really stored for
            //    follow-up ("request received" + account is useful to manage it);
            //  · !persisted → the anon backend is not applied yet / a transient
            //    error occurred, so we degrade to the operational "prepared —
            //    create an account to submit" state (form data is kept).
            // The AI vacancy suggestion is shown as enrichment only when a
            // provider is configured.
            <div
              className="flex flex-col gap-3"
              data-testid={state.persisted ? "company-need-received" : "company-need-prepared"}
            >
              <p className="font-display text-sm font-semibold text-text-primary">
                {state.persisted ? labels.receivedTitle : labels.preparedTitle}
              </p>
              <p className="text-sm leading-relaxed text-text-secondary">
                {state.persisted ? labels.receivedBody : labels.preparedBody}
              </p>
              {state.draftStatus === "suggestion" ? (
                <div className="mt-1 flex flex-col gap-3 border-t border-border-default pt-3">
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-brand-blue/15 px-2 py-0.5 text-meta font-semibold uppercase tracking-label text-brand-blue">
                      {labels.aiBadge}
                    </span>
                    <span className="text-meta text-text-muted">{labels.aiNotVerified}</span>
                  </div>
                  {state.role ? (
                    <p className="text-sm text-text-primary">
                      <span className="text-text-muted">{labels.aiRole}: </span>
                      {state.role}
                    </p>
                  ) : null}
                  {state.skills && state.skills.length ? (
                    <p className="text-sm text-text-secondary">
                      <span className="text-text-muted">{labels.aiSkills}: </span>
                      {state.skills.join(", ")}
                    </p>
                  ) : null}
                  {state.documents && state.documents.length ? (
                    <p className="text-sm text-text-secondary">
                      <span className="text-text-muted">{labels.aiDocs}: </span>
                      {state.documents.join(", ")}
                    </p>
                  ) : null}
                  {state.missing && state.missing.length ? (
                    <p className="text-sm text-text-secondary">
                      <span className="text-text-muted">{labels.aiMissing}: </span>
                      {state.missing.join(", ")}
                    </p>
                  ) : null}
                  {state.blockers && state.blockers.length ? (
                    <p className="text-sm text-text-secondary">
                      <span className="text-text-muted">{labels.aiBlockers}: </span>
                      {state.blockers.join(", ")}
                    </p>
                  ) : null}
                </div>
              ) : state.draftStatus === "disabled" ? (
                // AI off: say so (the label the page already passes), never
                // a silent gap where the suggestion would have been.
                <p className="text-xs text-text-secondary" data-testid="company-need-ai-disabled">
                  {labels.aiDisabled}
                </p>
              ) : state.draftStatus === "needs_review" ? (
                <p className="text-xs text-text-secondary" data-testid="company-need-ai-none">
                  {labels.aiNone}
                </p>
              ) : null}

              {/* Construction-only honest fallback: if there is no suitable
                  direct platform match yet, we may first recommend the LT/PL
                  partner-company route. Human-coordinated, one option among
                  several — no guarantees, no automatic matching. */}
              {state.isConstruction ? (
                <div
                  className="mt-1 flex flex-col gap-2 rounded-lg border border-brand-blue/30 bg-brand-blue/5 p-3"
                  data-testid="company-need-partner-route"
                >
                  <p className="font-display text-sm font-semibold text-text-primary">
                    {labels.partnerRouteTitle}
                  </p>
                  <p className="text-sm leading-relaxed text-text-secondary">
                    {labels.partnerRouteBody}
                  </p>
                  <a
                    href={partnerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-brand-blue underline underline-offset-4"
                    data-testid="company-need-partner-link"
                  >
                    nonstopgroup.eu
                  </a>
                </div>
              ) : null}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
