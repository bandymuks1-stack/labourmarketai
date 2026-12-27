import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { clickUntilVisible } from "./click-until-visible";
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "./prod-walk";
import { isSyntheticFixtureLabel } from "../../lib/qa/synthetic-fixture";
import { moduleGroupsFor } from "../../lib/journal/journal-module-fields";
import { storedAnalytics } from "./first-visit-consent";
import { bearerOf, qaApi, subOf } from "./prod-qa-api";

/**
 * REGISTER GAPS — production proof for function-register rows that had no
 * walk of their own (2026-11-01 reconciliation). Dispatch only; one run is
 * a few small checks, each named by its register row:
 *
 *   G-1 (6.18)  the waitlist takes a REAL submit: one synthetic address is
 *               sent twice to the site's own endpoint and both answers are the
 *               same. Anon only, no mail is sent by this path.
 *   G-1b (7.1)  while online payment is closed, a signed-out phone visitor
 *               orders START from the plan's own card. Writes ONE tagged row
 *               in the request queue and raises the real internal alert; the
 *               coordinator reads that row after the run. The site takes three
 *               such requests per address in 15 minutes, so this is not in the
 *               request-doors walk, which already sends three.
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
 *               reason and writes nothing — seeding is the owner's or the
 *               coordinator's step (below). A standing contest left by an
 *               interrupted earlier run is withdrawn first, so a rerun starts
 *               from the same state. Who has NO account is owner decision
 *               ARCH-5 and is not walked.
 *
 * The three steps below never skip: what they cannot prove FAILS by name.
 *
 *   E-1 (2.17)  the ESCO search: on the profile's skills block the QA worker
 *               types a Lithuanian prefix, gets Lithuanian suggestions, picks
 *               one and leaves without saving; a fresh load shows nothing kept.
 *   G-5 (10.7)  the conversation's model half: the QA worker types a sentence
 *               the rule-based router cannot read; the model proposes one
 *               existing action and the chat answers it. Reads only.
 *   E-2 (2.36)  the ONE journal adapts its fields to the person's profession
 *               (owner decisions 2026-09-11 and 2026-12-05; separate journals
 *               per profession are superseded). The full composer shows the
 *               module fields the worker's linked profession composes; ONE
 *               QA-SYNTHETIC entry is saved with one of them filled, read back
 *               after a fresh load, and removed through the journal's own
 *               delete control (again in afterAll when the step stopped
 *               half-way). It needs no template and activates none.
 *
 * Synthetic data only: the waitlist address is a reserved example.com
 * address tagged with this run id, J-2 (2.36)'s and E-2's one entry each
 * belong to a synthetic QA worker, and J-2 (2.37) touches only one QA-SYNTHETIC
 * record linked to that worker; no real person's data is read or written.
 *
 * ── J-2 (2.37) SEEDING (owner / coordinator, once; NOT done by this walk or by agents)
 *
 * J-2 (2.37) needs ONE organization record about a roster person of a QA-SYNTHETIC
 * organization, linked to the QA worker (slot `worker`, the Alfa employee of
 * `lib/testing/prod-qa-guard.ts`) by the worker's OWN confirmation. Made
 * through the product's own doors, as EX-0 does in CI (there the records are
 * written with the local service key only because the import UI is not what
 * that walk is about; in production use the import door):
 *
 *   1. As the QA owner, workspace "QA-SYNTHETIC Alfa (testinis subjektas)"
 *      (header workspace chip), open /lt/dashboard/company/history and import
 *      a one-row file through the import door (upload → preview → commit),
 *      for example `qa-synthetic-2-37.csv`:
 *
 *          vardas,data,valandos,darbai
 *          QA-SYNTHETIC Ginčo Asmuo,2025-03-10,6,[QA-SYNTHETIC] 2.37 contest fixture: tinkavimo darbai
 *
 *      Let the commit plan create the person (relationship "employee"). Use a
 *      DEDICATED roster name: "QA-SYNTHETIC Istorijos Asmuo" belongs to
 *      prod-company-talent-history (H-*), whose cleanup withdraws its link
 *      every run, and "QA-SYNTHETIC Importuotas Asmuo" to prod-org-roster.
 *   2. Still as the owner in Alfa, /lt/dashboard/company/people#people-import-section:
 *      on that roster row pick the QA worker in `roster-link-worker-<person id>`
 *      and send the offer (`roster-link-offer-<person id>`).
 *   3. As the QA worker, /lt/dashboard/profile: the offer waits at the top
 *      (`roster-link-offer`) — Accept. The link is now `linked` /
 *      `worker_confirmed`, and the record is on the worker's
 *      `#organization-history`.
 *
 * Never withdraw that link afterwards (it would make J-2 skip again). No SQL
 * is needed or proposed: every step above is an existing product action of
 * the QA cast.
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
  await expect(page.getByTestId("pricing-plan-business"), "the business plan card renders").toBeVisible({ timeout: 30_000 });

  // Unique per workflow ATTEMPT: a re-run keeps GITHUB_RUN_ID.
  const email = `qa.synthetic.waitlist+${RUN}-${process.env.GITHUB_RUN_ATTEMPT ?? "1"}@example.com`;
  // The plan cards no longer open the waitlist (they take an order request), so the
  // walk calls the site's own endpoint from the page, as the waitlist form does.
  // Since #3658 the API gives a listed address the SAME answer as a new one,
  // so a reply cannot reveal whether an e-mail is on the list (no oracle).
  // Persistence is held by the unique e-mail index; the walk checks that both
  // submits succeed and are indistinguishable.
  const submit = () =>
    page.evaluate(async (address) => {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, locale: "en", source: "prod_walk" }),
      });
      return { status: res.status, body: (await res.json()) as { ok?: boolean } };
    }, email);

  const first = await submit();
  const second = await submit();
  expect(first.status, "the waitlist answered").toBe(200);
  expect(first.body.ok, "a new address is accepted").toBe(true);
  expect(second, "a repeat answers exactly like a new address (no list-membership oracle)").toEqual(first);
  console.log(`[waitlist] run ${RUN}: accepted twice, identical answers`);
  await ctx.close();
});

test("G-1b (7.1). a signed-out visitor orders a plan from the pricing page on a phone", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "lt-LT" });
  const page = await ctx.newPage();
  const stripe: string[] = [];
  page.on("request", (r) => {
    if (/(^|\.)stripe\.com$/.test(new URL(r.url()).hostname)) stripe.push(r.url());
  });
  try {
    await page.goto("/lt/pricing");
    const card = page.getByTestId("pricing-plan-business");
    await expect(card).toBeVisible({ timeout: 60_000 });
    // Only the card's own state excuses a missing order button.
    test.skip((await card.getAttribute("data-open")) === "true", "online payment is open: the card takes no order request");
    const form = card.getByTestId("plan-request-form");
    await expect(async () => {
      if (!(await form.isVisible())) await card.getByTestId("plan-request-open-business").click({ timeout: 5_000 });
      await expect(form).toBeVisible({ timeout: 2_000 });
    }, "the plan can be ordered while online payment is closed").toPass({ timeout: 60_000 });
    const openedAt = Date.now();
    await form.locator('[name="name"]').fill(`QA-SYNTHETIC R${RUN} UAB`);
    await form.locator('[name="email"]').fill(`qa.synthetic+${RUN}.plan@example.invalid`);
    await form.locator('[name="country"]').selectOption("LT");
    // A form sent inside the anti-bot interval answers "received" and stores nothing.
    await expect.poll(() => Date.now() - openedAt, { timeout: 10_000, intervals: [250] }).toBeGreaterThan(4_000);
    await form.getByTestId("plan-request-send").click();
    const received = card.getByTestId("plan-request-received");
    const problem = card.getByTestId("plan-request-problem");
    await expect(received.or(problem)).toBeVisible({ timeout: 60_000 });
    if (await problem.isVisible()) throw new Error(`the order was refused: ${await problem.innerText()}`);
    expect(page.url(), "nobody is sent to sign up").toContain("/lt/pricing");
    expect(stripe, "no request went to Stripe").toEqual([]);
    console.log(`[plan-order] run ${RUN}: received`);
  } finally {
    await ctx.close();
  }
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

// ═══════════════════════════════════════ 2.17 ESCO search (E-1)

/** Only a Lithuanian label starts like this ("naudoti …"), so the answers prove the language too. */
const ESCO_PREFIX = "naud";

