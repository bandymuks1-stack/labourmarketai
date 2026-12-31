import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, type Browser, type BrowserContext, type Locator, type Page, type Request } from "./prod-walk";
import { contextPanel } from "./prod-context-panel";
import { COMMON_ROUTES, EMPLOYER_ROUTES } from "./prod-walk-routes";

/**
 * PRODUCTION ROLE ROUTES — owner programme 2026-10-12 §7: every main role can
 * sign in, understand what it can do, and reach its working surfaces.
 *
 * Runs only inside `.github/workflows/prod-qa-walk.yml` (spec=role-routes) with
 * the minted synthetic cast. Read-only: it opens pages, it never submits.
 * Each route is a SOFT check, so one run reports every broken surface instead
 * of stopping at the first.
 *
 * A route FAILS when: the response is 4xx/5xx, the branded not-found page renders
 * (it has a <main> with text, so the content checks alone passed a missing page —
 * audit 2026-10-18), the person is bounced to sign-in, the error boundary
 * renders, or the page shows no main content.
 */
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1";
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
// The budget scales with the routes an actor opens: a healthy owner pass was
// ~250 s for 28 routes (2026-10-22), so a flat 300 s cut the 27th route of a
// merely slow run. Slow surfaces stay visible by name (SLOW in the log).
test.describe.configure({ retries: 0 });

// The route lists are shared with the ux-metrics walk (one copy: ./prod-walk-routes).
const COMMON = COMMON_ROUTES;
const EMPLOYER = EMPLOYER_ROUTES;

const CAST: readonly { slot: string; role: string; routes: readonly string[] }[] = [
  { slot: "worker", role: "worker", routes: COMMON },
  { slot: "worker2", role: "worker (second)", routes: COMMON },
  { slot: "owner", role: "company owner", routes: [...COMMON, ...EMPLOYER] },
  { slot: "manager", role: "manager", routes: [...COMMON, ...EMPLOYER] },
  { slot: "agency", role: "agency", routes: [...COMMON, ...EMPLOYER] },
];

/** Per-route timing of the LAST check (ms): time to first byte of the
 *  document and the whole navigation. Logged so a slow route is a number in
 *  the run log, not a guess (owner 2026-10-15: the manager's /reports took
 *  >45 s once, two minutes after a deploy). */
const lastTiming: { ttfb: number | null; total: number } = { ttfb: null, total: 0 };

