import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/operations/member-display-names", () => ({
  workerDisplayNamesByProfile: async () => new Map(),
  workerRowsByProfile: async () => new Map(),
}));

import { getOrgMembersData } from "./org-members";

/**
 * `getOrgMembersData` is the people page's canonical members read. A failed
 * `engagement_contexts` read gives no rows; the result must say that read
 * failed, so a caller never presents the empty list as "nobody is a member"
 * (the "Not in a team" group drops people who joined only by invitation).
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const OWNER = "owner";
const MEMBER = {
  id: "e1",
  profile_id: "worker",
  relationship_slug: "employee",
  journal_review_enabled: false,
  profiles: { full_name: "Ana", email: null },
};

function fixture({ membersError = false } = {}) {
  const from = vi.fn((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      in: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: { id: ORG, owner_profile_id: OWNER }, error: null }),
      then(resolve: (result: { data: unknown; error: unknown }) => void) {
        if (table === "engagement_contexts") {
          return resolve(membersError ? { data: null, error: { message: "unavailable" } } : { data: [MEMBER], error: null });
        }
        return resolve({ data: [], error: null });
      },
    };
    return query;
  });
  createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: OWNER } } }) }, from });
}

beforeEach(() => createClient.mockReset());

describe("the organization's canonical members read", () => {
  it("lists the members and says the read answered", async () => {
    fixture();
    const data = await getOrgMembersData("company", "company-a");
    expect(data?.members.map((m) => m.name)).toEqual(["Ana"]);
    expect(data?.membersReadFailed).toBe(false);
  });

  it("marks a failed read as failed instead of an organization with no members", async () => {
    fixture({ membersError: true });
    const data = await getOrgMembersData("company", "company-a");
    expect(data?.members).toEqual([]);
    expect(data?.membersReadFailed).toBe(true);
  });
});
