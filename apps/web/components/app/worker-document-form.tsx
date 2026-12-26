"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { Button, buttonLinkClassName } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";

import {
  upsertWorkerDocumentAction,
  type WorkerDocumentSaveState,
} from "@/lib/documents/document-actions";
import { DOC_CENTRE_EDITOR_ID } from "@/lib/documents/document-centre-model";

/**
 * Worker document editor (W4 Slice 2) — the FIRST write path into
 * `worker_documents`. Facts about a document the worker HOLDS (type, country,
 * status, validity window, note) — no file upload exists yet and the page
 * says so honestly right above this form. Owner-scoped + audited by the
 * `upsert_worker_document` RPC; same (type, country) upserts the same row.
 *
 * DESIGN (owner directive: frontend-design pass, one premium language):
 * the form speaks the documents page's own vocabulary — the STATUS control is
 * a tone-matched chip radio group using the exact STATUS_TONE colours of the
 * inventory rows it creates (ready = success, missing/blocked = warning), so
 * the input visually rhymes with its output one section above; labels are the
 * page's mono-meta eyebrows; the validity window is the visually primary
 * pair (expiry is the inventory's central fact); every control keeps the
 * 44px touch floor and the brand-blue focus ring.
 */

export interface WorkerDocumentFormLabels {
  title: string;
  typeLabel: string;
  countryLabel: string;
  countryNone: string;
  statusLabel: string;
  validFromLabel: string;
  validUntilLabel: string;
  noteLabel: string;
  notePlaceholder: string;
  save: string;
  saving: string;
  saved: string;
  invalid: string;
  needsMigration: string;
  errorMsg: string;
}

/** The status group's caption: a <legend> cannot be the shared Label, so it
 *  carries the same look. */
const LEGEND = "font-mono text-xs uppercase tracking-label text-text-muted";

/** The SAME tones the inventory rows above the form render (STATUS_TONE). */
const STATUS_CHIP_TONE: Record<string, string> = {
  ready: "peer-checked:border-state-success/60 peer-checked:bg-state-success/10 peer-checked:text-state-success",
  missing: "peer-checked:border-state-warning/50 peer-checked:bg-state-warning/5 peer-checked:text-state-warning",
  blocked: "peer-checked:border-state-warning/70 peer-checked:bg-state-warning/10 peer-checked:text-state-warning",
};

