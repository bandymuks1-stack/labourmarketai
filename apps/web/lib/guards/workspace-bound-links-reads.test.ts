import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const ORG = "0a1b2c3d-0000-4000-8000-000000000001";
const OTHER = "0a1b2c3d-0000-4000-8000-000000000002";
const STRANGER = "0a1b2c3d-0000-4000-8000-00000000ffff";

const reads = vi.hoisted(() => ({ active: "", calls: 0, complete: undefined as boolean | undefined }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => {
    reads.calls += 1;
    return {
      activeWorkspaceId: reads.active,
      membershipsComplete: reads.complete,
      workspaces: [
        { id: "personal", kind: "personal", name: "", accentIndex: 0 },
        { id: "0a1b2c3d-0000-4000-8000-000000000001", kind: "organization", name: "A", accentIndex: 0, relationship: "manager" },
        { id: "0a1b2c3d-0000-4000-8000-000000000002", kind: "organization", name: "B", accentIndex: 0, relationship: "employee" },
      ],
    };
  },
}));
vi.mock("@/lib/auth/context", () => ({ useAuthOptional: () => ({ activeWorkspaceId: "shell-cached" }) }));
vi.mock("@/lib/navigation/workspace-notice-labels", () => ({
  workspaceNoticeLabels: async () => ({ changed: "changed", unavailable: "unavailable", open: "open", opening: "opening", error: "error", home: "home" }),
}));
vi.mock("@/components/app/organization/workspace-changed-notice", () => ({
  WorkspaceChangedNotice: (props: { state: string; organizationId?: string; unavailableDestination?: { href: string } }) =>
    createElement("p", { "data-state": props.state, "data-org": props.organizationId ?? "", "data-home": props.unavailableDestination?.href ?? "" }),
}));

import { workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { DisplayedWorkspaceField } from "@/components/app/workspace/displayed-workspace-field";

/**
 * PR #4014 round 4: the destination gate is SERVER-side and reads the active
 * workspace in the same request as the page's own reads (no client read that
 * can predate a switch). And a form whose content a page rendered carries
 * THAT render's workspace, not the dashboard shell's possibly cached one.
 */
describe("workspaceLinkGate: the same-request destination gate", () => {
  const html = (el: unknown) => (el ? renderToStaticMarkup(el as never) : null);

  beforeEach(() => {
    reads.active = OTHER;
    reads.calls = 0;
    reads.complete = undefined;
  });

  it("no `org`, or a page that answers it itself: the page, with no read", async () => {
    expect(await workspaceLinkGate("/dashboard/company/needs", Promise.resolve({ view: "x" }))).toBeNull();
    expect(await workspaceLinkGate("/dashboard/company/people", { org: ORG, view: "members", review: "off" })).toBeNull();
    // Not an organization destination: the account-wide queues and personal pages.
    expect(await workspaceLinkGate("/dashboard/absences", { org: ORG })).toBeNull();
    expect(await workspaceLinkGate("/dashboard/inbox/counterparty", { org: ORG })).toBeNull();
    // Participation-scoped across organizations (round 5): never gated.
    expect(await workspaceLinkGate("/dashboard/communication", { org: ORG })).toBeNull();
    expect(await workspaceLinkGate("/dashboard/learning", { org: ORG })).toBeNull();
    expect(reads.calls).toBe(0);
  });

  it("People outside its exact member review mode: B active, `?org=A&view=team&review=off` → the gate's notice (round 7)", async () => {
    const roleGate = vi.fn(async () => undefined);
    for (const query of [
      { org: ORG, view: "team", review: "off" },
      { org: ORG, review: "off" },
      { org: ORG, view: "members", review: "other" },
    ]) {
      const out = html(await workspaceLinkGate("/dashboard/company/people", query, { roleGate }));
      expect(out, JSON.stringify(query)).toContain('data-testid="workspace-link-guard"');
      expect(out, JSON.stringify(query)).toContain('data-state="changed"');
      expect(out, JSON.stringify(query)).toContain(`data-org="${ORG}"`);
    }
  });

  it("the link's workspace is active: the page", async () => {
    reads.active = ORG;
    expect(await workspaceLinkGate("/dashboard/planning", Promise.resolve({ org: ORG }))).toBeNull();
  });

  it("another of the person's organizations: the switch INSTEAD of the page", async () => {
    const out = html(await workspaceLinkGate("/dashboard/projects/abc", Promise.resolve({ org: [ORG] })));
    expect(out).toContain('data-testid="workspace-link-guard"');
    expect(out).toContain('data-state="changed"');
    expect(out).toContain(`data-org="${ORG}"`);
  });

  it("after the switch the same request shape renders the page (the notice disappears)", async () => {
    expect(await workspaceLinkGate("/dashboard/planning", { org: ORG })).not.toBeNull();
    reads.active = ORG; // switchWorkspaceAction moved the pointer and revalidated the layout
    expect(await workspaceLinkGate("/dashboard/planning", { org: ORG })).toBeNull();
  });

  it("an organization that is not theirs: unavailable, with the way home", async () => {
    const out = html(await workspaceLinkGate("/dashboard/projects", { org: STRANGER }));
    expect(out).toContain('data-state="unavailable"');
    expect(out).toContain('data-home="/dashboard"');
  });

  it("not in an INCOMPLETE membership list: try again, never unavailable (round 5)", async () => {
    reads.complete = false;
    const out = html(await workspaceLinkGate("/dashboard/projects", { org: STRANGER }));
    expect(out).toContain('data-state="read-failed"');
    expect(out).not.toContain('data-state="unavailable"');
    // A listed membership is still offered while the list is incomplete.
    expect(html(await workspaceLinkGate("/dashboard/projects", { org: ORG }))).toContain('data-state="changed"');
  });

  it("company pages: the role gate runs first, except for the admitted recovery case", async () => {
    const roleGate = vi.fn(async () => "viewer");
    // Governs A (manager), stands in B: the admitted recovery, no role gate first.
    expect(html(await workspaceLinkGate("/dashboard/company/needs", { org: ORG }, { roleGate }))).toContain('data-state="changed"');
    expect(roleGate).not.toHaveBeenCalled();
    // An employee-only membership, or a stranger: the role refusal decides first.
    reads.active = ORG;
    await workspaceLinkGate("/dashboard/company/needs", { org: OTHER }, { roleGate });
    expect(roleGate).toHaveBeenCalledTimes(1);
    await workspaceLinkGate("/dashboard/company/needs", { org: STRANGER }, { roleGate });
    expect(roleGate).toHaveBeenCalledTimes(2);
    // No mismatch: the gate leaves the role gate to the page.
    await workspaceLinkGate("/dashboard/company/needs", { org: ORG }, { roleGate });
    expect(roleGate).toHaveBeenCalledTimes(2);
  });

  it("a refusing role gate stops before any notice", async () => {
    reads.active = ORG;
    const refused = new Error("NEXT_REDIRECT");
    await expect(workspaceLinkGate("/dashboard/company/needs", { org: OTHER }, { roleGate: async () => { throw refused; } }))
      .rejects.toBe(refused);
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
