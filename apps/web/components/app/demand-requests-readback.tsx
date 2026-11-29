import Link from "next/link";

import { FoldedRows } from "@/components/app/folded-rows";
import { TrackedLink } from "@/components/app/tracked-link";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";

import type {
  CustomerRequestRow,
  CustomerRequestStatus,
  CustomerRequestsListResult,
} from "@/lib/buyer/customer-requests";
import { resolveDemandTitle } from "@/lib/demand/sanitize-demand-title";
import { CapacityBand } from "@/components/app/work-world/primitives";
import { parseStoredEstimate } from "@/lib/estimate/estimate-payload";
import { EstimateSummary } from "@/components/app/estimate-summary";
import { DemandLocationCapture } from "@/components/app/demand-location-capture";
import { Card } from "@/components/ui/Card";
import { MarketEntryChip } from "@/components/app/market-entry-lifecycle";
import { DemandEntryLifecycle } from "@/components/app/demand-entry-lifecycle";
import { demandAdapter, demandReachesWorkers } from "@/lib/market-lifecycle/adapters";
import type { NeedPublicReason, NeedPublicState } from "@/lib/opportunities/public-company-needs-model";
import { NeedPublicationToggle, type NeedPublicationLabels } from "@/components/app/need-publication-toggle";

/** The statuses the owner moves (lifecycle contract); the rest are the admin
 *  review pipeline and keep their own honest label. */
const OWNER_LIFECYCLE_STATUSES: ReadonlySet<string> = new Set(["draft", "submitted", "closed"]);

/**
 * Demand read-back (Slice 1 — demand → matching readiness).
 *
 * Closes the company / agency demand loop: the cockpit "Submit your need"
 * CTA writes a real `customer_requests` row via `submit_demand_request`;
 * this surface reads those own rows back (RLS-scoped via
 * `listOwnCustomerRequests`) and shows each request's REAL stored status.
 *
 * Honest by design (PLATFORM_DOCTRINE §18 + the locked convergence decision):
 * no automatic matching, no candidate suggestions, no fake "match" results —
 * the matching engine (job_demands / matches) stays dormant until M4. The only
 * "readiness" shown is the request's own manual-review status.
 *
 * TWO DIRECTIONS, TWO SECTIONS (owner window 7 §4, 2026-09-06). The heading
 * says "what you asked for", and until now an agency's OFFERS — "turime 20
 * suvirintojų ir ieškome jiems darbo" — were listed underneath it, because the
 * read dropped `kind` and nothing downstream could tell a need from a
 * capacity. Each row now carries its own `direction` and each half is stated
 * as what it is, including the honest gap on the supply side.
 *
 * Pure presentational server component — the parent fetches the RLS-respected
 * list and passes it in, so this stays trivially testable and reusable.
 */

