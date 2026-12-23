import "server-only";
import { cache } from "react";

import { isUuid } from "@/lib/organization-evidence/evidence-media-model";
import { createClient } from "@/lib/supabase/server";

/**
 * MAY THE CALLER MANAGE THIS PROJECT — the database's own answer
 * (`can_manage_project`: the owner of its company, an active governing
 * membership or managing engagement in ITS organization, or a platform
 * admin). The manager pages ask it of the project itself: an acting
 * `company` identity elsewhere is no authority here, and a manager acting
 * as `worker` does not lose it.
 *
 * A failed read is neither yes nor no: it throws, so the page offers "try
 * again" instead of telling a manager they have no access.
 */
export const callerManagesProject = cache(async function callerManagesProject(projectId: string): Promise<boolean> {
  // A malformed address names no project: a plain no, nothing to try again.
  if (!isUuid(projectId)) return false;
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("can_manage_project", { p_project_id: projectId });
  if (error) throw new Error(`project_manage_authority_unreadable:${error.code ?? "unknown"}`);
  return data === true;
});
