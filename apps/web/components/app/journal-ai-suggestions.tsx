"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  aiJournalEntrySuggestions,
  type JournalAiSuggestionsResult,
} from "@/lib/journal/journal-ai-suggestions-actions";
import { resolveProjectEngagement } from "@/lib/journal/journal-ai-suggestions-model";
import { saveProfileSkillClaimsAction } from "@/lib/profile/profile-skill-claims-actions";
import {
  confirmCvAchievementAction,
  confirmCvWorkHistoryAction,
} from "@/lib/profile/cv-section-import-actions";
import { recordEvent } from "@/lib/telemetry/task";
import { oneAtATime } from "@/lib/hooks/one-at-a-time";
import { cn } from "@/lib/utils";

/**
 * AI suggestions block for the composer's structured REVIEW area (Journal
 * Proof Engine v1, §3). User-INITIATED only: nothing runs until the worker
 * taps "Pasiūlyti iš įrašo (AI)". The deterministic recognizers above stay
 * the always-on layer; this block is an optional labelled ADDITION.
 *
 * §7.1 compliance: every suggestion is confirm/discard —
 *   skill        → the SAME self-declared claim path as the deterministic
 *                  chips (saveProfileSkillClaimsAction; never verified);
 *   achievement  → confirmCvAchievementAction (worker_achievements row;
 *                  honest needs_migration until the owner applies
 *                  20260714160000);
 *   experience   → confirmCvWorkHistoryAction
 *                  (save_self_declared_work_history_v1; honest
 *                  needs_migration until 20260714161000 is applied);
 *   project link → matched against the worker's OWN engagement contexts;
 *                  confirming just selects that context for THIS entry
 *                  (client state — no hidden write).
 *
 * Honest off state: runtime disabled / nothing found → one quiet line,
 * no fake AI badge, no error wall.
 */

type ItemStatus = "idle" | "saving" | "saved" | "discarded" | "needs_migration" | "error";

