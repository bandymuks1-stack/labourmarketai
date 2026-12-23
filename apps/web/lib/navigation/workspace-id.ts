const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ONE PARSE for a workspace id read from a URL or a form (PR #4014 round 13).
 * A UUID is case-insensitive, but the ids it is compared with (the server's
 * workspace list, a row's `organization_id`) are lowercase: an `?org=` typed
 * or pasted in uppercase passed the gate yet failed every exact comparison
 * after it. So a UUID-shaped value is lowercased here, at parse time; any
 * other value (a legacy name the history page resolves) is only trimmed.
 * Null for a non-string, an empty or a repeated value.
 */
export function normalizeWorkspaceParam(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value === "") return null;
  return UUID_SHAPE.test(value) ? value.toLowerCase() : value;
}
