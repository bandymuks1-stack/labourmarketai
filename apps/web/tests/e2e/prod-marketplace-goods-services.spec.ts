import { existsSync } from "node:fs";
import { bearerOf, qaApi } from "./prod-qa-api";
import { resolve } from "node:path";
import { formatUtcDate } from "../../lib/time/display";
import de from "../../messages/de.json";
import lt from "../../messages/lt.json";

import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "./prod-walk";

/**
 * PRODUCTION UNIVERSAL MARKETPLACE — GOODS, RENTALS, NEEDS AND SERVICES ACROSS
 * PEOPLE AND ORGANIZATIONS (owner area 11, registry rows 6.1 / 6.2 / 6.3).
 *
 * `prod-marketplace.spec.ts` proves one person selling to another person.
 * This walk proves the rest of the universal marketplace a real user meets:
 *
 *   G   goods and work resources in all three directions — a person SELLS, a
 *       company RENTS OUT as itself, a person is LOOKING FOR something
 *       (`wanted`) — found in the ONE market index by ANOTHER organization
 *       and by a private person, each contact a thread where the other side
 *       ANSWERS and the answer arrives;
 *   H   housing: a company publishes an accommodation listing as itself, and
 *       a private person finds it in the market search opened on the category
 *       `accommodation` — the address the chat's housing answer opens (6.22).
 *       Nobody enquires, and the listing is DELETED at the end, with no thread.
 *   S   a service found by another organization, requested, accepted with a
 *       note, and the conversation continuing both ways after acceptance;
 *       then the order's outcome (registry 6.23, needs migration
 *       20261224110000): the provider marks the work as done, the requester
 *       reports a problem and cancels, and both sides read all three;
 *   P   a purchase of the listed chair (rows 6.13 / 6.14): asked for with a
 *       delivery place, accepted with the carrier named, marked as handed over
 *       by both sides, invisible to a third person. No money moves;
 *   R   the room of H is rented for a week, on a phone: asked for,
 *       accepted, handed over by both, ended early by the renter (row 6.25,
 *       needs migration 20261225080000).
 *   D   the two companies arrange equipment delivery and confirm handover
 *       using the rental already published in G-2 (row 6.14).
 *
 * Several locales on purpose: the seller works in lt, the company in pl, the
 * other organization in de and the private buyer in ru — the market is one,
 * the language is the person's.
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` with the synthetic cast
 * (`lib/testing/prod-qa-guard.ts`; every one is a QA viewer, so the
 * `QA-SYNTHETIC` rows are visible to each other and hidden from real people):
 *   worker   qa.worker+multiw — a private seller and service provider
 *   worker2  qa.worker+goal3  — a private buyer (no company)
 *   owner    owns "QA-SYNTHETIC Beta" — the company that rents out as itself
 *   manager  runs "QA-SYNTHETIC Gama" — the other organization that looks
 *
 * Every step is what a person does in the browser; no API write. Titles carry
 * the run id, so a rerun never meets an earlier run's rows, and `afterAll`
 * closes every listing (and deletes the housing one) and pauses the service
 * this run published, even after a red step.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
// The manager also manages Alfa. A different workspace must never let that
// same person rent their own listing. Beta and Gama have separate managers.
const BETA = "QA-SYNTHETIC Beta";
const GAMA = "QA-SYNTHETIC Gama";
const SALE = `QA-SYNTHETIC ${RUN} medinė kėdė`;
const RENTAL = `QA-SYNTHETIC ${RUN} #${process.env.GITHUB_RUN_ATTEMPT ?? "1"} pastoliai nuomai`;
const WANTED = `QA-SYNTHETIC ${RUN} ieškau dviračio`;
const HOUSING = `QA-SYNTHETIC ${RUN}-${process.env.GITHUB_RUN_ATTEMPT ?? "1"} kambarys brigadai`;
const SERVICE = `QA-SYNTHETIC ${RUN} dažymo darbai`;
const say = (who: string) => `QA-SYNTHETIC ${RUN} ${who}`;

const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED =
  process.env.PROD_QA_WALK === "1" &&
  ["worker", "worker2", "owner", "manager"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 240_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

const LOCALE: Record<string, string> = { worker: "lt", owner: "pl", manager: "de", worker2: "ru" };
const BCP47: Record<string, string> = { lt: "lt-LT", pl: "pl-PL", de: "de-DE", ru: "ru-RU" };

async function as(browser: Browser, slot: string): Promise<{ ctx: BrowserContext; page: Page; l: string }> {
  const l = LOCALE[slot];
  const ctx = await browser.newContext({ storageState: state(slot), locale: BCP47[l] });
  try {
    return { ctx, page: await ctx.newPage(), l };
  } catch (error) {
    await ctx.close().catch(() => undefined);
    throw error;
  }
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
async function selectWorkspace(page: Page, l: string, orgName: string): Promise<void> {
  await page.goto(`/${l}/dashboard/company/people`);
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if ((await chip.innerText()).includes(orgName)) return;
  await chip.getByRole("button").first().click();
  const menu = page.getByTestId("workspace-chip-menu");
  await menu.locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first().click();
  await expect(chip).toContainText(orgName, { timeout: 30_000 });
}

/** Create a listing through the real form, publish it, return its id. */
async function publishListing(
  page: Page,
  l: string,
  f: { domain: string; kind: string; category: string; title: string; asOrganization?: boolean },
): Promise<string> {
  await page.goto(`/${l}/dashboard/listings?tab=mine`);
  // Scoped to <main>: see `findInMarket`.
  const main = page.getByRole("main");
  await expect(main.getByTestId("listings-page")).toBeVisible({ timeout: 30_000 });
  await main.getByTestId("listing-add").click();
  await main.getByTestId("listing-form-domain").selectOption(f.domain);
  await main.getByTestId("listing-form-kind").selectOption(f.kind);
  await main.getByTestId("listing-form-category").selectOption(f.category);
  if (f.title === HOUSING) {
    const unit = main.getByTestId("listing-form-unit");
    const options = unit.locator("..").locator("datalist option");
    await expect(options).toHaveCount(4);
    await unit.fill("kamb.");
  }
  if (f.asOrganization) {
    // The company publishes as ITSELF — the form must offer it.
    const publisher = main.getByTestId("listing-form-publisher");
    await expect(publisher, "the form offers the company as publisher").toBeVisible({ timeout: 30_000 });
    await publisher.selectOption("organization");
    await expect(publisher.locator("option:checked")).toHaveText(`${BETA} (testinis subjektas)`);
  }
  await main.getByTestId("listing-form-title").fill(f.title);
  await main.getByTestId("listing-form-description").fill(`${say("aprašymas")}. Kaunas.`);
  await main.getByTestId("listing-form-country").selectOption("LT");
  await main.getByTestId("listing-form-save").click();
  const row = main.getByTestId("my-listing-row").filter({ hasText: f.title }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  const id = (await row.getAttribute("id"))!.replace("listing-", "");
  await main.getByTestId(`listing-activate-${id}`).click();
  await expect(main.getByTestId(`listing-activate-${id}`)).toHaveCount(0, { timeout: 30_000 });
  if (f.asOrganization) {
    await expect(row.getByTestId("my-listing-publisher")).toContainText(BETA);
  }
  return id;
}

/** Send one message in the open thread; fail with the composer's own reason. */
async function send(page: Page, text: string): Promise<void> {
  const input = inMain(page).getByTestId("communication-composer-input");
  await expect(input).toBeVisible({ timeout: 30_000 });
  await input.fill(text);
  await input.locator("xpath=ancestor::form").locator('button[type="submit"]').click();
  const sent = await expect(input).toHaveValue("", { timeout: 30_000 }).then(() => true, () => false);
  if (!sent) {
    const why = await inMain(page).getByTestId("communication-composer-error").innerText().catch(() => "(no error shown)");
    throw new Error(`the message was not sent: ${why}`);
  }
  await expect(page.locator("main")).toContainText(text, { timeout: 30_000 });
}

/** The other side finds the thread in their own inbox, opens it and sees `text`. */
async function receive(page: Page, l: string, threadPath: string, text: string): Promise<void> {
  const id = threadPath.split("/").pop()!;
  await page.goto(`/${l}/dashboard/communication`);
  const link = page.locator(`a[href*="/dashboard/communication/${id}"]`).first();
  await expect
    .poll(
      async () => {
        await page.reload();
        return link.count();
      },
      { timeout: 45_000, intervals: [3_000] },
    )
    .toBeGreaterThan(0);
  await link.click();
  await page.waitForURL(new RegExp(`/dashboard/communication/${id}`), { timeout: 30_000 });
  await expect(page.locator("main")).toContainText(text, { timeout: 30_000 });
}

/** Find `title` in the one market under `group`; return its card. */
async function findInMarket(page: Page, l: string, group: string, title: string) {
  await page.goto(`/${l}/dashboard/listings`);
  // Scoped to <main>: the page streams in through a hidden `<div id="S:n">`
  // whose reveal is rAF-driven; in a never-painting headless tab that hidden
  // copy sits outside <main> beside the rendered one, and an unscoped testid
  // fails strict mode at once (run 40054092916 G-4: `listings-page` in <main>
  // plus `.nth(1)` outside it; calendar-journal-history.spec.ts). Strict
  // inside <main> still fails if the page itself renders twice.
  const main = page.getByRole("main");
  await expect(main.getByTestId("listings-page")).toBeVisible({ timeout: 30_000 });
  await main.getByTestId(`market-group-${group}`).click().catch(() => undefined);
  const card = main.getByTestId("market-browse-row").filter({ hasText: title }).first();
  // The list folds after its first rows (decision 0034): open the fold when the row is below it.
  await page.waitForLoadState("networkidle").catch(() => undefined);
  if (!(await card.isVisible().catch(() => false))) {
    await main.getByTestId("market-browse-more").locator("summary").click().catch(() => undefined);
  }
  await expect(card, `"${group}" shows the row`).toBeVisible({ timeout: 30_000 });
  return card;
}

let saleId = "";
let rentalId = "";
let deliveryAttempted = false;
let deliveryPurchase: string | null = null;
let wantedId = "";
let rentalThread = "";
let saleThread = "";
let housingId = "";
let serviceId = "";
let serviceThread = "";

// ── G: goods and work resources ────────────────────────────────────────────

test("G-1. a private seller lists a chair for sale", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker");
  saleId = await publishListing(page, l, { domain: "goods", kind: "sale", category: "goods_household", title: SALE });
  await ctx.close();
});

