import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

import type { Browser, BrowserContext, Page } from "@playwright/test";

import { roundHours } from "../../lib/cv-export/professional-summary";
import { durationLocale, formatDuration } from "../../lib/journal/format-duration";
import {
  buildPseudonyms,
  catalogueCopyWords,
  catalogueWords,
  isRewritableContentType,
  leakCount,
  maskFreeText,
  rewrite,
  stripPngMetadata,
  unknownCapitalisedCount,
  type Pseudonyms,
} from "../../lib/testing/living-cv-deidentify";
import { PROD_QA_OWNER_EMAIL, PROD_QA_SECOND_WORKER_EMAIL } from "../../lib/testing/prod-qa-guard";
import { bearerOf, qaApi, subOf } from "./prod-qa-api";
import { test } from "./prod-walk";
import { answerNoProjectIfAsked, chooseWorkContextIfAsked } from "./worklog-context";

/**
 * prod-living-cv-screens — the Living CV screens, photographed ONLY on a synthetic profile.
 *
 * OWNER DECISION 2026-12-02 (verbatim): "Ekrano nuotraukoms naudoti sintetinį profilį arba
 * anonimizuotą „Darbuotojas Nr. 1“ profilį. Neatskleisti realių darbuotojų vardų, kontaktų,
 * nuotraukų ar kitų identifikuojančių duomenų. Patikrinti, kad Living CV teisingai atvaizduoja
 * faktinę darbo istoriją, valandas, kompetencijas ir patvirtintus darbo įrodymus."
 *
 * The subject is the synthetic worker of the QA cast (`qa.worker+multiw`, slot `worker`,
 * employee of QA-SYNTHETIC Alfa with journal review on); the confirmer is QA-SYNTHETIC Alfa's
 * synthetic owner (slot `owner`). Both are minted by every walk run; no account is created and
 * no read grant is used. Nobody else's CV is opened: the earlier grant-based reads of two real
 * organizations (their grants, rosters, company history and person pages) are gone. Each session
 * is checked to be exactly its allowlisted synthetic identity before anything is written or opened.
 *
 * GROWTH (privacy review of #3772): EACH DISPATCH ADDS ONE SYNTHETIC 6 h JOURNAL ENTRY TO THE
 * SYNTHETIC WORKER, PLUS ITS CONFIRMATION BY THE SYNTHETIC EMPLOYER. Nothing is ever deleted. The
 * walk refuses to write once the worker holds ENTRY_CAP of its own entries (matched by the entry
 * text "QA-SYNTHETIC <run> LCV:"): it then reports "cap reached — owner cleanup", still checks the
 * facts that hold without a new entry, and still takes the screens. Retries are off for this spec,
 * so a rerun never writes a second entry.
 *
 * 1. FACTS (no screenshot). The walk writes its own synthetic facts and checks the CV shows them:
 *    - baseline: the decision-0025 figures (`wi-experience-total`, computed by
 *      `deriveProfessionalExperience` in lib/journal/professional-experience.ts), the journal's
 *      entries, the Living CV's confirmed-work count and the employer's history line;
 *    - the worker records one 6 h entry through the journal (the product's own form), filed
 *      under QA-SYNTHETIC Alfa; its stored id, context and 6 h are read back through the
 *      worker's own session;
 *    - the synthetic owner approves it through `review_journal_entry` (the RPC the review queue
 *      and the confirm-work capability call);
 *    - then, each as a before/after delta or on this run's own entry: the total grows by exactly
 *      6 h with nothing of it listed as not counted, the confirmation adds no hours, one more
 *      journal entry, one more confirmed entry, the CV shows the SAME decision-0025 total
 *      (formatted as the page does), the employer's history line changed with this entry and
 *      stands "confirmed", and THIS entry backs an evidence-backed skill on the skills map.
 *    A failed fact is reported by its name and numbers only, and fails the walk.
 * 2. SCREENS. Only the worker's OWN `/cv`, in three blocks, each at 1440, 390 and 375 px.
 *    - Names are collected from all three blocks first: the worker's own name, and every
 *      organization, confirmer, reviewer, referrer or counterparty text the blocks show.
 *    - Every same-origin body is rewritten before rendering: the worker reads "Darbuotojas Nr. 1",
 *      an organization that is not QA-SYNTHETIC is pseudonymised. Photos never load; the
 *      portrait's initials read "D1".
 *    - FAIL CLOSED: before each screenshot, a capitalised word in any visible text, field value,
 *      title, `alt`, `aria-label` or `title` attribute that is neither a known synthetic token nor
 *      product copy means NO image (cause "unknown capitalised words").
 *    - Then every text and those attributes are masked, the whole document is scanned, and after
 *      the screenshot it is scanned AGAIN; an image whose page is not clean is discarded.
 *    - At 375 px the layout is checked and never softened.
 *
 * Nothing that names a person or an organization is printed: no text locators, no text
 * assertions on names, no logging; failures name the step and one fixed cause. The images and
 * `manifest.json` (each screen PASS or FAIL and why, plus the facts) are written to
 * PROD_QA_LCV_DIR outside the repository; the workflow encrypts them and destroys the plaintext.
 */

const OUT = process.env.PROD_QA_LCV_DIR ?? "";
const ORIGIN = new URL(process.env.E2E_BASE_URL || "https://labourmarket.ai").origin;
const LOCALE = "lt";
/** The synthetic worker whose OWN Living CV is photographed, and the synthetic confirmer. */
const WORKER = "worker";
const CONFIRMER = "owner";
const SLOT_IDENTITY: Readonly<Record<string, string>> = { [WORKER]: PROD_QA_SECOND_WORKER_EMAIL, [CONFIRMER]: PROD_QA_OWNER_EMAIL };
const stateOf = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
/** Only QA-SYNTHETIC organizations stay readable; any other is pseudonymised. */
const SYNTHETIC_ORG = /^QA-SYNTHETIC\b/;
const EMPLOYER = /QA-SYNTHETIC Alfa/;

