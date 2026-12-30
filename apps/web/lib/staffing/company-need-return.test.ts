import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { companyNeedPasswordLink } from "@/lib/staffing/company-need-auth-return";
import { getSafeReturnPath, isSafeReturnPath } from "@/lib/auth/redirect";
import {
  COMPANY_NEED_RETURN_MAX_CHARS,
  companyNeedLocaleSwitchSuffix,
  companyNeedReturnPath,
  parseCompanyNeedPrefill,
} from "@/lib/staffing/company-need-prefill";

/**
 * SIGNING IN FROM THE PUBLIC NEED FORM COMES BACK TO IT, WITH WHAT WAS TYPED
 * (employer path P0 2026-11-15). The form's sign-in and sign-up links had no
 * `next`, so a person who signed in mid-form landed on the dashboard and the need
 * they had typed was gone.
 */

const form = (values: Record<string, string>) => (name: string) => values[name] ?? "";

const TYPED = {
  company_name: "UAB Pavyzdys",
  contact_person: "Vardenis Pavardenis",
  contact_email: "vardenis@example.com",
  profession: "",
  country: "SE",
  number_of_workers: "4",
  expected_duration: "3 mėnesiai",
  description: "Reikia keturių plytelių klojėjų objektui Stokholme.",
  engagement_model: "subcontracting",
};

describe("changing language during a public company need return", () => {
  const suffix = (next: string) => `?next=${encodeURIComponent(next)}`;
  const values = form({ ...TYPED, profession: "tiler" });
  const search = "?from=companies_need_subcontracting";
  const lt = companyNeedReturnPath("lt", values, search);

  it.each(["/auth/login", "/auth/signup"])("%s retains the form's sign-in prefill", (path) => {
    const en = companyNeedReturnPath("en", values, search);
    expect(companyNeedLocaleSwitchSuffix(path, suffix(lt + "&contact_email=private"), "lt", "en")).toBe(suffix(en));
    expect(companyNeedLocaleSwitchSuffix(path, suffix(en), "en", "lt")).toBe(suffix(lt));
    expect(companyNeedLocaleSwitchSuffix(path, suffix("/lt/company-need"), "lt", "de")).toBe(suffix("/de/company-need"));
    expect(companyNeedLocaleSwitchSuffix(path, suffix("/lt/company-need?number_of_workers=100000"), "lt", "en"))
      .toBe(suffix("/en/company-need?number_of_workers=100000"));
  });

  it("only the approved recovery selections cross the password request", () => {
    const safe = "/en/company-need?number_of_workers=4&engagement=subcontracting&from=companies_need_subcontracting";
    expect(companyNeedLocaleSwitchSuffix("/auth/forgot-password", suffix(lt), "lt", "en")).toBe(suffix(safe));
  });

  it("leaves other route state byte-for-byte intact", () => {
    const cases = [
      ["/auth/login", suffix("/lt/dashboard/journal")], ["/auth/login", suffix("/lt/invite/opaque")],
      ["/auth/login", suffix("//elsewhere.invalid")], ["/auth/signup", suffix("/de/company-need")],
      ["/auth/login", suffix("/lt/company-need/other")], ["/auth/signup", suffix(lt + "#fragment")],
      ["/auth/login", suffix(lt + "x".repeat(1001))], ["/auth/login", suffix(lt) + "&next=duplicate"],
      ["/auth/signup", suffix(lt) + "&invite=opaque"], ["/auth/forgot-password", suffix(lt) + "&type=recovery"],
      ["/auth/forgot-password", suffix(lt) + "#access_token=opaque"], ["/auth/callback", suffix(lt)],
      ["/auth/reset-password", suffix(lt)], ["/other", "?filter=%20#anchor"],
    ];
    for (const [path, original] of cases) expect(companyNeedLocaleSwitchSuffix(path, original, "lt", "en")).toBe(original);
    expect(companyNeedLocaleSwitchSuffix("/auth/login", suffix(lt), "lt", "lt")).toBe(suffix(lt));
  });
});

