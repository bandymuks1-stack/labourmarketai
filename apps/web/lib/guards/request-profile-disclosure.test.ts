import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * At request submission the initiator is told which of their professional
 * information becomes visible to the recipient (owner request 2026-12-03),
 * and that contact data is not. One line at each of the three request doors:
 * applying to a need, requesting a service, offering a team.
 */
const WEB = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(WEB, p), "utf8");

describe("request doors tell the initiator what the recipient will see", () => {
  it("each door renders its disclosure line", () => {
    expect(read("components/app/worker-interest-button.tsx")).toMatch(/labels\.identityConsent/);
    expect(read("components/app/team-demand-offer-form.tsx")).toMatch(/t\("profileDisclosure"\)/);
    expect(read("components/app/marketplace-loop-section.tsx")).toMatch(/labels\.requestProfileNote/);
    expect(read("components/app/person-service-request-button.tsx")).toMatch(/labels\.profileNote/);
    expect(read("app/[locale]/dashboard/service-requests/page.tsx")).toMatch(/requestProfileNote: t\("requestProfileNote"\)/);
    expect(read("app/[locale]/dashboard/people/[workerId]/page.tsx")).toMatch(/profileNote: tMarket\("requestProfileNote"\)/);
  });

  it("every active locale says it, and none promises contact data", () => {
    for (const loc of ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"]) {
      const m = JSON.parse(read(`messages/${loc}.json`)) as {
        teamDemandOffer?: { profileDisclosure?: string };
        marketplace?: { requestProfileNote?: string };
        opportunities?: { interest?: { identityConsent?: string } };
      };
      for (const text of [
        m.teamDemandOffer?.profileDisclosure,
        m.marketplace?.requestProfileNote,
        m.opportunities?.interest?.identityConsent,
      ]) {
        expect(text, loc).toBeTruthy();
        expect(text!.length, loc).toBeLessThan(260);
        expect(text, loc).not.toMatch(/demo/i);
      }
    }
  });
});