const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const ENTRY_HOURS = 6;
const ENTRY = `QA-SYNTHETIC ${RUN} LCV: Šiandien ${ENTRY_HOURS} valandas mūrijau blokelių sieną objekte`;
/** The walk's own entries, by their text: "QA-SYNTHETIC <run> LCV: …" (PostgREST `like`). */
const ENTRY_LIKE = "QA-SYNTHETIC *LCV:*";
/** No new entry once the synthetic worker holds this many of the walk's own (owner cleanup). */
const ENTRY_CAP = 30;

const VIEWPORTS = [
  { key: "1440", options: { viewport: { width: 1440, height: 900 } } },
  { key: "390", options: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  // Owner, 2026-11-23: the narrowest phone too. Here nothing may overflow or sit off-screen.
  { key: "375", options: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true }, fit: true },
] as const;

/** The product's own LT and EN catalogues: `allow` (never names, for masking) and `copy` (every word). */
function catalogue(): { allow: Set<string>; copy: Set<string> } {
  const dir = resolve(__dirname, "..", "..", "messages");
  const files = ["lt.json", "en.json", ...readdirSync(join(dir, "lt")).map((f) => join("lt", f)), ...readdirSync(join(dir, "en")).map((f) => join("en", f))];
  const allow = new Set<string>();
  const copy = new Set<string>();
  for (const f of files.filter((f) => f.endsWith(".json"))) {
    const json: unknown = JSON.parse(readFileSync(join(dir, f), "utf8"));
    catalogueWords(json, allow);
    catalogueCopyWords(json, copy);
  }
  return { allow, copy };
}

// Retries off: a retry would write a second synthetic entry (privacy review of #3772).
test.describe.configure({ mode: "serial", retries: 0 });
test.setTimeout(15 * 60_000);

let step = "start";

/**
 * The cause of a failure as ONE fixed category from the walk's own vocabulary. Never the error's
 * text: a Playwright error can carry a URL (with ids) or page text.
 */
const CAUSES = [
  "redirected to onboarding",
  "redirected",
  "content hidden",
  "read unavailable",
  "not the synthetic identity",
  "entry not saved",
  "entry not stored",
  "confirmation refused",
  "figures unreadable",
  "no main",
  "page did not open",
  "timeout",
  "other",
] as const;
function causeOf(e: unknown): (typeof CAUSES)[number] {
  const m = e instanceof Error ? e.message : "";
  if (m.startsWith("redirected: onboarding")) return "redirected to onboarding";
  if (m.startsWith("redirected: ")) return "redirected";
  if (m.startsWith("the page rendered without its content: the read was unavailable")) return "read unavailable";
  if (m.startsWith("the page rendered without its content")) return "content hidden";
  if (
    m === "not the synthetic identity" ||
    m === "entry not saved" ||
    m === "entry not stored" ||
    m === "confirmation refused" ||
    m === "figures unreadable" ||
    m === "no main" ||
    m === "page did not open"
  ) {
    return m;
  }
  if (e instanceof Error && e.name === "TimeoutError") return "timeout";
  return "other";
}

/** Run `fn`; a failure is reported as the step name and one fixed cause, never page text or a URL. */
async function at<T>(name: string, fn: () => Promise<T>): Promise<T> {
  step = name;
  try {
    return await fn();
  } catch (e) {
    throw new Error(`living-cv-screens failed at: ${name} (${causeOf(e)})`);
  }
}

/** The slot's session must be exactly its allowlisted synthetic identity (no real person's session). */
function syntheticToken(slot: string): string {
  const token = bearerOf(slot);
  const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: string };
  if (!SLOT_IDENTITY[slot] || claims.email !== SLOT_IDENTITY[slot]) throw new Error("not the synthetic identity");
  return token;
}

async function context(browser: Browser, slot: string, options: object): Promise<BrowserContext> {
  return browser.newContext({ storageState: stateOf(slot), locale: "lt-LT", ...options });
}

