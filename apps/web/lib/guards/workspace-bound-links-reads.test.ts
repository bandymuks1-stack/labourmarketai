import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const reads = vi.hoisted(() => ({ active: "org-a" as string, fail: false }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => {
    if (reads.fail) throw new Error("read failed");
    return { activeWorkspaceId: reads.active, workspaces: [] };
  },
}));
vi.mock("@/lib/auth/context", () => ({ useAuthOptional: () => ({ activeWorkspaceId: "shell-cached" }) }));

import { readActiveWorkspaceIdAction } from "@/lib/company/active-workspace-read-action";
import { DisplayedWorkspaceField } from "@/components/app/workspace/displayed-workspace-field";

/**
 * PR #4014 review: the two reads a stale copy must never replace.
 *  - the link guard asks the ONE resolver for the active workspace on each
 *    navigation (the dashboard layout is kept across client navigation);
 *  - a form whose content a page rendered carries THAT render's workspace,
 *    not the dashboard shell's possibly cached one.
 */
describe("the per-navigation active workspace read", () => {
  beforeEach(() => {
    reads.active = "org-a";
    reads.fail = false;
  });

  it("returns the workspace active for this request, after a switch elsewhere too", async () => {
    expect(await readActiveWorkspaceIdAction()).toEqual({ ok: true, activeWorkspaceId: "org-a" });
    reads.active = "org-b";
    expect(await readActiveWorkspaceIdAction()).toEqual({ ok: true, activeWorkspaceId: "org-b" });
  });

  it("a failed read is said, never answered with a guessed workspace", async () => {
    reads.fail = true;
    expect(await readActiveWorkspaceIdAction()).toEqual({ ok: false });
  });
});

describe("the displayed workspace field", () => {
  it("carries the page render's workspace over the shell's", () => {
    const html = renderToStaticMarkup(createElement(DisplayedWorkspaceField, { workspaceId: "org-page" }));
    expect(html).toContain('value="org-page"');
    expect(html).not.toContain("shell-cached");
  });

  it("falls back to the shell when the form has no page render to name", () => {
    expect(renderToStaticMarkup(createElement(DisplayedWorkspaceField, {}))).toContain('value="shell-cached"');
  });
});