async function check(page: Page, route: string): Promise<string | null> {
  const started = Date.now();
  const res = await page.goto(route, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch((e: Error) => e);
  lastTiming.total = Date.now() - started;
  lastTiming.ttfb = null;
  if (res instanceof Error) return `navigation failed: ${res.message.split("\n")[0]}`;
  const timing = res?.request().timing();
  if (timing && timing.responseStart > 0) lastTiming.ttfb = Math.round(timing.responseStart);
  if (res && res.status() >= 400) return `HTTP ${res.status()}`;
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  if (/\/auth\/(login|sign-?in)/.test(page.url())) return `bounced to sign-in (${new URL(page.url()).pathname})`;
  if (await page.getByTestId("error-boundary-message").isVisible().catch(() => false)) return "error boundary rendered";
  if (await page.getByTestId("global-error-message").isVisible().catch(() => false)) return "global error rendered";
  if (await page.getByTestId("branded-not-found").isVisible().catch(() => false)) return "not found (404 page)";
  // The home IS the chat: its proof is the composer, not a <main> text block.
  // A role redirect lands there too, with a ?notice= that explains why.
  if (new URL(page.url()).pathname.replace(/\/$/, "") === "/lt/dashboard") {
    const composer = page.getByTestId("composer-input");
    return (await composer.waitFor({ state: "visible", timeout: 20_000 }).then(() => true).catch(() => false)) ? null : "chat composer missing";
  }
  const main = page.locator("main").first();
  if (!(await main.isVisible().catch(() => false))) return "no main content";
  if ((await main.innerText().catch(() => "")).trim().length < 20) return "main content is empty";
  return null;
}

for (const actor of CAST) {
  test(`${actor.role}: every working surface opens`, async ({ browser }) => {
    test.setTimeout(actor.routes.length * 20_000); // 28 routes -> 560 s, 15 -> 300 s
    test.skip(!existsSync(state(actor.slot)), `no session for ${actor.slot}`);
    const ctx = await browser.newContext({ storageState: state(actor.slot), locale: "lt-LT" });
    const page = await ctx.newPage();
    const failures: string[] = [];
    for (const route of actor.routes) {
      const problem = await check(page, route);
      // A redirect to another surface with a notice is a role decision, not a
      // failure — it is recorded so the report shows where each role lands.
      const landed = new URL(page.url()).pathname + new URL(page.url()).search;
      console.info(
        `[role-routes] ${actor.slot} ${route} -> ${landed} ttfb_ms=${lastTiming.ttfb ?? "?"} nav_ms=${lastTiming.total}${lastTiming.total > 20_000 ? " SLOW" : ""} ${problem ? "FAIL " + problem : "ok"}`,
      );
      if (problem) failures.push(`${route}: ${problem}`);
      expect.soft(problem, `${actor.role} ${route}`).toBeNull();
    }
    await ctx.close();
    expect(failures, failures.join("\n")).toEqual([]);
  });
}

const SCOUTING = "/lt/dashboard/company/scouting";
const PRODUCTION_ORIGIN = "https://labourmarket.ai";
const SCOUTING_TIMEOUT = 30_000;

/** Keep authenticated Playwright call logs, DOM and actual URLs out of the public report. */
async function scoutingCheck<T>(message: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch {
    throw new Error(message);
  }
}

async function inScoutingWorkspace(page: Page, workspace: string | RegExp, walk: () => Promise<void>) {
  const chip = page.getByTestId("workspace-chip").getByRole("button");
  const menu = page.getByTestId("workspace-chip-menu");
  const options = menu.getByRole("button");
  const openSwitcher = async () => {
    await page.goto("/lt/dashboard", { waitUntil: "domcontentloaded", timeout: SCOUTING_TIMEOUT });
    // A first click can precede hydration. Retry just the read-only menu open.
    await expect(async () => {
      if (!(await menu.isVisible())) await chip.click({ timeout: 3_000 });
      await expect(menu).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: SCOUTING_TIMEOUT });
  };
  const titleOf = (title: string | RegExp) => options.and(menu.getByTitle(title, { exact: true }));

  await scoutingCheck("QA fixture blocked: the workspace switcher did not open", openSwitcher);
  const target = titleOf(workspace);
  await scoutingCheck("QA fixture blocked: expected exactly one enrolled scouting workspace", async () => {
    expect(await target.count()).toBe(1);
  });
  const alreadySelected = await scoutingCheck("QA fixture blocked: the enrolled workspace was unreadable", () =>
    target.getAttribute("aria-current", { timeout: SCOUTING_TIMEOUT }),
  );
  if (alreadySelected === "true") {
    await walk();
    return;
  }
  const previous = await scoutingCheck("QA fixture blocked: the current workspace was unreadable", () =>
    options.and(menu.locator('button[aria-current="true"]')).getAttribute("title", { timeout: SCOUTING_TIMEOUT }),
  );
  // A UI switch can persist on the QA identity. Switch only when the previous
  // selection is a QA workspace or personal space and can safely be restored.
  if (!previous || !/^(?:Asmeninė erdvė$|QA-SYNTHETIC )/.test(previous)) {
    throw new Error("QA fixture blocked: the previous workspace is outside the restorable QA scope");
  }

  try {
    await scoutingCheck("QA fixture blocked: the enrolled scouting workspace could not be selected", async () => {
      await target.click({ timeout: SCOUTING_TIMEOUT });
      await expect(chip).toHaveAttribute("title", workspace, { timeout: SCOUTING_TIMEOUT });
      await expect(menu).toBeHidden({ timeout: SCOUTING_TIMEOUT });
    });
    await walk();
  } finally {
    await scoutingCheck("QA workspace restoration failed", async () => {
      await openSwitcher();
      const restore = titleOf(previous);
      if ((await restore.getAttribute("aria-current", { timeout: SCOUTING_TIMEOUT })) !== "true") {
        await restore.click({ timeout: SCOUTING_TIMEOUT });
        await expect(chip).toHaveAttribute("title", previous, { timeout: SCOUTING_TIMEOUT });
        await expect(menu).toBeHidden({ timeout: SCOUTING_TIMEOUT });
      }
    });
  }
}

const scoutingTest = test.extend({ trace: "off", video: "off", screenshot: "off" });

test.describe("scouting first action", () => {
  scoutingTest("empty scouting opens the hiring form and the agency shared-needs view", async ({ browser, baseURL }) => {
    test.setTimeout(360_000);
    if (baseURL !== PRODUCTION_ORIGIN) {
      throw new Error("The scouting production walk requires the canonical production origin");
    }
    const fixtures = [
      { slot: "owner", workspace: /^QA-SYNTHETIC Beta(?: \(testinis subjektas\))?$/, door: "scouting-no-demands-cta" },
      { slot: "agency", workspace: "QA-SYNTHETIC Agentūra", door: "scouting-no-demands-partners" },
    ] as const;

    for (const fixture of fixtures) {
      await test.step(`${fixture.slot} opens the next working surface`, async () => {
        if (!existsSync(state(fixture.slot))) {
          throw new Error("QA fixture blocked: the existing QA session is missing");
        }
        const ctx = await scoutingCheck("QA fixture blocked: the existing QA session could not be opened", () =>
          browser.newContext({ storageState: state(fixture.slot), locale: "lt-LT" }),
        );
        try {
          const page = await scoutingCheck("The scouting browser page could not be opened", () => ctx.newPage());
          await inScoutingWorkspace(page, fixture.workspace, async () => {
            await scoutingCheck("The scouting page did not open in the selected QA workspace", async () => {
              const res = await page.goto(SCOUTING, { waitUntil: "domcontentloaded", timeout: SCOUTING_TIMEOUT });
              const url = new URL(page.url());
              expect(res?.ok() && url.origin === PRODUCTION_ORIGIN && url.pathname === SCOUTING).toBe(true);
            });
            const main = page.getByRole("main");
            const needRows = await scoutingCheck("The scouting need list could not be read", () =>
              main.locator('nav a[href*="/dashboard/company/scouting?request="]').count(),
            );
            if (needRows > 0) {
              throw new Error("QA fixture blocked: the scouting workspace now has needs");
            }
            const door = main.getByRole("link").and(main.getByTestId(fixture.door));
            await scoutingCheck("The expected empty scouting action was missing or could not be clicked", async () => {
              if (fixture.slot === "owner") {
                await expect(door).toHaveAttribute("data-need-door", "company_scouting_empty", { timeout: SCOUTING_TIMEOUT });
              }
              await door.click({ timeout: SCOUTING_TIMEOUT });
            });

            if (fixture.slot === "owner") {
              await scoutingCheck("The scouting action did not open the editable hiring form", async () => {
                await page.waitForURL(
                  (url) => url.origin === PRODUCTION_ORIGIN && url.pathname === "/lt/dashboard/company/needs" && url.hash === "#demand-intake",
                  { waitUntil: "domcontentloaded", timeout: SCOUTING_TIMEOUT },
                );
                const intake = main.getByTestId("demand-intake-section");
                const heading = intake.getByRole("heading", { name: "Ieškoti darbuotojo ar komandos", exact: true });
                await expect(heading).toBeVisible({ timeout: SCOUTING_TIMEOUT });
                const description = intake.getByTestId("demand-form").getByTestId("demand-description");
                await expect(description).toBeVisible({ timeout: SCOUTING_TIMEOUT });
                await expect(description).toBeEditable({ timeout: SCOUTING_TIMEOUT });
              });
            } else {
              await scoutingCheck("The scouting action did not open the agency's shared-needs view", async () => {
                await page.waitForURL(
                  (url) => url.origin === PRODUCTION_ORIGIN && url.pathname === "/lt/dashboard/company/partners",
                  { waitUntil: "domcontentloaded", timeout: SCOUTING_TIMEOUT },
                );
                const shared = main.getByTestId("company-partners").getByTestId("agency-bridge-shared");
                const heading = shared.getByRole("heading", { name: "Jums pasidalinti poreikiai", exact: true });
                await expect(heading).toBeVisible({ timeout: SCOUTING_TIMEOUT });
              });
            }
          });
        } finally {
          await scoutingCheck("The scouting browser context could not be closed", () => ctx.close());
        }
      });
    }
  });
});

const SURFACE_TIMEOUT = 15_000;
const DASHBOARD = "/lt/dashboard";
const COMPANY = "/lt/dashboard/company";
const EDUCATION = "/lt/dashboard/company/education";

type SurfaceSlot = "worker" | "worker2" | "owner" | "agency";

async function openReadOnlyContext(browser: Browser, baseURL: string | undefined, slot: SurfaceSlot): Promise<BrowserContext> {
  if (baseURL !== PRODUCTION_ORIGIN) throw new Error("The new role surface checks require the canonical production origin");
  if (!existsSync(state(slot))) throw new Error("QA fixture blocked: the expected synthetic session is missing");
  const context = await scoutingCheck("The read-only QA context could not be opened", () =>
    browser.newContext({ baseURL, storageState: state(slot), locale: "lt-LT", serviceWorkers: "block" }),
  );
  try {
    await context.route("**/*", (route) =>
      /^(GET|HEAD|OPTIONS)$/.test(route.request().method()) ? route.continue() : route.abort("blockedbyclient"),
    );
    return context;
  } catch {
    await context.close();
    throw new Error("The read-only QA network guard could not be set");
  }
}

const readOnlyTest = test.extend<{ slot: SurfaceSlot; surface: Page; secondWorker: () => Promise<Page> }>({
  slot: ["worker", { option: true }],
  trace: "off",
  screenshot: "off",
  video: "off",
  surface: async ({ browser, baseURL, slot }, provide, info) => {
    info.setTimeout(60_000);
    const context = await openReadOnlyContext(browser, baseURL, slot);
    try {
      await provide(await scoutingCheck("The read-only QA page could not be opened", () => context.newPage()));
    } finally {
      await scoutingCheck("The read-only QA context could not be closed", () => context.close());
    }
  },
  secondWorker: async ({ browser, baseURL }, provide) => {
    let context: BrowserContext | undefined;
    try {
      await provide(async () => {
        const second = context ??= await openReadOnlyContext(browser, baseURL, "worker2");
        return scoutingCheck("The second worker's QA page could not be opened", () => second.newPage());
      });
    } finally {
      const opened = context;
      if (opened) await scoutingCheck("The second worker's QA context could not be closed", () => opened.close());
    }
  },
});

async function visible(locator: Locator, message: string): Promise<void> {
  await scoutingCheck(message, () => locator.waitFor({ state: "visible", timeout: SURFACE_TIMEOUT }));
}

async function openSignedInRoute(page: Page, path: string): Promise<void> {
  const response = await page.goto(path, { waitUntil: "domcontentloaded", timeout: SURFACE_TIMEOUT }).catch((error: unknown) => {
    if (error instanceof Error && error.name === "TimeoutError") throw new Error("The signed-in route timed out");
    throw new Error("The signed-in route returned no HTTP response");
  });
  const wanted = new URL(path, PRODUCTION_ORIGIN);
  const opened = new URL(page.url());
  if (opened.origin === wanted.origin && /\/auth\/(?:login|sign-?in)\/?$/.test(opened.pathname)) {
    throw new Error("The signed-in route redirected to sign-in");
  }
  if (!response) throw new Error("The signed-in route returned no HTTP response");
  if (!response.ok()) throw new Error("The signed-in route returned HTTP " + response.status());
  if (opened.origin !== wanted.origin || opened.pathname !== wanted.pathname) throw new Error("The signed-in route opened the wrong destination");
}

async function openSurface(page: Page, path: string, marker: string): Promise<void> {
  await openSignedInRoute(page, path);
  await visible(page.getByTestId(marker).first(), "The expected signed-in surface was not visible");
}

// The saved workspace can be an organization even for a worker. These checks
// are read-only: never switch it, and never retry a broken personal dashboard
// with a different account. Only an explicit organization may use the spare.
async function hasPersonalHome(page: Page): Promise<boolean> {
  await openSignedInRoute(page, DASHBOARD);
  const today = page.getByTestId("today-screen");
  const organization = page.getByTestId("workspace-chip").locator("button[data-relationship]:visible");
  const profileError = page.getByTestId("dashboard-profile-read-failed");
  const ready = today.or(organization).or(profileError).filter({ visible: true }).first();
  const shown = await ready.waitFor({ state: "visible", timeout: SURFACE_TIMEOUT }).then(() => true, () => false);
  const state = await scoutingCheck("The personal dashboard state could not be read", async () => {
    if (await profileError.isVisible()) return "profile";
    if (await today.isVisible()) return "today";
    if (await page.getByTestId("today-screen-pending").isVisible()) return "pending";
    if (shown && await organization.first().isVisible()) return "organization";
    if (await page.locator('[data-testid="conversation-thread"]:visible:not([data-opening])').first().isVisible()) return "conversation";
    return "missing";
  });
  if (state === "profile") throw new Error("The dashboard could not read the profile");
  if (state === "pending") throw new Error("The personal dashboard remained pending");
  if (state === "conversation") throw new Error("The conversation was not at its opening");
  if (state === "missing") throw new Error("The personal dashboard did not show Today");
  return state === "today";
}

async function openPersonalHome(surface: Page, secondWorker: () => Promise<Page>): Promise<Page> {
  if (await hasPersonalHome(surface)) return surface;
  const spare = await secondWorker();
  if (!(await hasPersonalHome(spare))) throw new Error("QA fixture blocked: neither worker is in a personal workspace");
  return spare;
}

async function follow(page: Page, link: Locator, path: string, marker: Locator, matches?: (url: URL) => boolean): Promise<void> {
  await scoutingCheck("The read-only link did not open its expected destination", async () => {
    const address = new URL((await link.getAttribute("href", { timeout: SURFACE_TIMEOUT })) ?? "", PRODUCTION_ORIGIN);
    const isDestination = (url: URL) =>
      url.origin === PRODUCTION_ORIGIN && url.pathname === path && (matches?.(url) ?? true);
    if (!isDestination(address)) throw new Error();
    await link.click({ timeout: SURFACE_TIMEOUT });
    await page.waitForURL(isDestination, { waitUntil: "domcontentloaded", timeout: SURFACE_TIMEOUT });
  });
  await visible(marker, "The linked destination did not show the expected content");
}

/**
 * A NAMED OPPORTUNITY ON THE HOME OPENS IN THE WORKSPACE (#4141, FN-12.1).
 *
 * Inside World State a home row is a button that selects its entity — a
 * platform need as the worker's `job`, an imported ad as its `vacancy` — and
 * the Context Panel shows it with the address unchanged; without World State it
 * is still the board link. The panel reads the entity through one server action
 * (`loadEntityContext`, which by contract never writes), and a server action is
 * a POST, which the read-only network guard refuses. This lets exactly that
 * read through and nothing else: a POST carrying a `next-action` header whose
 * whole body is one entity reference `[{"type":"job"|"vacancy","id":<uuid>}]`
 * — for the given entity when the walk knows it. The interest action's body is
 * `[locale, requestId, …]`, so it still falls through to the guard and is
 * aborted. A page route takes precedence over the context's guard; everything
 * else falls back to it unchanged.
 */
const ENTITY_READ_BODY = /^\[\{"type":"(job|vacancy)","id":"([a-f0-9-]{36})"\}\]$/i;

type EntityReadRef = { type: "job" | "vacancy"; id: string };

/** The entity reference a request reads, when it is exactly the panel's
 *  entity read (and of `only`, when given); otherwise null. */
function entityRead(request: Request, only?: EntityReadRef): EntityReadRef | null {
  if (request.method() !== "POST" || !request.headers()["next-action"]) return null;
  const read = ENTITY_READ_BODY.exec(request.postData() ?? "");
  if (!read) return null;
  const ref = { type: read[1].toLowerCase() as EntityReadRef["type"], id: read[2].toLowerCase() };
  if (only && (ref.type !== only.type || ref.id !== only.id.toLowerCase())) return null;
  return ref;
}

async function allowEntityRead(page: Page, only?: EntityReadRef): Promise<EntityReadRef[]> {
  const seen: EntityReadRef[] = [];
  await page.route("**/*", async (route) => {
    const ref = entityRead(route.request(), only);
    if (ref) {
      seen.push(ref);
      await route.continue();
      return;
    }
    await route.fallback();
  });
  return seen;
}

/** The first line a row shows: its heading (a need's role or company, an
 *  advertisement's title). */
async function rowHeading(opener: Locator): Promise<string> {
  const text = await opener.innerText({ timeout: SURFACE_TIMEOUT });
  return (text.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).find(Boolean) ?? "");
}