async function open(page: Page, path: string): Promise<void> {
  const res = await page.goto(`${ORIGIN}/${LOCALE}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (!res || res.status() >= 400) throw new Error("page did not open");
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  if (!(await page.locator("main").first().isVisible({ timeout: 30_000 }))) throw new Error("no main");
}

/** The worker's own page really served: not redirected elsewhere, and its own root rendered. */
async function served(page: Page, path: string, rootTestId: string): Promise<void> {
  await open(page, path);
  const want = path.split("?")[0]!;
  const landed = new URL(page.url()).pathname;
  if (/\/onboarding(\/|$)/.test(landed)) throw new Error("redirected: onboarding (the account is not past onboarding)");
  if (!landed.endsWith(want)) throw new Error("redirected: the page was not served to the synthetic worker");
  if (!(await page.getByRole("main").getByTestId(rootTestId).first().isVisible({ timeout: 30_000 }).catch(() => false))) {
    throw new Error("the page rendered without its content: hidden from the synthetic worker");
  }
  // A CV that could not be read for this account renders its own state instead: not a screen.
  if ((await page.locator('[data-testid="cv-not-worker"]').count()) > 0) {
    throw new Error("the page rendered without its content: the read was unavailable");
  }
}

// ── 1. The synthetic facts ────────────────────────────────────────────────────────────────────

interface Figures {
  /** decision 0025: `deriveProfessionalExperience(...).hours.total`, as work-in-numbers renders it. */
  readonly total: number;
  readonly notCounted: number;
  readonly journalEntries: number;
  /** The Living CV's confirmed-work entries (absent = none). */
  readonly confirmedEntries: number;
  /** The employer's history line: its standing, and its recorded-work text (compared, never printed). */
  readonly employerStanding: string | null;
  readonly employerRecorded: string | null;
}

const num = (v: string | null): number => (v === null || v.trim() === "" ? Number.NaN : Number(v));

/** The worker's own figures: work in numbers (the one experience reading) and the Living CV. */
async function figures(page: Page): Promise<Figures> {
  await open(page, "/dashboard/work-in-numbers");
  const main = page.getByRole("main");
  const total = main.getByTestId("wi-experience-total").first();
  const journal = main.getByTestId("wi-experience-journal").first();
  if (!(await journal.isVisible({ timeout: 30_000 }).catch(() => false))) throw new Error("figures unreadable");
  const hasTotal = (await total.count()) > 0;
  const numbers = {
    total: hasTotal ? num(await total.getAttribute("data-hours")) : 0,
    notCounted: hasTotal ? num(await total.getAttribute("data-not-counted-hours")) : 0,
    journalEntries: num(await journal.getAttribute("data-entries")),
  };
  await served(page, "/cv?tab=experience", "premium-living-cv");
  const confirmed = page.getByRole("main").getByTestId("cv-confirmed-work").filter({ visible: true });
  const confirmedEntries = (await confirmed.count()) ? num(await confirmed.first().getAttribute("data-entries")) : 0;
  const employer = await page.getByRole("main").evaluate((m, source) => {
    const re = new RegExp(source);
    const node = [...m.querySelectorAll<HTMLElement>('[data-testid="cv-history-node"]')].find((n) =>
      re.test(n.querySelector(":scope > span.font-display")?.textContent ?? ""),
    );
    return {
      standing: node?.getAttribute("data-standing") ?? null,
      recorded: node?.querySelector('[data-testid="cv-history-recorded"]')?.textContent?.trim() ?? null,
    };
  }, EMPLOYER.source);
  const out: Figures = { ...numbers, confirmedEntries, employerStanding: employer.standing, employerRecorded: employer.recorded };
  if ([out.total, out.notCounted, out.journalEntries, out.confirmedEntries].some((v) => !Number.isFinite(v))) throw new Error("figures unreadable");
  return out;
}

/** The synthetic worker's own `workers.id`, through its own session. */
async function workerIdOf(token: string): Promise<string> {
  const w = await qaApi(`/rest/v1/workers?select=id&profile_id=eq.${encodeURIComponent(subOf(token))}`, token);
  if (w.status !== 200) throw new Error("entry not stored");
  const [worker] = (await w.json()) as { id: string }[];
  if (!worker) throw new Error("entry not stored");
  return worker.id;
}

/** How many of the walk's own entries the synthetic worker already holds (up to the cap). */
async function walkEntries(token: string): Promise<number> {
  const r = await qaApi(
    `/rest/v1/journal_entries?select=id&worker_id=eq.${await workerIdOf(token)}&original_text=like.${encodeURIComponent(ENTRY_LIKE)}&deleted_at=is.null&limit=${ENTRY_CAP}`,
    token,
  );
  if (r.status !== 200) throw new Error("figures unreadable");
  return ((await r.json()) as unknown[]).length;
}

/** The ONLY writes of this walk: one journal entry by the synthetic worker, through the journal form. */
async function recordSyntheticWork(page: Page): Promise<void> {
  await open(page, "/dashboard/journal");
  const main = page.getByRole("main");
  await main.getByTestId("journal-quick-record-text").fill(ENTRY);
  await main.getByTestId("journal-quick-record-understand").click();
  await main.getByTestId("worklog-flow").waitFor({ state: "visible", timeout: 30_000 });
  await chooseWorkContextIfAsked(page, EMPLOYER);
  await answerNoProjectIfAsked(page);
  // The first press opens the review and writes nothing; the second stores the entry.
  await main.getByTestId("worklog-save").click();
  await main.getByTestId("worklog-confirm").click();
  const done = main.getByTestId("worklog-done");
  await done.or(main.getByTestId("worklog-error")).or(main.getByTestId("worklog-blocked")).first().waitFor({ state: "visible", timeout: 30_000 });
  if (!(await done.isVisible())) throw new Error("entry not saved");
}

/** The stored entry, read back through the worker's own session: exactly one, under one context, 6 h. */
async function storedEntry(token: string): Promise<{ id: string; hours: number }> {
  const r = await qaApi(
    `/rest/v1/journal_entries?select=id,engagement_context_id,journal_entry_metrics(metric_slug,value_numeric,unit_slug)&worker_id=eq.${await workerIdOf(token)}&original_text=eq.${encodeURIComponent(ENTRY)}`,
    token,
  );
  if (r.status !== 200) throw new Error("entry not stored");
  const rows = (await r.json()) as {
    id: string;
    engagement_context_id: string | null;
    journal_entry_metrics: { metric_slug: string; value_numeric: number | null; unit_slug: string | null }[];
  }[];
  if (rows.length !== 1 || !rows[0]!.engagement_context_id) throw new Error("entry not stored");
  const hours = (rows[0]!.journal_entry_metrics ?? [])
    .filter((m) => m.metric_slug === "fragment_time" && m.unit_slug === "hours")
    .reduce((s, m) => s + Number(m.value_numeric ?? 0), 0);
  return { id: rows[0]!.id, hours };
}

/** The synthetic employer confirms it: the same RPC the review queue calls. Success returns the decision. */
async function confirmAsEmployer(entryId: string): Promise<void> {
  const res = await qaApi("/rest/v1/rpc/review_journal_entry", syntheticToken(CONFIRMER), {
    method: "POST",
    body: { p_entry_id: entryId, p_decision: "approved", p_note: null },
  });
  const outcome = res.ok ? (await res.text()).trim().replace(/^"|"$/g, "") : "";
  if (outcome !== "approved") throw new Error("confirmation refused");
}

/** The skills THIS entry is linked to (journal_entry_skills), read through the worker's own session. */
async function entrySkillSlugs(token: string, entryId: string): Promise<string[]> {
  const r = await qaApi(`/rest/v1/journal_entry_skills?select=skills(slug)&journal_entry_id=eq.${encodeURIComponent(entryId)}`, token);
  if (r.status !== 200) throw new Error("figures unreadable");
  const rows = (await r.json()) as { skills: { slug: string | null } | null }[];
  return [...new Set(rows.map((row) => row.skills?.slug).filter((slug): slug is string => !!slug))];
}

/** One skill on the Experience register: its tier and the figures the chip carries. */
interface RegisterSkill {
  readonly tier: string | null;
  readonly entries: number;
  /** Attributed plus shared hours (skillTimeReading): both grow when a linked entry is added. */
  readonly hours: number;
}

/** The Experience block's skill register, by catalogue slug (`data-skill-slug`, page.tsx). */
async function skillRegister(page: Page): Promise<Record<string, RegisterSkill>> {
  await served(page, "/cv?tab=experience", "premium-living-cv");
  return page.getByRole("main").evaluate((m) => {
    const out: Record<string, { tier: string | null; entries: number; hours: number }> = {};
    for (const el of m.querySelectorAll<HTMLElement>('[data-testid="cv-skills"] [data-skill-slug]')) {
      const slug = el.getAttribute("data-skill-slug") ?? "";
      const tier = el.closest('[data-testid^="cv-tier-"]')?.getAttribute("data-testid")?.slice("cv-tier-".length) ?? null;
      out[slug] = {
        tier,
        entries: Number(el.getAttribute("data-entries") ?? "0"),
        hours: Number(el.getAttribute("data-hours") ?? "0") + Number(el.getAttribute("data-shared-hours") ?? "0"),
      };
    }
    return out;
  });
}

interface CvReading {
  readonly evidenceTotal: string | null;
  readonly evidencedSkills: number;
  readonly entryOnMap: boolean;
  readonly entrySkills: number;
  /** This entry's own linked skills that grew by exactly this entry: one more entry, (0, 6] h more. */
  readonly entrySkillsGrew: number;
  readonly entryBacksSkill: boolean;
}

/** What the CV's overview and skill register show, read in the worker's own session (never printed). */
async function cvReading(
  page: Page,
  entryId: string | null,
  entrySlugs: readonly string[],
  registerBefore: Readonly<Record<string, RegisterSkill>>,
): Promise<CvReading> {
  await served(page, "/cv?tab=overview", "premium-living-cv");
  const main = page.getByRole("main");
  const totalBox = main.getByTestId("cv-evidence-total").first();
  const evidenceTotal = (await totalBox.count()) ? ((await totalBox.locator("span").last().textContent()) ?? "").trim() : null;
  const evidencedSkills = await main
    .locator('[data-testid="cv-work-map-node"][data-node-id^="skill:"]')
    .evaluateAll((nodes) => nodes.filter((n) => ["recorded", "confirmed"].includes(n.getAttribute("data-level") ?? "")).length);
  // A work node exists on the map only as a skill's evidence (cv-overview-analytics.tsx): this
  // run's own entry, by its id, is in the evidence-backed set.
  const entryNode = entryId ? `connection:${encodeURIComponent(`entry:${entryId}`)}` : null;
  const entryOnMap = entryNode
    ? (await main.locator('[data-testid="cv-work-map-node"]').evaluateAll((nodes, id) => nodes.some((n) => n.getAttribute("data-node-id") === id), entryNode))
    : false;
  // The overview map is BOUNDED: at most six skills and six work examples, the newest sample of
  // each skill first (cv-overview-analytics.tsx; SKILL_SAMPLE_LIMIT in work-intelligence.ts). A
  // worker with many entries need not have THIS entry drawn there. So the full register (the
  // Experience block's `cv-skills`) is read before the entry and after its confirmation: one of
  // this entry's OWN linked skills must stand in the journal or confirmed tier and have grown by
  // exactly this entry (one more entry, more than 0 and at most ENTRY_HOURS more hours). Earlier
  // walks' links cannot pass it; an entry with no link (or an empty RLS read) fails it.
  let entrySkillsGrew = 0;
  if (entrySlugs.length > 0) {
    const after = await skillRegister(page);
    entrySkillsGrew = entrySlugs.filter((slug) => {
      const a = after[slug];
      const b = registerBefore[slug] ?? { tier: null, entries: 0, hours: 0 };
      const grew = a ? a.hours - b.hours : 0;
      return !!a && (a.tier === "confirmed" || a.tier === "evidence") && a.entries === b.entries + 1 && grew > 0.004 && grew <= ENTRY_HOURS + 0.01;
    }).length;
  }
  const entryBacksSkill = entryOnMap || entrySkillsGrew >= 1;
  return { evidenceTotal, evidencedSkills, entryOnMap, entrySkills: entrySlugs.length, entrySkillsGrew, entryBacksSkill };
}

interface Fact {
  readonly fact: string;
  readonly status: "PASS" | "FAIL";
  /** Numbers only: never a name or page text. */
  readonly detail: string;
}

const fact = (name: string, ok: boolean, detail: string): Fact => ({ fact: name, status: ok ? "PASS" : "FAIL", detail });
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
/** The CV renders the reading's total exactly so (app/[locale]/cv/page.tsx, `premiumHours`). */
const cvHours = (h: number) => formatDuration(roundHours(h), "hours", durationLocale(LOCALE), { splitFractions: false });

function factsOf(before: Figures, recorded: Figures, after: Figures, storedHours: number, cv: CvReading): Fact[] {
  const expectedTotal = cvHours(after.total);
  const grew = recorded.total - before.total;
  const notCountedGrew = recorded.notCounted - before.notCounted;
  return [
    fact("entry stored with its hours", near(storedHours, ENTRY_HOURS), `stored ${storedHours} h, recorded ${ENTRY_HOURS} h`),
    fact("work history: one more journal entry", recorded.journalEntries === before.journalEntries + 1, `${before.journalEntries} -> ${recorded.journalEntries}`),
    fact("hours (decision 0025): every hour once", near(grew, ENTRY_HOURS) && near(notCountedGrew, 0), `total +${grew} h, not counted +${notCountedGrew} h`),
    fact("hours (decision 0025): a confirmation adds no hours", near(after.total, recorded.total) && after.journalEntries === recorded.journalEntries, `total ${recorded.total} -> ${after.total}`),
    fact("confirmed evidence: one more confirmed entry", recorded.confirmedEntries === before.confirmedEntries && after.confirmedEntries === before.confirmedEntries + 1, `${before.confirmedEntries} -> ${recorded.confirmedEntries} -> ${after.confirmedEntries}`),
    fact("hours on the CV: the same decision-0025 total", cv.evidenceTotal === expectedTotal, `total ${after.total} h; the CV's figure ${cv.evidenceTotal === null ? "is absent" : cv.evidenceTotal === expectedTotal ? "matches" : "differs"}`),
    fact(
      "work history: the employer's line changed with this entry and stands confirmed",
      before.employerRecorded !== recorded.employerRecorded && recorded.employerRecorded !== null && after.employerStanding === "confirmed",
      `line ${recorded.employerRecorded === null ? "absent" : before.employerRecorded === recorded.employerRecorded ? "unchanged" : "changed"}; standing ${after.employerStanding ?? "absent"}`,
    ),
    fact("competences: this entry backs an evidence-backed skill", cv.entryBacksSkill && cv.evidencedSkills >= 1, `entry on the skills map: ${cv.entryOnMap ? "yes" : "no"}; its skills grown by this entry on the register: ${cv.entrySkillsGrew} of ${cv.entrySkills}; ${cv.evidencedSkills} evidence-backed skill(s) on the map`),
  ];
}

