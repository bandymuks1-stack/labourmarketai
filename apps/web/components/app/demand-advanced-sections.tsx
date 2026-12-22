"use client";

/**
 * Advanced structured-demand sections (marketplace precision PR 2,
 * Capability A) — the OPTIONAL "advanced details" half of the canonical
 * demand wizard. Six collapsible clusters (engagement, time, compensation,
 * accommodation, transport, requirements, process) writing the
 * `structured_v2` payload contract through the EXISTING submit path — no new
 * form system, no second demand model.
 *
 * Honesty rules baked into the controls:
 *  - every field is optional; empty = "not stated" (never a fabricated
 *    default; checkboxes persist only when checked);
 *  - closed sets only — selects/chips over the contract vocabularies;
 *  - amounts are explicit-currency integer cents; gross/net is its own field;
 *  - the talent-pool listing kind immediately shows its disclosure text.
 *
 * All controls are real (no fake-clickable cards); section headers are real
 * buttons with aria-expanded; chips use aria-pressed.
 */
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Input } from "@/components/ui/Input";
import { NumberInput, reportUnreadableNumbers } from "@/components/ui/NumberInput";
import { Label } from "@/components/ui/Label";
import { DarkListbox } from "@/components/ui/DarkListbox";
import { Button } from "@/components/ui/Button";
import type { NumberRule } from "@/lib/numbers/number-text";
import { cn } from "@/lib/utils";
import {
  ACCOMMODATION_AMENITIES,
  ACCOMMODATION_PAYERS,
  ACCOMMODATION_STATES,
  APPLICATION_METHODS,
  DEDUCTION_KINDS,
  ENGAGEMENT_FORMS,
  LANGUAGE_LEVELS,
  LICENCE_CATEGORIES,
  LISTING_KINDS,
  OPPORTUNITY_TYPES,
  PAY_BASES,
  PAY_UNITS,
  PAYMENT_FREQUENCIES,
  REQUIREMENT_LANGUAGES,
  ROOM_TYPES,
  SHIFT_KINDS,
  TARGET_SUPPLIES,
  TRANSPORT_LEVELS,
} from "@/lib/demand/structured-demand-v2";
import type { RequirementPriorityKey, RequirementTier } from "@/lib/demand/structured-demand-v2";
import {
  DEDUCTION_AMOUNT_RULE,
  DEMAND_NUMBER_FIELDS,
  LAST_DEMAND_DATE,
  payRule,
} from "@/lib/demand/structured-demand-form";
import type {
  AdvancedDemandFormState,
  DeductionRow,
  LanguageRow,
} from "@/lib/demand/structured-demand-form";
import { DEMAND_CURRENCY_OPTIONS } from "@/lib/demand/structured-demand-form";
import { countryOptionsForLocale } from "@/lib/location/country-options";
import { WORKER_LANGUAGE_NATIVE_NAMES } from "@/lib/worker/worker-languages-model";

/** Language display names: the ONE native-name map (worker-languages-model). */
const LANGUAGE_NATIVE_NAMES: Record<string, string> = WORKER_LANGUAGE_NATIVE_NAMES;

const CURRENCY_OPTIONS = DEMAND_CURRENCY_OPTIONS;

/**
 * THE CLUSTERS THAT OPEN ALREADY EXPANDED — the demand-first launch path.
 *
 * An employer states a need as: how many, doing what, where, FROM WHEN, on
 * WHAT SHIFT, for WHAT PAY, with WHICH mandatory certificates and languages.
 * The first three live in the wizard's own step 2. The last four live here,
 * and they were behind a closed accordion.
 *
 * Production on 2026-09-15, all 20 `customer_requests`:
 *   compensation stated .....  0
 *   requirements stated .....  0   (certificates / languages)
 *   time cluster stated .....  1
 * Meanwhile only 5/20 carry a headcount and 7/20 an occupation — the rows
 * reaching canonical DEMAND are too thin for the matching engine to rank on.
 *
 * This is the same defect, with the same evidence shape, that already moved
 * `opportunityType` out of a collapsed cluster (0 of 17 demands carried a
 * type while it was buried). A control nobody opens is a field nobody fills.
 *
 * NOTHING ELSE CHANGES. Same fields, same state, same wire shape, same
 * server-side sanitizer. An untouched input is still omitted entirely — open
 * is not pre-filled, and an expanded empty cluster states nothing. The four
 * clusters that are NOT on the launch path (engagement, accommodation,
 * transport, process) stay collapsed progressive disclosure; accommodation
 * and transport additionally already have their headline select in step 2.
 */