/** Opens one named home row and proves what it opened. A link must lead to the
 *  board (to the exact `#opp-<id>` card when `request` is known); a button must
 *  leave the address as it was, mark itself selected and bring the Context
 *  Panel into entity mode with a settled read of that entity. Returns the panel
 *  when the row opened there, `null` when it followed a link. */
async function openNamedRow(page: Page, row: Locator, opener: Locator, request?: string): Promise<Locator | null> {
  const tag = await scoutingCheck("A named opportunity did not offer an opener", () =>
    opener.evaluate((element) => element.tagName.toLowerCase(), undefined, { timeout: SURFACE_TIMEOUT }),
  );
  if (tag === "a") {
    if (request) {
      await follow(page, opener, DASHBOARD + "/opportunities", page.locator("#opp-" + request),
        (url) => url.searchParams.get("view") === "all" && url.hash === "#opp-" + request);
    } else {
      await follow(page, opener, DASHBOARD + "/opportunities", page.getByRole("main"));
    }
    return null;
  }
  if (tag !== "button") throw new Error("A named opportunity did not offer a link or a button");
  const before = page.url();
  const only: EntityReadRef | undefined = request ? { type: "job", id: request } : undefined;
  const seen = await allowEntityRead(page, only);
  // Settled means THIS read answered: the panel's first frame in entity mode
  // can still carry the previous state (no "Reading…" yet, an earlier reason),
  // so "no loading line" alone would pass before the read even started.
  const answered = page
    .waitForResponse((response) => entityRead(response.request(), only) !== null, { timeout: SURFACE_TIMEOUT })
    .then((response) => response.body())
    .then(() => true, () => false);
  const panel = page.getByTestId("context-panel");
  await scoutingCheck("The named opportunity did not open in the Context Panel", async () => {
    await opener.click({ timeout: SURFACE_TIMEOUT });
    await expect(opener).toHaveAttribute("aria-pressed", "true", { timeout: SURFACE_TIMEOUT });
    await expect(panel).toHaveAttribute("data-panel-mode", "entity", { timeout: SURFACE_TIMEOUT });
    await contextPanel(page, "open");
    if (!(await answered)) throw new Error();
    await expect(panel.getByTestId("context-panel-loading")).toHaveCount(0, { timeout: SURFACE_TIMEOUT });
  });
  if (await panel.getByTestId("context-panel-unavailable").isVisible()) throw new Error("The Context Panel could not read the named opportunity");
  if (page.url() !== before) throw new Error("Opening a named opportunity in the workspace changed the address");
  const opened = new Set(seen.map((ref) => ref.type + ":" + ref.id));
  if (opened.size !== 1 || (only && !opened.has(only.type + ":" + only.id.toLowerCase()))) {
    throw new Error("The Context Panel did not read exactly the named opportunity");
  }
  // The panel and the row name the same thing. A need is headed by its
  // company (or its role), which the row shows as heading or subline; an
  // advertisement by its title, which may be a stored rendering whose
  // original the panel lists — so either the row carries the panel's title or
  // the panel carries the row's heading.
  await scoutingCheck("The Context Panel did not show the named opportunity", async () => {
    const title = ((await panel.locator("h2").first().textContent({ timeout: SURFACE_TIMEOUT })) ?? "").replace(/\s+/g, " ").trim();
    const named = (await row.innerText({ timeout: SURFACE_TIMEOUT })).replace(/\s+/g, " ");
    const heading = await rowHeading(opener);
    const shown = (await panel.innerText({ timeout: SURFACE_TIMEOUT })).replace(/\s+/g, " ");
    if (!(title && named.includes(title)) && !(heading && shown.includes(heading))) throw new Error();
  });
  return panel;
}

