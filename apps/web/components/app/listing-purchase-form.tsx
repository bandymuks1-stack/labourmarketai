"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { CalendarDays, ShoppingBag } from "lucide-react";

import { CountrySelect } from "@/components/app/country-select";
import { NumberInput } from "@/components/ui/NumberInput";
import { Link } from "@/lib/i18n/navigation";
import { isValidIsoDate } from "@/lib/journal/work-date";
import { requestListingPurchaseAction, requestListingRentalAction } from "@/lib/marketplace/listing-purchases";
import {
  PURCHASE_LIMITS,
  purchaseMessageKey,
  validatePurchaseInput,
  validateRentalInput,
  type FulfilmentMethod,
} from "@/lib/marketplace/listing-purchase-model";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { parseTypedNumber } from "@/lib/numbers/number-text";
import { addCalendarDays } from "@/lib/time/local-day";
import { LAST_DATE } from "@/lib/time/last-date";
import { personCalendarDay } from "@/lib/time/person-calendar-day";

const inputCls =
  "w-full min-w-0 rounded-md border border-ink-500 bg-ink-800 px-3 py-2 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-brand-blue";
const labelCls = "flex min-w-0 flex-col gap-1 text-sm";

/**
 * "Request to buy" on a goods listing (registry 6.13, delivery fields 6.14) and
 * "Request to rent" on a rental (6.25), which asks for the days as well.
 * The parent decides whether the row offers it; the database checks every rule
 * again.
 */
