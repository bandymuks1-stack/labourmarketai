"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { oneAtATime } from "@/lib/hooks/one-at-a-time";
import { useSavedRows } from "@/lib/hooks/use-saved-rows";
import { Button } from "@/components/ui/Button";
import { Label } from "@/components/ui/Label";
import { DarkListbox } from "@/components/ui/DarkListbox";
import {
  removeWorkerAchievementAction,
  saveWorkerAchievementAction,
  type WorkerAchievementActionResult,
} from "@/lib/worker/worker-achievements-actions";
import {
  ACHIEVEMENT_TYPE_SLUGS,
  type WorkerAchievementEntry,
} from "@/lib/worker/worker-achievements-model";
import { LAST_DATE } from "@/lib/time/last-date";

/**
 * "Achievements & declared certificates" card (Full CV System v1) — list +
 * add/edit/remove for worker_achievements (DRAFT migration 20260714160000,
 * human-gated). Same honesty pattern as the languages/education cards:
 *
 *  - declared certificates ALWAYS carry the "declared — not verified" badge;
 *  - the manager-confirmed badge renders ONLY from the real
 *    confirmed_by_manager column, which the app can never set (grant-level
 *    exclusion) — no fake verification UI exists here;
 *  - honest not-enabled state until the owner applies the draft migration.
 *
 * WORK MILESTONES (FN-2.8) stand in the same block, apart from the rows the
 * person typed: `workMilestones` is the ready list of what their recorded
 * work itself states (`components/app/work-milestones.tsx`), each fact with
 * its own evidence state. A declared row keeps its "declared" badge beside
 * them; neither list is ever merged into the other.
 */

type FormState = {
  id: string | null;
  title: string;
  description: string;
  date: string;
  typeSlug: string;
};

const EMPTY_FORM: FormState = {
  id: null,
  title: "",
  description: "",
  date: "",
  typeSlug: "achievement",
};

