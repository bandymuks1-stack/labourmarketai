import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { activeLocales } from "@/lib/i18n/config";
import { BRAND_SEO, PAGE_SEO } from "@/lib/seo/metadata";
import { buildLlmsTxt } from "@/lib/seo/llms-txt";
import { WORKER_GUIDES } from "@/lib/seo/worker-guides";
import { GUIDE_CHROME } from "@/content/worker-guides/professions";
import { GUIDE_COUNTRIES } from "@/content/worker-guides/countries";
import { publishedParams, getAnswer } from "@/lib/answer-engine/publishing";

/**
 * OWNER RULE (2026-11-09, binding for all SEO and content work):
 *
 *   "Viešas LabourMarket.ai turinys turi būti normalus, profesionalus,
 *    galutiniam naudotojui skirtas turinys. Negalima savavališkai jo žymėti
 *    kaip juodraščio, pavyzdžio ar laukiančio papildomo patvirtinimo."
 *   "Draudžiama vėl įvedinėti šiuos žymėjimus be aiškaus savininko nurodymo."
 *
 * Public content never carries an editorial / review-workflow status: no
 * AI_DRAFT, PENDING_NATIVE_REVIEW, HUMAN_APPROVED, "AI-generated", "awaiting
 * approval", "pending native review" and the like, in any language. Internal
 * workflow fields (e.g. the answer engine's `reviewStatus`, which gates
 * indexing) are NOT rendered and are not affected.
 *
 * Not in scope of this guard, deliberately: functional states of the user's
 * OWN objects (a request draft they review, a skill awaiting a manager's
 * confirmation) and the factual "automatic translation" note on job ads —
 * those are product facts, not labels on our content.
 */
const STATUS_MARKERS: readonly RegExp[] = [
  /AI_DRAFT|PENDING_NATIVE_REVIEW|HUMAN_APPROVED|MACHINE_DRAFT|LOCAL_REVIEW_REQUIRED/,
  /\bAI[- ](drafted|generated|seeded)\b/i,
  /pending (native|human|editorial) review|awaiting (native|editorial) review|native[- ]speaker review/i,
  /sugeneruota (dirbtinio intelekto|AI)|laukiama patvirtinimo|laukia gimtakalbio/i,
  /сгенерирован\w* (ИИ|AI)|ожида\w* проверки носител/i,
  /yapay zek[âa] taraf[ıi]ndan olu[şs]turul|anadili .{0,40}kontrol/i,
  /KI-generiert|wartet auf (Prüfung|Freigabe) durch Muttersprachler/i,
  /door AI gegenereerd|wacht op controle door moedertaalspreker/i,
  /wygenerowan\w* przez (AI|SI)|czeka na weryfikacj\w* (native|przez native)/i,
];

/**
 * Functional workflow states of the user's own objects inside the signed-in
 * workspace (an invoice or purchase awaiting the approver). Kept by the
 * owner's item 5: they are system states, not labels on public content.
 */
const WORKFLOW_STATE_KEYS: ReadonlySet<string> = new Set([
  ".finance.approval.pending",
  ".procurement.approval.pending",
]);

function hits(text: string): string[] {
  return STATUS_MARKERS.filter((re) => re.test(text)).map(String);
}

function strings(o: unknown, path = "", out: [string, string][] = []): [string, string][] {
  if (typeof o === "string") out.push([path, o]);
  else if (typeof o === "function") return out;
  else if (Array.isArray(o)) o.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) strings(v, `${path}.${k}`, out);
  return out;
}

function expectClean(label: string, value: unknown) {
  const bad = strings(value)
    .map(([p, s]) => ({ p, s, h: hits(s) }))
    .filter((x) => x.h.length > 0 && !WORKFLOW_STATE_KEYS.has(x.p))
    .map((x) => `${label}${x.p}: ${x.s.slice(0, 120)}`);
  expect(bad, bad.join("\n")).toEqual([]);
}

describe("public content carries no draft / review / AI-generated status labels", () => {
  it("worker guides (all languages)", () => {
    expectClean("WORKER_GUIDES", WORKER_GUIDES);
    expectClean("GUIDE_COUNTRIES", GUIDE_COUNTRIES);
    expectClean("GUIDE_CHROME", GUIDE_CHROME);
    for (const lang of Object.keys(GUIDE_CHROME) as (keyof typeof GUIDE_CHROME)[]) {
      expect(Object.keys(GUIDE_CHROME[lang])).not.toContain("reviewNote");
    }
  });

  it("curated SEO titles and descriptions", () => {
    expectClean("BRAND_SEO", BRAND_SEO);
    expectClean("PAGE_SEO", PAGE_SEO);
  });

  it("llms.txt", () => {
    expectClean("llms.txt", buildLlmsTxt());
  });

  it("published answer pages (rendered fields only)", () => {
    for (const { id, locale } of publishedParams()) {
      const a = getAnswer(id, locale)!;
      expectClean(`answer ${id}.${locale}`, {
        h1: a.h1,
        title: a.title,
        description: a.description,
        shortAnswer: a.shortAnswer,
        fullAnswer: a.fullAnswer,
        practicalActions: a.practicalActions,
        limitations: a.limitations,
        editorialResponsibility: a.editorialResponsibility,
      });
    }
  });

  it("UI message catalogs of every routed locale", () => {
    for (const locale of activeLocales) {
      const file = join(__dirname, "..", "..", "messages", `${locale}.json`);
      expectClean(`messages/${locale}`, JSON.parse(readFileSync(file, "utf8")));
    }
  });
});