const LAUNCH_PATH_SECTIONS: Readonly<Record<string, boolean>> = {
  time: true,
  compensation: true,
  requirements: true,
};

/**
 * EVERY CLUSTER STARTS CLOSED (coordinator decision 2026-11-22, item 2, on the
 * owner's orders of 2026-11-21/22: only the fields the action needs, extras
 * behind a disclosure). Step 2 opened to ~2,700 px of optional clusters at
 * 390 px. The fill-rate intent above is kept another way: the launch-path
 * clusters are emphasised rows, and every closed row says how many of its
 * fields are filled, so what adds value is named and what is done is seen.
 */
const SECTION_FIELDS: Readonly<Record<string, readonly (keyof AdvancedDemandFormState)[]>> = {
  engagement: ["opportunityType", "targetSupply", "engagementForm", "contractCountry"],
  time: ["startEarliest", "startLatest", "endDate", "hoursPerWeek", "minGuaranteedHours", "shifts", "overtimeExpected", "applicationDeadline"],
  compensation: ["compMin", "compMax", "basis", "unit", "guaranteedBase", "perDiem", "paymentFrequency", "deductions", "noDeductions"],
  accommodation: ["accommodationState", "accommodationPayer", "accommodationPrice", "accommodationPricePeriod", "room", "occupancy", "distanceKm", "amenities", "deposit", "familyPossible"],
  transport: ["internationalTravel", "dailyTransport", "betweenSites", "arrivalPickup", "companyVehicle", "fuelCard", "ownVehicleRequired", "licenceCategories", "returnTravel"],
  requirements: ["certificates", "languages", "minExperienceYears", "drawingsReading", "independentWork", "leadership", "ownTools", "ownVehicle", "ownWorkwear"],
  process: ["applicationMethod", "documentVerification", "interviewStages", "listingKind", "practicalTest", "responseDeadlineDays"],
};

/** How many of a cluster's fields hold something (a choice, a value, a ticked box). */
function filledCount(state: AdvancedDemandFormState, id: string): number {
  return (SECTION_FIELDS[id] ?? []).filter((k) => {
    const v = (state as unknown as Record<string, unknown>)[k];
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === "boolean") return v;
    return typeof v === "string" ? v.trim().length > 0 : v != null;
  }).length;
}

type Patch = (patch: Partial<AdvancedDemandFormState>) => void;

// ── Shared controls ──────────────────────────────────────────────────────────
// At module level on purpose: a component defined inside another one is a new
// component on every render, so its field lost the focus and the half-typed
// text ("7," on the way to "7,5") after each key.

function Select({
  label,
  value,
  onValue,
  options,
  testId,
}: {
  label: string;
  value: string;
  onValue: (v: string) => void;
  options: { value: string; label: string }[];
  testId?: string;
}) {
  const t = useTranslations("structuredDemand");
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <Label>{label}</Label>
      <DarkListbox
        value={value}
        onChange={onValue}
        options={options}
        ariaLabel={label}
        placeholder={t("notStated")}
        testId={testId}
      />
    </label>
  );
}

function NumberField({
  label,
  value,
  onValue,
  rule,
  testId,
}: {
  label: string;
  value: string;
  onValue: (v: string) => void;
  rule: NumberRule;
  testId?: string;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <Label>{label}</Label>
      <NumberInput
        {...rule}
        value={value}
        onValueChange={onValue}
        data-testid={testId}
      />
    </label>
  );
}

function DateField({
  label,
  value,
  onValue,
  min,
  testId,
}: {
  label: string;
  value: string;
  onValue: (v: string) => void;
  /** The day this one is not before; "" when none is stated. */
  min?: string;
  testId?: string;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <Label>{label}</Label>
      <Input
        type="date"
        value={value}
        min={min || undefined}
        max={LAST_DEMAND_DATE}
        onChange={(e) => onValue(e.target.value)}
        data-testid={testId}
      />
    </label>
  );
}

function CheckRow({
  label,
  checked,
  onChecked,
  testId,
}: {
  label: string;
  checked: boolean;
  onChecked: (v: boolean) => void;
  testId?: string;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-text-secondary">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChecked(e.target.checked)}
        className="h-4 w-4 accent-brand-orange"
        data-testid={testId}
      />
      {label}
    </label>
  );
}

