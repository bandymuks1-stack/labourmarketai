"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { DraftType, DemandDraftRow } from "@/lib/demand/demand-drafts";
import { errorTask, recordEvent, trackFunnel } from "@/lib/telemetry/task";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import {
  saveDemandDraftAction,
  deleteDemandDraftAction,
} from "@/lib/demand/demand-drafts-actions";
import { LocalDictationButton } from "@/components/app/voice/local-dictation-button";
import { OptionCards } from "@/components/ui/OptionCards";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { Button } from "@/components/ui/Button";

/**
 * Generic demand draft form. One form per draft_type — the caller
 * passes the field schema + i18n namespace; the form handles save +
 * delete + the loading states.
 *
 * Honesty:
 *   - Save button is hidden when nothing changed AND nothing is filled.
 *   - Delete button only renders when an existing draft is present.
 *   - The "Išsaugota privačiai" success line is shown after save and
 *     explicitly states the draft stays private — no auto-publish.
 *   - No matching / verified / confirmed wording reachable from
 *     this component.
 */
export type FormField = {
  /** Key in the payload object (e.g. `title`). Broad `string` here
   *  because `keyof DemandDraftPayload` narrows to the intersection
   *  of the three payload unions; the server action validates the
   *  per-type allowlist before any DB write. */
  key: string;
  /** i18n key under the form's namespace (e.g. `field.title.label`). */
  labelKey: string;
  placeholderKey: string;
  /** "text" (input) | "textarea" | "select" | "optioncards" (radio cards for
   *  a small finite set — replaces the clumsy mobile <select>). */
  variant: "text" | "textarea" | "select" | "optioncards";
  /** For variant=select / optioncards. */
  selectOptionsKey?: string;
  /** Optional grid columns for variant=optioncards (default 2). */
  optionColumns?: 1 | 2 | 3;
  /** Optional i18n key for a one-line helper under an optioncards field. */
  helpKey?: string;
};

