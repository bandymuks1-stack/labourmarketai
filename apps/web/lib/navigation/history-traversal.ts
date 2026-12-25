/**
 * Which history entry a Back / Forward inside the app went to.
 *
 * A rail card is a client navigation, so Back does not reload the document
 * and the navigation timing type keeps saying how the FIRST document loaded.
 * `popstate` fires before the router renders the previous entry, so it is the
 * one moment that knows a traversal happened. A rail that mounts later reads
 * the mark to learn it was reached by Back.
 *
 * The mark belongs to ONE entry: the URL (and, where the browser has the
 * Navigation API, the entry key) that `popstate` landed on. It is valid only
 * while the browser is still on that entry, so
 * - a Back that mounts no rail cannot make a later ordinary visit look like a
 *   Back (the later visit is another entry), and
 * - reading the mark does not consume it: every rail that mounts for the
 *   entry, after another rail unmounted on the way, still sees it.
 * It is cleared once a rail has returned focus to its opener.
 */
export type HistoryEntryMark = {
  readonly href: string;
  /** `navigation.currentEntry.key`; stable across replaceState, new on push. */
  readonly key?: string;
};

type HistoryWindow = {
  readonly location: { readonly href: string };
  readonly navigation?: { readonly currentEntry?: { readonly key?: string } | null };
};

export function currentHistoryEntry(win: HistoryWindow): HistoryEntryMark {
  const key = win.navigation?.currentEntry?.key;
  return key ? { href: win.location.href, key } : { href: win.location.href };
}

function sameEntry(a: HistoryEntryMark, b: HistoryEntryMark): boolean {
  if (a.href !== b.href) return false;
  return a.key === undefined || b.key === undefined || a.key === b.key;
}

export function createTraversalMark() {
  let pending: HistoryEntryMark | null = null;
  return {
    /** Called from `popstate`: the browser is now on `entry`. */
    note(entry: HistoryEntryMark) {
      pending = entry;
    },
    /** Whether `entry` is the one the last in-app traversal went to. A mark
     *  for another entry is stale and is dropped. */
    reached(entry: HistoryEntryMark): boolean {
      if (!pending) return false;
      if (sameEntry(pending, entry)) return true;
      pending = null;
      return false;
    },
    /** The traversal has been answered (focus returned to the opener). */
    clear() {
      pending = null;
    },
  };
}