test("G-2. a company rents out scaffolding as itself", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "owner");
  await selectWorkspace(page, l, BETA);
  rentalId = await publishListing(page, l, {
    domain: "work_resource",
    kind: "rental",
    category: "equipment",
    title: RENTAL,
    asOrganization: true,
  });
  await ctx.close();
});

test("G-3. a private person says what they are looking for", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker2");
  wantedId = await publishListing(page, l, { domain: "goods", kind: "wanted", category: "goods_other", title: WANTED });
  await ctx.close();
});

test("G-4. another organization finds all three in the one market and asks the company", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "manager");
  await selectWorkspace(page, l, GAMA);
  const sale = await findInMarket(page, l, "goods", SALE);
  await expect(sale.getByTestId("market-row-actor")).toHaveAttribute("data-actor-kind", "person");
  const wanted = await findInMarket(page, l, "goods", WANTED);
  await expect(wanted.getByTestId(`listing-enquire-${wantedId}`)).toBeVisible();
  const rental = await findInMarket(page, l, "goods", RENTAL);
  // Published by the company: the row is never dressed as a private person.
  await expect(rental.getByTestId("market-row-actor")).not.toHaveAttribute("data-actor-kind", "person");
  await rental.getByTestId(`listing-enquire-${rentalId}`).click();
  await page.waitForURL(/\/dashboard\/communication\/[0-9a-f-]{36}/, { timeout: 30_000 });
  rentalThread = new URL(page.url()).pathname;
  await send(page, say("Gama: ar pastoliai laisvi kitą savaitę?"));
  await ctx.close();
});

test("G-5. the company finds the question in its inbox and answers", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "owner");
  await receive(page, l, rentalThread, say("Gama: ar pastoliai laisvi kitą savaitę?"));
  await send(page, say("Beta: taip, laisvi nuo pirmadienio"));
  await ctx.close();
});

test("G-6. the other organization receives the company's answer", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "manager");
  await receive(page, l, rentalThread, say("Beta: taip, laisvi nuo pirmadienio"));
  await ctx.close();
});

