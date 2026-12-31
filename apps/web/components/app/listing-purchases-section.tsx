"use client";

import { useId, useRef, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { MessageSquare } from "lucide-react";

import { countryReadback } from "@/components/app/country-select";
import { FoldedRows, FOLDED_ROWS_VISIBLE } from "@/components/app/folded-rows";
import { foldText } from "@/lib/structuring/normalize";
import { StatusChip, type StatusChipVariant } from "@/components/app/status-chip";
import { InlineConfirm } from "@/components/ui/InlineConfirm";
import { setListingRentalPersonAction, transitionListingPurchaseAction } from "@/lib/marketplace/listing-purchases";
import { openListingPurchaseConversationAction } from "@/lib/marketplace/listing-purchase-conversation";
import {
  PURCHASE_LIMITS,
  availablePurchaseActions,
  sellerNoteFields,
  canNameRentalPeople,
  rentalPeopleOnDay,
  rentalResidentAfterRead,
  rentalChangeDays,
  canOpenPurchaseConversation,
  purchaseMessageKey,
  rentalPersonMessageKey,
  type ListingPurchaseListResult,
  type ListingPurchaseRow,
  type ListingRental,
  type PurchaseAction,
  type PurchaseSide,
} from "@/lib/marketplace/listing-purchase-model";
import { addIsoDays } from "@/lib/timesheets/timesheets-model";
import type { ProjectRentalScope } from "@/lib/marketplace/listing-purchases-read";
import type { RentalAssignmentRow } from "@/lib/marketplace/listing-purchase-model";
import { formatUtcDate } from "@/lib/time/display";

/** Requests on marketplace listings (registry 6.13 purchases with the delivery
 *  fields 6.14, 6.25 rentals): what I asked for, and what others asked of me.
 *  Its own tab. */

type PersonOption = { readonly workerId: string; readonly name: string | null };

const inputCls =
  "w-full min-w-0 rounded-md border border-ink-500 bg-ink-800 px-3 py-2 text-sm text-text-primary outline-none focus:border-brand-blue";
const primaryCls =
  "inline-flex min-h-11 items-center rounded-md border border-brand-blue bg-brand-blue px-3 py-2 text-sm font-semibold text-text-on-brand transition-colors hover:bg-brand-champagne disabled:opacity-60";
const quietCls =
  "inline-flex min-h-11 items-center rounded-md border border-ink-500 px-3 py-2 text-sm text-text-secondary transition-colors hover:border-text-secondary disabled:opacity-60";

function formatAmount(amount: number, currency: string | null, locale: string): string {
  try {
    return currency
      ? new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount)
      : new Intl.NumberFormat(locale).format(amount);
  } catch {
    return `${amount} ${currency ?? ""}`.trim();
  }
}

/** "Attention" only while this side has something to do. */
function chipVariant(row: ListingPurchaseRow): StatusChipVariant {
  if (!row.mayAct && row.status !== "fulfilled") return "neutral";
  if (row.status === "fulfilled") return "success";
  if (row.status === "requested") return row.side === "seller" ? "attention" : "waiting";
  if (row.status === "accepted") return row.handedOverByMe ? "waiting" : "attention";
  return "neutral";
}

