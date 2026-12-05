"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";

import { RenderedWorkspaceField } from "@/components/app/workspace/displayed-workspace-field";
import type { EvidenceImportActionState } from "@/lib/organization-evidence/import-actions";

export interface PerformingCompanyFormLabels {
  readonly performedBy: string;
  readonly note: string;
  readonly button: string;
  /** "Attributed N records; M were already attributed." with {count} and {skipped} resolved server-side is not possible here, so the two numbers are formatted client-side from this template. */
  readonly done: string;
  readonly refused: string;
}

/**
 * ONE person's records → the organization that performed them. A thin form
 * over the existing server action; it carries a roster person id, a choice
 * among the caller's own other organizations and an optional note.
 */
export function PerformingCompanyForm({
  workspaceId,
  action,
  labels,
  personId,
  options,
}: {
  action: (prev: EvidenceImportActionState, form: FormData) => Promise<EvidenceImportActionState>;
  labels: PerformingCompanyFormLabels;
  personId: string;
  options: readonly { readonly id: string; readonly name: string }[];
  /** The workspace the panel render that read these records was in. */
  workspaceId: string;
}) {
  const [state, submit, pending] = useActionState<EvidenceImportActionState, FormData>(action, { kind: "idle" });
  const m = state.kind === "ok" && state.note ? /^attributed:(\d+):skipped:(\d+)$/.exec(state.note) : null;
  return (
    <form
      action={submit}
      className="flex flex-wrap items-end gap-2"
      data-testid="performing-company-form"
      data-person={personId}
    >
      <input type="hidden" name="person_id" value={personId} />
      <RenderedWorkspaceField workspaceId={workspaceId} />
      <label className="flex min-w-44 flex-col gap-1">
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">{labels.performedBy}</span>
        <Select
          name="performing_organization_id"
          className="max-sm:min-h-11 max-sm:text-base"
          defaultValue={options[0]?.id}
        >
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex min-w-48 flex-1 flex-col gap-1">
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">{labels.note}</span>
        <Input
          name="note"
          maxLength={200}
          className="max-sm:min-h-11 max-sm:text-base"
        />
      </label>
      <Button type="submit" variant="secondary" size="sm" disabled={pending} className="min-h-11">
        {labels.button}
      </Button>
      {m ? (
        <p className="basis-full text-meta text-text-secondary" role="status" data-testid="performing-company-done">
          {labels.done.replace("{count}", m[1]!).replace("{skipped}", m[2]!)}
        </p>
      ) : null}
      {state.kind === "refused" ? (
        <p className="basis-full text-meta text-state-amber" role="alert" data-testid="performing-company-refused">
          {labels.refused}
        </p>
      ) : null}
    </form>
  );
}
