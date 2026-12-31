import { Fragment, useId, type ReactNode } from "react";
import {
  formatInvoiceAmount,
  formatInvoiceDate,
  type OrgInvoiceStatus,
  type OrgInvoicesResult,
} from "@/lib/billing/org-invoices-core";

export interface AccountBillingInvoicesLabels {
  readonly title: string;
  readonly filterStatus: string;
  readonly allStatuses: string;
  readonly billingOff: string;
  readonly noCustomer: string;
  readonly unknown: string;
  readonly empty: string;
  /** null for a person's own purchases. */
  readonly coverage: string | null;
  readonly incomplete: string;
  readonly number: string;
  readonly noNumber: string;
  readonly date: string;
  readonly period: string;
  readonly oneTime: string;
  readonly excludingVat: string;
  readonly vat: string;
  readonly total: string;
  readonly notReported: string;
  readonly view: string;
  readonly pdf: string;
  readonly opensStripe: string;
  readonly status: Readonly<Record<OrgInvoiceStatus, string>>;
}

const STATUS_TONE: Record<OrgInvoiceStatus, string> = {
  paid: "border-state-success/40 text-state-success",
  open: "border-state-amber/50 text-state-amber",
  void: "border-border-subtle text-text-muted",
  uncollectible: "border-state-warning/50 text-state-warning",
};

const STATUS_PEER: Record<OrgInvoiceStatus, string> = {
  open: "peer/open",
  paid: "peer/paid",
  void: "peer/void",
  uncollectible: "peer/uncollectible",
};

// Filter the rows already rendered by the server. Keep partial-read notices
// outside the filtered list and never serialize billing objects for a client.
function InvoiceList({
  invoices,
  labels,
  children,
}: {
  invoices: Extract<OrgInvoicesResult, { state: "list" }>["invoices"];
  labels: AccountBillingInvoicesLabels;
  children: ReactNode;
}) {
  const group = useId();
  const counts = new Map<OrgInvoiceStatus, number>();
  for (const { status } of invoices) counts.set(status, (counts.get(status) ?? 0) + 1);
  const choices = (["open", "paid", "void", "uncollectible"] as const).filter((key) => counts.has(key));

  const list = (
    <ul
      data-testid="account-billing-invoice-list"
      className="flex w-full min-w-0 flex-col gap-2
        peer-checked/open:[&>li:not([data-invoice-status=open])]:hidden
        peer-checked/paid:[&>li:not([data-invoice-status=paid])]:hidden
        peer-checked/void:[&>li:not([data-invoice-status=void])]:hidden
        peer-checked/uncollectible:[&>li:not([data-invoice-status=uncollectible])]:hidden"
    >
      {children}
    </ul>
  );
  if (choices.length < 2) return list;

  return (
    <fieldset className="flex min-w-0 flex-wrap gap-2">
      <legend className="mb-1 text-sm font-medium text-text-secondary">{labels.filterStatus}</legend>
      {(["all", ...choices] as const).map((key) => (
        <Fragment key={key}>
          <input
            id={`${group}-${key}`}
            name={group}
            type="radio"
            value={key}
            defaultChecked={key === "all"}
            autoComplete="off"
            className={`sr-only ${key === "all" ? "" : STATUS_PEER[key]}
              [&:checked+label]:border-brand-blue [&:checked+label]:bg-brand-blue/10 [&:checked+label]:font-semibold [&:checked+label]:text-text-primary
              [&:focus-visible+label]:outline [&:focus-visible+label]:outline-2 [&:focus-visible+label]:outline-offset-2 [&:focus-visible+label]:outline-brand-blue`}
          />
          <label
            htmlFor={`${group}-${key}`}
            className="inline-flex min-h-11 min-w-0 cursor-pointer [overflow-wrap:anywhere] items-center gap-1.5 rounded-full border border-border-subtle px-3 text-sm text-text-secondary"
          >
            {key === "all" ? labels.allStatuses : labels.status[key]}
            <span className="tabular-nums">({key === "all" ? invoices.length : counts.get(key)})</span>
          </label>
        </Fragment>
      ))}
      {list}
    </fieldset>
  );
}

/**
 * The organization's (or the person's own) invoices inside the account billing section (registry
 * 7.20). Presentational and synchronous: the section awaits
 * `readOrganizationInvoices()` (server, live Stripe read) and passes the
 * result here. `not_authorized` renders NOTHING — a member without billing
 * authority sees no invoice block at all. A failed read says the list is
 * unknown; it never reads as "no invoices".
 */
