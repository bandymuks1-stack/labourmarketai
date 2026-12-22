/**
 * An entry has ONE entry-level `quantity` slot. When a measured output ("20 m²")
 * takes it, the hours of the same entry are kept as the entry's own work item:
 * `deriveEntryWorkTime` reads a `fragment_time` row first, so nothing is counted
 * twice, and the hours are not lost.
 *
 * The item is named by the entry's first line, never by a guessed activity.
 */
export function entryTimeFragment(text: string, timeValue: number, timeUnit: string) {
  return {
    rawPhrase: text.trim().split(/\r?\n/, 1)[0]!.trim().slice(0, 200),
    timeValue,
    timeUnit,
    activitySlug: null,
    activityLabel: null,
    isUnknown: false,
    userLabel: null,
    source: "worker_input" as const,
  };
}

/**
 * The time field shows a duration read from the text, and the work item it was
 * read from carries the same one. Correcting the field corrects that item; the
 * other items keep their own hours. Null when no kept item carries that reading.
 */
export function correctFragmentTime<F extends { timeValue: number | null; timeUnit: string | null; source?: string }>(
  fragments: readonly F[],
  read: number | null,
  time: { value: number; unit: string },
): (F & { source: string })[] | null {
  const at = read === null ? -1 : fragments.findIndex((f) => f.timeValue === read);
  if (at < 0) return null;
  return fragments.map((f, i) =>
    i === at ? { ...f, timeValue: time.value, timeUnit: time.unit, source: "worker_input" } : (f as F & { source: string }),
  );
}
