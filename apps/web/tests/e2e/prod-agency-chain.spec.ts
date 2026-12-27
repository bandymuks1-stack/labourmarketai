import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { contextPanel } from "./prod-context-panel";
import { test, expect, type Browser, type Page } from "./prod-walk";
import { closeOpenSyntheticNeedsOrFail } from "./prod-synthetic-needs";
import { chooseDemandCountryIfEmpty } from "./demand-country";
import { collectPageErrors, expectRenderedOnce } from "./render-once";

/**
 * PRODUCTION AGENCY CHAIN — owner programme 2026-10-12 §3B: an agency sets up
 * its organization, brings a person onto its roster, connects a client, sees
 * the client's shared need, offers its person, the client answers, and the
 * agency sees the outcome and can talk to the client.
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=agency-chain) with
 * the synthetic cast:
 *   agency  qa.agency+multiw  — sets up "QA-SYNTHETIC Agentūra" (once; later runs reuse it)
 *   worker  qa.worker+multiw  — Vytas Darbininkas, joins the agency roster
 *   owner   qa.owner+multiw   — QA-SYNTHETIC Alfa, the client
 * Every step is idempotent: a rerun finds the org, roster link and active
 * connection from earlier runs and continues from there. A-1b saves one
 * synthetic offer per run (offers are not metered against the open-need limit).
 *
 * A-4b (OI-198, 2026-12-22): the worker forbids this agency to propose them, the
 * agency's offer on this run's need is refused, and the worker allows it again, so
 * A-5 offers the same person. The choice is put back in `afterAll` when a step failed.
 *
 * A-6's accept proposes a booking to the synthetic worker. A-6b (owner
 * approval 2026-11-16) has the worker accept THIS run's proposal on the
 * phone, and the client read it back as accepted: the placement's last step.
 * The accepted booking stays history, like every accepted booking (the
 * orders-bookings walk keeps its own the same way). The worker already holds
 * an active engagement with the client from earlier runs, so the accept
 * reuses it and mints no new one; this walk never ends that shared
 * engagement (owner choice 2026-11-16: ending it is not isolated).
 *
 * The database caps a client's open proposals at 10 (and 30 per 24 h), so
 * runs that left theirs open made A-6 fail with "Too many open booking
 * proposals" (run 43724558463). When A-6b did not complete, the proposal THIS
 * run created is withdrawn in `afterAll` through the client's own Withdraw
 * control, and only that one: earlier runs' leftovers are a production data
 * change for the owner to decide, never this walk's.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const AGENCY = "QA-SYNTHETIC Agentūra";
const ALFA = "QA-SYNTHETIC Alfa";
const OWNER_EMAIL = "qa.owner+multiw@labourmarket.ai";
const WORKER_EMAIL = "qa.worker+multiw@labourmarket.ai";
const NEED_ROLE = `QA-SYNTHETIC suvirintojai ${RUN}`;
const OFFER_ROLE = `QA-SYNTHETIC montuotojų komanda ${RUN}`;
// The walk reads Lithuanian pages; the words come from the catalog, never retyped.
const LT = JSON.parse(readFileSync(resolve(__dirname, "../../messages/lt.json"), "utf8"));
const agencyChoice = LT.teamDemandOffer.agencyChoice as Record<"allowed" | "forbidden" | "allow" | "forbid", string>;
const notAvailable: string = LT.candidatePipeline.recheck.notAvailable;
const MSG = `QA-SYNTHETIC ${RUN}: kada galėtų pradėti?`;
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1" && ["agency", "worker", "owner"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 240_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

async function as(browser: Browser, slot: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ storageState: state(slot), locale: "lt-LT" });
  return { page: await ctx.newPage(), close: () => ctx.close() };
}

async function workspace(page: Page, orgName: string): Promise<boolean> {
  const chip = page.getByTestId("workspace-chip").first();
  if (!(await chip.waitFor({ state: "visible", timeout: 30_000 }).then(() => true, () => false))) return false;
  if ((await chip.innerText()).includes(orgName)) return true;
  await chip.getByRole("button").first().click();
  const option = page.getByTestId("workspace-chip-menu").locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first();
  if (!(await option.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false))) {
    await page.keyboard.press("Escape");
    return false;
  }
  await option.click();
  await expect(chip).toContainText(orgName, { timeout: 30_000 });
  return true;
}

let requestId = "";
/** The offer A-6 answered: A-7 reads the agency's placement line for exactly this one. */
let offerId = "";
/** Booking proposals this run's accept created (A-6), withdrawn in afterAll. */
const createdProposals: string[] = [];
/** A-6b: the worker accepted this run's proposal (read back by the client). */
let workerAccepted = false;
/** A-4 shared THIS run's own need (its title carries RUN), not an earlier one. */
let ownNeed = false;
/** A-4b changed the worker's choice and has not put it back yet. */
let choiceTouched = false;