test("G-7. a private buyer asks the private seller about the chair", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker2");
  const sale = await findInMarket(page, l, "goods", SALE);
  await sale.getByTestId(`listing-enquire-${saleId}`).click();
  await page.waitForURL(/\/dashboard\/communication\/[0-9a-f-]{36}/, { timeout: 30_000 });
  saleThread = new URL(page.url()).pathname;
  await send(page, say("pirkėjas: ar kėdė dar parduodama?"));
  await ctx.close();
});

test("G-8. the seller answers the buyer, and the buyer receives it", async ({ browser }) => {
  const seller = await as(browser, "worker");
  await receive(seller.page, seller.l, saleThread, say("pirkėjas: ar kėdė dar parduodama?"));
  await send(seller.page, say("pardavėjas: taip, galima atsiimti šeštadienį"));
  await seller.ctx.close();

  const buyer = await as(browser, "worker2");
  await receive(buyer.page, buyer.l, saleThread, say("pardavėjas: taip, galima atsiimti šeštadienį"));
  await buyer.ctx.close();
});

test("G-9. the seller answers the person's 'looking for' listing", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker");
  const wanted = await findInMarket(page, l, "goods", WANTED);
  await wanted.getByTestId(`listing-enquire-${wantedId}`).click();
  await page.waitForURL(/\/dashboard\/communication\/[0-9a-f-]{36}/, { timeout: 30_000 });
  const thread = new URL(page.url()).pathname;
  await send(page, say("turiu dviratį, kurio ieškai"));
  await ctx.close();

  const asker = await as(browser, "worker2");
  await receive(asker.page, asker.l, thread, say("turiu dviratį, kurio ieškai"));
  await asker.ctx.close();
});

// ── H: housing ─────────────────────────────────────────────────────────────

test("H-1. a company publishes a room for a crew as itself", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "owner");
  await selectWorkspace(page, l, BETA);
  housingId = await publishListing(page, l, {
    domain: "work_resource",
    kind: "rental",
    category: "accommodation",
    title: HOUSING,
    asOrganization: true,
  });
  await ctx.close();
});

test("H-2. a private person finds it in the search opened on accommodation, and only accommodation is there", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker2");
  const main = inMain(page);
  await page.goto(`/${l}/dashboard/listings?category=accommodation`);
  await expect(main.getByTestId("market-category-accommodation")).toBeVisible({ timeout: 30_000 });
  const card = main.getByTestId("market-browse-row").filter({ hasText: HOUSING }).first();
  await page.waitForLoadState("networkidle").catch(() => undefined);
  if (!(await card.isVisible().catch(() => false))) {
    await main.getByTestId("market-browse-more").locator("summary").click().catch(() => undefined);
  }
  await expect(card, "the housing search shows the room").toBeVisible({ timeout: 30_000 });
  await expect(card.getByTestId(`listing-enquire-${housingId}`)).toBeVisible();
  await expect(card.getByTestId("market-row-actor")).not.toHaveAttribute("data-actor-kind", "person");
  // The scaffolding of G-2 is an active work resource too, and it is not housing.
  await expect(main.getByTestId("market-browse-row").filter({ hasText: RENTAL })).toHaveCount(0);
  await main.getByTestId("market-category-clear").click();
  await expect(main.getByTestId("market-group-tabs")).toBeVisible({ timeout: 30_000 });
  await ctx.close();
});

// ── S: a service, from another organization, request → answer → thread ─────

test("S-1. the provider offers a service and makes it discoverable", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker");
  await page.goto(`/${l}/dashboard/services`);
  await expect(inMain(page).getByTestId("service-offerings-section")).toBeVisible({ timeout: 30_000 });
  await inMain(page).getByTestId("service-offering-add").click();
  await inMain(page).getByTestId("service-offering-title").fill(SERVICE);
  await inMain(page).getByTestId("service-offering-category").fill("painting");
  await inMain(page).getByTestId("service-offering-country").selectOption("LT");
  await inMain(page).getByTestId("service-offering-rate").fill("12 EUR/m²");
  await inMain(page).getByTestId("service-offering-save").click();
  const row = page.locator('[data-testid^="service-offering-row-"]', { hasText: SERVICE }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  serviceId = (await row.getAttribute("data-testid"))!.replace("service-offering-row-", "");
  const status = inMain(page).getByTestId(`service-offering-status-${serviceId}`);
  // The discoverability line renders for draft and paused rows too: wait for
  // the row itself to say ACTIVE before the next actor looks for it; the
  // publish can queue behind the save's refresh (prod-marketplace run
  // 41721656743), so keep the page open and re-click if it never lands.
  await expect(async () => {
    if (!/aktyv|active/i.test(await status.innerText())) {
      await inMain(page).getByTestId(`service-offering-toggle-${serviceId}`).click();
    }
    await expect(status).toHaveText(/aktyv|active/i, { timeout: 10_000 });
  }).toPass({ timeout: 45_000 });
  await expect(inMain(page).getByTestId(`service-offering-discoverability-${serviceId}`)).toBeVisible({ timeout: 30_000 });
  await ctx.close();
});

test("S-2. another organization finds the service in the market and requests it", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "manager");
  await selectWorkspace(page, l, GAMA);
  const card = await findInMarket(page, l, "services", SERVICE);
  await expect(card.getByTestId("market-row-actor")).toHaveAttribute("data-actor-kind", "service_provider");
  await card.getByRole("link").last().click();
  await page.waitForURL(/\/dashboard\/service-requests/, { timeout: 30_000 });
  const offer = inMain(page).getByTestId("marketplace-offer-row").filter({ hasText: SERVICE }).first();
  await expect(offer).toBeVisible({ timeout: 30_000 });
  await offer.getByTestId("marketplace-offer-message").fill(say("Gama: biuras 40 m², kitą mėnesį"));
  await offer.getByTestId("marketplace-offer-request").click();
  await expect(offer.getByTestId("marketplace-offer-requested")).toBeVisible({ timeout: 30_000 });
  await ctx.close();
});

