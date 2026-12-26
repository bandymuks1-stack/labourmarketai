import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Legal-entity truth guard (legal-entity-ip-license-truth v1).
 *
 * Pins the mandatory corporate structure so it cannot silently regress
 * (docs/legal/corporate-identity-source-of-truth-v1.md):
 * - Labour Market AI Sp. z o.o. = IP OWNER/LICENSOR only — never seller,
 *   operator, contracting party or data controller;
 * - UAB „Nonstop Group“ = operator/seller/contracting party + PRIMARY DATA
 *   CONTROLLER — never the IP owner;
 * - "LabourMarket.ai" is a brand, never a legal entity; the © line names
 *   the IP owner, not the bare brand;
 * - DPO is NOT appointed; privacy contact is a mailbox;
 * - only OFFICIALLY VERIFIED registry numbers may appear (KRS 0001218752,
 *   REGON 543779454, NIP 7011295735, company code 302676973);
 * - no bank account (IBAN/NRB) may ever appear in app code or catalogs;
 * - the licence fee is never described as a dividend in app text.
 */

const web = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

// 2026-09-20: PL is an active UI locale; the Polish catalog reached full parity in the same PR, so pl is covered here like the other five.
const LOCALES = ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"] as const;
const catalogs = Object.fromEntries(
  LOCALES.map((l) => [l, read(`messages/${l}.json`)]),
) as Record<(typeof LOCALES)[number], string>;

const entityModule = read("lib/legal/entity-identity.ts");
const footer = read("components/layouts/site-footer.tsx");
const dashboardShell = read("app/[locale]/dashboard/layout.tsx");
const legalNotice = read("app/[locale]/(marketing)/legal/legal-notice/page.tsx");
const terms = read("app/[locale]/(marketing)/legal/terms/page.tsx");

describe("canonical entity module (single source of truth)", () => {
  it("pins the officially verified identifiers", () => {
    expect(entityModule).toContain('krs: "0001218752"');
    expect(entityModule).toContain('nip: "7011295735"');
    expect(entityModule).toContain('regon: "543779454"');
    expect(entityModule).toContain('euVat: "PL7011295735"');
    expect(entityModule).toContain('companyCode: "302676973"');
    expect(entityModule).toContain('vatCode: "LT100010790613"');
  });

  it("roles are fixed: PL = IP owner/licensor, LT = operator/seller/controller", () => {
    expect(entityModule).toContain('role: "IP owner and licensor"');
    expect(entityModule).toMatch(
      /role:\s*"platform operator, commercial seller, customer contracting party, primary data controller, IP licensee"/,
    );
    expect(entityModule).toContain("DPO_APPOINTED = false");
  });
});

