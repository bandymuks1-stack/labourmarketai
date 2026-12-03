import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { projectsCapped, type WorkerProjectsData } from "../../../mobile/src/capability-shapes";

/**
 * `worker.projects.list` caps the projects it names (WORKER_PROJECTS_CHAT_LIMIT,
 * active first). The phone's My projects said "only your first projects are
 * shown" only when ACTIVE projects were left out, so a person whose hidden
 * projects were ended ones saw a capped list pass for all of them. The read
 * now sends the total, and the phone compares against it.
 */
const REPO = join(__dirname, "..", "..", "..", "..");
const loader = readFileSync(join(REPO, "apps/web/lib/conversation/worker-projects.ts"), "utf8");
const screen = readFileSync(join(REPO, "apps/mobile/app/(shell)/projects.tsx"), "utf8");

type Ok = Extract<WorkerProjectsData, { kind: "ok" }>;
const project = (id: string, assignmentStatus: "active" | "ended") =>
  ({ projectId: id, title: id, place: null, assignmentStatus, asks: [], instruction: null }) as Ok["projects"][number];

describe("the capped project list says when projects are left out", () => {
  it("the read sends every project's count, ended included", () => {
    expect(loader).toContain("totalCount: rows.length,");
  });

  it("ended projects left out count as capped", () => {
    const shown = [1, 2, 3, 4, 5].map((n) => project(`a${n}`, "active"));
    expect(projectsCapped({ kind: "ok", projects: shown, activeCount: 5, totalCount: 7 })).toBe(true);
    expect(projectsCapped({ kind: "ok", projects: shown, activeCount: 5, totalCount: 5 })).toBe(false);
  });

  it("an older server without a total falls back to the active count", () => {
    const shown = [project("a1", "active"), project("e1", "ended")];
    expect(projectsCapped({ kind: "ok", projects: shown, activeCount: 2 })).toBe(true);
    expect(projectsCapped({ kind: "ok", projects: shown, activeCount: 1 })).toBe(false);
  });

  it("the screen uses the rule", () => {
    expect(screen).toContain("{projectsCapped(data) ? (");
  });
});