test("S-3. the provider sees the request with its message and accepts with a note", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker");
  await page.goto(`/${l}/dashboard/service-requests`);
  const incoming = inMain(page).getByTestId("marketplace-incoming-row").filter({ hasText: say("Gama: biuras 40 m²") }).first();
  await expect(incoming).toBeVisible({ timeout: 30_000 });
  // The note is a controlled field and accept is an onClick server action:
  // both need the hydrated page (a fill before hydration is reset, a click is
  // a no-op).
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  await incoming.getByTestId("marketplace-incoming-note").fill(say("tiekėjas: tinka, atvyksiu apžiūrėti"));
  await incoming.getByTestId("marketplace-incoming-accept").click();
  // Wait for the action's OWN answer before any reload. It runs in a
  // transition and refreshes the page itself; the old poll reloaded at once
  // and aborted it in flight. Runs 40041885923 and 40153053041 never reached
  // `respond_service_offering_request` (Supabase edge logs), and the request
  // stayed `sent`. A refusal surfaces as the section's alert.
  const answeredCta = incoming.getByTestId("marketplace-incoming-message-cta");
  const refused = inMain(page).getByTestId("marketplace-loop-error");
  await expect(answeredCta.or(refused).first(), "the accept answered").toBeVisible({ timeout: 30_000 });
  if (await refused.isVisible()) throw new Error(`accept refused: ${await refused.innerText()}`);
  // Persistence: a fresh load still shows the accepted request's message door.
  await expect
    .poll(
      async () => {
        await page.reload();
        return inMain(page)
          .getByTestId("marketplace-incoming-row")
          .filter({ hasText: say("Gama: biuras 40 m²") })
          .getByTestId("marketplace-incoming-message-cta")
          .count();
      },
      { timeout: 45_000, intervals: [3_000] },
    )
    .toBeGreaterThan(0);
  await ctx.close();
});

test("S-4. the requester sees the acceptance and its note, opens the thread and writes", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "manager");
  await page.goto(`/${l}/dashboard/service-requests`);
  const out = inMain(page).getByTestId("marketplace-outgoing-row").filter({ hasText: SERVICE }).first();
  await expect(out).toBeVisible({ timeout: 30_000 });
  await expect(out.getByTestId("marketplace-outgoing-note")).toContainText(say("tiekėjas: tinka"), { timeout: 30_000 });
  // 6.23: the accepted request opens the one experience form for THIS request.
  await expect(out.getByTestId("marketplace-outgoing-experience-cta")).toHaveAttribute(
    "href", /\/dashboard\?result=experiences&full=1&interaction=concluded_service_request(:|%3A)[0-9a-f-]{36}$/,
  );
  await out.getByTestId("marketplace-outgoing-message-cta").click();
  await page.waitForURL(/\/dashboard\/communication\/[0-9a-f-]{36}/, { timeout: 30_000 });
  serviceThread = new URL(page.url()).pathname;
  await send(page, say("Gama: ar tinka antradienis 10 val.?"));
  await ctx.close();
});

test("S-5. the provider receives it and answers; the requester receives the answer", async ({ browser }) => {
  const provider = await as(browser, "worker");
  await receive(provider.page, provider.l, serviceThread, say("Gama: ar tinka antradienis 10 val.?"));
  await send(provider.page, say("tiekėjas: tinka, iki antradienio"));
  await provider.ctx.close();

  const requester = await as(browser, "manager");
  await receive(requester.page, requester.l, serviceThread, say("tiekėjas: tinka, iki antradienio"));
  await requester.ctx.close();
});

/** The run's own request row on this slot's page, ready for a click. */
async function requestRow(page: Page, l: string, side: "incoming" | "outgoing"): Promise<Locator> {
  await page.goto(`/${l}/dashboard/service-requests`);
  const row = inMain(page).getByTestId(`marketplace-${side}-row`).filter({ hasText: SERVICE }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  // The steps are onClick server actions: a click before hydration is a no-op.
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  return row;
}

test("S-6. the provider marks the work as done and can no longer cancel", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker");
  let row = await requestRow(page, l, "incoming");
  await row.getByTestId("service-request-complete").click();
  await row.getByTestId("service-request-complete-yes").click();
  await expect(row.getByTestId("service-request-completed-provider")).toBeVisible({ timeout: 30_000 });
  row = await requestRow(page, l, "incoming");
  await expect(row.getByTestId("service-request-completed-provider")).toBeVisible({ timeout: 30_000 });
  await expect(row.getByTestId("service-request-cancel")).toHaveCount(0);
  await ctx.close();
});

test("S-7. the requester sees the mark, reports a problem and cancels", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "manager");
  const row = await requestRow(page, l, "outgoing");
  await expect(row.getByTestId("service-request-completed-provider")).toBeVisible({ timeout: 30_000 });
  await row.getByTestId("service-request-report_problem").click();
  await row.getByTestId("service-request-report_problem-reason").fill(say("Gama: siena šlapia"));
  await row.getByTestId("service-request-report_problem-yes").click();
  await expect(row.getByTestId("service-request-problem-buyer")).toContainText(say("Gama: siena šlapia"), { timeout: 30_000 });
  await row.getByTestId("service-request-cancel").click();
  await row.getByTestId("service-request-cancel-reason").fill(say("Gama: planai pasikeitė"));
  await row.getByTestId("service-request-cancel-yes").click();
  await expect(row.getByTestId("service-request-cancelled")).toContainText(say("Gama: planai pasikeitė"), { timeout: 30_000 });
  await ctx.close();
});

test("S-8. the provider reads the problem and the cancellation beside the conversation", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker");
  const row = await requestRow(page, l, "incoming");
  await expect(row.getByTestId("service-request-problem-buyer")).toContainText(say("Gama: siena šlapia"), { timeout: 30_000 });
  await expect(row.getByTestId("service-request-cancelled")).toContainText(say("Gama: planai pasikeitė"));
  await expect(row.getByTestId("service-request-completed-provider")).toBeVisible();
  await expect(row.getByTestId("marketplace-incoming-message-cta")).toBeVisible();
  await expect(row.getByTestId("service-request-complete")).toHaveCount(0);
  await ctx.close();
});

// ── P: the chair is bought: asked for, accepted, handed over by both ───────

const PLACE = say("Kaunas, sandėlio vartai");

