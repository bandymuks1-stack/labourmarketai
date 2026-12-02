import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A PLAN LIMIT SAYS WHERE TO GO (register 7.2, 7.13, 7.22). The free-plan
 * open-need limit and the booking feature gate used to answer with a sentence
 * only ("activate the plan in your organization account", "see your plan in
 * the account settings") and no way to get there. Each refusal now carries
 * ONE link to the plan fold of the account page, `#account-plan`, which the
 * page's `DetailsHashOpener` opens on arrival. No price, no purchase and no
 * billing logic is touched here: the link only leads to what the account page
 * already shows.
 */
const web = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");
const TARGET = "/dashboard/account#account-plan";

describe("plan limits link to the plan", () => {
  it("the account page holds the target fold and opens it from the hash", () => {
    const page = read("app/[locale]/dashboard/account/page.tsx");
    expect(page).toMatch(/<DetailsHashOpener targetId="account-plan" \/>/);
    expect(page).toMatch(/<Fold id="account-plan"/);
  });

  it("the open-need limit in the demand form links to the plan (free plan only)", () => {
    const src = read("components/app/demand-request-button.tsx");
    expect(src).toContain(`href="${TARGET}"`);
    expect(src).toMatch(/state === "limitUpgrade" \? \(\s*<Link href="\/dashboard\/account#account-plan"/);
  });

  it("the same limit in the chat form links to the plan, and only that refusal does", () => {
    const src = read("components/app/conversation/inline-action-form.tsx");
    expect(src).toContain(`href="${TARGET}"`);
    expect(src).toContain('planLink: res.code === "over_open_need_limit_upgrade"');
  });

  it("the booking gate links to the plan", () => {
    const src = read("components/app/propose-booking-button.tsx");
    expect(src).toContain(`href="${TARGET}"`);
    expect(src).toContain('data-testid="propose-booking-plan-link"');
  });

  it("the link label is the account page's own plan title in every catalog that has the namespace", () => {
    for (const loc of ["da", "de", "en", "lt", "nl", "pl", "ru", "sv", "uk"]) {
      const j = JSON.parse(read(`messages/${loc}.json`));
      expect(j.bookings.propose.seePlan, loc).toBe(j.accountPlan.title);
    }
  });
});
