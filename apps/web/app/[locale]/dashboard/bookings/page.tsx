import { setRequestLocale, getTranslations } from "next-intl/server";
import { CalendarDays, MapPin, MessageSquare, NotebookPen, Store } from "lucide-react";

import {
  getBookingRequestsSeenAt,
  listMyBookings,
  listMyPendingIncomingBookings,
  type BookingRow,
} from "@/lib/booking/booking-actions";
import { bookingNeedHrefs } from "@/lib/booking/booking-need-links";
import { openBookingConversationAction } from "@/lib/booking/booking-conversation";
import { BookingRespondButtons } from "@/components/app/booking-respond-buttons";
import { BookingWithdrawButton } from "@/components/app/booking-withdraw-button";
import { BookingManageControls } from "@/components/app/booking-manage-controls";
import { ProposeBookingButton } from "@/components/app/propose-booking-button";
import { MarkBookingsSeen } from "@/components/app/mark-bookings-seen";
import { MyOfferCandidacies } from "@/components/app/my-offer-candidacies";
import { HomeRetry } from "@/components/app/home/home-retry";
import { Link } from "@/lib/i18n/navigation";
import {
  canProposeAgain,
  canRescheduleProposal,
  ownerResponsesSince,
  reschedulingReopensDecision,
  withDeadlineDisplayState,
  type BookingDisplayState,
  type BookingStatus,
} from "@/lib/booking/booking-state";
import { PremiumActionDeck } from "@/components/ui/premium-action-card";
import { PageTitle } from "@/components/app/premium/page-title";
import { Notice } from "@/components/ui/Notice";
import { CollaborationChecksNote } from "@/components/app/collaboration-checks-note";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { getWorkspaceContext } from "@/lib/company/active-organization";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/bookings", "bookings.title");


/**
 * Bookings (Stage 6) — the worker's incoming proposals (accept/decline) and the
 * company's outgoing proposals. Honest by construction: a proposal is never a
 * confirmed engagement until the WORKER accepts; an overlapping accepted booking
 * is blocked server-side. Degrades to a calm "not available yet" note until the
 * owner applies the booking migration (no error surface, no fake data).
 */

const STATUS_TONE: Record<BookingStatus, string> = {
  proposed: "border-brand-blue/40 bg-brand-blue/5 text-brand-blue",
  accepted: "border-state-success/50 bg-state-success/10 text-state-success",
  declined: "border-ink-500 bg-ink-800/40 text-text-muted",
  withdrawn: "border-ink-500 bg-ink-800/40 text-text-muted",
  expired: "border-ink-500 bg-ink-800/40 text-text-muted",
};

// Derived DISPLAY states (PR 5): a `proposed` row is shown as awaiting or —
// after 14+ unanswered days — honestly stale ("no response yet"). The DB
// truth stays `proposed`; nothing here writes or fakes `expired`.
const DERIVED_TONE: Record<"awaiting_response" | "no_response_stale", string> = {
  awaiting_response: "border-brand-blue/40 bg-brand-blue/5 text-brand-blue",
  no_response_stale: "border-state-amber/40 bg-state-amber/10 text-state-amber",
};

function isDerivedProposedState(
  state: BookingDisplayState,
): state is "awaiting_response" | "no_response_stale" {
  return state === "awaiting_response" || state === "no_response_stale";
}