test("E-1 (2.17). the skill field suggests ESCO skills in Lithuanian, one can be picked, and leaving saves nothing", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker");
  const section = page.getByRole("main").getByTestId("skill-clarify-section");
  const field = section.getByTestId("esco-typeahead-skill");
  const items = section.getByTestId("candidate-skill-item");
  const open = async () => {
    await page.goto("/lt/dashboard/profile?tab=skills#candidate-skills");
    await expect(field, "the profile's skills block carries the ESCO search").toBeVisible({ timeout: 60_000 });
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  };
  await open();
  const kept = await items.count();

  const list = section.getByTestId("skill-clarify-form").getByRole("listbox");
  // Typed before the field hydrated, the search never starts: type until it answers.
  await expect(async () => {
    await field.fill("");
    await field.fill(ESCO_PREFIX);
    await expect(list).toBeVisible({ timeout: 8_000 });
  }, "typing a prefix opens the suggestions").toPass({ timeout: 60_000 });
  const labels = (await list.getByRole("button").allInnerTexts()).map((l) => l.trim());
  expect(labels.length, "the search answered with suggestions").toBeGreaterThan(0);
  expect(labels.filter((l) => !l.toLowerCase().startsWith(ESCO_PREFIX)), "every suggestion is a Lithuanian label with that prefix").toEqual([]);
  const picked = labels[0]!;
  await list.getByRole("button", { name: picked, exact: true }).first().click();
  await expect(field, "the picked skill is in the field").toHaveValue(picked);

  await page.goto("/lt/dashboard/profile");
  await open();
  await expect(field, "the unsaved pick is gone after leaving").toHaveValue("");
  await expect(items, "nothing was saved").toHaveCount(kept);
  console.log(`[esco] ${labels.length} suggestion(s) for "${ESCO_PREFIX}"; picked one, saved nothing`);
  await ctx.close();
});

