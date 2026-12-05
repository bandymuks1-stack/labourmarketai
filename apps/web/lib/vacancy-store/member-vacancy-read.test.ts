import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { memberVacancyReadOf } from "./member-vacancy-read";
import type { StoredPublicVacancyV1 } from "./vacancy-read";

const PAGE = join(__dirname, "../../app/[locale]/(marketing)/jobs/[id]/page.tsx");

describe("member read of a public job (decision 0022)", () => {
  it("only a real not_found means the ad is gone", () => {
    expect(memberVacancyReadOf({ status: "not_found" })).toEqual({ status: "not_found" });
    expect(memberVacancyReadOf({ status: "not_provisioned" })).toEqual({ status: "unavailable" });
    const vacancy = { id: "v" } as unknown as StoredPublicVacancyV1;
    expect(memberVacancyReadOf({ status: "ok", vacancy })).toEqual({ status: "ok", vacancy });
  });

  it("the page renders a failed member read as unavailable, never as closed", () => {
    const src = readFileSync(PAGE, "utf8");
    // A thrown read is unavailable, not "no member row".
    expect(src).toMatch(/\.catch\(\(\): MemberVacancyRead => \(\{ status: "unavailable" \}\)\)/);
    // The unavailable branch comes before the closed branch.
    const unavailable = src.indexOf('data-testid="public-job-member-unavailable"');
    const closed = src.indexOf('data-testid="public-job-closed"');
    expect(unavailable).toBeGreaterThan(0);
    expect(closed).toBeGreaterThan(unavailable);
    expect(src).toContain('user && memberRead.status === "unavailable" ?');
  });
});
