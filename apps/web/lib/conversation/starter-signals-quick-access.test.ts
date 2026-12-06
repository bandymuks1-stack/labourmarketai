import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ROLLUP_OPEN_DEMAND_STATUSES } from "@/lib/company/org-demand-rollup";
import { DEMAND_KIND_OR_FILTER } from "@/lib/demand/market-direction";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { loadCompanyStarterContext } from "./starter-signals";

vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyContext: async () => ({ kind: "ok", companyId: "company-a", organizationId: "org-a" }),
}));
vi.mock("@/lib/company/company-setup", () => ({
  getAccessibleCompanyById: async () => ({ kind: "ok", row: { companyType: "construction", legalName: "Example" } }),
}));
vi.mock("@/lib/company/active-organization", () => ({
  getActiveOrganizationContext: async () => ({ activeOrganization: null }),
}));
vi.mock("@/lib/organizations/capability-read", () => ({ readOrganizationCapabilities: async () => [] }));
vi.mock("@/lib/agency/bridge-read", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const activeProjects = [{ id: "p3", title: "Active project" }, { id: "p2", title: "Legacy project" }];
const openNeeds = [{ id: "n1", title: "Hiring workers" }];

let requests: Request[];
let failProjects: boolean;

beforeEach(() => {
  requests = [];
  failProjects = false;
  const client = createSupabaseClient<Database>("http://localhost:54321", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    // Node 20 has no native WebSocket. These mocked HTTP reads never open Realtime.
    realtime: { transport: class {} as never },
    global: {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        requests.push(request);
        const table = new URL(request.url).pathname.split("/").at(-1);
        if (table === "projects" && failProjects) {
          return new Response(JSON.stringify({ message: "Unavailable" }), { status: 400 });
        }
        const data = table === "projects"
          ? [{ id: "completed-project", organization: { active_projects: activeProjects } }]
          : table === "customer_requests"
            ? [{ id: "legacy-request", organization: { open_needs: openNeeds } }]
            : [];
        const contentRange = table === "projects" ? "0-0/8" : table === "customer_requests" ? "0-0/4" : "*/0";
        return new Response(request.method === "HEAD" ? null : JSON.stringify(data), {
          headers: { "content-range": contentRange, "content-type": "application/json" },
        });
      },
    },
  });
  vi.mocked(createClient).mockResolvedValue(client);
});

function requestFor(table: string) {
  const calls = requests.filter((request) => new URL(request.url).pathname.endsWith("/" + table));
  expect(calls).toHaveLength(1);
  const request = calls[0];
  expect(request.headers.get("prefer")).toBe("count=exact");
  return { method: request.method, query: Object.fromEntries(new URL(request.url).searchParams) };
}

describe("company home quick access", () => {
  it("uses the two existing exact counts and requests a separately bounded active-project embed", async () => {
    const context = await loadCompanyStarterContext({ quickAccessOrganizationId: "org-a", quickAccessProjectsAdmitted: true });
    expect(requests).toHaveLength(3); // Projects, needs, and the existing roster count.
    expect(context.homeQuickAccess).toEqual({ projects: activeProjects, needs: openNeeds });
    expect(context.signals).not.toHaveProperty("homeQuickAccess");
    expect(context.signals.facts).toMatchObject({ projects: 8, openDemands: 4 });

    const projects = requestFor("projects");
    expect(projects.method).toBe("GET");
    expect(projects.query).toEqual({
      select: "id,organization:organizations!projects_organization_id_fkey(active_projects:projects!projects_organization_id_fkey(id,title))",
      organization_id: "eq.org-a",
      record_state: "neq.duplicate",
      limit: "1",
      "organization.active_projects.organization_id": "eq.org-a",
      "organization.active_projects.record_state": "neq.duplicate",
      "organization.active_projects.or": "(status.is.null,status.neq.completed)",
      "organization.active_projects.order": "created_at.desc,id.desc",
      "organization.active_projects.limit": "3",
    });

    const needs = requestFor("customer_requests");
    expect(needs.method).toBe("GET");
    expect(needs.query).toEqual({
      select: "id,organization:organizations!customer_requests_organization_id_fkey(open_needs:customer_requests!customer_requests_organization_id_fkey(id,title))",
      organization_id: "eq.org-a",
      or: "(" + DEMAND_KIND_OR_FILTER + ")",
      status: "in.(" + ROLLUP_OPEN_DEMAND_STATUSES.join(",") + ")",
      limit: "1",
      "organization.open_needs.organization_id": "eq.org-a",
      "organization.open_needs.kind": "eq.company_request",
      "organization.open_needs.status": "in.(" + ROLLUP_OPEN_DEMAND_STATUSES.join(",") + ")",
      "organization.open_needs.payload->>help_type": "is.null",
      "organization.open_needs.payload->>privacy_request_type": "is.null",
      "organization.open_needs.or": "(payload->>source.is.null,payload->>source.neq.privacy_self_service)",
      "organization.open_needs.order": "created_at.desc,id.desc",
      "organization.open_needs.limit": "3",
    });
  });

  it.each([undefined, "org-b"])("retains HEAD counts for absent or mismatched workspace %s", async (quickAccessOrganizationId) => {
    const context = await loadCompanyStarterContext({ quickAccessOrganizationId, quickAccessProjectsAdmitted: true });
    expect(requests).toHaveLength(3);
    expect(context.homeQuickAccess).toBeUndefined();
    expect(context.signals.facts).toMatchObject({ projects: 8, openDemands: 4 });
    expect(requestFor("projects")).toEqual({
      method: "HEAD",
      query: { select: "id", organization_id: "eq.org-a", record_state: "neq.duplicate" },
    });
    expect(requestFor("customer_requests")).toEqual({
      method: "HEAD",
      query: {
        select: "id",
        organization_id: "eq.org-a",
        or: "(" + DEMAND_KIND_OR_FILTER + ")",
        status: "in.(" + ROLLUP_OPEN_DEMAND_STATUSES.join(",") + ")",
      },
    });
  });

  it("counts projects and lists eligible needs when the project detail route does not admit the stored role", async () => {
    const context = await loadCompanyStarterContext({ quickAccessOrganizationId: "org-a" });
    expect(requests).toHaveLength(3);
    expect(requestFor("projects").method).toBe("HEAD");
    expect(requestFor("customer_requests").method).toBe("GET");
    expect(context.signals.facts).toMatchObject({ projects: 8, openDemands: 4 });
    expect(context.homeQuickAccess).toEqual({ projects: [], needs: openNeeds });
  });

  it("leaves a failed project count unknown and keeps independently read needs", async () => {
    failProjects = true;
    const context = await loadCompanyStarterContext({ quickAccessOrganizationId: "org-a", quickAccessProjectsAdmitted: true });
    expect(context.signals.facts).toMatchObject({ projects: null, openDemands: 4 });
    expect(context.homeQuickAccess).toEqual({ projects: [], needs: openNeeds });
  });
});