export interface DemandRequestsReadbackLabels {
  /** "Show all (n)": the rows past the first few open in place. Optional:
   *  without it every row is listed as before. */
  showAll?: (count: number) => string;
  /** Localized stand-ins for the two ENGLISH placeholder titles the write
   *  path stamps when an employer submits a need without naming the role.
   *  Optional: omitted → the stored string renders exactly as before. */
  readonly syntheticTitle?: {
    readonly hiringWorkers: string;
    readonly agencyPartnership: string;
  };
  readonly heading: string;
  readonly note: string;
  /** Heading for the OTHER direction: capacity this organisation has offered,
   *  which is not something it asked for. */
  readonly supplyHeading: string;
  /** Honest statement of what happens to an offer today — employer-facing
   *  discovery of offered capacity is not live yet, and the surface says so
   *  rather than implying a route that does not exist. */
  readonly supplyNote: string;
  /** Honest gap statement: workers cannot see submitted needs until the
   *  approved-route migration is applied (audit finding F-E1). */
  readonly workerVisibilityNote: string;
  readonly empty: string;
  readonly created: string;
  /** Honest "what you can do next" line — drafts are deletable; closing/
   *  reopening a SUBMITTED request lives in scouting (PR10); self-serve
   *  EDITING of submitted text is still not available (documented gap). */
  readonly manageHelp: string;
  /** Per-row deep link into scouting for THIS demand (matched workers,
   *  interest signals, acknowledgement, confirm/close controls). */
  readonly scoutLink: string;
  /** "Repeat this need" — structure only, into the wizard above. */
  readonly repeatLink: string;
  readonly status: Readonly<Record<CustomerRequestStatus, string>>;
  /** Neutral label for an unrecognized stored status — never the raw enum
   *  (dead-UI repair, 2026-07-05). */
  readonly statusOther: string;
  /** Capacity band ends: how many the need declares, how many have responded.
   *  Functions so the count lives inside the localized phrase (LT/EN/RU). */
  readonly capacityNeeded: (n: number) => string;
  readonly capacityInterested: (n: number) => string;
  /** "Submitted details" expander + the labels for each stored payload field. */
  readonly detailsLabel: string;
  readonly fields: Readonly<{
    description: string;
    role: string;
    /** Row label for the declared opportunity type (structured cluster). */
    opportunityType: string;
    location: string;
    skills: string;
    urgency: string;
    notes: string;
  }>;
  /** Localized labels for the urgency enum stored in the payload. */
  readonly urgencyValues: Readonly<Record<string, string>>;
  /** Localized labels for `structured_v2.opportunity_type` (closed set). */
  readonly opportunityTypeValues: Readonly<Record<string, string>>;
  /** Owner decision V-1: what the database's one rule says about a need of a
   *  company that is not verified — shown, waiting for review, or rejected —
   *  and why it is held. Optional: absent → the row renders as before. */
  readonly publicState?: Readonly<Partial<Record<NeedPublicState, string>>>;
  readonly publicReason?: Readonly<Partial<Record<NeedPublicReason, string>>>;
  /** The company's explicit per-need "Publish publicly" choice (principle C). */
  readonly publication?: NeedPublicationLabels;
}

/** One need's state under the V-1 rule (get_my_need_public_states_v1). */
export type NeedPublicStateEntry = {
  readonly state: NeedPublicState;
  readonly reasons: readonly NeedPublicReason[];
};

/** A single label/value row inside the submitted-details list. */
function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
        {label}
      </dt>
      <dd className="whitespace-pre-wrap text-text-secondary">{value}</dd>
    </>
  );
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * ONE stored request, rendered. Both directions use it — what differs is the
 * section it sits in and whether a scouting link is honest for it.
 */
