import { Link } from "@/lib/i18n/navigation";
import { companySetupHref } from "@/lib/company/company-setup-anchors";

/** The organization's type. Whoever may change it presses it to change it. */
export function CompanyTypeChip({ label, canEditIdentity }: { readonly label: string; readonly canEditIdentity: boolean }) {
  const chip =
    "inline-flex items-center rounded-sm border border-brand-cyan/40 bg-brand-cyan/5 font-mono text-meta uppercase tracking-label text-text-muted";
  return canEditIdentity ? (
    <Link
      href={companySetupHref("company_type") as "/dashboard"}
      className={`${chip} min-h-11 px-3 transition-colors hover:border-brand-cyan hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan`}
      data-testid="company-dashboard-type-chip"
    >
      {label}
    </Link>
  ) : (
    <span className={`${chip} px-2 py-0.5`} data-testid="company-dashboard-type-chip">
      {label}
    </span>
  );
}
