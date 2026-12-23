/**
 * PER-READ TIMING OF ONE SERVER BATCH (profile speed, 2026-12-02).
 *
 * The profile page renders after its slowest read, and production showed
 * profile loads of 7.7 s and 35 s with no way to say which read held them.
 * `readTimer` wraps each promise of a batch, without changing what it
 * returns or when it settles, and writes ONE log line per slow batch:
 *
 *   {"event":"server_read_timing","surface":"profile.worker","total_ms":2140,
 *    "reads":20,"slowest":{"workIntelligence":2120,"playerCard":1410,…}}
 *
 * Labels and milliseconds only: no ids, no values, no user. A batch faster
 * than SLOW_BATCH_MS writes nothing, so the log carries the cases worth
 * reading and not every render. Same channel as the other server logs
 * (stdout, the VPS journal).
 */
export const SLOW_BATCH_MS = 1_000;
const SLOWEST_SHOWN = 8;

export interface ReadTimer {
  /** Times one read. The promise settles exactly as the original. */
  time<R extends PromiseLike<unknown>>(label: string, read: R): Promise<Awaited<R>>;
  /** Writes the line when the batch was slow; call once after the batch. */
  flush(): void;
}

export function readTimer(
  surface: string,
  opts: { now?: () => number; log?: (line: string) => void; slowMs?: number } = {},
): ReadTimer {
  const now = opts.now ?? (() => performance.now());
  const log = opts.log ?? ((line: string) => console.info(line));
  const slowMs = opts.slowMs ?? SLOW_BATCH_MS;
  const started = now();
  const marks: [string, number][] = [];
  return {
    time<R extends PromiseLike<unknown>>(label: string, read: R): Promise<Awaited<R>> {
      const begin = now();
      return Promise.resolve(read).finally(() => {
        marks.push([label, Math.round(now() - begin)]);
      });
    },
    flush() {
      const total = Math.round(now() - started);
      if (total < slowMs) return;
      const slowest = [...marks].sort((a, b) => b[1] - a[1]).slice(0, SLOWEST_SHOWN);
      log(
        JSON.stringify({
          event: "server_read_timing",
          surface,
          total_ms: total,
          reads: marks.length,
          slowest: Object.fromEntries(slowest),
        }),
      );
    },
  };
}
