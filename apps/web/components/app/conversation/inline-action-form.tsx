"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/i18n/navigation";
import { useRecordWorldChange } from "@/components/app/world-state/world-state-provider";
import { PlanLimitLink } from "@/components/app/plan-limit-link";
import {
  numberField,
  type FieldSpec,
  type FormState,
  type WorkerFormSpec,
} from "@/lib/conversation/worker-forms";
import {
  dispatchWorkerAction,
  prepareConfirmationAction,
} from "@/lib/conversation/dispatch";
import { roleContextForAction } from "@/lib/conversation/action-role-context";
import { useAuthOptional } from "@/lib/auth/context";
import { ChatAction, ChatActionRow } from "@/components/app/conversation/chat/chat-action";
import { CountrySelect, countryReadback } from "@/components/app/country-select";
import {
  SpokenLanguagePicker,
  spokenLanguageLabel,
  useSpokenLanguageOptions,
} from "@/components/app/spoken-language-picker";
import type { SpokenLanguageOption } from "@/lib/worker/spoken-language-names";
import { formatUtcDate } from "@/lib/time/display";
import { trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { NumberInput } from "@/components/ui/NumberInput";
import { LAST_DATE } from "@/lib/time/last-date";

type Phase =
  | { kind: "form" }
  | { kind: "review" }
  | { kind: "done" }
  | { kind: "error"; message: string; planLink?: boolean };

/**
 * REFUSALS SAY WHY (owner program 2026-09-23). A domain refusal that reached
 * this form used to read "Nepavyko išsaugoti. Bandyk dar kartą." — which
 * invites the person to retry something that will be refused again, and hides
 * that nothing was changed. Each code below is a decision the server made,
 * not a fault, so it gets its own sentence. Own-property lookup only (a code
 * is server data; the own-property check keeps `constructor` & co. out).
 */
const REFUSAL_KEYS: Readonly<Record<string, string>> = {
  // The rename's honest refusals (lib/company/organization-rename.ts).
  legal_name_verified: "conversation.forms.ui.errorLegalNameVerified",
  no_company_profile: "conversation.forms.ui.errorNoCompanyProfile",
  personal_workspace: "conversation.forms.ui.errorNoOrganization",
  not_authorized: "conversation.forms.ui.errorNotAllowed",
  duplicate_company: "conversation.forms.ui.errorDuplicateName",
  // The confirmed card no longer matches what is true now (e.g. the active
  // workspace was switched while the form was open) — nothing was saved.
  stale_confirmation: "conversation.forms.ui.errorStale",
  workspace_changed: "conversation.forms.ui.errorStale",
  // A place was given without a country the server can resolve.
  country_required: "conversation.forms.ui.errorCountryRequired",
  // The worker withdrew from this need (app re-check or the database,
  // 20261210091000): the same sentence the buttons show.
  worker_unavailable: "candidatePipeline.recheck.notAvailable",
  // An offer (partner) carrying a demand-only field — the direction is the
  // person's to restate, never guessed (OI-194). Nothing was created.
  intent_direction_conflict: "conversation.forms.ui.errorIntentDirectionConflict",
};
function refusalMessageKey(code: string): string | null {
  return Object.prototype.hasOwnProperty.call(REFUSAL_KEYS, code) ? REFUSAL_KEYS[code] : null;
}

/**
 * Inline conversation action form (Phase B). Renders a structured, deterministic
 * form for a reversible worker action, shows a clear REVIEW summary before the
 * write, then executes through the server dispatcher and shows the REAL result.
 * Works fully with AI OFF. Back/cancel at every step; no free-text-only fields.
 */
export function InlineActionForm({
  spec,
  locale,
  onClose,
  continueLabel,
  initialValues,
  onDone,
}: {
  spec: WorkerFormSpec;
  locale: string;
  onClose: () => void;
  /**
   * Real recruiter pilot (2026-09-04): the conversation states the REAL
   * persisted state right after the write ("the invitation waits for the
   * client"), not only a generic "saved" — so the caller receives the
   * executor's result the moment it lands. Purely informational.
   */
  onDone?: (res: { ok: true; data?: Record<string, unknown> }) => void;
  /**
   * Beta audit W-J1. `onClose` is not merely "dismiss" — for several flows it
   * IS the next step (find-work runs the actual search through it). The done
   * state used to label that button "Add another" unconditionally, so a chat
   * that had just promised "fill this in and I'll search right away" ended at
   * a button whose name denied the promise, and the wired search never ran.
   * A caller that continues somewhere real names the button after what it
   * does; everyone else keeps the generic "Add another".
   */
  continueLabel?: string;
  /**
   * V9 value-intent: PRE-FILLED field values from what the person already
   * SAID ("trūks keturių suvirintojų" → role/teamSize/description). Purely
   * initial state — every value stays visible and editable, the review step
   * still shows exactly what will be written, and the same declarative spec
   * validates it. Nothing is submitted on the person's behalf.
   */
  initialValues?: FormState;
}) {
  const t = useTranslations();
  const router = useRouter();
  const recordWorldChange = useRecordWorldChange();
  // The workspace this form was opened in — sent with the write so a switch
  // made elsewhere meanwhile is refused as `stale_context`, never written into
  // a workspace the person is not looking at. A staleness check, not authority.
  const expectedWorkspaceId = useAuthOptional()?.activeWorkspaceId ?? undefined;
  const [values, setValues] = useState<FormState>(initialValues ?? {});
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [saving, start] = useTransition();
  const languages = useSpokenLanguageOptions(locale, spec.fields.some((f) => f.kind === "language"));

  // `text-body` (16px) is not only the reading size — iOS Safari AUTO-ZOOMS any
  // input whose font-size is below 16px, which yanks the whole page on focus.
  // `min-h-11` gives the field the same 44px target as every other control.
  const inputCls =
    "min-h-11 w-full rounded-control border border-ink-500 bg-ink-800 px-3 py-2 text-body text-text-primary outline-none placeholder:text-text-muted focus:border-brand-blue";

  function set(name: string, v: string | boolean) {
    setValues((prev) => ({ ...prev, [name]: v }));
  }

  function requiredMissing(): boolean {
    return spec.fields.some(
      (f) =>
        (("required" in f && f.required) ||
          (f.kind === "select" && f.requiredWith?.some((n) => String(values[n] ?? "").trim() !== ""))) &&
        (values[f.name] == null || String(values[f.name]).trim() === ""),
    );
  }

  /** A number field holding "7,5" or "1.000" — `build` would only be refused later. */
  function numberUnreadable(): boolean {
    return spec.fields.some((f) => f.kind === "number" && typeof numberField(values[f.name], f.decimals) === "string");
  }

  function toReview() {
    if (requiredMissing() || numberUnreadable()) {
      setPhase({ kind: "error", message: t("conversation.forms.ui.errorInvalid") });
      return;
    }
    setPhase({ kind: "review" });
  }

  function save() {
    start(async () => {
      const input = spec.build(values);
      // IMPORTANT/STRONG tiers (rebuild W4): the REVIEW step the user just
      // confirmed is backed by a fresh one-time server token — the dispatcher
      // refuses the write without it, and a stale/replayed token is rejected.
      let confirmationToken: string | undefined;
      if (spec.requiresConfirmation) {
        const prep = await prepareConfirmationAction(spec.actionId, input);
        if (!prep.ok) {
          setPhase({
            kind: "error",
            message:
              prep.code === "invalid"
                ? t("conversation.forms.ui.errorInvalid")
                : t("conversation.forms.ui.errorGeneric"),
          });
          return;
        }
        confirmationToken = prep.token;
      }
      const res = await dispatchWorkerAction(spec.actionId, input, {
        locale,
        confirmationToken,
        expectedWorkspaceId,
      });
      if (res.ok) {
        trackFunnel(FUNNEL_EVENTS.profileSaved, {
          surface: "conversation",
          // W8 slice 1 — TELEMETRY TRUTH. This was hardcoded `"worker"`, so
          // every employer demand created in the chat was recorded as worker
          // activity: the one funnel that could show employer intake was
          // measuring the wrong role. Derived from the action id (the SAME
          // `company.` / `agency.` namespaces the dispatcher routes on), using
          // the EXISTING coarse role vocabulary from lib/telemetry/actions.ts
          // — no new enum. No organization or company id is attached: the
          // metadata contract is coarse role only.
          role_context: roleContextForAction(spec.actionId),
          success: true,
        });
        setPhase({ kind: "done" });
        onDone?.(res);
        // The workspace map and the Context Panel read the world again.
        recordWorldChange();
        router.refresh();
      } else {
        // `stale_context`: the workspace changed elsewhere since this form
        // opened — nothing was written, and the line says why.
        const message =
          res.code === "stale_context"
            ? t("conversation.chat.staleContext")
            : res.code === "invalid"
              ? t("conversation.forms.ui.errorInvalid")
              : res.code === "needs_migration"
                ? t("conversation.forms.ui.errorNeedsMigration")
                : res.code === "conflict"
                  ? t("conversation.forms.ui.errorConflict")
                  : res.code === "over_open_need_limit_upgrade"
                    ? t("conversation.forms.ui.errorOpenNeedLimitUpgrade")
                    : res.code === "over_open_need_limit_individual"
                      ? t("conversation.forms.ui.errorOpenNeedLimitIndividual")
                      : res.code === "over_plan_cap"
                        ? t("planCaps.generic")
                      : res.code === "country_required"
                        ? t("auth.dashboard.wow.demand.form.countryRequired")
                      : t(refusalMessageKey(res.code) ?? "conversation.forms.ui.errorGeneric");
        // The free-plan limit has a way forward: the organization's plan.
        setPhase({ kind: "error", message, planLink: res.code === "over_open_need_limit_upgrade" || res.code === "over_plan_cap" });
      }
    });
  }

  if (phase.kind === "done") {
    return (
      <div
        // A REAL status change just landed — the one place the spring belongs.
        className="ua-confirmed flex items-center justify-between gap-3 rounded-card border border-state-success/40 bg-state-success/5 px-4 py-3"
        data-testid="inline-action-done"
      >
        <span className="text-support font-semibold text-state-success">
          {t("conversation.forms.ui.saved")}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="ua-press -mr-2 inline-flex min-h-11 items-center rounded-control px-2 text-support font-semibold text-brand-blue hover:underline"
        >
          {continueLabel ?? t("conversation.forms.ui.addAnother")}
        </button>
      </div>
    );
  }

  return (
    <div
      className="flex flex-col gap-3 rounded-card border border-ink-600 bg-surface-1/40 px-4 py-3"
      data-testid={`inline-action-form-${spec.actionId}`}
    >
      <h3 className="font-display text-card-title font-semibold text-text-primary">{t(spec.titleKey)}</h3>

      {phase.kind === "review" ? (
        <div className="flex flex-col gap-2" data-testid="inline-action-review">
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("conversation.forms.ui.reviewTitle")}
          </p>
          <dl className="flex flex-col gap-1 rounded-control border border-ink-600 p-3 text-support">
            {spec.fields
              .filter((f) => {
                const v = values[f.name];
                return f.kind === "checkbox" ? v === true : v != null && String(v).trim() !== "";
              })
              .map((f) => (
                <div key={f.name} className="flex justify-between gap-3">
                  <dt className="text-text-muted">{t(f.labelKey)}</dt>
                  <dd className="text-text-primary">{displayValue(f, values[f.name], t, locale, languages)}</dd>
                </div>
              ))}
          </dl>
          <ChatActionRow>
            {/* `loading` renders a spinner and sets aria-busy, so "saving" is
                distinguishable from "disabled" without perceiving colour. */}
            <ChatAction tone="primary" loading={saving} testId="inline-action-save" onClick={save}>
              {saving ? t("conversation.forms.ui.working") : t("conversation.forms.ui.save")}
            </ChatAction>
            <ChatAction tone="secondary" disabled={saving} onClick={() => setPhase({ kind: "form" })}>
              {t("conversation.forms.ui.back")}
            </ChatAction>
          </ChatActionRow>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {spec.fields.map((f) => (
            <Field key={f.name} f={f} value={values[f.name]} onChange={set} t={t} locale={locale} languages={languages} inputCls={inputCls} />
          ))}
          <ChatActionRow>
            <ChatAction tone="primary" testId="inline-action-continue" onClick={toReview}>
              {t("conversation.forms.ui.continue")}
            </ChatAction>
            <ChatAction tone="secondary" onClick={onClose}>
              {t("conversation.forms.ui.cancel")}
            </ChatAction>
          </ChatActionRow>
        </div>
      )}

      {phase.kind === "error" && (
        <p role="alert" aria-live="polite" className="text-support text-state-danger" data-testid="inline-action-error">
          {phase.message}
          {phase.planLink ? <PlanLimitLink workspaceId={expectedWorkspaceId} testId="inline-action-plan-link" /> : null}
        </p>
      )}
    </div>
  );
}

