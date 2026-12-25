import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "./prod-walk";
import { closeOpenSyntheticNeedsOrFail } from "./prod-synthetic-needs";

import { bearerOf, qaApi } from "./prod-qa-api";
import { chooseDemandCountryIfEmpty } from "./demand-country";
import { closeOwnNeed, requestIdOf } from "./prod-need-close";

/**
 * PRODUCTION COMPANY CHAIN — the three company-path steps the Product Master
 * Map still held as CODE_READY (2026-10-19):
 *
 *   4.11 Candidates — a company opens a need and sees the person who raised a hand on it;
 *   4.16 Contact    — it contacts that person, and the person sees they were contacted;
 *   3.33 Hours      — the company AND the agency each record a day's hours for
 *                     their worker on a site (the agency path's one open step);
 *   #2680           — on a need that names no trade, the hand-raiser is still
 *                     shown to the company, labelled "not assessed" (U-1..U-3).
 *
 * Cast (`lib/testing/prod-qa-guard.ts`, all synthetic):
 *   worker   qa.worker+multiw — Vytas Darbininkas, employee of Alfa
 *   manager  runs "QA-SYNTHETIC Gama" — the need the worker raises a hand on
 *   owner    owns "QA-SYNTHETIC Alfa" — records Vytas's hours (company)
 *   agency   runs "QA-SYNTHETIC Agentūra" — records hours for its roster worker (agency)
 *
 * Every step is what a person does in the browser. The one API call reads the
 * worker's OWN row with the worker's own token, to know which candidate card
 * is theirs; it writes nothing. Failure messages carry counts and states only.
 * Idempotent: a rerun withdraws and raises the hand again, reuses the site.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const SUPA = process.env.PROD_QA_SUPABASE_URL ?? "";
const ANON = process.env.PROD_QA_ANON_KEY ?? "";
const ALFA = "QA-SYNTHETIC Alfa";
const AGENCY = "QA-SYNTHETIC Agentūra";
const GAMA = "QA-SYNTHETIC Gama";
const SITE = "QA-SYNTHETIC objektas";
const NOTE = `QA-SYNTHETIC ${RUN}`;
// This walk's OWN need. It used to borrow whatever Gama need another walk left
// open; prod-mcp-agents closes every QA-SYNTHETIC need, so after it ran the
// board had none (run 39792445120). A trade is named so scouting can
// structure the need and list the hand-raiser.
const NEED_ROLE = `QA-SYNTHETIC kandidatai mūrininkai ${RUN}`;
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED =
  process.env.PROD_QA_WALK === "1" &&
  SUPA !== "" &&
  ANON !== "" &&
  ["worker", "manager", "owner", "agency"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 240_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

/**
 * `screen`: unset = the walk's device (a desktop, or a phone when the walk is dispatched for
 * one); "phone" / "desktop" = this step is ABOUT that screen and runs on it on every walk.
 */
async function as(browser: Browser, slot: string, screen?: boolean | "phone" | "desktop"): Promise<{ ctx: BrowserContext; page: Page }> {
  const named = screen === true ? "phone" : screen || undefined;
  const ctx = await browser.newContext({
    storageState: state(slot),
    locale: "lt-LT",
    ...(named === "phone" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}),
    ...(named === "desktop" ? { viewport: { width: 1280, height: 720 } } : {}),
  });
  return { ctx, page: await ctx.newPage() };
}

/**
 * The page content, never the streaming holder. Dashboard pages stream through
 * a hidden `<div id="S:n">` whose reveal is rAF-driven; in a never-painting
 * headless tab that hidden copy sits outside <main> beside the rendered one,
 * so a bare testid fails strict mode at once and a count reads double
 * (project-execution 40081437313 E-11 `hours-worker-select`, and its cleanup
 * `toHaveCount(0)`; calendar-journal-history.spec.ts). Strict inside <main>
 * still fails if a page really renders something twice.
 */
const inMain = (page: Page): Locator => page.getByRole("main");