export default async function BookingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ view?: string; booking?: string | string[] }>;
}) {
  const { locale } = await params;
  const { view, booking } = (await searchParams) ?? {};
  const single = booking !== undefined;
  const bookingId = Array.isArray(booking) ? "" : booking;
  const incomingOnly = !single && view === "incoming-pending";
  const responsesOnly = !single && view === "responses";
  const focused = single || incomingOnly || responsesOnly;
  setRequestLocale(locale);
  const t = await getTranslations("bookings");
  const tNotice = focused ? await getTranslations("auth.notifications.types") : null;
  // The rebook form is the SAME propose form the scouting surface renders —
  // its field/submit labels are reused verbatim from `scouting.booking` (one
  // flow, one wording) instead of duplicating seven keys per locale.
  const tProposeForm = await getTranslations("scouting.booking");
  // The "read again" wording is the home regions' own (one retry, one wording).
  const tRetry = await getTranslations("homeRegions");
  const [result, workspace, watermark] = await Promise.all([
    incomingOnly ? listMyPendingIncomingBookings() : listMyBookings(bookingId),
    focused ? null : getWorkspaceContext().catch(() => null),
    single || incomingOnly ? null : getBookingRequestsSeenAt(),
  ]);
  // Only an organization proposes bookings. A person with no organization
  // has never sent one and cannot, so "Offers you sent — workers you offered
  // work to" is an employer's section on a worker's page (design audit
  // 2026-11-22). It stays whenever there is something in it, and whenever
  // the memberships could not be read in full (UNKNOWN is not "no").
  const mayHaveSent =
    workspace === null ||
    workspace.membershipsComplete === false ||
    workspace.workspaces.some((w) => w.kind === "organization");
  // One consistent "now" for the whole render — the derived display states
  // (awaiting / stale) are computed against it, read-only.
  const nowIso = new Date().toISOString();
  if (single && result.kind === "ok" && !result.incoming.length && !result.outgoing.length) {
    const tUnavailable = await getTranslations("auth.notifications");
    return <Notice title={<h1>{t("title")}</h1>} destination={{ href: "/dashboard/bookings", label: tUnavailable("openMyBookings") }}>
      {tUnavailable("recordUnavailable")}
    </Notice>;
  }

  // A title that cannot be resolved stays plain words; it never costs the list.
  const needHrefs = result.kind === "ok" ? await bookingNeedHrefs(result).catch(() => new Map<string, string>()) : new Map<string, string>();

  return (
    <div className="flex flex-col gap-6" data-testid="bookings-page">
      {/* The existing receipt advances to the current time across all
          bookings. Only the full register opens that read boundary. */}
      {!focused && result.kind === "ok" && watermark && watermark.kind !== "unavailable" && <MarkBookingsSeen />}
      <header className="flex flex-col gap-1">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("eyebrow")}
        </p>
        <PageTitle>{t("title")}</PageTitle>
        <p className="text-sm text-text-secondary">{t("intro")}</p>
      </header>
      {/* Where an agency proposed this person (no name) — their notice and
          their own "do not propose me". Nothing renders when there is none. */}
      <MyOfferCandidacies />
      {/* Mutual, neutral pre-agreement recommendation — advice to both
          parties, never a gate (decision 0021 extension, 2026-10-24). */}
      {!focused && <CollaborationChecksNote context={{ dealKind: "work_engagement" }} testId="bookings-collaboration-checks" />}

      {/* Planning hub connections (§8.3): a booking is one part of the plan —
          surface the real, existing surfaces it links to (Marketplace orders,
          Map, Diary) so this is the canonical planning surface, not an isolated
          list. Navigation only; each destination renders its own honest state. */}
      {!focused && <PlanningConnections t={t} />}

      {result.kind === "not-authed" ? (
        <p className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted">
          {t("notAuthed")}
        </p>
      ) : result.kind === "needs-migration" ? (
        <p
          className="rounded-md border border-brand-blue/30 bg-brand-blue/5 px-3 py-2 text-sm text-text-secondary"
          data-testid="bookings-unavailable"
        >
          {t("unavailable")}
        </p>
      ) : result.kind === "read-failed" || (responsesOnly && watermark?.kind === "unavailable") ? (
        // UNKNOWN is not ZERO: a failed read is named and can be retried —
        // never rendered as "no proposals yet" (row 5.13 follow-up).
        <div
          className="flex flex-col gap-2 rounded-md border border-state-warning/40 bg-state-warning/5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
          role="status"
        >
          <p className="text-sm text-text-secondary" data-testid="bookings-read-failed">
            {t("readFailed")}
          </p>
          <HomeRetry
            label={tRetry("retry")}
            pendingLabel={tRetry("retrying")}
            testid="bookings-read-failed-retry"
          />
        </div>
      ) : (
        <>
          {!responsesOnly && (!single || result.incoming.length > 0) && <Section
            title={incomingOnly && tNotice ? tNotice("pending_bookings") : t("incoming.title")}
            help={t("incoming.help")}
            empty={incomingOnly ? "0" : t("incoming.empty")}
            rows={result.incoming}
            t={t}
            direction="incoming"
            nowIso={nowIso}
            needHrefs={needHrefs}
            renderActions={(row) =>
              row.status === "proposed" ? (
                <BookingRespondButtons
                  locale={locale}
                  bookingId={row.id}
                  startDate={row.startDate}
                  labels={{
                    accept: t("actions.accept"),
                    decline: t("actions.decline"),
                    accepted: t("actions.accepted"),
                    declined: t("actions.declined"),
                    conflict: t("actions.conflict"),
                    error: t("actions.error"),
                    unavailable: t("unavailable"),
                  }}
                />
              ) : row.status === "accepted" ? (
                // Accepted is a beginning, not a terminal status (lifecycle
                // v1): the worker's next step is the conversation with the
                // proposing company (grant re-verified server-side) plus the
                // planning agenda where the booked dates live.
                <div className="flex flex-wrap items-center gap-2">
                  <BookingMessageCta
                    bookingId={row.id}
                    locale={locale}
                    label={t("actions.message")}
                    testid="booking-incoming-message-cta"
                  />
                  <PlanningLink label={t("actions.planning")} startDate={row.startDate} />
                </div>
              ) : null
            }
          />}
          {responsesOnly && (
            <Link
              href="/dashboard/bookings#booking-outgoing"
              data-testid="booking-responses-open-register"
              className="inline-flex min-h-11 w-fit items-center rounded-md border border-ink-500 px-3 text-sm text-text-secondary hover:bg-ink-700"
            >
              {t("outgoing.title")}
            </Link>
          )}
          {!incomingOnly && (responsesOnly ? watermark?.kind === "seen" : result.outgoing.length > 0 || (!single && mayHaveSent)) ? (
          <Section
            title={responsesOnly && tNotice ? tNotice("booking_responses") : t("outgoing.title")}
            help={t("outgoing.help")}
            empty={responsesOnly ? "0" : t("outgoing.empty")}
            rows={responsesOnly && watermark?.kind === "seen" ? ownerResponsesSince(result.outgoing.filter((r) => r.isOwner), watermark.seenAt) : result.outgoing}
            t={t}
            direction="outgoing"
            nowIso={nowIso}
            needHrefs={needHrefs}
            renderManage={(row) =>
              row.isOwner && canRescheduleProposal(row.status) ? (
                // Owner lifecycle controls (P2-PR6): change dates / set a
                // respond-by date. On an ACCEPTED booking a date change
                // reopens the worker's decision — it never stays accepted.
                <BookingManageControls
                  locale={locale}
                  bookingId={row.id}
                  reopensDecision={reschedulingReopensDecision(row.status)}
                  startDate={row.startDate}
                  expectedEndDate={row.expectedEndDate}
                  responseDeadlineDate={row.responseDeadlineDate}
                />
              ) : null
            }
            renderActions={(row) =>
              !row.isOwner ? null : row.status === "proposed" ? (
                // The withdraw RPC existed with no UI — a proposer had no way
                // out of a wrong proposal (lifecycle v1).
                <BookingWithdrawButton
                  locale={locale}
                  bookingId={row.id}
                  labels={{
                    withdraw: t("actions.withdraw"),
                    withdrawn: t("status.withdrawn"),
                    error: t("actions.error"),
                    unavailable: t("unavailable"),
                  }}
                />
              ) : row.status === "accepted" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <BookingMessageCta
                    bookingId={row.id}
                    locale={locale}
                    label={t("actions.message")}
                    testid="booking-outgoing-message-cta"
                  />
                  <PlanningLink label={t("actions.planning")} startDate={row.startDate} />
                </div>
              ) : canProposeAgain(row.status) || row.status === "declined" ? (
                // Withdrawn by the company itself (repeat actions, PR 6b): it
                // may propose again with new dates — the existing propose flow
                // pre-scoped to the same request + worker, under the same
                // reach and open-need checks. Declined by the worker: the
                // worker's answer stands (20261021095200); the next step is
                // another worker.
                <div className="flex flex-wrap items-center gap-2">
                  {canProposeAgain(row.status) && row.requestId ? (
                    <ProposeBookingButton
                      locale={locale}
                      requestId={row.requestId}
                      workerId={row.workerId}
                      agencyBookingId={row.workerId ? null : row.id}
                      countryCode={row.locationCountry}
                      variant="rebook"
                      labels={{
                        open: t("actions.proposeAgain"),
                        startDate: tProposeForm("startDate"),
                        note: tProposeForm("note"),
                        send: tProposeForm("send"),
                        sending: tProposeForm("sending"),
                        sent: tProposeForm("sent"),
                        unavailable: tProposeForm("unavailable"),
                        notEntitled: tProposeForm("notEntitled"),
                        error: tProposeForm("error"),
                        cancel: tProposeForm("cancel"),
                      }}
                    />
                  ) : null}
                  {row.status === "declined" ? (
                    // A declined proposal ends THIS booking, not the company's
                    // search — the honest next action is finding another worker.
                    <Link
                      href="/dashboard/company/scouting"
                      data-testid="booking-declined-next-action"
                      className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-3 text-xs font-medium text-text-secondary hover:bg-ink-700"
                    >
                      {t("actions.findAnother")}
                    </Link>
                  ) : null}
                </div>
              ) : null
            }
          />
          ) : null}
        </>
      )}
    </div>
  );
}

