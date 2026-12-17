import "server-only";
import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

/**
 * MAY THE CALLER MANAGE THIS PROJECT — the database's own answer
 * (`can_manage_project`: the owner of its company, an active governing
 * membership or managing engagement in ITS organization, or a platform
 * admin). The manager pages ask it of the project itself: an acting
 * `company` identity elsewhere is no authority here, and a manager acting
 * as `worker` does not lose it. A failed read is not authority.
 */
export const callerManagesProject = cache(async function callerManagesProject(projectId: string): Promise<boolean> {
  try {
    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc("can_manage_project", { p_project_id: projectId });
    if (error) console.error("[projects] manage authority read failed:", error.code);
    return !error && data === true;
  } catch {
    return false;
  }
});
