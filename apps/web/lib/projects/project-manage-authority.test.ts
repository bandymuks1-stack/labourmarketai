import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { createClient } from "@/lib/supabase/server";
import { callerManagesProject } from "./project-manage-authority";

const rpc = vi.fn();
const read = (p: string) => readFileSync(p, "utf8");
const P = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const DIR = "app/[locale]/dashboard/projects/[id]";

describe("who gets a project's manager pages", () => {
  beforeEach(() => {
    rpc.mockReset();
    vi.mocked(createClient).mockResolvedValue({ rpc } as unknown as Awaited<ReturnType<typeof createClient>>);
  });

  it("is the database's answer about THIS project; an unreadable answer is neither yes nor no", async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null });
    expect(await callerManagesProject(P(1))).toBe(true);
    expect(rpc).toHaveBeenCalledWith("can_manage_project", { p_project_id: P(1) });
    rpc.mockClear();
    expect(await callerManagesProject("not-a-project")).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await callerManagesProject(P(2))).toBe(false);
    rpc.mockResolvedValueOnce({ data: true, error: { code: "57014" } });
    await expect(callerManagesProject(P(3))).rejects.toThrow("project_manage_authority_unreadable:57014");
    rpc.mockRejectedValueOnce(new Error("network"));
    await expect(callerManagesProject(P(4))).rejects.toThrow("network");
  });

  it("the project page, its operations and its report all ask it before reading the manager view", () => {
    for (const [file, reader] of [
      [`${DIR}/page.tsx`, "await getProjectStadium(id)"],
      [`${DIR}/operations/page.tsx`, "await getOperationsCentre(id)"],
      [`${DIR}/operations/report/route.ts`, "await getProjectOperations(id)"],
    ] as const) {
      const src = read(file);
      expect(src.indexOf("callerManagesProject(id)"), file).toBeGreaterThan(0);
      expect(src.indexOf("callerManagesProject(id)"), file).toBeLessThan(src.indexOf(reader));
      expect(src, `${file}: the acting identity alone decides nothing`).not.toContain("MANAGER_ROLES");
    }
  });
});