/** The bookings page as the client reads it now: readable, or not (a load
 *  that did not finish, or its own read-failed state). Retried, never guessed. */
async function bookingsReadable(page: Page): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.goto("/lt/dashboard/bookings");
    const shown = await page.getByTestId("bookings-page").waitFor({ state: "visible", timeout: 30_000 }).then(() => true, () => false);
    if (shown && !(await page.getByTestId("bookings-read-failed").isVisible().catch(() => false))) return true;
  }
  return false;
}

/** The client's open outgoing proposals by booking id: the bookings page
 *  lists every one, newest first. Null when the page could not be read; the
 *  teardown then withdraws nothing rather than guess which one is this run's. */
async function openOutgoingProposalIds(page: Page): Promise<Set<string> | null> {
  if (!(await bookingsReadable(page))) return null;
  const ids = await page
    .locator('[data-direction="outgoing"][data-status="proposed"]')
    .evaluateAll((els) => els.map((el) => (el.getAttribute("data-testid") ?? "").replace(/^booking-/, "")).filter(Boolean));
  return new Set(ids);
}

/** One proposal's stored status as the page shows it. "unreadable" and
 *  "absent" (a readable page that does not list it) are told apart from every
 *  real status, so an unread row is never taken for a closed one. */
async function proposalStatus(page: Page, id: string): Promise<string> {
  if (!(await bookingsReadable(page))) return "unreadable";
  const row = page.getByTestId(`booking-${id}`);
  if ((await row.count()) === 0) return "absent";
  return (await row.getAttribute("data-status")) ?? "unreadable";
}

/** The worker's own choice for this agency, on the bookings page. Proved by the stored value on a fresh load. */
async function setAgencyMayPropose(page: Page, allow: boolean): Promise<void> {
  const row = page
    .getByRole("main")
    .getByTestId("my-agency-proposal-choices")
    .getByRole("listitem")
    .filter({ has: page.getByText(AGENCY, { exact: true }) });
  const wanted = agencyChoice[allow ? "allowed" : "forbidden"];
  await page.goto("/lt/dashboard/bookings");
  await expect(row, "the agency is in the worker's list once").toHaveCount(1, { timeout: 30_000 });
  if (!(await row.innerText()).includes(wanted)) {
    await row.getByRole("button", { name: agencyChoice[allow ? "allow" : "forbid"], exact: true }).click();
    await expect(row).toContainText(wanted, { timeout: 30_000 });
    await page.reload();
  }
  await expect(row, "the stored choice").toContainText(wanted, { timeout: 30_000 });
}

