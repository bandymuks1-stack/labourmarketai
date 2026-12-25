"use server";

import { revalidatePath } from "next/cache";
import {
  runScouting,
  setShortlist,
  type ShortlistStatus,
  type ShortlistWriteResult,
} from "@/lib/scouting/scouting";
import {
  confirmablePicks,
  PREPARED_SHORTLIST_MAX,
  prepareShortlist,
  type PreparedShortlistResult,
} from "@/lib/scouting/prepared-shortlist";

/**
 * Server action: set a shortlist decision for a company's own demand. Thin
 * wrapper over the owner-scoped `setShortlist` (RLS is the authority). No new
 * permissions — the lib verifies the demand is the caller's own.
 *
 * Extension B: optional internal note (undefined preserves the stored one);
 * `not_fit` without any reason returns `reason-required` — enforced in the
 * lib, never trusted to the client.
 */
export async function setShortlistAction(
  locale: string,
  requestId: string,
  workerId: string,
  status: ShortlistStatus,
  note?: string | null,
): Promise<ShortlistWriteResult> {
  const result = await setShortlist({ requestId, workerId, status, note });
  if (result.kind === "ok") {
    revalidatePath(`/${locale}/dashboard/company/scouting`);
  }
  return result;
}

/**
 * Server action: CONFIRM the prepared shortlist (lib/scouting/prepared-shortlist.ts).
 *
 * The proposal is re-selected here from a fresh scouting run of the caller's
 * own need — the same gates as the page — and only ids it still proposes are
 * written, each as the existing "saved" decision through `setShortlist`. The
 * client's list is a request, never an authority: nothing it names outside
 * the fresh proposal is written, and a person decided on in the meantime is
 * left as decided.
 */
export async function savePreparedShortlistAction(
  locale: string,
  requestId: string,
  workerIds: readonly string[],
): Promise<PreparedShortlistResult> {
  if (!requestId || !Array.isArray(workerIds)) return { kind: "error" };
  const scout = await runScouting(requestId);
  if (scout.kind !== "ok") return { kind: scout.kind === "not-found" ? "not-owner" : "error" };
  if (scout.demand.status === "closed") return { kind: "closed" };

  // The page may show a facet-filtered list, so check the requested people
  // against every eligible candidate, not only the unfiltered top five.
  const fresh = prepareShortlist(scout.candidates, {
    max: Number.MAX_SAFE_INTEGER,
    shortlistUnreadable: (scout.statesUnreadable ?? []).includes("shortlist"),
  });
  const toSave = confirmablePicks(workerIds, fresh).slice(0, PREPARED_SHORTLIST_MAX);
  let saved = 0;
  let failed = 0;
  for (const workerId of toSave) {
    const r = await setShortlist({ requestId, workerId, status: "saved" });
    if (r.kind === "ok") saved += 1;
    else if (r.kind === "not-owner") return { kind: "not-owner" };
    else if (r.kind === "closed") return { kind: "closed" };
    else failed += 1;
  }
  if (saved > 0) revalidatePath(`/${locale}/dashboard/company/scouting`);
  return { kind: "ok", saved, failed, dropped: Math.max(0, new Set(workerIds).size - toSave.length) };
}
