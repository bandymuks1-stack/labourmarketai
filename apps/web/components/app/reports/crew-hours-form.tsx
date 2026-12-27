import { getTranslations } from "next-intl/server";

import { WORKSPACE_PARAM } from "@/lib/navigation/workspace-href";
import { LAST_DATE } from "@/lib/time/last-date";

/**
 * A period and the file of every worker's hours in it — the `hours` view of
 * the reports screen. A plain GET form: the two buttons name the format, the
 * browser downloads. With `projectId` it is the same period for that project's
 * work-acceptance act, on the project operations page.
 */
const FIELD_CLASS =
  "min-h-11 rounded-control border border-ink-500 bg-surface-1 px-3 text-base text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const BUTTON_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-control px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

export async function CrewHoursForm({
  locale,
  organizationId,
  projectId = null,
  canPrepareInvoice = false,
  from,
  to,
  failed,
}: {
  locale: string;
  organizationId: string;
  projectId?: string | null;
  canPrepareInvoice?: boolean;
  from: string;
  to: string;
  /** `"empty"` = the period holds no confirmed hours to put in an act. */
  failed: boolean | "empty";
}) {
  const [t, tFile] = await Promise.all([
    getTranslations("reports.org.hours"),
    getTranslations("timesheets.actions"),
  ]);
  return (
    <form
      method="get"
      action={
        projectId === null
          ? `/${locale}/dashboard/hours/export`
          : `/${locale}/dashboard/projects/${projectId}/operations/report`
      }
      className="flex flex-col gap-4"
      data-testid="crew-hours-form"
    >
      <input type="hidden" name={WORKSPACE_PARAM} value={organizationId} />
      {failed ? (
        <p role="alert" className="text-sm text-state-danger" data-testid="crew-hours-failed">
          {failed === "empty" ? t("act.empty") : t("failed")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {(["from", "to"] as const).map((name) => (
          <label key={name} className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">
            {t(name)}
            <input
              type="date"
              name={name}
              required
              defaultValue={name === "from" ? from : to}
              max={LAST_DATE}
              className={FIELD_CLASS}
              data-testid={`crew-hours-${name}`}
            />
          </label>
        ))}
      </div>
      {projectId !== null ? (
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            name="format"
            value="act"
            className={`${BUTTON_CLASS} self-start border border-brand-blue/50 text-brand-blue`}
            data-testid="crew-hours-act"
          >
            {t("act.download")}
          </button>
          {canPrepareInvoice ? (
            <button
              type="submit"
              formAction={`/${locale}/dashboard/finance#finance-create`}
              name="actProject"
              value={projectId}
              className={`${BUTTON_CLASS} border border-brand-blue/50 text-brand-blue`}
              data-testid="crew-hours-prepare-invoice"
            >
              {t("act.prepareInvoice")}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            name="format"
            value="xlsx"
            className={`${BUTTON_CLASS} bg-brand-blue text-text-on-brand`}
            data-testid="crew-hours-xlsx"
          >
            {tFile("exportXlsx")}
          </button>
          <button
            type="submit"
            name="format"
            value="csv"
            className={`${BUTTON_CLASS} border border-brand-blue/50 text-brand-blue`}
            data-testid="crew-hours-csv"
          >
            {tFile("exportCsv")}
          </button>
        </div>
      )}
    </form>
  );
}