test("A-1. the agency has its own organization (set up once, through the product)", async ({ browser }) => {
  const { page, close } = await as(browser, "agency");
  await page.goto("/lt/dashboard");
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  if (/\/onboarding/.test(page.url())) {
    console.info("[agency] first sign-in: onboarding");
    await page.getByTestId("onboarding-intent-agency").click();
    await page.getByTestId("onboarding-intents-continue").click();
    await page.getByTestId("onboarding-country").click();
    await page.locator("[data-testid$='country-search']").first().fill("Lietuva");
    await page.getByRole("option", { name: /Lietuva/ }).first().click();
    await page.getByTestId("onboarding-submit").click();
    await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
  }
  await page.goto("/lt/dashboard");
  if (!(await workspace(page, AGENCY))) {
    console.info("[agency] creating the agency organization");
    await page.goto("/lt/dashboard/start/company?type=staffing_agency");
    await page.getByTestId("company-setup-legal-name").fill(AGENCY);
    await page.getByTestId("company-setup-country").selectOption("LT");
    await page.getByTestId("company-setup-save-draft").click();
    await expect(page.getByTestId("company-setup-result")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("company-setup-go-workspace").click();
    await page.goto("/lt/dashboard");
    expect(await workspace(page, AGENCY), "the new agency is the workspace").toBe(true);
  }
  await page.goto("/lt/dashboard/company/partners");
  await expect(page.getByTestId("agency-bridge-section")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("agency-bridge-gated")).toHaveCount(0);
  await close();
});

test("A-1b. the agency saves an offer and finds it on its home, one click from the Needs door's list", async ({ browser }) => {
  const { page, close } = await as(browser, "agency");
  await page.goto("/lt/dashboard");
  await workspace(page, AGENCY);
  // The Needs door opens on the OFFER for an agency (resolveNeedsAudience).
  await page.goto("/lt/dashboard/company/needs?audience=offer#demand-intake");
  await page.getByTestId("demand-role").fill(OFFER_ROLE);
  await page.getByTestId("demand-description").fill(`QA-SYNTHETIC ${RUN}: synthetic offer for the production agency walk, 2 people.`);
  await page.getByTestId("demand-next").click();
  const size = page.getByTestId("demand-team-size");
  if (await size.isVisible().catch(() => false)) await size.fill("2");
  await chooseDemandCountryIfEmpty(page);
  await page.getByTestId("demand-next").click();
  await page.getByTestId("demand-create").click();
  await expect(page.getByTestId("demand-done")).toBeVisible({ timeout: 30_000 });

  // Where the agency lands: its home names the saved offer.
  await page.goto("/lt/dashboard/company");
  const block = page.getByTestId("company-home-offers");
  await expect(block).toBeVisible({ timeout: 30_000 });
  await expect(block).toHaveAttribute("data-state", "list");
  await expect(block.getByTestId("company-home-offer").filter({ hasText: RUN }).first()).toBeVisible({ timeout: 30_000 });

  // The block's link opens the Needs door's own list of offers.
  await block.getByTestId("company-home-offers-open").click();
  await page.waitForURL(/\/dashboard\/company\/needs/, { timeout: 30_000 });
  const list = page.getByTestId("supply-offers-readback");
  await expect(list).toBeVisible({ timeout: 30_000 });
  const row = list.getByTestId("demand-readback-row").filter({ hasText: RUN }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });

  // Cleanup: take this run's synthetic offer off the market through the row's
  // own lifecycle control (reversible, no confirmation) — runs must not pile
  // up open offers on the synthetic agency.
  await row.getByTestId("market-entry-actions").locator('button[data-action="withdraw"]').first().click();
  await expect(row.getByTestId("demand-entry-lifecycle")).toHaveAttribute("data-demand-status", "closed", { timeout: 30_000 });
  // Earlier runs' leftovers (a run before this cleanup existed, or one that
  // stopped mid-step): every other open QA-SYNTHETIC offer goes off the market too.
  for (let i = 0; i < 10; i += 1) {
    const open = list
      .getByTestId("demand-readback-row")
      .filter({ hasText: "QA-SYNTHETIC" })
      .filter({ has: page.locator('[data-testid="demand-entry-lifecycle"]:not([data-demand-status="closed"])') })
      .first();
    if (!(await open.isVisible().catch(() => false))) break;
    const withdraw = open.getByTestId("market-entry-actions").locator('button[data-action="withdraw"]').first();
    if (!(await withdraw.isVisible().catch(() => false))) break;
    await withdraw.click();
    await expect(open.getByTestId("demand-entry-lifecycle")).toHaveAttribute("data-demand-status", "closed", { timeout: 30_000 }).catch(() => undefined);
  }
  await close();
});

test("A-2. the agency puts a person on its roster; the person accepts", async ({ browser }) => {
  const agency = await as(browser, "agency");
  await agency.page.goto("/lt/dashboard");
  await workspace(agency.page, AGENCY);
  await agency.page.goto("/lt/dashboard/company/people#company-team");
  const linked = agency.page.locator('[data-testid^="company-worker-row-"]', { hasText: /Vytas/ });
  if ((await linked.count()) === 0) {
    await agency.page.getByTestId("company-workers-invite-email").fill(WORKER_EMAIL);
    await agency.page.getByTestId("company-workers-invite-submit").click();
    const result = agency.page.getByTestId("company-workers-invite-result");
    await expect(result).toBeVisible({ timeout: 30_000 });
    console.info(`[agency] roster invite: ${await result.innerText()}`);
    const link = await agency.page.getByTestId("company-workers-invite-link").isVisible().catch(() => false);
    console.info(`[agency] hand-over link shown: ${link}`);

    const worker = await as(browser, "worker");
    await worker.page.goto("/lt/dashboard");
    // The invitation is in the context panel: a column on a desktop, a sheet to open on a phone.
    await contextPanel(worker.page, "open");
    const accept = worker.page.locator('[data-testid^="worker-invitation-accept-company-"]').first();
    await expect(accept).toBeVisible({ timeout: 30_000 });
    await accept.click();
    await expect(worker.page.locator('[data-testid^="worker-invitation-accept-company-"]')).toHaveCount(0, { timeout: 30_000 });
    await worker.close();
    await agency.page.reload();
  }
  await expect(linked.first()).toBeVisible({ timeout: 30_000 });
  await agency.close();
});