function RequestRow({
  r,
  labels,
  locale,
  pendingInterest,
  scoutable,
  gateMet,
  publicState,
}: {
  r: CustomerRequestRow;
  /** V-1 state of this need, when the company is not verified. */
  publicState?: NeedPublicStateEntry | null;
  labels: DemandRequestsReadbackLabels;
  locale: string;
  pendingInterest?: ReadonlyMap<string, { count: number; label: string }>;
  /** Workers see this organisation's inquiries (the demand visibility gate). */
  gateMet: boolean;
  /** Scouting answers "who could fill this need". That question is meaningless
   *  over an OFFER, so the supply section renders no link rather than sending
   *  the person into a view that cannot describe their row. */
  scoutable: boolean;
}) {
  const p = r.payload ?? {};
  const description = str(r.needSummary);
  const role = str(p.role) || str(r.roleOrWorkType);
  const location = str(p.location) || str(r.location);
  const skills = str(p.skills);
  const urgencyKey = str(p.urgency);
  const urgency = urgencyKey ? labels.urgencyValues[urgencyKey] ?? "" : "";
  const notes = str(p.notes) || str(r.notes);
  // The DECLARED opportunity type (internship / apprenticeship / …) from the
  // structured cluster — shown back to the employer so the row says the same
  // thing the worker board and compass show.
  const s2 =
    p.structured_v2 && typeof p.structured_v2 === "object"
      ? (p.structured_v2 as Record<string, unknown>)
      : null;
  const opportunityTypeKey = s2 ? str(s2.opportunity_type) : "";
  const opportunityType = opportunityTypeKey
    ? labels.opportunityTypeValues[opportunityTypeKey] ?? ""
    : "";
  const detailRows: Array<[string, string]> = [
    [labels.fields.description, description],
    [labels.fields.role, role],
    [labels.fields.opportunityType, opportunityType],
    [labels.fields.location, location],
    [labels.fields.skills, skills],
    [labels.fields.urgency, urgency],
    [labels.fields.notes, notes],
  ].filter(([, v]) => v.length > 0) as Array<[string, string]>;
  const waiting = pendingInterest?.get(r.id) ?? null;
  // Tolerant: older requests have no estimate → null, section omitted.
  const estimate = parseStoredEstimate(r.payload);
  return (
    <li
      className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/50 p-3"
      data-testid="demand-readback-row"
      data-direction={r.direction}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium text-text-primary">
            {resolveDemandTitle(r.title, labels.syntheticTitle)}
          </span>
          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
            {labels.created}: {r.createdAt.slice(0, 10)}
          </span>
        </div>
        {OWNER_LIFECYCLE_STATUSES.has(r.status) ? (
          <span className="shrink-0">
            <MarketEntryChip
              facts={demandAdapter({ closedOutcomeStored: false }).facts({
                status: r.status,
                closedOutcome: r.closedOutcome ?? null,
              })}
              visibility={{ accessGateMet: r.direction === "demand" ? gateMet : false }}
              testId={`demand-status-${r.id}`}
            />
          </span>
        ) : (
          <span className="shrink-0 rounded-sm border border-brand-blue/40 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-brand-blue">
            {labels.status[r.status] ?? labels.statusOther}
          </span>
        )}
      </div>
      {/* OWNER DECISION V-1: a need of a company that is not verified says
          whether it is shown (labelled "Company not confirmed"), waiting for
          review — and why — or rejected. The state is the database's one
          rule (need_public_state_v1); nothing here re-derives it. */}
      {publicState && labels.publicState?.[publicState.state] ? (
        <p
          className={`rounded-md border px-2 py-1 text-meta leading-relaxed ${
            publicState.state === "unconfirmed_public"
              ? "border-border-subtle text-text-secondary"
              : "border-state-warning/40 bg-state-warning/5 text-state-warning"
          }`}
          data-testid={`demand-public-state-${r.id}`}
          data-public-state={publicState.state}
        >
          {labels.publicState[publicState.state]}
          {publicState.state !== "unconfirmed_public" &&
          publicState.state !== "not_published" &&
          publicState.reasons.length > 0
            ? `: ${publicState.reasons
                .map((code) => labels.publicReason?.[code])
                .filter(Boolean)
                .join(", ")}`
            : null}
        </p>
      ) : null}
      {/* PRINCIPLE C: nothing is public until the company chooses, per need.
          The door re-checks who may choose; withdrawal is one click. */}
      {publicState && labels.publication && r.status === "submitted" ? (
        <NeedPublicationToggle
          requestId={r.id}
          published={publicState.state !== "not_published"}
          labels={labels.publication}
        />
      ) : null}
      {/* THE ONE LIFECYCLE CONTRACT on the row itself: whether workers can
          find it, and complete / remove from market / publish again /
          discard — the same words as every other own need or offer. */}
      {OWNER_LIFECYCLE_STATUSES.has(r.status) ? (
        <DemandEntryLifecycle
          locale={locale}
          requestId={r.id}
          status={r.status}
          closedOutcome={r.closedOutcome ?? null}
          showVisibility={r.direction === "demand"}
          gateMet={gateMet}
          ownedByCaller={r.ownedByCaller !== false}
        />
      ) : null}
      {/* The need as capacity (work-world CapacityBand): how many positions,
          how many have raised their hand. A demand is people × a shape, not a
          headline — and only when the need declares a size, because inventing
          a total would be worse than showing none. Interest count is response,
          never a claim that anyone is committed. */}
      {r.teamSize && r.teamSize > 0 ? (
        // A list row carries the band at 32 px, not its 56 px card height (the
        // band itself is frozen with the landing; the row sizes it).
        <div data-testid="demand-readback-capacity" className="[&>span]:h-8">
          <CapacityBand
            filled={waiting?.count ?? 0}
            total={r.teamSize}
            leftLabel={labels.capacityNeeded(r.teamSize)}
            rightLabel={labels.capacityInterested(waiting?.count ?? 0)}
          />
        </div>
      ) : null}
      {/* Somebody raised their hand on THIS demand and is still waiting.
          Without this the row looked identical whether five people had applied
          or nobody had, and the only surface that knew was a page the employer
          had to open unprompted. */}
      {waiting ? (
        <p
          className="inline-flex w-fit items-center gap-2 rounded-sm border border-state-warning/50 bg-state-warning/10 px-2 py-1 text-xs font-medium text-state-warning"
          data-testid="demand-readback-interest-waiting"
          data-count={waiting.count}
        >
          {waiting.label}
        </p>
      ) : null}
      {/* PR10: every demand row deep-links its OWN scouting view — matched
          workers, interest signals, acknowledgement and the confirm/close
          lifecycle controls. Real route, no new page. */}
      {/* NEXT DEMAND (2026-09-19): a past ask as the starting point for a new
          one. Structure only — the old row keeps every execution fact. */}
      {/* A new need started from a past one is a need door too (activation
          audit 2026-10-26 §2): the same event and a surface of its own. Its
          label stays "repeat" — it names a different start, not a second
          wording of "describe a need". */}
      <div className="flex flex-wrap items-center justify-between gap-x-3">
      {scoutable ? (
        <Link
          href={`/${locale}/dashboard/company/scouting?request=${r.id}`}
          className={
            waiting
              ? "inline-flex w-fit items-center gap-1 text-xs font-semibold text-brand-blue underline underline-offset-2 transition-colors hover:text-brand-champagne"
              : "inline-flex w-fit items-center gap-1 text-xs font-medium text-brand-blue transition-colors hover:text-brand-champagne"
          }
          data-testid="demand-readback-scout-link"
        >
          {labels.scoutLink} →
        </Link>
      ) : null}
      {/* ONE fold for everything that is not the row's next step (responsive
          pass 2026-11-22): 18 needs were 7,500 px at 390 px, about 400 px each,
          because the details, the estimate, the location capture and the
          repeat link all stood open on every row. Closed, it sits beside the
          matches link; open, it takes the row. */}
      {detailRows.length > 0 || estimate || scoutable ? (
        <details className="group open:basis-full" data-testid="demand-readback-more">
          <summary className="flex min-h-11 cursor-pointer select-none items-center font-mono text-meta uppercase tracking-label text-text-muted hover:text-text-secondary">
            {labels.detailsLabel}
          </summary>
          <div className="mt-2 flex flex-col gap-3">
            {detailRows.length > 0 ? (
              <dl
                className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs"
                data-testid="demand-readback-details"
              >
                {detailRows.map(([label, value]) => (
                  <DetailRow key={label} label={label} value={value} />
                ))}
              </dl>
            ) : null}
            {estimate && (
              <div data-testid="demand-readback-estimate">
                <EstimateSummary
                  result={estimate.result}
                  assumptions={estimate.assumptions}
                  missingInfo={estimate.missingInfo}
                  compact
                />
              </div>
            )}
            {/* Signal-only location capture for THIS demand (#423 table). Writes
                country/city/label/address with no coordinates — a map point only
                appears once coordinates are confirmed. Demand only: the capture
                writes to the demand-location table, which has no supply meaning. */}
            {scoutable ? <DemandLocationCapture requestId={r.id} /> : null}
            {scoutable && r.status !== "draft" ? (
              <TrackedLink
                event={FUNNEL_EVENTS.companyDemandActionClicked}
                eventMetadata={{ surface: "company_needs_repeat", role_context: "company" }}
                href={`/${locale}/dashboard/company/needs?repeat=${r.id}#demand-intake`}
                className="inline-flex w-fit items-center gap-1 text-xs font-medium text-text-secondary transition-colors hover:text-brand-blue"
                data-testid="demand-readback-repeat-link"
              >
                ↻ {labels.repeatLink}
              </TrackedLink>
            ) : null}
          </div>
        </details>
      ) : null}
      </div>
    </li>
  );
}