/** The caller's own purchase of the chair, on the purchases tab. */
async function openPurchase(page: Page, l: string, side: "buying" | "selling", title = SALE, purchaseId = ""): Promise<Locator> {
  await page.goto(`/${l}/dashboard/listings?tab=purchases`);
  await expect(inMain(page).getByTestId("listings-page")).toBeVisible({ timeout: 30_000 });
  const list = inMain(page).getByTestId(`listing-purchases-${side}`);
  const listingId = title === RENTAL ? rentalId : title === HOUSING ? housingId : saleId;
  const exact = purchaseId ? `[data-purchase="${purchaseId}"]` : "";
  const row = list.locator(`[data-testid="listing-purchase-row"][data-listing="${listingId}"]${exact}`).filter({ hasText: title });
  await expect(row, "the purchases tab shows this purchase").toHaveCount(1, { timeout: 30_000 });
  if (!(await row.isVisible())) await list.getByTestId(`listing-purchases-${side}-more`).locator("summary").click();
  await expect(row).toBeVisible();
  if (title === RENTAL) {
    const id = await row.getAttribute("data-purchase");
    expect(id).toBeTruthy();
    if (deliveryPurchase) expect(id).toBe(deliveryPurchase);
    else deliveryPurchase = id;
  }
  // The buttons are onClick server actions: they need the hydrated page.
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  return row;
}

/** Press a purchase button (a second press confirms the ones that cannot be
 *  undone) and wait for the state the page itself then shows. */
async function press(row: Locator, action: "accept" | "handed_over" | "cancel" | "end_rental", status: string): Promise<void> {
  await row.getByTestId(`listing-purchase-${action}`).click();
  if (action !== "accept") await row.getByTestId(`listing-purchase-${action}-yes`).click();
  await expect(row.getByTestId(`listing-purchase-${action}`)).toHaveCount(0, { timeout: 30_000 });
  await expect(row).toHaveAttribute("data-status", status, { timeout: 30_000 });
}

const fitsPhone = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test("P-1. the buyer asks to buy the chair with delivery, on a phone", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker2");
  await page.setViewportSize({ width: 390, height: 844 });
  const sale = await findInMarket(page, l, "goods", SALE);
  await sale.getByTestId(`listing-purchase-open-${saleId}`).click();
  await sale.getByTestId("listing-purchase-method").selectOption("delivery");
  await sale.getByTestId("listing-purchase-place").fill(PLACE);
  await sale.getByTestId("listing-purchase-country").selectOption("LT");
  await sale.getByTestId("listing-purchase-note").fill(say("pirkėjas: tinka vakare"));
  expect(await fitsPhone(page), "the open form does not widen the phone page").toBe(true);
  await sale.getByTestId(`listing-purchase-submit-${saleId}`).click();
  await expect(sale.getByTestId(`listing-purchase-sent-${saleId}`)).toBeVisible({ timeout: 30_000 });
  const mine = await openPurchase(page, l, "buying");
  await expect(mine).toHaveAttribute("data-status", "requested");
  await ctx.close();
});

/** The bell names what waits on this person and opens the purchases tab. */
async function throughTheBell(page: Page, l: string, signal: string): Promise<void> {
  await page.goto(`/${l}/dashboard/listings`);
  const row = page.locator(`a[data-testid="notification-signal-${signal}"]:visible`).first();
  // The counts stream in after the page: the bell is pressed until it shows them.
  await expect(async () => {
    if (!(await row.isVisible())) await page.getByTestId("notification-bell").first().click();
    await expect(row).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 45_000 });
  await row.click();
  await page.waitForURL(/\/dashboard\/listings\?tab=purchases/, { timeout: 30_000 });
}

test("P-2. the bell tells the seller; they see the place and the note, accept and mark the handover", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker");
  await throughTheBell(page, l, "purchase-requests-to-answer");
  const row = await openPurchase(page, l, "selling");
  await expect(row).toContainText(PLACE);
  await expect(row).toContainText(say("pirkėjas: tinka vakare"));
  await row.getByTestId("listing-purchase-carrier").fill(say("vežėjas: savo furgonu"));
  await press(row, "accept", "accepted");
  await press(row, "handed_over", "accepted");
  await ctx.close();
});

test("P-3. the bell tells the buyer; they read the carrier, mark the handover too, and the purchase is closed for both", async ({ browser }) => {
  const buyer = await as(browser, "worker2");
  await buyer.page.setViewportSize({ width: 390, height: 844 });
  await throughTheBell(buyer.page, buyer.l, "purchase-handovers-to-mark");
  const row = await openPurchase(buyer.page, buyer.l, "buying");
  await expect(row).toContainText(say("vežėjas: savo furgonu"));
  expect(await fitsPhone(buyer.page), "the purchases tab does not widen the phone page").toBe(true);
  await press(row, "handed_over", "fulfilled");
  await buyer.ctx.close();

  const seller = await as(browser, "worker");
  await expect(await openPurchase(seller.page, seller.l, "selling")).toHaveAttribute("data-status", "fulfilled");
  await seller.ctx.close();
});

test("P-4. a third person sees nothing of the purchase", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "manager");
  await page.goto(`/${l}/dashboard/listings?tab=purchases`);
  await expect(
    inMain(page).getByTestId("listing-purchases-section").or(inMain(page).getByTestId("listing-purchases-empty")),
  ).toBeVisible({ timeout: 30_000 });
  await expect(inMain(page)).not.toContainText(PLACE);
  await expect(inMain(page).getByTestId("listing-purchase-row").filter({ hasText: SALE })).toHaveCount(0);
  await ctx.close();
});

// ── R: the room is rented ─────────────────────────────────────────────────

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test("R-1. a private person asks to rent the room for a week, on a phone", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "worker2");
  await page.setViewportSize({ width: 390, height: 844 });
  const room = await findInMarket(page, l, "work_resource", HOUSING);
  await room.getByTestId(`listing-purchase-open-${housingId}`).click();
  await expect(room.getByTestId("listing-purchase-method"), "a room has no pickup or delivery").toHaveCount(0);
  await room.getByTestId("listing-purchase-date").fill(inDays(1));
  await room.getByTestId("listing-rental-until").fill(inDays(8));
  expect(await fitsPhone(page), "the open form does not widen the phone page").toBe(true);
  await room.getByTestId(`listing-purchase-submit-${housingId}`).click();
  await expect(room.getByTestId(`listing-purchase-sent-${housingId}`)).toBeVisible({ timeout: 30_000 });
  await expect(await openPurchase(page, l, "buying", HOUSING)).toHaveAttribute("data-status", "requested");
  await ctx.close();
});