/** Next step for an ACCEPTED booking — opens (or reopens) the company↔worker
 *  conversation. The granting fact (accepted + participant) is re-verified
 *  server-side by the action; the row exposes no counterpart profile id. */
function BookingMessageCta({
  bookingId,
  locale,
  label,
  testid,
}: {
  bookingId: string;
  locale: string;
  label: string;
  testid: string;
}) {
  return (
    <form action={openBookingConversationAction}>
      <input type="hidden" name="bookingId" value={bookingId} />
      <input type="hidden" name="locale" value={locale} />
      <button
        type="submit"
        data-testid={testid}
        className="inline-flex min-h-11 items-center gap-1 rounded-md border border-brand-blue/40 px-3 py-1.5 text-xs text-brand-blue transition-colors hover:border-brand-blue"
      >
        <MessageSquare className="h-3 w-3" /> {label}
      </button>
    </form>
  );
}

/** The calendar on the booking's first day. */
function bookingDayHref(startDate: string | null): string {
  return startDate
    ? `/dashboard/planning?view=day&date=${startDate.slice(0, 10)}`
    : "/dashboard/planning";
}

/** Accepted booking → the planning agenda where its dates actually render
 *  (control room PR E). Navigation only — no fake calendar entry is created. */
function PlanningLink({ label, startDate }: { label: string; startDate: string | null }) {
  return (
    <Link
      href={bookingDayHref(startDate) as "/dashboard"}
      data-testid="booking-accepted-planning-link"
      className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-3 text-xs font-medium text-text-secondary hover:bg-ink-700"
    >
      {label}
    </Link>
  );
}

