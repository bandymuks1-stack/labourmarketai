import { chipLinkClassName } from "@/components/ui/Chip";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Link } from "@/lib/i18n/navigation";
import { workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam, workspaceParamOf } from "@/lib/navigation/workspace-href";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { listManagedProjects } from "@/lib/projects/projects";
import { resolveEmployerCompanyContext } from "@/lib/company/employer-company-context";
import {
  createFinanceRecordAction,
  createPreparedFinanceDraftAction,
  setFinanceRecordStatusAction,
  submitFinanceApprovalAction,
  syncFinanceApprovalAction,
  updateFinanceRecordAction,
} from "@/lib/finance/finance-actions";
import {
  FINANCE_COUNTERPARTY_MAX,
  FINANCE_COUNTERPARTY_MIN,
  FINANCE_CREATE_STATUSES,
  FINANCE_INVOICE_NUMBER_MAX,
  FINANCE_NOTE_MAX,
  FINANCE_RECORD_TYPES,
  FINANCE_TITLE_MAX,
  FINANCE_TITLE_MIN,
  canLinkFinanceToCompany,
  deriveFinanceSummary,
  formatCentsAsEur,
  isIssuedInvoiceStatus,
  isOverdueRecord,
  type FinanceRecord,
  type FinanceRecordStatus,
  type FinanceRecordType,
} from "@/lib/finance/finance-model";
import { readActDraftPreparation } from "@/lib/finance/act-draft-preparation";
import { listMyFinanceRecords } from "@/lib/finance/finance";
import { createUtcFormatter } from "@/lib/time/display";
import { ProcurementSection } from "./procurement-section";
import { TripsSection } from "./trips-section";
import type { ProcurementNotice } from "@/lib/procurement/procurement-model";
import type { TripNotice } from "@/lib/trips/trips-model";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/finance");


/**
 * Operational finance records (control room PR I, capability gap map §9) —
 * manual invoices issued/received + expenses with derived overdue flags and
 * REAL cent-exact sums over the caller's own RLS rows.
 *
 * Honest by construction:
 *  - reads come from the RLS-scoped finance read service; writes go ONLY
 *    through the three gated RPCs (guard: lib/guards/finance-records.test.ts);
 *  - while the owner-gated I2 migration is unapplied the page shows the calm
 *    "preparing — not available yet" state — no fake rows, no fake sums;
 *  - MANUAL RECORDS ONLY: the prominent scope note states this is not
 *    bookkeeping, tax, payroll, bank sync or payment processing — nothing
 *    here moves money;
 *  - every control is a REAL action: status transitions and edits are
 *    NATIVE-NAV server-action forms that redirect back with an honest
 *    `?notice=` outcome; filters are plain searchParams links (keyboard
 *    accessible, no client state);
 *  - "overdue" is DERIVED (unpaid + due day passed) — shown as a flag and a
 *    filter, never stored, so it clears itself when the record is paid;
 *  - the CSV export is a plain anchor to a route handler that reads the
 *    caller's OWN rows under the same RLS (journal-export pattern).
 */

export const dynamic = "force-dynamic";

const NOTICES = new Set([
  "created",
  "created_possible_duplicate",
  "updated",
  "invalid",
  "needs_migration",
  "not_authorized",
  "not_found",
  "limit_reached",
  "approval_submitted",
  "approval_approved",
  "approval_rejected",
  "approval_pending",
  "approval_cleared",
  "approval_none",
  "no_template",
  "no_approvers",
  "error",
]);

const SUCCESS_NOTICES = new Set([
  "created",
  "updated",
  "approval_submitted",
  "approval_approved",
  "approval_cleared",
]);

const PROC_NOTICES = new Set([
  "created",
  "updated",
  "submitted",
  "offer_added",
  "decided",
  "linked",
  "unlinked",
  "cancelled",
  "invalid",
  "needs_migration",
  "not_authorized",
  "not_found",
  "not_editable",
  "limit_reached",
  "approval_submitted",
  "approval_approved",
  "approval_rejected",
  "approval_pending",
  "approval_cleared",
  "approval_none",
  "no_template",
  "no_approvers",
  "error",
]);

