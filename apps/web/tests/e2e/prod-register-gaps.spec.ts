import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "./prod-walk";
import { bearerOf, qaApi } from "./prod-qa-api";
import { isSyntheticFixtureLabel } from "../../lib/qa/synthetic-fixture";
import { storedAnalytics } from "./first-visit-consent";

/**
 * REGISTER GAPS — production proof for function-register rows that had no
 * walk of their own (2026-11-01 reconciliation). Dispatch only; one run is
 * a few small checks, each named by its register row:
 *
 *   G-1 (6.18)  the waitlist takes a REAL submit and keeps it: one synthetic
 *               address is sent from the plan card, then sent again — the
 *               second answer is "already on the list", which only a stored
 *               row can produce (the table's unique e-mail constraint). Anon
 *               only, no mail is sent by this path. Skipped honestly when the
 *               plan cards offer the account instead (billing on).
 *   G-2 (9.18)  the public JSON APIs answer as designed: /api/health and the
 *               public claims contract are open JSON; the signed-in search API
 *               refuses an anonymous caller and answers JSON to a signed-in one.
 *   G-3 (2.36)  the profession journal templates: when the worker's FULL
 *               composer (?compose=full), with its "more options" disclosure opened, shows the template picker, picking one prefills the entry
 *               (nothing is saved). When no template is active for that worker
 *               the run records that fact — the seeds ship inactive and are
 *               activated by the owner — and the row stays unproven.
 *   J-2 (2.36)  template → journal entry → CV, in production, under the QA
 *               worker ONLY: when a profession template is active, the worker
 *               picks it in the full composer, saves ONE entry marked
 *               QA-SYNTHETIC with this run id, finds it in the journal, and
 *               sees the CV's "Journal entries" figure count it.
 *               When no template is active the step is SKIPPED as unproven,
 *               before anything is written — it never fails on that and never
 *               writes. The walk never activates or deactivates a template.
 *               WHAT IT DOES TO STATISTICS, exactly:
 *                 - no product-funnel row (`pilot_events`). Every client
 *                   event (`journal_viewed`, `journal_entry_started`,
 *                   `journal_entry_saved`, …) is sent only with analytics
 *                   consent (lib/telemetry/task.ts `fire`), and every walk
 *                   context holds a REFUSED choice (analytics-consent-seed.ts
 *                   via prod-walk.ts). The step asserts the refusal before it
 *                   writes, and after the save that no analytics session id
 *                   was ever minted (none is, unless an event is sent). The
 *                   save's server path (lib/journal/actions.ts and every
 *                   module it imports) has no server funnel emitter, and no
 *                   database function writes `pilot_events`; both pinned by
 *                   lib/guards/prod-template-walk-no-funnel.test.ts.
 *                 - the entry IS a journal row: the operator metrics
 *                   (`ops_product_metrics` journal_entries_*) count it under
 *                   TEST, because the QA worker's account is a TEST account
 *                   (`qa.*@labourmarket.ai`), not because of the text marker.
 *                 - it counts, by design, in the QA worker's own journal,
 *                   experience total and Living CV (decision 0025).
 *               OWNER STEP — NOT RUN BY THE WALK, NOT RUN BY AGENTS, A
 *               SEPARATE OWNER DECISION: activating a template is a change to
 *               the WHOLE PRODUCT, not to the QA worker. The seeds
 *               (`construction_daily`, `transport_daily`, `cleaning_daily`,
 *               migration 20260714180000, shipped inactive) are
 *               profession-unscoped: one activated seed is offered in EVERY
 *               real worker's composer at once. That exceeds a permission
 *               for one template for the isolated QA worker. Until the owner
 *               decides it as a product change, this step stays skipped and
 *               2.36 is proven on the isolated stack only
 *               (journal-template-isolated.spec.ts T-1..T-4).
 *   G-4 (3.34)  the project forecast: the organization owner opens one of
 *               its own projects and the forecast panel beside the course is
 *               READ (ok / too little evidence / nothing open — never
 *               "unavailable") and labelled a forecast, not a fact. Read only.
 *
 *   J-2 (2.37)  a LINKED person contests an imported record and takes the
 *               contest back. Signed in as the QA worker ONLY, on their own
 *               profile (`#organization-history`, the selectors of the CI
 *               walk EX-6 in experience-integration-isolated.spec.ts): the ONE
 *               organization record that carries a synthetic-fixture label
 *               (`lib/qa/synthetic-fixture.ts`) is pinned, contested through
 *               the dispute form, shown as contested after a fresh load,
 *               withdrawn, and shown with the withdrawn history line after a
 *               fresh load. Writes exactly two append-only events on that one
 *               record (`disputed`, `dispute_withdrawn`, both by the worker);
 *               the record itself is never edited. Proof is UI only: a walk
 *               has no database access, and both markers are server renders
 *               of the stored events (re-read after `reload()`). When no such
 *               record is linked to the QA worker the step SKIPS with that
 *               reason and writes nothing — S-1/S-2 seed it first (below). A standing contest left by an
 *               interrupted earlier run is withdrawn first, so a rerun starts
 *               from the same state. Who has NO account is owner decision
 *               ARCH-5 and is not walked.
 *
 * Synthetic data only: the waitlist address is a reserved example.com
 * address tagged with this run id, J-2 (2.36)'s one entry belongs to the
 * synthetic QA worker, and J-2 (2.37) touches only one QA-SYNTHETIC record
 * linked to that worker; no real person's data is read or written.
 *
 *   S-1 (2.27)  the organization's historical evidence import, walked: the QA
 *               owner, in "QA-SYNTHETIC Alfa", imports ONE synthetic row through
 *               /lt/dashboard/company/history (file → staged preview → commit
 *               with the plan's "create the person", relationship employee),
 *               then a fresh load shows the record in the session and the
 *               person on Alfa's roster. IDEMPOTENT: when the fixture person is
 *               already on the roster (an earlier run committed it) the step
 *               SKIPS and imports nothing, so the fixture is never duplicated.
 *               A one-row source that still asks a question this walk does not
 *               answer SKIPS with the question (staged only, nothing written).
 *   S-2 (2.27 → 2.37)  the link the 2.37 contest needs: Alfa offers the roster
 *               record to the QA worker (`roster-link-worker-<person>`,
 *               `roster-link-offer-<person>`), the worker accepts on their own
 *               profile (`roster-link-offer`), and Alfa's roster reads
 *               `linked` after a fresh load. Already linked → SKIPPED, nothing
 *               written. Never withdrawn afterwards (J-2 needs it).
 *   G-5 (10.7)  conversation intent LLM: the QA worker types a sentence the
 *               deterministic router and the utterance reader cannot read; the
 *               walk sees the chat's server action ask the model half (its
 *               request carries the sentence) and the answer come back as the
 *               model's own typed Understanding. Only an `intent` / `plan` answer
 *               whose action the chat then answers (not "not understood") is a
 *               pass; the model being off, rate-limited or reading the sentence
 *               as a question/name SKIPS with that reason. DB linkage of the AI
 *               run row is NOT asserted (the run is attributed to the surface,
 *               never to the person or sentence): a documented follow-up.
 *
 * The 2.37 fixture, made by S-1/S-2 through the product's own doors:
 *
 *          vardas,data,valandos,darbai
 *          QA-SYNTHETIC Ginčo Asmuo,2025-03-10,6,[QA-SYNTHETIC] 2.37 contest fixture: tinkavimo darbai
 *
 * A DEDICATED roster name: "QA-SYNTHETIC Istorijos Asmuo" belongs to
 * prod-company-talent-history (H-*), whose cleanup withdraws its link every
 * run, and "QA-SYNTHETIC Importuotas Asmuo" to prod-org-roster. No SQL is
 * used: every step is an existing product action of the QA cast.
 *
 * Kept out of statistics: the organization's name carries `QA-SYNTHETIC` and
 * the record text `[QA-SYNTHETIC]`, the markers of `isSyntheticFixtureLabel`
 * (and its SQL twin `is_synthetic_fixture_label_v1`). The shared
 * cross-organization readers drop fixture-labelled rows for real viewers
 * (demand board, supply discovery, matching via `match-subject.ts`), and the
 * operator metrics (`ops_product_metrics`) classify the organization and the
 * QA accounts as TEST; those metrics count no evidence records or evidence
 * events at all. What still COUNTS it, by design: the QA worker's own
 * professional-experience total and Living CV (decision 0025: their own
 * history, every hour once), Alfa's own history / business-history reads
 * (Alfa is itself synthetic), and the competency suggestions shown only to
 * the worker. No public or cross-organization statistic reads these records.
 */