async function requireCurrentWorkspace(page: Page, workspace: RegExp): Promise<void> {
  await openSurface(page, DASHBOARD, "workspace-chip");
  const currentTitle = await scoutingCheck("The current QA workspace could not be read", () =>
    page.getByTestId("workspace-chip").evaluate((chip) =>
      chip.querySelector("button")?.title ?? chip.getAttribute("title")?.split(": ").at(-1) ?? null),
  );
  test.skip(!currentTitle || !workspace.test(currentTitle), "NOT VERIFIED: the required synthetic workspace is not active");
}

readOnlyTest.describe("institution and company surfaces", () => {
  readOnlyTest.use({ slot: "owner" });

  readOnlyTest("#4081 institution searches and picks a named recognition requirement", async ({ surface: page }) => {
    await requireCurrentWorkspace(page, /^QA-SYNTHETIC Beta(?: \(testinis subjektas\))?$/);
    await openSurface(page, EDUCATION, "company-education");
    const link = page.locator('a[href*="/dashboard/company/education?"][href*="view=recognition"]');
    await follow(page, link, EDUCATION, page.getByTestId("education-back"), (url) => url.searchParams.get("view") === "recognition");
    const form = page.getByTestId("record-recognition");
    test.skip(!(await form.isVisible()), "NOT VERIFIED: the institution has no available recognition form or existing learner");
    const kind = form.getByTestId("recognition-requirement-kind");
    const search = form.getByTestId("recognition-requirement-search");
    const choices = form.getByTestId("recognition-requirement-key").locator('option[value]:not([value=""])');
    await scoutingCheck("The recognition catalogue did not filter and restore named profession choices", async () => {
      await kind.selectOption("profession", { timeout: SURFACE_TIMEOUT });
      await search.fill("zz-qa-no-such-requirement-4081", { timeout: SURFACE_TIMEOUT });
      await form.getByTestId("recognition-requirement-no-match").waitFor({ state: "visible", timeout: SURFACE_TIMEOUT });
      if (await choices.count()) throw new Error();
      await search.clear({ timeout: SURFACE_TIMEOUT });
      const named = await choices.first().evaluate((element: HTMLOptionElement) => ({
        index: element.index,
        localized: Boolean(element.label.trim()) && element.label !== element.value,
      }), undefined, { timeout: SURFACE_TIMEOUT });
      if (!named.localized) throw new Error();
      await form.getByTestId("recognition-requirement-key").selectOption({ index: named.index }, { timeout: SURFACE_TIMEOUT });
    });
  });

  readOnlyTest("#4082 company market shows healthy order and partner entry points", async ({ surface: page }) => {
    await requireCurrentWorkspace(page, /^QA-SYNTHETIC (?:Alfa|Beta)(?: \(testinis subjektas\))?$/);
    await openSurface(page, COMPANY, "company-market-for-you");
    const market = page.getByTestId("company-market-for-you");
    await visible(market.getByTestId("company-market-orders-summary"), "The company order market did not show a readable summary");
    await visible(market.getByTestId("company-market-partners-summary"), "The company partner market did not show a readable summary");
    await visible(market.getByTestId("company-market-partners-all"), "The company partner market did not have a service request link");
    await follow(page, market.getByTestId("company-market-orders-all"), DASHBOARD + "/services", page.getByTestId("services-page"));
  });

  readOnlyTest("#4090 a synthetic need shows positive pipeline counts and opens the next step", async ({ surface: page }) => {
    await requireCurrentWorkspace(page, /^QA-SYNTHETIC (?:Alfa|Beta)(?: \(testinis subjektas\))?$/);
    await openSurface(page, COMPANY + "/needs", "demand-requests-readback");
    if (await page.getByTestId("demand-readback-progress-unreadable").isVisible()) {
      throw new Error("The existing need pipeline could not be read");
    }
    const progress = page.getByTestId("demand-readback-progress");
    const row = page.getByTestId("demand-readback-row").filter({ hasText: /QA-SYNTHETIC/, has: progress }).first();
    test.skip(await row.count() === 0, "NOT VERIFIED: no synthetic need has visible pipeline facts");
    const folded = page.getByTestId("demand-readback-rest");
    if (!(await row.isVisible()) && await folded.isVisible()) {
      await scoutingCheck("The remaining needs could not be expanded", () =>
        folded.locator("summary").click({ timeout: SURFACE_TIMEOUT }),
      );
    }
    const chip = row.getByTestId("demand-readback-progress").getByRole("link").first();
    const [stage, need] = await scoutingCheck("The need progress chip did not identify its positive count or source need", async () => {
      const selectedStage = await chip.getAttribute("data-testid", { timeout: SURFACE_TIMEOUT });
      const stageCount = Number(await chip.getAttribute("data-count", { timeout: SURFACE_TIMEOUT }));
      const source = new URL(await row.getByTestId("demand-readback-scout-link").getAttribute("href", { timeout: SURFACE_TIMEOUT }) ?? "", PRODUCTION_ORIGIN);
      const request = source.searchParams.get("request");
      if (!Number.isSafeInteger(stageCount) || stageCount <= 0 || !request) throw new Error();
      return [selectedStage, request] as const;
    });
    if (stage === "demand-readback-progress-agreed") {
      await follow(page, chip, DASHBOARD + "/projects", page.getByTestId("company-context"));
    } else if (stage === "demand-readback-progress-awaiting") {
      await follow(page, chip, DASHBOARD + "/bookings", page.getByTestId("bookings-page"));
    } else if (stage === "demand-readback-progress-reviewing" || stage === "demand-readback-progress-declined") {
      await follow(page, chip, SCOUTING, page.getByTestId("scouting-privacy-note"),
        (url) => url.searchParams.get("request") === need);
    } else {
      throw new Error("The need progress chip had an unknown stage");
    }
  });

  readOnlyTest("#4086 an existing synthetic need offers a prepared shortlist before save", async ({ surface: page }) => {
    await requireCurrentWorkspace(page, /^QA-SYNTHETIC (?:Alfa|Beta)(?: \(testinis subjektas\))?$/);
    await openSurface(page, SCOUTING, "scouting-privacy-note");
    const needs = page.getByRole("main").locator('nav a[href*="/dashboard/company/scouting?request="]')
      .filter({ hasText: /QA-SYNTHETIC/, visible: true });
    const panel = page.getByTestId("prepared-shortlist");
    const limit = Math.min(await needs.count(), 3);
    test.skip(limit === 0, "NOT VERIFIED: no visible synthetic need in the active scouting workspace");
    for (let index = 0; index < limit; index += 1) {
      const need = needs.nth(index);
      if ((await need.getAttribute("aria-current")) !== "page") {
        await follow(page, need, SCOUTING, page.getByTestId("scouting-privacy-note"), (url) => Boolean(url.searchParams.get("request")));
      }
      if (await panel.isVisible()) break;
    }
    test.skip(!(await panel.isVisible()), "NOT VERIFIED: none of the sampled synthetic needs yielded an eligible prepared shortlist");
    await visible(panel.getByTestId("prepared-shortlist-rows").getByRole("listitem").first(), "The prepared shortlist had no candidate row");
    await scoutingCheck("The prepared shortlist did not offer an enabled save control", () =>
      expect(panel.getByTestId("prepared-shortlist-confirm")).toBeEnabled({ timeout: SURFACE_TIMEOUT }),
    );
  });
});

