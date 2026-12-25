import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A MANAGER RECORDS HOURS ONLY FOR THEIR OWN CREW, ON THEIR OWN SITES
 * (audit 2026-10-20). The insert policy checks only manages_organization, so
 * a forged worker id put hours on an unrelated person's record. The manual
 * action now checks the same crew and site lists the page offers and the
 * import already checked.
 *
 * 2026-12-19: the check and the insert live in the ONE write core
 * (`allocations-core.ts`), which the page action and the assistant capability
 * both run. The same assertions hold there, and no door reaches the table
 * around them.
 */
const read = (...p: string[]) => readFileSync(resolve(__dirname, "..", ...p), "utf8");
const src = read("work-hours", "allocations-core.ts");
const action = read("work-hours", "allocations-actions.ts");
const capability = read("capabilities", "work-hours-capabilities.ts");

describe("manual hours are recorded only for this company's crew and active sites", () => {
  const start = src.indexOf("export async function checkAllocationRecord");
  const fn = src.slice(start);
  it("the core is found", () => {
    expect(start).toBeGreaterThan(-1);
  });
  it("reads the crew and the sites before the insert", () => {
    const check = fn.indexOf("listActiveCompanyWorkers(ctx.companyId)");
    expect(check).toBeGreaterThan(-1);
    expect(fn.indexOf('.from("work_hour_allocations")')).toBeGreaterThan(check);
  });
  it("refuses a worker not on the crew, a site not active, and an unreadable list", () => {
    expect(fn).toMatch(/if \(crew\.kind !== "ok" \|\| objects\.kind !== "ok"\) return \{ status: "error" \};/);
    expect(fn).toMatch(/crew\.rows\.some\(\(w\) => w\.workerId === workerId\)\) return \{ status: "invalid", field: "worker" \}/);
    expect(fn).toMatch(/o\.id === workObjectId && o\.status === "active"/);
  });
  it("the write runs the check first and stops on its refusal", () => {
    const write = src.slice(src.indexOf("export async function recordAllocation("));
    const check = write.indexOf("await checkAllocationRecord(input)");
    expect(check).toBeGreaterThan(-1);
    expect(write).toMatch(/if \(checked\.status !== "ready"\) return checked;/);
    expect(write.indexOf('.from("work_hour_allocations")')).toBeGreaterThan(check);
    // One insert in the whole core: no second path past the check.
    expect(src.match(/\.insert\(/g)).toHaveLength(1);
  });
  it("the page action records through the core and holds no insert of its own", () => {
    const fn = action.slice(action.indexOf("export async function recordAllocationAction"), action.indexOf("export async function recordCorrectionAction"));
    expect(fn).toMatch(/const result = await recordAllocation\(\{/);
    expect(action).not.toMatch(/\.insert\(/);
  });
  it("the assistant capability records through the core and never touches the table", () => {
    expect(capability).toMatch(/const result = await recordAllocation\(coreInput\(input\)\);/);
    expect(capability).not.toMatch(/\.from\(|\.insert\(|\.rpc\(|createClient|createAdminClient/);
  });
});