function Chips({
  label,
  values,
  selected,
  onToggle,
  render,
  testId,
}: {
  label: string;
  values: readonly string[];
  selected: string[];
  onToggle: (v: string) => void;
  render: (v: string) => string;
  testId?: string;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="contents">
        <Label>{label}</Label>
      </legend>
      <ul className="flex flex-wrap gap-2" data-testid={testId}>
        {values.map((v) => {
          const isSelected = selected.includes(v);
          return (
            <li key={v}>
              <button
                type="button"
                onClick={() => onToggle(v)}
                aria-pressed={isSelected}
                data-value={v}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-sm transition-colors",
                  isSelected
                    ? "border-brand-orange bg-brand-orange text-ink-900"
                    : "border-ink-500 text-text-secondary hover:border-text-muted",
                )}
              >
                {render(v)}
              </button>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

function Section({
  id,
  isOpen,
  filled,
  onToggle,
  title,
  children,
}: {
  id: string;
  isOpen: boolean;
  filled: number;
  onToggle: (id: string, root: ParentNode | null) => void;
  title: string;
  children: ReactNode;
}) {
  const launchPath = LAUNCH_PATH_SECTIONS[id] === true;
  return (
    <section className={launchPath ? "rounded-md border border-brand-blue/40" : "rounded-md border border-ink-600"}>
      <button
        type="button"
        onClick={(e) => onToggle(id, e.currentTarget.parentElement)}
        aria-expanded={isOpen}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-3 text-left"
        data-testid={`sdv2-section-${id}`}
        data-launch-path={launchPath || undefined}
      >
        <span className="text-sm font-semibold text-text-primary">{title}</span>
        <span className="flex shrink-0 items-center gap-2 text-text-muted">
          {filled > 0 ? (
            <span
              className="inline-flex min-w-6 items-center justify-center rounded-full border border-brand-blue/50 px-1.5 text-xs font-medium tabular-nums text-brand-blue"
              data-testid={`sdv2-section-${id}-filled`}
            >
              ✓ {filled}
            </span>
          ) : null}
          <span aria-hidden>{isOpen ? "−" : "+"}</span>
        </span>
      </button>
      {isOpen && <div className="flex flex-col gap-4 border-t border-ink-600 p-4">{children}</div>}
    </section>
  );
}

export function DemandAdvancedSections({
  state,
  onChange,
  open,
  onOpen,
  offer = false,
}: {
  state: AdvancedDemandFormState;
  onChange: Patch;
  /** Which clusters are open. The form holds it, so it can open the one with a
   *  number to correct, and a cluster stays open when the person comes back. */
  open: Readonly<Record<string, boolean>>;
  onOpen: (id: string, isOpen: boolean) => void;
  /** The form files an OFFER (intent partner → agency_offer). The opportunity
   *  type describes a NEED; an offer carrying one is refused server-side as
   *  intent_direction_conflict (OI-194), so it is not offered here. */
  offer?: boolean;
}) {
  const t = useTranslations("structuredDemand");
  /** A cluster holding a wrong number or date stays open until it is corrected. */
  const toggle = (id: string, root: ParentNode | null) => {
    if (open[id] && reportUnreadableNumbers(root)) return;
    onOpen(id, !open[id]);
  };
  const section = (id: string) => ({
    id,
    isOpen: open[id] === true,
    filled: filledCount(state, id),
    onToggle: toggle,
  });

  const enumOptions = (prefix: string, values: readonly string[]) =>
    values.map((v) => ({ value: v, label: t(`${prefix}.${v}`) }));

  const toggleIn = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  // ── Requirement tier picker (Wagon 4) — a compact two-state chip pair for
  //    a STATED requirement: "Būtina" (mandatory, engine blocks on a miss) /
  //    "Pageidautina" (preferred, a miss stays a discussion point). Clicking
  //    the active chip clears it back to the engine default — nothing is
  //    ever silently pre-picked. ───────────────────────────────────────────
  function setPriority(key: RequirementPriorityKey, value: "" | RequirementTier) {
    onChange({
      requirementPriorities: { ...state.requirementPriorities, [key]: value },
    });
  }

  function TierPicker({
    label,
    priorityKey,
  }: {
    label: string;
    priorityKey: RequirementPriorityKey;
  }) {
    const value = state.requirementPriorities[priorityKey];
    return (
      <div
        className="flex flex-wrap items-center gap-2 rounded-md border border-ink-600 bg-ink-800/30 px-2.5 py-1.5"
        data-testid={`sdv2-tier-${priorityKey}`}
        title={t("requirementTier.hint")}
      >
        <span className="text-xs text-text-secondary">{label}</span>
        {(["mandatory", "preferred"] as const).map((tier) => {
          const active = value === tier;
          return (
            <button
              key={tier}
              type="button"
              onClick={() => setPriority(priorityKey, active ? "" : tier)}
              aria-pressed={active}
              data-tier={tier}
              className={cn(
                "inline-flex min-h-11 items-center rounded-full border px-2.5 py-1 text-xs transition-colors",
                active
                  ? tier === "mandatory"
                    ? "border-brand-orange bg-brand-orange text-ink-900"
                    : "border-brand-blue bg-brand-blue/15 text-brand-blue"
                  : "border-ink-500 text-text-secondary hover:border-text-muted",
              )}
            >
              {t(`requirementTier.${tier}`)}
            </button>
          );
        })}
      </div>
    );
  }

  const langLabel = (code: string) => LANGUAGE_NATIVE_NAMES[code] ?? code.toUpperCase();

  // ── Deduction rows ─────────────────────────────────────────────────────────

  function setDeduction(i: number, patch: Partial<DeductionRow>) {
    const next = state.deductions.map((d, idx) => (idx === i ? { ...d, ...patch } : d));
    onChange({ deductions: next });
  }

  function setLanguage(i: number, patch: Partial<LanguageRow>) {
    const next = state.languages.map((l, idx) => (idx === i ? { ...l, ...patch } : l));
    onChange({ languages: next });
  }

  const periodOptions = [
    { value: "day", label: t("period.day") },
    { value: "week", label: t("period.week") },
    { value: "month", label: t("period.month") },
  ];

  return (
    <div className="flex flex-col gap-3" data-testid="demand-advanced-sections">
      <div>
        <p className="text-sm font-semibold text-text-primary">{t("advancedTitle")}</p>
        <p className="text-xs text-text-muted">{t("advancedHint")}</p>
      </div>

      {/* ── Engagement & scope ─────────────────────────────────────────────── */}
      <Section {...section("engagement")} title={t("sections.engagement")}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {!offer && (
            <Select
              label={t("opportunityTypeLabel")}
              value={state.opportunityType}
              onValue={(v) => onChange({ opportunityType: v })}
              options={enumOptions("opportunityType", OPPORTUNITY_TYPES)}
              testId="sdv2-opportunity-type"
            />
          )}
          <Select
            label={t("targetSupplyLabel")}
            value={state.targetSupply}
            onValue={(v) => onChange({ targetSupply: v })}
            options={enumOptions("targetSupply", TARGET_SUPPLIES)}
            testId="sdv2-target-supply"
          />
          <Select
            label={t("engagementFormLabel")}
            value={state.engagementForm}
            onValue={(v) => onChange({ engagementForm: v })}
            options={enumOptions("engagementForm", ENGAGEMENT_FORMS)}
            testId="sdv2-engagement-form"
          />
          <Select
            label={t("contractCountryLabel")}
            value={state.contractCountry}
            onValue={(v) => onChange({ contractCountry: v })}
            options={countryOptionsForLocale(useLocale())}
            testId="sdv2-contract-country"
          />
        </div>
      </Section>

      {/* ── Time & schedule ────────────────────────────────────────────────── */}
      <Section {...section("time")} title={t("sections.time")}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DateField
            label={t("startEarliestLabel")}
            value={state.startEarliest}
            onValue={(v) => onChange({ startEarliest: v })}
            testId="sdv2-start-earliest"
          />
          <DateField
            label={t("startLatestLabel")}
            value={state.startLatest}
            min={state.startEarliest}
            onValue={(v) => onChange({ startLatest: v })}
            testId="sdv2-start-latest"
          />
          <DateField
            label={t("endDateLabel")}
            value={state.endDate}
            min={state.startEarliest}
            onValue={(v) => onChange({ endDate: v })}
            testId="sdv2-end-date"
          />
          <DateField
            label={t("applicationDeadlineLabel")}
            value={state.applicationDeadline}
            onValue={(v) => onChange({ applicationDeadline: v })}
          />
          <NumberField
            rule={DEMAND_NUMBER_FIELDS.hoursPerWeek.rule}
            label={t("hoursPerWeekLabel")}
            value={state.hoursPerWeek}
            onValue={(v) => onChange({ hoursPerWeek: v })}
            testId="sdv2-hours-per-week"
          />
          <NumberField
            rule={DEMAND_NUMBER_FIELDS.minGuaranteedHours.rule}
            label={t("minGuaranteedHoursLabel")}
            value={state.minGuaranteedHours}
            onValue={(v) => onChange({ minGuaranteedHours: v })}
            testId="sdv2-min-guaranteed-hours"
          />
        </div>
        <Chips
          label={t("shiftsLabel")}
          values={SHIFT_KINDS}
          selected={state.shifts}
          onToggle={(v) => onChange({ shifts: toggleIn(state.shifts, v) })}
          render={(v) => t(`shift.${v}`)}
          testId="sdv2-shifts"
        />
        {state.shifts.includes("night") && (
          <TierPicker label={t("shift.night")} priorityKey="night_shifts" />
        )}
        {state.shifts.includes("weekend") && (
          <TierPicker label={t("shift.weekend")} priorityKey="weekend_shifts" />
        )}
        <CheckRow
          label={t("overtimeExpectedLabel")}
          checked={state.overtimeExpected}
          onChecked={(v) => onChange({ overtimeExpected: v })}
        />
      </Section>

      {/* ── Compensation ───────────────────────────────────────────────────── */}
      <Section {...section("compensation")} title={t("sections.compensation")}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <NumberField
            rule={DEMAND_NUMBER_FIELDS.compMin.rule}
            label={t("compMinLabel")}
            value={state.compMin}
            onValue={(v) => onChange({ compMin: v })}
            testId="sdv2-comp-min"
          />
          <NumberField
            rule={payRule(state, "compMax")}
            label={t("compMaxLabel")}
            value={state.compMax}
            onValue={(v) => onChange({ compMax: v })}
            testId="sdv2-comp-max"
          />
          <Select
            label={t("currencyLabel")}
            value={state.currency}
            onValue={(v) => onChange({ currency: v })}
            options={CURRENCY_OPTIONS.map((c) => ({ value: c, label: c }))}
          />
          <Select
            label={t("payUnitLabel")}
            value={state.unit}
            onValue={(v) => onChange({ unit: v })}
            options={enumOptions("payUnit", PAY_UNITS)}
            testId="sdv2-pay-unit"
          />
          <Select
            label={t("payBasisLabel")}
            value={state.basis}
            onValue={(v) => onChange({ basis: v })}
            options={enumOptions("payBasis", PAY_BASES)}
            testId="sdv2-pay-basis"
          />
          <Select
            label={t("paymentFrequencyLabel")}
            value={state.paymentFrequency}
            onValue={(v) => onChange({ paymentFrequency: v })}
            options={enumOptions("paymentFrequency", PAYMENT_FREQUENCIES)}
          />
          <NumberField
            rule={payRule(state, "guaranteedBase")}
            label={t("guaranteedBaseLabel")}
            value={state.guaranteedBase}
            onValue={(v) => onChange({ guaranteedBase: v })}
            testId="sdv2-guaranteed-base"
          />
          <NumberField
            rule={DEMAND_NUMBER_FIELDS.perDiem.rule}
            label={t("perDiemLabel")}
            value={state.perDiem}
            onValue={(v) => onChange({ perDiem: v })}
          />
        </div>

        {/* Deductions — each row is an explicit, itemized fact. */}
        <div className="flex flex-col gap-2">
          <Label>{t("deductionsLabel")}</Label>
          <p className="text-xs text-text-muted">{t("deductionsHelp")}</p>
          {state.deductions.map((d, i) => (
            <div
              key={i}
              className="grid grid-cols-1 items-end gap-2 rounded-md border border-ink-600 p-3 sm:grid-cols-[1fr_1fr_1fr_auto]"
              data-testid={`sdv2-deduction-${i}`}
            >
              <Select
                label={t("deductionKindLabel")}
                value={d.kind}
                onValue={(v) => setDeduction(i, { kind: v as DeductionRow["kind"] })}
                options={enumOptions("deductionKind", DEDUCTION_KINDS)}
              />
              <NumberField
                rule={DEDUCTION_AMOUNT_RULE}
                label={t("deductionAmountLabel")}
                value={d.amount}
                onValue={(v) => setDeduction(i, { amount: v })}
              />
              <Select
                label={t("deductionPeriodLabel")}
                value={d.period}
                onValue={(v) => setDeduction(i, { period: v as DeductionRow["period"] })}
                options={[...periodOptions, { value: "once", label: t("period.once") }]}
              />
              <Button
                className="min-h-11"
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  onChange({ deductions: state.deductions.filter((_, idx) => idx !== i) })
                }
              >
                {t("removeLabel")}
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              className="min-h-11"
              type="button"
              size="sm"
              variant="secondary"
              disabled={state.deductions.length >= 10 || state.noDeductions}
              onClick={() =>
                onChange({
                  deductions: [
                    ...state.deductions,
                    { kind: "accommodation", amount: "", period: "" },
                  ],
                })
              }
              data-testid="sdv2-add-deduction"
            >
              + {t("addDeductionLabel")}
            </Button>
            <CheckRow
              label={t("noDeductionsLabel")}
              checked={state.noDeductions}
              onChecked={(v) =>
                onChange({ noDeductions: v, ...(v ? { deductions: [] } : {}) })
              }
              testId="sdv2-no-deductions"
            />
          </div>
        </div>
      </Section>

      {/* ── Accommodation ──────────────────────────────────────────────────── */}
      <Section {...section("accommodation")} title={t("sections.accommodation")}>
        <Select
          label={t("accommodationStateLabel")}
          value={state.accommodationState}
          onValue={(v) => onChange({ accommodationState: v })}
          options={enumOptions("accommodationState", ACCOMMODATION_STATES)}
          testId="sdv2-accommodation-state"
        />
        {state.accommodationState === "not_offered" && (
          <TierPicker
            label={t("requirementTier.accommodationSelf")}
            priorityKey="accommodation"
          />
        )}
        {state.accommodationState === "offered" && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select
                label={t("accommodationPayerLabel")}
                value={state.accommodationPayer}
                onValue={(v) => onChange({ accommodationPayer: v })}
                options={enumOptions("accommodationPayer", ACCOMMODATION_PAYERS)}
              />
              <Select
                label={t("roomLabel")}
                value={state.room}
                onValue={(v) => onChange({ room: v })}
                options={enumOptions("room", ROOM_TYPES)}
              />
              <NumberField
                rule={DEMAND_NUMBER_FIELDS.accommodationPrice.rule}
                label={t("accommodationPriceLabel")}
                value={state.accommodationPrice}
                onValue={(v) => onChange({ accommodationPrice: v })}
                testId="sdv2-accommodation-price"
              />
              <Select
                label={t("accommodationPricePeriodLabel")}
                value={state.accommodationPricePeriod}
                onValue={(v) => onChange({ accommodationPricePeriod: v })}
                options={periodOptions}
              />
              <NumberField
                rule={DEMAND_NUMBER_FIELDS.occupancy.rule}
                label={t("occupancyLabel")}
                value={state.occupancy}
                onValue={(v) => onChange({ occupancy: v })}
              />
              <NumberField
                rule={DEMAND_NUMBER_FIELDS.distanceKm.rule}
                label={t("distanceKmLabel")}
                value={state.distanceKm}
                onValue={(v) => onChange({ distanceKm: v })}
              />
              <NumberField
                rule={DEMAND_NUMBER_FIELDS.deposit.rule}
                label={t("depositLabel")}
                value={state.deposit}
                onValue={(v) => onChange({ deposit: v })}
              />
            </div>
            <Chips
              label={t("amenitiesLabel")}
              values={ACCOMMODATION_AMENITIES}
              selected={state.amenities}
              onToggle={(v) => onChange({ amenities: toggleIn(state.amenities, v) })}
              render={(v) => t(`amenity.${v}`)}
            />
            <CheckRow
              label={t("familyPossibleLabel")}
              checked={state.familyPossible}
              onChecked={(v) => onChange({ familyPossible: v })}
            />
          </>
        )}
      </Section>

      {/* ── Transport ──────────────────────────────────────────────────────── */}
      <Section {...section("transport")} title={t("sections.transport")}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label={t("internationalTravelLabel")}
            value={state.internationalTravel}
            onValue={(v) => onChange({ internationalTravel: v })}
            options={enumOptions("transportLevel", TRANSPORT_LEVELS)}
            testId="sdv2-international-travel"
          />
          <Select
            label={t("dailyTransportLabel")}
            value={state.dailyTransport}
            onValue={(v) => onChange({ dailyTransport: v })}
            options={enumOptions("transportLevel", TRANSPORT_LEVELS)}
          />
          <Select
            label={t("betweenSitesLabel")}
            value={state.betweenSites}
            onValue={(v) => onChange({ betweenSites: v })}
            options={enumOptions("transportLevel", TRANSPORT_LEVELS)}
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <CheckRow
            label={t("arrivalPickupLabel")}
            checked={state.arrivalPickup}
            onChecked={(v) => onChange({ arrivalPickup: v })}
          />
          <CheckRow
            label={t("companyVehicleLabel")}
            checked={state.companyVehicle}
            onChecked={(v) => onChange({ companyVehicle: v })}
          />
          <CheckRow
            label={t("fuelCardLabel")}
            checked={state.fuelCard}
            onChecked={(v) => onChange({ fuelCard: v })}
          />
          <CheckRow
            label={t("ownVehicleRequiredLabel")}
            checked={state.ownVehicleRequired}
            onChecked={(v) => onChange({ ownVehicleRequired: v })}
            testId="sdv2-own-vehicle-required"
          />
          <CheckRow
            label={t("returnTravelLabel")}
            checked={state.returnTravel}
            onChecked={(v) => onChange({ returnTravel: v })}
          />
        </div>
        {state.ownVehicleRequired && (
          <TierPicker label={t("ownVehicleLabel")} priorityKey="own_vehicle" />
        )}
        <Chips
          label={t("licenceCategoriesLabel")}
          values={LICENCE_CATEGORIES}
          selected={state.licenceCategories}
          onToggle={(v) =>
            onChange({ licenceCategories: toggleIn(state.licenceCategories, v) })
          }
          render={(v) => v}
          testId="sdv2-licence-categories"
        />
        {state.licenceCategories.length > 0 && (
          <TierPicker
            label={t("licenceCategoriesLabel")}
            priorityKey="licence_categories"
          />
        )}
      </Section>

      {/* ── Candidate requirements ─────────────────────────────────────────── */}
      <Section {...section("requirements")} title={t("sections.requirements")}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <NumberField
            rule={DEMAND_NUMBER_FIELDS.minExperienceYears.rule}
            label={t("minExperienceYearsLabel")}
            value={state.minExperienceYears}
            onValue={(v) => onChange({ minExperienceYears: v })}
            testId="sdv2-min-experience"
          />
        </div>
        {state.minExperienceYears.trim().length > 0 && (
          <TierPicker
            label={t("minExperienceYearsLabel")}
            priorityKey="min_experience"
          />
        )}

        {/* Languages — closed lang + CEFR level rows. */}
        <div className="flex flex-col gap-2">
          <Label>{t("languagesLabel")}</Label>
          {state.languages.map((l, i) => (
            <div
              key={i}
              className="grid grid-cols-1 items-end gap-2 rounded-md border border-ink-600 p-3 sm:grid-cols-[1fr_1fr_auto]"
              data-testid={`sdv2-language-${i}`}
            >
              <Select
                label={t("languageLabel")}
                value={l.lang}
                onValue={(v) => setLanguage(i, { lang: v })}
                options={REQUIREMENT_LANGUAGES.map((code) => ({
                  value: code,
                  label: langLabel(code),
                }))}
              />
              <Select
                label={t("languageLevelLabel")}
                value={l.level}
                onValue={(v) => setLanguage(i, { level: v })}
                options={LANGUAGE_LEVELS.map((lv) => ({ value: lv, label: lv }))}
              />
              <Button
                className="min-h-11"
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  onChange({ languages: state.languages.filter((_, idx) => idx !== i) })
                }
              >
                {t("removeLabel")}
              </Button>
              <div className="sm:col-span-3">
                <CheckRow
                  label={t("onePerTeamLabel")}
                  checked={l.onePerTeam}
                  onChecked={(v) => setLanguage(i, { onePerTeam: v })}
                />
              </div>
            </div>
          ))}
          <Button
            className="min-h-11"
            type="button"
            size="sm"
            variant="secondary"
            disabled={state.languages.length >= 5}
            onClick={() =>
              onChange({
                languages: [...state.languages, { lang: "en", level: "B1", onePerTeam: false }],
              })
            }
            data-testid="sdv2-add-language"
          >
            + {t("addLanguageLabel")}
          </Button>
          {state.languages.length >= 2 && (
            <TierPicker
              label={t("requirementTier.secondaryLanguages")}
              priorityKey="secondary_languages"
            />
          )}
        </div>

        {/* Certificates — bounded owner-side text; never worker-exposed as
            free text (worker exposure waits for a certificate taxonomy). */}
        <div className="flex flex-col gap-2">
          <Label>{t("certificatesLabel")}</Label>
          <p className="text-xs text-text-muted">{t("certificatesHelp")}</p>
          {state.certificates.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                type="text"
                value={c}
                maxLength={300}
                onChange={(e) =>
                  onChange({
                    certificates: state.certificates.map((x, idx) =>
                      idx === i ? e.target.value : x,
                    ),
                  })
                }
                data-testid={`sdv2-certificate-${i}`}
              />
              <Button
                className="min-h-11"
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  onChange({
                    certificates: state.certificates.filter((_, idx) => idx !== i),
                  })
                }
              >
                {t("removeLabel")}
              </Button>
            </div>
          ))}
          <Button
            className="min-h-11"
            type="button"
            size="sm"
            variant="secondary"
            disabled={state.certificates.length >= 10}
            onClick={() => onChange({ certificates: [...state.certificates, ""] })}
            data-testid="sdv2-add-certificate"
          >
            + {t("addCertificateLabel")}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <CheckRow
            label={t("ownToolsLabel")}
            checked={state.ownTools}
            onChecked={(v) => onChange({ ownTools: v })}
          />
          <CheckRow
            label={t("ownVehicleLabel")}
            checked={state.ownVehicle}
            onChecked={(v) => onChange({ ownVehicle: v })}
          />
          <CheckRow
            label={t("ownWorkwearLabel")}
            checked={state.ownWorkwear}
            onChecked={(v) => onChange({ ownWorkwear: v })}
          />
          <CheckRow
            label={t("drawingsReadingLabel")}
            checked={state.drawingsReading}
            onChecked={(v) => onChange({ drawingsReading: v })}
          />
          <CheckRow
            label={t("independentWorkLabel")}
            checked={state.independentWork}
            onChecked={(v) => onChange({ independentWork: v })}
          />
          <CheckRow
            label={t("leadershipLabel")}
            checked={state.leadership}
            onChecked={(v) => onChange({ leadership: v })}
          />
        </div>
        {state.ownTools && (
          <TierPicker label={t("ownToolsLabel")} priorityKey="own_tools" />
        )}
        {state.ownVehicle && !state.ownVehicleRequired && (
          <TierPicker label={t("ownVehicleLabel")} priorityKey="own_vehicle" />
        )}
      </Section>

      {/* ── Application process ────────────────────────────────────────────── */}
      <Section {...section("process")} title={t("sections.process")}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label={t("applicationMethodLabel")}
            value={state.applicationMethod}
            onValue={(v) => onChange({ applicationMethod: v })}
            options={enumOptions("applicationMethod", APPLICATION_METHODS)}
          />
          <NumberField
            rule={DEMAND_NUMBER_FIELDS.interviewStages.rule}
            label={t("interviewStagesLabel")}
            value={state.interviewStages}
            onValue={(v) => onChange({ interviewStages: v })}
          />
          <NumberField
            rule={DEMAND_NUMBER_FIELDS.responseDeadlineDays.rule}
            label={t("responseDeadlineDaysLabel")}
            value={state.responseDeadlineDays}
            onValue={(v) => onChange({ responseDeadlineDays: v })}
          />
          <Select
            label={t("listingKindLabel")}
            value={state.listingKind}
            onValue={(v) => onChange({ listingKind: v })}
            options={enumOptions("listingKind", LISTING_KINDS)}
            testId="sdv2-listing-kind"
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <CheckRow
            label={t("practicalTestLabel")}
            checked={state.practicalTest}
            onChecked={(v) => onChange({ practicalTest: v })}
          />
          <CheckRow
            label={t("documentVerificationLabel")}
            checked={state.documentVerification}
            onChecked={(v) => onChange({ documentVerification: v })}
          />
        </div>
        {state.listingKind === "talent_pool" && (
          <p
            className="rounded-md border border-state-warning/40 bg-state-warning/10 px-3 py-2 text-xs text-text-secondary"
            role="note"
            data-testid="sdv2-talent-pool-disclosure"
          >
            {t("talentPoolDisclosure")}
          </p>
        )}
      </Section>
    </div>
  );
}
