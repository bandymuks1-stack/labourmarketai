import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/operations/member-display-names", () => ({ workerDisplayNamesByProfile: async () => new Map() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/operations/org-membership", () => ({
  addOrgMember: vi.fn(), endOrgMembership: vi.fn(), grantOrgManager: vi.fn(), setEngagementJournalReview: vi.fn(),
}));

import { OrgMembersPanel, type OrgMembersPanelLabels } from "@/components/app/org-members-panel";
import { countWorkersWithUnconfirmableWork, readOrgMemberReviewSelection, readOtherEmployeeApprovalCounts } from "./org-members";

const ORG = "11111111-1111-4111-8111-111111111111";
const VIEWER = "viewer";
const EMPLOYEE = { id: "e1", relationship_slug: "employee", profile_id: "worker", journal_review_enabled: false };
const COLLEAGUE = { id: "e2", relationship_slug: "collaborator", profile_id: "colleague", journal_review_enabled: false };
const ENTRY = { id: "record", correction_of: null, engagement_context_id: COLLEAGUE.id };
const LABELS: OrgMembersPanelLabels = {
  title: "", intro: "", reviewOn: "", reviewOff: "", enable: "Enable review", disable: "",
  addTitle: "", addButton: "", noMembers: "", noAddable: "", allAdded: "",
  reviewEnabledBadge: "", reviewDisabledBadge: "Review off", remove: "", removeConfirm: "",
  removeCancel: "", removeReasonLabel: "", ownerLocked: "", removed: "",
  authorityTitle: "", authorityIntro: "", authorityGrant: "", authorityGranted: "",
  roles: { employee: "Employee" },
};

function fixture({
  authorized = true,
  relationError = false,
  entryError = false,
  entries = [ENTRY],
  enabledCount = 0,
} = {}) {
  const queries: [string, string, unknown][] = [];
  const rpc = vi.fn(async (name: string) => ({ data: name === "manages_organization" && authorized, error: null }));
  const members = [
    ...Array.from({ length: enabledCount }, (_, n) => ({ ...EMPLOYEE, id: `enabled-${n}`, journal_review_enabled: true })),
    EMPLOYEE,
    COLLEAGUE,
    { ...EMPLOYEE, id: "self", profile_id: VIEWER },
    { ...EMPLOYEE, id: "enabled", journal_review_enabled: true },
    { ...EMPLOYEE, id: "unconfigured", journal_review_enabled: null },
  ];
  const from = vi.fn((table: string) => {
    let columns = "";
    let head = false;
    let employees = false;
    let onlyOthers = false;
    let reviewDisabled = false;
    let range: [number, number] | undefined;
    const query = {
      select: (value: string, options?: { head?: boolean }) => { columns = value; head = options?.head ?? false; return query; },
      limit: () => query,
      order: () => query,
      range: (from: number, to: number) => { range = [from, to]; return query; },
      eq: (key: string, value: unknown) => {
        employees ||= key === "relationship_slug" && value === "employee";
        queries.push([table, key, value]);
        return query;
      },
      or: (value: string) => { onlyOthers = true; queries.push([table, "or", value]); return query; },
      not: (key: string, operator: string, value: unknown) => {
        reviewDisabled = key === "journal_review_enabled" && operator === "is" && value === true;
        queries.push([table, "not", [key, operator, value]]);
        return query;
      },
      in: (key: string, value: unknown) => { queries.push([table, key, value]); return query; },
      is: (key: string, value: unknown) => { queries.push([table, key, value]); return query; },
      gte: (key: string, value: unknown) => { queries.push([table, key, value]); return query; },
      then(resolve: (result: { data: unknown; error: unknown; count?: number }) => void) {
        if (table === "relationship_types") return resolve({
          data: [{ slug: "employee" }, { slug: "collaborator" }], error: relationError ? "failed" : null,
        });
        if (table === "journal_entries") return resolve({ data: entries, error: entryError ? "failed" : null });
        if (employees) {
          const scoped = members.filter((row) => row.relationship_slug === "employee"
            && (!onlyOthers || row.profile_id !== VIEWER) && (!reviewDisabled || row.journal_review_enabled !== true));
          return resolve({ data: head ? null : range ? scoped.slice(range[0], range[1] + 1) : scoped, error: null, count: scoped.length });
        }
        return resolve({ data: columns === "id" ? [EMPLOYEE, COLLEAGUE] : members, error: null });
      },
    };
    return query;
  });
  const db = { auth: { getUser: async () => ({ data: { user: { id: VIEWER } } }) }, rpc, from };
  createClient.mockResolvedValue(db);
  return { queries, rpc, from, db: db as never };
}