export function ListingPurchasesSection({
  result,
  people = [],
  rosterIncomplete = false,
  locale,
}: {
  result: ListingPurchaseListResult;
  /** The active organization's own people, for the places it rents. */
  people?: readonly PersonOption[];
  rosterIncomplete?: boolean;
  locale: string;
}) {
  const t = useTranslations("listingPurchases");
  if (result.kind !== "ok") {
    return (
      <p
        role="status"
        data-testid="listing-purchases-unavailable"
        className="rounded-md border border-state-warning/40 bg-state-warning/5 p-3 text-sm text-state-warning"
      >
        {t("unavailable")}
      </p>
    );
  }
  if (result.buying.length === 0 && result.selling.length === 0) {
    return (
      <p className="rounded-md border border-ink-500 bg-ink-800/40 p-3 text-sm text-text-muted" data-testid="listing-purchases-empty">
        {t("empty")}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-5" data-testid="listing-purchases-section">
      <PurchaseList title={t("sellingTitle")} rows={result.selling} testId="listing-purchases-selling" people={people} locale={locale} />
      <PurchaseList rosterIncomplete={rosterIncomplete} title={t("buyingTitle")} rows={result.buying} testId="listing-purchases-buying" people={people} locale={locale} />
    </div>
  );
}

function PurchaseList({
  title,
  rows,
  testId,
  people,
  rosterIncomplete = false,
  locale,
}: {
  title: string;
  rows: readonly ListingPurchaseRow[];
  testId: string;
  rosterIncomplete?: boolean;
  people: readonly PersonOption[];
  locale: string;
}) {
  const tDisclosure = useTranslations("common.disclosure");
  // A return is still "fulfilled", but moves below running rentals. Remember
  // the exact purchase here: crossing the fold remounts its card.
  const [returned, setReturned] = useState<Pick<ListingPurchaseRow, "id" | "actingOrganizationId"> | null>(null);
  function revealReturn(notice: HTMLParagraphElement | null) {
    if (!notice) return;
    setReturned(null);
    const fold = notice.closest("details");
    if (fold) fold.open = true;
    // The confirm button is gone. Don't steal focus if the person moved on.
    if (document.activeElement === document.body) notice.focus();
  }
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" data-testid={testId}>
      <h2 className="font-display text-lg font-semibold text-text-primary">{title}</h2>
      <FoldedRows
        rows={rows}
        testId={`${testId}-more`}
        showAll={(count) => tDisclosure("showAll", { count })}
        render={(row) => (
          <PurchaseCard
            key={row.id}
            rosterIncomplete={rosterIncomplete}
            row={row}
            people={people}
            locale={locale}
            onRentalEnd={() => setReturned({ id: row.id, actingOrganizationId: row.actingOrganizationId })}
            returnNotice={returned?.id === row.id && returned.actingOrganizationId === row.actingOrganizationId ? revealReturn : undefined}
          />
        )}
      />
    </section>
  );
}

