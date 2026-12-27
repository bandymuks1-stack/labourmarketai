import { useLocale, useTranslations } from "next-intl";

import type { CvOrganizationHistoryEntry } from "@/lib/cv-export/organization-history";
import { formatUtcDate } from "@/lib/time/display";

import { CvOrganizationHistoryList } from "./cv-organization-history-list";
import { organizationHistoryLines } from "./organization-history-lines";

/**
 * WORK HISTORY SUPPLIED BY ORGANIZATIONS - the Living CV's second history
 * group. Presentational: renders entries the CV read model already holds.
 *
 * Kept visibly APART from the person's own work history: these are the
 * organizations' records, not self-declared, and not independently verified
 * either. The block says so, and each entry shows its proof facts as separate
 * lines (never one "verified" badge). Only what the records carry is shown;
 * hours are the stated hours and nothing is converted to days.
 */

const SOURCE_KINDS = new Set([
  "xlsx", "csv", "pdf", "api", "agent", "erp", "payroll", "sis", "lms", "email", "drive", "manual",
]);
const ROLES = new Set([
  "employer", "agency", "client", "end_client", "project_owner", "subcontractor",
  "education_provider", "training_provider", "assessor", "verifier", "placement_provider",
  "public_body", "sector_body", "other",
]);
const RELATIONSHIPS = new Set([
  "candidate", "employee", "former_employee", "agency_worker", "subcontractor", "contractor",
  "student", "graduate", "trainee", "apprentice", "programme_participant", "volunteer", "other",
]);

export function CvOrganizationHistory({
  entries,
  headingClassName,
  bodyClassName,
  periodLabelOf,
}: {
  entries: readonly CvOrganizationHistoryEntry[];
  headingClassName: string;
  bodyClassName: string;
  /** Source label → the stated business period it belongs to (decision
   *  0025): given by a caller that can read the organization's period
   *  statements. Omitted = no period band. */
  periodLabelOf?: (sourceLabel: string) => string | null;
}) {
  const locale = useLocale();
  const t = useTranslations("cvOrganizationHistory");
  const h = useTranslations("historyContext");
  const tRole = useTranslations("evidenceImport.role");
  const tKind = useTranslations("evidenceImport.sourceKind");
  const tRel = useTranslations("evidenceImport.relationship");
  if (entries.length === 0) return null;

  // These are shared only for the current authorized render. Keep source labels server-side.
  const hoursFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const periods = new Map<string, string | null>();
  const periodLabel = periodLabelOf && ((source: string) => {
    if (!periods.has(source)) periods.set(source, periodLabelOf(source));
    return periods.get(source) ?? null;
  });
  const words = {
    t: (k: string, v?: Record<string, string | number>) => t(k as never, v as never),
    h: (k: string, v?: Record<string, string | number>) => h(k as never, v as never),
    role: (s: string) => (ROLES.has(s) ? tRole(s as never) : null),
    sourceKind: (s: string) => (SOURCE_KINDS.has(s) ? tKind(s as never) : null),
    relationship: (s: string) => (RELATIONSHIPS.has(s) ? tRel(s as never) : null),
    hours: (n: number) => hoursFormat.format(n),
    date: (iso: string) => formatUtcDate(iso, locale),
    periodLabel,
  };
  return (
    <section
      id="cv-organization-history"
      className="flex flex-col gap-3 scroll-mt-20"
      data-testid="cv-organization-history"
    >
      <h2 className={headingClassName}>{t("title")}</h2>
      <p className="text-xs text-text-muted" data-testid="cv-organization-history-note">
        {t("note")}
      </p>
      <CvOrganizationHistoryList
        rows={entries.map((e) => ({
          lines: organizationHistoryLines(e, words),
          organization: e.organizationName,
          project: e.project,
          // A group's first dated record is not a continuous employment span.
          year: e.from && formatUtcDate(e.from, locale) ? e.from.slice(0, 4) : null,
        }))}
        bodyClassName={bodyClassName}
        labels={{
          organization: t("organization"),
          project: t("project"),
          year: t("year"),
          proof: t("proof"),
          any: t("any"),
          clear: t("clear"),
          expand: t("expand"),
          collapse: t("collapse"),
          shown: t("shown"),
          none: t("none"),
          contested: t("contested"),
        }}
      />
    </section>
  );
}
