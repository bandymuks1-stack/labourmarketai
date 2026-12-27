/** Complete the server-capped result in the caller's deterministic order. An
 * exact count and unique row ids detect a short page or a moving boundary. */
type HistoryPage = {
  data: { id: string }[] | null;
  count: number | null;
  error: { code?: string } | null;
};

export async function completeBillingHistory<T extends HistoryPage>(
  first: T,
  next: (from: number, to: number) => PromiseLike<T>,
): Promise<T | null> {
  const { count, data } = first;
  if (first.error || !Array.isArray(data) || typeof count !== "number" || !Number.isSafeInteger(count) || count < data.length) return null;
  if (count === data.length) return first;
  if (data.length === 0) return null;

  const rows = [...data];
  const ids = new Set(rows.map((row) => row.id));
  if (rows.some((row) => !row.id) || ids.size !== rows.length) return null;
  while (rows.length < count) {
    const end = Math.min(rows.length + data.length, count);
    const page = await next(rows.length, end - 1);
    if (page.error || page.count !== count || page.data?.length !== end - rows.length) return null;
    for (const row of page.data) {
      if (!row.id || ids.has(row.id)) return null;
      ids.add(row.id);
      rows.push(row);
    }
  }
  return { ...first, data: rows };
}
