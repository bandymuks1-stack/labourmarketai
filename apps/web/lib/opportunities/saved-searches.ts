import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { readWorkerCoreRow } from "@/lib/data/worker-core";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import {
  alertableSearches,
  hasAnyCriteria,
  toDiscoveryFilterState,
  type SavedSearch,
  type SavedSearchReading,
} from "@/lib/opportunities/saved-search-model";
import { emitSavedSearchMatchNotification } from "@/lib/notifications/event-emitters";
import { resolveOwnWorkerId } from "@/lib/opportunities/saved-opportunities";
import { historicalMatchSearchId } from "@/lib/opportunities/saved-search-alert-id";

/**
 * The worker's own saved searches (DEM-8).
 *
 * Shaped on `lib/opportunities/saved-opportunities.ts`, deliberately: it is
 * the closest architectural sibling — a private, worker-owned marker store
 * behind an owner-gated migration — and copying its degradation vocabulary
 * means the board does not learn a fourth dialect for "not applied yet".
 *
 * While migration 20260914140000 is unapplied every read returns
 * `available: false` and the board renders NO saved-search controls at all:
 * honest invisibility, never a dead button.
 *
 * Authorization is the database's. `worker_saved_searches_select` admits the
 * saving worker and admins; there is no INSERT/UPDATE/DELETE policy, so the
 * three SECURITY DEFINER RPCs are the only door. Nothing here widens that.
 */

const RELATION_NOT_FOUND = "42P01";
const UNDEFINED_COLUMN = "42703";
const POSTGREST_RELATION_NOT_FOUND = "PGRST205";

