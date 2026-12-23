import { getTranslations } from "next-intl/server";

import { Link } from "@/lib/i18n/navigation";
import { companySetupHref, type CompanySetupField } from "@/lib/company/company-setup-anchors";
import {
  computeCompanyReadiness,
  type CompanyReadinessField,
  type CompanyReadinessInput,
  type CompanyReadinessStatus,
} from "@/lib/company/company-readiness";

/**
 * Company readiness summary (Stage 5) — derived from the company's OWN existing
 * fields (§3.2). Honest: shows what is still missing for a real hire and never
 * claims "verified" (that is admin-set only). No new schema.
 */

const TONE: Record<CompanyReadinessStatus, string> = {
  incomplete: "border-state-warning/50 bg-state-warning/10 text-state-warning",
  basic: "border-state-amber/50 bg-state-amber/10 text-state-amber",
  hiring_ready: "border-state-success/50 bg-state-success/10 text-state-success",
};

/** Where each missing fact is filled in. */
const SETUP_FIELD: Record<CompanyReadinessField, CompanySetupField> = {
  legal_name: "legal_name",
  country: "country",
  registration_code: "registration_code",
  billing_email: "contact_email",
  activity: "company_type",
};

export async function CompanyReadinessSummary({
  company,
  canEditIdentity,
}: {
  company: CompanyReadinessInput;
  canEditIdentity: boolean;
}) {
  const t = await getTranslations("companyReadiness");
  const r = computeCompanyReadiness(company);

  return (
    <section
      className="card-border flex flex-col gap-3 p-4"
      data-testid="company-readiness"
      data-status={r.status}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-text-primary">
          {t("title")}
        </h2>
        <span
          className={`rounded-sm border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${TONE[r.status]}`}
        >
          {t(`status.${r.status}` as never)}
        </span>
      </div>
      <p className="text-xs text-text-secondary">{t("help")}</p>

      {r.missing.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" data-testid="company-readiness-missing">
          {r.missing.map((m) => (
            <li key={m}>
              {canEditIdentity ? (
              <Link
                href={companySetupHref(SETUP_FIELD[m]) as "/dashboard"}
                className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-3 text-meta text-text-secondary transition-colors hover:border-brand-blue hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                data-testid={`company-readiness-missing-${m}`}
              >
                {t(`fields.${m}` as never)}
              </Link>
              ) : (
                <span className="inline-flex rounded-md border border-ink-500 px-2 py-0.5 text-meta text-text-secondary">
                  {t(`fields.${m}` as never)}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-state-success">{t("allSet")}</p>
      )}

      <p className="font-mono text-meta uppercase tracking-label text-text-muted">
        {r.verified ? t("verified") : t("notVerified")}
      </p>
    </section>
  );
}