const TRIP_NOTICES = new Set([
  "created",
  "updated",
  "submitted",
  "approved",
  "rejected",
  "reopened",
  "completed",
  "cancelled",
  "linked",
  "unlinked",
  "invalid",
  "invalid_dates",
  "needs_migration",
  "not_authorized",
  "not_found",
  "not_editable",
  "limit_reached",
  "still_pending",
  "no_instance",
  "no_template",
  "no_approvers",
  "template_created",
  "error",
]);

/** "counted" opens the rows included in the selected type total. */
type StatusFilter = FinanceRecordStatus | "overdue" | "counted";
/** "cost" = what a project's actual cost adds up (lib/economics/economics.ts). */
type TypeFilter = FinanceRecordType | "cost";
const COST_TYPES: ReadonlySet<FinanceRecordType> = new Set(["expense", "invoice_received"]);
const STATUS_FILTERS: readonly StatusFilter[] = [
  "draft",
  "issued",
  "partially_paid",
  "paid",
  "overdue",
  "cancelled",
];

/** Which transitions each status honestly offers (forms rendered per record).
 *  paid_at stamping/clearing happens server-side in the status RPC. */
const TRANSITIONS: Record<
  FinanceRecordStatus,
  readonly { action: string; to: FinanceRecordStatus }[]
> = {
  draft: [
    { action: "issue", to: "issued" },
    { action: "markPaid", to: "paid" },
    { action: "cancel", to: "cancelled" },
  ],
  issued: [
    { action: "markPartial", to: "partially_paid" },
    { action: "markPaid", to: "paid" },
    { action: "cancel", to: "cancelled" },
  ],
  partially_paid: [
    { action: "markPaid", to: "paid" },
    { action: "cancel", to: "cancelled" },
  ],
  paid: [{ action: "markUnpaid", to: "issued" }],
  cancelled: [{ action: "reopen", to: "draft" }],
};


const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function financeHref(opts: {
  type?: TypeFilter | null;
  status?: StatusFilter | null;
  project?: string | null;
}): string {
  const params = new URLSearchParams();
  if (opts.type) params.set("type", opts.type);
  if (opts.status) params.set("status", opts.status);
  if (opts.project) params.set("project", opts.project);
  const qs = params.toString();
  return qs ? `/dashboard/finance?${qs}` : "/dashboard/finance";
}

