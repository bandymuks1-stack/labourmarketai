import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { PublicBusinessProfile } from "@/lib/company/public-profile-model";
import { businessProfileJsonLd } from "@/lib/seo/business-profile-json-ld";
import { jsonLdScript } from "@/lib/seo/json-ld";

const base: PublicBusinessProfile = {
  id: "00000000-0000-4000-8000-000000000001",
  displayName: "Statybos UAB",
  tagline: "Mūro ir apdailos darbai",
  description: "Ilgas aprašymas",
  country: "LT",
  website: "statybos.example",
  contactEmail: "info@statybos.example",
  contactPhone: "+37060000000",
};

describe("public business page structured data", () => {
  it("one Organization about this organization, on its own page URL and @id", () => {
    const ld = businessProfileJsonLd({ locale: "lt", slug: "statybos", profile: base });
    expect(ld["@type"]).toBe("Organization");
    expect(ld.url).toBe("https://labourmarket.ai/lt/business/statybos");
    expect(ld["@id"]).toBe("https://labourmarket.ai/lt/business/statybos#organization");
    expect(ld.name).toBe("Statybos UAB");
    expect(ld.description).toBe("Mūro ir apdailos darbai");
    expect(ld.address).toEqual({ "@type": "PostalAddress", addressCountry: "LT" });
    expect(ld.sameAs).toEqual(["https://statybos.example/"]);
  });

  it("never carries the contact e-mail or phone", () => {
    const text = JSON.stringify(businessProfileJsonLd({ locale: "en", slug: "s", profile: base }));
    expect(text).not.toContain("info@statybos.example");
    expect(text).not.toContain("+37060000000");
  });

  it("an unsafe website is no sameAs, and absent fields are left out, not invented", () => {
    const ld = businessProfileJsonLd({
      locale: "en",
      slug: "s",
      profile: { ...base, website: "javascript:alert(1)", tagline: null, description: null, country: null },
    });
    expect(ld).not.toHaveProperty("sameAs");
    expect(ld).not.toHaveProperty("description");
    expect(ld).not.toHaveProperty("address");
  });

  it("a name that tries to close the script element stays data", () => {
    const html = jsonLdScript(
      businessProfileJsonLd({ locale: "en", slug: "s", profile: { ...base, displayName: "</script><script>x()</script>" } }),
    );
    expect(html).not.toContain("</script>");
  });

  it("an unknown locale falls back to an active one", () => {
    const ld = businessProfileJsonLd({ locale: "xx", slug: "s", profile: base });
    expect(String(ld.url)).toMatch(/^https:\/\/labourmarket\.ai\/[a-z]{2}\/business\/s$/);
  });

  it("the page renders it only on the default view (the team view returns before it)", () => {
    const page = readFileSync(join(__dirname, "..", "..", "app/[locale]/business/[slug]/page.tsx"), "utf8");
    const teamReturn = page.indexOf("return <CompanyTeamProfile");
    const script = page.indexOf("businessProfileJsonLd({ locale, slug, profile })");
    expect(teamReturn).toBeGreaterThan(-1);
    expect(script).toBeGreaterThan(teamReturn);
    expect(page).toContain("jsonLdScript(businessProfileJsonLd(");
  });
});