test("A-2b. the agency reads its people's document readiness (counts only, consent-gated)", async ({ browser }) => {
  // Register A-2 (#3004): the readiness read counts the documents of the
  // agency's LIVE roster people who consented to share them. It names nobody
  // and shows no document. An honest "none consented" is a pass; only the
  // "could not be read" state is a failure.
  const agency = await as(browser, "agency");
  await agency.page.goto("/lt/dashboard");
  await workspace(agency.page, AGENCY);
  const errors = collectPageErrors(agency.page);
  await agency.page.goto("/lt/dashboard/documents");
  // Exactly once, with evidence on a duplicate (seen here on 2cab333b).
  await expectRenderedOnce(agency.page, "doc-centre-org", errors, "A-2b");
  // Scoped to <main>: a strict whole-page locator can also count React's hidden
  // streamed segment (div#S:n[hidden]) before the swap (tests/e2e/render-once.ts).
  const org = agency.page.getByRole("main").getByTestId("doc-centre-org");
  await expect(org, "the agency sees its people's readiness block").toBeVisible({ timeout: 30_000 });
  await expect(org.getByTestId("doc-centre-org-unavailable"), "the readiness read works").toHaveCount(0);
  const summary = org.getByTestId("doc-centre-org-summary");
  const empty = org.getByTestId("doc-centre-org-empty");
  await expect(summary.or(empty), "either counts or the honest none-consented note").toBeVisible({ timeout: 30_000 });
  console.info(
    `[agency] document readiness: ${(await summary.isVisible()) ? await summary.innerText() : "no consented people"}`,
  );
  await expect(org, "no person is named in the readiness block").not.toContainText(/Vytas/);
  await agency.close();
});

test("A-2c. the agency keeps a client record, sees it, and removes it", async ({ browser }) => {
  // Register A-2 (#3004): client records are the agency's own notes, under
  // company authority. The walk leaves nothing behind: the record it adds is
  // removed in the same step.
  const CLIENT = `QA-SYNTHETIC Klientas ${RUN}`;
  const agency = await as(browser, "agency");
  await agency.page.goto("/lt/dashboard");
  await workspace(agency.page, AGENCY);
  await agency.page.goto("/lt/dashboard/company/partners");
  const section = agency.page.getByTestId("agency-clients-section");
  await expect(section).toBeVisible({ timeout: 30_000 });
  await expect(section.getByTestId("agency-clients-gated"), "an agency is not gated out of its clients").toHaveCount(0);
  const form = section.getByTestId("agency-client-add-form");
  await form.locator('[name="name"]').fill(CLIENT);
  await form.locator('[name="note"]').fill("QA-SYNTHETIC walk record, removed in the same step");
  await form.getByTestId("agency-client-add-submit").click();
  const row = section.getByTestId("agency-client-row").filter({ hasText: CLIENT });
  await expect(row, "the saved record is read back").toHaveCount(1, { timeout: 30_000 });
  // Removal asks first (InlineConfirm): the trigger, then its "yes".
  await row.locator('[data-testid^="agency-client-remove-"]').click();
  await row.locator('[data-testid^="agency-client-remove-"][data-testid$="-yes"]').click();
  await expect(row, "the record is removed").toHaveCount(0, { timeout: 30_000 });
  await agency.close();
});

test("A-3. the agency connects the client (link), the client accepts", async ({ browser }) => {
  const agency = await as(browser, "agency");
  await agency.page.goto("/lt/dashboard");
  await workspace(agency.page, AGENCY);
  await agency.page.goto("/lt/dashboard/company/partners");
  const rows = agency.page.getByTestId("agency-bridge-connection-row").filter({ hasText: /Alfa|qa\.owner/ });
  const active = rows.filter({ has: agency.page.locator('[data-testid^="agency-bridge-message-"]') });
  if ((await active.count()) > 0) {
    console.info("[agency] connection with Alfa already active");
    await agency.close();
    return;
  }
  let link = "";
  if ((await rows.count()) === 0) {
    await agency.page.getByTestId("agency-bridge-invite-form").locator('input[name="email"]').fill(OWNER_EMAIL);
    await agency.page.getByTestId("agency-bridge-invite-submit").click();
    await expect(agency.page.getByTestId("agency-bridge-delivery")).toBeVisible({ timeout: 30_000 });
    link = (await agency.page.getByTestId("agency-bridge-invite-link").inputValue().catch(() => "")) ?? "";
  } else {
    // Pending from an earlier run: ask for a fresh link to hand over.
    const getLink = rows.first().locator('[data-testid^="agency-bridge-get-link-"], [data-testid^="agency-bridge-new-link-"]').first();
    if (await getLink.isVisible().catch(() => false)) {
      await getLink.click();
      link = (await agency.page.getByTestId("agency-bridge-invite-link").inputValue({ timeout: 30_000 }).catch(() => "")) ?? "";
    }
  }
  console.info(`[agency] client invitation link handed over: ${link ? "yes" : "no"}`);
  await agency.close();

  const owner = await as(browser, "owner");
  if (link) {
    await owner.page.goto(new URL(link).pathname);
    const accept = owner.page.getByTestId("invite-accept");
    if (await accept.waitFor({ state: "visible", timeout: 20_000 }).then(() => true, () => false)) {
      await accept.click();
      await owner.page.waitForURL(/partners/, { timeout: 30_000 }).catch(() => undefined);
    }
  }
  await owner.page.goto("/lt/dashboard");
  await workspace(owner.page, ALFA);
  await owner.page.goto("/lt/dashboard/company/partners");
  const invite = owner.page.getByTestId("client-bridge-invite-row").filter({ hasText: /Agentūra/ }).first();
  await expect(invite).toBeVisible({ timeout: 30_000 });
  await invite.locator('[data-testid^="client-bridge-accept-"]').click();
  await expect(owner.page.getByTestId("client-bridge-active-row").filter({ hasText: /Agentūra/ })).toBeVisible({ timeout: 30_000 });
  await owner.close();
});