/** Cap reached: no write; the facts that hold without a new entry, and the cap itself as a FAIL. */
function capFactsOf(existing: number, now: Figures, cv: CvReading): Fact[] {
  const expectedTotal = cvHours(now.total);
  return [
    fact("cap reached — owner cleanup", false, `${existing} walk entries held, cap ${ENTRY_CAP}; nothing written`),
    fact("hours on the CV: the same decision-0025 total", cv.evidenceTotal === expectedTotal, `total ${now.total} h; the CV's figure ${cv.evidenceTotal === null ? "is absent" : cv.evidenceTotal === expectedTotal ? "matches" : "differs"}`),
    fact("confirmed evidence: confirmed entries exist", now.confirmedEntries > 0, `${now.confirmedEntries} confirmed`),
    fact("work history: the employer's line stands confirmed", now.employerStanding === "confirmed" && now.employerRecorded !== null, `standing ${now.employerStanding ?? "absent"}`),
    fact("competences: evidence-backed skills on the map", cv.evidencedSkills >= 1, `${cv.evidencedSkills} skill(s)`),
  ];
}

// ── 2. The screens ────────────────────────────────────────────────────────────────────────────

/**
 * The names one CV block shows (never printed): the worker's own name, organizations on the
 * history, and every confirmer, reviewer, referrer, counterparty, person or organization text.
 */