readOnlyTest.describe("agency surface", () => {
  readOnlyTest.use({ slot: "agency" });

  readOnlyTest("#4084 agency home shows needs, pipeline and earnings with a working map link", async ({ surface: page }) => {
    await requireCurrentWorkspace(page, /^QA-SYNTHETIC Agentūra$/);
    const card = page.getByTestId("agency-business");
    for (const section of ["next", "needs", "pipeline", "earnings"]) {
      const block = card.getByTestId("agency-business-" + section);
      await visible(block, "The agency business home is missing its " + section + " section");
      if (await block.getByRole("status").isVisible()) throw new Error("The agency business home could not read " + section);
    }
    await follow(page, card.getByTestId("agency-business-needs-map"), DASHBOARD + "/market-map", page.getByTestId("market-map-page-header"));
  });
});

readOnlyTest.describe("worker surfaces", () => {
  // A direct visit to /planning cannot catch a calendar missing from navigation.
  // Use the catalogue-backed entry actually offered on this screen (FN-13.13).
  readOnlyTest("the worker can open the calendar from the signed-in navigation", async ({ surface: page }) => {
    await openSurface(page, DASHBOARD + "/activity", "activity-centre-page");
    const menu = page.getByTestId("header-nav-sheet-trigger");
    const directory = page.getByTestId("header-nav-directory");
    const compact = await menu.isVisible();
    if (compact) {
      await follow(page, menu, DASHBOARD, directory, (url) => url.search === "?category=menu");
    }
    const calendar = compact
      ? directory.getByTestId("header-area-planning")
      : page.getByTestId("header-core-nav-planning");
    await visible(calendar, "The signed-in navigation did not offer the calendar");
    const views = page.getByTestId("planning-views");
    await follow(page, calendar, DASHBOARD + "/planning", views);
    await visible(views.locator('a[aria-current="true"]'), "The calendar did not show a selected view");
  });

  readOnlyTest("#4083 worker home shows named opportunities, matching skills and the next skill", async ({ surface, secondWorker }) => {
    const page = await openPersonalHome(surface, secondWorker);
    const focus = page.getByTestId("home-opportunity-focus");
    const named = focus.getByTestId("home-opportunity-named");
    const strengths = focus.getByTestId("home-opportunity-strengths");
    const unlock = focus.getByTestId("home-opportunity-unlock");
    const available = await focus.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
    test.skip(!available, "NOT VERIFIED: the synthetic worker has no rendered opportunity focus");
    test.skip(!(await named.isVisible()) || !(await strengths.isVisible()) || !(await unlock.isVisible()),
      "NOT VERIFIED: the synthetic opportunities do not exhibit names, matching skills and a next skill together");
    // A row is the board link on its own and, inside the workspace (#4141),
    // a button that opens its entity in the Context Panel: either opens it.
    const row = named.getByRole("listitem").first();
    const opener = row.locator('[data-testid^="home-opportunity-row-"]').first();
    await visible(opener, "A named opportunity did not offer an opener");
    const panel = await openNamedRow(page, row, opener);
    // Back to the home's own state before the next step: the panel steps
    // aside, or the walk returns from the board.
    if (panel) {
      await scoutingCheck("The Context Panel did not close", async () => {
        await panel.getByTestId("context-panel-close").click({ timeout: SURFACE_TIMEOUT });
        await expect(opener).toHaveAttribute("aria-pressed", "false", { timeout: SURFACE_TIMEOUT });
        await contextPanel(page, "closed");
      });
    } else {
      await openSurface(page, DASHBOARD, "today-screen");
    }
    await follow(page, unlock.getByTestId("home-opportunity-unlock-profile"), DASHBOARD + "/profile",
      page.locator("details#capabilities[open]"), (url) => url.searchParams.get("tab") === "skills" && url.hash === "#capabilities");
  });

  readOnlyTest("#4089 a named platform opportunity offers the canonical interest control on home", async ({ surface, secondWorker }) => {
    const page = await openPersonalHome(surface, secondWorker);
    const named = page.getByTestId("home-opportunity-named");
    const match = named.getByTestId("home-opportunity-row-match").first();
    const hasMatch = await match.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
    test.skip(!hasMatch, "NOT VERIFIED: the synthetic worker has no named platform match");
    const interest = page.getByTestId("home-opportunity-interest");
    const express = page.getByTestId("interest-express");
    const row = named.getByRole("listitem").filter({ has: interest.filter({ has: express }) }).first();
    test.skip(!(await row.isVisible()), "NOT VERIFIED: no named platform match offers a new interest signal");
    // The row's canonical interest control names its exact platform need:
    // `interest-<request id>` (worker-interest-button.tsx). The row opener is
    // a link on its own and a Context Panel button inside the workspace
    // (#4141), so the identity is read from the control, not from an href.
    const opener = row.getByTestId("home-opportunity-row-match");
    const request = await scoutingCheck("The named match did not identify its exact platform opportunity", async () => {
      const ids = await row.getByTestId("home-opportunity-interest").locator('[data-testid^="interest-"]').evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-testid")?.slice("interest-".length) ?? "")
          .filter((id) => /^[a-f0-9-]{36}$/i.test(id)),
      );
      if (ids.length !== 1) throw new Error();
      return ids[0];
    });
    const onHome = row.getByTestId("interest-" + request);
    await visible(onHome.getByTestId("interest-identity-consent"), "The home interest control did not disclose what the employer sees");
    await visible(onHome.getByTestId("interest-internal-note"), "The home interest control did not explain the signal");
    // A trial click checks actionability without firing the interest action.
    await scoutingCheck("The home interest control was not actionable", () =>
      onHome.getByTestId("interest-express").click({ trial: true, timeout: SURFACE_TIMEOUT }),
    );
    // Opening the row shows that same need: the board card `#opp-<id>` via the
    // link, or the panel's own canonical control for the same request.
    const panel = await openNamedRow(page, row, opener, request);
    if (panel) await visible(panel.getByTestId("interest-" + request), "The Context Panel did not show the same platform opportunity");
  });

  readOnlyTest("#4085 Living CV opens the market map from the profession's market reach", async ({ surface: page }) => {
    await openSurface(page, "/lt/cv", "cv-back-link");
    const reach = page.getByTestId("cv-market-reach");
    const available = await reach.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
    test.skip(!available, "NOT VERIFIED: the synthetic CV has no readable profession market reach");
    await visible(reach.getByTestId("cv-market-reach-summary").or(reach.getByTestId("cv-market-reach-none")), "The CV market reach did not explain its job count");
    await follow(page, reach.getByTestId("cv-market-reach-map"), DASHBOARD + "/market-map", page.getByTestId("market-map-page-header"));
  });

  readOnlyTest("#4087 the next skill opens its named learning group on the profile", async ({ surface, secondWorker }) => {
    async function findGroup(page: Page) {
      const unlock = page.getByTestId("home-opportunity-unlock");
      const available = await unlock.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
      if (!available) return null;
      const learning = unlock.getByTestId("home-skill-learning");
      await visible(learning, "The next-skill area did not show a learning state");
      if (await learning.getByTestId("home-skill-learning-unknown").isVisible()) throw new Error("The next-skill learning groups could not be read");
      if (await learning.getByTestId("home-skill-learning-none").isVisible()) return null;
      return learning.getByTestId("home-skill-learning-group").first();
    }
    let page = await openPersonalHome(surface, secondWorker);
    let group = await findGroup(page);
    if (!group && page === surface) {
      page = await secondWorker();
      if (await hasPersonalHome(page)) group = await findGroup(page);
    }
    test.skip(group === null, "NOT VERIFIED: neither synthetic worker has an open group for a next skill");
    if (!group) return;
    const cohort = await scoutingCheck("The learning group did not identify its cohort", () =>
      group.getAttribute("data-cohort", { timeout: SURFACE_TIMEOUT }),
    );
    if (!cohort || !/^[a-f0-9-]{36}$/i.test(cohort)) throw new Error("The learning group has an invalid cohort reference");
    await follow(page, group, DASHBOARD + "/profile", page.getByTestId("learner-cohort-" + cohort),
      (url) => url.searchParams.get("joinCohort") === cohort && url.hash === "#learner-cohort-" + cohort);
  });

  readOnlyTest("#4088 Start here offers the next step for a worker's current onboarding state", async ({ surface, secondWorker }) => {
    let page = await openPersonalHome(surface, secondWorker);
    let start = page.getByTestId("home-start");
    if (page === surface && !(await start.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false))) {
      page = await secondWorker();
      test.skip(!(await hasPersonalHome(page)), "NOT VERIFIED: no Start here on the first worker and the second is in an organization");
      start = page.getByTestId("home-start");
    }
    const available = await start.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false);
    test.skip(!available, "NOT VERIFIED: neither standard synthetic worker has a Start here block");
    if (await start.getByTestId("home-start-pick-form").isVisible()) {
      await scoutingCheck("The profession picker did not enable the next step after an unsaved choice", async () => {
        const picker = start.getByTestId("home-start-pick-select");
        const submit = start.getByTestId("home-start-pick-submit");
        await expect(submit).toBeDisabled({ timeout: SURFACE_TIMEOUT });
        await picker.selectOption({ index: 1 }, { timeout: SURFACE_TIMEOUT });
        await expect(submit).toBeEnabled({ timeout: SURFACE_TIMEOUT });
      });
      return;
    }
    await visible(start.getByTestId("home-start-jobs"), "Start here did not show the chosen profession's job count");
    await visible(start.getByTestId("home-start-source"), "Start here did not identify the source of the market counts");
    await follow(page, start.getByTestId("home-start-change-trade"), DASHBOARD + "/profile",
      page.getByTestId("profile-edit-disclosure"), (url) => url.hash === "#profile-edit");
  });
});

readOnlyTest.describe("learner surface", () => {
  readOnlyTest.use({ slot: "worker2" });

  readOnlyTest("#4081 the learner opens their Living CV from a current recognition", async ({ surface: page }) => {
    await openSurface(page, DASHBOARD + "/documents", "own-recognitions");
    const recognitions = page.getByTestId("own-recognitions");
    if (await recognitions.getByTestId("own-recognitions-unavailable").isVisible()) throw new Error("The learner's recognitions could not be read");
    const next = recognitions.getByTestId("own-recognitions-cv-link");
    test.skip(!(await next.isVisible()), "NOT VERIFIED: the synthetic learner has no current skill or profession recognition");
    await visible(recognitions.getByTestId("own-recognitions-list").getByRole("listitem").first(), "The learner's recognition list had no row");
    await follow(page, next, "/lt/cv", page.locator("#cv-recognitions"),
      (url) => url.searchParams.get("tab") === "reviews" && url.hash === "#cv-recognitions");
  });
});