test("A-4. the client posts a need and shares it with the agency", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/company/needs?audience=need#demand-intake");
  await page.getByTestId("demand-role").fill(NEED_ROLE);
  await page.getByTestId("demand-description").fill(`QA-SYNTHETIC ${RUN}: synthetic need for the production agency walk, 1 person.`);
  await page.getByTestId("demand-next").click();
  const size = page.getByTestId("demand-team-size");
  if (await size.isVisible().catch(() => false)) await size.fill("1");
  await chooseDemandCountryIfEmpty(page);
  await page.getByTestId("demand-next").click();
  await page.getByTestId("demand-create").click();
  const done = page.getByTestId("demand-done");
  const limit = page.getByTestId("demand-open-need-limit");
  await expect(done.or(limit)).toBeVisible({ timeout: 30_000 });
  console.info(`[agency] client need: ${(await done.isVisible()) ? "created" : "open-need limit — the open need is shared"}`);

  await page.goto("/lt/dashboard/company/partners");
  const activeRow = page.getByTestId("client-bridge-active-row").filter({ hasText: /Agentūra/ }).first();
  await expect(activeRow).toBeVisible({ timeout: 30_000 });
  const shared = activeRow.getByTestId("client-bridge-shared-row");
  const form = activeRow.getByTestId("client-bridge-share-form");
  if (await form.isVisible().catch(() => false)) {
    const select = form.locator('select[name="requestId"]');
    const options = await select.locator("option").evaluateAll((os) =>
      (os as HTMLOptionElement[]).filter((o) => o.value).map((o) => ({ v: o.value, t: o.textContent ?? "" })),
    );
    const pick = options.find((o) => o.t.includes(RUN)) ?? options[0];
    if (pick) {
      requestId = pick.v;
      ownNeed = pick.t.includes(RUN);
      await select.selectOption(pick.v);
      await form.getByTestId("client-bridge-share-submit").click();
      await expect(shared.first()).toBeVisible({ timeout: 30_000 });
    }
  }
  expect(await shared.count(), "a need is shared with the agency").toBeGreaterThan(0);
  console.info(`[agency] shared request ${requestId || "(earlier share)"}`);
  await close();
});

test("A-4b (OI-198). the worker forbids the agency, its offer is refused, and the worker allows it again", async ({ browser }) => {
  // Only this run's own need: on an earlier one the person may already be offered.
  // Without it A-5 to A-7 still walk the earlier share, and A-8 fails by name.
  test.skip(!ownNeed || requestId === "", "A-4 shared an earlier need, not this run's own");
  const worker = await as(browser, "worker");
  const agency = await as(browser, "agency");
  try {
    // A run that was killed may have left the ban: start from "may propose",
    // so forbidding is a real press.
    choiceTouched = true;
    await setAgencyMayPropose(worker.page, true);
    await setAgencyMayPropose(worker.page, false);

    const { page } = agency;
    await page.goto("/lt/dashboard");
    await workspace(page, AGENCY);
    await page.goto("/lt/dashboard/company/partners");
    const row = page.getByTestId("agency-bridge-shared-row").filter({ hasText: RUN }).first();
    const form = row.getByTestId("agency-bridge-offer-form");
    await expect(form).toBeVisible({ timeout: 30_000 });
    const select = form.locator('select[name="workerId"]');
    const value = await select.locator("option", { hasText: /Vytas/ }).first().getAttribute("value");
    await select.selectOption(value!);
    await form.getByTestId("agency-bridge-offer-submit").click();
    await expect(page.getByTestId("agency-bridge-error"), "the offer is refused, and says the person is not available").toHaveText(
      notAvailable,
      { timeout: 30_000 },
    );
    console.info("[agency] OI-198: the forbidden agency's offer was refused");

    await setAgencyMayPropose(worker.page, true);
    choiceTouched = false;
  } finally {
    await agency.close();
    await worker.close();
  }
});

