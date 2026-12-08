/**
 * A value from a request or a stored row, made safe to put on one log line:
 * line breaks and other control characters become "?", so a value can never
 * start a new, made-up log line, and the value is cut to `max` characters.
 */
export function logField(value: unknown, max = 120): string {
  const s = String(value ?? "")
    .replace(/[\r\n]/g, "?")
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "?");
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