export function JournalAiSuggestions({
  text,
  engagements,
  selectedEngagementId,
  onPickEngagement,
}: {
  text: string;
  selectedEngagementId: string;
  engagements: { id: string; label: string }[];
  onPickEngagement: (engagementId: string) => void;
}) {
  const t = useTranslations("journal.aiSuggest");
  const locale = useLocale();
  const [guard] = useState(oneAtATime);
  const [phase, setPhase] = useState<"idle" | "loading" | "done">("idle");
  const [result, setResult] = useState<JournalAiSuggestionsResult | null>(null);
  const [statuses, setStatuses] = useState<Record<string, ItemStatus>>({});
  // "Correct" affordance (Journal skill recognition: Confirm / Correct /
  // Reject): a suggested skill is shown in an editable field so the worker can
  // fix the wording before saving. What they save is what they typed — never
  // the raw suggestion if they changed it. No auto-confirm; empty is blocked.
  const [skillEdits, setSkillEdits] = useState<Record<string, string>>({});

  function setStatus(key: string, status: ItemStatus) {
    setStatuses((prev) => ({ ...prev, [key]: status }));
  }

  async function run() {
    setPhase("loading");
    recordEvent("journal_ai_suggest_clicked", {});
    try {
      const res = await aiJournalEntrySuggestions(text, locale);
      setResult(res);
      recordEvent("journal_ai_suggest_result", { result_kind: res.status });
    } catch (e) {
      console.error("[journal-ai-suggestions] request failed:", e);
      setResult({ status: "off" });
    } finally {
      setPhase("done");
    }
  }

  function confirmItem(key: string, persist: () => Promise<unknown>) {
    return guard(key, () => saveItem(key, persist));
  }

  async function saveItem(key: string, persist: () => Promise<unknown>) {
    setStatus(key, "saving");
    try {
      const res = await persist();
      if (
        res !== null &&
        typeof res === "object" &&
        "ok" in res &&
        (res as { ok: boolean }).ok === false
      ) {
        const code = (res as { code?: string }).code;
        setStatus(key, code === "needs_migration" ? "needs_migration" : "error");
        return;
      }
      setStatus(key, "saved");
      recordEvent("journal_ai_suggestion_confirmed", {});
    } catch (e) {
      console.error("[journal-ai-suggestions] confirm failed:", e);
      setStatus(key, "error");
    }
  }

  // Match against the person's current choices. Never carry the previous
  // suggestion's acceptance across a manual change in the journal.
  const projects = result?.status === "ok"
    ? result.projectNames
        .map((name) => ({ name, target: resolveProjectEngagement(name, engagements) }))
        .filter(({ target }) => target.kind !== "none")
    : [];
  const hasSuggestions = result?.status === "ok" && (
    projects.length + result.skillLabels.length + result.achievements.length + result.experiencePeriods.length > 0
  );

  const itemClass = (status: ItemStatus) =>
    cn(
      "flex flex-col gap-1.5 rounded-md border px-3 py-2",
      status === "saved"
        ? "border-state-success/40 bg-state-success/5"
        : status === "discarded"
          ? "border-ink-600 bg-ink-800/40 opacity-60"
          : "border-brand-blue/30 bg-brand-blue/5",
    );

  const itemControls = (
    key: string,
    status: ItemStatus,
    onConfirm: () => void,
    confirmLabel: string,
    // Block confirm when the (edited) value is empty — a cleared skill field
    // must not present a live-looking button that silently does nothing.
    confirmDisabled = false,
  ) => {
    if (status === "saved")
      return (
        <span className="text-xs font-semibold text-state-success">
          ✓ {t("added")}
        </span>
      );
    if (status === "discarded") return null;
    return (
      <span className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={status === "saving" || confirmDisabled}
          data-testid={`journal-ai-confirm-${key}`}
          className="rounded-md border border-brand-blue/50 px-3 py-1 text-xs font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10 disabled:opacity-50"
        >
          {status === "saving" ? t("adding") : confirmLabel}
        </button>
        <button
          type="button"
          onClick={() => setStatus(key, "discarded")}
          disabled={status === "saving"}
          className="rounded-md border border-ink-500 px-3 py-1 text-xs text-text-secondary transition-colors hover:border-ink-500"
        >
          {t("discard")}
        </button>
        {status === "needs_migration" && (
          <span className="text-meta text-state-warning" role="alert">
            {t("needsMigration")}
          </span>
        )}
        {status === "error" && (
          <span className="text-meta text-state-danger" role="alert">
            {t("saveError")}
          </span>
        )}
      </span>
    );
  };

  return (
    <div
      className="flex flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/40 p-3"
      data-testid="journal-ai-suggestions"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("title")}
        </p>
        {phase !== "done" || !hasSuggestions ? (
          <button
            type="button"
            onClick={() => void guard("suggest", run)}
            disabled={phase === "loading" || text.trim().length < 20}
            data-testid="journal-ai-suggest-cta"
            className="rounded-md border border-brand-blue/50 px-3 py-1.5 text-xs font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10 disabled:opacity-50"
          >
            {phase === "loading" ? t("loading") : t("cta")}
          </button>
        ) : null}
      </div>
      <p className="text-meta leading-relaxed text-text-muted">
        {t("disclaimer")}
      </p>

      {phase === "done" && !hasSuggestions && (
        // Honest off/empty state — the runtime is not enabled here or the
        // model found nothing plainly stated. Never an error wall.
        <p
          className="text-meta leading-relaxed text-text-muted"
          data-testid="journal-ai-off-note"
        >
          {t("offNote")}
        </p>
      )}

      {phase === "done" && hasSuggestions && result?.status === "ok" && (
        <div className="flex flex-col gap-3">
          {result.skillLabels.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <p className="text-meta font-medium text-text-secondary">
                {t("skillsTitle")}
              </p>
              <ul className="flex flex-col gap-1.5">
                {result.skillLabels.map((label, i) => {
                  const key = `skill-${i}`;
                  const status = statuses[key] ?? "idle";
                  const value = skillEdits[key] ?? label;
                  const locked = status === "saved" || status === "discarded";
                  return (
                    <li key={key} className={itemClass(status)}>
                      {locked ? (
                        <span className="text-sm font-semibold text-text-primary">
                          {value}
                        </span>
                      ) : (
                        <input
                          type="text"
                          value={value}
                          onChange={(e) =>
                            setSkillEdits((prev) => ({
                              ...prev,
                              [key]: e.target.value,
                            }))
                          }
                          disabled={status === "saving"}
                          aria-label={label}
                          data-testid={`journal-ai-skill-input-${i}`}
                          className="w-full rounded-md border border-ink-500 bg-surface-1 px-2 py-1 text-sm font-semibold text-text-primary outline-none focus:border-brand-blue disabled:opacity-50"
                        />
                      )}
                      {itemControls(
                        key,
                        status,
                        () => {
                          const finalLabel = (skillEdits[key] ?? label).trim();
                          if (!finalLabel) return;
                          void confirmItem(key, () =>
                            saveProfileSkillClaimsAction([finalLabel]),
                          );
                        },
                        t("addSkill"),
                        (skillEdits[key] ?? label).trim().length === 0,
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {result.achievements.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <p className="text-meta font-medium text-text-secondary">
                {t("achievementsTitle")}
              </p>
              <ul className="flex flex-col gap-1.5">
                {result.achievements.map((a, i) => {
                  const key = `achievement-${i}`;
                  const status = statuses[key] ?? "idle";
                  return (
                    <li key={key} className={itemClass(status)}>
                      <span className="text-sm font-semibold text-text-primary">
                        {a.title}
                        {a.year !== null && (
                          <span className="ml-1 text-xs font-normal text-text-muted">
                            ({a.year})
                          </span>
                        )}
                      </span>
                      {itemControls(
                        key,
                        status,
                        () =>
                          void confirmItem(key, () =>
                            confirmCvAchievementAction({ title: a.title, year: a.year }),
                          ),
                        t("addAchievement"),
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {result.experiencePeriods.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <p className="text-meta font-medium text-text-secondary">
                {t("experienceTitle")}
              </p>
              <ul className="flex flex-col gap-1.5">
                {result.experiencePeriods.map((p, i) => {
                  const key = `experience-${i}`;
                  const status = statuses[key] ?? "idle";
                  const years =
                    p.startYear || p.endYear
                      ? ` (${p.startYear ?? "?"}–${p.isCurrent ? t("current") : (p.endYear ?? "?")})`
                      : "";
                  return (
                    <li key={key} className={itemClass(status)}>
                      <span className="text-sm font-semibold text-text-primary">
                        {p.title}
                        <span className="text-xs font-normal text-text-muted">
                          {years}
                        </span>
                      </span>
                      {itemControls(
                        key,
                        status,
                        () =>
                          void confirmItem(key, () =>
                            confirmCvWorkHistoryAction({
                              title: p.title,
                              startYear: p.startYear,
                              endYear: p.endYear,
                              isCurrent: p.isCurrent,
                            }),
                          ),
                        t("addExperience"),
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {projects.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <p className="text-meta font-medium text-text-secondary">
                {t("projectTitle")}
              </p>
              <ul className="flex flex-col gap-1.5">
                {projects.map(({ name, target }, i) => {
                  const key = `project-${i}`;
                  const status = statuses[key] ?? "idle";
                  const used = target.kind === "match" && target.id === selectedEngagementId;
                  return (
                    <li key={key} className={itemClass(used ? "saved" : status)}>
                      <span className="break-words text-sm font-semibold text-text-primary">
                        {name}
                      </span>
                      {target.kind === "match" && target.label !== name && (
                        <span className="break-words text-sm text-text-secondary">{target.label}</span>
                      )}
                      {used ? (
                        <span className="text-xs font-semibold text-state-success" role="status">
                          ✓ {t("projectUsed")}
                        </span>
                      ) : status === "discarded" ? null : (
                        <span className="flex flex-wrap items-center gap-2">
                          {target.kind === "match" ? (
                            <button
                              type="button"
                              onClick={() => onPickEngagement(target.id)}
                              data-testid={`journal-ai-confirm-${key}`}
                              className="min-h-11 rounded-md border border-brand-blue/50 px-3 py-1 text-xs font-semibold text-brand-blue transition-colors hover:bg-brand-blue/10"
                            >
                              {t("useProject")}
                            </button>
                          ) : (
                            <span className="text-sm text-text-secondary">{t("chooseContext")}</span>
                          )}
                          <button
                            type="button"
                            onClick={() => setStatus(key, "discarded")}
                            className="min-h-11 rounded-md border border-ink-500 px-3 py-1 text-xs text-text-secondary transition-colors hover:border-ink-500"
                          >
                            {t("discard")}
                          </button>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