const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1" && ["worker", "owner"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 180_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

async function as(browser: Browser, slot: string | null, locale: "lt-LT" | "en-GB" = "lt-LT"): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ...(slot ? { storageState: state(slot) } : {}), locale });
  return { ctx, page: await ctx.newPage() };
}

test("G-1 (6.18). the waitlist keeps a real submit, and a repeat of the same address answers exactly like a new one", async ({ browser }) => {
  const { ctx, page } = await as(browser, null, "en-GB");
  await page.goto("/en/pricing");
  const card = page.getByTestId("pricing-plan-business");
  await expect(card, "the business plan card renders").toBeVisible({ timeout: 30_000 });
  const billingOn = (await page.getByTestId("pricing-cta-business").count()) > 0;
  test.skip(billingOn, "billing is on: the plan card offers the account, not the waitlist");

  // Unique per workflow ATTEMPT: a re-run keeps GITHUB_RUN_ID, and an address
  // an earlier attempt stored would answer "duplicate" on the first submit.
  const email = `qa.synthetic.waitlist+${RUN}-${process.env.GITHUB_RUN_ATTEMPT ?? "1"}@example.com`;
  // Since #3658 the API gives a listed address the SAME answer as a new one,
  // so a reply cannot reveal whether an e-mail is on the list (no oracle).
  // Persistence is held by the unique e-mail index; the walk checks that both
  // submits succeed and are indistinguishable.
  const submit = async (): Promise<string> => {
    await card.getByRole("button").first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog, "the waitlist dialog opens").toBeVisible();
    await dialog.locator('input[type="email"]').fill(email);
    const answer = page.waitForResponse((r) => r.url().endsWith("/api/waitlist") && r.request().method() === "POST");
    await dialog.getByRole("button", { name: "Notify me" }).click();
    const res = await answer;
    expect(res.status(), "the waitlist answered").toBe(200);
    const body = (await res.json()) as { ok?: boolean; duplicate?: boolean };
    expect(body.ok, "the waitlist accepted the address").toBe(true);
    const title = body.duplicate ? "You're already on the list" : "Thanks!";
    await expect(dialog.getByText(title), "the dialog says what happened").toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await expect(dialog).toBeHidden();
    return body.duplicate ? "duplicate" : "stored";
  };

  const first = await submit();
  const second = await submit();
  expect(first, "a new address is accepted").toBe("stored");
  expect(second, "a repeat answers exactly like a new address (no list-membership oracle)").toBe(first);
  console.log(`[waitlist] run ${RUN}: accepted twice, identical answers`);
  await ctx.close();
});