export function ListingPurchaseForm({
  listingId,
  stock,
  buyerOrganization,
  rental = null,
  projects = [],
}: {
  listingId: string;
  /** The listing's stated quantity, when it states one. */
  stock: number | null;
  /** The organization the person acts for now and may buy for. */
  buyerOrganization: { id: string; name: string } | null;
  /** Set on a rental listing; property has no pickup or delivery. */
  rental?: { property: boolean; unit?: string | null } | null;
  /** That organization's projects, for a rental made for one of them. */
  projects?: readonly { id: string; title: string }[];
}) {
  const t = useTranslations("listingPurchases");
  const locale = useLocale();
  const router = useRouter();
  const [step, setStep] = useState<"closed" | "open" | "sent">("closed");
  const [pending, startTransition] = useTransition();
  const [quantity, setQuantity] = useState("1");
  const [method, setMethod] = useState<FulfilmentMethod | "">("");
  const [place, setPlace] = useState("");
  const [country, setCountry] = useState("");
  const [date, setDate] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [project, setProject] = useState<{
    id: string;
    listing: string;
    organization: string;
    property: boolean;
  } | null>(null);
  const [note, setNote] = useState("");
  const [asOrg, setAsOrg] = useState(true);
  const [error, setError] = useState<string | null>(null);

  if (step === "sent") {
    return (
      <p
        role="status"
        data-testid={`listing-purchase-sent-${listingId}`}
        className="relative z-20 flex flex-wrap items-center gap-x-2 text-sm text-state-success"
      >
        {t(rental ? "rental.sent" : "sent")}
        <Link
          href={
            workspaceHref(
              "/dashboard/listings?tab=purchases",
              buyerOrganization && asOrg ? buyerOrganization.id : null,
            ) as "/dashboard"
          }
          className="inline-flex min-h-11 items-center font-medium text-brand-blue hover:underline"
        >
          {t("sectionTitle")}
        </Link>
      </p>
    );
  }

  if (step === "closed") {
    return (
      <button
        type="button"
        onClick={() => setStep("open")}
        data-testid={`listing-purchase-open-${listingId}`}
        className="relative z-20 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md border border-brand-blue px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-brand-blue/10"
      >
        {rental ? <CalendarDays aria-hidden className="h-4 w-4" /> : <ShoppingBag aria-hidden className="h-4 w-4" />}
        {t(rental ? "rental.requestButton" : "requestButton")}
      </button>
    );
  }

  // The form opens on the client. A property needs one night; equipment can return the same day.
  const earliest = personCalendarDay();
  const lastStart = rental?.property ? addCalendarDays(LAST_DATE, -1) : LAST_DATE;
  const start = date >= earliest && date <= lastStart && isValidIsoDate(date) ? date : earliest;
  const delivery = !rental?.property && method === "delivery";

  // A refresh may temporarily omit a project. Only the buyer can unlink it.
  const projectId = rental && buyerOrganization && asOrg && project &&
    project.organization === buyerOrganization.id && project.listing === listingId &&
    project.property === rental.property ? project.id : "";
  const missingProject = projectId !== "" && !projects.some((entry) => entry.id === projectId);

  function submit() {
    if (missingProject || pending) return;
    setError(null);
    const shared = {
      listingId,
      quantity: Number(parseTypedNumber(quantity, 3) ?? Number.NaN),
      note,
      ...(delivery ? { deliveryLocationLabel: place, deliveryCountry: country } : {}),
      buyerOrganizationId: buyerOrganization && asOrg ? buyerOrganization.id : null,
    };
    const purchase = { ...shared, fulfilmentMethod: method as FulfilmentMethod, requestedDate: date || null };
    const rent = {
      ...shared,
      fulfilmentMethod: rental?.property ? null : method || null,
      startsOn: date,
      endsOn,
      projectId: projectId || null,
    };
    const today = personCalendarDay();
    const valid = rental
      ? validateRentalInput(rent, { stock, today, property: rental.property })
      : validatePurchaseInput(purchase, { stock, today });
    if (!valid.ok) {
      setError(t(purchaseMessageKey({ kind: "invalid", field: valid.field })));
      return;
    }
    startTransition(async () => {
      const res = rental ? await requestListingRentalAction(rent) : await requestListingPurchaseAction(purchase);
      if (res.kind === "ok") {
        setStep("sent");
        router.refresh();
      } else setError(t(purchaseMessageKey(res)));
    });
  }

  return (
    <div
      className="relative z-20 mt-1 flex flex-col gap-3 rounded-md border border-ink-500 bg-ink-800/40 p-3"
      data-testid={`listing-purchase-form-${listingId}`}
    >
      <label className={labelCls}>
        <span className="break-words text-text-secondary">
          {t("quantityLabel")}{rental?.unit?.trim() && <> (<bdi>{rental.unit}</bdi>)</>}
        </span>
        <NumberInput
          bare
          decimals={3}
          className={inputCls}
          value={quantity}
          onValueChange={setQuantity}
          data-testid="listing-purchase-quantity"
        />
      </label>
      {!rental?.property && (
        <label className={labelCls}>
          <span className="text-text-secondary">{t("methodLabel")}</span>
          <select
            className={inputCls}
            value={method}
            onChange={(e) => {
              setError(null);
              setMethod(e.target.value as FulfilmentMethod);
            }}
            data-testid="listing-purchase-method"
          >
            <option value="" disabled>
              {t("methodChoose")}
            </option>
            <option value="pickup">{t("methods.pickup")}</option>
            <option value="delivery">{t("methods.delivery")}</option>
          </select>
        </label>
      )}
      {delivery && (
        <>
          <label className={labelCls}>
            <span className="text-text-secondary">{t("deliveryPlaceLabel")}</span>
            <input
              className={inputCls}
              maxLength={PURCHASE_LIMITS.deliveryLabel}
              value={place}
              onChange={(e) => setPlace(e.target.value)}
              data-testid="listing-purchase-place"
            />
          </label>
          <label className={labelCls}>
            <span className="text-text-secondary">{t("deliveryCountryLabel")}</span>
            <CountrySelect
              className={inputCls}
              value={country}
              locale={locale}
              testId="listing-purchase-country"
              onChange={setCountry}
            />
          </label>
        </>
      )}
      <label className={labelCls}>
        <span className="text-text-secondary">{t(rental ? "rental.fromLabel" : "requestedDateLabel")}</span>
        <input
          type="date"
          min={earliest}
          max={lastStart}
          className={inputCls}
          value={date}
          onChange={(e) => setDate(e.target.value)}
          data-testid="listing-purchase-date"
        />
      </label>
      {rental && (
        <label className={labelCls}>
          <span className="text-text-secondary">{t("rental.toLabel")}</span>
          <input
            type="date"
            min={rental.property ? addCalendarDays(start, 1) : start}
            max={LAST_DATE}
            className={inputCls}
            value={endsOn}
            onChange={(e) => setEndsOn(e.target.value)}
            data-testid="listing-rental-until"
          />
        </label>
      )}
      <label className={labelCls}>
        <span className="text-text-secondary">{t(rental ? "rental.noteLabel" : "noteLabel")}</span>
        <textarea
          className={inputCls}
          rows={2}
          maxLength={PURCHASE_LIMITS.note}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          data-testid="listing-purchase-note"
        />
      </label>
      {buyerOrganization && (
        <label className={labelCls}>
          <span className="text-text-secondary">{t(rental ? "rental.forLabel" : "buyAsLabel")}</span>
          <select
            className={inputCls}
            value={asOrg ? "organization" : "self"}
            onChange={(e) => setAsOrg(e.target.value === "organization")}
          >
            <option value="organization">{buyerOrganization.name}</option>
            <option value="self">{t("buyAsSelf")}</option>
          </select>
        </label>
      )}
      {rental && buyerOrganization && asOrg && (projects.length > 0 || missingProject) && (
        <label className={labelCls}>
          <span className="text-text-secondary">{t("rental.projectLabel")}</span>
          <select
            className={inputCls}
            value={projectId}
            aria-invalid={missingProject}
            onChange={(e) => {
              setError(null);
              setProject(e.target.value ? {
                id: e.target.value, listing: listingId, organization: buyerOrganization.id, property: rental.property,
              } : null);
            }}
            data-testid="listing-rental-project"
          >
            {missingProject && <option value={projectId} disabled>{t("rental.projectLabel")} —</option>}
            <option value="">{t("rental.projectNone")}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          {missingProject && (
            <span role="alert" className="text-sm text-state-danger">{t("rental.projectMissing")}</span>
          )}
        </label>
      )}
      <p className="text-xs text-text-muted" data-testid="listing-purchase-payment-honest">
        {t(rental ? "rental.paymentHonest" : "paymentHonest")}
      </p>
      {error && (
        <p role="alert" className="text-sm text-state-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={pending || missingProject}
          data-testid={`listing-purchase-submit-${listingId}`}
          className="inline-flex min-h-11 items-center rounded-md border border-brand-blue bg-brand-blue px-3 py-2 text-sm font-semibold text-text-on-brand transition-colors hover:bg-brand-champagne disabled:opacity-60"
        >
          {pending ? t("sending") : t(rental ? "rental.submit" : "submit")}
        </button>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setStep("closed");
          }}
          disabled={pending}
          className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-3 py-2 text-sm text-text-secondary transition-colors hover:border-text-secondary"
        >
          {t("cancelForm")}
        </button>
      </div>
    </div>
  );
}