function PurchaseCard({
  onRentalEnd,
  returnNotice,
  row,
  rosterIncomplete,
  people,
  locale,
}: {
  onRentalEnd: () => void;
  returnNotice?: (notice: HTMLParagraphElement | null) => void;
  row: ListingPurchaseRow;
  rosterIncomplete: boolean;
  people: readonly PersonOption[];
  locale: string;
}) {
  const t = useTranslations("listingPurchases");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [error, setError] = useState<string | null>(null);
  const actions = availablePurchaseActions(row);
  const { rental } = row;
  const answering = actions.some((action) => sellerNoteFields(row, action).answer);
  const delivering = actions.some((action) => sellerNoteFields(row, action).carrier);

  function act(action: PurchaseAction) {
    setError(null);
    startTransition(async () => {
      const fields = sellerNoteFields(row, action);
      const res = await transitionListingPurchaseAction(row.id, action, {
        ...(fields.answer ? { note } : {}),
        ...(fields.carrier ? { carrierNote: carrier } : {}),
      }, row.actingOrganizationId);
      if (res.kind !== "ok") setError(t(purchaseMessageKey(res)));
      else {
        if (action === "end_rental") onRentalEnd();
        setNote("");
        setCarrier("");
      }
      // A refusal means the purchase moved on elsewhere: show where it is now.
      if (res.kind === "ok" || res.kind === "refused") router.refresh();
    });
  }

  // Whose mark is shown as a statement: on an open purchase the other side's
  // (my own reads "waiting for the other side"), on a cancelled one whoever made it.
  const other: PurchaseSide = row.side === "seller" ? "buyer" : "seller";
  const markedBy: PurchaseSide[] = [];
  if (row.handedOverByMe && (row.status === "cancelled" || (row.status === "accepted" && !row.mayAct))) markedBy.push(row.side);
  if (row.handedOverByOther && (row.status === "cancelled" || row.status === "accepted")) markedBy.push(other);

  const price =
    row.priceAmount != null ? formatAmount(row.priceAmount, row.currency, locale) : row.priceText;
  const facts: [string, string][] = [
    [t("quantityLabel"), `${new Intl.NumberFormat(locale).format(row.quantity)}${row.unit ? ` ${row.unit}` : ""}`],
  ];
  const day = (d: string) => formatUtcDate(d, locale) ?? d;
  if (rental) facts.push([t("rental.factPeriod"), `${day(rental.startsOn)} – ${day(rental.endsOn)}`]);
  if (rental?.projectTitle) facts.push([t("rental.projectLabel"), rental.projectTitle]);
  if (row.fulfilmentMethod) facts.push([t("methodLabel"), t(`methods.${row.fulfilmentMethod}`)]);
  const place = [row.deliveryLocationLabel, row.deliveryCountry ? countryReadback(row.deliveryCountry, locale) : null]
    .filter(Boolean)
    .join(", ");
  if (place) facts.push([t("deliveryPlaceLabel"), place]);
  if (row.requestedDate) facts.push([t("requestedDateLabel"), formatUtcDate(row.requestedDate, locale) ?? row.requestedDate]);
  if (price) facts.push([t("factPriceAsShown"), price]);
  facts.push([t("factRequestedOn"), formatUtcDate(row.createdAt, locale) ?? ""]);

  return (
    <li
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-ink-500 bg-surface-1 p-3 [overflow-wrap:anywhere]"
      data-testid="listing-purchase-row"
      data-purchase={row.id}
      data-listing={row.listingId ?? undefined}
      data-status={row.status}
      data-side={row.side}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-medium text-text-primary">{row.listingTitle}</span>
        <StatusChip variant={chipVariant(row)}>{t(`statuses.${row.status}`)}</StatusChip>
        {row.viaOrganization && row.mayAct && (
          <StatusChip variant="neutral">{row.organizationName ?? t("viaOrganization")}</StatusChip>
        )}
      </div>
      <dl className="grid grid-cols-1 gap-1 text-xs text-text-secondary sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="inline text-text-muted">{label}: </dt>
            <dd className="inline">{value}</dd>
          </div>
        ))}
      </dl>
      {row.buyerNote && <p className="text-sm text-text-secondary">{t(rental ? "rental.factRenterNote" : "factBuyerNote", { note: row.buyerNote })}</p>}
      {row.sellerNote && <p className="text-sm text-text-secondary">{t(rental ? "rental.factOwnerNote" : "factSellerNote", { note: row.sellerNote })}</p>}
      {row.carrierNote && <p className="text-sm text-text-secondary">{t("factCarrierNote", { note: row.carrierNote })}</p>}
      {row.status === "accepted" && row.handedOverByMe && row.mayAct && (
        <p className="text-sm text-text-secondary">{t("handedOverByMe")}</p>
      )}
      {/* One side marked it and the other cancelled: both statements stay readable. */}
      {markedBy.map((side) => (
        <p key={side} className="text-sm text-text-secondary" data-testid={`listing-purchase-marked-${side}`}>
          {rental
            ? t(side === "buyer" ? "rental.handedOverByRenter" : "rental.handedOverByOwner")
            : t(side === "buyer" ? "handedOverByBuyer" : "handedOverBySeller")}
        </p>
      ))}
      {row.cancelledBy && (
        <p className="text-xs text-text-muted">
          {rental
            ? t(row.cancelledBy === "buyer" ? "rental.cancelledByRenter" : "rental.cancelledByOwner")
            : t(row.cancelledBy === "buyer" ? "cancelledByBuyer" : "cancelledBySeller")}
        </p>
      )}
      {rental?.endedOn && (
        <p ref={returnNotice} tabIndex={-1} className="text-sm text-text-secondary" data-testid="listing-rental-ended">
          {t(rental.endedBy === "buyer" ? "rental.endedByRenter" : "rental.endedByOwner", { date: day(rental.endedOn) })}
        </p>
      )}
      {rental && (rental.people.length > 0 || (canNameRentalPeople(row) && (people.length > 0 || rosterIncomplete))) && (
        <RentalPeople row={row} rental={rental} scope={{ organizationId: row.actingOrganizationId }} rosterIncomplete={rosterIncomplete} options={people} locale={locale} />
      )}
      {row.listingId === null && <p className="text-xs text-text-muted">{t("listingRemoved")}</p>}
      {!row.mayAct && <p className="text-xs text-text-muted">{t("formerOrganization")}</p>}

      {answering && (
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-secondary">{t(rental ? "rental.ownerNoteLabel" : "sellerNoteLabel")}</span>
          <input
            className={inputCls}
            maxLength={PURCHASE_LIMITS.note}
            value={note}
            data-testid="listing-purchase-seller-note"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      )}
      {delivering && (
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-secondary">{t("carrierNoteLabel")}</span>
          <input
            className={inputCls}
            maxLength={PURCHASE_LIMITS.carrierNote}
            value={carrier}
            data-testid="listing-purchase-carrier"
            onChange={(e) => setCarrier(e.target.value)}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-sm text-state-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {actions.map((a) =>
          a === "accept" ? (
            <button
              key={a}
              type="button"
              disabled={pending}
              onClick={() => act(a)}
              data-testid={`listing-purchase-${a}`}
              className={primaryCls}
            >
              {t(`actions.${a}`)}
            </button>
          ) : (
            <InlineConfirm
              key={a}
              touch
              label={t(`actions.${a}`)}
              question={t(rental && a === "cancel" ? "rental.confirmCancel" : `confirm.${a}`)}
              confirmLabel={t(`actions.${a}`)}
              cancelLabel={t("cancelForm")}
              disabled={pending}
              onConfirm={() => act(a)}
              className={a === "handed_over" ? primaryCls : quietCls}
              testId={`listing-purchase-${a}`}
            />
          ),
        )}
        {row.mayAct && !row.counterpartLeft && canOpenPurchaseConversation(row.status) && (
          <form action={openListingPurchaseConversationAction}>
            <input type="hidden" name="purchaseId" value={row.id} />
            <input type="hidden" name="locale" value={locale} />
            <button type="submit" data-testid="listing-purchase-conversation" className={`${quietCls} gap-1.5`}>
              <MessageSquare aria-hidden className="h-4 w-4" />
              {t("openConversation")}
            </button>
          </form>
        )}
      </div>
    </li>
  );
}