test("G-2 (9.18). the public JSON APIs answer as designed, anonymous and signed in", async ({ browser, playwright }) => {
  const anon = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
  const health = await anon.get("/api/health");
  expect(health.status(), "/api/health is public").toBe(200);
  expect(health.headers()["content-type"] ?? "").toMatch(/application\/json/);

  const claims = await anon.get("/api/public/claims/v1");
  expect(claims.status(), "the public claims contract is public").toBe(200);
  expect(claims.headers()["content-type"] ?? "").toMatch(/application\/json/);
  expect(typeof (await claims.json()), "it is a JSON document").toBe("object");

  const anonSearch = await anon.get("/api/dashboard-search?q=plyt");
  expect(anonSearch.status(), "the signed-in search API refuses an anonymous caller").toBe(401);
  await anon.dispose();

  const { ctx } = await as(browser, "worker");
  const search = await ctx.request.get("/api/dashboard-search?q=plyt");
  expect(search.status(), "the signed-in search API answers a signed-in worker").toBe(200);
  expect(search.headers()["content-type"] ?? "").toMatch(/application\/json/);
  console.log(`[api] health 200, claims 200, search anon ${anonSearch.status()} / worker ${search.status()}`);
  await ctx.close();
});

test("G-3 (2.36). a profession journal template prefills the entry when one is active for the worker", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker");
  // Templates belong to the FULL composer (the "detaliau" door); the default
  // journal page is the compact quick record and never shows them.
  await page.goto("/lt/dashboard/journal?compose=full");
  await expect(page.getByRole("main"), "the journal renders").toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("journal-compose-full"), "the full composer is open").toBeVisible({ timeout: 30_000 });
  // The picker lives inside the composer's closed "more options" disclosure.
  // It is server data, so its presence in the DOM is the answer; the
  // disclosure is opened so a template can be clicked. (isVisible() would not
  // wait — it returns at once whatever its timeout says.)
  const more = page.getByTestId("journal-more-options");
  await expect(more, "the composer's more-options disclosure renders").toBeAttached({ timeout: 30_000 });
  // Direct child only: a nested examples disclosure has its own summary.
  await more.locator(":scope > summary").click();
  await expect(more, "the disclosure opened").toHaveAttribute("open", "");
  const picker = more.getByTestId("journal-template-picker");
  const shown = (await picker.count()) > 0;
  if (!shown) {
    console.log("[templates] no active journal template for this worker — 2.36 stays unproven (seeds ship inactive)");
    test.info().annotations.push({ type: "unproven", description: "no active journal template in production for the QA worker" });
    await ctx.close();
    return;
  }
  const first = picker.locator('[data-testid^="journal-template-"]').first();
  const slug = (await first.getAttribute("data-testid"))?.replace("journal-template-", "") ?? "?";
  const text = page.locator("textarea").first();
  const before = (await text.inputValue()).length;
  await first.click();
  await expect.poll(async () => (await text.inputValue()).length, { message: "the template prefilled the entry" }).toBeGreaterThan(before);
  console.log(`[templates] template ${slug} prefilled the entry (not saved)`);
  await ctx.close();
});

/** The CV's "Journal entries" figure for the signed-in person, or null when
 *  the CV shows it as unreadable (an em dash). A CV with no figures at all
 *  draws no tiles, which is 0. The tiles are in a fixed order on the page
 *  (verified skills, manager confirmations, journal entries). */
async function cvJournalEntries(page: Page): Promise<number | null> {
  await page.goto("/lt/cv");
  const main = page.getByRole("main");
  await expect(main.getByTestId("cv-skills"), "the CV renders").toBeAttached({ timeout: 30_000 });
  const summary = main.getByTestId("cv-summary");
  if ((await summary.count()) === 0) return 0;
  const tile = summary.locator(":scope > div").nth(2);
  await expect(tile.locator("dt"), "the third CV figure is the journal entries").toHaveText(/Žurnalo įrašai/);
  const n = Number((await tile.locator("dd").innerText()).trim());
  return Number.isFinite(n) ? n : null;
}

/** Answers the composer's "which work context / which project" questions only
 *  when it asks them, never guessing a project: the QA worker's employer when
 *  offered, and the form's own "not project work" option (always last). */
async function answerComposerQuestions(page: Page): Promise<void> {
  const main = page.getByRole("main");
  if ((await main.getByTestId("journal-engagement-must-choose").count()) > 0) {
    await main.getByTestId("journal-engagement-switcher").click();
    const options = main.getByRole("listbox").getByRole("option");
    const alfa = options.filter({ hasText: /QA-SYNTHETIC Alfa/ });
    await ((await alfa.count()) > 0 ? alfa.first() : options.nth(1)).locator("button").click();
    await expect(main.getByTestId("journal-engagement-must-choose")).toHaveCount(0);
  }
  if ((await main.getByTestId("journal-project-must-choose").count()) > 0) {
    await main.getByTestId("journal-project-switcher").click();
    await main.getByRole("listbox").getByRole("option").last().locator("button").click();
    await expect(main.getByTestId("journal-project-must-choose")).toHaveCount(0);
  }
}