async function namesOnBlock(page: Page): Promise<{ own: string[]; organizations: string[]; others: string[] }> {
  return page.evaluate(() => {
    const texts = (sel: string) =>
      [...document.querySelectorAll(sel)].map((h) => (h.textContent ?? "").trim()).filter(Boolean);
    return {
      own: texts('[data-testid="cv-document-header"] h1, [data-testid="premium-cv-name"]'),
      organizations: [
        ...texts('[data-testid="cv-history-node"] > span.font-display'),
        ...texts('[data-testid="cv-organization-history-entry"], [data-testid="cv-organization-role"], [data-testid*="organization-name"], [data-testid*="org-name"]'),
      ],
      others: texts(
        '[data-testid*="confirmer"], [data-testid*="reviewer"], [data-testid*="referrer"], [data-testid*="counterparty"], [data-testid*="person-name"], [data-testid*="recommender"]',
      ),
    };
  });
}

/** The capitalised words of a text that are not product copy: the name candidates in it. */
function nameWords(text: string, copy: ReadonlySet<string>): string[] {
  return (text.match(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}'’-]{2,}(?![\p{L}\p{N}])/gu) ?? []).filter((w) => !copy.has(w.toLocaleLowerCase("lt")));
}

/** Rewrite every same-origin text body before the page sees it; load no stored images. */
async function deidentify(ctx: BrowserContext, p: Pseudonyms, allow: ReadonlySet<string>, known: ReadonlySet<string>): Promise<void> {
  await ctx.exposeBinding("__lcvMask", (_source, texts: string[]) => texts.map((t) => maskFreeText(t, p, allow, "lt")));
  // Fail closed: a count of unknown capitalised words per text, never the words.
  await ctx.exposeBinding("__lcvUnknown", (_source, texts: string[]) =>
    texts.map((t) => unknownCapitalisedCount(t, p, known, "lt")),
  );
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const type = req.resourceType();
    if (type === "image" || type === "media") {
      // Only the app's own static artwork; photos and documents from storage never load.
      if (url.origin === ORIGIN && /^\/(_next\/static|icons?\/|favicon|logo)/.test(url.pathname)) return route.continue();
      return route.abort();
    }
    if (url.origin !== ORIGIN || !["document", "fetch", "xhr"].includes(type)) return route.continue();
    const res = await route.fetch();
    const headers = { ...res.headers() };
    if (!isRewritableContentType(headers["content-type"])) return route.fulfill({ response: res });
    const body = rewrite(await res.text(), p);
    delete headers["content-length"];
    delete headers["content-encoding"];
    return route.fulfill({ status: res.status(), headers, body });
  });
}

