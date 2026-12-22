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
