/**
 * The Paid Services Terms page is deny by default (OI-192): while the pinned
 * version is a draft, `/legal/paid-terms` is a 404 and nothing links to it.
 * `approved` needs the final text, its version and its hash in the same PR.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LegalDocument } from "@/components/marketing/legal-document";
import { PAID_SERVICES_TERMS, PAID_TERMS_STATUS } from "@/lib/billing/paid-terms-core";
import { PAID_TERMS_V4 } from "@/content/legal/paid-terms-v4";
import { PAID_TERMS_TEXT } from "@/content/legal/paid-terms-text";
import { PLATFORM_OPERATOR } from "@/lib/legal/entity-identity";
import { activeLocales } from "@/lib/i18n/config";
import { legalRuns, parseLegalText } from "@/lib/legal/legal-text";
import {
  isPaidTermsPublished,
  paidTermsLocales,
  paidTermsPublicationProblems,
  readPublishedPaidTerms,
} from "@/lib/legal/paid-terms";

const WEB = join(__dirname, "..", "..");
const REPO = join(WEB, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
const sha = (s: string) => createHash("sha256").update(s.replace(/\r\n/g, "\n"), "utf8").digest("hex");
const candidate = (lang: "lt" | "en") =>
  readFileSync(join(REPO, `docs/legal/paid-services-terms-v4.${lang}.md`), "utf8").replace(/\r\n/g, "\n");

/** sha256 of docs/legal/paid-services-terms-v4.lt.md: what the owner was shown. */
const CANDIDATE_LT_SHA256 = "d0363396ef985a69d0ef9583d978f3ccc93b1c8c8b0cdc540b19b5054913d133";

const APPROVED = { lt: "# Sąlygos\n\nTekstas.", en: "# Terms\n\nText." };
const GOOD = {
  status: "approved" as const,
  version: "2027-01-01.v4",
  documentSha256: sha(APPROVED.lt),
  sourcePath: "docs/legal/paid-services-terms-v4.lt.md",
  text: APPROVED,
  ltSha256: sha(APPROVED.lt),
};

describe("the switch on this commit", () => {
  it("draft publishes nothing; approved is allowed only with no open problem", () => {
    const problems = paidTermsPublicationProblems({
      status: PAID_TERMS_STATUS,
      version: PAID_SERVICES_TERMS.version,
      documentSha256: PAID_SERVICES_TERMS.documentSha256,
      sourcePath: PAID_SERVICES_TERMS.sourcePath,
      text: PAID_TERMS_TEXT,
      ltSha256: PAID_TERMS_TEXT ? sha(PAID_TERMS_TEXT.lt) : null,
    });
    if (PAID_TERMS_STATUS === "approved") {
      expect(problems).toEqual([]);
      for (const text of [PAID_TERMS_TEXT!.lt, PAID_TERMS_TEXT!.en]) {
        expect(text).toContain(PLATFORM_OPERATOR.companyCode);
        expect(text).toContain(PLATFORM_OPERATOR.vatCode);
      }
    } else {
      expect(PAID_TERMS_TEXT, "a draft text is never in the app").toBeNull();
      expect(isPaidTermsPublished()).toBe(false);
      expect(paidTermsLocales()).toEqual([]);
      for (const locale of activeLocales) expect(readPublishedPaidTerms(locale)).toBeNull();
    }
  });

  it("every surface asks the one switch", () => {
    const page = read("app/[locale]/(marketing)/legal/paid-terms/page.tsx");
    expect(page.match(/if \(!terms\) notFound\(\);/g)).toHaveLength(2); // metadata + page
    expect(read("components/layouts/site-footer.tsx")).toMatch(/isPaidTermsPublished\(\) \? \(\s*<Link href="\/legal\/paid-terms"/);
    expect(read("app/sitemap.ts")).toMatch(/const publishedIn = paidTermsLocales\(\);/);
    expect(read("app/sitemap.ts")).not.toContain('"/legal/paid-terms"');
    expect(read("lib/billing/paid-terms-labels.ts")).toMatch(/termsHref: isPaidTermsPublished\(\) \?/);
  });
});

describe("what `approved` requires", () => {
  it("a final version, a final source, the text in both languages and the matching hash", () => {
    expect(paidTermsPublicationProblems(GOOD)).toEqual([]);
    expect(paidTermsPublicationProblems({ ...GOOD, status: "draft" })).toContain("status_is_draft");
    expect(paidTermsPublicationProblems({ ...GOOD, version: "2026-12-09.v3.1-draft" })).toContain("version_is_a_draft");
    expect(paidTermsPublicationProblems({ ...GOOD, sourcePath: "docs/legal/drafts/x.md" })).toContain("source_is_a_draft_file");
    expect(paidTermsPublicationProblems({ ...GOOD, text: null })).toContain("no_text");
    expect(paidTermsPublicationProblems({ ...GOOD, ltSha256: "0" })).toContain("hash_mismatch");
    expect(paidTermsPublicationProblems({ ...GOOD, text: { ...APPROVED, en: " " } })).toContain("en_empty");
  });

  it("a text with an open question, a placeholder or a draft banner is refused in either language", () => {
    const marked = "JUODRAŠTIS DRAFT **[TEISININKAS: ?]** **[LAWYER: ?]** [N]";
    const problems = paidTermsPublicationProblems({ ...GOOD, text: { lt: marked, en: marked }, ltSha256: sha(marked) });
    for (const lang of ["lt", "en"]) {
      for (const p of ["open_question", "placeholder", "draft_banner"]) expect(problems).toContain(`${lang}_${p}`);
    }
  });

  it("the v4 candidate is ready: only the owner's approval is missing", () => {
    const text = { lt: candidate("lt"), en: candidate("en") };
    expect(PAID_TERMS_V4).toEqual(text);
    expect(sha(text.lt)).toBe(CANDIDATE_LT_SHA256);
    const input = {
      version: "2026-12-10.v4",
      documentSha256: CANDIDATE_LT_SHA256,
      sourcePath: "docs/legal/paid-services-terms-v4.lt.md",
      text: PAID_TERMS_V4,
      ltSha256: sha(text.lt),
    };
    expect(paidTermsPublicationProblems({ ...input, status: "draft" })).toEqual(["status_is_draft"]);
    expect(paidTermsPublicationProblems({ ...input, status: "approved" })).toEqual([]);
    for (const t of [text.lt, text.en]) expect(t).toContain("2026-12-10.v4");
    const clauses = (t: string) => [...t.matchAll(/^(\d+(?:\.\d+)+)\. /gm)].map((m) => m[1]);
    expect(clauses(text.en), "same numbering in both languages").toEqual(clauses(text.lt));
  });
});

describe("the page with the switch on (mocked), and off", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/legal/paid-terms");
    vi.doUnmock("next-intl/server");
    vi.doUnmock("next/navigation");
    vi.resetModules();
  });

  async function page(locale: string, terms: { lang: string; markdown: string } | null) {
    vi.resetModules();
    vi.doMock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k, setRequestLocale: () => {} }));
    vi.doMock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
    vi.doMock("@/lib/legal/paid-terms", () => ({ readPublishedPaidTerms: () => terms, paidTermsLocales: () => ["lt", "en"] }));
    const mod = await import("@/app/[locale]/(marketing)/legal/paid-terms/page");
    const params = Promise.resolve({ locale });
    return { mod, params };
  }

  it("off → 404 for the page and its metadata", async () => {
    const { mod, params } = await page("lt", null);
    await expect(mod.default({ params })).rejects.toThrow("NOT_FOUND");
    await expect(mod.generateMetadata({ params })).rejects.toThrow("NOT_FOUND");
  });

  it("on → the text, its language and its version; a locale without its own text is not indexed", async () => {
    const { mod, params } = await page("de", { lang: "en", markdown: APPROVED.en });
    const html = renderToStaticMarkup(await mod.default({ params }));
    expect(html).toContain('lang="en"');
    expect(html).toContain(PAID_SERVICES_TERMS.version);
    expect(html).toContain("Text.");
    expect(await mod.generateMetadata({ params })).toMatchObject({ robots: { index: false } });
    const lt = await page("lt", { lang: "lt", markdown: APPROVED.lt });
    const meta = await lt.mod.generateMetadata({ params: lt.params });
    expect(meta).toMatchObject({ robots: { index: true } });
    expect(Object.keys(meta.alternates!.languages!)).toEqual(["lt", "en"]);
  });
});

