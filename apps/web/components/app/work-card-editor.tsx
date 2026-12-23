"use client";

import { X } from "lucide-react";
import { startTransition, useActionState, useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";

import { WORK_CARD_OPEN_EDITOR_EVENT } from "./work-card-missing-chip";
import {
  EmployerVisibilityAsk,
  type EmployerVisibilityAskLabels,
} from "./employer-visibility-ask";
import {
  WorkCardPlausibilityNote,
  type WorkCardCheckItem,
} from "./work-card-plausibility-note";

import { Link } from "@/lib/i18n/navigation";
import { Button, buttonLinkClassName } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NumberInput } from "@/components/ui/NumberInput";
import { Label } from "@/components/ui/Label";
import { parseTypedNumber } from "@/lib/numbers/number-text";
import { Select } from "@/components/ui/Select";
import {
  saveWorkerCardAction,
  confirmWorkerCardAction,
  type WorkCardActionResult,
} from "@/lib/worker/work-card-actions";
import type { WorkCardFieldLabels } from "@/lib/worker/work-card-labels";
import type { WorkCardValues } from "@/lib/worker/work-card";
import {
  STATED_PAY_CAP,
  isStatedPayUnit,
  statedPayDecimals,
  type StatedPay,
  type StatedPayBasis,
  type StatedPayUnit,
} from "@/lib/worker/stated-pay";
import {
  MAX_PREFERRED_COUNTRIES,
  preferredCountriesCleared,
  type WorkCardState,
} from "@/lib/worker/work-card-state";
import { trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";

/**
 * Interactive part of "Mano darbo kortelė" (slice work-card-state-aware-v1):
 *   - the ONE primary next action (a real Link, or an inline-edit trigger),
 *   - the small "Ar tai vis dar galioja?" confirmation when the card is stale,
 *   - a secondary/collapsed editor for the card fields (prefilled, partial-save
 *     safe). No fake state: every control calls a real owner-scoped action.
 *
 * All copy is passed in as resolved labels (server resolves i18n).
 */

export interface WorkCardLabels {
  nextEyebrow: string;
  nextLabel: string;
  why: string;
  staleTitle: string;
  staleBody: string;
  yes: string;
  change: string;
  staleSaved: string;
  editorOpen: string;
  editorTitle: string;
  availabilityLabel: string;
  availabilityOptionAvailable: string;
  availabilityOptionBusy: string;
  availabilityOptionUnavailable: string;
  availabilityOptionNone: string;
  availableFromLabel: string;
  locationLabel: string;
  locationHint: string;
  /** The country list for the "country I am in" field. When present the field
   *  is a <select> that submits the ISO code; when absent it stays free text
   *  (the action resolves a code or a name either way). */
  locationOptions?: ReadonlyArray<{ code: string; label: string }>;
  preferredLabel: string;
  /** The empty choice of the list a country is added from. */
  countryAdd: string;
  /** Accessible name of the control that takes a country off the list. */
  countryRemove: string;
  salaryMinLabel: string;
  salaryMaxLabel: string;
  payUnitLabel: string;
  payUnitOptions: readonly { value: StatedPayUnit; label: string }[];
  payBasisLabel: string;
  payBasisOptions: readonly { value: StatedPayBasis | "unspecified"; label: string }[];
  /** Plausibility note (deriveWorkCardChecks): eyebrow + the two actions. */
  checksEyebrow: string;
  checkKeep: string;
  checkCorrect: string;
  save: string;
  saving: string;
  saved: string;
  errorMsg: string;
  needsMigration: string;
  /** The one-time "should employers find you?" ask shown after a save. */
  visibilityAsk: EmployerVisibilityAskLabels;
}

/** Fired after a save the server confirmed — a surface that read the card
 *  BEFORE the save (the chat's result panel) re-reads it. */
export const WORK_CARD_SAVED_EVENT = "lm:work-card-saved";

/** Both forms submit here, not as their `action`: React resets such a form after
 *  every save, a refused one too. The figures would be typed again, and the unit
 *  list would fall back to its first option, the hour. */
const submitTo = (save: (typed: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const typed = new FormData(e.currentTarget);
  startTransition(() => save(typed));
};

export function WorkCardEditor({
  state,
  nextHref,
  values: propValues,
  labels,
  checks = [],
}: {
  state: WorkCardState;
  /** Real route for the next action, or null when it is an inline card edit. */
  nextHref: string | null;
  values: WorkCardValues;
  labels: WorkCardLabels;
  /** Plausibility checks over `values` (server-derived, pre-localised) —
   *  a sentence each; none blocks a save. */
  checks?: WorkCardCheckItem[];
}) {
  const [open, setOpen] = useState(false);
  // Inline-dim "+" chips (availability/location/pay) open this editor via a
  // window event — they used to self-anchor to #work-card and do nothing
  // (audit PR4). Once the form is on screen it is scrolled to and its first
  // field takes the focus, so the keyboard continues inside the editor.
  const [openRequest, setOpenRequest] = useState(0);
  useEffect(() => {
    const openEditor = () => {
      setOpen(true);
      setOpenRequest((n) => n + 1);
    };
    window.addEventListener(WORK_CARD_OPEN_EDITOR_EVENT, openEditor);
    return () => window.removeEventListener(WORK_CARD_OPEN_EDITOR_EVENT, openEditor);
  }, []);

  useEffect(() => {
    if (openRequest === 0) return;
    const section = document.getElementById("work-card-editor-section");
    section?.scrollIntoView({ block: "nearest" });
    section?.querySelector<HTMLElement>("form select, form input")?.focus({ preventScroll: true });
  }, [openRequest]);

  const [saveState, saveAction, savePending] = useActionState<
    WorkCardActionResult | null,
    FormData
  >(saveWorkerCardAction, null);
  // WHAT PERSISTED, not what was typed (production walk 2026-09-29): the chat
  // panel's props were read before the save, and React resets an action form
  // to its defaults — so the card said "Išsaugota" beside the OLD salary. After
  // a confirmed save the fields show the row the server read back.
  const values = saveState?.ok && saveState.saved ? saveState.saved : propValues;
  useEffect(() => {
    if (saveState?.ok) window.dispatchEvent(new Event(WORK_CARD_SAVED_EVENT));
  }, [saveState]);
  const [confirmPending, startConfirm] = useTransition();
  const [confirmDone, setConfirmDone] = useState(false);

  const why = (
    <p className="max-w-prose text-xs leading-relaxed text-text-muted">
      {labels.why}
    </p>
  );

  // ── The single primary next action ─────────────────────────────────────
  // Stale card → the primary move is the small confirmation, not a new task.
  const primary =
    state === "stale" ? null : nextHref ? (
      <div className="flex flex-col gap-2">
        <Link
          href={nextHref as "/dashboard/profile"}
          className={buttonLinkClassName("primary", "sm")}
          data-testid="work-card-next"
          onClick={() =>
            trackFunnel(FUNNEL_EVENTS.firstActionCardClicked, {
              surface: "work_card",
            })
          }
        >
          {labels.nextLabel} →
        </Link>
        {why}
      </div>
    ) : (
      <div className="flex flex-col gap-2">
        <Button
          type="button"
          variant="primary"
          size="sm"
          className="min-h-11 w-fit"
          data-testid="work-card-next"
          onClick={() => setOpen(true)}
        >
          {labels.nextLabel}
        </Button>
        {why}
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      {primary}

      {/* ── Stale: "Ar tai vis dar galioja?" — one small confirmation ── */}
      {state === "stale" && (
        <div
          className="flex flex-col gap-2 rounded-md border border-brand-orange/40 bg-brand-orange/5 p-4"
          data-testid="work-card-stale"
        >
          <p className="text-sm font-semibold text-text-primary">
            {labels.staleTitle}
          </p>
          <p className="text-xs leading-relaxed text-text-secondary">
            {labels.staleBody}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              className="min-h-11 w-fit"
              disabled={confirmPending || confirmDone}
              data-testid="work-card-confirm-yes"
              onClick={() =>
                startConfirm(async () => {
                  const r = await confirmWorkerCardAction();
                  if (r.ok) setConfirmDone(true);
                })
              }
            >
              {confirmDone ? labels.staleSaved : labels.yes}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-11 w-fit"
              onClick={() => setOpen(true)}
              data-testid="work-card-confirm-change"
            >
              {labels.change}
            </Button>
          </div>
        </div>
      )}

      {/* ── What the saved figures READ AS (owner #1689: "150–500 EUR/month")
          — one sentence per check beside the card, never a blocked save;
          "correct" opens the editor below, "keep" is the person's word. ── */}
      {checks.length > 0 ? (
        <WorkCardPlausibilityNote
          items={checks}
          eyebrow={labels.checksEyebrow}
          keepLabel={labels.checkKeep}
          correctLabel={labels.checkCorrect}
          onCorrect={() => {
            setOpen(true);
            document
              .getElementById("work-card-editor-section")
              ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          }}
        />
      ) : null}

      {/* ── Secondary/collapsed editor (always available, never primary) ── */}
      <div id="work-card-editor-section">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="min-h-11 w-fit"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          data-testid="work-card-editor-toggle"
        >
          {labels.editorOpen}
        </Button>

        {open && (
          <form
            // Re-mounted on the persisted values after a save.
            key={JSON.stringify(values)}
            onSubmit={submitTo(saveAction)}
            className="mt-3 flex flex-col gap-4 rounded-md border border-ink-600 bg-ink-800/40 p-4"
            data-testid="work-card-editor"
          >
            <p className="font-display text-sm font-semibold text-text-primary">
              {labels.editorTitle}
            </p>

            <WorkCardFields values={values} labels={labels} />

            <WorkCardSaveRow pending={savePending} state={saveState} labels={labels} />
          </form>
        )}
        {/* After a SUCCESSFUL save only — the one non-blocking ask. It decides
            for itself whether to render (never-decided consent, not ended on
            this device) and writes nothing but its own device-local record. */}
        {saveState?.ok ? <EmployerVisibilityAsk labels={labels.visibilityAsk} /> : null}
      </div>
    </div>
  );
}

/** The three facts of the card a person states about their next job. */
export type WorkCardFact = "availability" | "location" | "pay";

/**
 * THE FIELDS OF THE CARD, once. The whole card's editor shows all three
 * groups; a fact pressed where it is read shows its own group (owner order
 * 2026-12-22: information is changed where it is seen).
 *
 * A saved status, date or place can be CHANGED here, not cleared: the RPC keeps
 * the stored value for every empty field (coalesce). Production
 * 2026-09-21: choosing "not stated" over a saved status showed
 * "Saved" while the row kept `available`. So a field that holds a
 * saved value offers no empty choice and cannot be submitted
 * empty (`required`): the form refuses what the RPC would
 * silently ignore, with no sentence about it (owner rule
 * 2026-12-20). Clearing needs a write path with explicit clear
 * flags (RED follow-up). Two exceptions: the preferred-countries list has that
 * explicit clear flag, and the pay is saved as one whole statement, so
 * emptied figures clear it.
 */
function WorkCardFields({
  values,
  labels,
  only,
}: {
  values: WorkCardValues;
  labels: WorkCardFieldLabels;
  only?: WorkCardFact;
}) {
  const shows = (fact: WorkCardFact) => only === undefined || only === fact;
  return (
    <>
      {shows("availability") ? (
        <>
          <label className="flex flex-col gap-1 text-xs">
            <Label>{labels.availabilityLabel}</Label>
            <Select
              name="availability_status"
              defaultValue={values.availabilityStatus ?? ""}
            >
              {values.availabilityStatus ? null : (
                <option value="">{labels.availabilityOptionNone}</option>
              )}
              <option value="available">
                {labels.availabilityOptionAvailable}
              </option>
              <option value="busy">{labels.availabilityOptionBusy}</option>
              <option value="unavailable">
                {labels.availabilityOptionUnavailable}
              </option>
            </Select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <Label>{labels.availableFromLabel}</Label>
            <Input
              type="date"
              name="available_from"
              defaultValue={values.availableFrom ?? ""}
              required={values.availableFrom !== null}
            />
          </label>
        </>
      ) : null}
      {shows("location") ? (
        <>
          <PreferredCountriesField values={values} labels={labels} />
          <label className="flex flex-col gap-1 text-xs">
            <Label>{labels.locationLabel}</Label>
            {labels.locationOptions && labels.locationOptions.length > 0 ? (
              <Select
                name="location_country"
                defaultValue={values.locationCountry ?? ""}
                data-testid="work-card-location-select"
                required={values.locationCountry !== null}
              >
                {values.locationCountry ? null : <option value="">—</option>}
                {/* A saved place outside the list (an earlier free-text
                  entry) stays selectable as itself: with no empty choice,
                  the browser would otherwise preselect the first country
                  and the next save would overwrite the place silently. */}
                {values.locationCountry &&
                !labels.locationOptions.some(
                  (c) => c.code === values.locationCountry,
                ) ? (
                  <option value={values.locationCountry}>
                    {values.locationCountry}
                  </option>
                ) : null}
                {labels.locationOptions.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                type="text"
                name="location_country"
                maxLength={80}
                placeholder={labels.locationHint}
                defaultValue={values.locationCountry ?? ""}
                required={values.locationCountry !== null}
              />
            )}
          </label>
        </>
      ) : null}
      {shows("pay") ? (
        <PayFields
          key={JSON.stringify([values.pay, values.payBasis])}
          pay={values.pay}
          basis={values.payBasis}
          labels={labels}
        />
      ) : null}
    </>
  );
}

/**
 * The countries a person would work in, by name: a list of what is chosen and
 * one list to add from. The form still posts the same comma-separated codes.
 */
function PreferredCountriesField({
  values,
  labels,
}: {
  values: WorkCardValues;
  labels: WorkCardFieldLabels;
}) {
  const [codes, setCodes] = useState<readonly string[]>(
    values.preferredCountries,
  );
  const options = labels.locationOptions ?? [];
  const nameOf = (code: string) =>
    options.find((o) => o.code === code)?.label ?? code;
  const selectId = useId();
  const addRef = useRef<HTMLSelectElement>(null);
  // Arrow keys change a closed list on every step: from the keyboard a country
  // is added when it is chosen (Enter, or left chosen), not on the way.
  const byKeyboard = useRef(false);
  const [picked, setPicked] = useState("");
  // One left chosen in the list counts as chosen.
  const posted = [...codes, ...(picked ? [picked] : [])].join(", ");
  const add = (code: string) => {
    setPicked("");
    if (code)
      setCodes((prev) => (prev.includes(code) ? prev : [...prev, code]));
  };
  return (
    <div className="flex flex-col gap-2 text-xs">
      <Label htmlFor={selectId}>{labels.preferredLabel}</Label>
      <input type="hidden" name="preferred_countries" value={posted} />
      {/* An emptied list is an EXPLICIT clear: a blank field means "keep". */}
      {preferredCountriesCleared(values.preferredCountries, posted) ? (
        <input type="hidden" name="preferred_countries_clear" value="1" />
      ) : null}
      {codes.length > 0 ? (
        <ul className="flex flex-wrap gap-2" data-testid="work-card-countries">
          {codes.map((code) => (
            <li key={code}>
              <Button
                type="button"
                variant="pill"
                data-testid={`work-card-country-remove-${code}`}
                aria-label={`${labels.countryRemove}: ${nameOf(code)}`}
                onClick={() => {
                  setCodes((prev) => prev.filter((c) => c !== code));
                  // After the paint: a full list was disabled until now.
                  requestAnimationFrame(() => addRef.current?.focus());
                }}
              >
                {nameOf(code)}
                <X
                  aria-hidden
                  strokeWidth={1.75}
                  className="h-4 w-4 text-text-muted"
                />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <Select
        id={selectId}
        ref={addRef}
        value={picked}
        data-testid="work-card-country-add"
        onPointerDown={() => {
          byKeyboard.current = false;
        }}
        onKeyDown={(e) => {
          byKeyboard.current = true;
          if (e.key === "Enter" && picked) {
            e.preventDefault();
            add(picked);
          }
        }}
        onChange={(e) => {
          if (byKeyboard.current) setPicked(e.target.value);
          else add(e.target.value);
        }}
        disabled={codes.length >= MAX_PREFERRED_COUNTRIES}
      >
        <option value="">{labels.countryAdd}</option>
        {options
          .filter((o) => !codes.includes(o.code))
          .map((o) => (
            <option key={o.code} value={o.code}>
              {o.label}
            </option>
          ))}
      </Select>
    </div>
  );
}

/**
 * From, to and WHAT THE FIGURE IS PAID FOR. The unit is chosen by the person,
 * never assumed: a stated figure without one is not sent. A stated unit with
 * both figures emptied removes the pay.
 */
function PayFields({
  pay,
  basis,
  labels,
}: {
  pay: StatedPay | null;
  basis: StatedPayBasis | null;
  labels: WorkCardFieldLabels;
}) {
  const [unit, setUnit] = useState<StatedPayUnit | null>(pay?.unit ?? null);
  const [stated, setStated] = useState(pay !== null);
  const [from, setFrom] = useState(pay?.min ?? null);
  const boxRef = useRef<HTMLDivElement>(null);
  const figure = (name: "salary_min" | "salary_max", value: number | null) => (
    <NumberInput
      name={name}
      decimals={statedPayDecimals(unit)}
      // "To" below "from" is refused in the field, in the browser's words.
      min={name === "salary_max" ? (from ?? 0) : 0}
      max={STATED_PAY_CAP[unit ?? "month"]}
      defaultValue={value ?? ""}
      onInput={() => {
        const typed = [...(boxRef.current?.querySelectorAll("input") ?? [])].map((i) => i.value);
        setStated(typed.some((text) => text.trim() !== ""));
        setFrom(parseTypedNumber(typed[0], statedPayDecimals(unit)));
      }}
    />
  );
  return (
    <div ref={boxRef} className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
      <label className="flex flex-col gap-1 text-xs">
        <Label>{labels.salaryMinLabel}</Label>
        {figure("salary_min", pay?.min ?? null)}
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <Label>{labels.salaryMaxLabel}</Label>
        {figure("salary_max", pay?.max ?? null)}
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-xs">
        <Label>{labels.payUnitLabel}</Label>
        <Select
          name="pay_unit"
          value={unit ?? ""}
          required={stated}
          data-testid="work-card-pay-unit"
          onChange={(e) => setUnit(isStatedPayUnit(e.target.value) ? e.target.value : null)}
        >
          {pay === null ? <option value="">{labels.availabilityOptionNone}</option> : null}
          {labels.payUnitOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-xs">
        <Label>{labels.payBasisLabel}</Label>
        <Select name="pay_basis" defaultValue={basis ?? "unspecified"} data-testid="work-card-pay-basis">
          {labels.payBasisOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </label>
    </div>
  );
}

/** Save button and its answer — the same for the whole card and for one fact. */
function WorkCardSaveRow({
  pending,
  state,
  labels,
}: {
  pending: boolean;
  state: WorkCardActionResult | null;
  labels: WorkCardFieldLabels;
}) {
  return (
    <div className="flex items-center gap-3">
      <Button
        type="submit"
        variant="primary"
        size="sm"
        className="min-h-11 w-fit"
        loading={pending}
        disabled={pending}
        data-testid="work-card-save"
      >
        {pending ? labels.saving : labels.save}
      </Button>
      {state?.ok && (
        <span
          className="text-xs text-state-success"
          role="status"
          data-testid="work-card-saved"
        >
          {labels.saved}
        </span>
      )}
      {state && !state.ok && (
        <span
          className="text-xs text-state-danger"
          role="status"
          data-testid="work-card-error"
        >
          {state.code === "needs_migration"
            ? labels.needsMigration
            : labels.errorMsg}
        </span>
      )}
    </div>
  );
}

/**
 * ONE FACT, CHANGED WHERE IT IS READ. The same fields, the same action and
 * the same row as the whole card; a field that is not on screen is posted
 * nowhere, so it keeps its value. `onSaved` closes the form: the surface it
 * was opened from already shows the new value.
 */
export function WorkCardFactForm({
  fact,
  values,
  labels,
  onSaved,
}: {
  fact: WorkCardFact;
  values: WorkCardValues;
  labels: WorkCardFieldLabels;
  onSaved: () => void;
}) {
  const [state, action, pending] = useActionState<
    WorkCardActionResult | null,
    FormData
  >(saveWorkerCardAction, null);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current
      ?.querySelector<HTMLElement>("input:not([type=hidden]), select:not(:disabled)")
      ?.focus();
  }, []);
  useEffect(() => {
    if (!state?.ok) return;
    window.dispatchEvent(new Event(WORK_CARD_SAVED_EVENT));
    onSaved();
  }, [state, onSaved]);
  return (
    <form
      ref={formRef}
      onSubmit={submitTo(action)}
      className="flex flex-col gap-4"
      data-testid={`work-card-fact-form-${fact}`}
    >
      <WorkCardFields values={values} labels={labels} only={fact} />
      <WorkCardSaveRow pending={pending} state={state} labels={labels} />
    </form>
  );
}