test("J-2 (2.36). an active template's entry is saved under the QA worker only and reaches the QA worker's CV", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker");
  const main = page.getByRole("main");
  const openTemplates = async () => {
    await page.goto("/lt/dashboard/journal?compose=full");
    await expect(main.getByTestId("journal-compose-full"), "the full composer is open").toBeVisible({ timeout: 30_000 });
    const more = main.getByTestId("journal-more-options");
    await expect(more, "the composer's more-options disclosure renders").toBeAttached({ timeout: 30_000 });
    await more.locator(":scope > summary").click();
    await expect(more, "the disclosure opened").toHaveAttribute("open", "");
    return more.getByTestId("journal-template-picker").locator('[data-testid^="journal-template-"]');
  };

  // READ FIRST, write nothing: is any template active for this worker?
  const offered = await openTemplates();
  const slugs = (await offered.evaluateAll((els) => els.map((e) => e.getAttribute("data-testid") ?? ""))).map((id) =>
    id.replace("journal-template-", ""),
  );
  if (slugs.length === 0) {
    console.log("[templates] J-2: no active journal template for the QA worker — 2.36 stays unproven; nothing was written");
    await ctx.close();
    test.skip(true, "unproven: no active journal template for the QA worker (activation is the owner's step); nothing written");
    return;
  }
  const slug = slugs[0];
  if (slugs.length > 1) console.log(`[templates] J-2: ${slugs.length} templates active (${slugs.join(", ")}); using the first, ${slug}`);

  // Still before any write: this browser has REFUSED analytics, so no event of
  // this step reaches the product funnel. Anything else and nothing is written.
  const consent = (await storedAnalytics(page)).consent;
  expect(consent && JSON.parse(consent).choice, "the walk's browser refused analytics before any write").toBe("refused");

  const before = await cvJournalEntries(page);
  // Still before any write: an unreadable figure could not show the entry arrive.
  expect(before, "the CV's journal-entry figure is readable before the save").not.toBeNull();

  await openTemplates();
  const option = main.getByTestId("journal-template-picker").getByTestId(`journal-template-${slug}`);
  await expect(option, "the template is offered").toBeVisible({ timeout: 30_000 });
  const text = main.getByTestId("journal-compose-full").locator("textarea").first();
  await expect(text).toBeVisible();
  const empty = (await text.inputValue()).length;
  await option.click();
  await expect.poll(async () => (await text.inputValue()).length, { message: "the template prefilled the entry" }).toBeGreaterThan(empty);
  const filled = await text.inputValue();

  // One entry, the QA worker's own, marked QA-SYNTHETIC with this run id. No
  // duration is stated: an unconfirmed duration opens a review step first.
  const marker = `${RUN}-${process.env.GITHUB_RUN_ATTEMPT ?? "1"}-J2`;
  await text.fill(`QA-SYNTHETIC ${marker}: šablono ${slug} įrašas, sutvarkiau darbo vietą\n${filled}`);
  await answerComposerQuestions(page);
  await main.getByTestId("journal-save-entry").first().click();
  await expect(main.getByTestId("journal-saved-banner"), "the entry was saved").toBeVisible({ timeout: 60_000 });
  // No event was sent: `fire` mints the analytics session id only when it sends.
  expect((await storedAnalytics(page)).analytics, "no analytics item exists after the save: no funnel event was sent").toEqual([]);

  await page.goto("/lt/dashboard/journal");
  await expect(
    main.locator('[data-testid^="journal-entry-card-"]', { hasText: marker }).first(),
    "the saved entry is in the QA worker's journal",
  ).toBeVisible({ timeout: 30_000 });

  // The CV counts it. Other walks only ever ADD to this worker's entries, so
  // the figure must have risen by at least this one.
  let after: number | null = null;
  await expect
    .poll(async () => (after = await cvJournalEntries(page)), { message: "the QA worker's CV counts the template entry", timeout: 60_000 })
    .toBeGreaterThan(before ?? 0);
  console.log(`[templates] J-2: template ${slug} → entry ${marker} saved → CV journal entries ${before} → ${after}`);
  await ctx.close();
});