/** Who of the renting organization stays in the place, and on which days. */
export function RentalPeople({
  row,
  rental,
  options,
  rosterIncomplete = false,
  locale,
  scope,
}: {
  row: RentalAssignmentRow;
  scope?: ProjectRentalScope | { organizationId: string | null };
  rosterIncomplete?: boolean;
  rental: ListingRental;
  options: readonly PersonOption[];
  locale: string;
}) {
  const t = useTranslations("listingPurchases");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [worker, setWorker] = useState("");
  const [personQuery, setPersonQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const dateInput = useRef<HTMLInputElement>(null);
  const arrivalInput = useRef<HTMLInputElement>(null);
  const residentPrefix = useId();
  const [selectedDay, setSelectedDay] = useState("");
  const changes = rentalChangeDays(rental);
  const onDay = rentalPeopleOnDay(rental, selectedDay);
  const [partialDate, setPartialDate] = useState(false);
  const filtered = rental.people.length > 0 && (partialDate || selectedDay !== "");
  const invalidDate = filtered && !onDay;
  const displayed = !filtered ? rental.people : onDay ? [...onDay.overnight, ...onDay.departures] : [];
  const [from, setFrom] = useState(rental.startsOn);
  const [to, setTo] = useState(rental.endsOn);
  // Housing reservations exclude the day of departure, including one-night stays.
  const latestArrival = addIsoDays(rental.endsOn, -1) ?? rental.startsOn;
  const earliestExit = addIsoDays(from >= rental.startsOn && from < rental.endsOn ? from : rental.startsOn, 1) ?? rental.endsOn;
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);
  // Only a new server list after an explicit read can unblock an uncertain write.
  const [check, setCheck] = useState<{ workerId: string; before: ListingRental["people"] | null } | null>(null);
  const listed = check && rentalResidentAfterRead(rental.people, check);
  const needsRead = listed === undefined;
  const locked = pending || needsRead;
  const editable = canNameRentalPeople(row) && Boolean(scope?.organizationId);
  // Current residents are already visible for this place. Keep their dates editable even if
  // a roster source is incomplete; the write RPC checks current eligibility again.
  const offered = new Map(options.map(person => [person.workerId, person]));
  for (const resident of rental.people) {
    if (!offered.has(resident.workerId)) offered.set(resident.workerId, resident);
  }
  // A refresh can remove a worker from both the roster and the stay.
  // Never submit an old selection after the native picker has gone blank.
  const selected = offered.get(worker);
  if (worker && !selected) setWorker("");
  const terms = foldText(personQuery).trim().split(/\s+/).filter(Boolean);
  const choices = [...offered.values()];
  const matches = !terms.length ? choices : choices.filter(person => {
    const name = foldText(person.name ?? t("rental.personUnnamed"));
    return terms.every(term => name.includes(term));
  });
  const retained = selected && !matches.includes(selected) ? selected : null;
  const singleMatch = terms.length && matches.length === 1 && matches[0] !== selected ? matches[0] : null;
  const day = (d: string) => formatUtcDate(d, locale) ?? d;

  function selectWorker(workerId: string) {
    setPersonQuery("");
    // Following the shortcut twice should not overwrite a date being edited.
    if (workerId === worker) return;
    const resident = rental.people.find(p => p.workerId === workerId);
    setError(null);
    setCheck(null);
    setWorker(workerId);
    setFrom(resident?.startsOn ?? rental.startsOn);
    setTo(resident?.endsOn ?? rental.endsOn);
  }

  function clearDay() {
    // An incomplete native date can look nonempty while its value is already "".
    if (dateInput.current) dateInput.current.value = "";
    setSelectedDay("");
    setPartialDate(false);
  }

  function set(workerId: string, days: { startsOn: string; endsOn: string } | null) {
    if (!editable || !workerId || !offered.has(workerId) || locked || submitting.current) return;
    submitting.current = true;
    setError(null);
    setCheck(null);
    startTransition(async () => {
      try {
        const answer = await setListingRentalPersonAction(row.id, workerId, days, scope);
        if (answer === "error") {
          setCheck({ workerId, before: null });
          return;
        }
        // Reset only on success, together with the refreshed roster.
        startTransition(() => {
          if (answer === "ok") {
            if (worker === workerId) selectWorker("");
            clearDay();
          } else setError(t(rentalPersonMessageKey(answer)));
          router.refresh();
        });
      } catch (cause) {
        unstable_rethrow(cause);
        setCheck({ workerId, before: null });
      } finally {
        submitting.current = false;
      }
    });
  }

  return (
    <section className="flex flex-col gap-2 border-t border-ink-600 pt-2" data-testid="listing-rental-people" aria-busy={pending}>
      <h3 className="text-sm font-medium text-text-primary">{t("rental.peopleTitle")}</h3>
      {rental.people.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-sm text-text-secondary">
            {t("rental.stayDate")}
            <input
              type="date"
              className={`${inputCls} min-h-11`}
              min={rental.startsOn}
              max={rental.endedOn ?? rental.endsOn}
              value={selectedDay}
              ref={dateInput}
              disabled={pending}
              aria-invalid={invalidDate}
              onInput={(event) => setPartialDate(event.currentTarget.validity.badInput)}
              onChange={(event) => setSelectedDay(event.target.value)}
              data-testid="rental-stay-date"
            />
          </label>
          {filtered && (
            <button
              type="button"
              className={quietCls}
              onClick={clearDay}
              disabled={pending}
              data-testid="rental-all-days"
            >
              {t("rental.allDays")}
            </button>
          )}
        </div>
      )}
      {changes.length > 0 && (
        <details className="rounded-md border border-ink-600" data-testid="rental-change-days">
          <summary className="cursor-pointer px-3 py-3 text-sm font-medium text-text-primary">
            {t("rental.changes")}
          </summary>
          <ul className="max-h-64 overflow-y-auto">
            {changes.map(({ date, arrivals, departures }) => (
              <li key={date}>
                <button
                  type="button"
                  disabled={pending}
                  aria-pressed={selectedDay === date}
                  className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 border-t border-ink-600 px-3 py-2 text-start text-sm text-text-secondary hover:bg-surface-1 aria-pressed:bg-surface-1 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-blue"
                  data-day={date}
                  onClick={(event) => {
                    setPartialDate(false);
                    setSelectedDay(date);
                    const panel = event.currentTarget.closest("details");
                    if (panel) {
                      panel.open = false;
                      panel.querySelector("summary")?.focus();
                    }
                  }}
                >
                  <time dateTime={date} className="font-medium tabular-nums text-brand-blue">{day(date)}</time>
                  {arrivals > 0 && <span>{t("rental.arriving")} · {arrivals}</span>}
                  {departures > 0 && <span>{t("rental.leaving")} · {departures}</span>}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {invalidDate && (
        <p role="alert" className="text-sm text-text-primary" data-testid="rental-stay-range">
          {t("rental.factPeriod")} · {day(rental.startsOn)} – {day(rental.endedOn ?? rental.endsOn)}
        </p>
      )}
      {onDay && (
        <p role="status" className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums text-text-primary" data-testid="rental-stay-summary">
          <span>{t("rental.staying")} · {onDay.overnight.length}</span>
          <span>{t("rental.leaving")} · {onDay.departures.length}</span>
        </p>
      )}
      {displayed.length > 0 && (
        <ul className="flex flex-col gap-1">
          {displayed.map((p) => (
            <li
              key={p.workerId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1 text-sm text-text-secondary"
              data-testid="listing-rental-person"
              data-worker={p.workerId}
            >
              <span id={`${residentPrefix}-${p.workerId}`} className="flex min-w-0 flex-col [overflow-wrap:anywhere] sm:flex-row sm:flex-wrap sm:gap-x-3">
                <span className="text-text-primary">
                  {p.name ?? options.find((o) => o.workerId === p.workerId)?.name ?? t("rental.personUnnamed")}
                </span>
                <span>
                  {day(p.startsOn)} – {day(p.endsOn)}
                </span>
                {onDay && (
                  <span className="text-sm font-medium text-text-primary">
                    {p.endsOn === selectedDay ? t("rental.leaving") : (
                      p.startsOn === selectedDay ? t("rental.arriving") : t("rental.staying")
                    )}
                  </span>
                )}
              </span>
              {editable && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={locked}
                    aria-describedby={`${residentPrefix}-${p.workerId}`}
                    onClick={() => {
                      selectWorker(p.workerId);
                      requestAnimationFrame(() => arrivalInput.current?.focus());
                    }}
                    data-testid="listing-rental-person-edit"
                    className={quietCls}
                  >
                    {t("rental.personEditDates")}
                  </button>
                  {!filtered && (
                    <button
                      type="button"
                      disabled={locked}
                      aria-describedby={`${residentPrefix}-${p.workerId}`}
                      onClick={() => set(p.workerId, null)}
                      data-testid="listing-rental-person-remove"
                      className={quietCls}
                    >
                      {t("rental.personRemove")}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && rosterIncomplete && (
        <p role="status" className="text-sm text-text-secondary" data-testid="rental-roster-incomplete">{t("rental.rosterIncomplete")}</p>
      )}
      {editable && offered.size > 0 && (offered.size > FOLDED_ROWS_VISIBLE || personQuery !== "") && (
        <div className="flex flex-wrap items-end gap-x-2 gap-y-1">
          <label className="flex w-full min-w-0 flex-col gap-1 text-sm text-text-secondary sm:max-w-xs">
            {t("rental.findByName")}
            <input
              ref={searchInput}
              type="search"
              aria-controls={`${residentPrefix}-person`}
              autoComplete="off"
              className={`${inputCls} min-h-11`}
              data-testid="rental-person-search"
              disabled={locked}
              value={personQuery}
              onChange={(e) => setPersonQuery(e.target.value)}
            />
          </label>
          {personQuery && (
            <button type="button" className={quietCls} disabled={locked}
              onClick={() => { setPersonQuery(""); searchInput.current?.focus(); }}
              data-testid="rental-person-reset">
              {t("rental.showEveryone")}
            </button>
          )}
          <span role="status" className="min-w-0 break-words py-1 text-sm text-text-secondary">
            {terms.length > 0 && t("rental.foundPeople", { count: matches.length })}
            {retained && <> · {t("rental.stillSelected", { name: retained.name ?? t("rental.personUnnamed") })}</>}
          </span>
          {singleMatch?.name && (
            <button type="button" className={`${quietCls} min-w-0 break-words text-start`} disabled={locked}
              data-testid="rental-person-match"
              onClick={() => {
                selectWorker(singleMatch.workerId);
                requestAnimationFrame(() => arrivalInput.current?.focus());
              }}>
              <span className="min-w-0">{t("rental.chooseMatch", { name: singleMatch.name })}</span>
            </button>
          )}
        </div>
      )}
      {editable && offered.size > 0 && (
        <form
          className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,20rem)_auto_auto_auto] sm:justify-start"
          onSubmit={(e) => {
            e.preventDefault();
            set(worker, { startsOn: from, endsOn: to });
          }}
        >
          <label className="col-span-2 flex min-w-0 flex-col gap-1 text-sm sm:col-span-1">
            <span className="text-text-secondary">{t("rental.personLabel")}</span>
            <select
              className={`${inputCls} min-h-11`}
              required
              id={`${residentPrefix}-person`}
              value={worker}
              data-testid="listing-rental-person-select"
              disabled={locked}
              onChange={(e) => selectWorker(e.target.value)}
            >
              <option value="" />
              {(retained ? [retained, ...matches] : matches).map((o) => (
                <option key={o.workerId} value={o.workerId}>
                  {o.name ?? t("rental.personUnnamed")}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-sm">
            <span className="text-text-secondary">{t("rental.fromLabel")}</span>
            <input
              type="date"
              className={`${inputCls} min-h-11`}
              required
              min={rental.startsOn}
              disabled={locked}
              ref={arrivalInput}
              max={latestArrival}
              value={from}
              data-testid="listing-rental-person-from"
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-sm">
            <span className="text-text-secondary">{t("rental.toLabel")}</span>
            <input
              type="date"
              className={`${inputCls} min-h-11`}
              required
              disabled={locked}
              min={earliestExit}
              max={rental.endsOn}
              value={to}
              data-testid="listing-rental-person-to"
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <button
            type="submit"
            disabled={locked || !selected}
            data-testid="listing-rental-person-save"
            className={`${quietCls} col-span-2 justify-center sm:col-span-1`}
          >
            {t("rental.personSave")}
          </button>
        </form>
      )}
      {editable && check && (
        <div className="flex flex-col items-start gap-2 text-sm text-text-primary [overflow-wrap:anywhere]">
          {needsRead ? (
            <>
              <p role="alert">
                {check.before && check.before !== rental.people && <span className="block">{t("rental.partialPeople")}</span>}
                {t("rental.uncertainChange")}
              </p>
              <button
                type="button"
                className={quietCls}
                data-testid="rental-check-list"
                disabled={pending}
                onClick={() => startTransition(() => {
                  setCheck({ workerId: check.workerId, before: rental.people });
                  router.refresh();
                })}
              >
                {t("rental.refreshPeople")}
              </button>
            </>
          ) : (
            <p role="status" data-testid="rental-read-result">
              {t(listed ? "rental.listedStay" : "rental.notListed", {
                name: listed?.name ?? offered.get(check.workerId)?.name ?? t("rental.personUnnamed"),
              })}
              {listed && <span className="block tabular-nums">{day(listed.startsOn)} – {day(listed.endsOn)}</span>}
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-state-danger">
          {error}
        </p>
      )}
    </section>
  );
}