export function DemandDraftForm({
  viewerId,
  draftType,
  fields,
  i18nNamespace,
  initialDraft,
  selectOptions = {},
}: {
  viewerId: string;
  draftType: DraftType;
  fields: readonly FormField[];
  /** e.g. "roleDashboards.company.draftForm" */
  i18nNamespace: string;
  initialDraft: DemandDraftRow | null;
  /** For each `select` field, the options keyed by `selectOptionsKey`.
   *  Each option is `{ value, labelKey }`. */
  selectOptions?: Record<
    string,
    readonly { value: string; labelKey: string }[]
  >;
}) {
  const t = useTranslations(i18nNamespace);
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() => {
    const payload = (initialDraft?.payload ?? {}) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const f of fields) {
      const v = payload[f.key as string];
      out[f.key as string] = typeof v === "string" ? v : "";
    }
    return out;
  });
  // Keep the ID and version of the text on screen, even during a route
  // refresh. A replacement draft must not inherit the previous remove button.
  const [{ displayed, source }, setDraft] = useState({ displayed: initialDraft, source: initialDraft });
  const [uncertain, setUncertain] = useState(false);
  const buyerView = draftType === "buyer_request" ? {
    viewerId,
    draftId: displayed?.id ?? null,
    updatedAt: displayed?.updated_at ?? null,
  } : undefined;
  const [error, setError] = useState<string | null>(null);
  // React may batch clicks before the disabled controls have rendered.
  const writing = useRef(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [isSaving, startSave] = useTransition();
  const [isDeleting, startDelete] = useTransition();

  const changed = Boolean(buyerView && !isSaving && !isDeleting && (
    uncertain || (initialDraft !== source && (
      initialDraft?.id !== displayed?.id || initialDraft?.updated_at !== displayed?.updated_at
    ))
  ));

  // Activation funnel (P0-A): demand form became visible to the user.
  const viewedRef = useRef(false);
  useEffect(() => {
    if (viewedRef.current) return;
    viewedRef.current = true;
    trackFunnel(FUNNEL_EVENTS.demandFormViewed, { entity_type: draftType });
  }, [draftType]);

  function setValue(key: string, value: string): void {
    if (writing.current) return;
    setSavedAt(null);
    setError(null);
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  function onSave(): void {
    if (writing.current || changed || !hasAnyValue) return;
    writing.current = true;
    setSavedAt(null);
    setError(null);
    const payload: Record<string, string> = {};
    for (const f of fields) {
      const v = values[f.key as string] ?? "";
      if (v.trim().length === 0) continue;
      payload[f.key as string] = v;
    }
    startSave(() => {
      return saveDemandDraftAction(draftType, payload, buyerView)
        .then((saved) => {
          if (!saved || "refused" in saved) throw new Error("not saved");
          // Do not call a racing overwrite or shortened note a successful save.
          const readBack = saved.payload as Record<string, unknown>;
          if (draftType === "buyer_request" && (saved.profile_id !== viewerId ||
            fields.some(({ key }) => (readBack[key] ?? "") !== (payload[key] ?? "").trim()))) {
            throw new Error("draft changed");
          }
          setDraft({ displayed: saved, source: initialDraft });
          setSavedAt(new Date().toISOString());
          // Telemetry — event name per draft type so the admin
          // dashboard can split funnels.
          recordEvent(`${draftType.replace("_request", "_draft").replace("_offer", "_draft")}_saved`, {
            draft_type: draftType,
          });
          // Activation funnel (P0-A) — canonical demand-created signal.
          trackFunnel(FUNNEL_EVENTS.demandSaved, {
            entity_type: draftType,
            success: true,
          });
          router.refresh();
        })
        .catch((e: unknown) => {
          console.error("[demand-draft-form] save failed", e);
          if (buyerView) setUncertain(true);
          else setError(t("saveError"));
          // errorTask writes result='error' (recordEvent hardcodes 'info',
          // which the 0020 error filters never match — audit F-T6).
          errorTask("demand_draft_save", e instanceof Error ? e.name : "unknown", {
            draft_type: draftType,
          });
          // Failed attempt ≠ abandoned attempt (audit F-T5).
          trackFunnel(FUNNEL_EVENTS.demandSaved, {
            entity_type: draftType,
            success: false,
          });
        })
        .finally(() => { writing.current = false; });
    });
  }

  function onDelete(): void {
    if (writing.current || changed || !displayed) return;
    writing.current = true;
    setSavedAt(null);
    setError(null);
    startDelete(() => {
      return deleteDemandDraftAction(draftType, displayed.id, buyerView)
        .then(() => {
          // Reset visible state so the user sees a fresh form.
          const empty: Record<string, string> = {};
          for (const f of fields) empty[f.key as string] = "";
          setDraft({ displayed: null, source: initialDraft });
          setValues(empty);
          setSavedAt(null);
          router.refresh();
        })
        .catch((e: unknown) => {
          console.error("[demand-draft-form] delete failed", e);
          if (buyerView) setUncertain(true);
          else setError(t("deleteError"));
        })
        .finally(() => { writing.current = false; });
    });
  }

  const hasAnyValue = Object.values(values).some(
    (v) => v.trim().length > 0,
  );
  const hasExistingDraft = displayed !== null;

  return (
    <form
      className="flex flex-col gap-4"
      data-testid={`pilot-draft-form-${draftType}`}
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((f) => {
          const id = `${draftType}-${String(f.key)}`;
          const label = t(f.labelKey);
          const placeholder = t(f.placeholderKey);
          if (f.variant === "textarea") {
            const buyerNote = draftType === "buyer_request" && f.key === "notes";
            return (
              <div key={id} className="sm:col-span-2 flex min-w-0 flex-col gap-1">
                <label htmlFor={id} className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {label}
                </label>
                <Textarea
                  id={id}
                  maxLength={buyerNote ? 4000 : undefined}
                  rows={4}
                  value={values[f.key as string] ?? ""}
                  onChange={(e) =>
                    setValue(f.key as string, e.target.value)
                  }
                  placeholder={placeholder}
                  className="max-sm:text-base"
                  disabled={isSaving || isDeleting}
                />
                {buyerNote && !changed && !isSaving && !isDeleting && (
                  <LocalDictationButton fieldId={id} onChange={(value) => setValue(f.key, value)} />
                )}
              </div>
            );
          }
          if (f.variant === "optioncards" && f.selectOptionsKey) {
            const opts = selectOptions[f.selectOptionsKey] ?? [];
            return (
              <div key={id} className="sm:col-span-2 flex flex-col gap-1.5">
                <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {label}
                </span>
                <OptionCards
                  name={id}
                  ariaLabel={label}
                  value={values[f.key as string] ?? ""}
                  onChange={(v) => setValue(f.key as string, v)}
                  columns={f.optionColumns ?? 2}
                  testId={`pilot-draft-${draftType}-${String(f.key)}`}
                  disabled={isSaving || isDeleting}
                  options={opts.map((opt) => ({
                    value: opt.value,
                    label: t(opt.labelKey),
                  }))}
                />
                {f.helpKey ? (
                  <span className="text-meta leading-snug text-text-muted">
                    {t(f.helpKey)}
                  </span>
                ) : null}
              </div>
            );
          }
          if (f.variant === "select" && f.selectOptionsKey) {
            const opts = selectOptions[f.selectOptionsKey] ?? [];
            return (
              <label key={id} className="flex flex-col gap-1">
                <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {label}
                </span>
                <Select
                  id={id}
                  value={values[f.key as string] ?? ""}
                  onChange={(e) =>
                    setValue(f.key as string, e.target.value)
                  }
                  className="max-sm:min-h-11 max-sm:text-base"
                  disabled={isSaving || isDeleting}
                >
                  <option value="">{placeholder}</option>
                  {opts.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.labelKey)}
                    </option>
                  ))}
                </Select>
              </label>
            );
          }
          return (
            <label key={id} className="flex flex-col gap-1">
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                {label}
              </span>
              <Input
                id={id}
                type="text"
                value={values[f.key as string] ?? ""}
                onChange={(e) =>
                  setValue(f.key as string, e.target.value)
                }
                placeholder={placeholder}
                className="max-sm:min-h-11 max-sm:text-base"
                disabled={isSaving || isDeleting}
                maxLength={1000}
              />
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={changed || isSaving || isDeleting || !hasAnyValue}
          variant="primary" size="sm" className="min-h-11"
          data-testid={`pilot-draft-save-${draftType}`}
        >
          {isSaving ? t("saving") : t("saveButton")}
        </Button>
        {hasExistingDraft && (
          <Button
            type="button"
            onClick={onDelete}
            disabled={changed || isSaving || isDeleting}
            variant="secondary" size="sm" className="min-h-11 text-text-muted hover:border-state-danger hover:text-state-danger"
            data-testid={`pilot-draft-delete-${draftType}`}
          >
            {isDeleting ? t("deleting") : t("deleteButton")}
          </Button>
        )}
        {savedAt && !changed && (
          <span
            className="text-xs text-state-success"
            role="status"
            data-testid={`pilot-draft-saved-${draftType}`}
          >
            ✓ {t("savedPrivate")}
          </span>
        )}
      </div>

      {changed && (
        <p role="alert" className="text-sm text-text-secondary">
          {t("checkDraft")}{" "}
          <a className="inline-flex min-h-11 items-center text-brand-blue underline" href="?tab=notes" target="_blank" rel="noopener noreferrer">
            {t("openDraft")}
          </a>
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-state-danger">
          {error}
        </p>
      )}
    </form>
  );
}