/**
 * The test ids the product's own source spells out (static literals and the static prefix of a
 * template id), so a failure hint is code, never content: `cv-skill-hours-${slug}` reads
 * "cv-skill-hours-*"; an id the source does not spell out reads "unlisted-testid".
 */
function staticTestIds(): { exact: Set<string>; prefixes: string[] } {
  const web = resolve(__dirname, "..", "..");
  const exact = new Set<string>();
  const prefixes = new Set<string>();
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const f = join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name.endsWith(".tsx")) {
        for (const line of readFileSync(f, "utf8").split("\n")) {
          if (!/testid/i.test(line)) continue;
          for (const m of line.matchAll(/"([a-z][a-z0-9]*(?:-[a-z0-9]+)+)"/g)) exact.add(m[1]!);
          for (const m of line.matchAll(/`([a-z][a-z0-9-]*-)\$\{/g)) prefixes.add(m[1]!);
        }
      }
    }
  };
  for (const d of ["app", "components"]) walk(join(web, d));
  return { exact, prefixes: [...prefixes].sort((a, b) => b.length - a.length) };
}

const TEST_IDS = staticTestIds();

/** A source from maskRendered ("t:<test id>" or "g:<tag>", then "|<attribute>") as a fixed hint. */
function hintOf(source: string): string {
  const [where = "", attr] = source.split("|");
  let hint = "unlisted-testid";
  if (where.startsWith("g:")) hint = /^[a-z][a-z0-9]*$/.test(where.slice(2)) ? where.slice(2) : "element";
  else if (where.startsWith("t:")) {
    const tid = where.slice(2);
    const prefix = TEST_IDS.prefixes.find((p) => tid.startsWith(p));
    hint = TEST_IDS.exact.has(tid) ? tid : prefix ? `${prefix}*` : "unlisted-testid";
  } else if (where === "field" || where === "document.title") hint = where;
  return attr && (TEXT_ATTRIBUTES as readonly string[]).includes(attr) ? `${hint}[${attr}]` : hint;
}

/** The fixed hints of maskRendered's sources: never a word of the page. */
const hints = (sources: readonly string[]) => [...new Set(sources.map(hintOf))].slice(0, 10).join(", ");

/** The attributes a screen or a screen reader shows as text. */
const TEXT_ATTRIBUTES = ["alt", "aria-label", "title", "placeholder"] as const;

/**
 * Fail closed, then mask. Counts the unknown capitalised words in every visible text node, field
 * value, the title and the text attributes (a walk-written synthetic text, which starts with
 * "QA-SYNTHETIC", is the walk's own). Then masks all of them through the Node-side `maskFreeText`,
 * and the portrait's initials read "D1".
 */
async function maskRendered(page: Page): Promise<{ unknown: number; where: string[] }> {
  return page.evaluate(async (attrs) => {
    const skip = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
      const n = walker.currentNode as Text;
      if (n.parentElement && skip.has(n.parentElement.tagName)) continue;
      if (/\S/.test(n.data)) nodes.push(n);
    }
    const fields = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
    const attributed: Array<{ el: Element; name: string }> = [];
    for (const name of attrs) document.querySelectorAll(`[${name}]`).forEach((el) => attributed.push({ el, name }));
    const all = [...nodes.map((n) => n.data), ...fields.map((f) => f.value), document.title, ...attributed.map((a) => a.el.getAttribute(a.name) ?? "")];
    // Where each text sits: the nearest test id or the tag, mapped Node-side to a fixed hint (hintOf).
    const place = (el: Element | null) => {
      const tid = el?.closest("[data-testid]")?.getAttribute("data-testid");
      return tid ? `t:${tid}` : `g:${el?.tagName.toLowerCase() ?? ""}`;
    };
    const sources = [...nodes.map((n) => place(n.parentElement)), ...fields.map(() => "field"), "document.title", ...attributed.map((a) => `${place(a.el)}|${a.name}`)];
    const w = window as unknown as { __lcvMask: (t: string[]) => Promise<string[]>; __lcvUnknown: (t: string[]) => Promise<number[]> };
    const checked = all.map((t, i) => ({ t, i })).filter(({ t }) => !/^\s*QA-SYNTHETIC\b/.test(t));
    const counts = await w.__lcvUnknown(checked.map((c) => c.t));
    const unknown = counts.reduce((s, n) => s + n, 0);
    const where = [...new Set(checked.filter((_, k) => (counts[k] ?? 0) > 0).map((c) => sources[c.i]!))];
    const out = await w.__lcvMask(all);
    nodes.forEach((n, i) => {
      if (out[i] !== n.data) n.data = out[i]!;
    });
    fields.forEach((f, i) => {
      const v = out[nodes.length + i]!;
      if (v !== f.value) f.value = v;
    });
    document.title = out[nodes.length + fields.length]!;
    attributed.forEach((a, i) => a.el.setAttribute(a.name, out[nodes.length + fields.length + 1 + i]!));
    // The portrait's initials are the worker's own: "D1" (Darbuotojas Nr. 1).
    document.querySelectorAll('[data-testid$="-monogram"]').forEach((el) => {
      el.textContent = "D1";
    });
    return { unknown, where };
  }, [...TEXT_ATTRIBUTES]);
}

/** The privacy gate's scan: true only when no original name form is anywhere in the document. */
async function isClean(page: Page, p: Pseudonyms): Promise<{ clean: boolean; leaks: number }> {
  const { html, visible } = await page.evaluate(() => ({
    html: `${document.title}\n${document.documentElement.outerHTML}`,
    visible: `${document.title}\n${document.body.innerText}\n${[...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].map((f) => f.value).join("\n")}`,
  }));
  const leaks = leakCount(html, p, false) + leakCount(visible, p, true);
  return { clean: leaks === 0, leaks };
}

/**
 * The 375 px layout check, never softened: no sideways scroll, no visible element past either edge,
 * and no block that clips its own content (overflow hidden or clip with wider content). Each cause
 * names the element by tag, test id, id or first class and the pixels: never its text.
 */
async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const inner = window.innerWidth;
    const out: string[] = [];
    const name = (el: Element) => {
      const tid = el.getAttribute("data-testid");
      if (tid) return `${el.tagName.toLowerCase()}[data-testid=${tid}]`;
      if (el.id) return `${el.tagName.toLowerCase()}#${el.id}`;
      const cls = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean)[0];
      return cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
    };
    const scroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    if (scroll > inner + 1) out.push(`page scrolls sideways: ${scroll} px on a ${inner} px screen (+${scroll - inner})`);
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || cs.position === "fixed") continue;
      // A closed drawer or an accessibility-only label is not content on the screen.
      if (el.closest("[aria-hidden='true'], [hidden], [inert], .sr-only")) continue;
      if (r.right > inner + 1) out.push(`${name(el)} reaches past the right edge: right ${Math.round(r.right)} px (+${Math.round(r.right - inner)})`);
      else if (r.left < -1) out.push(`${name(el)} starts past the left edge: left ${Math.round(r.left)} px`);
      const clips = ["hidden", "clip"].includes(cs.overflowX) || ["hidden", "clip"].includes(cs.overflow);
      if (clips && el.scrollWidth > el.clientWidth + 1) out.push(`${name(el)} hides content: ${el.scrollWidth} px inside ${el.clientWidth} px (+${el.scrollWidth - el.clientWidth})`);
    }
    return out.slice(0, 20);
  });
}

