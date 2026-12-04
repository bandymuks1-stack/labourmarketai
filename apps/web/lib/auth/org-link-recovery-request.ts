import "server-only";

import { headers } from "next/headers";

import { orgLinkRecoveryOrganization } from "@/lib/auth/org-link-recovery";
import { DASHBOARD_PATHNAME_HEADER, DASHBOARD_SEARCH_HEADER } from "@/lib/auth/role-gated-routes";
import { getWorkspaceContext } from "@/lib/company/active-organization";

/**
 * A COMPANY PAGE'S FIRST QUESTION (PR #4014 round 3): was it opened by a
 * `?org=` link naming another organization the person governs? Then the
 * dashboard layout admitted it for that reason alone and the destination
 * guard shows "open <org>" INSTEAD of it — so the page renders NOTHING (no
 * read, no control) and returns before its own role gate, which stays
 * unchanged for every other request. The same rule as the layout
 * (`orgLinkRecoveryOrganization`), over the request the middleware described.
 * No header (a request that bypassed the middleware) → false: the gate decides.
 */
export async function companyLinkAwaitsWorkspaceSwitch(): Promise<boolean> {
  const request = await headers();
  const path = request.get(DASHBOARD_PATHNAME_HEADER);
  const search = request.get(DASHBOARD_SEARCH_HEADER);
  if (!path || !search) return false;
  return orgLinkRecoveryOrganization({ path, search, workspace: await getWorkspaceContext() }) !== null;
}
