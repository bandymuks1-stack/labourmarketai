"use client";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import {
  deleteSearchAction,
  markSearchSeenAction,
  saveSearchAction,
} from "@/lib/opportunities/saved-search-actions";
import {
  SAVED_SEARCH_LABEL_MAX,
  SAVED_SEARCH_LIMIT,
  savedSearchHref,
  type SavedSearchReading,
} from "@/lib/opportunities/saved-search-model";
import type { DiscoveryFilterState } from "@/lib/opportunities/discovery-filters";

/**
 * SAVED SEARCHES — the standing question, on the board that answers it
 * (DEM-8).
 *
 * The register's gap in its own words: "Bookmarks exist; a recurring query
 * that notifies does not." A worker could save an opportunity they had
 * already found; they could not save the QUESTION, so they re-asked it by
 * hand and learned about new work only by happening to look on the right day.
 *
 * HONEST INVISIBILITY. While the owner-gated migration is unapplied the whole
 * strip does not render — no dead button, no control that fails when pressed.
 *
 * WHAT THE COUNTS MEAN. `matchCount` is what this question matches among the
 * cards the worker's own read returned, recomputed on every render — a saved
 * search stores no demand facts, so it can never show a stale title or a
 * closed vacancy. The "new" mark appears only when the number of unseen
 * matches is KNOWN; when the cards carry no dates it is null and nothing is
 * claimed either way, because "nothing new since you looked" is a statement
 * and the product would be making it on no evidence.
 *
 * OPENING A SEARCH IS WHAT CLEARS IT. Marking seen happens on the click that
 * navigates, never in a background pass — the only thing that means a worker
 * has looked is a worker looking.
 */
export function SavedSearchesStrip({
  readings,
  currentFilters,
  canSaveCurrent,
  boardPath,
}: {
  readings: readonly SavedSearchReading[];
  currentFilters: DiscoveryFilterState;
  /** False when no filter is active — an empty question matches everything
   *  and would notify on everything. */
  canSaveCurrent: boolean;
  boardPath: string;
}) {
  const t = useTranslations("opportunities.savedSearches");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [label, setLabel] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const atLimit = readings.length >= SAVED_SEARCH_LIMIT;

  function save() {
    const name = label.trim();
    if (!name) return;
    startTransition(async () => {
      const res = await saveSearchAction({
        label: name,
        criteria: currentFilters,
        notify: true,
      });
      setMsg(res.ok ? t("outcome.saved") : t(`outcome.${res.code}`));
      if (res.ok) {
        setLabel("");
        router.refresh();
      }
    });
  }

  function open(reading: SavedSearchReading) {
    startTransition(async () => {
      // Mark seen FIRST, then navigate: if the mark fails the worker still
      // gets their results, and the search simply still shows as unseen —
      // which is true, since we could not record that they looked.
      await markSearchSeenAction(reading.id);
      router.push(savedSearchHref(boardPath, reading.criteria));
    });
  }

  function remove(id: string) {
    startTransition(async () => {
      const res = await deleteSearchAction(id);
      setMsg(res.ok ? t("outcome.deleted") : t(`outcome.${res.code}`));
      router.refresh();
    });
  }

  // Nothing saved and nothing to save (no filter set): there is nothing to
  // show, so nothing takes space on the phone screen (owner order 2026-10-01).
  if (readings.length === 0 && !canSaveCurrent) return null;

  return (
    <details
      id="saved-searches"
      className="group scroll-mt-20 rounded-md border border-ink-600 bg-ink-800/30"
      data-testid="saved-searches"
      open={readings.length > 0 || msg !== null}
    >
      <summary className="flex min-h-11 cursor-pointer select-none items-center px-3 text-support font-medium text-text-primary marker:text-text-muted">
        {t("title")}
        {readings.length > 0 ? ` · ${readings.length}` : ""}
      </summary>
      <div className="flex flex-col gap-2 px-3 pb-3">

      {readings.length === 0 ? null : (
        <ul className="flex flex-col gap-1" data-testid="saved-searches-list">
          {readings.map((reading) => (
            <li
              key={reading.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2"
              data-testid={`saved-search-${reading.id}`}
            >
              <button
                type="button"
                disabled={pending}
                onClick={() => open(reading)}
                className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-blue hover:underline"
                data-testid="saved-search-open"
              >
                {reading.label}
              </button>
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                {t("matches", { count: reading.matchCount })}
              </span>
              {reading.newSinceSeen !== null && reading.newSinceSeen > 0 ? (
                <span
                  className="inline-flex items-center rounded-full border border-brand-blue/40 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-brand-blue"
                  data-testid="saved-search-new"
                >
                  {t("new", { count: reading.newSinceSeen })}
                </span>
              ) : null}
              <button
                type="button"
                disabled={pending}
                onClick={() => remove(reading.id)}
                className="ml-auto inline-flex min-h-11 items-center px-2 text-meta text-text-muted hover:text-state-danger"
                data-testid="saved-search-delete"
              >
                {t("delete")}
              </button>
            </li>
          ))}
        </ul>
      )}

      {canSaveCurrent && !atLimit ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-ink-600 pt-2">
          <Input
            aria-label={t("labelField")}
            value={label}
            maxLength={SAVED_SEARCH_LABEL_MAX}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t("labelPlaceholder")}
            className="min-w-40 w-full sm:w-auto sm:flex-1"
            data-testid="saved-search-label"
          />
          <Button
            type="button"
            variant="secondary"
            disabled={pending || !label.trim()}
            onClick={save}
            data-testid="saved-search-save"
          >
            {t("saveCurrent")}
          </Button>
        </div>
      ) : null}
      {atLimit ? (
        <p className="text-meta text-text-muted" data-testid="saved-searches-limit">
          {t("limitReached", { limit: SAVED_SEARCH_LIMIT })}
        </p>
      ) : null}
      {msg ? (
        <p className="text-meta text-text-secondary" role="status">
          {msg}
        </p>
      ) : null}
      </div>
    </details>
  );
}