describe("the legal-text renderer carries the whole v4 text", () => {
  for (const lang of ["lt", "en"] as const) {
    it(`${lang}: clauses, sub-clauses, lists and the plan table`, () => {
      const blocks = parseLegalText(candidate(lang));
      const texts = blocks.flatMap((b) => (b.kind === "paragraph" ? [b.text] : []));
      for (const start of ["1.1. ", "15.3.1. ", "15.3.4. ", "15.10. "]) {
        expect(texts.some((x) => x.startsWith(start)), start).toBe(true);
      }
      const table = blocks.find((b) => b.kind === "table");
      expect(table && table.kind === "table" && table.head).toEqual(["", "FREE", "START", "BUSINESS", "PREMIUM", "ENTERPRISE"]);
      expect(table && table.kind === "table" && table.rows.every((r) => r.length === 6)).toBe(true);
      const html = renderToStaticMarkup(createElement(LegalDocument, { markdown: candidate(lang) }));
      expect(html).not.toContain("**");
      expect(html).not.toContain("| ");
      expect(html).not.toContain("&lt;a");
    });
  }

  it("source markup never becomes markup", () => {
    const html = renderToStaticMarkup(createElement(LegalDocument, { markdown: "Text <script>x</script>" }));
    expect(html).toContain("&lt;script&gt;");
    expect(legalRuns("a **b** `c`")).toEqual([
      { text: "a ", bold: false },
      { text: "b", bold: true },
      { text: " c", bold: false },
    ]);
  });
});

describe("the v4 text matches the product", () => {
  for (const lang of ["lt", "en"] as const) {
    const text = candidate(lang);
    it(`${lang}: the seller is the platform operator; prices are the approved ones`, () => {
      expect(text).toContain(PLATFORM_OPERATOR.companyCode);
      expect(text).toContain(PLATFORM_OPERATOR.vatCode);
      expect(text.replace(/\s+/g, " ")).toContain(PLATFORM_OPERATOR.address.street.replace(/\s+/g, " "));
      for (const figure of [95, 495, 995]) expect(text).toMatch(new RegExp(`(€${figure}|${figure} €)`));
      expect(text).not.toMatch(/€\s?99\b|\b99 €/);
    });
    it(`${lang}: agency tools are in every plan, with no client limit`, () => {
      const table = parseLegalText(text).find((b) => b.kind === "table");
      const row = table && table.kind === "table" ? table.rows.find((r) => /Agen(cy|tūros)/.test(r[0])) : undefined;
      expect(row?.slice(1)).toEqual(["✓", "✓", "✓", "✓", "✓"]);
    });
  }
});