type T = ReturnType<typeof useTranslations>;

function displayValue(
  f: FieldSpec,
  v: string | boolean | undefined,
  t: T,
  locale: string,
  languages: readonly SpokenLanguageOption[],
): string {
  if (f.kind === "checkbox") return v === true ? "✓" : "—";
  if (f.kind === "tristate") return t(`conversation.forms.tristate.${v === "yes" ? "yes" : v === "no" ? "no" : "notStated"}`);
  if (f.kind === "select") {
    const opt = f.options.find((o) => o.value === v);
    return opt ? (opt.labelKey ? t(opt.labelKey) : opt.label ?? String(v)) : String(v ?? "");
  }
  if (f.kind === "date") return formatUtcDate(String(v ?? ""), locale, { dateStyle: "medium" }) ?? String(v ?? "");
  if (f.kind === "country") return countryReadback(String(v ?? ""), locale);
  if (f.kind === "language") return spokenLanguageLabel(languages, String(v ?? ""));
  return String(v ?? "");
}

function Field({
  f,
  value,
  onChange,
  t,
  locale,
  languages,
  inputCls,
}: {
  f: FieldSpec;
  value: string | boolean | undefined;
  onChange: (name: string, v: string | boolean) => void;
  t: T;
  locale: string;
  languages: readonly SpokenLanguageOption[];
  inputCls: string;
}) {
  const label = t(f.labelKey);
  if (f.kind === "checkbox") {
    return (
      <label className="flex min-h-11 items-center gap-2 text-support text-text-secondary">
        <input
          type="checkbox"
          checked={value === true}
          onChange={(e) => onChange(f.name, e.target.checked)}
          data-testid={`field-${f.name}`}
          // A native checkbox renders ~13px; the wrapping label carries the
          // 44px row and this scales the box itself to a usable size.
          className="size-5 flex-none accent-brand-blue"
        />
        {label}
      </label>
    );
  }
  if (f.kind === "tristate") {
    const cur = typeof value === "string" ? value : "";
    return (
      <div className="flex flex-col gap-1">
        <span className="text-meta text-text-muted">{label}</span>
        <div className="flex gap-1" role="group" aria-label={label}>
          {(["yes", "no"] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => onChange(f.name, cur === opt ? "not_stated" : opt)}
              aria-pressed={cur === opt}
              data-testid={`field-${f.name}-${opt}`}
              className={`min-h-11 flex-1 rounded-control border px-3 text-support font-medium ${
                cur === opt
                  ? "border-brand-blue bg-brand-blue/10 text-brand-blue"
                  : "border-ink-500 text-text-secondary hover:bg-ink-700"
              }`}
            >
              {t(`conversation.forms.tristate.${opt}`)}
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (f.kind === "select") {
    return (
      <label className="flex flex-col gap-1 text-meta text-text-muted">
        {label}
        <select
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(f.name, e.target.value)}
          data-testid={`field-${f.name}`}
          className={inputCls}
        >
          <option value="">—</option>
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.labelKey ? t(o.labelKey) : o.label ?? o.value}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (f.kind === "country") {
    return (
      <label className="flex flex-col gap-1 text-meta text-text-muted">
        {label}
        <CountrySelect
          value={typeof value === "string" ? value : ""}
          onChange={(code) => onChange(f.name, code)}
          locale={locale}
          testId={`field-${f.name}`}
          className={inputCls}
        />
      </label>
    );
  }
  if (f.kind === "language") {
    // A <label> cannot name a listbox built from a button: it carries its own.
    return (
      <div className="flex flex-col gap-1 text-meta text-text-muted">
        <span>{label}</span>
        <SpokenLanguagePicker
          value={typeof value === "string" ? value : ""}
          onChange={(code) => onChange(f.name, code)}
          options={languages}
          ariaLabel={label}
          testId={`field-${f.name}`}
        />
      </div>
    );
  }
  if (f.kind === "date") {
    return (
      <label className="flex flex-col gap-1 text-meta text-text-muted">
        {label}
        <input
          type="date"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(f.name, e.target.value)}
          data-testid={`field-${f.name}`}
          max={LAST_DATE}
          className={inputCls}
        />
      </label>
    );
  }
  if (f.kind === "textarea") {
    return (
      <label className="flex flex-col gap-1 text-meta text-text-muted">
        {label}
        <textarea
          rows={3}
          maxLength={f.maxLength}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(f.name, e.target.value)}
          placeholder={f.placeholderKey ? t(f.placeholderKey) : undefined}
          data-testid={`field-${f.name}`}
          className={inputCls}
        />
      </label>
    );
  }
  if (f.kind === "number") {
    return (
      <label className="flex flex-col gap-1 text-meta text-text-muted">
        {label}
        <NumberInput
          bare
          decimals={f.decimals ?? 0}
          min={f.min}
          max={f.max}
          value={typeof value === "string" ? value : ""}
          onValueChange={(v) => onChange(f.name, v)}
          placeholder={f.placeholderKey ? t(f.placeholderKey) : undefined}
          data-testid={`field-${f.name}`}
          className={inputCls}
        />
      </label>
    );
  }
  return (
    <label className="flex flex-col gap-1 text-meta text-text-muted">
      {label}
      <input
        type="text"
        inputMode={f.inputMode}
        maxLength={f.maxLength}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(f.name, e.target.value)}
        placeholder={f.placeholderKey ? t(f.placeholderKey) : undefined}
        data-testid={`field-${f.name}`}
        className={inputCls}
      />
    </label>
  );
}