test("R-2. the company accepts, both mark the handover, the renter ends it early and the company sees that", async ({ browser }) => {
  const owner = await as(browser, "owner");
  await selectWorkspace(owner.page, owner.l, BETA);
  const asked = await openPurchase(owner.page, owner.l, "selling", HOUSING);
  await press(asked, "accept", "accepted");
  await press(asked, "handed_over", "accepted");

  const renter = await as(browser, "worker2");
  const mine = await openPurchase(renter.page, renter.l, "buying", HOUSING);
  await press(mine, "handed_over", "fulfilled");
  await press(mine, "end_rental", "fulfilled");
  await expect(mine.getByTestId("listing-rental-ended")).toBeVisible({ timeout: 30_000 });
  await renter.ctx.close();

  const seen = await openPurchase(owner.page, owner.l, "selling", HOUSING);
  await expect(seen.getByTestId("listing-rental-ended")).toBeVisible({ timeout: 30_000 });
  await expect(seen.getByTestId("listing-purchase-end_rental")).toHaveCount(0);
  await owner.ctx.close();
});

const TRANSPORT = say("vežėjas: pristatymas į sandėlį");
const DEPOT = say("Kaunas, rampa 3");

test("D-1. a company orders delivery of another company's equipment on a phone", async ({ browser }) => {
  const { ctx, page, l } = await as(browser, "manager");
  try {
    await selectWorkspace(page, l, GAMA);
    await page.setViewportSize({ width: 390, height: 844 });
    const listing = await findInMarket(page, l, "goods", RENTAL);
    await listing.getByTestId(`listing-purchase-open-${rentalId}`).click();
    const form = listing.getByTestId(`listing-purchase-form-${rentalId}`);
    const buyer = form.locator("select").filter({ has: page.locator('option[value="organization"]') });
    await expect(buyer).toHaveValue("organization");
    await expect(buyer.locator("option:checked")).toHaveText(`${GAMA} (testinis subjektas)`);
    await form.getByTestId("listing-purchase-method").selectOption("delivery");
    await form.getByTestId("listing-purchase-place").fill(DEPOT);
    await form.getByTestId("listing-purchase-country").selectOption("LT");
    await form.getByTestId("listing-purchase-date").fill(inDays(1));
    await form.getByTestId("listing-rental-until").fill(inDays(2));
    expect(await fitsPhone(page)).toBe(true);
    deliveryAttempted = true;
    await form.getByTestId(`listing-purchase-submit-${rentalId}`).click();
    await expect(listing.getByTestId(`listing-purchase-sent-${rentalId}`).or(form.getByRole("alert"))).toBeVisible({ timeout: 30_000 });
    await expect(form.getByRole("alert")).toHaveCount(0);
    await expect(listing.getByTestId(`listing-purchase-sent-${rentalId}`)).toBeVisible();
    const order = await openPurchase(page, l, "buying", RENTAL);
    await expect(order).toHaveAttribute("data-status", "requested");
    await expect(order).toContainText(GAMA);
    await expect(order).toContainText(DEPOT);
  } finally {
    await ctx.close();
  }
});

test("D-2. the supplier sees the depot and the renter receives the carrier note through return", async ({ browser }) => {
  const supplier = await as(browser, "owner");
  try {
    await selectWorkspace(supplier.page, supplier.l, BETA);
    const order = await openPurchase(supplier.page, supplier.l, "selling", RENTAL);
    await expect(order).toContainText(BETA);
    await expect(order).toContainText(DEPOT);
    await order.getByTestId("listing-purchase-carrier").fill(TRANSPORT);
    await press(order, "accept", "accepted");
    await press(order, "handed_over", "accepted");

    const renter = await as(browser, "manager");
    try {
      await selectWorkspace(renter.page, renter.l, GAMA);
      await renter.page.setViewportSize({ width: 390, height: 844 });
      const received = await openPurchase(renter.page, renter.l, "buying", RENTAL);
      await expect(received).toContainText(TRANSPORT);
      await expect(received.getByTestId("listing-purchase-carrier")).toHaveCount(0);
      expect(await fitsPhone(renter.page)).toBe(true);
      await press(received, "handed_over", "fulfilled");
      await press(received, "end_rental", "fulfilled");
      await expect(received.getByTestId("listing-rental-ended")).toBeVisible({ timeout: 30_000 });
    } finally {
      await renter.ctx.close();
    }

    const returned = await openPurchase(supplier.page, supplier.l, "selling", RENTAL);
    await expect(returned.getByTestId("listing-rental-ended")).toBeVisible();
    await expect(returned).toContainText(TRANSPORT);
  } finally {
    await supplier.ctx.close();
  }
});

// Reuse H after the private stay has ended. The seller now has two orders
// for this listing, so only accept the exact purchase the renting company saw.
let companyStayAttempted = false;
let companyStayId = "";

async function companyStay(page: Page, l: string) {
  const row = await openPurchase(page, l, "buying", HOUSING, companyStayId);
  await expect(row).toContainText(GAMA);
  const id = await row.getAttribute("data-purchase");
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new Error("Missing stay id");
  companyStayId = id;
  return row;
}

async function cancelCompanyStay(page: Page, l: string) {
  const row = await companyStay(page, l);
  if ((await row.getAttribute("data-status")) !== "cancelled") await press(row, "cancel", "cancelled");
}