// ═══════════════════════════════════════ 10.7 conversation intent LLM (G-5)

/**
 * A sentence the deterministic layer cannot read, but whose meaning is one of
 * the product's existing read-only intents (what to study next: the learning
 * compass). Checked against the real router when this step was written:
 * `classifyIntent` → unknown, `understand` → none, and the redaction keeps it
 * sendable. No name, number or contact.
 */
const MODEL_SENTENCE = "Kokių kursų man reikia toliau?";

test("G-5 (10.7). a sentence the rule-based router cannot read reaches the model half, and the chat answers the action it proposed", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker");
  // The worker's PERSONAL space: the chat answers the person.
  await page.goto("/lt/dashboard");
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if (!(await chip.innerText()).includes("Asmeninė erdvė")) {
    await chip.getByRole("button").first().click();
    await page.getByTestId("workspace-chip-menu").locator('[data-testid^="workspace-option-"]', { hasText: "Asmeninė erdvė" }).first().click();
    await expect(chip).toContainText("Asmeninė erdvė", { timeout: 30_000 });
    await page.goto("/lt/dashboard");
  }
  const main = page.getByRole("main");
  const composer = main.getByTestId("composer-input");
  await expect(composer).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);

  // The proposer is a server action; its request carries this exact sentence
  // as `{ sentence, locale, identity }`. Nothing else is read from it.
  const proposal = page
    .waitForResponse(
      (r) => {
        const req = r.request();
        const body = req.postData() ?? "";
        return req.method() === "POST" && !!req.headers()["next-action"] && body.includes(MODEL_SENTENCE) && body.includes('"identity"');
      },
      { timeout: 60_000 },
    )
    .then(async (r) => ({ status: r.status(), body: await r.text() }))
    .catch(() => null);
  await composer.fill(MODEL_SENTENCE);
  await main.getByTestId("composer-send").click();
  await expect(main.getByTestId("msg-user").filter({ hasText: MODEL_SENTENCE }).last(), "the sentence is in the conversation").toBeVisible({ timeout: 30_000 });
  const answer = await proposal;
  expect(answer, "10.7 NOT PROVEN: the model half was not asked (the rule-based router now reads this sentence, or the call never answered)").not.toBeNull();
  expect(answer!.status, "the model half answered").toBe(200);
  // The answer is the typed Understanding, re-validated server-side.
  const kind = /"kind":"(intent|plan|reference|question|clarification|unsupported)"/.exec(answer!.body)?.[1] ?? "?";
  const intent = /"intent":"([a-z-]+)"/.exec(answer!.body)?.[1] ?? "-";
  const reason = /"reason":"([a-z_]+)"/.exec(answer!.body)?.[1] ?? "-";
  console.log(`[intent-llm] model answer kind=${kind} intent=${intent} reason=${reason}`);
  expect(["intent", "plan"], `10.7 NOT PROVEN: the model half proposed no action (kind ${kind}, reason ${reason})`).toContain(kind);
  expect(["learning-compass", "skill-gap"], `10.7 NOT PROVEN: the sentence asks what to learn next, the model half read it as "${intent}"`).toContain(intent);
  expect(answer!.body, "the proposal is the model half's own").toContain('"source":"model"');

  // THE UI: the proposed action's own answer follows the sentence, and it is
  // not the "not understood / assistant unavailable / failed" fallback.
  const reply = async () => ((await main.getByTestId("conversation-thread").innerText()).split(MODEL_SENTENCE).pop() ?? "").trim();
  await expect(main.getByTestId("chat-typing"), "the answer finished").toHaveCount(0, { timeout: 60_000 });
  await expect.poll(async () => (await reply()).length, { message: "the chat answers the proposed action", timeout: 30_000 }).toBeGreaterThan(10);
  expect(await reply(), "the proposed action was answered, not refused").not.toMatch(/nesupratau|Išplėstinis asistentas|įvyko klaida/i);
  // The stored run of THIS proposal is not asserted: it is attributed to the
  // surface, never to the person or the sentence (lib/conversation/llm-proposal.ts).
  await ctx.close();
});

