import { describe, expect, it, vi } from "vitest";

/**
 * OI-194 (owner, 2026-12-09) — THE FOUR CASES, pinned so the tool wording
 * cannot drift. People and AI agents read the same text; each case maps to an
 * EXISTING mechanism:
 *   1. looking for workers          → demand_create_* intent hire_workers,
 *      opportunityType employment / temporary_assignment / project_work /
 *      internship / apprenticeship (or omitted)
 *   2. looking for a subcontractor  → demand_create_* intent hire_workers,
 *      opportunityType subcontract / service_request (still a NEED)
 *   3. offering own people / teams  → demand_create_* intent partner,
 *      no opportunityType (refused as intent_direction_conflict)
 *   4. offering subcontracting services → service_offering_create
 * Asserted on what the MCP server publishes (lib/mcp/toolset.ts).
 */
vi.mock("server-only", () => ({}));

import { listCapabilities } from "@/lib/capabilities/registry";
import { toolDefsOf } from "@/lib/mcp/toolset";
import { OPPORTUNITY_TYPES } from "@/lib/demand/structured-demand-v2";

const tools = new Map(toolDefsOf(listCapabilities()).map((t) => [t.name, t]));
const tool = (name: string) => {
  const t = tools.get(name);
  if (!t) throw new Error(`tool ${name} is not published`);
  return t;
};
const prop = (name: string, field: string) =>
  ((tool(name).inputSchema.properties as Record<string, { description?: string }>)[field]?.description ?? "");

const WORKER_TYPES = ["employment", "temporary_assignment", "project_work", "internship", "apprenticeship"];
const SUBCONTRACTOR_TYPES = ["subcontract", "service_request"];

describe("the four cases are told apart in the published MCP tools", () => {
  it("the closed opportunity-type set is exactly the worker types plus the subcontractor types", () => {
    expect([...OPPORTUNITY_TYPES].sort()).toEqual([...WORKER_TYPES, ...SUBCONTRACTOR_TYPES].sort());
  });

  it("demand_create_draft is titled as a need for workers or a subcontractor and names all four cases", () => {
    const t = tool("demand_create_draft");
    expect(t.title).toBe("Publish a need: workers or a subcontractor");
    expect(t.title).not.toMatch(/worker-need/i);
    const d = t.description ?? "";
    expect(d).toContain(
      "(1) looking for workers = intent hire_workers, opportunityType employment / temporary_assignment / project_work / internship / apprenticeship (or omitted)",
    );
    expect(d).toContain(
      "(2) looking for a subcontractor = intent hire_workers, opportunityType subcontract or service_request (still a need, shown to agencies and subcontractors)",
    );
    expect(d).toContain(
      "(3) offering this organization's own people or teams as workforce = intent partner, no opportunityType (partner together with opportunityType is refused as intent_direction_conflict)",
    );
    expect(d).toContain("(4) offering subcontracting services is NOT this tool: use service_offering_create");
    // The token behaviour is still stated.
    expect(d).toContain("one-time confirmation token");
    expect(d).toContain("demand_create_confirm with this exact draft and token");
  });

  it("both demand_create tools describe intent and opportunityType the same way", () => {
    for (const name of ["demand_create_draft", "demand_create_confirm"]) {
      const intent = prop(name, "intent");
      expect(intent, name).toContain("hire_workers (default) = this organization NEEDS people, a team or a subcontractor");
      expect(intent, name).toContain("looking for workers, or looking for a subcontractor");
      expect(intent, name).toContain("partner = this organization OFFERS its own people or teams (workforce supply)");
      expect(intent, name).toContain('partner never means "looking for a partner"');
      expect(intent, name).toContain("To offer subcontracting services, use service_offering_create");

      const type = prop(name, "opportunityType");
      expect(type, name).toContain("only with intent hire_workers");
      expect(type, name).toContain(
        "Looking for workers: employment, temporary_assignment, project_work, internship or apprenticeship",
      );
      expect(type, name).toContain("Looking for a subcontractor: subcontract or service_request (still a need)");
      expect(type, name).toContain("With intent partner it is refused (intent_direction_conflict)");
    }
  });

  it("demand_create_confirm, demand_list and the service-offering tools agree with the split", () => {
    const confirm = tool("demand_create_confirm");
    expect(confirm.title).toBe("Confirm publishing the need (workers or a subcontractor)");
    expect(confirm.description).toContain("Subcontracting services are offered with service_offering_create");

    const list = tool("demand_list");
    expect(list.title).toBe("This organization's needs (workers or subcontractors)");
    expect(list.description).toContain("looking for workers or for a subcontractor");
    expect(list.description).toContain("An agency's own supply offer is never listed as a need");

    const create = tool("service_offering_create");
    expect(create.description).toContain("OFFERS a service, including subcontracting services");
    expect(create.description).toContain(
      "looking for workers or for a subcontractor is demand_create_draft with intent hire_workers",
    );
    expect(create.description).toContain(
      "offering the organization's own people or teams as workforce is demand_create_draft with intent partner",
    );

    const discover = tool("service_offering_discover");
    expect(discover.description).toContain("including subcontracting services");
    expect(discover.description).toContain("A need for workers or a subcontractor is not here");
  });
});
