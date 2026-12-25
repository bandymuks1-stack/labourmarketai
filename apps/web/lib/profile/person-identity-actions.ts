"use server";

import { addRole, switchActiveRole } from "@/lib/auth/actions";

/**
 * "Turn on person profile" — the one control the profile's non-worker notice
 * offers. It adds the person identity through the existing atomic `add_role`
 * path (idempotent) and makes it the active one through the existing switch,
 * which also clears the organization pointer (ONE POINTER RULE). No new role
 * logic lives here: it only joins the two canonical actions, so the page
 * re-renders as the person's own profile.
 */
export async function turnOnPersonProfileAction(): Promise<void> {
  await addRole("worker");
  await switchActiveRole("worker");
}