export function WorkerDocumentForm({
  labels,
  typeOptions,
  statusOptions,
  countryOptions,
  initial,
  editing = false,
  held = [],
}: {
  /** The documents already held: adding one of these opens its editing. */
  held?: readonly {
    readonly typeSlug: string;
    readonly country: string;
    readonly href: string;
    readonly label: string;
  }[];
  /** Values to start from: one held document, or the type being added. */
  initial?: {
    readonly typeSlug?: string;
    readonly country?: string;
    readonly status?: string;
    readonly validFrom?: string;
    readonly validUntil?: string;
    readonly note?: string;
  };
  /** Type and country name the document, so they stay fixed while it is
   *  edited — changing them would save a second one. */
  editing?: boolean;
  labels: WorkerDocumentFormLabels;
  /** [slug, localized label] — resolved server-side from the registry. */
  typeOptions: readonly (readonly [string, string])[];
  /** [value, localized label] for ready/missing/blocked. */
  statusOptions: readonly (readonly [string, string])[];
  /** [ISO code, localized country name] — the code is what is submitted. */
  countryOptions: readonly (readonly [string, string])[];
}) {
  const locale = useLocale();
  const [state, action, pending] = useActionState<
    WorkerDocumentSaveState,
    FormData
  >(upsertWorkerDocumentAction, null);

  // Saving replaces by (type, country), so a new document may not carry the
  // key of one already held. Read from the fields themselves: React resets
  // them after every save.
  const formRef = useRef<HTMLFormElement>(null);
  const [picked, setPicked] = useState({ typeSlug: initial?.typeSlug ?? typeOptions[0]?.[0] ?? "", country: initial?.country ?? "" });
  const readPicked = () => {
    if (!formRef.current) return;
    const data = new FormData(formRef.current);
    setPicked({ typeSlug: String(data.get("document_type_slug") ?? ""), country: String(data.get("country") ?? "") });
  };
  useEffect(readPicked, [state]);
  // A refused save names the held document until another one is picked.
  const [answered, setAnswered] = useState<WorkerDocumentSaveState>(null);
  const pick = () => {
    readPicked();
    setAnswered(state);
  };
  const refused = state?.ok === false && state.code === "held" && state !== answered ? state : null;
  const holds = (key: { typeSlug: string; country: string }) =>
    held.find((d) => d.typeSlug === key.typeSlug && d.country === key.country);
  const heldDocument = editing ? undefined : ((refused ? holds(refused) : undefined) ?? holds(picked));

  return (
    <form
      ref={formRef}
      id={DOC_CENTRE_EDITOR_ID}
      action={action}
      className="card-border relative flex scroll-mt-20 flex-col gap-4 overflow-hidden p-5"
      data-testid="worker-document-form"
    >
      {/* A quiet brand seam ties the editor to the primary action colour —
          the one card on this page that WRITES. */}
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-0.5 bg-gradient-to-b from-brand-blue/70 via-brand-blue/20 to-transparent"
      />
      <h3 className="font-display text-base font-semibold tracking-tightest text-text-primary">
        {labels.title}
      </h3>
      <input type="hidden" name="locale" value={locale} />
      {editing ? null : <input type="hidden" name="new_only" value="1" />}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-xs">
          <Label>{labels.typeLabel}</Label>
          {editing ? <input type="hidden" name="document_type_slug" value={initial?.typeSlug ?? ""} /> : null}
          <Select name={editing ? undefined : "document_type_slug"} required defaultValue={initial?.typeSlug} disabled={editing} onChange={pick}>
            {typeOptions.map(([slug, label]) => (
              <option key={slug} value={slug}>
                {label}
              </option>
            ))}
          </Select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs">
          <Label>{labels.countryLabel}</Label>
          {editing ? <input type="hidden" name="country" value={initial?.country ?? ""} /> : null}
          <Select name={editing ? undefined : "country"} defaultValue={initial?.country ?? ""} disabled={editing} onChange={pick}>
            <option value="">{labels.countryNone}</option>
            {countryOptions.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {/* Status — chip radios in the SAME tones as the inventory badges the
          save will produce; the input rhymes with its output. */}
      <fieldset className="flex flex-col gap-1.5">
        <legend className={LEGEND}>{labels.statusLabel}</legend>
        <div className="flex flex-wrap gap-2 pt-1.5">
          {statusOptions.map(([value, label]) => (
            <label key={value} className="cursor-pointer">
              <input
                type="radio"
                name="status"
                value={value}
                defaultChecked={value === (initial?.status ?? "ready")}
                className="peer sr-only"
              />
              <span
                className={cn(
                  "inline-flex min-h-11 items-center rounded-md border border-ink-500 px-4 py-2 font-mono text-meta uppercase tracking-label text-text-secondary transition-colors hover:border-brand-blue peer-focus-visible:ring-2 peer-focus-visible:ring-brand-blue/60",
                  STATUS_CHIP_TONE[value] ?? "peer-checked:border-brand-blue peer-checked:text-brand-blue",
                )}
              >
                {label}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* Validity window — the inventory's central fact gets the primary
          visual pair. */}
      <div className="grid gap-4 rounded-md border border-ink-600/60 bg-ink-800/30 p-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-xs">
          <Label>{labels.validFromLabel}</Label>
          <Input type="date" name="valid_from" defaultValue={initial?.validFrom} />
        </label>
        <label className="flex flex-col gap-1.5 text-xs">
          <Label>{labels.validUntilLabel}</Label>
          <Input type="date" name="valid_until" defaultValue={initial?.validUntil} />
        </label>
      </div>

      <label className="flex flex-col gap-1.5 text-xs">
        <Label>{labels.noteLabel}</Label>
        <Input
          type="text"
          name="note"
          defaultValue={initial?.note}
          maxLength={500}
          placeholder={labels.notePlaceholder}
        />
      </label>

      <div className="flex flex-wrap items-center gap-3">
        {heldDocument ? (
          <Link
            href={heldDocument.href as "/dashboard"}
            className={buttonLinkClassName("secondary", "sm")}
            data-testid="worker-document-open-held"
          >
            {heldDocument.label}
          </Link>
        ) : (
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          className="min-h-11 w-fit"
          loading={pending}
          disabled={pending}
          data-testid="worker-document-save"
        >
          {pending ? labels.saving : labels.save}
        </Button>
        )}
        {state?.ok === true && (
          <p
            className="text-sm text-state-success"
            data-testid="worker-document-saved"
          >
            {labels.saved}
          </p>
        )}
        {state && state.ok === false && (
          <p
            className="text-sm text-state-warning"
            role="alert"
            data-testid="worker-document-error"
          >
            {state.code === "invalid"
              ? labels.invalid
              : state.code === "needs_migration"
                ? labels.needsMigration
                : labels.errorMsg}
          </p>
        )}
      </div>
    </form>
  );
}