/** Make `orgName` the active workspace through the real header chip. */
async function useWorkspace(page: Page, orgName: string): Promise<void> {
  await page.goto("/lt/dashboard/company/people");
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if ((await chip.innerText()).includes(orgName)) return;
  await chip.getByRole("button").first().click();
  const menu = page.getByTestId("workspace-chip-menu");
  await menu.locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first().click();
  await expect(chip).toContainText(orgName, { timeout: 30_000 });
}

let workerId = "";
let requestId = "";

test("C-0. the worker's own worker id (own row, own token)", async () => {
  const token = bearerOf("worker");
  const sub = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).sub as string;
  const res = await qaApi(`/rest/v1/workers?select=id&profile_id=eq.${encodeURIComponent(sub)}`, token);
  expect(res.status, "own worker row answered").toBe(200);
  const rows = (await res.json()) as { id: string }[];
  expect(rows.length, "exactly one own worker row").toBe(1);
  workerId = rows[0].id;
});


/**
 * Post a need through Gama's demand intake (Gama is the active workspace) and
 * return its id, found on the scouting list by `marker` (a run-unique part of
 * the role the list shows).
 */
async function submitNeed(page: Page, role: string, description: string): Promise<"done" | "limit"> {
  await page.goto("/lt/dashboard/company/needs?audience=need#demand-intake");
  await inMain(page).getByTestId("demand-role").fill(role);
  await inMain(page).getByTestId("demand-description").fill(description);
  await inMain(page).getByTestId("demand-next").click();
  const size = inMain(page).getByTestId("demand-team-size");
  if (await size.isVisible().catch(() => false)) await size.fill("1");
  await chooseDemandCountryIfEmpty(page);
  await inMain(page).getByTestId("demand-next").click();
  await inMain(page).getByTestId("demand-create").click();
  const done = inMain(page).getByTestId("demand-done");
  const limit = inMain(page).getByTestId("demand-open-need-limit");
  await expect(done.or(limit)).toBeVisible({ timeout: 30_000 });
  return (await limit.isVisible()) ? "limit" : "done";
}

/**
 * Gama is on the free plan (one open need). A walk that stopped before its
 * cleanup leaves a QA-SYNTHETIC need open and the next walk's intake is refused
 * (company-chain 39960149411 left one; the limit is the product working). Close
 * the synthetic leftovers through the scouting page's own controls, never this
 * run's need.
 */
async function closeSyntheticLeftovers(page: Page): Promise<number> {
  await page.goto("/lt/dashboard/company/scouting");
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  const ids = new Set<string>();
  for (const a of await page.locator('a[href*="/dashboard/company/scouting?request="]', { hasText: "QA-SYNTHETIC" }).all()) {
    if ((await a.innerText().catch(() => "")).includes(RUN)) continue;
    const id = requestIdOf(await a.getAttribute("href"));
    if (id) ids.add(id);
  }
  let closed = 0;
  // Fails loudly: a leftover that cannot be closed is the reason this run's
  // need is refused, and the error names it.
  for (const id of [...ids].slice(0, 5)) {
    if ((await closeNeed(page, id)) === "closed") closed += 1;
  }
  console.info(`[company-chain] synthetic leftovers seen=${ids.size} closed=${closed}`);
  return closed;
}