/** Compact, mobile-first bridge to the surfaces a plan connects to. Reuses
 *  existing canonical routes — no duplicate planning page, no fake entries. */
function PlanningConnections({
  t,
}: {
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  const links = [
    {
      // Control room PR E: the unified planning agenda shows this booking
      // in date context together with project bands and task deadlines.
      key: "planning",
      icon: CalendarDays,
      href: "/dashboard/planning",
      label: t("connections.planning"),
      note: t("connections.planningNote"),
    },
    {
      key: "marketplace",
      icon: Store,
      href: "/dashboard/service-requests",
      label: t("connections.marketplace"),
      note: t("connections.marketplaceNote"),
    },
    {
      key: "map",
      icon: MapPin,
      href: "/dashboard/market-map",
      label: t("connections.map"),
      note: t("connections.mapNote"),
    },
    {
      key: "diary",
      icon: NotebookPen,
      href: "/dashboard/journal",
      label: t("connections.diary"),
      note: t("connections.diaryNote"),
    },
  ];
  return (
    <section
      className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/30 p-4"
      data-testid="bookings-connections"
    >
      <span className="font-mono text-meta uppercase tracking-label text-text-muted">
        {t("connections.title")}
      </span>
      <p className="text-xs text-text-secondary">{t("connections.intro")}</p>
      {/* The ONE action-choice tile (owner 2026-11-03: no second card system). */}
      <PremiumActionDeck
        ariaLabel={t("connections.title")}
        layout="list"
        items={links.map((l) => ({
          key: l.key,
          href: l.href,
          icon: l.icon,
          label: l.label,
          hint: l.note,
          hintAlways: true,
          testId: `bookings-connection-${l.key}`,
        }))}
      />
    </section>
  );
}

function Section({
  title,
  help,
  empty,
  rows,
  t,
  direction,
  nowIso,
  needHrefs,
  renderActions,
  renderManage,
}: {
  title: string;
  help: string;
  empty: string;
  rows: BookingRow[];
  t: Awaited<ReturnType<typeof getTranslations>>;
  /** incoming = the worker decides; outgoing = the company proposed. */
  direction: "incoming" | "outgoing";
  nowIso: string;
  /** Booking id → the need it was proposed for, when this viewer may open it. */
  needHrefs: ReadonlyMap<string, string>;
  renderActions: (row: BookingRow) => React.ReactNode;
  /** Optional secondary lifecycle controls rendered full-width under the
   *  row (owner-side reschedule/deadline, P2-PR6 — outgoing list only). */
  renderManage?: (row: BookingRow) => React.ReactNode;
}) {
  return (
    <section id={direction === "outgoing" ? "booking-outgoing" : undefined} className="flex scroll-mt-20 flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="font-display text-lg font-semibold text-text-primary">{title}</h2>
        <p className="text-xs text-text-secondary">{help}</p>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted">
          {empty}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => {
            // Display-only derivation: `proposed` renders as awaiting or —
            // after 14+ unanswered days OR past an owner-set respond-by date
            // — honestly stale. Actions stay keyed off the DB status (a
            // stale proposal is still open to act on).
            const display = withDeadlineDisplayState(
              {
                status: row.status,
                createdAt: row.createdAt,
                responseDeadlineDate: row.responseDeadlineDate,
              },
              nowIso,
            );
            const manage = renderManage?.(row);
            const needHref = needHrefs.get(row.id);
            const role = row.roleText?.trim() ? row.roleText : t("noRole");
            return (
              <li
                key={row.id}
                className="card-border flex flex-col gap-3 overflow-hidden p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
                data-testid={`booking-${row.id}`}
                data-status={row.status}
                data-direction={direction}
                data-display-state={display}
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  {/* WHAT: the proposed role; WHEN: start (+ expected end) and
                      country. WHO: on an incoming proposal, the proposing
                      organization's public name (owner decision 2026-09-28) —
                      never an id or contact detail. */}
                  <span className="text-sm font-medium text-text-primary">
                    {needHref ? (
                      <Link
                        href={needHref as "/dashboard"}
                        className="inline-flex min-h-11 items-center rounded-control underline-offset-4 transition-colors hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                        data-testid="booking-role-need"
                        prefetch={false}
                      >
                        {role}
                      </Link>
                    ) : (
                      role
                    )}
                  </span>
                  {!row.isOwner && row.proposerName ? (
                    <span className="text-xs text-text-secondary" data-testid="booking-proposer">
                      {t("proposedBy", { name: row.proposerName })}
                    </span>
                  ) : null}
                  {!row.isOwner && row.ledByOther ? (
                    <span className="text-xs text-state-warning" data-testid="booking-led-by-other">
                      {row.ledByOther === "unknown"
                        ? t("ledByOtherUnknown")
                        : t("ledByOther", { agency: row.ledByOther.agencyName })}
                    </span>
                  ) : null}
                  {!row.isOwner && row.changedFrom ? (
                    <span className="text-xs text-state-warning" data-testid="booking-terms-changed">
                      {t("termsChanged", {
                        previous: row.changedFrom.expectedEndDate
                          ? `${row.changedFrom.startDate ?? "—"} – ${row.changedFrom.expectedEndDate}`
                          : (row.changedFrom.startDate ?? "—"),
                      })}
                    </span>
                  ) : null}
                  {/* Open and accepted bookings stand in the calendar. */}
                  {((when) =>
                    row.startDate && (row.status === "proposed" || row.status === "accepted") ? (
                      <Link
                        href={bookingDayHref(row.startDate) as "/dashboard"}
                        className="inline-flex min-h-11 w-fit items-center rounded-control text-xs text-text-secondary underline-offset-4 transition-colors hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                        data-testid="booking-dates-calendar"
                      >
                        {when}
                      </Link>
                    ) : (
                      <span className="text-xs text-text-secondary">{when}</span>
                    ))(
                    [
                      row.startDate ? t("startsOn", { date: row.startDate }) : t("noDate"),
                      row.expectedEndDate ? t("endsOn", { date: row.expectedEndDate }) : null,
                      row.locationCountry,
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  )}
                  {row.note ? (
                    <span className="truncate text-xs text-text-muted">{row.note}</span>
                  ) : null}
                  {/* Respond-by date (lifecycle v2, read-tolerant): rendered
                      ONLY when the column is applied AND set — never a fake
                      countdown, never an auto-close promise. */}
                  {row.responseDeadlineDate ? (
                    <span
                      className="inline-flex w-fit items-center rounded-sm border border-ink-500 bg-ink-800/40 px-1.5 py-0.5 font-mono text-meta uppercase tracking-label text-text-secondary"
                      data-testid="booking-deadline-chip"
                    >
                      {t("deadline.respondBy", { date: row.responseDeadlineDate })}
                    </span>
                  ) : null}
                  {/* WHAT HAPPENS NEXT: one honest line per direction × state. */}
                  <span
                    className="text-xs text-text-muted"
                    data-testid="booking-next-step"
                  >
                    {t(`next.${direction}.${display}` as never)}
                  </span>
                </div>
                {/* Mobile-first actions (P2-PR6): the decision buttons stack
                    full-width on phones (unmissable 44px targets, no sideways
                    scrolling) and sit inline on wider screens. */}
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3">
                  <span
                    className={`self-start rounded-sm border px-2 py-0.5 font-mono text-meta uppercase tracking-label sm:self-center ${
                      isDerivedProposedState(display)
                        ? DERIVED_TONE[display]
                        : STATUS_TONE[row.status]
                    }`}
                    data-testid="booking-display-chip"
                  >
                    {isDerivedProposedState(display)
                      ? t(`displayState.${display}` as never)
                      : t(`status.${row.status}` as never)}
                  </span>
                  {renderActions(row)}
                </div>
                {manage ? <div className="w-full">{manage}</div> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