export function DemandRequestsReadback({
  result,
  labels,
  pendingInterest,
  locale,
  companyVerificationStatus = null,
  publicStates,
}: {
  result: CustomerRequestsListResult;
  /** Owner decision V-1: requestId → the need's state under the one rule.
   *  Absent → rows use the company-level verification gate as before. */
  publicStates?: ReadonlyMap<string, NeedPublicStateEntry>;
  labels: DemandRequestsReadbackLabels;
  /** The company's verification status, read through the demand adapter's
   *  `demandReachesWorkers`. Absent → a row never claims a
   *  visibility it cannot prove. Display only — never a gate on the flow. */
  companyVerificationStatus?: string | null;
  /** requestId → how many people are still waiting, with the localized line.
   *  Absent entry = nobody waiting; the row renders exactly as before. */
  pendingInterest?: ReadonlyMap<string, { count: number; label: string }>;
  locale: string;
}) {
  // needs-migration / error → render nothing (graceful; on prod the
  // 0028 migration is applied so this resolves to a real list).
  if (result.kind !== "ok") return null;
  const workersSeeNeeds = demandReachesWorkers(companyVerificationStatus);

  // The row's own direction decides its section — nothing here re-derives it
  // from a title or a kind string. A row that is neither direction belongs to
  // neither section; the company room's kind scope is asserted to contain only
  // classified kinds by `lib/guards/market-direction-surfaces.test.ts`, so an
  // unclassified row cannot silently vanish without failing a guard first.
  const needs = result.rows.filter((r) => r.direction === "demand");
  const offers = result.rows.filter((r) => r.direction === "supply");

  return (
    <>
      <Card compact>
      <section
        aria-labelledby="demand-readback-title"
        data-testid="demand-requests-readback"
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-1">
          <h2
            id="demand-readback-title"
            className="font-display text-base font-semibold text-text-primary"
          >
            {labels.heading}
          </h2>
          <p
            className="rounded-md border border-state-warning/30 bg-state-warning/5 px-3 py-2 text-meta leading-relaxed text-text-secondary"
            data-testid="demand-readback-worker-visibility-note"
          >
            {labels.workerVisibilityNote}
          </p>
        </div>

        {needs.length === 0 ? (
          <p className="text-sm text-text-muted">{labels.empty}</p>
        ) : (
          <FoldedRows
            rows={needs}
            showAll={labels.showAll}
            testId="demand-readback-rest"
            render={(r) => (
              <RequestRow
                key={r.id}
                r={r}
                labels={labels}
                locale={locale}
                pendingInterest={pendingInterest}
                scoutable
                gateMet={
                  workersSeeNeeds || publicStates?.get(r.id)?.state === "unconfirmed_public"
                }
                publicState={workersSeeNeeds ? null : (publicStates?.get(r.id) ?? null)}
              />
            )}
          />
        )}
      </section>
      </Card>

      {/* THE OTHER DIRECTION. Rendered only when this organisation has actually
          offered capacity — an empty supply section would be noise for every
          employer who never offers any. The note states the honest gap: the
          offer is stored and readable here, and employer-facing discovery of
          it is not live yet. `#agency-offers` is the address the company
          home's "what you offer" block links to (COMPANY_OFFERS_HREF). */}
      {offers.length > 0 && (
        <Card compact>
        <section
          id="agency-offers"
          aria-labelledby="supply-readback-title"
          data-testid="supply-offers-readback"
          className="flex scroll-mt-20 flex-col gap-3"
        >
          <div className="flex flex-col gap-1">
            <h2
              id="supply-readback-title"
              className="font-display text-base font-semibold text-text-primary"
            >
              {labels.supplyHeading}
            </h2>
            <p
              className="rounded-md border border-state-warning/30 bg-state-warning/5 px-3 py-2 text-meta leading-relaxed text-text-secondary"
              data-testid="supply-readback-note"
            >
              {labels.supplyNote}
            </p>
          </div>
          <FoldedRows
            rows={offers}
            showAll={labels.showAll}
            testId="supply-readback-rest"
            render={(r) => (
              <RequestRow
                key={r.id}
                r={r}
                labels={labels}
                locale={locale}
                scoutable={false}
                gateMet={false}
              />
            )}
          />
        </section>
        </Card>
      )}
    </>
  );
}
