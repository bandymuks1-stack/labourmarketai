/**
 * A read asked now and awaited later, inside its own rung or boundary. Its
 * failure is met there; this only keeps it from being reported as an unhandled
 * rejection while something else is still running.
 */
export function started<T>(read: Promise<T>): Promise<T> {
  read.catch(() => {});
  return read;
}
