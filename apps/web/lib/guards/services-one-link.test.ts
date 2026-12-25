import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ServiceRequestsPage from "@/app/[locale]/dashboard/service-requests/page";

const fixture = vi.hoisted(() => ({ discover: vi.fn(), incoming: vi.fn(), outgoing: vi.fn(), own: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
  setRequestLocale: vi.fn(),
}));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: { href: string; children: ReactNode; "data-testid"?: string }) =>
    createElement("a", { href, "data-testid": props["data-testid"] }, children),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) } }),
}));
vi.mock("@/lib/marketplace/service-requests", () => ({
  listDiscoverableOfferings: fixture.discover,
  listIncomingRequests: fixture.incoming,
  listOutgoingRequests: fixture.outgoing,
  getServiceRequestsSeenAt: async () => "2026-11-29T00:00:00Z",
}));
vi.mock("@/lib/services/service-offerings", () => ({ listOwnServiceOfferings: fixture.own }));
vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyContext: async () => ({ kind: "unavailable" }),
}));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: vi.fn() }));
vi.mock("@/lib/commercial/commercial", () => ({ supportsServiceRequestProposals: vi.fn() }));
vi.mock("@/components/app/organization/organization-doors-server", () => ({ OrganizationDoorsServer: () => null }));
vi.mock("@/components/app/telemetry-view", () => ({ TelemetryView: () => null }));
vi.mock("@/components/ui/premium-action-card", () => ({ PremiumActionDeck: () => null }));
vi.mock("@/components/app/mark-service-requests-seen", () => ({ MarkServiceRequestsSeen: () => null }));
vi.mock("@/components/app/collaboration-checks-note", () => ({ CollaborationChecksNote: () => null }));
vi.mock("@/components/app/marketplace-loop-section", () => ({
  MarketplaceLoopSection: ({ discoverable, incoming, view, filter, labels }: {
    discoverable: unknown[]; incoming: unknown[]; view: string; filter: { active: boolean };
    labels: { discoverEmptyCta: string; incomingEmptyCta: string | null };
  }) => createElement("section", { "data-view": view, "data-incoming": incoming.length },
    view === "all" && !discoverable.length && !filter.active
      ? createElement("a", { href: "/dashboard/services", "data-testid": "discover-service-link" }, labels.discoverEmptyCta)
      : null,
    view === "all" && !incoming.length && labels.incomingEmptyCta
      ? createElement("a", { href: "/dashboard/services", "data-testid": "incoming-service-link" }, labels.incomingEmptyCta)
      : null,
  ),
}));

/**
 * ONE "MANAGE THE SERVICES YOU OFFER" LINK (owner P0 2026-11-24, decision
 * 0032). The empty marketplace page showed it three times: in the empty
 * discover list, in the empty incoming list and as a quiet line below. Now
 * exactly one shows: the discover list's when that list is empty; otherwise
 * the incoming list's when the caller has no active service; otherwise the
 * quiet line.
 */
const section = readFileSync(join(__dirname, "..", "..", "components/app/marketplace-loop-section.tsx"), "utf8");
const page = readFileSync(join(__dirname, "..", "..", "app/[locale]/dashboard/service-requests/page.tsx"), "utf8");

describe("the services link shows once", () => {
  it("each placement yields to the one before it", () => {
    expect(page).toMatch(/const discoverCarriesServicesLink = discoverable\.length === 0 && !filter\.active;/);
    expect(page).toMatch(/const incomingCarriesServicesLink = !focused && !discoverCarriesServicesLink && ownActive === 0 &&\s*inc\.kind === "ok" && inc\.rows\.length === 0/);
    expect(page).toMatch(/incomingEmptyCta: incomingCarriesServicesLink \? t\("linkToServices"\) : null/);
    expect(page).toMatch(/\{!focused && !discoverCarriesServicesLink && !incomingCarriesServicesLink \? \(\s*<Link\s+href=\{"\/dashboard\/services"/);
    expect(page).toMatch(/const view =\s*incomingOnly \? "incoming"\s*: !newsOnly \? "all"/);
    expect(section).toMatch(/view === "all" && <section/);
    expect(section).toContain('testId="marketplace-incoming-empty"');
    expect(section).toContain('labels.incomingEmptyCta');
  });
});

describe("services management recovery at the real page entry point", () => {
  const markup = async (view?: string) => renderToStaticMarkup(await ServiceRequestsPage({
    params: Promise.resolve({ locale: "en" }),
    searchParams: Promise.resolve({ view }),
  }));

  beforeEach(() => {
    fixture.discover.mockResolvedValue({ kind: "ok", rows: [{ category: null }] });
    fixture.incoming.mockResolvedValue({ kind: "ok", rows: [{ status: "declined" }] });
    fixture.outgoing.mockResolvedValue({ kind: "ok", rows: [] });
    fixture.own.mockResolvedValue({ kind: "ok", rows: [] });
  });

  it("keeps a single management link when an inactive provider has incoming history", async () => {
    const html = await markup();
    expect(html.match(/href="\/dashboard\/services"/g)).toHaveLength(1);
    expect(html).toContain('data-testid="requests-to-services-link"');
  });

  it("keeps the existing empty-state placements without duplicating the management link", async () => {
    fixture.incoming.mockResolvedValue({ kind: "ok", rows: [] });
    const inboxEmpty = await markup();
    expect(inboxEmpty.match(/href="\/dashboard\/services"/g)).toHaveLength(1);
    expect(inboxEmpty).toContain('data-testid="incoming-service-link"');
    fixture.discover.mockResolvedValue({ kind: "ok", rows: [] });
    const discoverEmpty = await markup();
    expect(discoverEmpty.match(/href="\/dashboard\/services"/g)).toHaveLength(1);
    expect(discoverEmpty).toContain('data-testid="discover-service-link"');
  });

  it.each(["responses", "updates", "incoming-pending"])("keeps the %s notice free of the management link", async (view) => {
    expect(await markup(view)).not.toContain('href="/dashboard/services"');
  });

  it("news on both lists opens both, news on one opens that one (6.23)", async () => {
    const outcome = (by: "buyer" | "provider") => ({
      cancelledAt: "2026-12-01T00:00:00Z", cancelledBy: by, cancelReason: null,
      completedAt: { buyer: null, provider: null }, problemAt: { buyer: null, provider: null },
      problem: { buyer: null, provider: null },
    });
    const old = { status: "accepted", respondedAt: "2026-11-01T00:00:00Z", outcome: null };
    fixture.incoming.mockResolvedValue({ kind: "ok", rows: [old, { ...old, outcome: outcome("buyer") }] });
    expect(await markup("updates")).toContain('data-view="incoming" data-incoming="1"');
    fixture.outgoing.mockResolvedValue({ kind: "ok", rows: [{ ...old, outcome: outcome("provider") }] });
    expect(await markup("updates")).toContain('data-view="both"');
    expect(await markup("responses")).toContain('data-view="both"');
    fixture.incoming.mockResolvedValue({ kind: "ok", rows: [old] });
    expect(await markup("updates")).toContain('data-view="outgoing"');
  });
});
