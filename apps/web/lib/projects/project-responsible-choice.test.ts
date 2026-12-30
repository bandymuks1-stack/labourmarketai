import { beforeEach, describe, expect, it, vi } from "vitest";

import { setProjectResponsibleAction } from "./project-admin-actions";
import { getProjectManageFacts, projectResponsibleChoice, projectResponsibleOptions } from "./responsible";

const { rpc, read } = vi.hoisted(() => ({ rpc: vi.fn(), read: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "manager" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: read }) }) }),
    rpc,
  }),
}));

const project = "00000000-0000-4000-8000-000000000001";
const replacement = "00000000-0000-4000-8000-000000000002";
const form = (...values: string[]) => {
  const data = new FormData();
  data.set("projectId", project);
  data.set("locale", "lt");
  for (const value of values) data.append("profileId", value);
  return data;
};

beforeEach(() => {
  read.mockReset();
  rpc.mockReset().mockResolvedValue({ data: "updated", error: null });
});

describe("project responsibility", () => {
  const labels = { none: "vacant", assigned: "assigned", unavailable: "unknown" };
  const members = [{ profileId: replacement, name: "R" }];

  it("offers a readable employee once by profile without exposing other engagement records", () => {
    const staff = projectResponsibleOptions(members, [
      { profileId: replacement, name: "same person" },
      { profileId: "employee", name: "E" },
      { profileId: "employee", name: "E" },
      { profileId: "private", name: "—" },
    ]);
    expect(staff).toEqual([...members, { profileId: "employee", name: "E" }]);
    expect(projectResponsibleChoice("employee", staff, labels).name).toBe("E");
  });

  it("keeps an assigned person outside the bounded membership list without exposing their id", () => {
    const current = "hidden";
    const view = projectResponsibleChoice(current, members, labels);
    expect(view).toEqual({ name: "assigned", key: "unlisted", editable: true, choices: [
      { value: "keep", label: "assigned" },
      { value: "clear", label: "vacant" },
      { value: replacement, label: "R" },
    ] });
    expect(projectResponsibleChoice(current, [], labels).editable).toBe(true);
    expect(projectResponsibleChoice(current, null, labels)).toMatchObject({ name: "assigned", editable: false });
    expect(projectResponsibleChoice(undefined, members, labels)).toMatchObject({ name: "unknown", editable: false });
    expect(projectResponsibleChoice(null, members, labels).choices).toEqual([
      { value: "keep", label: "vacant" }, { value: replacement, label: "R" },
    ]);
    expect(projectResponsibleChoice(replacement, members, labels).key).toBe(replacement);
    expect(projectResponsibleChoice(replacement, members, labels).choices).toEqual([
      { value: "keep", label: "R" }, { value: "clear", label: "vacant" },
    ]);
  });

  it("preserves organization fallback without inventing a vacant position", async () => {
    read.mockResolvedValueOnce({ error: { code: "42703" } })
      .mockResolvedValueOnce({ data: { organization_id: "org" } });
    const row = await getProjectManageFacts(project);
    expect(row?.organizationId).toBe("org");
    expect(row?.responsibleProfileId).toBeUndefined();
  });

  it("distinguishes an explicit database null from a failed read", async () => {
    read.mockResolvedValueOnce({ data: { organization_id: "org", responsible_profile_id: null } })
      .mockRejectedValueOnce(new Error("network"));
    expect((await getProjectManageFacts(project))?.responsibleProfileId).toBeNull();
    expect(await getProjectManageFacts(project)).toBeNull();
  });

  it("does not write for an untouched selection or missing, blank or duplicate input", async () => {
    await expect(setProjectResponsibleAction(form("keep"))).resolves.toBeUndefined();
    for (const data of [form(), form(""), form("  "), form("clear", replacement)]) {
      await expect(setProjectResponsibleAction(data)).rejects.toThrow("notice=invalid");
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([["clear", ""], [replacement, replacement]])("sends an explicit %s through the existing RPC", async (input, value) => {
    await expect(setProjectResponsibleAction(form(input))).rejects.toThrow("notice=updated");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("set_project_responsible_v1", {
      p_project_id: project, p_profile_id: value,
    });
  });
});