export function AccountBillingInvoices({
  result,
  locale,
  labels,
}: {
  result: OrgInvoicesResult | null;
  locale: string;
  labels: AccountBillingInvoicesLabels;
}) {
  if (!result || result.state === "not_authorized") return null;

  const note = (text: string, tone = "text-text-secondary") => (
    <p className={`text-sm ${tone}`} data-testid="account-billing-invoices-note">
      {text}
    </p>
  );

  return (
    <div
      className="mt-2 flex flex-col gap-2 border-t border-border-subtle pt-3"
      data-testid="account-billing-invoices"
      data-invoices-state={result.state}
    >
      <p className="font-mono text-meta uppercase tracking-label text-text-muted">{labels.title}</p>
      {result.state === "billing_off" ? note(labels.billingOff) : null}
      {result.state === "no_customer" ? note(labels.noCustomer) : null}
      {result.state === "unknown" ? note(labels.unknown, "text-state-warning") : null}
      {result.state === "list" ? (
        <>
          {result.invoices.length === 0 && !result.incomplete ? note(labels.empty) : null}
          {result.invoices.length > 0 && labels.coverage ? note(labels.coverage) : null}
          {result.incomplete ? note(labels.incomplete, "text-state-warning") : null}
          {result.invoices.length > 0 ? (
            <InvoiceList invoices={result.invoices} labels={labels}>
              {result.invoices.map((inv) => {
                const money = (v: number | null) =>
                  formatInvoiceAmount(v, inv.currency, locale) ?? labels.notReported;
                const period =
                  inv.periodStart !== null && inv.periodEnd !== null
                    ? `${formatInvoiceDate(inv.periodStart, locale)} – ${formatInvoiceDate(inv.periodEnd, locale)}`
                    : inv.oneTime ? labels.oneTime : labels.notReported;
                return (
                  <li
                    key={inv.id}
                    className="min-w-0 rounded-md border border-border-subtle px-3 py-2 [overflow-wrap:anywhere]"
                    data-testid="account-billing-invoice"
                    data-invoice-status={inv.status}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="min-w-0 text-sm font-semibold text-text-primary">
                        <span className="sr-only">{labels.number}: </span>
                        {inv.number ?? labels.noNumber}
                      </p>
                      <span
                        className={`rounded-sm border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${STATUS_TONE[inv.status]}`}
                      >
                        {labels.status[inv.status]}
                      </span>
                    </div>
                    <dl className="mt-1 grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
                      <dt className="text-text-muted">{labels.date}</dt>
                      <dd className="text-text-secondary">{formatInvoiceDate(inv.created, locale)}</dd>
                      <dt className="text-text-muted">{labels.period}</dt>
                      <dd className="text-text-secondary">{period}</dd>
                      <dt className="text-text-muted">{labels.excludingVat}</dt>
                      <dd className="tabular-nums text-text-secondary">{money(inv.amountExcludingTax)}</dd>
                      <dt className="text-text-muted">{labels.vat}</dt>
                      <dd className="tabular-nums text-text-secondary">{money(inv.tax)}</dd>
                      <dt className="text-text-muted">{labels.total}</dt>
                      <dd className="tabular-nums font-semibold text-text-primary">{money(inv.total)}</dd>
                    </dl>
                    {inv.hostedInvoiceUrl || inv.invoicePdfUrl ? (
                      <p className="mt-1 flex flex-wrap gap-x-3 text-sm">
                        {inv.hostedInvoiceUrl ? (
                          <a
                            href={inv.hostedInvoiceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-11 items-center text-brand-blue underline-offset-2 hover:underline"
                            data-testid="account-billing-invoice-view"
                          >
                            {labels.view}
                            <span className="sr-only"> ({labels.opensStripe})</span>
                          </a>
                        ) : null}
                        {inv.invoicePdfUrl ? (
                          <a
                            href={inv.invoicePdfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-11 items-center text-brand-blue underline-offset-2 hover:underline"
                            data-testid="account-billing-invoice-pdf"
                          >
                            {labels.pdf}
                            <span className="sr-only"> ({labels.opensStripe})</span>
                          </a>
                        ) : null}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </InvoiceList>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
