/** Records listed at once under one organization's work without a duration. */
export const DURATION_PENDING_ROWS = 20;

/**
 * The part of a group's records the CV lists: the first twenty, or the twenty
 * a `?pending=<group>-<offset>` address asks for. `nextParam` names the part
 * after it, so every record stays one link further, never all at once.
 */
export function durationPendingPage<T>(
  items: readonly T[],
  group: number,
  param: string | string[] | undefined,
): { readonly rows: readonly T[]; readonly asked: boolean; readonly rest: number; readonly nextParam: string } {
  const [, askedGroup, askedOffset] = /^(\d{1,4})-(\d{1,6})$/.exec(typeof param === "string" ? param : "") ?? [];
  const asked = Number(askedGroup) === group && Number(askedOffset) < items.length;
  const from = asked ? Number(askedOffset) : 0;
  const end = from + DURATION_PENDING_ROWS;
  return { rows: items.slice(from, end), asked, rest: Math.max(0, items.length - end), nextParam: `${group}-${end}` };
}