test("A-5. the agency sees the shared need and offers its person", async ({ browser }) => {
  const { page, close } = await as(browser, "agency");
  await page.goto("/lt/dashboard");
  await workspace(page, AGENCY);
  await page.goto("/lt/dashboard/company/partners");
  // This run's own shared need when A-4 shared one (its title carries RUN);
  // only otherwise the earlier share, so an old row cannot stand in for it.
  const mine = page.getByTestId("agency-bridge-shared-row").filter({ hasText: RUN });
  const ownShare = requestId !== "" && (await mine.count()) > 0;
  const row = ownShare ? mine.first() : page.getByTestId("agency-bridge-shared-row").first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  const form = row.getByTestId("agency-bridge-offer-form");
  await expect(form, "the roster person can be offered").toBeVisible({ timeout: 20_000 });
  const select = form.locator('select[name="workerId"]');
  const value = await select.locator("option", { hasText: /Vytas/ }).first().getAttribute("value");
  expect(value).toBeTruthy();
  await select.selectOption(value!);
  await form.locator('[name="note"]').fill(`QA-SYNTHETIC ${RUN}: gali pradėti nuo pirmadienio`);
  await form.getByTestId("agency-bridge-offer-submit").click();
  await page.waitForTimeout(5_000);
  const error = page.getByTestId("agency-bridge-error");
  if (await error.isVisible().catch(() => false)) {
    const said = await error.innerText();
    // On this run's own need the offer is new, so a refusal is a failure.
    // On an earlier share the person may already be offered: logged only.
    if (ownShare) throw new Error(`the agency's offer on this run's need was refused: ${said}`);
    console.info(`[agency] offer answer (earlier share): ${said}`);
  }
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 160));
  });
  await page.reload();
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  // DIAGNOSTIC (structure only, no page text): where each copy of the
  // progress block lives, and whether hydration failed on this load.
  const where = await page.locator('[data-testid="agency-bridge-progress"]').evaluateAll((els) =>
    els.map((el) => {
      const chain: string[] = [];
      for (let n: Element | null = el.parentElement; n && chain.length < 8; n = n.parentElement) {
        const id = n.getAttribute("data-testid");
        chain.push(id ? `${n.tagName.toLowerCase()}[${id}]` : n.tagName.toLowerCase());
      }
      return chain.join(" < ");
    }),
  );
  console.info(`[agency] progress copies=${where.length}\n  ${where.join("\n  ")}`);
  console.info(`[agency] page errors: ${errors.filter((e) => /418|hydrat|parentNode/i.test(e)).join(" | ") || "none"}`);
  const progress = page.getByTestId("agency-bridge-progress");
  await expect(progress).toBeVisible({ timeout: 30_000 });
  console.info(`[agency] progress: ${(await progress.innerText()).replace(/\s+/g, " ").slice(0, 400)}`);
  await expect(page.getByTestId("agency-bridge-progress-row").first()).toBeVisible({ timeout: 30_000 });
  await close();
});

/**
 * B2B offer notifications (v12, #3227). Production is walked with them only
 * after the owner-approved apply: the coordinator sets
 * PROD_OFFER_NOTIFICATIONS=1, and then the client must reach the offer FROM
 * ITS BELL and the agency must see the answer in its own. Without the flag the
 * walk keeps its direct navigation.
 */
const OFFER_NOTIFICATIONS = process.env.PROD_OFFER_NOTIFICATIONS === "1";

test("A-6. the client answers the offer", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  // Which proposals were open before this run's accept: the one it adds is
  // this run's own, the only one the teardown may withdraw.
  const before = await openOutgoingProposalIds(page);
  if (OFFER_NOTIFICATIONS) {
    await page.goto("/lt/dashboard");
    await page.getByTestId("notification-bell").first().click();
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    const link = page.locator(
      `[data-testid="notification-row"][data-notification-type="event_candidate_offer_received"] a[href*="request=${requestId}"]:visible`,
    );
    await expect(link, "this run's agency offer is in the client's bell").toBeVisible({ timeout: 30_000 });
    await link.click();
    await page.waitForURL(/\/dashboard\/company\/scouting\?offerNotice=candidate&offer=/, { timeout: 30_000 });
    await expect(page.getByTestId("offer-notice-target")).toBeVisible();
  } else {
    await page.goto(`/lt/dashboard/company/scouting${requestId ? `?request=${requestId}` : ""}`);
  }
  const offers = page.getByTestId("scouting-agency-offers");
  await expect(offers).toBeVisible({ timeout: 30_000 });
  const accept = offers.locator('[data-testid^="offer-accept-"]').first();
  if (await accept.isVisible().catch(() => false)) {
    offerId = ((await accept.getAttribute("data-testid")) ?? "").replace(/^offer-accept-/, "");
    expect(offerId, "the offer being answered has an id").not.toBe("");
    await accept.click();
    await page.waitForTimeout(5_000);
    // The booking-proposal cap (#3397) answers in its own alert block.
    const said = offers
      .locator('[data-testid="offer-decision-limit"], p[role="alert"], [data-testid="offer-decision-not-ready"]')
      .filter({ hasText: /\S/ })
      .first();
    if (await said.isVisible().catch(() => false)) throw new Error(`the client's answer was refused: ${await said.innerText()}`);
    // The decision re-renders the list; the stored status of THIS offer is
    // the proof, not any accepted offer left by an earlier run.
    await page.reload();
    await expect(
      page.getByTestId("scouting-agency-offers").locator(`[data-offer-id="${offerId}"]`).getByTestId("scout-offer-status-accepted"),
    ).toBeVisible({ timeout: 30_000 });
    console.info(`[agency] accepted offer ${offerId.slice(0, 8)}`);
    const after = await openOutgoingProposalIds(page);
    if (before && after) for (const id of after) if (!before.has(id)) createdProposals.push(id);
    console.info(`[agency] proposals this run created: ${before && after ? createdProposals.length : "unknown (bookings not readable)"}`);
  } else {
    console.info("[agency] no open offer to answer (decided in an earlier run)");
  }
  await close();
});