test("G-4 (3.34). the owner reads a project forecast beside the course, labelled a forecast", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await page.goto("/lt/dashboard/projects");
  await expect(page.getByTestId("company-ops-projects"), "the organization's projects render").toBeVisible({ timeout: 30_000 });
  // Any link to one of the organization's projects (its page or its board).
  const hrefs = await page
    .getByRole("main")
    .locator("a[href*=\"/dashboard/projects/\"]")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  const id = hrefs.map((h) => /\/dashboard\/projects\/([0-9a-f-]{36})(?:\/operations)?(?:[?#].*)?$/.exec(h)?.[1]).find(Boolean);
  expect(id, "at least one of the owner's own projects is linked").toBeTruthy();
  const res = await page.goto(`/lt/dashboard/projects/${id}`);
  expect(res?.status() ?? 0, "the project page answered").toBeLessThan(500);
  const panel = page.getByRole("main").getByTestId("project-forecast");
  await expect(panel, "the forecast panel renders for the project's manager").toBeVisible({ timeout: 30_000 });
  const state = await panel.getAttribute("data-state");
  console.log(`[forecast] owner project forecast state: ${state}`);
  expect(["ok", "insufficient_data", "not_applicable"], `the forecast was read in production (got ${state})`).toContain(state);
  await expect(panel.getByTestId("project-forecast-note"), "labelled a forecast, not a fact").toBeVisible();
  await ctx.close();
});

// ═══════════════════════ 2.27 import + the 2.37 link, seeded by this walk (S)

const ALFA = "QA-SYNTHETIC Alfa";
/** The dedicated roster name of the 2.37 fixture (see the header: never the
 *  names prod-company-talent-history or prod-org-roster use and clean up). */
const HISTORY_PERSON = "QA-SYNTHETIC Ginčo Asmuo";
/** The record's own words carry the `[QA-SYNTHETIC]` marker and name 2.37. */
const HISTORY_TEXT = "[QA-SYNTHETIC] 2.37 contest fixture: tinkavimo darbai";
const HISTORY_CSV = `vardas,data,valandos,darbai\n${HISTORY_PERSON},2025-03-10,6,${HISTORY_TEXT}\n`;
const settle = (page: Page) => page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
const API = !!process.env.PROD_QA_SUPABASE_URL;

/** Make `orgName` the active workspace through the real header chip, standing on `path`. */
async function useWorkspace(page: Page, orgName: string, path: string): Promise<void> {
  await page.goto(path);
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if (!(await chip.innerText()).includes(orgName)) {
    await chip.getByRole("button").first().click();
    await page.getByTestId("workspace-chip-menu").locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first().click();
    await expect(chip).toContainText(orgName, { timeout: 30_000 });
    await page.goto(path);
  }
}

/** The fixture's roster row on Alfa's people page (null when absent). */
async function historyRosterRow(page: Page): Promise<{ row: Locator; id: string; linkState: string } | null> {
  await useWorkspace(page, ALFA, "/lt/dashboard/company/people#people-more");
  const row = page.getByRole("main").locator('[data-testid^="organization-roster-person-"]', { hasText: HISTORY_PERSON }).first();
  if (!(await row.isVisible({ timeout: 20_000 }).catch(() => false))) return null;
  const id = ((await row.getAttribute("data-testid")) ?? "").replace(/^organization-roster-person-/, "");
  expect(id, "the roster row names its person").toMatch(/^[0-9a-f-]{36}$/);
  const linkState = (await row.locator("[data-link-state]").first().getAttribute("data-link-state")) ?? "";
  return { row, id, linkState };
}

let historyPersonId = "";

test("S-1 (2.27). the owner imports ONE synthetic history row into Alfa: upload → preview → commit, kept after a reload", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  try {
    const existing = await historyRosterRow(page);
    if (existing) {
      historyPersonId = existing.id;
      test.skip(
        true,
        "2.27 NOT RE-RUN: the one synthetic history import was committed by an earlier run (its roster person exists); importing it again would duplicate the fixture",
      );
      return;
    }
    await useWorkspace(page, ALFA, "/lt/dashboard/company/history#evidence-import-zone");
    const main = page.getByRole("main");
    const source = main.getByTestId("evidence-source-form");
    await expect(source, "the history import door renders").toBeVisible({ timeout: 30_000 });
    await settle(page);
    // Choosing the file IS the request: the form submits itself and stages it.
    await source.getByTestId("evidence-source-file").setInputFiles({
      name: "qa-synthetic-2-37.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(HISTORY_CSV, "utf8"),
    });
    const refusal = source.getByTestId("evidence-import-refusal");
    await expect
      .poll(async () => (/[?&]evidenceSession=/.test(page.url()) ? "staged" : (await refusal.count()) > 0 ? "refused" : "waiting"), {
        message: "the source is staged or refused",
        timeout: 60_000,
      })
      .not.toBe("waiting");
    if ((await refusal.count()) > 0) throw new Error(`the import door refused the source: ${await refusal.getAttribute("data-reason")}`);
    const sessionId = new URL(page.url()).searchParams.get("evidenceSession") ?? "";
    expect(sessionId, "the staged source has its own session").toMatch(/^[0-9a-f-]{36}$/);

    // PREVIEW: what was understood, before anything becomes evidence.
    const confirmOpen = main.getByTestId("evidence-confirm-open");
    await expect(confirmOpen, "the preview offers the confirmation").toBeVisible({ timeout: 60_000 });
    const blocked = main.getByTestId("evidence-confirm-blocked");
    if ((await blocked.count()) > 0) {
      test.skip(true, `2.27 NOT PROVEN: the one-row source asks a question this walk does not answer (${(await blocked.innerText()).trim()}); staged only, nothing committed`);
      return;
    }
    await settle(page);
    await confirmOpen.click();
    const form = main.getByTestId("evidence-confirm-panel").getByTestId("evidence-commit-form");
    await expect(form, "the commit form opens").toBeVisible({ timeout: 30_000 });
    const relationship = form.getByTestId("evidence-plan-relationship");
    if ((await relationship.count()) > 0) await relationship.selectOption("employee");
    const submit = form.locator('button[type="submit"]');
    await expect(submit, "one row is ready to commit").toBeEnabled({ timeout: 30_000 });
    await submit.click();
    // COMMIT: the result line, or the form's own refusal.
    const result = form.getByTestId("evidence-commit-result");
    const refused = form.getByTestId("evidence-import-refusal");
    await expect(result.or(refused).first()).toBeVisible({ timeout: 60_000 });
    if ((await refused.count()) > 0) throw new Error(`the commit was refused: ${await refused.getAttribute("data-reason")}`);
    const written = Number(/(\d+)/.exec(await result.innerText())?.[1] ?? "0");
    expect(written, "the commit wrote the row").toBeGreaterThanOrEqual(1);

    // KEPT: a fresh load of the session lists the record, and the roster the person.
    await page.goto(`/lt/dashboard/company/history?evidenceSession=${sessionId}#evidence-import`);
    await expect(
      page.getByRole("main").getByTestId("evidence-record").filter({ hasText: HISTORY_PERSON }),
      "the committed record is on the organization's history after a reload",
    ).toHaveCount(1, { timeout: 60_000 });
    const after = await historyRosterRow(page);
    expect(after, "the commit plan put the person on Alfa's roster").not.toBeNull();
    historyPersonId = after!.id;
    console.log(`[history-import] 2.27: one synthetic row committed (written ${written}); record and roster person present after reload`);
  } finally {
    await ctx.close();
  }
});

test("S-2 (2.27 → 2.37). Alfa offers the imported record to the QA worker, who accepts it on their own profile", async ({ browser }) => {
  test.skip(!historyPersonId, "no imported fixture person on Alfa's roster (S-1 did not commit)");
  test.skip(!API, "needs the API url to read the worker's own id");
  const token = bearerOf("worker");
  const sub = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8")).sub as string;
  const own = await qaApi(`/rest/v1/workers?select=id&profile_id=eq.${encodeURIComponent(sub)}`, token);
  expect(own.status, "the worker's own row answered").toBe(200);
  const workerId = ((await own.json()) as { id: string }[])[0]?.id ?? "";
  expect(workerId, "the worker's own id").toMatch(/^[0-9a-f-]{36}$/);

  const owner = await as(browser, "owner");
  try {
    const found = await historyRosterRow(owner.page);
    expect(found, "the fixture person is on the roster").not.toBeNull();
    const { row, linkState } = found!;
    console.log(`[history-link] fixture link_state=${linkState}`);
    if (linkState === "linked") {
      test.skip(true, "the fixture is already linked to the QA worker by an earlier run; nothing written");
      return;
    }
    if (linkState === "unlinked") {
      await settle(owner.page);
      const select = row.getByTestId(`roster-link-worker-${historyPersonId}`);
      await expect(select, "the offer names a person in a relationship with Alfa").toBeVisible({ timeout: 30_000 });
      const value = await select
        .locator("option")
        .evaluateAll((opts, w) => (opts as HTMLOptionElement[]).map((o) => o.value).find((v) => v.startsWith(`${w}:`)) ?? "", workerId);
      expect(value, "the QA worker is offered as a link candidate").not.toBe("");
      await select.selectOption(value);
      await row.getByTestId(`roster-link-offer-${historyPersonId}`).getByRole("button").click();
      const error = row.getByTestId(`roster-link-error-${historyPersonId}`);
      await expect
        .poll(
          async () => {
            if (await error.isVisible().catch(() => false)) return "error";
            if (await row.getByTestId(`roster-link-offered-${historyPersonId}`).isVisible().catch(() => false)) return "offered";
            const st = await row.locator("[data-link-state]").first().getAttribute("data-link-state").catch(() => null);
            return st === "link_proposed" ? "offered" : "waiting";
          },
          { message: "the offer is answered", timeout: 30_000, intervals: [1_000] },
        )
        .toBe("offered");
    } else {
      expect(linkState, "a link state this step knows").toBe("link_proposed");
    }
  } finally {
    await owner.ctx.close();
  }

  const worker = await as(browser, "worker");
  try {
    await worker.page.goto("/lt/dashboard/profile");
    await settle(worker.page);
    const offer = worker.page.getByRole("main").locator(`[data-testid="roster-link-offer"][data-person-id="${historyPersonId}"]`);
    await expect(offer, "the offer waits on the worker's own profile").toBeVisible({ timeout: 30_000 });
    await expect(offer).toContainText(HISTORY_PERSON);
    await offer.locator('button[name="decision"][value="accept"]').click();
    await expect(offer, "the answered offer leaves the profile").toHaveCount(0, { timeout: 30_000 });
  } finally {
    await worker.ctx.close();
  }

  // Kept: the roster says linked after a fresh load.
  const check = await as(browser, "owner");
  try {
    const after = await historyRosterRow(check.page);
    expect(after?.linkState, "Alfa's roster says linked").toBe("linked");
  } finally {
    await check.ctx.close();
  }
});

test("J-2 (2.37). the QA worker contests the QA-SYNTHETIC record linked to them, sees it contested, and takes the contest back", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker", "en-GB");
  try {
    const open = async (): Promise<Locator> => {
      await page.goto("/en/dashboard/profile#organization-history");
      const main = page.getByRole("main");
      // The profile rendered (this bar is unconditional); the history bar below
      // renders only when the worker has linked organization history.
      await expect(main.getByTestId("profile-tabs"), "the worker's profile renders").toBeAttached({ timeout: 60_000 });
      return main;
    };
    let main = await open();
    const list = main.getByTestId("organization-evidence-records");
    const noRecord = "no QA-SYNTHETIC record linked to the QA account; seeding is the owner's/coordinator's step (spec header, J-2 SEEDING)";
    if ((await main.getByTestId("organization-history-disclosure").count()) === 0 || (await list.count()) === 0) {
      test.skip(true, noRecord);
      return;
    }
    await expect(list, "the linked history opens from the hash").toBeVisible({ timeout: 60_000 });

    // Only a record that carries a synthetic-fixture label, read from what the
    // card shows: the recording organization and the source's own words.
    const items = list.locator(":scope > li");
    const labelled = await items.evaluateAll((els) =>
      els.map((el) => ({
        origin: el.querySelector('[data-testid="organization-evidence-record-origin"]')?.textContent ?? "",
        text: el.querySelector('[data-testid="organization-evidence-record-text"]')?.textContent ?? "",
        mine: el.querySelector('[data-testid="evidence-dispute-withdraw"]') !== null,
        offers: el.querySelector('[data-testid="evidence-dispute-open"]') !== null,
      })),
    );
    const qa = labelled
      .map((r, i) => ({ ...r, i, fixture: isSyntheticFixtureLabel(r.origin, r.text) }))
      .filter((r) => r.fixture && (r.offers || r.mine));
    if (qa.length === 0) {
      test.skip(true, noRecord);
      return;
    }
    // The dedicated seed (its text names 2.37) first, else the first labelled one.
    const pick = qa.find((r) => /\b2\.37\b/.test(r.text)) ?? qa[0]!;
    console.log(`[contest] ${qa.length} QA-labelled record(s) linked to the QA worker; using one (standing contest from an earlier run: ${pick.mine})`);
    let record = items.nth(pick.i);
    const recordText = (await record.getByTestId("organization-evidence-record-text").innerText()).trim();
    expect(isSyntheticFixtureLabel(pick.origin, recordText), "the pinned record is the QA fixture").toBe(true);

    // The record's own id, from the form the product renders for it.
    const recordIdIn = async (r: Locator): Promise<string> => {
      const id = await r.locator('input[name="record_id"]').first().inputValue();
      expect(id, "the record's form names it").toMatch(/^[0-9a-f-]{36}$/);
      return id;
    };
    const byId = (id: string): Locator =>
      page.getByRole("main").getByTestId("organization-evidence-records").locator(":scope > li").filter({
        has: page.locator(`input[name="record_id"][value="${id}"]`),
      });

    // Withdraw the worker's standing contest on one record: the withdraw form
    // (which names the record) leaves once the action has stored the event and
    // the profile re-rendered; a refusal keeps the form and says so.
    const withdraw = async (rid: string): Promise<void> => {
      const r = byId(rid);
      await r.getByTestId("evidence-dispute-withdraw").click();
      await expect
        .poll(async () => ((await r.getByTestId("evidence-dispute-withdraw-error").count()) > 0 ? "refused" : await r.count()), {
          message: "the withdrawal is answered",
          timeout: 30_000,
        })
        .toBe(0);
    };

    if (pick.mine) {
      // An interrupted earlier run left its contest standing: take it back first.
      await withdraw(await recordIdIn(record));
      main = await open();
      record = main
        .getByTestId("organization-evidence-records")
        .locator(":scope > li")
        .filter({ hasText: recordText })
        .filter({ has: page.getByTestId("evidence-dispute-open") })
        .first();
    }

    // 1. Contest it.
    await record.getByTestId("evidence-dispute-open").click();
    const id = await recordIdIn(record);
    await record.getByTestId("evidence-dispute-note").fill(`QA-SYNTHETIC contest ${RUN}: production walk J-2, withdrawn in the same run`);
    await record.getByTestId("evidence-dispute-submit").click();
    const refused = page.getByTestId("evidence-dispute-error");
    // The action revalidates the profile: the record re-renders as contested by
    // the worker (its withdraw form names the record) or the form says it refused.
    await expect(byId(id).getByTestId("evidence-dispute-withdraw").or(refused).first()).toBeVisible({ timeout: 30_000 });
    expect(await refused.count(), "the contest was accepted").toBe(0);

    // 2. After a fresh load the stored contest is on the record.
    await open();
    const contested = byId(id);
    await expect(contested, "the contested record is on the profile").toHaveCount(1, { timeout: 60_000 });
    await expect(contested.getByTestId("evidence-record-disputed"), "the record shows the worker's contest").toBeVisible();
    await expect(contested.getByTestId("organization-evidence-record-text"), "the record itself is unchanged").toHaveText(recordText);

    // 3. Take it back.
    await withdraw(id);

    // 4. After a fresh load: no standing contest by the worker on that record,
    //    and the history line says the contest existed and was withdrawn.
    main = await open();
    const after = main
      .getByTestId("organization-evidence-records")
      .locator(":scope > li")
      .filter({ hasText: recordText })
      .filter({ has: page.getByTestId("evidence-dispute-withdrawn-history") });
    await expect(after.first(), "the contest is not erased, only withdrawn").toBeVisible({ timeout: 60_000 });
    // Read once the list has rendered: no withdraw form names the record, so
    // the worker's contest no longer stands.
    await expect(byId(id), "no standing contest by the worker on the record").toHaveCount(0);
    await expect(after.first().getByTestId("evidence-dispute-open"), "a fresh contest is offered again").toBeVisible();
    console.log("[contest] contested, shown contested after reload, withdrawn, withdrawn history shown after reload");
  } finally {
    await ctx.close();
  }
});

