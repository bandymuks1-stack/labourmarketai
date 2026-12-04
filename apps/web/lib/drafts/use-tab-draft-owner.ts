"use client";

import { useAuthOptional } from "@/lib/auth/context";

/** The tab-draft owner key (`lib/drafts/tab-draft.ts`): `<user id>:<workspace id>`. */
export function tabDraftOwner(userId: string, workspaceId: string | null | undefined): string {
  return `${userId}:${workspaceId || "personal"}`;
}

/**
 * The signed-in person's tab-draft owner for one workspace, from the
 * dashboard's own session context. Null outside it or when nobody is signed
 * in: a draft is then neither kept nor restored.
 */
export function useTabDraftOwner(workspaceId: string | null | undefined): string | null {
  const userId = useAuthOptional()?.user?.id ?? null;
  return userId ? tabDraftOwner(userId, workspaceId) : null;
}
