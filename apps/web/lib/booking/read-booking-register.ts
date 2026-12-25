type BookingRead<T> = {
  data: T | null;
  error: { code?: string; message?: string } | null;
  count?: number | null;
};

/** During an app-first rollout or rollback, only an absent register permits
 * the legacy read. A permission error or a failed read keeps its own result. */
export async function readBookingRegister<T>(
  read: (source: "booking_register_v1" | "booking_requests") => PromiseLike<BookingRead<T>>,
): Promise<BookingRead<T>> {
  const result = await read("booking_register_v1");
  if (result.error?.code === "42P01" || result.error?.code === "PGRST205") {
    return read("booking_requests");
  }
  return result;
}

/** A missing RPC cache entry can coexist with the active privacy policy.
 * PostgreSQL's undefined-column response for the marker proves a legacy
 * schema. A PostgREST cache error or a successful zero-row read cannot. */
export async function legacyBookingPairFingerprint(
  readPair: () => PromiseLike<BookingRead<{ id: string; status: string; updated_at: string }[]>>,
  readMarker: () => PromiseLike<{ error: { code?: string; message?: string } | null }>,
): Promise<string | null> {
  const { data, error } = await readPair();
  if (error || !data) return null;
  const row = data[0];
  if (row) return `booking-pair:${row.id}:${row.status}:${row.updated_at}`;
  const marker = await readMarker();
  return marker.error?.code === "42703" && /\bagency_origin\b/i.test(marker.error.message ?? "")
    ? "booking-pair:none" : null;
}

/** The state a proposal confirmation is bound to: one digest over the caller's
 * bookings on the need (booking_need_fingerprint_v1, read-only). Null when it
 * cannot be read: the confirmation is then refused, never guessed. */
export async function bookingNeedFingerprint(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  pair: { userId: string; requestId: string; workerId: string },
): Promise<string | null> {
  try {
    const { data, error } = await supabase.rpc("booking_need_fingerprint_v1", { p_request_id: pair.requestId });
    if (!error) return typeof data === "string" && /^[a-f0-9]{64}$/.test(data) ? data : null;
    if (!["42883", "PGRST202"].includes(error.code)) return null;
    // Before the migration or after its rollback the directly readable pair
    // supplies the legacy fingerprint. New and legacy tokens are distinct.
    return await legacyBookingPairFingerprint(
      () =>
        supabase
          .from("booking_requests")
          .select("id, status, updated_at")
          .eq("request_id", pair.requestId)
          .eq("worker_id", pair.workerId)
          .eq("owner_id", pair.userId)
          .limit(1),
      () => supabase.from("booking_requests").select("agency_origin").limit(0),
    );
  } catch {
    return null;
  }
}