interface ScreenResult {
  readonly screen: string;
  readonly viewport: string;
  readonly file: string | null;
  readonly privacy: "PASS" | "FAIL";
  readonly layout: "PASS" | "FAIL" | "n/a";
  readonly status: "PASS" | "FAIL";
  readonly reasons: readonly string[];
}

/**
 * One image, its own privacy gate. Names were rewritten before render; here an unknown capitalised
 * word fails closed, the free text and text attributes are masked, the DOM is scanned, the image is
 * taken, the DOM is scanned AGAIN (a full-page capture can render late content), and only a clean
 * capture is written, metadata stripped. At 375 px the layout is checked too; a layout FAIL still
 * generates the de-identified image, marked FAIL.
 */
async function shoot(page: Page, p: Pseudonyms, screen: string, viewport: string, fullPage: boolean, fit: boolean): Promise<ScreenResult> {
  const file = `${screen}-${viewport}.png`;
  const fail = (reason: string): ScreenResult => ({ screen, viewport, file: null, privacy: "FAIL", layout: "n/a", status: "FAIL", reasons: [reason] });
  const { unknown, where } = await maskRendered(page);
  if (unknown > 0) return fail(`unknown capitalised words: ${unknown}; no image generated; in ${hints(where)}`);
  const gate = await isClean(page, p);
  if (!gate.clean) {
    return { screen, viewport, file: null, privacy: "FAIL", layout: "n/a", status: "FAIL", reasons: [`privacy gate: ${gate.leaks} original name tokens remain; no image generated`] };
  }
  const problems = fit ? await layoutProblems(page) : [];
  const png = stripPngMetadata(await page.screenshot({ fullPage, animations: "disabled", caret: "hide" }));
  // The page as captured: masked again (anything rendered late) and re-scanned; not clean = discarded.
  const late = await maskRendered(page);
  const after = await isClean(page, p);
  if (late.unknown > 0 || !after.clean) return fail(`privacy gate after capture: ${late.unknown} unknown words, ${after.leaks} name tokens; image discarded; in ${hints(late.where)}`);
  writeFileSync(join(OUT, file), png, { mode: 0o600 });
  const layout = fit ? (problems.length ? "FAIL" : "PASS") : "n/a";
  return { screen, viewport, file, privacy: "PASS", layout, status: problems.length ? "FAIL" : "PASS", reasons: problems };
}

