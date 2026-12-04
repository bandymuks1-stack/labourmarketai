"use server";

import "server-only";

import { getWorkspaceContext } from "@/lib/company/active-organization";

export type ActiveWorkspaceRead = { readonly ok: true; readonly activeWorkspaceId: string | null } | { readonly ok: false };

/**
 * The active workspace FOR THIS REQUEST, read through the ONE resolver
 * (`getWorkspaceContext`). For the dashboard's `WorkspaceLinkGuard`: the
 * layout that renders it is kept across client navigation, so its own copy of
 * the active workspace can predate a switch in another tab, on a phone or
 * through MCP. The guard asks here on every navigation to a link that names a
 * workspace. Read-only; it returns only the caller's own pointer and grants
 * nothing.
 */
export async function readActiveWorkspaceIdAction(): Promise<ActiveWorkspaceRead> {
  try {
    const workspace = await getWorkspaceContext();
    return { ok: true, activeWorkspaceId: workspace.activeWorkspaceId };
  } catch {
    return { ok: false };
  }
}
