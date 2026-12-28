/** Older journal links also carried a page cursor. Only the entry ID identifies
 * the record. Expo Router returns an array for a repeated query parameter. */
export function correctionEntryId(params: { entryId?: string | string[]; cursor?: string | string[] }): string | null {
  const { entryId, cursor } = params;
  if (typeof entryId !== "string" || entryId.length !== 36 || Array.isArray(cursor)) return null;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuid.test(entryId) ? entryId.toLowerCase() : null;
}
