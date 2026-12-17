import "server-only";

import type { DomainCaller } from "@/lib/domain/caller";
import { untypedClient } from "@/lib/organization-evidence/evidence-store";

/**
 * THE DISPLAYED WORKSPACE OWNS THE TARGET (PR #4014 round 10).
 *
 * `refuseStaleWorkspace` compares the displayed workspace with the ACTIVE one.
 * That alone does not tie the write to what the screen showed: after a
 * switch to B and back to A in another tab, a form still names A while its
 * session, row or record can belong to another organization the caller also
 * manages (RLS lets a manager of both reach both). So every import action
 * also checks that each object it acts on belongs to the workspace the PAGE
 * RENDER named — never the shell's value, never a fallback.
 *
 * The reads run under the caller's own RLS. An object the caller cannot see
 * returns no owner, and an unreadable owner is a REFUSAL (round 13): a place
 * hidden by RLS is never attached, and nothing named is ever acted on without
 * its organization being known.
 */
export interface ImportTarget {
  readonly sessionId?: string | null;
  readonly rowId?: string | null;
  readonly recordId?: string | null;
  readonly personId?: string | null;
  /** The place a row or label is settled to (round 12): it must belong to
   *  the displayed organization too, or a manager of two could attach A's
   *  rows to B's place. */
  readonly workObjectId?: string | null;
}

export type ImportTargetVerdict = "ok" | "no-workspace" | "foreign" | "unreadable";

/** Pure: the displayed workspace against the owners of the targets named.
 *  A null owner (the target is not visible to the caller) is "unreadable" —
 *  never a pass. UUIDs compare case-insensitively. */
export function importTargetVerdict(
  displayed: string | null,
  owners: readonly (string | null)[],
): ImportTargetVerdict {
  if (!displayed) return "no-workspace";
  if (owners.some((o) => o === null)) return "unreadable";
  const shown = displayed.toLowerCase();
  return owners.every((o) => (o as string).toLowerCase() === shown) ? "ok" : "foreign";
}

const TABLES = {
  sessionId: "evidence_import_sessions",
  rowId: "evidence_import_rows",
  recordId: "organization_evidence_records",
  personId: "organization_people",
  workObjectId: "work_objects",
} as const;

/**
 * The organization each named target belongs to (null: not visible to the
 * caller). The whole answer is null when a read FAILED — an outage is never
 * read as "nothing to compare".
 */
export async function readImportTargetOwners(
  caller: DomainCaller,
  target: ImportTarget,
): Promise<(string | null)[] | null> {
  const db = untypedClient(caller.supabase);
  const reads = (Object.keys(TABLES) as (keyof typeof TABLES)[])
    .filter((k) => typeof target[k] === "string" && target[k] !== "")
    .map(async (k): Promise<string | null | undefined> => {
      const res = await db.from(TABLES[k]).select("organization_id").eq("id", target[k]).maybeSingle();
      if (res.error) return undefined;
      return (res.data?.organization_id as string | null | undefined) ?? null;
    });
  const owners = await Promise.all(reads);
  return owners.some((o) => o === undefined) ? null : (owners as (string | null)[]);
}
