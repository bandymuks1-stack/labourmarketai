"use client";

import { useAuthOptional } from "@/lib/auth/context";
import { DISPLAYED_WORKSPACE_FIELD } from "@/lib/company/organization-switch";

/**
 * The workspace this screen DISPLAYS — the value the shell rendered with, the
 * same one the chat sends to the dispatcher (`inline-action-form`,
 * `candidates-result`). A switch in THIS tab refreshes it; a switch elsewhere
 * leaves it on the old workspace, which is exactly what lets the server
 * refuse a stale write (`refuseStaleWorkspace`). Undefined outside the
 * dashboard shell (no binding → the server compares nothing).
 */
export function useDisplayedWorkspaceId(): string | undefined {
  return useAuthOptional()?.activeWorkspaceId ?? undefined;
}

/**
 * A form's copy of {@link useDisplayedWorkspaceId}, as a hidden field.
 *
 * `workspaceId`: the workspace the SERVER RENDER that produced the form's
 * content was read in. Pass it when the content (a proposal, a list) comes
 * from a page render rather than the shell: the dashboard shell's value can
 * be a cached render from before a switch in another tab, while the page's
 * own render is what the person is looking at. It wins over the shell value.
 */
export function DisplayedWorkspaceField({ workspaceId: rendered }: { readonly workspaceId?: string | null }) {
  const shell = useDisplayedWorkspaceId();
  const workspaceId = rendered || shell;
  if (!workspaceId) return null;
  return <input type="hidden" name={DISPLAYED_WORKSPACE_FIELD} value={workspaceId} />;
}

/**
 * The displayed workspace for a form whose content is a PAGE render's data
 * (the evidence import: a session, its rows, its records). The value is
 * REQUIRED and has NO shell fallback: the dashboard layout can be a cached
 * render from before a switch-and-back, so only the render that read the
 * data may name the workspace the write is checked against.
 */
export function RenderedWorkspaceField({ workspaceId }: { readonly workspaceId: string }) {
  return <input type="hidden" name={DISPLAYED_WORKSPACE_FIELD} value={workspaceId} />;
}