beforeEach(() => createClient.mockReset());

describe("the organization's focused review-disabled membership stations", () => {
  it("lists only other employees with review off, including an unconfigured flag", async () => {
    const { queries, db } = fixture({ enabledCount: 1_200 });
    expect(await readOtherEmployeeApprovalCounts(db, ORG, VIEWER)).toEqual({ total: 1_203, reviewOff: 2 });
    const selection = await readOrgMemberReviewSelection(ORG, "off");
    expect(selection).toMatchObject({
      kind: "ready", members: [{ engagementId: EMPLOYEE.id, reviewEnabled: false }, { engagementId: "unconfigured" }],
    });
    expect(queries).toContainEqual(["engagement_contexts", "organization_id", ORG]);
    expect(queries).toContainEqual(["engagement_contexts", "status", "active"]);
    expect(queries).toContainEqual(["engagement_contexts", "relationship_slug", "employee"]);
    expect(queries).toContainEqual(["engagement_contexts", "or", "profile_id.is.null,profile_id.neq.viewer"]);
    expect(queries).toContainEqual(["engagement_contexts", "not", ["journal_review_enabled", "is", true]]);
    expect(queries.some(([table]) => table === "journal_entries")).toBe(false);
  });

  it("uses the same distinct active recorded engagements for the counter and its destination", async () => {
    const { queries } = fixture({ entries: [ENTRY, { ...ENTRY, id: "second" }] });
    const count = await countWorkersWithUnconfirmableWork(ORG);
    const selection = await readOrgMemberReviewSelection(ORG, "recorded");
    expect(count).toBe(1);
    expect(selection).toMatchObject({ kind: "ready", members: [{ engagementId: COLLEAGUE.id, role: "collaborator" }] });
    expect(queries.filter(([table, key]) => table === "journal_entries" && key === "deleted_at")).toHaveLength(2);
    expect(queries.filter(([table, key]) => table === "journal_entries" && key === "superseded_by")).toHaveLength(2);
    expect(queries.filter(([table, key]) => table === "journal_entries" && key === "created_at")).toHaveLength(2);
  });

  it("keeps no recorded work, unreadable data and lost authority distinct", async () => {
    fixture({ entries: [] });
    expect(await readOrgMemberReviewSelection(ORG, "recorded")).toEqual({ kind: "ready", members: [] });
    fixture({ entryError: true });
    expect(await countWorkersWithUnconfirmableWork(ORG)).toBeNull();
    expect(await readOrgMemberReviewSelection(ORG, "recorded")).toEqual({ kind: "unreadable" });
    fixture({ relationError: true });
    expect(await readOrgMemberReviewSelection(ORG, "off")).toEqual({ kind: "unreadable" });
    const { from } = fixture({ authorized: false });
    expect(await readOrgMemberReviewSelection(ORG, "off")).toEqual({ kind: "unavailable" });
    expect(from).not.toHaveBeenCalled();
  });

  it("renders the existing review action without unrelated membership controls", async () => {
    fixture();
    const selection = await readOrgMemberReviewSelection(ORG, "off");
    if (selection.kind !== "ready") throw new Error("Expected admitted rows");
    const out = renderToStaticMarkup(createElement(OrgMembersPanel, {
      orgId: ORG, members: selection.members, addable: [], reviewOnly: true,
      labels: LABELS,
    }));
    expect(out).toContain('data-testid="toggle-review-e1"');
    expect(out).not.toContain('data-testid="remove-member-');
    expect(out).not.toContain('data-testid="org-add-member-select"');
    expect(out).not.toContain('data-testid="org-confirmation-authority"');
  });
});
