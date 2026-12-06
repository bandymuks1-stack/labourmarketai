/**
 * Where a plan-limit refusal leads: the plan fold of the account page, naming
 * the organization that refused (`?org=`, the same by-name idiom the people
 * and inbox pages use) so the page can offer that workspace when another one
 * is active. Used only by `components/app/plan-limit-link.tsx`.
 */
export function accountPlanHref(organizationId: string | null | undefined): string {
  return organizationId
    ? `/dashboard/account?org=${encodeURIComponent(organizationId)}#account-plan`
    : "/dashboard/account#account-plan";
}