// ═══════════════════════════════════════ 2.36 the profession's journal fields (E-2)

type ModuleGroups = ReturnType<typeof moduleGroupsFor>;

/**
 * The fields a synthetic worker's PRIMARY profession composes, read with that
 * worker's own token (own rows and the public ESCO catalogue) and the
 * product's own pure composer. Empty: no primary profession, or one the
 * catalogue does not link. The composer uses the primary one unless the entry
 * names another direction.
 */
async function professionFields(slot: string): Promise<ModuleGroups> {
  const token = bearerOf(slot);
  const read = async <T,>(path: `/rest/v1/${string}`): Promise<T[]> => {
    const res = await qaApi(path, token);
    expect(res.status, `${slot}: ${path.split("?")[0]} answered`).toBe(200);
    return (await res.json()) as T[];
  };
  const [worker] = await read<{ id: string }>(`/rest/v1/workers?select=id&profile_id=eq.${encodeURIComponent(subOf(token))}`);
  if (!worker) return [];
  const [primary] = await read<{ professions: { esco_uri: string | null } | null }>(
    `/rest/v1/worker_professions?select=professions(esco_uri)&worker_id=eq.${encodeURIComponent(worker.id)}&is_primary=eq.true&limit=1`,
  );
  const uri = primary?.professions?.esco_uri;
  if (!uri) return [];
  const [occupation] = await read<{ isco_group: string | null }>(
    `/rest/v1/esco_occupations?select=isco_group&esco_uri=eq.${encodeURIComponent(uri)}&limit=1`,
  );
  return moduleGroupsFor({ iscoGroups: [occupation?.isco_group ?? null] });
}

/** E-2's entry while it may still be in the journal; set BEFORE the save, null once removed. */
let moduleEntry: { slot: string; marker: string; saved: boolean } | null = null;

/** Removes the entry carrying `marker` through the journal's own two-step delete; false when no card carries it. */
async function removeOwnEntry(page: Page, marker: string): Promise<boolean> {
  const main = page.getByRole("main");
  await page.goto("/lt/dashboard/journal");
  const card = main.locator('[data-testid^="journal-entry-card-"]', { hasText: marker }).first();
  if (!(await card.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false))) return false;
  const id = ((await card.getAttribute("data-testid")) ?? "").replace("journal-entry-card-", "");
  const yes = main.getByTestId(`journal-entry-delete-${id}-yes`);
  const del = main.getByTestId(`journal-entry-delete-${id}`);
  await clickUntilVisible(del, yes, {
    what: "the delete question",
    prepare: async () => {
      // The control sits behind the entry's own "more" disclosure.
      if (!(await del.isVisible())) await main.getByTestId(`journal-entry-more-${id}`).locator("summary").first().click();
    },
  });
  await yes.click();
  await expect(main.getByTestId(`journal-entry-deleted-${id}`), "the synthetic entry was removed").toBeVisible({ timeout: 30_000 });
  return true;
}