// The synthetic worker's OWN Living CV only (owner 2026-12-02): the overview's first screen, the
// whole experience block (history, hours, competences), and the confirmed work proof.
const SCREENS = [
  { screen: "1-cv-overview", path: "/cv?tab=overview", fullPage: false },
  { screen: "2-cv-experience", path: "/cv?tab=experience", fullPage: true },
  { screen: "3-cv-confirmed-proof", path: "/cv?tab=reviews", fullPage: true },
] as const;

test("LCV. the synthetic worker's own Living CV: facts checked, then de-identified screens at 1440, 390 and 375 px", async ({ browser }) => {
  if (!OUT || !isAbsolute(OUT) || resolve(OUT).startsWith(resolve(__dirname, "..", "..", ".."))) {
    throw new Error("PROD_QA_LCV_DIR must be an absolute directory outside the repository");
  }
  mkdirSync(OUT, { recursive: true, mode: 0o700 });
  const { allow, copy } = catalogue();

  // 1. The synthetic facts: written by the walk, read back, checked on the CV. Nothing rendered for a screen.
  const workerToken = await at("check the synthetic identities", async () => {
    syntheticToken(CONFIRMER);
    return syntheticToken(WORKER);
  });
  const fctx = await context(browser, WORKER, VIEWPORTS[0].options);
  let facts: Fact[] = [];
  const people: string[] = [];
  const companies: string[] = [];
  const keep: string[] = [];
  try {
    const page = await fctx.newPage();
    const held = await at("count the walk's own entries", () => walkEntries(workerToken));
    const before = await at("read the figures before", () => figures(page));
    if (held >= ENTRY_CAP) {
      // Cap reached: nothing is written and nothing is deleted (owner cleanup).
      const cv = await at("read what the Living CV shows", () => cvReading(page, null, [], {}));
      facts = capFactsOf(held, before, cv);
    } else {
      const registerBefore = await at("read the skill register before", () => skillRegister(page));
      await at("record the synthetic work", () => recordSyntheticWork(page));
      const entry = await at("read the stored entry back", () => storedEntry(workerToken));
      const recorded = await at("read the figures after recording", () => figures(page));
      await at("the synthetic employer confirms the entry", () => confirmAsEmployer(entry.id));
      const after = await at("read the figures after the confirmation", () => figures(page));
      const slugs = await at("read the entry's own skills", () => entrySkillSlugs(workerToken, entry.id));
      const cv = await at("read what the Living CV shows", () => cvReading(page, entry.id, slugs, registerBefore));
      facts = factsOf(before, recorded, after, entry.hours, cv);
    }
    // The names to de-identify, from EVERY block that is photographed.
    for (const s of SCREENS) {
      await at(`discover the names on ${s.screen}`, async () => {
        await served(page, s.path, "premium-living-cv");
        const w = await namesOnBlock(page);
        people.push(...w.own);
        for (const org of w.organizations) {
          if (SYNTHETIC_ORG.test(org)) keep.push(org);
          else companies.push(...nameWords(org, copy));
        }
        people.push(...w.others.flatMap((t) => nameWords(t, copy)));
      });
    }
  } finally {
    await fctx.close();
  }
  const p = buildPseudonyms(people, companies, keep);
  if (p.tokens.length === 0) throw new Error("living-cv-screens failed at: no names discovered; nothing to de-identify against");
  // Known words: the product's copy and the walk's own synthetic entry text.
  const known = new Set([...copy, ...allow, ...(ENTRY.match(/[\p{L}][\p{L}'’-]*/gu) ?? []).map((w) => w.toLocaleLowerCase("lt"))]);

  // 2. Nine screens of the worker's own CV. Each image stands alone: a failure records its reason.
  const results: ScreenResult[] = [];
  const attempt = async (screen: string, viewport: string, go: () => Promise<ScreenResult>) => {
    try {
      results.push(await go());
    } catch (e) {
      // One fixed cause from the walk's own vocabulary; never a URL or page text.
      results.push({ screen, viewport, file: null, privacy: "FAIL", layout: "n/a", status: "FAIL", reasons: [`not generated: ${causeOf(e)} (${step})`] });
    }
  };
  for (const vp of VIEWPORTS) {
    const fit = "fit" in vp;
    const ctx = await context(browser, WORKER, vp.options);
    await deidentify(ctx, p, allow, known);
    const view = await ctx.newPage();
    try {
      for (const s of SCREENS) {
        await attempt(s.screen, vp.key, async () => {
          step = `${vp.key}: ${s.screen}`;
          await served(view, s.path, "premium-living-cv");
          return shoot(view, p, s.screen, vp.key, s.fullPage, fit);
        });
      }
    } finally {
      await ctx.close();
    }
  }

  // 3. The manifest: every screen with PASS or FAIL and its reason, and every fact checked. It names
  //    no person and no organization, and it is encrypted together with the images.
  const expected = VIEWPORTS.length * SCREENS.length;
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify({ expected, screens: results, facts }, null, 2), { mode: 0o600 });
  const failedFacts = facts.filter((f) => f.status === "FAIL");
  const failed = results.filter((r) => r.status === "FAIL");
  if (failedFacts.length > 0 || failed.length > 0) {
    throw new Error(
      `living-cv-screens: facts FAIL ${failedFacts.length} of ${facts.length}${failedFacts.map((f) => `\n  - ${f.fact}: ${f.detail}`).join("")}` +
        `\nscreens FAIL ${failed.length} of ${results.length}: ${failed.map((r) => `${r.screen}-${r.viewport}`).join(", ")} (reasons in the encrypted manifest)`,
    );
  }
});
