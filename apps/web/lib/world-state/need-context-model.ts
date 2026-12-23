/**
 * `need` entity → Context Panel, the PURE half.
 *
 * An organization's own work need (or a buyer's own request) opens in the
 * workspace with what the needs page's readback already says about it — the
 * same status word, the same stated details by the same precedence rule, the
 * same capacity and progress counts — and nothing more. The worker side of a
 * need is a different entity (`job`): this view is only ever the OWNER's.
 *
 * TWO BRANCHES, TWO HONEST EXTENTS.
 *  - `employer` — the active workspace's needs page: status, details, the
 *    people waiting and the pipeline progress on it, and the existing
 *    `demand:` chip that opens its candidates.
 *  - `buyer` — the buyer room's own request: status and details. That room
 *    has no interest or pipeline surface, so those facts are omitted — never
 *    shown as zero — and no candidates chip is offered.
 *
 * UNKNOWN STAYS UNKNOWN. An unreadable progress read is its own fact, kept
 * apart from "nobody yet"; an all-zero progress says nothing new, so it is
 * omitted, as on the readback. A waiting-hands count is shown only when it is
 * known and above zero, because the interest read cannot tell a failed read
 * from none.
 *
 * No IO, no translation lookup (labels are passed in), no clock.
 */

import type { CustomerRequestRow } from "@/lib/buyer/customer-requests";
import {
  demandReadbackDetails,
  type DemandReadbackDetailLabels,
} from "@/lib/demand/demand-readback-details";
import { resolveDemandTitle } from "@/lib/demand/sanitize-demand-title";
import { needProgressIsEmpty, type NeedProgress } from "@/lib/demand/need-progress";
import { demandAdapter } from "@/lib/market-lifecycle/adapters";
import { entryStateKey } from "@/lib/market-lifecycle/contract";
import type { ContextAction, ContextFact, ContextHistoryEntry, EntityContextView } from "./entity-context";

/** The statuses the owner moves (lifecycle contract). The readback words these
 *  through the ONE lifecycle chip; every other status is the review pipeline
 *  and keeps its own label. Same set as `demand-requests-readback.tsx`. */
const OWNER_LIFECYCLE_STATUSES: ReadonlySet<string> = new Set(["draft", "submitted", "closed"]);

export interface NeedContextLabels extends DemandReadbackDetailLabels {
  readonly syntheticTitle: { readonly hiringWorkers: string; readonly agencyPartnership: string };
  readonly statusLabel: string;
  /** `marketLifecycle.states.*`, by key — the lifecycle chip's own words. */
  readonly lifecycleState: (key: string) => string;
  readonly status: Readonly<Record<string, string>>;
  readonly statusOther: string;
  readonly teamLabel: string;
  readonly capacityNeeded: (n: number) => string;
  readonly capacityInterested: (n: number) => string;
  readonly progress: {
    readonly label: string;
    readonly reviewing: (n: number) => string;
    readonly awaiting: (n: number) => string;
    readonly agreed: (n: number) => string;
    readonly declined: (n: number) => string;
    readonly unreadable: string;
  };
  readonly created: string;
  readonly scoutLink: string;
  readonly contactNote: string;
}

/** The pipeline progress on this need, as the employer branch read it. */
export type NeedProgressFacts =
  | { readonly kind: "ok"; readonly progress: NeedProgress | null }
  | { readonly kind: "unreadable" };

/**
 * The status word, exactly as the readback says it: the lifecycle chip's word
 * for draft / submitted / closed, the review pipeline's own label otherwise,
 * and a neutral word — never the raw enum — for a status nobody named.
 */
export function needStatusWord(
  row: Pick<CustomerRequestRow, "status" | "closedOutcome">,
  labels: Pick<NeedContextLabels, "lifecycleState" | "status" | "statusOther">,
): string {
  if (OWNER_LIFECYCLE_STATUSES.has(row.status)) {
    const facts = demandAdapter({ closedOutcomeStored: false }).facts({
      status: row.status,
      closedOutcome: row.closedOutcome ?? null,
    });
    return labels.lifecycleState(entryStateKey(facts));
  }
  return labels.status[row.status] ?? labels.statusOther;
}

export function deriveNeedContextView(input: {
  readonly row: CustomerRequestRow;
  readonly branch: "employer" | "buyer";
  /** Employer branch only; null on the buyer branch. */
  readonly progress: NeedProgressFacts | null;
  /** People waiting on it (employer branch); null = not read / not known. */
  readonly interested: number | null;
  readonly labels: NeedContextLabels;
}): EntityContextView {
  const { row, labels } = input;
  const employer = input.branch === "employer";

  const facts: ContextFact[] = [{ label: labels.statusLabel, value: needStatusWord(row, labels) }];

  // The need's own stated details, by the readback's precedence. The summary
  // is the description; the rest are facts. Unstated fields are left out.
  const details = demandReadbackDetails(row, labels);
  const description = details.find((d) => d.field === "description")?.value ?? null;
  for (const d of details) {
    if (d.field !== "description") facts.push({ label: d.label, value: d.value });
  }

  // The need as capacity: how many it declares, and how many raised a hand.
  if (row.teamSize !== null && row.teamSize > 0) {
    const k = employer ? input.interested : null;
    facts.push({
      label: labels.teamLabel,
      value:
        k !== null && k > 0
          ? `${labels.capacityNeeded(row.teamSize)} · ${labels.capacityInterested(k)}`
          : labels.capacityNeeded(row.teamSize),
    });
  }

  // Where it stands in the owner's own pipeline (employer branch only).
  const progress = employer ? input.progress : null;
  if (progress?.kind === "unreadable") {
    facts.push({ label: labels.progress.label, value: labels.progress.unreadable, unknown: true });
  } else if (progress?.kind === "ok" && progress.progress && !needProgressIsEmpty(progress.progress)) {
    const p = progress.progress;
    const parts = [
      p.agreed > 0 ? labels.progress.agreed(p.agreed) : null,
      p.awaiting > 0 ? labels.progress.awaiting(p.awaiting) : null,
      p.declined > 0 ? labels.progress.declined(p.declined) : null,
      p.reviewing > 0 ? labels.progress.reviewing(p.reviewing) : null,
    ].filter((s): s is string => s !== null);
    facts.push({ label: labels.progress.label, value: parts.join(" · ") });
  }

  // The one dated fact the row carries.
  const created = row.createdAt ? row.createdAt.slice(0, 10) : null;
  const history: ContextHistoryEntry[] = created ? [{ text: labels.created, at: created }] : [];

  // The candidates of THIS need: the existing `demand:` chip, which the chat
  // already handles (the server re-verifies ownership before ranking anyone).
  // Only on the employer branch: the buyer room has no candidates surface.
  const actions: ContextAction[] =
    employer && row.direction === "demand"
      ? [{ kind: "chip", chipId: `demand:${row.id}`, label: labels.scoutLink }]
      : [];

  return {
    ref: { type: "need", id: row.id },
    title: resolveDemandTitle(row.title, labels.syntheticTitle),
    // A need carries no verification marker of its own.
    badge: null,
    description,
    facts,
    contactNote: labels.contactNote,
    requirements: [],
    history,
    // Named people on a need are not part of this view.
    related: [],
    recommendations: [],
    actions,
  };
}