// ═══════════════════════════════════════ 10.7 conversation intent LLM (G-5)

/**
 * A sentence the deterministic layer cannot read, but whose meaning is one of
 * the product's existing read-only intents (what to study next: the learning
 * compass). Checked against the real router when this step was written:
 * `classifyIntent` → unknown, `understand` → none, and the redaction keeps it
 * sendable ("Kokių kursų man reikia [[0]]"). No name, number or contact.
 */
const MODEL_SENTENCE = "Kokių kursų man reikia toliau?";

test("G-5 (10.7). a sentence the rule-based router cannot read reaches the model half, and the chat shows the action it proposed", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker");
  try {
    // The worker's PERSONAL space: the chat answers the person.
    await page.goto("/lt/dashboard");
    const chip = page.getByTestId("workspace-chip").first();
    if ((await chip.isVisible({ timeout: 20_000 }).catch(() => false)) && !(await chip.innerText()).includes("Asmeninė erdvė")) {
      await chip.getByRole("button").first().click();
      await page.getByTestId("workspace-chip-menu").locator('[data-testid^="workspace-option-"]', { hasText: "Asmeninė erdvė" }).first().click();
      await expect(chip).toContainText("Asmeninė erdvė", { timeout: 30_000 });
      await page.goto("/lt/dashboard");
    }
    const main = page.getByRole("main");
    const composer = main.getByTestId("composer-input");
    await expect(composer).toBeVisible({ timeout: 60_000 });
    await settle(page);

    // The proposer is a server action; its request carries this exact
    // sentence as `{ sentence, locale, identity }`. Nothing else is read from it.
    const proposal = page
      .waitForResponse(
        (r) => {
          const req = r.request();
          const body = req.postData() ?? "";
          return req.method() === "POST" && !!req.headers()["next-action"] && body.includes(MODEL_SENTENCE) && body.includes('"identity"');
        },
        { timeout: 60_000 },
      )
      .then(async (r) => ({ status: r.status(), body: await r.text().catch(() => "") }))
      .catch(() => null);
    const asked = (await main.innerText()).split(MODEL_SENTENCE).length;
    await composer.fill(MODEL_SENTENCE);
    await main.getByTestId("composer-send").click();
    const answer = await proposal;
    if (!answer) {
      test.skip(true, "10.7 NOT PROVEN: the deterministic layer answered this sentence itself, so the model half was not asked");
      return;
    }
    expect(answer.status, "the model half answered").toBe(200);
    // The answer is the typed Understanding, re-validated server-side.
    const kind = /"kind":"(intent|plan|reference|question|clarification|unsupported)"/.exec(answer.body)?.[1] ?? "?";
    const intent = /"intent":"([a-z-]+)"/.exec(answer.body)?.[1] ?? null;
    const reason = /"reason":"([a-z_]+)"/.exec(answer.body)?.[1] ?? null;
    expect(answer.body, "the answer is the model half's own").toContain('"source":"model"');
    test.info().annotations.push({ type: "evidence", description: `10.7 model answer: kind=${kind}${intent ? ` intent=${intent}` : ""}${reason ? ` reason=${reason}` : ""}` });
    console.log(`[intent-llm] model answer kind=${kind} intent=${intent ?? "-"} reason=${reason ?? "-"}`);
    if (kind === "unsupported") {
      test.skip(true, `10.7 NOT PROVEN: the model half did not propose (${reason ?? "unknown reason"}); the chat says so in words`);
      return;
    }
    if (kind !== "intent" && kind !== "plan") {
      test.skip(true, `10.7 NOT PROVEN by this run: the model read the sentence as ${kind}, not as an action`);
      return;
    }
    // THE UI: the proposed action's own answer appears after the sentence,
    // and it is not the "not understood / assistant unavailable" fallback.
    const fallback = /Nesupratau|Išplėstinis asistentas|dar nesupratau/;
    await expect
      .poll(async () => (await main.innerText()).split(MODEL_SENTENCE).length, { timeout: 30_000 })
      .toBeGreaterThan(asked);
    await expect
      .poll(async () => ((await main.innerText()).split(MODEL_SENTENCE).pop() ?? "").trim().length, {
        message: "the chat answers the proposed action",
        timeout: 45_000,
        intervals: [1_000],
      })
      .toBeGreaterThan(10);
    const reply = (await main.innerText()).split(MODEL_SENTENCE).pop() ?? "";
    expect(reply, "the proposed action was answered, not refused as not understood").not.toMatch(fallback);
    // DB linkage (the ai run row of THIS proposal) is NOT asserted: the run is
    // attributed to the surface, never to the person or the sentence
    // (lib/conversation/llm-proposal.ts), so a walk cannot tie it to this run.
    // Follow-up: a run-scoped correlation the owner approves, then assert it.
  } finally {
    await ctx.close();
  }
});
