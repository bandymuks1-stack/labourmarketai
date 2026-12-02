import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

import type { Browser, BrowserContext, Page } from "@playwright/test";

import { roundHours } from "../../lib/cv-export/professional-summary";
import { durationLocale, formatDuration } from "../../lib/journal/format-duration";
import {
  buildPseudonyms,
  catalogueWords,
  isRewritableContentType,
  leakCount,
  maskFreeText,
  rewrite,
  stripPngMetadata,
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
 * organizations (their grants, rosters, company history and person pages) are gone. Each session is checked to be exactly its allowlisted synthetic
 * identity before anything is written or opened.
 *
 * 1. FACTS (no screenshot). The walk writes its own synthetic facts and checks the CV shows them:
 *    - baseline: the decision-0025 figures (`wi-experience-total`, computed by
 *      `deriveProfessionalExperience` in lib/journal/professional-experience.ts), the journal's
 *      entries, and the Living CV's confirmed-work count;
 *    - the worker records one 6 h entry through the journal (the product's own form), filed
 *      under QA-SYNTHETIC Alfa; its stored id, context and 6 h are read back through the
 *      worker's own session;
 *    - the synthetic owner approves it through `review_journal_entry` (the RPC the review queue
 *      and the confirm-work capability call);
 *    - then: every hour once (the total grows by exactly 6 h, less what the rule lists as not
 *      counted), the confirmation adds no hours, one more journal entry, one more confirmed
 *      entry on the CV, the CV shows the SAME decision-0025 total (formatted as the page does),
 *      a QA-SYNTHETIC Alfa history line standing "confirmed" with its recorded work, and
 *      evidence-backed competences on the skills map.
 *    A failed fact is reported by its name and numbers only, and fails the walk.
 * 2. SCREENS. Only the worker's OWN `/cv`, in three blocks, each at 1440, 390 and 375 px.
 *    De-identification happens BEFORE rendering, as before:
 *    - every same-origin document, RSC and fetch body is rewritten on the way to the browser:
 *      the worker's own name reads "Darbuotojas Nr. 1"; an organization on the history that is
 *      not a QA-SYNTHETIC one is pseudonymised ("Užsakovas Nr. 1"). Photos and stored files
 *      never load. Contact data and personal codes are masked;
 *    - before each screenshot every visible text and field value is masked again, and the whole
 *      document is scanned; a page that still holds an original token generates NO image;
 *    - at 375 px the layout is checked and never softened.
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

const VIEWPORTS = [
  { key: "1440", options: { viewport: { width: 1440, height: 900 } } },
  { key: "390", options: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  // Owner, 2026-11-23: the narrowest phone too. Here nothing may overflow or sit off-screen.
  { key: "375", options: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true }, fit: true },
] as const;

/** Words that are never names: the product's own LT and EN catalogues (interface, professions, skills). */
function catalogue(): Set<string> {
  const dir = resolve(__dirname, "..", "..", "messages");
  const files = ["lt.json", "en.json", ...readdirSync(join(dir, "lt")).map((f) => join("lt", f)), ...readdirSync(join(dir, "en")).map((f) => join("en", f))];
  const words = new Set<string>();
  for (const f of files.filter((f) => f.endsWith(".json"))) catalogueWords(JSON.parse(readFileSync(join(dir, f), "utf8")), words);
  return words;
}

test.describe.configure({ mode: "serial" });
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
  await served(page, "/cv?tab=experience", "cv-document-header");
  const confirmed = page.getByRole("main").getByTestId("cv-confirmed-work").filter({ visible: true });
  const out: Figures = {
    total: hasTotal ? num(await total.getAttribute("data-hours")) : 0,
    notCounted: hasTotal ? num(await total.getAttribute("data-not-counted-hours")) : 0,
    journalEntries: num(await journal.getAttribute("data-entries")),
    confirmedEntries: (await confirmed.count()) ? num(await confirmed.first().getAttribute("data-entries")) : 0,
  };
  if (Object.values(out).some((v) => !Number.isFinite(v))) throw new Error("figures unreadable");
  return out;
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
  const w = await qaApi(`/rest/v1/workers?select=id&profile_id=eq.${encodeURIComponent(subOf(token))}`, token);
  if (w.status !== 200) throw new Error("entry not stored");
  const [worker] = (await w.json()) as { id: string }[];
  if (!worker) throw new Error("entry not stored");
  const r = await qaApi(
    `/rest/v1/journal_entries?select=id,engagement_context_id,journal_entry_metrics(metric_slug,value_numeric,unit_slug)&worker_id=eq.${worker.id}&original_text=eq.${encodeURIComponent(ENTRY)}`,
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

/** What the CV itself shows, read in the worker's own session (never printed). */
async function cvReading(page: Page): Promise<{ evidenceTotal: string | null; employerLines: number; evidencedSkills: number }> {
  await served(page, "/cv?tab=experience", "cv-document-header");
  const employerLines = await page.getByRole("main").evaluate((main, source) => {
    const employer = new RegExp(source);
    return [...main.querySelectorAll<HTMLElement>('[data-testid="cv-history-node"]')].filter(
      (n) =>
        n.getAttribute("data-standing") === "confirmed" &&
        employer.test(n.querySelector(":scope > span.font-display")?.textContent ?? "") &&
        n.querySelector('[data-testid="cv-history-recorded"]') !== null,
    ).length;
  }, EMPLOYER.source);
  await served(page, "/cv?tab=overview", "cv-document-header");
  const main = page.getByRole("main");
  const totalBox = main.getByTestId("cv-evidence-total").first();
  const evidenceTotal = (await totalBox.count()) ? ((await totalBox.locator("span").last().textContent()) ?? "").trim() : null;
  const evidencedSkills = await main
    .locator('[data-testid="cv-work-map-node"][data-node-id^="skill:"]')
    .evaluateAll((nodes) => nodes.filter((n) => ["recorded", "confirmed"].includes(n.getAttribute("data-level") ?? "")).length);
  return { evidenceTotal, employerLines, evidencedSkills };
}

interface Fact {
  readonly fact: string;
  readonly status: "PASS" | "FAIL";
  /** Numbers only: never a name or page text. */
  readonly detail: string;
}

function factsOf(before: Figures, recorded: Figures, after: Figures, storedHours: number, cv: Awaited<ReturnType<typeof cvReading>>): Fact[] {
  const f = (fact: string, ok: boolean, detail: string): Fact => ({ fact, status: ok ? "PASS" : "FAIL", detail });
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  // The CV renders the same reading's total exactly so (app/[locale]/cv/page.tsx, `premiumHours`).
  const expectedTotal = formatDuration(roundHours(after.total), "hours", durationLocale(LOCALE), { splitFractions: false });
  const grew = recorded.total - before.total + (recorded.notCounted - before.notCounted);
  return [
    f("entry stored with its hours", near(storedHours, ENTRY_HOURS), `stored ${storedHours} h, recorded ${ENTRY_HOURS} h`),
    f("work history: one more journal entry", recorded.journalEntries === before.journalEntries + 1, `${before.journalEntries} -> ${recorded.journalEntries}`),
    f("hours (decision 0025): every hour once", near(grew, ENTRY_HOURS), `total ${before.total} -> ${recorded.total}, not counted ${before.notCounted} -> ${recorded.notCounted}`),
    f("hours (decision 0025): a confirmation adds no hours", near(after.total, recorded.total) && after.journalEntries === recorded.journalEntries, `total ${recorded.total} -> ${after.total}`),
    f("confirmed evidence: one more confirmed entry", recorded.confirmedEntries === before.confirmedEntries && after.confirmedEntries === before.confirmedEntries + 1, `${before.confirmedEntries} -> ${recorded.confirmedEntries} -> ${after.confirmedEntries}`),
    f("hours on the CV: the same decision-0025 total", cv.evidenceTotal === expectedTotal, `total ${after.total} h; the CV's figure ${cv.evidenceTotal === null ? "is absent" : cv.evidenceTotal === expectedTotal ? "matches" : "differs"}`),
    f("work history: the employer's line stands confirmed, with its recorded work", cv.employerLines >= 1, `${cv.employerLines} line(s)`),
    f("competences: evidence-backed skills on the map", cv.evidencedSkills >= 1, `${cv.evidencedSkills} skill(s)`),
  ];
}

// ── 2. The screens ────────────────────────────────────────────────────────────────────────────

/** The worker's own CV: their name, and the organizations on their history (never printed). */
async function workerCvNames(page: Page): Promise<{ own: string[]; organizations: string[] }> {
  return page.evaluate(() => ({
    own: [...document.querySelectorAll('[data-testid="cv-document-header"] h1')]
      .map((h) => (h.textContent ?? "").trim())
      .filter(Boolean),
    organizations: [...document.querySelectorAll('[data-testid="cv-history-node"] > span.font-display')]
      .map((s) => (s.textContent ?? "").trim())
      .filter(Boolean),
  }));
}

/** Rewrite every same-origin text body before the page sees it; load no stored images. */
async function deidentify(ctx: BrowserContext, p: Pseudonyms, allow: ReadonlySet<string>): Promise<void> {
  await ctx.exposeBinding("__lcvMask", (_source, texts: string[]) => texts.map((t) => maskFreeText(t, p, allow, "lt")));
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

/** Mask every visible text node and field value through the Node-side `maskFreeText`. */
async function maskRendered(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const skip = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
      const n = walker.currentNode as Text;
      if (n.parentElement && skip.has(n.parentElement.tagName)) continue;
      if (/\S/.test(n.data)) nodes.push(n);
    }
    const fields = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
    const mask = (window as unknown as { __lcvMask: (t: string[]) => Promise<string[]> }).__lcvMask;
    const out = await mask([...nodes.map((n) => n.data), ...fields.map((f) => f.value), document.title]);
    nodes.forEach((n, i) => {
      if (out[i] !== n.data) n.data = out[i]!;
    });
    fields.forEach((f, i) => {
      const v = out[nodes.length + i]!;
      if (v !== f.value) f.value = v;
    });
    document.title = out[out.length - 1]!;
  });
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
 * One image, its own privacy gate. Names were rewritten before render; here the free text is masked,
 * the DOM scanned and the metadata stripped. A failed gate: no image is generated. At 375 px the
 * layout is checked too; a layout FAIL still generates the de-identified image, marked FAIL.
 */
async function shoot(page: Page, p: Pseudonyms, screen: string, viewport: string, fullPage: boolean, fit: boolean): Promise<ScreenResult> {
  const file = `${screen}-${viewport}.png`;
  await maskRendered(page);
  const gate = await isClean(page, p);
  if (!gate.clean) {
    return { screen, viewport, file: null, privacy: "FAIL", layout: "n/a", status: "FAIL", reasons: [`privacy gate: ${gate.leaks} original name tokens remain; no image generated`] };
  }
  const problems = fit ? await layoutProblems(page) : [];
  const png = stripPngMetadata(await page.screenshot({ fullPage, animations: "disabled", caret: "hide" }));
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
    const before = await at("read the figures before", () => figures(page));
    await at("record the synthetic work", () => recordSyntheticWork(page));
    const entry = await at("read the stored entry back", () => storedEntry(workerToken));
    const recorded = await at("read the figures after recording", () => figures(page));
    await at("the synthetic employer confirms the entry", () => confirmAsEmployer(entry.id));
    const after = await at("read the figures after the confirmation", () => figures(page));
    const cv = await at("read what the Living CV shows", () => cvReading(page));
    facts = factsOf(before, recorded, after, entry.hours, cv);
    // The names to de-identify: the worker's own, and every organization that is not synthetic.
    await at("discover the names on the worker's own CV", async () => {
      await served(page, "/cv?tab=experience", "cv-document-header");
      const w = await workerCvNames(page);
      people.push(...w.own);
      for (const org of w.organizations) (SYNTHETIC_ORG.test(org) ? keep : companies).push(org);
    });
  } finally {
    await fctx.close();
  }
  const p = buildPseudonyms(people, companies, keep);
  if (p.tokens.length === 0) throw new Error("living-cv-screens failed at: no names discovered; nothing to de-identify against");
  const allow = catalogue();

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
    await deidentify(ctx, p, allow);
    const view = await ctx.newPage();
    try {
      for (const s of SCREENS) {
        await attempt(s.screen, vp.key, async () => {
          step = `${vp.key}: ${s.screen}`;
          await served(view, s.path, "cv-document-header");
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
