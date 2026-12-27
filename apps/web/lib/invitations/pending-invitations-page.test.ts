import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import NetworkPage from "@/app/[locale]/dashboard/network/page";

const { incoming, roster } = vi.hoisted(() => ({ incoming: vi.fn(), roster: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "worker" } } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/invitations/network", () => ({ listInvitationsForMe: incoming, readIncomingInvitationById: vi.fn() }));
vi.mock("@/lib/worker/invitations", () => ({ listMyPendingWorkerInvitationsResult: roster }));
vi.mock("@/lib/worker/invitation-actions", () => ({ acceptWorkerInvitationAction: vi.fn() }));
vi.mock("@/lib/invitations/actions", () => ({}));
vi.mock("next/navigation", async (orig) => ({
  ...(await orig<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: () => null, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async (scope: string | { namespace: string }) => (key: string) =>
    `${typeof scope === "string" ? scope : scope.namespace}.${key}`,
}));
vi.mock("next-intl", async (orig) => ({
  ...(await orig<typeof import("next-intl")>()),
  useTranslations: (scope: string) => (key: string) => `${scope}.${key}`,
}));

const addressed = {
  id: "12345678-1234-4321-8765-123456789012", invitationType: "join_organization", relationshipSlug: null,
  organizationName: "Addressed company", projectTitle: null, inviterName: null, personalMessage: null,
  createdAt: "2026-12-01T10:00:00Z", expiresAt: "2027-01-30T00:00:00Z",
};

async function render(invitation?: string) {
  const page = await NetworkPage({
    params: Promise.resolve({ locale: "lt" }),
    searchParams: Promise.resolve({ view: "pending-invitations", invitation }),
  });
  return renderToStaticMarkup(page);
}

beforeEach(() => {
  vi.clearAllMocks();
  incoming.mockResolvedValue({ status: "ok", items: [] });
  roster.mockResolvedValue({ status: "ok", items: [] });
});

describe("the pending invitations destination from activity", () => {
  it("explains an empty inbox only when both invitation systems answered", async () => {
    const html = await render();
    expect(html).toContain("conversation.chat.invitationsEmpty");
    expect(html).not.toContain(">0<");
    expect(html).not.toContain("incoming-invitations-retry");
  });

  it.each(["partial", "error"])("offers a retry instead of empty for a %s roster read", async (status) => {
    roster.mockResolvedValue({ status, items: [] });
    const html = await render();
    expect(html).toContain("auth.notifications.recordReadFailed");
    expect(html).toContain('data-testid="incoming-invitations-retry"');
    expect(html).not.toContain("conversation.chat.invitationsEmpty");
  });

  it("keeps actionable roster and canonical rows alongside a partial-read notice", async () => {
    incoming.mockResolvedValue({ status: "ok", items: [addressed] });
    roster.mockResolvedValue({ status: "partial", items: [{ kind: "agency", orgId: "agency-a", orgName: "Agency", note: null, invitedAt: addressed.createdAt }] });
    const html = await render();
    expect(html).toContain("Addressed company");
    expect(html).toContain("worker-invitation-accept-agency-agency-a");
    expect(html).toContain("incoming-invitations-retry");
    expect(html).not.toContain("conversation.chat.invitationsEmpty");
  });

  it("a failed canonical read offers retry without looking up roster identities", async () => {
    incoming.mockResolvedValue({ status: "error" });
    const html = await render();
    expect(html).toContain("auth.notifications.recordReadFailed");
    expect(html).toContain("incoming-invitations-retry");
    expect(html).not.toContain("conversation.chat.invitationsEmpty");
    expect(roster).not.toHaveBeenCalled();
  });

  it("keeps the existing proof prompt and never reads the roster for an unverified mailbox", async () => {
    incoming.mockResolvedValue({ status: "email_unverified" });
    const html = await render();
    expect(html).toContain("verify-email");
    expect(html).not.toContain("conversation.chat.invitationsEmpty");
    expect(html).not.toContain("incoming-invitations-retry");
    expect(roster).not.toHaveBeenCalled();
  });

  it("preserves the unavailable notice for a focused invitation", async () => {
    const html = await render(addressed.id);
    expect(html).toContain('data-testid="network-invitation-gone"');
    expect(html).not.toContain("conversation.chat.invitationsEmpty");
  });
});
