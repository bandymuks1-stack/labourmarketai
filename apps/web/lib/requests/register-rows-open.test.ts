import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** A row of the organization's request register opens its approval (owner order 2026-12-22). */
describe("request register", () => {
  it("opens the request's own approval page; a request without one stays plain", () => {
    const src = readFileSync(join(__dirname, "../../app/[locale]/dashboard/network/requests-section.tsx"), "utf8");
    expect(src).toMatch(/r\.workflowInstanceId \? \(\s*<Link\s*href=\{workflowApprovalsHref\(r\.workflowInstanceId\)/);
    expect(src).toMatch(/relative flex min-h-11[^"]*"\s*data-testid=\{`requests-register-\$\{r\.id\}`\}/);
  });
});