test("A-6b. the worker accepts this run's proposal, and the client sees it accepted", async ({ browser }) => {
  expect(createdProposals.length, "A-6 created exactly one proposal this run").toBe(1);
  const id = createdProposals[0];
  const worker = await as(browser, "worker");
  try {
    await worker.page.goto("/lt/dashboard/bookings");
    // A hidden streamed holder can carry a second copy outside <main> (run
    // 40200190351); the visible row is the one inside it.
    const row = worker.page.getByRole("main").getByTestId(`booking-${id}`);
    await expect(row, "the proposal reached the worker").toBeVisible({ timeout: 30_000 });
    await expect(row).toHaveAttribute("data-direction", "incoming");
    await expect(row).toHaveAttribute("data-status", "proposed");
    await row.getByTestId("booking-accept-open").click();
    await expect(row.getByTestId("booking-accept-disclosure")).toBeVisible();
    await row.getByTestId("booking-accept-confirm").click();
    const responded = row.getByTestId("booking-responded");
    const conflict = row.getByTestId("booking-conflict");
    await expect(responded.or(conflict)).toBeVisible({ timeout: 30_000 });
    if (await conflict.isVisible()) {
      // An earlier accepted booking overlaps these dates: the product's own
      // answer is one deliberate second action, recorded as such.
      console.info("[agency] accept met a date clash; the worker accepts knowingly");
      await row.getByTestId("booking-accept-anyway").click();
      const notRecordable = row.getByTestId("booking-overlap-not-recordable");
      await expect(responded.or(notRecordable)).toBeVisible({ timeout: 30_000 });
      if (await notRecordable.isVisible()) throw new Error("the acknowledged overlap could not be recorded");
    }
  } finally {
    await worker.close();
  }
  // The stored status, read back by the client on a fresh load.
  const owner = await as(browser, "owner");
  try {
    await owner.page.goto("/lt/dashboard");
    await workspace(owner.page, ALFA);
    await expect.poll(() => proposalStatus(owner.page, id), { timeout: 60_000, intervals: [2_000, 5_000] }).toBe("accepted");
    console.info(`[agency] the worker accepted this run's proposal ${id.slice(0, 8)}; the client reads it accepted`);
    workerAccepted = true;
  } finally {
    await owner.close();
  }
});