async function postNeed(page: Page, role: string, description: string, marker: string): Promise<string> {
  let outcome = await submitNeed(page, role, description);
  if (outcome === "limit" && (await closeSyntheticLeftovers(page)) > 0) {
    outcome = await submitNeed(page, role, description);
  }
  expect(outcome, "the open-need limit refused this run's need").toBe("done");
  await page.goto("/lt/dashboard/company/scouting");
  const link = page.locator('a[href*="/dashboard/company/scouting?request="]', { hasText: marker }).first();
  await expect(link, "this run's need is listed among Gama's needs").toBeVisible({ timeout: 30_000 });
  const id = requestIdOf(await link.getAttribute("href"));
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

/** Close one need through its own lifecycle controls (Gama is the active workspace). */
async function closeNeed(page: Page, id: string): Promise<"closed" | "already-closed"> {
  const outcome = await closeOwnNeed(page, id);
  if (outcome === "closed") closedHere.add(id);
  return outcome;
}

/** Needs this run already closed — afterAll never revisits them. */
const closedHere = new Set<string>();

/** The worker raises a hand on need `id` from the full opportunities board (from "not interested"). */
async function raiseHand(page: Page, id: string): Promise<void> {
  await page.goto("/lt/dashboard/opportunities?view=all");
  await expect(inMain(page).getByTestId("opportunities-list")).toBeVisible({ timeout: 60_000 });
  const card = page.locator(`li[id="opp-${id}"]`);
  await expect(card.locator('[data-testid^="interest-"]').first(), "the need's card offers interest").toBeVisible({
    timeout: 60_000,
  });
  const withdraw = card.getByTestId("interest-withdraw");
  if (await withdraw.isVisible().catch(() => false)) {
    await withdraw.click();
    await expect(card.getByTestId("interest-express")).toBeVisible({ timeout: 30_000 });
  }
  await card.getByTestId("interest-express").click();
  await expect(card.getByTestId("interest-sent")).toHaveAttribute("data-interest-status", "interested", {
    timeout: 30_000,
  });
}

test("C-0b. Gama posts this run's need through the demand intake", async ({ browser }) => {
  test.setTimeout(480_000); // room for the leftover cleanup
  const { ctx, page } = await as(browser, "manager");
  await useWorkspace(page, GAMA);
  requestId = await postNeed(
    page,
    NEED_ROLE,
    `${NOTE}: synthetic need for the production company-chain walk, 1 mūrininkas.`,
    RUN,
  );
  await ctx.close();
});

test("C-1. the worker raises a hand on Gama's need from the opportunities board", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker");
  // The pristine page is the worker's PERSONAL first view (owner addendum
  // 2026-10-09); the whole board, with every need's card, is `?view=all`.
  await page.goto("/lt/dashboard/opportunities?view=all");
  await expect(inMain(page).getByTestId("opportunities-list")).toBeVisible({ timeout: 60_000 });
  const cards = page
    .locator(`li[id="opp-${requestId}"]`)
    .filter({ has: page.getByTestId("opportunity-company").filter({ hasText: GAMA }) })
    .filter({ has: page.locator('[data-testid^="interest-"]') });
  // The cards can stream in after the list container appears: wait for them
  // instead of counting once, and on failure say WHAT the board showed, so a
  // red run names the cause (no Gama card / no interest button / empty list).
  const appeared = await expect
    .poll(() => cards.count(), { timeout: 60_000 })
    .toBeGreaterThan(0)
    .then(() => true)
    .catch(() => false);
  if (!appeared) {
    const allCards = await page.locator('li[id^="opp-"]').count();
    const companies = await inMain(page).getByTestId("opportunity-company").allInnerTexts();
    const buttons = await page.locator('[data-testid^="interest-"]').count();
    // Counts only — never company names: the board can show real customers,
    // and this log is a public artefact.
    const gamaLabels = companies.filter((c) => c.includes(GAMA)).length;
    console.info(
      `C-1 diagnostics: cards=${allCards} interest_buttons=${buttons} gama_labels=${gamaLabels} synthetic_labels=${companies.filter((c) => c.includes("QA-SYNTHETIC")).length}`,
    );
  }
  const n = await cards.count();
  expect(n, `the worker's board shows ${n} of Gama's needs`).toBeGreaterThan(0);
  const card = cards.first();

  // Start from "not interested", so this run proves the ACT, not a leftover row.
  const withdraw = card.getByTestId("interest-withdraw");
  if (await withdraw.isVisible().catch(() => false)) {
    await withdraw.click();
    await expect(card.getByTestId("interest-express")).toBeVisible({ timeout: 30_000 });
  }
  await card.getByTestId("interest-express").click();
  await expect(card.getByTestId("interest-sent")).toHaveAttribute("data-interest-status", "interested", {
    timeout: 30_000,
  });
  await ctx.close();
});

test("C-2 (4.11). Gama opens its need and sees the person who raised a hand", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  await useWorkspace(page, GAMA);
  await page.goto(`/lt/dashboard/company/scouting?request=${requestId}`);
  const candidate = inMain(page).getByTestId(`scout-candidate-${workerId}`);
  await expect(candidate, "the hand-raiser is in Gama's candidate list").toBeVisible({ timeout: 60_000 });
  await expect(candidate.getByTestId(`scout-interest-${workerId}`)).toBeVisible();
  await expect(candidate.getByTestId(`interest-ack-${workerId}`)).toHaveAttribute("data-interest-status", "interested");
  await ctx.close();
});