export function WorkerAchievementsSection({
  initial,
  needsMigration = false,
  workMilestones = null,
}: {
  initial: WorkerAchievementEntry[];
  needsMigration?: boolean;
  /** The work-milestones list, rendered by the page from the one history. */
  workMilestones?: ReactNode;
}) {
  const t = useTranslations("cvSections.achievements");
  const tType = useTranslations("cvSections.achievementTypes");
  const tEdit = useTranslations("cvSections.education");

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [guard] = useState(oneAtATime);
  const [error, setError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const { rows, showSaved, hideRemoved } = useSavedRows(initial);

  function errorLabel(res: WorkerAchievementActionResult): string {
    if (res.ok) return "";
    switch (res.code) {
      case "needs_migration":
        return t("notEnabled");
      case "invalid":
        return t("invalid");
      case "limit":
        return t("limit");
      default:
        return t("error");
    }
  }

  const submit = () => guard("save", saveForm);
  async function saveForm() {
    setPending(true);
    setError(null);
    try {
      const fd = new FormData();
      if (form.id) fd.set("id", form.id);
      fd.set("title", form.title);
      fd.set("description", form.description);
      fd.set("achieved_at", form.date);
      fd.set("achievement_type_slug", form.typeSlug);
      const res = await saveWorkerAchievementAction(null, fd);
      if (!res.ok) {
        setError(errorLabel(res));
        return;
      }
      // The server's confirmed row, on screen while the page catches up. The save
      // already re-renders the page (`revalidatePath`); a `router.refresh()` here
      // rendered all of it a second time.
      if (res.entry) showSaved(res.entry);
      setForm(EMPTY_FORM);
      setOpen(false);
    } catch (e) {
      console.error("[worker-achievements] save failed:", e);
      setError(t("error"));
    } finally {
      setPending(false);
    }
  }

  const remove = (id: string) => guard(`remove-${id}`, () => removeRow(id));
  async function removeRow(id: string) {
    setError(null);
    setRemovingId(id);
    try {
      const fd = new FormData();
      fd.set("id", id);
      const res = await removeWorkerAchievementAction(null, fd);
      if (!res.ok) {
        setError(errorLabel(res));
        return;
      }
      hideRemoved(id);
    } catch (e) {
      console.error("[worker-achievements] remove failed:", e);
      setError(t("error"));
    } finally {
      setRemovingId(null);
    }
  }

  const typeOptions = ACHIEVEMENT_TYPE_SLUGS.map((slug) => ({
    value: slug,
    label: tType(slug),
  }));

  return (
    <section
      id="cv-achievements"
      className="card-border flex scroll-mt-20 flex-col gap-3 p-5"
      data-testid="worker-achievements"
    >
      <header className="flex flex-col gap-0.5">
        <h2 className="font-display text-lg font-semibold text-text-primary">
          {t("title")}
        </h2>
      </header>

      {needsMigration ? (
        <p
          className="rounded-md border border-ink-600 bg-ink-800/40 p-3 text-sm text-text-secondary"
          role="status"
          data-testid="worker-achievements-needs-migration"
        >
          {t("notEnabled")}
        </p>
      ) : (
        <>
          {rows.length > 0 ? (
            <ul className="flex flex-col gap-2" data-testid="worker-achievements-list">
              {rows.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-start justify-between gap-3 rounded-md border border-ink-600 px-3 py-2"
                  data-testid="worker-achievements-row"
                >
                  {/* The record itself opens its editor. */}
                  <button
                    type="button"
                    onClick={() => {
                      setForm({
                        id: entry.id,
                        title: entry.title,
                        description: entry.description ?? "",
                        date: entry.achievedAt ? entry.achievedAt.slice(0, 10) : "",
                        typeSlug: entry.achievementTypeSlug,
                      });
                      setOpen(true);
                    }}
                    className="flex min-h-11 min-w-0 flex-1 flex-col items-start gap-0.5 rounded-control text-left text-text-primary transition-colors hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                    aria-label={tEdit("editNamed", { name: entry.title })}
                    data-testid={`worker-achievements-open-${entry.id}`}
                  >
                    <span className="max-w-full truncate text-sm font-medium">
                      {entry.title}
                    </span>
                    <span className="text-xs text-text-secondary">
                      {tType(entry.achievementTypeSlug)}
                      {entry.achievedAt ? ` · ${entry.achievedAt.slice(0, 10)}` : ""}
                    </span>
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted"
                      data-testid="worker-achievements-standing"
                      data-standing={entry.confirmedByManager ? "confirmed" : "declared"}
                    >
                      {entry.confirmedByManager
                        ? t("confirmedBadge")
                        : t("declaredBadge")}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => remove(entry.id)}
                      disabled={removingId === entry.id}
                      className="inline-flex min-h-11 items-center rounded-md border border-ink-600 px-2 py-1 text-xs text-text-secondary transition-colors hover:border-state-danger hover:text-state-danger"
                      data-testid={`worker-achievements-remove-${entry.id}`}
                    >
                      {t("remove")}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-secondary" data-testid="worker-achievements-empty">
              {t("empty")}
            </p>
          )}

          {!open ? (
            <Button
              type="button"
              size="sm"
              className="w-fit min-h-11"
              onClick={() => {
                setForm(EMPTY_FORM);
                setOpen(true);
              }}
              data-testid="worker-achievements-add-open"
            >
              + {t("add")}
            </Button>
          ) : (
            <div
              className="flex flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/40 p-3"
              data-testid="worker-achievements-form"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label id="achievement-title-label">{t("achTitle")}</Label>
                  <input
                    type="text"
                    aria-labelledby="achievement-title-label"
                    value={form.title}
                    maxLength={160}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    className="min-h-11 w-full rounded-md border border-ink-500 bg-ink-700 px-3 py-2 text-sm text-text-primary outline-none focus:border-brand-blue"
                    data-testid="worker-achievements-title"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>{t("type")}</Label>
                  <DarkListbox
                    value={form.typeSlug}
                    onChange={(v) => setForm({ ...form, typeSlug: v })}
                    options={typeOptions}
                    placeholder="—"
                    ariaLabel={t("type")}
                    testId="worker-achievements-type"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label id="achievement-date-label">{t("date")}</Label>
                  <input
                    type="date"
                    aria-labelledby="achievement-date-label"
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    max={LAST_DATE}
                    className="min-h-11 w-full rounded-md border border-ink-500 bg-ink-700 px-3 py-2 text-sm text-text-primary outline-none focus:border-brand-blue"
                  />
                </div>
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <Label id="achievement-desc-label">{t("description")}</Label>
                  <textarea
                    rows={2}
                    aria-labelledby="achievement-desc-label"
                    value={form.description}
                    maxLength={2000}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="w-full rounded-md border border-ink-500 bg-ink-700 px-3 py-2 text-sm text-text-primary outline-none focus:border-brand-blue"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  size="sm"
                  className="min-h-11"
                  loading={pending}
                  disabled={pending || form.title.trim().length < 2}
                  onClick={submit}
                  data-testid="worker-achievements-save"
                >
                  {pending ? t("adding") : t("save")}
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setForm(EMPTY_FORM);
                    setError(null);
                  }}
                  className="inline-flex min-h-11 items-center text-xs text-text-secondary hover:text-text-primary"
                >
                  {t("cancel")}
                </button>
                {error && (
                  <span className="text-xs text-state-danger" role="alert" data-testid="worker-achievements-error">
                    {error}
                  </span>
                )}
              </div>
            </div>
          )}
          {error && !open && (
            <span className="text-xs text-state-danger" role="alert">
              {error}
            </span>
          )}
        </>
      )}

      <p
        className="text-xs leading-relaxed text-text-muted"
        data-testid="worker-achievements-self-stated"
      >
        {t("selfStated")}
      </p>

      {workMilestones ? (
        <div className="border-t border-ink-600 pt-3" data-testid="worker-achievements-from-work">
          {workMilestones}
        </div>
      ) : null}
    </section>
  );
}