describe("footer discloses operator + IP owner and owns the © correctly", () => {
  it("renders the entity disclosure and the IP-owner copyright", () => {
    expect(footer).toContain('t("operatedBy")');
    expect(footer).toContain("copyrightLine(new Date().getFullYear())");
    expect(footer).not.toMatch(/©\s*\{new Date\(\)\.getFullYear\(\)\}\s*LabourMarket\.ai/);
    expect(footer).toContain('href="/legal/legal-notice"');
  });

  it.each(LOCALES)("%s footer.operatedBy names both entities in their exact roles", (l) => {
    const f = JSON.parse(catalogs[l]).footer;
    expect(f.operatedBy).toContain("Nonstop Group");
    expect(f.operatedBy).toContain("Labour Market AI Sp. z o.o.");
    expect(f.ipNotice).toContain("Nonstop Group");
  });

  // THE "BUILT TOGETHER" CREDIT IS GONE — OWNER DECISIONS 2026-11-13.
  //
  // History: an attribution line was approved on 2026-07-14 and reworded on
  // 2026-09-27 to name three collaborators. On 2026-11-13 the owner decided
  // LabourMarket.ai is presented as one independent platform: the line left
  // the PUBLIC footer first, and then the signed-in shell too ("remove it in
  // the signed-in environment as well, if it is only a marketing line; do not
  // change legal information"). It was a marketing credit, not a legal
  // statement, so it is removed everywhere and no catalog carries it.
  //
  // What must NOT change with it is asserted around this block: who operates
  // the platform, who owns the software, the copyright line.
  it("neither shell carries a \"built together\" line or links to another company", () => {
    for (const [name, source] of [
      ["public footer", footer],
      ["dashboard shell", dashboardShell],
      ["dashboard chrome", read("components/app/dashboard-chrome.tsx")],
    ] as const) {
      expect(source, name).not.toMatch(/rich\("rexora"/);
      expect(source, name).not.toContain("aiprocessautomation.eu");
      expect(source, name).not.toMatch(/\brexora\b/);
    }
  });

  it("no catalog carries the credit line", () => {
    // The legal sentences are pinned per routed locale above and are unchanged.
    const localeFiles = readdirSync(join(web, "messages")).filter((f) =>
      f.endsWith(".json"),
    );
    expect(localeFiles.length).toBeGreaterThanOrEqual(11);
    for (const file of localeFiles) {
      const messages = JSON.parse(read(`messages/${file}`)) as {
        footer?: { rexora?: string };
      };
      expect(messages.footer?.rexora, `${file} footer.rexora`).toBeUndefined();
    }
  });
});

describe("legal notice = canonical imprint", () => {
  it("renders both entities from the verified module, no hardcoded registry numbers", () => {
    expect(legalNotice).toContain("IP_OWNER");
    expect(legalNotice).toContain("PLATFORM_OPERATOR");
    // Registry numbers must come from the module, never inline literals:
    expect(legalNotice).not.toMatch(/0001218752|543779454|302676973/);
    expect(legalNotice).toContain('t("dpoLine")');
  });

  it.each(LOCALES)("%s legalNotice i18n present with DPO-not-appointed line", (l) => {
    const ln = JSON.parse(catalogs[l]).legal.legalNotice;
    expect(typeof ln.title).toBe("string");
    expect(ln.dpoLine).toContain("info@labourmarket.ai");
  });
});

describe("terms: contracting party and governing law", () => {
  it.each(LOCALES)("%s terms sections carry UAB as contracting party + Lithuanian law + no employment guarantee", (l) => {
    const secs = JSON.parse(catalogs[l]).legal.terms.sections;
    const all = JSON.stringify(secs);
    expect(all).toContain("Nonstop Group");
    expect(all).toContain("302676973");
    expect(all).toContain("Labour Market AI Sp. z o.o.");
    // Lithuanian law named in every locale's own language:
    expect(all).toMatch(/Lithuania|Lietuvos|Литов|Litouwen|Litauen|Litw|litewsk/);
  });

  it("the terms page renders the structured sections", () => {
    expect(terms).toContain("terms.sections");
  });
});

describe("privacy policy controller identity", () => {
  it.each(LOCALES)("%s privacy names UAB Nonstop Group as controller, DPO not appointed, PL company excluded", (l) => {
    const priv = JSON.parse(catalogs[l]).legal.privacy;
    const first = JSON.stringify(priv.sections[0]);
    expect(first).toContain("Nonstop Group");
    expect(first).toContain("302676973");
    expect(first).toContain("info@labourmarket.ai");
    expect(first).toContain("Labour Market AI Sp. z o.o.");
    // No "still waiting for final wording" list at all (owner order 2026-10-23).
    expect(priv.pendingItems).toBeUndefined();
  });
});

describe("forbidden regressions", () => {
  it("the Polish company is NEVER the seller/operator/contracting party in any catalog", () => {
    for (const l of LOCALES) {
      const c = JSON.parse(catalogs[l]);
      const s = JSON.stringify(c);
      // Every mention of the PL company must not co-occur with seller/operator
      // phrasing in the same string value.
      const values: string[] = [];
      (function walk(n: unknown) {
        if (typeof n === "string") values.push(n);
        else if (n && typeof n === "object") Object.values(n).forEach(walk);
      })(c);
      for (const v of values) {
        if (!v.includes("Sp. z o.o")) continue;
        expect(
          /operated .{0,40}by Labour Market AI Sp|sold by Labour Market AI Sp|parduoda Labour Market AI Sp|valdo Labour Market AI Sp\. z o\.o/i.test(v),
          `${l}: PL company described as operator/seller: ${v.slice(0, 120)}`,
        ).toBe(false);
      }
      expect(s).toBeTruthy();
    }
  });

  it("UAB is never called the IP owner; brand is never a legal entity", () => {
    for (const l of LOCALES) {
      const values: string[] = [];
      (function walk(n: unknown) {
        if (typeof n === "string") values.push(n);
        else if (n && typeof n === "object") Object.values(n).forEach(walk);
      })(JSON.parse(catalogs[l]));
      for (const v of values) {
        expect(
          /intellectual property .{0,60}owned by UAB|intelektinė nuosavybė priklauso UAB/i.test(v),
          `${l}: UAB described as IP owner: ${v.slice(0, 120)}`,
        ).toBe(false);
      }
    }
  });

  it("no DPO is claimed as appointed anywhere", () => {
    const NEGATIONS: Record<(typeof LOCALES)[number], RegExp> = {
      lt: /nepaskirtas/,
      en: /not appointed/i,
      ru: /не назначен/,
      nl: /geen functionaris/i,
      de: /nicht bestellt/i,
      pl: /nie został wyznaczony/i,
      sv: /har inte utsetts/i,
      da: /ikke udpeget/i,
    };
    for (const l of LOCALES) {
      const ln = JSON.parse(catalogs[l]).legal.legalNotice;
      // The imprint's DPO line must carry the locale's negation…
      expect(ln.dpoLine, `${l} dpoLine`).toMatch(NEGATIONS[l]);
      // …and no string anywhere claims an appointment positively.
      expect(catalogs[l]).not.toMatch(/DPO (is |was )?appointed/);
      expect(catalogs[l]).not.toMatch(/DPO paskirtas/);
    }
  });

  it("no bank account (IBAN/NRB) anywhere in app source or catalogs", () => {
    const targets = [entityModule, footer, legalNotice, terms, ...Object.values(catalogs)];
    for (const src of targets) {
      expect(src).not.toMatch(/\bLT\d{18}\b/);
      expect(src).not.toMatch(/\bPL\d{26}\b/);
      expect(src).not.toMatch(/\b\d{26}\b/);
    }
  });

  it("no unverified registry number: any KRS/REGON in catalogs equals the verified values", () => {
    for (const l of LOCALES) {
      const krsMatches = catalogs[l].match(/KRS\s*:?\s*(\d{10})/g) ?? [];
      for (const m of krsMatches) expect(m).toContain("0001218752");
      const regonMatches = catalogs[l].match(/REGON\s*:?\s*(\d{9,14})/g) ?? [];
      for (const m of regonMatches) expect(m).toContain("543779454");
    }
  });

  it("the licence fee is never described as a dividend in app text", () => {
    for (const l of LOCALES) {
      const s = catalogs[l].toLowerCase();
      expect(s).not.toMatch(/licen[cs][^.]{0,60}dividend|dividend[^.]{0,60}licen[cs]/);
    }
  });
});