test("C-3 (4.16). Gama contacts them: a real thread opens", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  await useWorkspace(page, GAMA);
  await page.goto(`/lt/dashboard/company/scouting?request=${requestId}`);
  const ack = inMain(page).getByTestId(`interest-ack-${workerId}`);
  await expect(ack).toBeVisible({ timeout: 60_000 });
  await ack.getByTestId("interest-ack-contacted").click();
  await page.waitForURL(/\/dashboard\/communication\/[0-9a-f-]{36}/, { timeout: 60_000 });
  await ctx.close();
});

test("C-4 (4.16). the worker sees they were contacted, on the phone", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker", true);
  await page.goto("/lt/dashboard/opportunities?view=all");
  const card = page.locator(`li[id="opp-${requestId}"]`);
  await expect(card.getByTestId("interest-sent")).toHaveAttribute("data-interest-status", "contacted", {
    timeout: 60_000,
  });
  await expect(card.getByTestId("interest-contacted-link")).toBeVisible();
  await ctx.close();
});

/** 3.33 for one workspace: a site exists (the no-sites door adds one), then a day's hours persist. */
async function siteReady(page: Page, org: string): Promise<void> {
  await useWorkspace(page, org);
  await page.goto("/lt/dashboard/hours");
  // Scoped to <main>: the page streams in through a hidden `<div id="S:n">`
  // whose reveal is rAF-driven; in a never-painting headless tab that hidden
  // copy sits outside <main> beside the rendered one, and an unscoped testid
  // fails strict mode at once (run 40050881788 H-1: `hours-object-picker` in
  // <main> plus `.nth(1)` outside it; calendar-journal-history.spec.ts). The
  // claim is unchanged: exactly one picker or one no-sites door in <main>.
  const main = page.getByRole("main");
  const noSites = main.getByTestId("hours-state-no-objects");
  const picker = main.getByTestId("hours-object-picker");
  await expect(noSites.or(picker)).toBeVisible({ timeout: 60_000 });
  if (await noSites.isVisible()) {
    console.info(`[hours] ${org}: no site yet, following the page's own door`);
    await main.getByTestId("hours-no-objects-add-site").click();
    await page.waitForURL(/\/dashboard\/projects/, { timeout: 60_000 });
    const form = inMain(page).getByTestId("work-object-add-form");
    await expect(form).toBeVisible({ timeout: 30_000 });
    await form.locator('input[name="name"]').fill(SITE);
    await form.getByTestId("work-object-add-submit").click();
    await expect(inMain(page).getByTestId("work-object-row").filter({ hasText: SITE }).first()).toBeVisible({
      timeout: 30_000,
    });
    await page.goto("/lt/dashboard/hours");
  }
  await expect(picker).toBeVisible({ timeout: 60_000 });
}

async function recordHours(page: Page, org: string, note: string): Promise<void> {
  await useWorkspace(page, org);
  await page.goto("/lt/dashboard/hours");
  // Scoped to <main> for the same hidden streaming copy as `siteReady`.
  const main = page.getByRole("main");
  await main.getByTestId("hours-worker-select").selectOption(workerId);
  await main.getByTestId("hours-object-picker").locator('[data-testid^="hours-object-"]').first().click();
  await main.getByTestId("hours-input").fill("1.5");
  await main.getByTestId("hours-note").fill(note);
  await main.getByTestId("hours-save").click();
  const saved = main.getByTestId("hours-saved");
  const error = main.getByTestId("hours-error");
  await expect(saved.or(error)).toBeVisible({ timeout: 30_000 });
  if (await error.isVisible()) throw new Error(`hours not saved in ${org}: ${await error.innerText()}`);
  // Persistence: a fresh load of the day lists the entry, exactly once.
  await page.goto("/lt/dashboard/hours");
  await expect(main.getByTestId("hours-entry").filter({ hasText: note })).toHaveCount(1, { timeout: 30_000 });
  await expect(main.getByTestId("hours-day-total")).toBeVisible();
}

