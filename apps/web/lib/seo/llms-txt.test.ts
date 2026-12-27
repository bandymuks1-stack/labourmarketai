import { describe, expect, it } from "vitest";

import { buildLlmsTxt, LLMS_TXT_COMPANY_PATHS, LLMS_TXT_PUBLIC_PATHS } from "./llms-txt";

describe("llms.txt (AEO)", () => {
  const txt = buildLlmsTxt("https://labourmarket.ai/");

  it("is Markdown with the H1, a blockquote summary and the canonical origin", () => {
    expect(txt.startsWith("# LabourMarket.ai\n")).toBe(true);
    expect(txt).toMatch(/^> LabourMarket\.ai is an international platform for work, specialists and services/m);
    expect(txt).toContain("Canonical origin: https://labourmarket.ai ");
    // trailing slash on the origin is normalised, never doubled
    expect(txt).not.toContain("https://labourmarket.ai//");
  });

  it("links every public path under the English locale and names all three sitemaps", () => {
    for (const { path } of [...LLMS_TXT_COMPANY_PATHS, ...LLMS_TXT_PUBLIC_PATHS]) {
      expect(txt).toContain(`(https://labourmarket.ai/en${path})`);
    }
    expect(txt).toContain("/sitemap.xml");
    expect(txt).toContain("/questions-sitemap.xml");
    expect(txt).toContain("/jobs-sitemap.xml");
    expect(txt).toContain("/.well-known/security.txt");
  });

  it("answers a company before a worker: company pages precede the job board and the guides", () => {
    const company = txt.indexOf("## For companies that need");
    expect(company).toBeGreaterThan(0);
    expect(company).toBeLessThan(txt.indexOf("## Public pages"));
    expect(company).toBeLessThan(txt.indexOf("## Guides for workers"));
    for (const p of ["/company-need", "?need=subcontracting", "?need=agency", "?market=lu", "?market=nl", "?market=dk"]) {
      expect(txt).toContain(`${p})`);
    }
    // One entry per page.
    const urls = [...txt.matchAll(/^- \[[^\]]+\]\((\S+)\)/gm)].map((m) => m[1]);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("never points an LLM at a private surface", () => {
    for (const priv of ["/dashboard/", "/onboarding/", "/auth/", "/cv/"]) {
      expect(txt).not.toMatch(new RegExp(`\\]\\(https://labourmarket\\.ai/[a-z]{2}${priv.replace("/", "\\/")}`));
    }
  });

  it("keeps the forbidden claims out (imported vacancies are not customers; no accuracy claims; no drifting counts; no demo framing)", () => {
    expect(txt).toMatch(/imported market data/);
    expect(txt).toMatch(/not customers of LabourMarket\.ai/);
    expect(txt).not.toMatch(/\d{1,3}(,\d{3})+\s+(jobs|vacancies|employers|companies)/i);
    expect(txt).not.toMatch(/accuracy of \d|% match/i);
    expect(txt).not.toMatch(/(?<![\p{L}\p{N}_])demos?(?![\p{L}\p{N}_])/iu);
    expect(txt).not.toMatch(/demonstr/i);
  });
});

describe("llms.txt — says only what production does (audit 2026-11-04)", () => {
  const txt = buildLlmsTxt("https://labourmarket.ai/");

  it("does not call the paused app host a redirect", () => {
    expect(txt).toContain("www. is a permanent redirect");
    expect(txt).not.toMatch(/app\./);
  });

  it("does not promise what a signed-out reader cannot see", () => {
    expect(txt).not.toContain("the job board states which");
    expect(txt).toMatch(/signed-out job page shows the occupation/);
    expect(txt).toMatch(/Do not describe them as automatically translated/);
    expect(txt).toMatch(/no public service pages/);
  });
});

describe("llms.txt — AI assistants can discover the connector", () => {
  it("names the MCP door, the OAuth discovery document and the draft → confirm rule", () => {
    const txt = buildLlmsTxt("https://labourmarket.ai/");
    expect(txt).toContain("## Connect an AI assistant");
    expect(txt).toContain("https://labourmarket.ai/api/mcp");
    expect(txt).toContain("https://labourmarket.ai/.well-known/oauth-protected-resource");
    expect(txt).toMatch(/draft and need a separate confirmation/);
  });
});