function isFeatureAbsent(code: string | undefined): boolean {
  return (
    code === RELATION_NOT_FOUND ||
    code === UNDEFINED_COLUMN ||
    code === POSTGREST_RELATION_NOT_FOUND
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export interface MySavedSearches {
  readonly searches: readonly SavedSearch[];
  /** A known worker's query failed. No worker or an absent feature is different. */
  readonly readFailed?: true;
  /** Loaded only for the person's rules list. Null means the events read failed. */
  readonly matchDates?: ReadonlyMap<string, readonly string[]> | null;
  /** False until the owner applies the migration — the UI must not render a
   *  control that cannot work. */
  readonly available: boolean;
}

const READ_LIMIT = 50;
const SAVED_SEARCH_COLUMNS = "id, label, criteria, notify, last_seen_at";

type SavedSearchRow = {
  id: string;
  label: string;
  criteria: unknown;
  notify: boolean | null;
  last_seen_at: string | null;
};

function toSavedSearch(row: SavedSearchRow): SavedSearch {
  return {
    id: row.id,
    label: row.label,
    criteria: toDiscoveryFilterState(row.criteria),
    notify: row.notify !== false,
    lastSeenAt: row.last_seen_at,
  };
}

async function readRecentMatchDates(
  client: SupabaseClient, recipientId: string, searches: readonly SavedSearch[],
): Promise<ReadonlyMap<string, readonly string[]> | null> {
  const dates = new Map<string, string[]>();
  if (searches.length === 0) return dates;
  const ids = searches.map(search => search.id);
  // One recent window across the recipient's rules, including old notifications
  // written before savedSearchId was stored. An omitted date says nothing about a run.
  try {
    const { data, error } = await asAny(client).from("notification_events")
      .select("entity_id,created_at,search_id:metadata->>savedSearchId")
      .eq("recipient_profile_id", recipientId)
      .eq("event_type", "saved_search_match")
      .eq("entity_type", "saved_search")
      .order("created_at", { ascending: false }).order("id", { ascending: false })
      .limit(READ_LIMIT);
    if (error || !Array.isArray(data)) return null;
    for (const row of data) {
      if (typeof row.created_at !== "string" || !isUuid(row.entity_id)) continue;
      const at = new Date(row.created_at);
      if (!Number.isFinite(at.getTime())) continue;
      const searchId = row.search_id == null
        ? historicalMatchSearchId(row.entity_id, at, ids)
        : isUuid(row.search_id) ? row.search_id.toLowerCase() : undefined;
      if (!searchId || !ids.includes(searchId)) continue;
      const previous = dates.get(searchId);
      if (previous) previous.push(row.created_at);
      else dates.set(searchId, [row.created_at]);
    }
    return dates;
  } catch {
    return null;
  }
}

export async function getMySavedSearches({ withMatchHistory = false } = {}): Promise<MySavedSearches> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { searches: [], available: false };

  // The worker_id filter is NOT redundant with RLS (same rule as the private
  // bookmarks in saved-opportunities.ts). `worker_saved_searches_select` also
  // admits `is_admin()`, so without it an admin's board listed up to 50 OTHER
  // workers' private searches, emitted `saved_search_match` alerts to the
  // admin for them, and offered a delete the RPC (own rows only) silently
  // ignored. A person without a worker row has no saved searches to show.
  const workerId = await resolveOwnWorkerId(supabase, user.id);
  if (!workerId) return { searches: [], available: false };

  let rows: SavedSearchRow[];
  try {
    const res = await asAny(supabase)
      .from("worker_saved_searches")
      .select(SAVED_SEARCH_COLUMNS)
      .eq("worker_id", workerId)
      .order("created_at", { ascending: false })
      .limit(READ_LIMIT);
    if (res.error && isFeatureAbsent(res.error.code)) return { searches: [], available: false };
    if (res.error || !Array.isArray(res.data)) return { searches: [], available: false, readFailed: true };
    rows = res.data;
  } catch {
    // Searches are optional on the rules and opportunities pages. Keep the
    // rest usable without presenting an unreadable list as an empty one.
    return { searches: [], available: false, readFailed: true };
  }

  const searches = rows.map(toSavedSearch);
  return {
    searches,
    available: true,
    ...(withMatchHistory ? { matchDates: await readRecentMatchDates(supabase, user.id, searches) } : {}),
  };
}

type SavedSearchNoticeRead =
  | { kind: "ready"; search: SavedSearch }
  | { kind: "missing" | "unavailable" };

/** The page passes the authenticated viewer ID from the worker role guard. */
export async function readMySavedSearchNotice(input: {
  userId: string;
  searchId?: unknown;
  noticeId?: unknown;
}): Promise<SavedSearchNoticeRead> {
  const historical = input.searchId === undefined;
  const id = historical ? input.noticeId : input.searchId;
  if (!isUuid(id) || (!historical && input.noticeId !== undefined)) return { kind: "missing" };
  try {
    const supabase = await createClient();
    const worker = await readWorkerCoreRow({ supabase, userId: input.userId });
    if (!worker.ok) return { kind: "unavailable" };
    if (!worker.value) return { kind: "missing" };
    if (!isUuid(worker.value.id)) return { kind: "unavailable" };
    const searches = () => asAny(supabase).from("worker_saved_searches");
    let searchId = id.toLowerCase();
    if (historical) {
      const { data: event, error } = await asAny(supabase).from("notification_events")
        .select("created_at")
        .eq("recipient_profile_id", input.userId)
        .eq("event_type", "saved_search_match")
        .eq("entity_type", "saved_search")
        .eq("entity_id", searchId)
        .maybeSingle();
      if (error) return { kind: "unavailable" };
      if (!event) return { kind: "missing" };
      if (typeof event.created_at !== "string") return { kind: "unavailable" };
      const createdAt = new Date(event.created_at);
      if (!Number.isFinite(createdAt.getTime())) return { kind: "unavailable" };
      const { data, error: searchError } = await searches().select("id")
        .eq("worker_id", worker.value.id)
        .order("id", { ascending: true })
        .limit(READ_LIMIT + 1);
      if (searchError || !Array.isArray(data) || data.length > READ_LIMIT) return { kind: "unavailable" };
      const recovered = historicalMatchSearchId(searchId, createdAt, (data as { id: string }[]).map(row => row.id));
      if (!recovered) return { kind: "missing" };
      searchId = recovered;
    }
    const { data, error } = await searches().select(SAVED_SEARCH_COLUMNS)
      .eq("worker_id", worker.value.id)
      .eq("id", searchId)
      .maybeSingle();
    if (error) return { kind: "unavailable" };
    if (!data) return { kind: "missing" };
    const search = toSavedSearch(data);
    return hasAnyCriteria(search.criteria) ? { kind: "ready", search } : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}

export { isFeatureAbsent as isSavedSearchStoreAbsent };

/**
 * Record, durably, that a saved search has answers the worker has not seen.
 *
 * Called from the worker's OWN board render, AFTER their own read has already
 * counted the matches under their own authorization. The emitter therefore
 * never decides what matches — it only records that something did, and the
 * count is recomputed live wherever the notification lands.
 *
 * Fire-and-forget and deliberately unawaited by the caller: a board render
 * must never fail, or wait, because a notification could not be written. The
 * store's exactly-once key does the rest, so re-rendering the board twice in
 * a minute emits nothing the second time.
 */
export async function notifySavedSearchMatches(
  readings: readonly SavedSearchReading[],
  todayIso: string,
): Promise<void> {
  const alertable = alertableSearches(readings);
  if (alertable.length === 0) return;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    for (const search of alertable) {
      await emitSavedSearchMatchNotification({
        recipientProfileId: user.id,
        savedSearchId: search.id,
        todayIso,
      });
    }
  } catch (error) {
    console.error("[saved-searches] alert emit failed:", error);
  }
}