for (const { slot, org, label } of [
  { slot: "owner", org: ALFA, label: "Alfa (company)" },
  { slot: "agency", org: AGENCY, label: "the agency" },
]) {
  test(`H-1 (3.33). ${label} has a site to record hours against`, async ({ browser }) => {
    const { ctx, page } = await as(browser, slot);
    await siteReady(page, org);
    await ctx.close();
  });

  test(`H-2 (3.33). ${label} records today's hours for its worker, and they persist`, async ({ browser }) => {
    const { ctx, page } = await as(browser, slot);
    await recordHours(page, org, `${NOTE} ${slot}`);
    await ctx.close();
  });

  test(`H-3. ${label} downloads its workers' hours as CSV and Excel, today's entry in both`, async ({ browser }) => {
    const { ctx, page } = await as(browser, slot);
    await useWorkspace(page, org);
    await page.goto("/lt/dashboard/hours");
    await page.getByRole("main").getByTestId("hours-export-link").click();
    const form = page.getByRole("main").getByTestId("crew-hours-form");
    await expect(form).toBeVisible({ timeout: 30_000 });
    for (const format of ["csv", "xlsx"] as const) {
      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 60_000 }),
        form.getByTestId(`crew-hours-${format}`).click(),
      ]);
      expect(download.suggestedFilename()).toMatch(new RegExp(`^worker-hours-.+\\.${format}$`));
      const bytes = readFileSync((await download.path())!);
      if (format === "csv") {
        const lines = bytes.toString("utf8").trim().split("\r\n");
        expect(lines[0]).toContain("Darbuotojas,Data,");
        expect(lines.some((l) => l.includes(workerId) && l.includes(",1.5,"))).toBe(true);
      } else {
        expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");
      }
    }
    await ctx.close();
  });
}

// ── N (P0-2, owner direction A 2026-11-03; #2995): navigation by role. The
// primary row stays the A-03 core loop for every workspace; for the person
// who runs the organization, the header's "More" and the phone sheet open with
// that organization's own doors. Read-only: it opens two menus and writes
// nothing, so it costs this walk no data.
const CORE_IDS = ["overview", "journal_text_first", "planning", "communication"];
const MORE_LEADS = {
  company: ["area:people", "area:projects", "area:work"],
  agency: ["area:people", "area:clients", "area:projects"],
} as const;
/** The ids under one literal testid prefix, in render order, with the prefix cut. */
const idsAfter = (items: Locator, prefix: string) =>
  items.evaluateAll((els, p) => els.map((e) => (e.getAttribute("data-testid") ?? "").slice(String(p).length)), prefix);

for (const { slot, org, label, kinds } of [
  { slot: "owner", org: ALFA, label: "Alfa (company)", kinds: ["company"] as const },
  // The header follows the ACTING ROLE (actingRoleForWorkspace, the one
  // resolver): the synthetic agency owner holds only `company` (onboarding's
  // agency intent grants `company`), so its "More" leads with the company set.
  // Whether agency-ness should come from the organization instead is the open
  // owner decision ORG-2 (coordinator ruling 2026-11-03: assert the company set).
  { slot: "agency", org: AGENCY, label: "the agency", kinds: ["company"] as const },
]) {
  test(`N-1 (P0-2). ${label}: the core loop stays; the organization's doors lead "More"`, async ({ browser }) => {
    // The header bar and its "More" menu exist from the `md` width up, so this step is a
    // desktop claim on every walk. The phone's own form of it is N-2 (the area sheet).
    const { ctx, page } = await as(browser, slot, "desktop");
    await useWorkspace(page, org);
    await page.goto("/lt/dashboard/projects");
    const core = page.getByTestId("header-core-nav");
    await expect(core).toBeVisible({ timeout: 30_000 });
    expect(await idsAfter(core.locator('[data-testid^="header-core-nav-"]'), "header-core-nav-")).toEqual(CORE_IDS);
    await page.getByTestId("header-nav-more").click();
    const more = page.getByTestId("header-nav-directory");
    await expect(more).toBeVisible();
    const leads = (await idsAfter(more.locator('[data-area-priority="more"]'), "header-area-")).slice(0, 3);
    const kind = kinds.find((k) => JSON.stringify(MORE_LEADS[k]) === JSON.stringify(leads));
    console.log(`[nav] ${slot}: More opens with ${leads.join(", ")} (${kind ?? "no match"})`);
    expect(kind, `More leads ${leads.join(", ")}`).toBeTruthy();
    // #3002: one door, one route — the calendar is the ONE calendar, "Rinka" is
    // the service/request loop, and no destination appears twice.
    await expect(core.getByTestId("header-core-nav-planning")).toHaveAttribute("href", "/lt/dashboard/planning");
    await expect(more.getByTestId("header-area-area:market")).toHaveAttribute("href", "/lt/dashboard/service-requests");
    const hrefs = [
      ...(await core.locator('[data-testid^="header-core-nav-"]').evaluateAll((els) => els.map((e) => e.getAttribute("href")))),
      ...(await more.locator('[data-area-priority="more"]').evaluateAll((els) => els.map((e) => e.getAttribute("href")))),
    ];
    expect(new Set(hrefs).size, `duplicate destinations: ${hrefs.join(" ")}`).toBe(hrefs.length);
    // #3003: an organization workspace carries no customer door.
    await expect(more.getByTestId("header-area-area:buyer")).toHaveCount(0);
    await ctx.close();
  });
}