describe("the return path carries public selections without free text", () => {
  it("only bounded public selections read back through the prefill parser", () => {
    const value = companyNeedReturnPath("lt", form(TYPED), "?from=landing_entry");
    const [path, query] = value.split("?");
    expect(path).toBe("/lt/company-need");
    expect(parseCompanyNeedPrefill(new URLSearchParams(query))).toEqual({
      country: "SE",
      numberOfWorkers: 4,
      engagement: "subcontracting",
      entry: "landing_entry",
    });
  });

  it.each(["1000", "1001", "100000"])("preserves %s workers on the direct and password-request return", (workers) => {
    const next = companyNeedReturnPath("lt", form({ ...TYPED, number_of_workers: workers }));
    const destination = (url: string) => new URL(url, "https://example.test").searchParams;
    expect(parseCompanyNeedPrefill(destination(next)).numberOfWorkers).toBe(Number(workers));
    const request = companyNeedPasswordLink("/auth/forgot-password", "lt", next);
    const back = companyNeedPasswordLink("/auth/login", "lt", destination(request).get("next"));
    const safe = "/lt/company-need?number_of_workers=" + workers + "&engagement=subcontracting";
    expect(destination(request).get("next")).toBe(safe);
    expect(destination(back).get("next")).toBe(safe);
    expect(parseCompanyNeedPrefill(destination(safe)).numberOfWorkers).toBe(Number(workers));
  });

  it.each(["0", "100001", "999999", "0000001", "1.5", "-2", "1e3", "3x"])("discards a malformed or out-of-range count %s", (workers) => {
    const next = "/lt/company-need?number_of_workers=" + workers;
    expect(parseCompanyNeedPrefill(new URLSearchParams(next.split("?")[1])).numberOfWorkers).toBeUndefined();
    expect(companyNeedPasswordLink("/auth/forgot-password", "lt", next)).toBe("/auth/forgot-password?next=%2Flt%2Fcompany-need");
  });

  it("never a name, an e-mail address or a phone number", () => {
    const value = companyNeedReturnPath("lt", form({ ...TYPED, contact_phone: "+37060000000" }));
    for (const leak of ["UAB", "Pavyzdys", "Vardenis", "example.com", "%40", "3706", "company_name", "contact_"]) {
      expect(value, leak).not.toContain(leak);
    }
  });

  it("untouched defaults are not carried; an empty form returns to the bare form", () => {
    expect(companyNeedReturnPath("en", form({ number_of_workers: "1", engagement_model: "employment" }))).toBe(
      "/en/company-need",
    );
  });

  it("only a valid page id travels as `from`", () => {
    expect(companyNeedReturnPath("en", form({}), "?from=Bad%20Value")).toBe("/en/company-need");
    expect(companyNeedReturnPath("en", form({}), "?from=calculator")).toBe("/en/company-need?from=calculator");
  });

  it("even long text stays out of the signed-in URL, keeping the other answers", () => {
    // Lithuanian letters grow sixfold when encoded; this is the worst realistic case.
    const long = "ąčęėįšųūž ".repeat(120);
    const value = companyNeedReturnPath("lt", form({ ...TYPED, description: long }));
    expect(value.length).toBeLessThanOrEqual(COMPANY_NEED_RETURN_MAX_CHARS);
    expect(isSafeReturnPath(value)).toBe(true);
    expect(getSafeReturnPath(value, "lt")).toBe(value);
    const prefill = parseCompanyNeedPrefill(new URLSearchParams(value.split("?")[1]));
    expect(prefill.country).toBe("SE");
    expect(prefill.numberOfWorkers).toBe(4);
    expect(prefill.description).toBeUndefined();
    expect(prefill.expectedDuration).toBeUndefined();
    expect(value).toBe(companyNeedReturnPath("lt", form({ ...TYPED, description: "", expected_duration: "" })));
  });

  it("drops invalid choices and never repackages legacy free text on language change", () => {
    const next = companyNeedReturnPath("en", form({
      country: "not-a-country", profession: "staff@example.com", number_of_workers: "3x",
      engagement_model: "private", expected_duration: "note", description: "private",
    }));
    expect(next).toBe("/en/company-need");
    const ref = "527ff4ba-c768-493f-a002-f5258bd85920";
    const source = "/en/company-need?country=SE&description=note&expected_duration=private&draft=" + ref;
    const target = companyNeedLocaleSwitchSuffix("/auth/login", "?next=" + encodeURIComponent(source), "en", "lt");
    expect(new URLSearchParams(target).get("next")).toBe("/lt/company-need?country=SE&draft=" + ref);
  });

  it("an ordinary need passes the sign-in return rules unchanged", () => {
    const value = companyNeedReturnPath("en", form(TYPED), "?from=landing_entry");
    expect(getSafeReturnPath(value, "en")).toBe(value);
  });
});

describe("the public need form's links and e-mail field", () => {
  const read = (rel: string) => readFileSync(resolve(__dirname, "..", "..", rel), "utf8");

  it("sign-up and sign-in both return to the form, carrying the typed need", () => {
    const page = read("app/[locale]/(marketing)/company-need/page.tsx");
    expect(page).toMatch(/<CompanyNeedAuthLinks locale=\{locale\}/);
    expect(page).not.toMatch(/relPath=\{`\/\$\{locale\}\/auth\/(signup|login)`\}/);
    const links = read("components/app/company-need-auth-links.tsx");
    expect(links).toMatch(/\/auth\/\$\{door\}\?next=\$\{encodeURIComponent\(next\)\}/);
    expect(links).toMatch(/companyNeedReturnPath\(locale, read, window\.location\.search\)/);
  });

  it("the required e-mail field is not described as optional", () => {
    const formSrc = read("components/app/company-need-form.tsx");
    expect(formSrc).toMatch(/name="contact_email" required/);
    expect(formSrc).not.toMatch(/contactEmailHelp/);
    for (const locale of ["en", "lt", "de", "nl", "pl", "ru", "sv", "da"]) {
      const catalog = JSON.parse(read(`messages/${locale}.json`)) as { companyNeed?: Record<string, unknown> };
      expect(catalog.companyNeed?.contactEmailHelp, locale).toBeUndefined();
    }
  });
});