test("R-3. a company assigns one night, the worker sees checkout and the following day is free", async ({ browser }) => {
  const token = bearerOf("worker");
  const sub = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).sub as string;
  const response = await qaApi(`/rest/v1/workers?select=id&profile_id=eq.${encodeURIComponent(sub)}`, token);
  expect(response.status).toBe(200);
  const people = (await response.json()) as { id: string }[];
  expect(people.length).toBe(1);
  const workerId = people[0].id;
  const [arrival, departure, next] = [10, 11, 12].map(inDays);
  const buyer = await as(browser, "manager");
  try {
    await selectWorkspace(buyer.page, buyer.l, GAMA);
    await buyer.page.setViewportSize({ width: 390, height: 844 });
    const room = await findInMarket(buyer.page, buyer.l, "work_resource", HOUSING);
    await room.getByTestId(`listing-purchase-open-${housingId}`).click();
    const form = room.getByTestId(`listing-purchase-form-${housingId}`);
    await expect(form.locator("bdi")).toContainText("kamb.");
    const org = form.locator("select").filter({ has: buyer.page.locator('option[value="organization"]') });
    await expect(org).toHaveValue("organization");
    await expect(org.locator("option:checked")).toHaveText(`${GAMA} (testinis subjektas)`);
    await form.getByTestId("listing-purchase-date").fill(arrival);
    await form.getByTestId("listing-rental-until").fill(next);
    companyStayAttempted = true;
    await form.getByTestId(`listing-purchase-submit-${housingId}`).click();
    await expect(room.getByTestId(`listing-purchase-sent-${housingId}`)).toBeVisible({ timeout: 30_000 });
    await expect(await companyStay(buyer.page, buyer.l)).toHaveAttribute("data-status", "requested");

    const seller = await as(browser, "owner");
    try {
      await selectWorkspace(seller.page, seller.l, BETA);
      const request = await openPurchase(seller.page, seller.l, "selling", HOUSING, companyStayId);
      await expect(request).toContainText(BETA);
      await press(request, "accept", "accepted");
    } finally {
      await seller.ctx.close();
    }

    const order = await companyStay(buyer.page, buyer.l);
    await expect(order).toContainText("1 kamb.");
    const roster = order.getByTestId("listing-rental-people");
    const person = roster.getByTestId("listing-rental-person-select");
    const from = roster.getByTestId("listing-rental-person-from");
    const to = roster.getByTestId("listing-rental-person-to");
    const save = roster.getByTestId("listing-rental-person-save");
    await person.selectOption(workerId);
    await from.fill(departure);
    await save.click();
    const resident = roster.getByTestId("listing-rental-person");
    await expect(resident).toHaveAttribute("data-worker", workerId, { timeout: 30_000 });
    const interval = (start: string, end: string) => `${formatUtcDate(start, buyer.l)} – ${formatUtcDate(end, buyer.l)}`;
    await expect(resident).toContainText(interval(departure, next), { timeout: 30_000 });
    // Move the existing assignment from the second night to the first.
    await expect(person).toHaveValue("");
    await resident.getByTestId("listing-rental-person-edit").click();
    await expect(person).toHaveValue(workerId);
    await expect(from).toHaveValue(departure);
    await expect(from).toBeFocused();
    await expect(to).toHaveValue(next);
    await from.fill(arrival);
    await to.fill(departure);
    await save.click();
    await expect(person).toHaveValue("", { timeout: 30_000 });
    await expect(resident).toHaveAttribute("data-worker", workerId);
    await expect(resident).toContainText(interval(arrival, departure), { timeout: 30_000 });
    expect(await fitsPhone(buyer.page)).toBe(true);
    const date = roster.getByTestId("rental-stay-date");
    const changes = roster.getByTestId("rental-change-days");
    await changes.locator("summary").click();
    await expect(changes.getByRole("button")).toHaveCount(2);
    await changes.getByRole("button", { name: de.listingPurchases.rental.arriving }).click();
    await expect(date).toHaveValue(arrival);
    await expect(resident).toContainText(de.listingPurchases.rental.arriving);
    await expect(changes).not.toHaveAttribute("open");
    await changes.locator("summary").click();
    await changes.getByRole("button", { name: de.listingPurchases.rental.leaving }).click();
    await expect(date).toHaveValue(departure);
    await expect(resident).toContainText(de.listingPurchases.rental.leaving);
    for (const [day, overnight, leaving] of [[arrival, 1, 0], [departure, 0, 1], [next, 0, 0]] as const) {
      await date.fill(day);
      const totals = roster.getByTestId("rental-stay-summary").locator("span");
      await expect(totals).toHaveText([
        `${de.listingPurchases.rental.staying} · ${overnight}`,
        `${de.listingPurchases.rental.leaving} · ${leaving}`,
      ]);
      await expect(resident).toHaveCount(overnight + leaving);
      await expect(roster.getByTestId("listing-rental-person-remove")).toHaveCount(0);
      expect(await fitsPhone(buyer.page)).toBe(true);
    }

    const worker = await as(browser, "worker");
    try {
      await worker.page.setViewportSize({ width: 1280, height: 860 });
      const calendar = async (day: string, label: string | null) => {
        await worker.page.goto(`/lt/dashboard/planning?view=day&date=${day}`);
        const main = inMain(worker.page);
        const view = main.getByTestId("planning-day-view");
        await expect(view).toBeVisible({ timeout: 30_000 });
        await expect(main.locator("#planning-date-input")).toHaveValue(day);
        await expect(main.getByTestId("planning-source-notes").getByText(lt.planning.sourceNotes.stayError, { exact: true })).toHaveCount(0);
        const stay = view.getByTestId(`planning-item-stay:${companyStayId}`);
        if (!label) return expect(stay).toHaveCount(0);
        await expect(stay).toContainText(HOUSING);
        await expect(stay.locator(":scope > span:first-child > span:first-child")).toHaveText(label);
      };
      await calendar(arrival, lt.planning.source.stay);
      await calendar(departure, lt.planning.stayDeparture);
      await calendar(next, null);
      await roster.getByTestId("rental-all-days").click();
      await roster.getByTestId("listing-rental-person-remove").click();
      await expect(resident).toHaveCount(0, { timeout: 30_000 });
      await calendar(arrival, null);
    } finally {
      await worker.ctx.close();
    }
    await press(order, "cancel", "cancelled");
  } finally {
    await buyer.ctx.close();
  }
});

// ── Z: leave nothing published ─────────────────────────────────────────────
//
// `afterAll`, not a last test: a serial walk stops at its first red step, and
// a run that failed half-way must still close what it opened. Each item is
// cleaned on its own. Report outstanding items only after all attempts.

async function closeListing(page: Page, l: string, id: string): Promise<void> {
  await page.goto(`/${l}/dashboard/listings?tab=mine`);
  // Scoped to <main> (hidden streaming copy, see `findInMarket`; run
  // 40054092916 left the rental listing open on exactly this line).
  const main = page.getByRole("main");
  await expect(main.locator(`[data-testid="my-listing-row"][id="listing-${id}"]`)).toBeVisible({ timeout: 30_000 });
  const close = main.getByTestId(`listing-close-${id}`);
  if (await close.isVisible().catch(() => false)) {
    await close.click();
    await expect(close).toHaveCount(0, { timeout: 30_000 });
  }
}

/**
 * Delete every housing listing of this walk through the page's own two-step
 * control: this run's one, whether H-1 published it or stopped at the draft,
 * and any an earlier run could not reach. Only titles this walk writes.
 */