export default async function FinancePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    type?: string;
    status?: string;
    project?: string;
    notice?: string;
    proc?: string;
    trip?: string;
    actProject?: string;
    from?: string;
    to?: string;
  }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const linkGate = await workspaceLinkGate("/dashboard/finance", searchParams);
  if (linkGate) return linkGate;

  const sp = await searchParams;
  const typeFilter: TypeFilter | null =
    sp.type && (sp.type === "cost" || (FINANCE_RECORD_TYPES as readonly string[]).includes(sp.type))
      ? (sp.type as TypeFilter)
      : null;
  const typeOn = (type: FinanceRecordType) =>
    typeFilter === type || (typeFilter === "cost" && COST_TYPES.has(type));
  const statusFilter: StatusFilter | null =
    sp.status && (sp.status === "counted" || (STATUS_FILTERS as readonly string[]).includes(sp.status))
      ? (sp.status as StatusFilter)
      : null;
  const statusOn = (status: StatusFilter) =>
    statusFilter === status || (statusFilter === "counted" && (
      typeFilter === "invoice_issued" ? isIssuedInvoiceStatus(status) : status !== "cancelled" && status !== "overdue"
    ));
  // Narrows the caller's own records only: an id that is not theirs matches nothing.
  const projectFilter =
    typeof sp.project === "string" && UUID_RX.test(sp.project) ? sp.project.toLowerCase() : null;
  const notice = sp.notice && NOTICES.has(sp.notice) ? sp.notice : null;
  const procNotice: ProcurementNotice | null =
    sp.proc && PROC_NOTICES.has(sp.proc)
      ? (sp.proc as ProcurementNotice)
      : null;
  const tripNotice: TripNotice | null =
    sp.trip && TRIP_NOTICES.has(sp.trip) ? (sp.trip as TripNotice) : null;

  const t = await getTranslations("finance");

  // ONE workspace (decision 0024): the active company's records plus the
  // person's own company-less ones — the same scope the CSV export uses.
  const employer = await resolveEmployerCompanyContext();
  const workspaceCompanyId = employer.kind === "ok" ? employer.companyId : null;
  const activeOrganizationId = employer.kind === "ok" ? employer.organizationId : null;
  const result = await listMyFinanceRecords({ companyId: workspaceCompanyId });

  const header = (
    <header className="flex flex-col gap-1">
      <p className="font-mono text-meta uppercase tracking-label text-text-muted">
        {t("eyebrow")}
      </p>
      <PageTitle>{t("title")}</PageTitle>
    </header>
  );

  // Prominent honest scope note — rendered in EVERY page state so the
  // surface can never be mistaken for bookkeeping or payment software.
  const scopeNote = (
    <p
      className="rounded-md border border-brand-orange/40 bg-brand-orange/5 px-3 py-2 text-xs text-text-secondary"
      data-testid="finance-scope-note"
    >
      {t("scopeNote")}
    </p>
  );

  if (result.status === "not-authed") {
    return (
      <div className="flex flex-col gap-6" data-testid="finance-page">
        {header}
        {scopeNote}
        <p className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted">
          {t("notAuthed")}
        </p>
      </div>
    );
  }

  if (result.status === "needs-migration") {
    // Calm honest pre-apply state (the tasks/bookings pattern): the
    // owner-gated I2 migration is not applied yet — no fake UI, no controls.
    // The procurement/trips areas carry their own honest degradation.
    return (
      <div className="flex flex-col gap-6" data-testid="finance-page">
        {header}
        {scopeNote}
        <p
          className="rounded-md border border-brand-blue/30 bg-brand-blue/5 px-3 py-2 text-sm text-text-secondary"
          data-testid="finance-unavailable"
        >
          {t("unavailable")}
        </p>
        <ProcurementSection
          locale={locale}
          notice={procNotice}
          financeRecords={[]}
          activeOrganizationId={activeOrganizationId}
        />
        <TripsSection
          locale={locale}
          notice={tripNotice}
          financeRecords={[]}
          activeOrganizationId={activeOrganizationId}
        />
      </div>
    );
  }

  const preparation = sp.actProject === undefined ? null : await readActDraftPreparation({
    projectId: sp.actProject, organizationId: workspaceParamOf(sp), from: sp.from, to: sp.to,
  });
  const tHours = preparation ? await getTranslations("reports.org.hours") : null;
  if (preparation && preparation.status !== "ok") {
    return (
      <div className="flex flex-col gap-4" data-testid="finance-page">
        {header}
        <p id="finance-create" role="alert" data-testid="finance-preparation-unavailable">
          {preparation.status === "empty" && tHours ? tHours("act.empty") : t("unavailable")}
        </p>
      </div>
    );
  }
  const createAction = preparation
    ? createPreparedFinanceDraftAction.bind(null, preparation.context, preparation.companyId)
    : createFinanceRecordAction;
  const managedProjects = await listManagedProjects();
  // The company link is offered only when the database would accept it
  // (finance_company_authority_v1: owner / admin / creator, never a
  // manager) — a manager used to get a pre-ticked box whose save could only
  // answer "not allowed".
  const companyId =
    employer.kind === "ok" && canLinkFinanceToCompany(employer) ? employer.companyId : null;

  const now = new Date();
  const records = result.records;
  const summary = deriveFinanceSummary(records, now);

  const filtered = records.filter((r) => {
    if (typeFilter && !typeOn(r.recordType)) return false;
    if (projectFilter && r.projectId !== projectFilter) return false;
    if (statusFilter === "overdue") return isOverdueRecord(r, now);
    if (statusFilter && !statusOn(r.status)) return false;
    return true;
  });

  const dateFmt = createUtcFormatter(locale, { dateStyle: "medium" });
  const unitsFmt = new Intl.NumberFormat(locale);

  function hiddenContext() {
    return (
      <>
        <input type="hidden" name="locale" value={locale} />
        {typeFilter ? (
          <input type="hidden" name="typeFilter" value={typeFilter} />
        ) : null}
        {statusFilter ? (
          <input type="hidden" name="statusFilter" value={statusFilter} />
        ) : null}
        {projectFilter ? (
          <input type="hidden" name="projectFilter" value={projectFilter} />
        ) : null}
      </>
    );
  }

  function SummaryStat({
    label,
    cents,
    testid,
    tone,
    href,
  }: {
    label: string;
    cents: number;
    testid: string;
    tone?: "danger";
    /** The records this total adds up; a zero total has none and stays plain. */
    href: string;
  }) {
    const open = cents > 0;
    return (
      <div
        className={`relative flex flex-col gap-0.5 rounded-md border border-ink-500 bg-ink-800/30 p-3${open ? " transition-colors hover:border-brand-blue" : ""}`}
        data-testid={testid}
      >
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {open ? (
            <Link
              href={`${href}#finance-records` as "/dashboard"}
              className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-brand-cyan"
            >
              {label}
            </Link>
          ) : (
            label
          )}
        </span>
        <span
          className={`text-lg font-semibold tabular-nums ${
            tone === "danger" && cents > 0
              ? "text-state-danger"
              : "text-text-primary"
          }`}
        >
          {formatCentsAsEur(cents)} €
        </span>
      </div>
    );
  }

  function RecordCard({ record }: { record: FinanceRecord }) {
    const overdue = isOverdueRecord(record, now);
    return (
      <li
        id={`finance-record-${record.id}`}
        className="scroll-mt-20 flex flex-col gap-2 rounded-md border border-ink-500 bg-ink-800/30 p-3"
        data-testid={`finance-record-${record.id}`}
        data-status={record.status}
        data-company-linked={record.companyId ? "true" : "false"}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold text-text-primary">
              {record.title}
            </p>
            <p className="break-words text-xs text-text-secondary">
              {record.counterpartyName}
            </p>
          </div>
          <span className="shrink-0 text-sm font-semibold tabular-nums text-text-primary">
            {formatCentsAsEur(record.amountCents)} €
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <span className="inline-flex items-center rounded-full border border-ink-500 px-2 py-0.5">
            {t(`type.${record.recordType}`)}
          </span>
          <span>{t(`status.${record.status}`)}</span>
          {record.dueDate ? (
            <span className={overdue ? "text-state-danger" : undefined}>
              {t("dueLabel")}: {dateFmt(record.dueDate)}
            </span>
          ) : null}
          {overdue ? (
            <span
              className="inline-flex items-center rounded-full border border-state-danger/50 bg-state-danger/10 px-2 py-0.5 text-state-danger"
              data-testid="finance-flag-overdue"
            >
              {t("flags.overdue")}
            </span>
          ) : null}
          {record.paidAt ? (
            <span className="text-state-success">
              {t("paidLabel")}: {dateFmt(record.paidAt)}
            </span>
          ) : null}
          {record.projectId ? (
            managedProjects.some((p) => p.id === record.projectId) ? (
              <Link
                href={keepWorkspaceParam(`/dashboard/projects/${record.projectId}` as "/dashboard", record.companyId === workspaceCompanyId ? activeOrganizationId : null)}
                className="inline-flex min-h-11 items-center underline decoration-dotted underline-offset-4 hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
              >
                {t("projectLinked")}
              </Link>
            ) : (
              <span>{t("projectLinked")}</span>
            )
          ) : null}
          {record.companyId ? <span>{t("companyLinked")}</span> : null}
          {record.invoiceNumber ? (
            <span data-testid="finance-invoice-number">
              {t("invoiceNoLabel")}: {record.invoiceNumber}
            </span>
          ) : null}
          {record.vatAmountCents !== null ? (
            <span data-testid="finance-vat">
              {t("vatLabel")}: {formatCentsAsEur(record.vatAmountCents)} €
            </span>
          ) : null}
          {record.approvalStatus ? (
            <span
              className={
                record.approvalStatus === "approved"
                  ? "text-state-success"
                  : record.approvalStatus === "rejected"
                    ? "text-state-danger"
                    : "text-brand-blue"
              }
              data-testid={`finance-approval-${record.approvalStatus}`}
            >
              {t(`approval.${record.approvalStatus}`)}
            </span>
          ) : null}
          {record.orgDocumentId ? (
            <span data-testid="finance-doc-linked">{t("documentLinked")}</span>
          ) : null}
          {record.tripId ? (
            <a
              href={`#trip-${record.tripId}`}
              className="inline-flex min-h-11 items-center underline decoration-dotted underline-offset-4 hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
              data-testid="finance-trip-linked"
            >
              {t("tripLinked")}
            </a>
          ) : null}
        </div>

        {record.note ? (
          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-text-secondary">
            {record.note}
          </p>
        ) : null}

        {/* Status transitions — every control a real RPC-backed action. */}
        <div className="flex flex-wrap items-center gap-2">
          {TRANSITIONS[record.status].map(({ action, to }) => (
            <form key={action} action={setFinanceRecordStatusAction}>
              {hiddenContext()}
              <input type="hidden" name="recordId" value={record.id} />
              <input type="hidden" name="status" value={to} />
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                data-testid={`finance-action-${action}-${record.id}`}
              >
                {t(`actions.${action}`)}
              </Button>
            </form>
          ))}
          {/* Approval seam (invoice upgrades v1): submit routes through the
              Workflow & Approval Engine; sync only copies the outcome. Only
              company-linked records can route — the action says so honestly
              when no template exists. */}
          {record.companyId &&
          record.status !== "cancelled" &&
          (record.approvalStatus === null ||
            record.approvalStatus === "rejected") ? (
            <form action={submitFinanceApprovalAction}>
              {hiddenContext()}
              <input type="hidden" name="recordId" value={record.id} />
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                data-testid={`finance-action-requestApproval-${record.id}`}
              >
                {t("actions.requestApproval")}
              </Button>
            </form>
          ) : null}
          {record.approvalStatus === "pending" ? (
            <form action={syncFinanceApprovalAction}>
              {hiddenContext()}
              <input type="hidden" name="recordId" value={record.id} />
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                data-testid={`finance-action-checkApproval-${record.id}`}
              >
                {t("actions.checkApproval")}
              </Button>
            </form>
          ) : null}
        </div>

        {/* Bounded field edit — native <details>, keyboard accessible. */}
        <details className="rounded-md border border-ink-600 bg-ink-800/40 p-2">
          <summary className="cursor-pointer text-xs text-text-secondary">
            {t("actions.details")}
          </summary>
          <form
            action={updateFinanceRecordAction}
            className="mt-2 flex flex-col gap-2"
          >
            {hiddenContext()}
            <input type="hidden" name="recordId" value={record.id} />
            <label className="flex flex-col gap-1">
              <Label>{t("form.titleLabel")}</Label>
              <Input
                name="title"
                defaultValue={record.title}
                minLength={FINANCE_TITLE_MIN}
                maxLength={FINANCE_TITLE_MAX}
                required
              />
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.counterpartyLabel")}</Label>
              <Input
                name="counterparty"
                defaultValue={record.counterpartyName}
                minLength={FINANCE_COUNTERPARTY_MIN}
                maxLength={FINANCE_COUNTERPARTY_MAX}
                required
              />
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.amountLabel")}</Label>
              <Input
                name="amount"
                inputMode="decimal"
                defaultValue={formatCentsAsEur(record.amountCents)}
                placeholder="0.00"
                required
              />
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.dueLabel")}</Label>
              <Input
                name="dueDate"
                type="date"
                defaultValue={record.dueDate ?? ""}
              />
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <Label>{t("form.invoiceNoLabel")}</Label>
                <Input
                  name="invoiceNumber"
                  defaultValue={record.invoiceNumber ?? ""}
                  maxLength={FINANCE_INVOICE_NUMBER_MAX}
                />
              </label>
              <label className="flex flex-col gap-1">
                <Label>{t("form.vatLabel")}</Label>
                <Input
                  name="vatAmount"
                  inputMode="decimal"
                  defaultValue={
                    record.vatAmountCents === null
                      ? ""
                      : formatCentsAsEur(record.vatAmountCents)
                  }
                  placeholder="0.00"
                />
              </label>
            </div>
            {record.orgDocumentId ? (
              <input
                type="hidden"
                name="orgDocumentId"
                value={record.orgDocumentId}
              />
            ) : null}
            <label className="flex flex-col gap-1">
              <Label>{t("form.noteLabel")}</Label>
              <textarea
                name="note"
                defaultValue={record.note ?? ""}
                maxLength={FINANCE_NOTE_MAX}
                rows={2}
                className="w-full rounded-md border border-ink-500 bg-ink-700 px-4 py-3 text-sm text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-brand-blue"
              />
            </label>
            <Button type="submit" variant="secondary" size="sm">
              {t("actions.save")}
            </Button>
          </form>
        </details>
      </li>
    );
  }

  return (
    <div className="flex flex-col gap-6" data-testid="finance-page">
      {header}

      {notice ? (
        <p
          role="status"
          className={`rounded-md border px-3 py-2 text-sm ${
            SUCCESS_NOTICES.has(notice)
              ? "border-state-success/50 bg-state-success/10 text-state-success"
              : "border-state-warning/50 bg-state-warning/10 text-text-primary"
          }`}
          data-testid={`finance-notice-${notice}`}
        >
          {t(`notice.${notice}`)}
        </p>
      ) : null}

      {scopeNote}

      {result.error ? (
        <p className="rounded-md border border-state-warning/50 bg-state-warning/10 px-3 py-2 text-sm text-text-primary">
          {t("loadError")}
        </p>
      ) : null}

      {/* Real-sum summary strip — cent-exact totals over the caller's own
          bounded RLS rows (cancelled records excluded from type totals). */}
      <section
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
        data-testid="finance-summary"
      >
        <SummaryStat
          label={t("summary.issued")}
          cents={summary.issuedInvoiceCents}
          testid="finance-sum-issued"
          href={financeHref({ type: "invoice_issued", status: "counted" })}
        />
        <SummaryStat
          label={t("summary.received")}
          cents={summary.receivedInvoiceCents}
          testid="finance-sum-received"
          href={financeHref({ type: "invoice_received", status: "counted" })}
        />
        <SummaryStat
          label={t("summary.expenses")}
          cents={summary.expenseCents}
          testid="finance-sum-expenses"
          href={financeHref({ type: "expense", status: "counted" })}
        />
        <SummaryStat
          label={t("summary.paid")}
          cents={summary.paidCents}
          testid="finance-sum-paid"
          href={financeHref({ status: "paid" })}
        />
        <SummaryStat
          label={`${t("summary.overdue")} (${summary.overdueCount})`}
          cents={summary.overdueCents}
          testid="finance-sum-overdue"
          href={financeHref({ status: "overdue" })}
          tone="danger"
        />
      </section>

      {/* Filters — plain searchParams links (the tasks-view-switch pattern). */}
      <nav
        className="flex flex-wrap items-center gap-2"
        aria-label={t("filters.label")}
        data-testid="finance-filters"
      >
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("filters.label")}
        </span>
        <Link
          href={financeHref({ status: statusFilter, project: projectFilter }) as "/dashboard"}
          aria-current={typeFilter === null ? "true" : undefined}
          data-testid="finance-filter-type-all"
          className={chipLinkClassName(typeFilter === null)}
        >
          {t("filters.allTypes")}
        </Link>
        {FINANCE_RECORD_TYPES.map((type) => (
          <Link
            key={type}
            href={financeHref({ type, status: statusFilter, project: projectFilter }) as "/dashboard"}
            aria-current={typeOn(type) ? "true" : undefined}
            data-testid={`finance-filter-type-${type}`}
            className={chipLinkClassName(typeOn(type))}
          >
            {t(`type.${type}`)}
          </Link>
        ))}
      </nav>
      <nav
        className="flex flex-wrap items-center gap-2"
        aria-label={t("filters.statusLabel")}
        data-testid="finance-status-filters"
      >
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("filters.statusLabel")}
        </span>
        <Link
          href={financeHref({ type: typeFilter, project: projectFilter }) as "/dashboard"}
          aria-current={statusFilter === null ? "true" : undefined}
          data-testid="finance-filter-status-all"
          className={chipLinkClassName(statusFilter === null)}
        >
          {t("filters.allStatuses")}
        </Link>
        {STATUS_FILTERS.map((status) => (
          <Link
            key={status}
            href={financeHref({ type: typeFilter, status, project: projectFilter }) as "/dashboard"}
            aria-current={statusOn(status) ? "true" : undefined}
            data-testid={`finance-filter-status-${status}`}
            className={chipLinkClassName(statusOn(status))}
          >
            {status === "overdue"
              ? t("filters.overdue")
              : t(`status.${status}`)}
          </Link>
        ))}
      </nav>

      {projectFilter ? (
        <p className="flex flex-wrap items-center gap-x-3 text-sm" data-testid="finance-project-filter">
          <span className="min-w-0 break-words font-medium text-text-primary">
            {managedProjects.find((p) => p.id === projectFilter)?.title ?? t("projectLinked")}
          </span>
          <Link
            href={financeHref({ type: typeFilter, status: statusFilter }) as "/dashboard"}
            className="inline-flex min-h-11 items-center text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
          >
            {(await getTranslations("marketplace"))("filterClear")}
          </Link>
        </p>
      ) : null}

      {/* CSV export — a plain anchor to the RLS-scoped route handler (a file
          download, not a page; the journal-export pattern). */}
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={`/${locale}/dashboard/finance/export`}
          className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-3 py-1.5 text-xs text-text-secondary transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
          data-testid="finance-export-csv"
        >
          {t("exportCsv")}
        </a>
      </div>

      {/* Create — a real RPC-backed form. A project link is offered only
          over the caller's own manageable projects (RLS read); the company
          link is an opt-in checkbox over the caller's OWN company. */}
      <section
        className="flex flex-col gap-3 rounded-md border border-ink-500 bg-ink-800/30 p-4"
        id="finance-create"
        data-testid="finance-create"
      >
        <h2 className="font-display text-lg font-semibold tracking-tight text-text-primary">
          {preparation && tHours ? tHours("act.prepareInvoice") : t("form.title")}
        </h2>
        {preparation && sp.notice === "act_changed" ? (
          <p role="alert" className="rounded-md border border-state-warning/50 bg-state-warning/10 p-3 text-sm text-text-primary">
            {t("notice.act_changed")}
          </p>
        ) : null}
        {preparation && tHours ? (
          <dl className="grid gap-2 text-sm sm:grid-cols-2" data-testid="finance-preparation">
            {[
              [tHours("file.columns.project"), managedProjects.find((p) => p.id === preparation.context.projectId)?.title || preparation.context.projectId],
              [tHours("act.contractor"), preparation.contractor],
              [tHours("act.period"), `${dateFmt(preparation.context.from)} – ${dateFmt(preparation.context.to)}`],
              [tHours("act.title"), `${tHours("file.columns.hours")}: ${unitsFmt.format(preparation.context.reviewedTotal.hours)} · ${tHours("file.columns.days")}: ${unitsFmt.format(preparation.context.reviewedTotal.dayUnits)}`],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-text-muted">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <form action={createAction} className="flex flex-col gap-3">
          {hiddenContext()}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <Label>{t("form.typeLabel")}</Label>
              <Select name="recordType" disabled={!!preparation} defaultValue={preparation ? "invoice_issued" : "expense"}>
                {FINANCE_RECORD_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`type.${type}`)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.statusLabel")}</Label>
              <Select name="initialStatus" disabled={!!preparation} defaultValue="draft">
                {FINANCE_CREATE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <Label>{t("form.titleLabel")}</Label>
            <Input
              name="title"
              placeholder={t("form.titlePlaceholder")}
              minLength={FINANCE_TITLE_MIN}
              maxLength={FINANCE_TITLE_MAX}
              required
            />
          </label>
          <label className="flex flex-col gap-1">
            <Label>{t("form.counterpartyLabel")}</Label>
            <Input
              name="counterparty"
              placeholder={t("form.counterpartyPlaceholder")}
              minLength={FINANCE_COUNTERPARTY_MIN}
              maxLength={FINANCE_COUNTERPARTY_MAX}
              required
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <Label>{t("form.amountLabel")}</Label>
              <Input
                name="amount"
                inputMode="decimal"
                placeholder={preparation ? undefined : "0.00"}
                required
              />
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.dueLabel")}</Label>
              <Input name="dueDate" type="date" />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <Label>{t("form.invoiceNoLabel")}</Label>
              <Input
                name="invoiceNumber"
                maxLength={FINANCE_INVOICE_NUMBER_MAX}
                placeholder={preparation ? undefined : t("form.invoiceNoPlaceholder")}
              />
            </label>
            <label className="flex flex-col gap-1">
              <Label>{t("form.vatLabel")}</Label>
              <Input name="vatAmount" inputMode="decimal" placeholder={preparation ? undefined : "0.00"} />
            </label>
          </div>
          {!preparation && managedProjects.length > 0 ? (
            <label className="flex flex-col gap-1">
              <Label>{t("form.projectLabel")}</Label>
              <Select name="projectId" defaultValue="">
                <option value="">{t("form.projectNone")}</option>
                {managedProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title ?? p.id.slice(0, 8)}
                    {p.city ? ` — ${p.city}` : ""}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          {!preparation && companyId ? (
            <label className="flex items-center gap-2 text-sm text-text-secondary">
              <input type="hidden" name="companyId" value={companyId} />
              <input
                type="checkbox"
                name="linkCompany"
                defaultChecked
                className="h-4 w-4 rounded border-ink-500 bg-ink-700 accent-brand-blue"
              />
              {t("form.companyLinkLabel")}
            </label>
          ) : null}
          <label className="flex flex-col gap-1">
            <Label>{t("form.noteLabel")}</Label>
            <textarea
              name="note"
              maxLength={FINANCE_NOTE_MAX}
              rows={2}
              className="w-full rounded-md border border-ink-500 bg-ink-700 px-4 py-3 text-sm text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-brand-blue"
            />
          </label>
          <div>
            <Button type="submit" size="sm" data-testid="finance-create-submit">
              {t("form.submit")}
            </Button>
          </div>
        </form>
      </section>

      {/* Records — the filtered, bounded, RLS-scoped list. */}
      <section id="finance-records" className="flex scroll-mt-20 flex-col gap-2" data-testid="finance-records">
        {filtered.length === 0 ? (
          <p
            className="rounded-md border border-dashed border-ink-500 p-5 text-sm text-text-secondary"
            data-testid="finance-empty"
          >
            {records.length === 0 ? t("empty") : t("emptyFiltered")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="finance-record-list">
            {filtered.map((record) => (
              <RecordCard key={record.id} record={record} />
            ))}
          </ul>
        )}
      </section>

      {/* Procurement + business trips — the audit's MISSING rows, hosted on
          this declared surface (no new route; the #timesheets precedent).
          Each area reads and degrades independently. */}
      <ProcurementSection
        locale={locale}
        notice={procNotice}
        financeRecords={records}
        activeOrganizationId={activeOrganizationId}
      />
      <TripsSection
        locale={locale}
        notice={tripNotice}
        financeRecords={records}
        activeOrganizationId={activeOrganizationId}
      />
    </div>
  );
}
