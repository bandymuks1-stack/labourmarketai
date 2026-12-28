import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  workspace: vi.fn(), client: vi.fn(), discover: vi.fn(), purchases: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn(), getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: reads.workspace, getActiveOrganizationContext: async () => ({}),
  governedActiveOrganizationId: () => null,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: reads.client }));
vi.mock("@/lib/marketplace/listings", () => ({
  listMyMarketplaceListings: async () => ({ kind: "ok", rows: [] }), discoverMarketplaceListings: reads.discover,
}));
vi.mock("@/lib/marketplace/listing-purchases-read", () => ({ listMyListingPurchases: reads.purchases }));
vi.mock("@/lib/navigation/workspace-notice-labels", () => ({ workspaceNoticeLabels: async () => ({}) }));
vi.mock("@/components/app/organization/workspace-changed-notice", () => ({
  WorkspaceChangedNotice: ({ state }: { state: string }) => createElement("p", { "data-notice": state }),
}));

import ListingsPage from "@/app/[locale]/dashboard/listings/page";
import { ProjectRentalAssignment } from "@/components/app/projects/project-rental-places";

const org = "aaaaaaaa-0000-4000-8000-000000000001";
const other = "bbbbbbbb-0000-4000-8000-000000000002";
const project = "cccccccc-0000-4000-8000-000000000003";
const rental = "dddddddd-0000-4000-8000-000000000004";
const open = (query: Record<string, string | string[]>) => ListingsPage({
  params: Promise.resolve({ locale: "lt" }), searchParams: Promise.resolve(query),
});

beforeEach(() => {
  vi.clearAllMocks();
  reads.workspace.mockResolvedValue({ activeWorkspaceId: org, workspaces: [{ id: org, kind: "organization" }], membershipsComplete: true });
  reads.client.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "reader" } } }) } });
  reads.discover.mockResolvedValue({ kind: "ok", rows: [] });
  reads.purchases.mockResolvedValue({ kind: "ok", buying: [], selling: [] });
});

it.each(["purchase", "assignment"])("guards the %s link before the listings session or rental reads", async (key) => {
  for (const requested of [other, [org, other]]) {
    const page = await open({ tab: "purchases", project, [key]: rental, org: requested });
    expect(renderToStaticMarkup(page)).toContain('data-notice="unavailable"');
  }
  reads.workspace.mockResolvedValue({
    activeWorkspaceId: org, workspaces: [{ id: other, kind: "organization" }], membershipsComplete: true,
  });
  const switchFirst = await open({ tab: "purchases", project, [key]: rental, org: other });
  expect(renderToStaticMarkup(switchFirst)).toContain('data-notice="changed"');
  expect(reads.client).not.toHaveBeenCalled();
  expect(reads.discover).not.toHaveBeenCalled();
  expect(reads.purchases).not.toHaveBeenCalled();
});

it.each([["purchase", "project"], ["assignment", "purchases"]])("forwards the single checked organization to the %s picker", async (key, surface) => {
  const page = await open({ tab: "purchases", project, [key]: rental, org: org.toUpperCase() });
  expect(page.type).toBe(ProjectRentalAssignment);
  expect(page.props).toMatchObject({ org, project, purchase: rental, surface });
});

it.each([{}, { tab: "browse", org: other }, { tab: "mine", org: other }, { tab: "purchases" }])(
  "keeps ordinary listings accessible without a workspace gate for %j", async (query) => {
    const page = await open(query as Record<string, string>);
    expect((page as ReactElement<{ "data-testid"?: string }>).props["data-testid"]).toBe("listings-page");
    expect(reads.workspace).not.toHaveBeenCalled();
    expect(reads.discover).toHaveBeenCalledOnce();
    expect(reads.purchases).toHaveBeenCalledOnce();
  },
);
