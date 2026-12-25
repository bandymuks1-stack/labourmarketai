import { workspaceHref } from "@/lib/navigation/workspace-href";

/**
 * Where a plan-limit refusal leads: the plan fold of the account page, naming
 * the organization that refused (`?org=`, the one workspace param of
 * `workspaceHref`) so the page can offer that workspace when another one is
 * active. Used by `components/app/plan-limit-link.tsx` and the organization's
 * Settings door (`/dashboard/company/settings`).
 */
export function accountPlanHref(organizationId: string | null | undefined): string {
  return workspaceHref("/dashboard/account#account-plan", organizationId);
}
