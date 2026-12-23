import { ChevronDown } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { PRE_PAYMENT_PLANS, type FeatureKey } from "@/lib/billing/plans";
import { limitFor, planIncludes } from "@/lib/billing/entitlements";
import { FEATURE_ENFORCEMENT } from "@/lib/billing/readiness";

/**
 * WHAT EACH PLAN COVERS, as one comparison that opens on a tap (design-public-01).
 * The cards above carry the plans, prices and actions; this repeats none of them.
 *
 * DERIVED FROM THE REGISTRY, NEVER HAND-WRITTEN (guard-pinned by
 * lib/guards/billing-readiness.test.ts): the rows come from `plan.entitlements` in
 * lib/billing/plans.ts and the limits from FEATURE_ENFORCEMENT in
 * lib/billing/readiness.ts, so the table cannot drift from what the server enforces.
 * i18n supplies only the labels, keyed by the same FeatureKey set.
 */
export async function PrePaymentPlanBoundary() {
  const t = await getTranslations("planBoundary");
  // Neither the internal administrator plan (staff tooling) nor a deferred plan (not
  // offered; its functions are free today) can be chosen by a visitor.
  const plans = PRE_PAYMENT_PLANS.filter((plan) => plan.audience !== "admin" && plan.launch !== "deferred").map((plan) => ({
    plan,
    // Only what the plan declares: `false` entries are never claimed.
    features: (Object.keys(plan.entitlements) as FeatureKey[]).filter((key) => planIncludes(plan, key)),
  }));
  const rows = [...new Set(plans.flatMap((p) => p.features))];

  return (
    <section className="mx-auto max-w-container px-6 pb-6 sm:px-12" data-testid="plan-boundary">
      <details className="group rounded-2xl border border-ink-600 bg-surface-1/60" data-testid="plan-boundary-features">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 rounded-2xl p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue [&::-webkit-details-marker]:hidden">
          <h2 className="font-display text-xl font-bold tracking-tightest text-text-primary">{t("title")}</h2>
          <ChevronDown
            aria-hidden
            className="size-5 shrink-0 text-text-secondary transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="overflow-x-auto px-5 pb-5">
          <table className="w-full min-w-[40rem] border-collapse text-left text-sm" data-features-from="plans-registry">
            <thead>
              <tr className="border-b border-ink-600">
                <th scope="col" className="py-3 pr-4 font-medium text-text-muted">
                  {t("featuresLabel")}
                </th>
                {plans.map(({ plan }) => (
                  <th key={plan.slug} scope="col" className="px-3 py-3 font-semibold text-text-primary" data-plan-slug={plan.slug}>
                    {t(`plans.${plan.slug}` as never)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((key) => {
                const enforcement = FEATURE_ENFORCEMENT[key];
                return (
                  <tr key={key} className="border-b border-ink-600/60 align-top last:border-b-0">
                    <th scope="row" className="py-2.5 pr-4 font-normal text-text-secondary">
                      {t(`features.${key}` as never)}
                    </th>
                    {plans.map(({ plan, features }) => {
                      if (!features.includes(key)) {
                        return (
                          <td key={plan.slug} className="px-3 py-2.5 text-text-muted">
                            –
                          </td>
                        );
                      }
                      // A figure is shown only where the server enforces it: an
                      // unenforced one would announce a limit nobody has.
                      const limit = enforcement.kind === "server_gate" ? limitFor(plan, key) : null;
                      return (
                        <td key={plan.slug} className="px-3 py-2.5 text-text-primary">
                          {enforcement.kind === "declared_boundary_only"
                            ? t("enforcement.declared_boundary_only")
                            : limit !== null
                              ? t("limitValue", { count: limit })
                              : "✓"}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
