"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/Button";
import { SAVE_TIMEOUT_MS } from "@/lib/async/with-timeout";
import { skillSetWith } from "@/lib/home/first-value";
import { cn } from "@/lib/utils";
import { saveStatedProfessionAction } from "@/lib/worker/stated-profession-actions";

/**
 * The two controls of the home's "start here" block. Neither is a new write:
 *
 *   - the trade question saves through `saveStatedProfessionAction` (the ONE
 *     profession path the chat already uses: `setPrimaryProfessionBySlug` /
 *     `addWorkerDirection`, slug checked against the active catalogue
 *     server-side), then re-reads the home so the market appears in place;
 *   - a skill chip saves through the profile's own skill write
 *     (`POST /api/workers/:id/skills`, the same call the profile's skill
 *     picker makes, scope guard unchanged). That write replaces the whole
 *     set, so every request carries every id already on record plus the
 *     ones added here (`skillSetWith`), and only one save runs at a time.
 *
 * Neither is a gold action: the one gold action of the home stays the work
 * card's.
 */

export interface ProfessionOption {
  readonly slug: string;
  readonly label: string;
}

export function FirstValueProfessionPicker({
  options,
  mode,
  labels,
}: {
  readonly options: readonly ProfessionOption[];
  readonly mode: "primary" | "direction";
  readonly labels: {
    readonly field: string;
    readonly placeholder: string;
    readonly submit: string;
    readonly error: string;
  };
}) {
  const router = useRouter();
  const fieldId = useId();
  const [slug, setSlug] = useState("");
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!slug || pending) return;
    setFailed(false);
    startTransition(async () => {
      const res = await saveStatedProfessionAction({ mode, slug }).catch(() => ({ ok: false as const }));
      if (res.ok) router.refresh();
      else setFailed(true);
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-end" data-testid="home-start-pick-form">
      <label htmlFor={fieldId} className="flex min-w-0 flex-1 flex-col gap-1 text-support font-medium text-text-secondary">
        {labels.field}
        <select
          id={fieldId}
          name="profession"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          disabled={pending}
          data-testid="home-start-pick-select"
          className="min-h-11 w-full rounded-control border border-ink-500 bg-ink-900/60 px-3 text-body text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
        >
          <option value="">{labels.placeholder}</option>
          {options.map((o) => (
            <option key={o.slug} value={o.slug}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        loading={pending}
        disabled={!slug}
        className="min-h-11 shrink-0 max-md:w-full"
        data-testid="home-start-pick-submit"
      >
        {labels.submit}
      </Button>
      {failed ? (
        <p role="alert" className="text-support text-state-danger sm:basis-full" data-testid="home-start-pick-error">
          {labels.error}
        </p>
      ) : null}
    </form>
  );
}

export interface FirstValueSkillChip {
  readonly slug: string;
  readonly label: string;
  readonly state: "held" | "addable" | "asked";
  readonly skillId: string | null;
}

export function FirstValueSkillChips({
  workerId,
  heldSkillIds,
  chips,
  labels,
}: {
  readonly workerId: string;
  readonly heldSkillIds: readonly string[];
  readonly chips: readonly FirstValueSkillChip[];
  readonly labels: {
    /** "Add {skill}" with the name already filled in, per chip. */
    readonly add: Readonly<Record<string, string>>;
    readonly held: string;
    readonly error: string;
  };
}) {
  const router = useRouter();
  const [added, setAdded] = useState<readonly string[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const add = async (skillId: string) => {
    if (saving) return;
    setFailed(false);
    setSaving(skillId);
    try {
      const res = await fetch(`/api/workers/${workerId}/skills`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skillIds: skillSetWith(heldSkillIds, added, skillId) }),
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`save failed: ${res.status}`);
      setAdded((prev) => [...prev, skillId]);
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap gap-2" data-testid="home-start-skills">
        {chips.map((chip) => {
          const isHeld = chip.state === "held" || (chip.skillId !== null && added.includes(chip.skillId));
          if (chip.state === "addable" && chip.skillId && !isHeld) {
            const id = chip.skillId;
            return (
              <li key={chip.slug}>
                <button
                  type="button"
                  onClick={() => void add(id)}
                  disabled={saving !== null}
                  aria-busy={saving === id || undefined}
                  aria-label={labels.add[chip.slug] ?? chip.label}
                  data-testid="home-start-skill-add"
                  data-skill={chip.slug}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink-500 px-3.5 text-support font-medium text-text-primary transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue disabled:opacity-60"
                >
                  <span aria-hidden className="text-text-secondary">
                    {saving === id ? "…" : "+"}
                  </span>
                  {chip.label}
                </button>
              </li>
            );
          }
          return (
            <li
              key={chip.slug}
              data-testid={isHeld ? "home-start-skill-held" : "home-start-skill-asked"}
              data-skill={chip.slug}
              className={cn(
                "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-support",
                isHeld ? "border-ink-500 bg-ink-700/60 text-text-primary" : "border-ink-600/70 text-text-secondary",
              )}
            >
              {isHeld ? (
                <>
                  <span aria-hidden>✓</span>
                  <span>{chip.label}</span>
                  <span className="sr-only">({labels.held})</span>
                </>
              ) : (
                chip.label
              )}
            </li>
          );
        })}
      </ul>
      {failed ? (
        <p role="alert" className="text-support text-state-danger" data-testid="home-start-skill-error">
          {labels.error}
        </p>
      ) : null}
    </div>
  );
}