test("N-3 (#3002). Alfa's door strip: Kalendorius opens the one calendar, Rinka the service requests", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await useWorkspace(page, ALFA);
  await page.goto("/lt/dashboard/company");
  const mobileEntry = page.getByTestId("organization-areas-link");
  await expect(page.getByTestId("company-dashboard")).toBeVisible({ timeout: 30_000 });
  if (await mobileEntry.isVisible()) {
    await mobileEntry.click();
    const directory = page.getByTestId("organization-door-directory");
    await expect(directory.locator('[data-card-id="calendar"]')).toHaveAttribute("href", "/lt/dashboard/planning");
    await expect(directory.locator('[data-card-id="market"]')).toHaveAttribute("href", "/lt/dashboard/service-requests");
  } else {
    await expect(page.getByTestId("organization-door-calendar")).toHaveAttribute("href", "/lt/dashboard/planning");
    await expect(page.getByTestId("organization-door-market")).toHaveAttribute("href", "/lt/dashboard/service-requests");
  }
  await ctx.close();
});

test("N-2 (P0-2). the phone Menu keeps the core loop and opens Alfa's own destinations", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner", true);
  await useWorkspace(page, ALFA);
  await page.goto("/lt/dashboard/projects");
  await page.getByTestId("header-nav-sheet-trigger").click();
  const sheet = page.getByTestId("header-nav-directory");
  const coreLinks = sheet.locator('[data-testid^="header-area-"][data-area-priority="core"]:visible');
  await expect(coreLinks).toHaveCount(CORE_IDS.length - 1);
  expect(await idsAfter(coreLinks, "header-area-")).toEqual(CORE_IDS.slice(1));
  await expect(page.getByTestId("shell-logo-home")).toHaveAttribute("href", "/lt/dashboard");
  for (const link of await sheet.locator("a:visible").all()) await expect(link).toBeInViewport({ ratio: 1 });
  const hub = page.getByTestId("organization-areas-link");
  await hub.click();
  const organization = page.getByTestId("organization-door-directory");
  await expect(organization.locator('[data-card-id="work"]')).toHaveAttribute("href", "/lt/dashboard/projects");
  await expect(organization.locator('[data-card-id="people"]')).toHaveAttribute("href", "/lt/dashboard/company/people");

  await page.goBack({ waitUntil: "commit" });
  const people = sheet.getByTestId("header-area-area:people");
  await expect(people).toBeInViewport({ ratio: 1 });
  await expect(people).toHaveAttribute("href", "/lt/dashboard/company/people?view=menu");
  await page.locator('a[data-menu-group="places"]').click();
  await expect(sheet.getByTestId("header-area-area:people")).toHaveCount(0);
  await expect(sheet.getByTestId("header-area-area:work")).toHaveAttribute("href", "/lt/dashboard/hours");
  await expect(sheet.getByTestId("header-area-area:buyer")).toHaveCount(0);
  const hrefs = await page.locator('[data-menu-pane="places"] a[href]:visible').evaluateAll(els => els.map(e => e.getAttribute("href")));
  expect(new Set(hrefs).size).toBe(hrefs.length);
  await ctx.close();
});