test("A-7. the agency sees the decision and talks to the client in one thread", async ({ browser }) => {
  const { page, close } = await as(browser, "agency");
  await page.goto("/lt/dashboard");
  await workspace(page, AGENCY);
  await page.goto("/lt/dashboard/company/partners");
  await expect(page.locator('[data-testid^="agency-bridge-decision-"]').first()).toBeVisible({ timeout: 30_000 });
  console.info(`[agency] decision: ${await page.locator('[data-testid^="agency-bridge-decision-"]').first().getAttribute("data-testid")}`);
  if (offerId) {
    // The placement this run's accept started, on the agency's own panel:
    // the client accepted and the booking was proposed to the worker.
    const placement = page.getByTestId(`agency-placement-${offerId}`);
    await expect(placement, "the agency sees this run's placement").toBeVisible({ timeout: 30_000 });
    await expect(placement.getByTestId("agency-placement-step-clientAccepted")).toBeVisible();
    await expect(placement.getByTestId("agency-placement-step-workerProposed")).toBeVisible();
    if (workerAccepted) {
      // A-6b's accept reaches the agency too: the placement's last step.
      await expect(placement.getByTestId("agency-placement-step-workerAccepted")).toBeVisible();
    }
  }
  if (OFFER_NOTIFICATIONS) {
    await page.getByTestId("notification-bell").first().click();
    const link = page.locator(
      `[data-testid="notification-row"][data-notification-type^="event_candidate_offer_answered"] a[href$="&offer=${offerId}"]:visible`,
    );
    expect(offerId).not.toBe("");
    await expect(link, "the client's answer for this exact offer is in the agency's bell").toBeVisible({ timeout: 30_000 });
    await link.click();
    await page.waitForURL(`**/dashboard/company/partners?offerNotice=candidate&offer=${offerId}`, { timeout: 30_000 });
    await expect(page.getByTestId("supplier-offer-notice-row")).toHaveAttribute("data-status", "accepted");
    await page.goto("/lt/dashboard/company/partners");
  }
  const conn = page.getByTestId("agency-bridge-connection-row").filter({ hasText: /Alfa|qa\.owner/ }).first();
  await conn.locator('[data-testid^="agency-bridge-message-"]').click();
  await page.waitForURL(/\/dashboard\/communication\//, { timeout: 30_000 });
  const input = page.getByTestId("communication-composer-input");
  await input.fill(MSG);
  await input.locator("xpath=ancestor::form").locator('button[type="submit"]').click();
  await expect(input).toHaveValue("", { timeout: 20_000 });
  await expect(page.locator("main")).toContainText(MSG, { timeout: 20_000 });
  await close();
});

test("A-8 (4.30). the client closes this run's need as filled, and its history shows the hire decision", async ({ browser }) => {
  // Only this run's own need, and only once its own proposal was accepted
  // (A-6b): an earlier run's need is never closed here.
  expect(ownNeed && requestId !== "", "A-4 shared this run's own need").toBe(true);
  expect(workerAccepted, "A-6b: the worker accepted this run's proposal").toBe(true);
  const { page, close } = await as(browser, "owner");
  try {
    await page.goto("/lt/dashboard");
    await workspace(page, ALFA);
    const url = `/lt/dashboard/company/scouting?request=${requestId}`;
    await page.goto(url);
    const main = page.getByRole("main");
    const history = main.getByTestId("demand-history");
    await expect(history, "the need's history is on the scouting page").toBeVisible({ timeout: 30_000 });
    await expect(history.getByTestId("demand-history-created")).toHaveCount(1);
    const accepted = history.locator('[data-testid^="demand-history-accepted-"]');
    await expect(accepted.first(), "the worker's accept is in the history").toBeVisible();
    await expect(accepted.first()).toHaveAttribute("data-actor", "candidate");
    await expect(history).toHaveAttribute("data-decided", "false");
    // The decision: the client closes the need as filled (outcome "completed").
    await main.getByTestId("demand-close").click();
    await expect(main.getByTestId("demand-lifecycle-controls")).toHaveAttribute("data-demand-status", "closed", { timeout: 30_000 });
    await page.goto(url);
    const after = page.getByRole("main").getByTestId("demand-history");
    await expect(after).toHaveAttribute("data-decided", "true", { timeout: 30_000 });
    await expect(after.getByTestId("demand-history-closed")).toHaveAttribute("data-outcome", "completed");
    await expect(after.getByTestId("demand-history-decision")).toBeVisible();
    console.info(`[agency] 4.30: need ${requestId.slice(0, 8)} closed as filled; the history shows the hire decision`);
  } finally {
    await close();
  }
});

test.afterAll(async ({ browser }) => {
  test.setTimeout(180_000);
  if (!ENABLED || createdProposals.length === 0) return;
  const { page, close } = await as(browser, "owner");
  try {
    await page.goto("/lt/dashboard");
    await workspace(page, ALFA);
    for (const id of createdProposals) {
      const short = id.slice(0, 8);
      const status = await proposalStatus(page, id);
      if (status === "unreadable") {
        console.info(`[cleanup] bookings could not be read: this run's proposal ${short} may still be open`);
        continue;
      }
      if (status !== "proposed") {
        // Answered or not listed since: nothing of this run's is left open.
        console.info(`[cleanup] this run's proposal ${short} is ${status}: nothing to withdraw`);
        continue;
      }
      const row = page.getByTestId(`booking-${id}`);
      await row.getByTestId("booking-withdraw").click();
      await row.getByTestId("booking-withdraw-confirm").click();
      // Proof is the stored status, read back explicitly: an unreadable page
      // or a missing row never counts as withdrawn.
      await expect
        .poll(() => proposalStatus(page, id), { timeout: 120_000, intervals: [2_000, 5_000, 10_000] })
        .toBe("withdrawn");
      console.info(`[cleanup] withdrew this run's booking proposal ${short}`);
    }
  } catch (e) {
    console.info(`[cleanup] proposal withdraw did not complete: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
  } finally {
    await close();
  }
});

// The worker's choice goes back to "may propose" even when A-4b stopped half way.
// A failure here is not swallowed: the ban would stay on the synthetic worker.
test.afterAll(async ({ browser }) => {
  test.setTimeout(120_000);
  if (!ENABLED || !choiceTouched) return;
  const { page, close } = await as(browser, "worker");
  try {
    await setAgencyMayPropose(page, true);
    console.info("[cleanup] the worker allows the agency again");
  } finally {
    await close();
  }
});

// Owner order 2026-11-22: no synthetic need this walk posted — or an earlier
// run left — stays open on the market, even when a step above failed
// (tests/e2e/prod-synthetic-needs.ts; the workflow sweeps again in always()).
test.afterAll(async () => {
  test.setTimeout(120_000);
  await closeOpenSyntheticNeedsOrFail("agency-chain");
});