test.afterAll(async ({ browser }) => {
  test.setTimeout(120_000);
  if (!moduleEntry) return;
  const { slot, marker, saved } = moduleEntry;
  const { ctx, page } = await as(browser, slot);
  try {
    const removed = await removeOwnEntry(page, marker);
    if (saved) expect(removed, `cleanup: the saved entry ${marker} was found and removed`).toBe(true);
    console.log(`[module-fields] cleanup: ${removed ? "the entry was removed" : "no entry of this run is in the journal"}`);
    moduleEntry = null;
  } finally {
    await ctx.close();
  }
});

test("E-2 (2.36). the journal shows the fields of the worker's own profession; an entry keeps one of them and is removed", async ({ browser }) => {
  let slot = "";
  let groups: ModuleGroups = [];
  for (const candidate of ["worker", "worker2"]) {
    groups = await professionFields(candidate);
    console.log(`[module-fields] ${candidate}: ${groups.map((g) => g.moduleId).join(", ") || "no linked primary profession"}`);
    if (groups.length > 0) {
      slot = candidate;
      break;
    }
  }
  expect(
    slot,
    "2.36 NOT PROVEN: no synthetic worker's primary profession is linked to ESCO; choose a linked one (for example a welder) in that worker's profile once, then run again",
  ).not.toBe("");

  const { ctx, page } = await as(browser, slot);
  const main = page.getByRole("main");
  await page.goto("/lt/dashboard/journal?compose=full");
  const composer = main.getByTestId("journal-compose-full");
  await expect(composer, "the full composer is open").toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  const more = main.getByTestId("journal-more-options");
  await more.locator(":scope > summary").click();
  await expect(more, "the disclosure opened").toHaveAttribute("open", "");
  // The work-context and project questions sit inside the disclosure.
  await answerComposerQuestions(page);
  for (const g of groups) {
    const group = main.getByTestId(`journal-module-fields-${g.moduleId}`);
    await expect(group, `the profession's "${g.moduleId}" group is shown`).toBeVisible({ timeout: 30_000 });
    for (const field of g.slugs) await expect(group.getByTestId(`journal-module-fields-${field}`)).toBeVisible();
  }

  // Before any write: this browser refused analytics, so nothing below reaches the product funnel.
  const consent = (await storedAnalytics(page)).consent;
  expect(consent && JSON.parse(consent).choice, "the walk's browser refused analytics before any write").toBe("refused");

  // No duration is stated: an unconfirmed duration opens a review step first.
  const marker = `${RUN}-${process.env.GITHUB_RUN_ATTEMPT ?? "1"}-E2`;
  const value = `QA-SYNTHETIC ${marker} laukas`;
  const slug = groups[0]!.slugs[0]!;
  const text = composer.locator("textarea").first();
  await text.fill(`QA-SYNTHETIC ${marker}: sutvarkiau darbo vietą`);
  const input = main.getByTestId(`journal-module-fields-${slug}`);
  await input.fill(value);
  await expect(input, "the field keeps what was typed").toHaveValue(value);
  moduleEntry = { slot, marker, saved: false };
  await main.getByTestId("journal-save-entry").first().click();
  await expect(main.getByTestId("journal-saved-banner"), "the entry was saved").toBeVisible({ timeout: 60_000 });
  moduleEntry.saved = true;
  expect((await storedAnalytics(page)).analytics, "no analytics item exists after the save: no funnel event was sent").toEqual([]);

  // Read back from the server: the stored field is on the entry's own card.
  await page.goto("/lt/dashboard/journal");
  const card = main.locator('[data-testid^="journal-entry-card-"]', { hasText: `${marker}: sutvarkiau` }).first();
  await expect(card, "the saved entry is in the worker's journal").toBeVisible({ timeout: 30_000 });
  const id = ((await card.getAttribute("data-testid")) ?? "").replace("journal-entry-card-", "");
  await expect(main.getByTestId(`journal-entry-module-fields-${id}`), "the entry carries the profession's field").toContainText(value);

  expect(await removeOwnEntry(page, marker), "the synthetic entry was found to be removed").toBe(true);
  moduleEntry = null;
  console.log(`[module-fields] ${slot}: ${groups.length} group(s) shown, field ${slug} saved, read back, entry removed`);
  await ctx.close();
});