// ── U (#2680, owner decision 2026-10-22): a need that names NO trade still
// shows the people who raised a hand on it, labelled "trade match not
// assessed", with no score. Before #2680 scouting returned not-structured
// before reading interest, so the worker saw "interested" and the employer saw
// nobody (orders-bookings run 39802806873, O-3). Last in the file so a red
// step here never hides the hours proof above. The label and description are
// the ones that run proved unstructured; the trade need is closed first so the
// free plan's one open need is free for this one.
const UNTRADED_LABEL = "QA-SYNTHETIC rezervacija";
const UNTRADED_MARKER = `${RUN}-u`;
let untradedId = "";

test("U-1 (#2680). Gama closes the trade need and posts one that names no trade", async ({ browser }) => {
  test.skip(!requestId, "C-0b did not create this run's need");
  const { ctx, page } = await as(browser, "manager");
  await useWorkspace(page, GAMA);
  await closeNeed(page, requestId);
  untradedId = await postNeed(
    page,
    `${UNTRADED_LABEL} ${UNTRADED_MARKER}`,
    `${NOTE}: synthetic need for the production company-chain walk, 1 person.`,
    UNTRADED_MARKER,
  );
  await ctx.close();
});

test("U-2 (#2680). the worker raises a hand on the need that names no trade", async ({ browser }) => {
  test.skip(!untradedId || !workerId, "U-1 did not create the need");
  const { ctx, page } = await as(browser, "worker");
  await raiseHand(page, untradedId);
  await ctx.close();
});

test("U-3 (#2680). Gama sees the hand-raiser, labelled not assessed, with the contact door", async ({ browser }) => {
  test.skip(!untradedId || !workerId, "U-1 did not create the need");
  const { ctx, page } = await as(browser, "manager");
  await useWorkspace(page, GAMA);
  await page.goto(`/lt/dashboard/company/scouting?request=${untradedId}`);
  const section = inMain(page).getByTestId("scouting-hand-raisers-unassessed");
  await expect(section, "the unassessed hand-raisers section renders on a need with no trade").toBeVisible({
    timeout: 60_000,
  });
  await expect(section.getByTestId("scouting-hand-raisers-not-assessed-note")).toBeVisible();
  const candidate = section.getByTestId(`scout-candidate-${workerId}`);
  await expect(candidate, "the hand-raiser is listed").toBeVisible({ timeout: 30_000 });
  await expect(candidate.getByTestId(`scout-match-not-assessed-${workerId}`), "labelled not assessed").toBeVisible();
  await expect(candidate.getByTestId(`scout-interest-${workerId}`)).toBeVisible();
  await expect(candidate.getByTestId(`scout-comms-${workerId}`), "the canonical employer actions stay").toBeVisible();
  await ctx.close();
});

// This run's needs are closed after the chain (the worker's board needs them
// open while it runs), even after a red step; interest and contact rows stay
// as history. The hook has its own budget: the default 30 s hook timeout ran
// out on the first need (already closed by U-1) and left the untraded need
// open, which then refused the next walk's need (run 39960149411). Still-open
// needs go first, the newest first.
test.afterAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const ids = [untradedId, requestId].filter((id) => id !== "" && !closedHere.has(id));
  if (ids.length === 0) return;
  const { ctx, page } = await as(browser, "manager");
  try {
    await useWorkspace(page, GAMA);
    for (const id of ids) {
      try {
        await closeNeed(page, id);
      } catch (e) {
        console.info(`[company-chain] need cleanup failed: ${(e as Error).message.slice(0, 120)}`);
      }
    }
  } finally {
    await ctx.close();
  }
});

// Owner order 2026-11-22: no synthetic need this walk posted — or an earlier
// run left — stays open on the market, even when a step above failed
// (tests/e2e/prod-synthetic-needs.ts; the workflow sweeps again in always()).
test.afterAll(async () => {
  test.setTimeout(120_000);
  await closeOpenSyntheticNeedsOrFail("company-chain");
});