async function deleteHousingListings(page: Page, l: string): Promise<void> {
  await page.goto(`/${l}/dashboard/listings?tab=mine`);
  const main = inMain(page);
  await expect(main.getByTestId("listings-page")).toBeVisible({ timeout: 30_000 });
  const mine = main.getByTestId("my-listing-row").filter({ hasText: /QA-SYNTHETIC \S+ kambarys brigadai/ });
  if (housingId) {
    const current = main.locator(`[data-testid="my-listing-row"][id="listing-${housingId}"]`).filter({ hasText: HOUSING });
    await expect(current).toHaveCount(1, { timeout: 30_000 });
    await current.getByTestId(`listing-remove-${housingId}`).click();
    await current.getByTestId(`listing-remove-${housingId}-yes`).click();
    await expect(current).toHaveCount(0, { timeout: 30_000 });
  }
  for (let i = 0; i < 10 && (await mine.count()) > 0; i++) {
    const before = await mine.count();
    const row = mine.first();
    const id = (await row.getAttribute("id"))!.replace("listing-", "");
    await row.getByTestId(`listing-remove-${id}`).click();
    await row.getByTestId(`listing-remove-${id}-yes`).click();
    await expect(mine).toHaveCount(before - 1, { timeout: 30_000 });
  }
  // Gone from the server, not only from the screen.
  await page.reload();
  await expect(main.getByTestId("listings-page")).toBeVisible({ timeout: 30_000 });
  await expect(mine).toHaveCount(0);
}

/**
 * Close what EARLIER runs of a synthetic walk left published on this slot's own
 * listings page: a run that went red before its cleanup reached a row (run
 * 40054092916 left Alfa's rental open). Only the slot's own rows, only titles
 * that carry the synthetic marker and a run id, only through the page's own
 * close control. Returns how many it closed.
 */
async function closeEarlierListings(page: Page, l: string): Promise<number> {
  await page.goto(`/${l}/dashboard/listings?tab=mine`);
  const main = page.getByRole("main");
  await expect(main.getByTestId("listings-page")).toBeVisible({ timeout: 30_000 });
  const open = main
    .getByTestId("my-listing-row")
    .filter({ hasText: /QA-SYNTHETIC \d+ / })
    .filter({ has: page.locator('[data-testid^="listing-close-"]') });
  let closed = 0;
  for (let i = 0; i < 10 && (await open.count()) > 0; i++) {
    const before = await open.count();
    await open.first().locator('[data-testid^="listing-close-"]').first().click();
    await expect(open).toHaveCount(before - 1, { timeout: 30_000 });
    closed++;
  }
  return closed;
}

async function pauseService(page: Page, l: string, id: string): Promise<void> {
  await page.goto(`/${l}/dashboard/services`);
  const status = inMain(page).getByTestId(`service-offering-status-${id}`);
  await expect(status).toBeVisible({ timeout: 30_000 });
  if (/aktyv|active/i.test(await status.innerText())) {
    await inMain(page).getByTestId(`service-offering-toggle-${id}`).click();
    await expect(status).not.toHaveText(/aktyv|active/i, { timeout: 30_000 });
  }
}

/** A red step may leave the purchase open: the buyer takes it back. Nothing to do when it is closed. */
async function cancelPurchase(page: Page, l: string, id: string): Promise<void> {
  await page.goto(`/${l}/dashboard/listings?tab=purchases`);
  await expect(inMain(page).getByTestId("listings-page")).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  const row = inMain(page).locator(`[data-testid="listing-purchase-row"][data-listing="${id}"][data-side="buyer"]`);
  const cancel = row.getByTestId("listing-purchase-cancel");
  if ((await cancel.count()) > 0) await press(row, "cancel", "cancelled");
}

/** Missing data or a missing control cannot establish that delivery is closed. */
async function finishDelivery(page: Page, l: string): Promise<void> {
  const row = await openPurchase(page, l, "buying", RENTAL);
  await expect(row).toContainText(GAMA);
  const state = await row.getAttribute("data-status");
  if (state === "cancelled" || state === "declined") return;
  if (state === "requested" || state === "accepted") {
    await press(row, "cancel", "cancelled");
    return;
  }
  expect(state).toBe("fulfilled");
  if ((await row.getByTestId("listing-purchase-end_rental").count()) > 0) {
    await press(row, "end_rental", "fulfilled");
  }
  await expect(row.getByTestId("listing-rental-ended")).toBeVisible({ timeout: 30_000 });
}

test.afterAll(async ({ browser }) => {
  // Own budget: the default hook timeout is 30 s, less than one listing close
  // (company-chain run 39960149411 lost its cleanup to it).
  test.setTimeout(300_000);
  const jobs: { what: string; slot: string; org: string | null; id: string; run: (p: Page, l: string, id: string) => Promise<void> }[] = [
    { what: "purchase", slot: "worker2", org: null, id: saleId, run: cancelPurchase },
    { what: "rental request", slot: "worker2", org: null, id: housingId, run: cancelPurchase },
    { what: "team stay", slot: "manager", org: GAMA, id: companyStayAttempted ? housingId : "", run: cancelCompanyStay },
    { what: "equipment delivery", slot: "manager", org: GAMA, id: deliveryAttempted ? rentalId : "", run: finishDelivery },
    { what: "sale listing", slot: "worker", org: null, id: saleId, run: closeListing },
    { what: "rental listing", slot: "owner", org: BETA, id: rentalId, run: closeListing },
    { what: "housing listing", slot: "owner", org: BETA, id: HOUSING, run: deleteHousingListings },
    { what: "wanted listing", slot: "worker2", org: null, id: wantedId, run: closeListing },
    { what: "service offering", slot: "worker", org: null, id: serviceId, run: pauseService },
  ];
  const unresolved: string[] = [];
  for (const job of jobs) {
    if (!job.id) continue;
    try {
      const { ctx, page, l } = await as(browser, job.slot);
      try {
        if (job.org) await selectWorkspace(page, l, job.org);
        await job.run(page, l, job.id);
        if (job.run === closeListing) {
          const earlier = await closeEarlierListings(page, l);
          if (earlier > 0) console.info(`[cleanup] ${job.what}: closed ${earlier} left open by earlier runs`);
        }
      } finally {
        await ctx.close();
      }
      console.info(`[cleanup] ${job.what}: ${job.run === deleteHousingListings ? "deleted" : "closed"}`);
    } catch {
      unresolved.push(job.what);
      console.info(`[cleanup] ${job.what}: not confirmed`);
    }
  }
  expect(unresolved, "unconfirmed marketplace cleanup").toEqual([]);
});
