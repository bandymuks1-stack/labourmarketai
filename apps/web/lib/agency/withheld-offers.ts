/**
 * The lead's own offers whose worker it may not know yet: a partner agency's
 * candidate, until the worker accepts the booking (migration 20261210121000).
 * The offer row is not readable then, so anything that counts or finds the
 * agency's offers by reading the table adds these, from the list that still
 * names them without the worker. Before the migration every row names its
 * worker and this is always empty. Null = the read failed.
 */
export type WithheldOffer = {
  readonly offerId: string;
  readonly requestId: string;
  readonly status: string;
  readonly createdAt: string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readWithheldOffers(client: any): Promise<readonly WithheldOffer[] | null> {
  const { data, error } = await client.rpc("list_agency_offer_progress_v1");
  if (error || !Array.isArray(data)) return null;
  return (data as Record<string, unknown>[])
    .filter((r) => r.worker_id === null)
    .map((r) => ({
      offerId: String(r.offer_id),
      requestId: String(r.request_id),
      status: String(r.offer_status),
      createdAt: String(r.created_at),
    }));
}

/** What the caps must add: open on this need, and made since `since`. */
export function withheldCounts(
  rows: readonly WithheldOffer[],
  requestId: string,
  since: string,
): { openOnNeed: number; last24h: number } {
  const from = Date.parse(since);
  return {
    openOnNeed: rows.filter((r) => r.requestId === requestId && r.status === "offered").length,
    last24h: rows.filter((r) => Date.parse(r.createdAt) >= from).length,
  };
}

export type OfferOfWorker = {
  readonly offerId: string;
  readonly workerId: string;
  readonly requestShareId: string;
  readonly status: string;
};

/**
 * The caller's own agency's offers of these workers, newest first (an admin:
 * every agency's). Since migration 20261210121000 the offer row no longer says
 * who the worker is, because the client reads that row before the worker
 * consented; the agency asks by the workers it already knows. Until the
 * function exists the row still names them. Null = the read failed.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readOffersOfWorkers(client: any, workerIds: readonly string[]): Promise<readonly OfferOfWorker[] | null> {
  if (workerIds.length === 0) return [];
  const asked = await client.rpc("agency_offers_of_workers_v1", { p_worker_ids: [...workerIds] });
  if (!asked.error) {
    if (!Array.isArray(asked.data)) return null;
    return (asked.data as Record<string, unknown>[]).map((r) => ({
      offerId: String(r.offer_id),
      workerId: String(r.worker_id),
      requestShareId: String(r.request_share_id),
      status: String(r.offer_status),
    }));
  }
  if (asked.error.code !== "PGRST202" && asked.error.code !== "42883") return null;
  const { data, error } = await client
    .from("agency_candidate_offers")
    .select("id, worker_id, request_share_id, status")
    .in("worker_id", [...workerIds])
    .order("created_at", { ascending: false });
  if (error || !Array.isArray(data)) return null;
  return (data as Record<string, unknown>[]).map((r) => ({
    offerId: String(r.id),
    workerId: String(r.worker_id),
    requestShareId: String(r.request_share_id),
    status: String(r.status),
  }));
}
