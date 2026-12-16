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
