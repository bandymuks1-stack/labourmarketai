import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ createAndSendInvitations: vi.fn(), createShareableInvitationAction: vi.fn() }));
vi.mock("@/lib/invitations/actions", () => actions);
vi.mock("@/components/marketing/locale-switcher", () => ({ NATIVE_LOCALE_NAMES: {} }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

import { InvitePanel } from "@/components/app/invite-panel";
import { workerInviteHref } from "@/lib/navigation/work-areas";

describe("organization-scoped employee invitation navigation", () => {
  it("opens the receiving form on the second company even when another is listed first", () => {
    const first = "5cd6f919-f1a2-4978-a0aa-9e89cf090001";
    const active = "5cd6f919-f1a2-4978-a0aa-9e89cf090002";
    const url = new URL(workerInviteHref(active), "https://example.test");
    expect(url.pathname).toBe("/dashboard/network");
    const q = url.searchParams;
    const html = renderToStaticMarkup(createElement(InvitePanel, {
      locale: "lt",
      organizations: [{ id: first, name: "First company" }, { id: active, name: "Current company" }],
      projects: [],
      defaultType: q.get("type") ?? undefined,
      defaultOrganizationId: q.get("org") ?? undefined,
      defaultOpen: q.get("invite") === "1",
    }));
    const orgSelect = html.match(/<select[^>]+data-testid="invite-organization"[^>]*>[\s\S]*?<\/select>/)?.[0] ?? "";
    expect(orgSelect).toContain(`<option value="${active}" selected="">Current company</option>`);
    expect(orgSelect).toContain(`<option value="${first}">First company</option>`);
    expect(html).toContain('<option value="join_as_employee" selected="">');
    expect(actions.createAndSendInvitations).not.toHaveBeenCalled();
    expect(actions.createShareableInvitationAction).not.toHaveBeenCalled();
  });

  it("encodes the organization ID as a single query value", () => {
    const url = new URL(workerInviteHref("org&invite=0"), "https://example.test");
    expect(url.searchParams.get("org")).toBe("org&invite=0");
    expect(url.searchParams.getAll("invite")).toEqual(["1"]);
  });
});
