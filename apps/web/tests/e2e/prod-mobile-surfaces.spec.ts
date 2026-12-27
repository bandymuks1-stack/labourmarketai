import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, type Browser, type BrowserContext, type Page, type Request, type Response } from "./prod-walk";

/**
 * PRODUCTION — THE DAILY SURFACES AT PHONE WIDTH (owner programme 2026-10-12
 * §5.4: "good use on a 390 px screen"). READ-ONLY: nothing is written.
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=mobile-surfaces)
 * with the synthetic cast. For each surface: it opens, its own landmark is
 * visible, and the page is never wider than the phone (no sideways scroll).
 */
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1" && ["owner", "worker"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 180_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

const PHONE = { width: 390, height: 844 };
const ALFA = "QA-SYNTHETIC Alfa";

async function phone(browser: Browser, slot: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({
    storageState: state(slot),
    locale: "lt-LT",
    viewport: PHONE,
    isMobile: true,
    hasTouch: true,
  });
  return { page: await ctx.newPage(), close: () => ctx.close() };
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
}

/** Playwright's Chromium has no back/forward cache, so a history step reloads
 *  the page. `toHaveURL` also waits for `load`, which a full home reload may not
 *  reach in 5 s. The contract is where the browser lands; focus checks follow. */
async function expectReturnedTo(page: Page, where: (url: URL) => boolean): Promise<void> {
  await page.waitForURL(where, { waitUntil: "commit", timeout: 15_000 });
}

/** After `goBack({ waitUntil: "commit" })` the server HTML shows before React
 *  hydrates it. A history-aware Back is a plain link to its fallback until
 *  then, so the walk taps it only once React owns it, as a person would. */
async function expectHydrated(page: Page, testId: string): Promise<void> {
  const target = page.getByTestId(testId);
  await expect.poll(() => target.evaluate(el => Object.keys(el).some(key => key.startsWith("__reactProps")))).toBe(true);
}

/** The page fits the phone: no element pushes the document wider than the viewport. */
async function expectNoSidewaysScroll(page: Page, where: string): Promise<void> {
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  console.info(`[mobile] ${where}: scrollWidth=${scroll} innerWidth=${inner}`);
  expect(scroll, `${where} is wider than a 390 px phone`).toBeLessThanOrEqual(inner + 1);
}

/**
 * Every box stays inside the phone — measured per element, not per page.
 * `html, body { overflow-x: hidden }` CLIPS an over-wide card instead of
 * letting the page scroll, so `expectNoSidewaysScroll` cannot see it (#2751).
 * Same rule as `mobile-layout-reach.spec.ts`: nothing outside a deliberate
 * horizontal scroller may end past the viewport's right edge.
 */
async function expectReachable(page: Page, where: string): Promise<void> {
  const offenders = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if (o === "auto" || o === "scroll") return true;
      }
      return false;
    };
    const found: { el: Element; line: string }[] = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.right <= vw + 1) continue;
      const cs = getComputedStyle(el);
      if (cs.position === "fixed" || cs.visibility === "hidden") continue;
      if (el.closest("[hidden]")) continue;
      if (inScroller(el)) continue;
      if (found.some((f) => f.el.contains(el))) continue;
      const id = el.getAttribute("data-testid");
      found.push({ el, line: `<${el.tagName.toLowerCase()}${id ? ` data-testid=${id}` : ""}> right=${Math.round(r.right)}` });
      if (found.length >= 8) break;
    }
    return found.map((f) => f.line);
  });
  console.info(`[mobile] ${where}: boxes past the 390 px edge = ${offenders.length}${offenders.length ? ` — ${offenders.join("; ")}` : ""}`);
  expect(offenders, `${where}: boxes past the 390 px edge (clipped, unreachable)`).toEqual([]);
}

/** Records React hydration errors (#418/#423/#425) from the first script on. */
async function watchHydration(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    const w = window as unknown as { __hydrationErrors: string[] };
    w.__hydrationErrors = [];
    const Orig = window.Error;
    function Wrapped(this: unknown, ...args: unknown[]) {
      const e = new Orig(...(args as [string?]));
      const m = String(args[0] ?? "");
      if (/#418|#423|#425|[Hh]ydrat/.test(m)) w.__hydrationErrors.push(m.slice(0, 160));
      return e;
    }
    Wrapped.prototype = Orig.prototype;
    Object.setPrototypeOf(Wrapped, Orig);
    (window as unknown as { Error: unknown }).Error = Wrapped;
  });
}

/** The server HTML was claimed once: no hydration error, no orphaned `S:n` copy. */
async function hydrationState(page: Page): Promise<{ errors: string[]; holders: number }> {
  await page.waitForTimeout(1500);
  return page.evaluate(() => ({
    errors: (window as unknown as { __hydrationErrors?: string[] }).__hydrationErrors ?? [],
    holders: document.querySelectorAll("[hidden][id^='S:']").length,
  }));
}

/** `loads` cold loads of each path, each in a fresh phone context. */
async function coldLoads(browser: Browser, paths: readonly string[], loads: number, slot?: string): Promise<string[]> {
  const failures: string[] = [];
  for (const path of paths) {
    let bad = 0;
    for (let i = 0; i < loads; i++) {
      const ctx = await browser.newContext({
        ...(slot ? { storageState: state(slot) } : {}),
        locale: "lt-LT",
        viewport: PHONE,
        isMobile: true,
        hasTouch: true,
      });
      await watchHydration(ctx);
      const page = await ctx.newPage();
      await page.goto(path);
      await settle(page);
      const s = await hydrationState(page);
      if (s.errors.length || s.holders) {
        bad++;
        failures.push(`${path} load ${i + 1}: errors=${s.errors.length} holders=${s.holders} ${s.errors[0] ?? ""}`);
      }
      await ctx.close();
    }
    console.info(`[hydration] ${slot ?? "public"} ${path}: ${bad}/${loads} loads failed`);
  }
  return failures;
}

async function workspace(page: Page, orgName: string): Promise<void> {
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if ((await chip.innerText()).includes(orgName)) return;
  await chip.getByRole("button").first().click();
  await page.getByTestId("workspace-chip-menu").locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first().click();
  await expect(chip).toContainText(orgName, { timeout: 30_000 });
}

test("M-1. manager on a phone: company home, planning and the review queue fit and answer", async ({ browser }) => {
  const { page, close } = await phone(browser, "owner");
  await page.goto("/lt/dashboard");
  await settle(page);
  await workspace(page, ALFA);
  for (const [path, landmark] of [
    ["/lt/dashboard/company", "company-dashboard"],
    ["/lt/dashboard/company/planning", "workforce-planning-page"],
    ["/lt/dashboard/inbox", "inbox-summary"],
  ] as const) {
    await page.goto(path);
    await settle(page);
    await expect(page.getByTestId(landmark).first(), `${path} shows ${landmark}`).toBeVisible({ timeout: 30_000 });
    await expectNoSidewaysScroll(page, path);
  }
  // The home answers "what needs me" or says it could not read — never silence.
  await page.goto("/lt/dashboard/company");
  await settle(page);
  const strip = page.getByTestId("company-decisions-strip");
  const unread = page.getByTestId("company-decisions-unread");
  console.info(`[mobile] decisions strip: ${(await strip.count()) > 0 ? (await strip.innerText()).replace(/\s+/g, " ").slice(0, 200) : "none pending"}; unread: ${await unread.count()}`);
  await close();
});

test("M-2. worker on a phone: the chat composer and the journal fit and are usable", async ({ browser }) => {
  const { page, close } = await phone(browser, "worker");
  await page.goto("/lt/dashboard");
  await settle(page);
  const composer = page.getByTestId("composer-input").first();
  await expect(composer).toBeVisible({ timeout: 30_000 });
  // The composer is on screen at phone height without scrolling past the day.
  const box = await composer.boundingBox();
  expect(box, "composer has a box").not.toBeNull();
  expect(box!.y + box!.height, "composer is within the first screen").toBeLessThanOrEqual(PHONE.height + 1);
  await expectNoSidewaysScroll(page, "/lt/dashboard");
  await page.goto("/lt/dashboard/journal");
  await settle(page);
  await expect(page.getByTestId("journal-quick-record-text")).toBeVisible({ timeout: 30_000 });
  await expectNoSidewaysScroll(page, "/lt/dashboard/journal");
  await page.goto("/lt/dashboard/planning");
  await settle(page);
  await expect(page.getByTestId("planning-page")).toBeVisible({ timeout: 30_000 });
  await expectNoSidewaysScroll(page, "/lt/dashboard/planning");
  await close();
});

// ── #2751 in production: the seven 390 px defects, #418 and the S:n copy ──

test("M-3. worker on a phone: home Today cards and the Living CV tiles stay inside the phone", async ({ browser }) => {
  const { page, close } = await phone(browser, "worker");
  for (const path of ["/lt/dashboard", "/ru/dashboard", "/nl/cv", "/de/cv"]) {
    await page.goto(path);
    await settle(page);
    const text = (await page.evaluate("document.body.innerText.trim().length")) as number;
    expect(text, `${path} rendered nothing`).toBeGreaterThan(200);
    await expectReachable(page, path);
  }
  await close();
});

test("M-4. manager on a phone: hours, project operations, defects and the planning outcome fit", async ({ browser }) => {
  const { page, close } = await phone(browser, "owner");
  await page.goto("/lt/dashboard");
  await settle(page);
  await workspace(page, ALFA);

  // Hours: the screen that went 620 px once a day had an entry. Read-only.
  await page.goto("/lt/dashboard/hours");
  await settle(page);
  console.info(`[mobile] /lt/dashboard/hours entries on screen: ${await page.getByTestId("hours-entry").count()}`);
  await expectReachable(page, "/lt/dashboard/hours");
  const save = page.locator("main").getByTestId("hours-save").first();
  if (await save.isVisible().catch(() => false)) {
    const box = await save.boundingBox();
    expect(box && box.x + box.width, "hours Save is reachable on the phone").toBeLessThanOrEqual(PHONE.width);
  }

  // Project operations: opens on the project, facts form and defects fit.
  await page.goto("/lt/dashboard/projects");
  await settle(page);
  const href = await page
    .locator('main a[href*="/dashboard/projects/"]')
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "").find((h) => /\/projects\/[0-9a-f-]{36}/.test(h)) ?? null);
  expect(href, "the synthetic company has a project").not.toBeNull();
  const id = href!.match(/projects\/([0-9a-f-]{36})/)![1];
  const ops = `/lt/dashboard/projects/${id}/operations`;
  await page.goto(ops);
  await settle(page);
  const context = page.getByTestId("ops-project-context");
  await expect(context, "operations names the project").toBeVisible({ timeout: 30_000 });
  const ctxBox = await context.boundingBox();
  expect(ctxBox!.y, "the project is named above the fold").toBeLessThan(PHONE.height);
  const order = await page.evaluate(() => {
    const ctx = document.querySelector('[data-testid="ops-project-context"]');
    const pulse = document.querySelector('[data-testid="arena-confirm-pulse"]');
    if (!ctx || !pulse) return "no-pulse";
    return ctx.compareDocumentPosition(pulse) & Node.DOCUMENT_POSITION_FOLLOWING ? "project-first" : "pulse-first";
  });
  console.info(`[mobile] ${ops}: order=${order}`);
  expect(["project-first", "no-pulse"], "the project leads, the confirm pulse follows").toContain(order);
  await expectReachable(page, ops);
  // Defect descriptions wrap instead of being cut ("UXV-SY…").
  const cut = await page.getByTestId("defect-description-text").evaluateAll((ps) =>
    ps.filter((p) => p.scrollWidth > p.clientWidth + 1 || getComputedStyle(p).textOverflow === "ellipsis").length,
  );
  console.info(`[mobile] defect descriptions: ${await page.getByTestId("defect-description-text").count()}, cut: ${cut}`);
  expect(cut, "a defect description is cut off").toBe(0);

  // Planning: the outcome notice is brought on screen, not left 3,000 px below.
  await page.goto("/lt/dashboard/company/planning?plan=planned");
  await settle(page);
  const notice = page.getByTestId("work-plan-notice");
  console.info(`[mobile] planning notice present: ${await notice.count()}`);
  if (await notice.count()) await expect(notice.first(), "the planning outcome is on screen").toBeInViewport({ timeout: 10_000 });
  await expectReachable(page, "/lt/dashboard/company/planning");
  await close();
});

test("M-5. hydration claims the server HTML once: no #418, no hidden S:n copy", async ({ browser }) => {
  test.setTimeout(600_000);
  const failures = [
    ...(await coldLoads(browser, ["/lt/jobs", "/ru/jobs", "/nl/jobs", "/de/jobs"], 5)),
    ...(await coldLoads(browser, ["/en/for-workers", "/pl/pricing"], 3)),
    ...(await coldLoads(browser, ["/lt/dashboard", "/lt/dashboard/journal", "/lt/cv"], 2, "worker")),
    ...(await coldLoads(browser, ["/lt/dashboard/hours", "/lt/dashboard/projects", "/lt/dashboard/company/planning", "/lt/dashboard/bookings"], 2, "owner")),
  ];
  expect(failures, `hydration failed:\n${failures.join("\n")}`).toEqual([]);
});

// ── One navigation system (#2775, #2781, #2783/#2787) in production ─────────
// Owner order 2026-10-25: no chaotic horizontal menus, one header, clear
// names, the light 3D area switcher. Measured, not eyeballed: no element in
// the header or the page that SCROLLS SIDEWAYS as a navigation strip, no
// overlapping header controls, the core nav labels visible from 1280 px, and
// the area switcher's cards are real links.
//
// ONE approved exception (owner orders 2026-11-21/22, coordinator decision
// 2026-11-22 item 1, #3613): on a PHONE the organisation doors are one
// horizontal row with the next door peeking. That strip is checked
// positively (one row, next door peeks, 44 px targets, keyboard-reachable
// links, no page-level sideways scroll). Every OTHER sideways strip still
// fails, and the doors strip fails too from 640 px up, where it wraps.
async function navReading(page: Page, where: string): Promise<{ strips: string[]; overlaps: number; labels: string[] }> {
  const r = await page.evaluate(() => {
    const strips = [...document.querySelectorAll("header *, main *")]
      .filter((e) => {
        const cs = getComputedStyle(e);
        const h = e.getBoundingClientRect().height;
        return (cs.overflowX === "auto" || cs.overflowX === "scroll") && e.scrollWidth > e.clientWidth + 1 && h > 0 && h < 120;
      })
      .map((e) => e.getAttribute("data-testid") || e.tagName.toLowerCase())
      .slice(0, 6);
    const header = document.querySelector("header");
    const els = header ? [...header.querySelectorAll("a,button")].filter((e) => e.getBoundingClientRect().width > 0) : [];
    let overlaps = 0;
    for (let i = 0; i < els.length; i++)
      for (let j = i + 1; j < els.length; j++) {
        if (els[i].contains(els[j]) || els[j].contains(els[i])) continue;
        const a = els[i].getBoundingClientRect();
        const b = els[j].getBoundingClientRect();
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps++;
      }
    const labels = header
      ? [...header.querySelectorAll("nav a")].filter((a) => a.getBoundingClientRect().width > 0).map((a) => (a as HTMLElement).innerText.trim()).filter(Boolean)
      : [];
    return { strips, overlaps, labels };
  });
  console.info(`[nav] ${where}: strips=${JSON.stringify(r.strips)} overlaps=${r.overlaps} labels=${JSON.stringify(r.labels)}`);
  return r;
}

async function verifyOrganizationDirectory(page: Page, path: string) {
  const entry = page.getByTestId("organization-areas-link");
  await entry.click();
  const directory = page.getByTestId("organization-door-directory");
  await expect(directory).toBeVisible();
  const cards = directory.locator("a[data-rail-card]");
  expect(await cards.count()).toBeGreaterThan(1);
  const complete = await cards.evaluateAll(links => links.every(link => {
    const box = link.getBoundingClientRect();
    return link.hasAttribute("href") && link.tabIndex >= 0 && box.width >= 44 && box.height >= 44 &&
      box.left >= -1 && box.right <= document.documentElement.clientWidth + 1 &&
      link.scrollWidth <= link.clientWidth + 1;
  }));
  expect(complete, "all organization destinations are fully visible keyboard and touch targets").toBe(true);
  await expectNoSidewaysScroll(page, "organization directory");
  const calendar = directory.locator('[data-card-id="calendar"]');
  await calendar.click();
  await expect(page.getByTestId("planning-page")).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await directory.getByTestId("navigation-back").click();
  await expect(page).toHaveURL(url => url.pathname === path);
  await expect(entry).toBeFocused();
}

/** Observe only the initial phone category transition. Never log URLs, content or error messages. */
async function openPhoneCategory(page: Page, category: "work" | "workers") {
  const entry = page.getByTestId("goal-rail").locator(`a[data-card-id="${category}"]`);
  const functions = page.getByTestId("function-rail").locator("a[data-rail-card]");
  const origin = new URL(page.url()).origin;
  // Counts, not booleans: one RSC request that never settles the view (a lost
  // retry) reads differently from two (Next's lazy refetch). Counts only.
  const phase = () => ({ started: 0, response: 0, httpError: 0, finished: 0, failed: 0 });
  const documentLoad = phase();
  const rsc = phase();
  const tracked = new WeakMap<Request, typeof rsc>();
  let pageError = false;
  const onRequest = (request: Request) => {
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname !== "/lt/dashboard" || url.searchParams.get("category") !== category) return;
    const load = request.resourceType() === "document" ? documentLoad : request.headers().rsc === "1" ? rsc : null;
    if (!load) return;
    load.started += 1;
    tracked.set(request, load);
  };
  const onResponse = (response: Response) => {
    const load = tracked.get(response.request());
    if (load) {
      load.response += 1;
      if (response.status() >= 400) load.httpError += 1;
    }
  };
  const onFinished = (request: Request) => { const load = tracked.get(request); if (load) load.finished += 1; };
  const onFailed = (request: Request) => { const load = tracked.get(request); if (load) load.failed += 1; };
  const onError = () => { pageError = true; };
  page.on("request", onRequest).on("response", onResponse).on("requestfinished", onFinished)
    .on("requestfailed", onFailed).on("pageerror", onError);
  const start = Date.now();
  let clickMs: number | null = null;
  try {
    await entry.click();
    clickMs = Date.now() - start;
    await expect(functions.nth(1)).toBeVisible();
    return { entry, functions };
  } catch (error) {
    const atFailure = {
      worker: category === "work", phone375: page.viewportSize()?.width === 375,
      elapsedMs: Date.now() - start, clickMs, pageError, documentLoad: { ...documentLoad }, rsc: { ...rsc },
    };
    const dom = await page.locator("html").evaluate((root, goal) => {
      const cards = root.querySelectorAll('[data-testid="function-rail"] a[data-rail-card]');
      const visible = (el: Element | null) => {
        const box = el?.getBoundingClientRect();
        return !!el && !!box && box.width > 0 && box.height > 0 && getComputedStyle(el).visibility === "visible";
      };
      return {
        categoryReached: location.pathname === "/lt/dashboard" && location.search === `?category=${goal}`,
        dashboardPanelChromeVisible: visible(root.querySelector('[data-surface="panel"]')),
        homeVisible: visible(root.querySelector('[data-testid="goal-rail"]')),
        pending: visible(root.querySelector(`[data-testid="goal-rail"] a[data-card-id="${goal}"] [data-testid="link-pending-mark"]`)),
        loading: visible(root.querySelector('[data-testid="dashboard-section-loading"]')),
        railPresent: !!root.querySelector('[data-testid="function-rail"]'),
        cards: Math.min(cards.length, 100),
        secondHiddenByStream: !!cards[1]?.closest('[hidden][id^="S:"]'),
        secondVisible: visible(cards.item(1)),
      };
    }, category, { timeout: 1_000 }).catch(() => ({ unavailable: true }));
    console.info("[nav] phone category failed", JSON.stringify({ ...atFailure, dom }));
    throw error;
  } finally {
    page.off("request", onRequest).off("response", onResponse).off("requestfinished", onFinished)
      .off("requestfailed", onFailed).off("pageerror", onError);
  }
}

test("M-6. one navigation system: no sideways strips, no header overlap, labels at 1280, the area switcher links", async ({ browser }) => {
  test.setTimeout(300_000);
  for (const [slot, paths] of [
    ["worker", ["/lt/dashboard", "/lt/dashboard/journal"]],
    ["owner", ["/lt/dashboard", "/lt/dashboard/projects", "/lt/dashboard/company"]],
  ] as const) {
    for (const vp of [PHONE, { width: 1280, height: 900 }]) {
      const ctx = await browser.newContext({ storageState: state(slot), locale: "lt-LT", viewport: vp, isMobile: vp.width < 768, hasTouch: vp.width < 768 });
      const page = await ctx.newPage();
      if (slot === "owner") {
        await page.goto("/lt/dashboard");
        await settle(page);
        await workspace(page, ALFA);
      }
      for (const path of paths) {
        await page.goto(path);
        await settle(page);
        const r = await navReading(page, `${slot} ${path} @${vp.width}`);
        const phone = vp.width < 640;
        expect(r.strips, `${path} @${vp.width}: no sideways-scrolling navigation strip`).toEqual([]);
        if (phone && slot === "owner" && (path.endsWith("/company") || path.endsWith("/projects"))) {
          await verifyOrganizationDirectory(page, path);
        }
        expect(r.overlaps, `${path} @${vp.width}: no overlapping header controls`).toBe(0);
        if (vp.width >= 1280) expect(r.labels.length, `${path} @1280: the core nav items carry visible names`).toBeGreaterThanOrEqual(4);
      }
      // The area switcher on the home: present, and every card is a real link.
      await page.goto("/lt/dashboard");
      await settle(page);
      const sw = page.getByRole("main").locator('[aria-roledescription="carousel"]').first();
      if (await sw.count()) {
        const cards = await sw.locator("a[href]").count();
        console.info(`[nav] ${slot} home @${vp.width}: area switcher cards (links)=${cards}`);
        expect(cards, "the area switcher's cards are links").toBeGreaterThanOrEqual(3);
      } else {
        console.info(`[nav] ${slot} home @${vp.width}: no area switcher on this home`);
      }
      if (vp.width < 640) {
        const categoryViewports = [vp, { width: 375, height: 667 }];
        for (const categoryViewport of categoryViewports) {
          await page.setViewportSize(categoryViewport);
          const category = slot === "owner" ? "workers" : "work";
          const { entry, functions } = await openPhoneCategory(page, category);
          await expect(functions.first()).toBeFocused();
          if (slot === "worker") {
            const jobs = functions.first();
            await expect(jobs).toHaveAttribute("data-card-id", "jobs");
            await expect(jobs).toHaveAttribute("href", "/lt/jobs");
            const skills = page.getByTestId("function-rail").locator('a[data-card-id="skills"]');
            await expect(skills).toHaveAttribute("href", "/lt/dashboard/profile?tab=skills");
            await expect(skills).toBeInViewport({ ratio: 1 });
            await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
            await expect(jobs).toBeInViewport({ ratio: 1 });
          }
          const [first, second] = await Promise.all([functions.first().boundingBox(), functions.nth(1).boundingBox()]);
          expect(first).not.toBeNull();
          expect(second).not.toBeNull();
          expect(Math.abs(first!.y - second!.y), "two complete choices fit side by side").toBeLessThan(2);
          expect(second!.x).toBeGreaterThanOrEqual(first!.x + first!.width - 1);
          const groups = page.getByTestId("function-rail").locator('[data-rail-part="groups"] a');
          expect(await groups.count(), "long categories expose direct group links").toBeGreaterThan(1);
          const allIds = await functions.evaluateAll(cards => cards.map(card => card.getAttribute("data-card-id")));
          const seen: (string | null)[] = [];
          const visibleFunctions = functions.filter({ visible: true });
          for (let i = 0; i < await groups.count(); i++) {
            const selector = groups.nth(i);
            await expect(selector).toBeInViewport({ ratio: 1 });
            const box = (await selector.boundingBox())!;
            expect(Math.min(box.width, box.height), "each group link has a 44px target").toBeGreaterThanOrEqual(44);
            if (i > 0) {
              await selector.focus();
              await selector.press("Enter");
              await expect(selector).toBeFocused();
            }
            await expect(selector).toHaveAttribute("aria-current", "page");
            await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
            for (const card of await visibleFunctions.all()) await expect(card).toBeInViewport({ ratio: 1 });
            seen.push(...await visibleFunctions.evaluateAll(cards => cards.map(card => card.getAttribute("data-card-id"))));
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(categoryViewport.width);
          }
          expect(seen).toEqual(allIds);
          await expectNoSidewaysScroll(page, `${slot} function directory`);

          if (slot === "worker" && categoryViewport.width === 375) {
            await groups.nth(1).click();
            // By name, not by place: cards may be added before them.
            const card = (id: string) => page.getByTestId("function-rail").locator(`a[data-rail-card][data-card-id="${id}"]`);
            const profile = card("profile");
            await expect(profile).toHaveAttribute("href", "/lt/dashboard/profile");
            await profile.focus();
            await profile.press("ArrowRight");
            const numbers = card("numbers");
            await expect(numbers).toBeFocused();
            await expect(numbers).toHaveAttribute("href", "/lt/dashboard/work-in-numbers");
            await numbers.press("Enter");
            await expect(page).toHaveURL(/\/lt\/dashboard\/work-in-numbers$/);
            await page.goBack({ waitUntil: "commit" });
            await expect(page).toHaveURL(url => url.searchParams.get("category") === "work" && url.searchParams.get("group") === "2");
            await expect(groups.nth(1)).toHaveAttribute("aria-current", "page");
            await expect(numbers).toBeInViewport({ ratio: 1 });
            await expect(numbers).toBeFocused();
            await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
            await expect(numbers).toBeFocused();
            await page.reload();
            await expect(groups.nth(1)).toHaveAttribute("aria-current", "page");
            await expect(numbers).toBeInViewport({ ratio: 1 });
            await expect(visibleFunctions.first()).toBeFocused();
          }
          await expectHydrated(page, "goal-panel-close");
          await page.getByTestId("goal-panel-close").click();
          await expectReturnedTo(page, url => url.pathname === "/lt/dashboard" && !url.search);
          await expect(entry).toBeFocused();
          if (slot === "worker" && categoryViewport.width === 375) {
            await entry.click();
            await expect(functions.first()).toBeFocused();
            await groups.last().click();
            await expect(groups.last()).toHaveAttribute("aria-current", "page");
            await page.keyboard.press("Escape");
            await expectReturnedTo(page, url => url.pathname === "/lt/dashboard" && !url.search);
            await expect(entry).toBeFocused();
          }
        }

        await page.setViewportSize({ width: 375, height: 667 });
        await page.goto("/lt/dashboard/journal");
        await page.getByTestId("header-nav-sheet-trigger").click();
        const goal = slot === "owner" ? "workers" : "work";
        const menu = page.getByTestId("header-goal-choices");
        await expect(menu.locator("a[data-card-id]")).toHaveCount(6);
        for (const link of await menu.locator("a:visible").all()) {
          await expect(link).toBeInViewport({ ratio: 1 });
          const box = (await link.boundingBox())!;
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        }
        const group = menu.locator(`a[data-goal-id="${goal}"][data-goal-group="2"]`);
        await expect(group).toHaveAttribute("href", `/lt/dashboard?category=${goal}&group=2`);
        await expect(group).toBeInViewport({ ratio: 1 });
        await group.click();
        await expect(page).toHaveURL(url => url.searchParams.get("category") === goal && url.searchParams.get("group") === "2");
        const [card, href] = slot === "owner" ? ["companyNeed", "/lt/company-need"] : ["forWorkers", "/lt/for-workers"];
        const choice = page.getByTestId("function-rail").locator(`a[data-card-id="${card}"]`);
        await expect(choice).toHaveAttribute("href", href);
        await expect(choice).toBeInViewport({ ratio: 1 });
        await choice.click();
        await expect(page).toHaveURL(url => url.pathname === href);
        await page.goBack({ waitUntil: "commit" });
        await expect(choice).toBeInViewport({ ratio: 1 });
        await expectHydrated(page, "goal-panel-close");
        await page.getByTestId("goal-panel-close").click();
        await expectReturnedTo(page, url => url.searchParams.get("category") === "menu");
        await expect(group).toBeFocused();

        if (slot === "owner") {
          for (const [id, href] of [["history", "/lt/dashboard/company/history"], ["settings", "/lt/dashboard/company/settings"]] as const) {
            await page.goto("/lt/dashboard/journal");
            await page.getByTestId("header-nav-sheet-trigger").click();
            for (const link of await page.locator('[data-menu-pane="root"] a:visible').all()) {
              await expect(link).toBeInViewport({ ratio: 1 });
            }
            await page.getByTestId("organization-areas-link").click();
            const directory = page.getByTestId("organization-door-directory");
            const door = page.getByTestId("organization-door-directory").locator(`a[data-card-id="${id}"]`);
            await expect(door).toHaveAttribute("href", href);
            await expect(door).toBeInViewport({ ratio: 1 });
            await door.click();
            await expect(page).toHaveURL(url => url.pathname === href);
            await page.goBack({ waitUntil: "commit" });
            await expect(directory).toBeVisible();
            await page.reload();
            await expect(directory.locator("a[data-rail-card]").first()).toBeFocused();
            await directory.getByTestId("navigation-back").click();
            await expect(page).toHaveURL(url => url.pathname === "/lt/dashboard" && url.search === "?category=menu" && !url.hash);
            await expect(page.getByTestId("organization-areas-link")).toBeFocused();
          }

          const native = await browser.newContext({
            baseURL: new URL(page.url()).origin,
            storageState: await ctx.storageState(),
            viewport: { width: 375, height: 667 },
            isMobile: true,
            hasTouch: true,
            javaScriptEnabled: false,
          });
          try {
            const ssr = await native.newPage();
            await ssr.goto("/lt/dashboard?category=organization");
            const back = ssr.getByTestId("organization-door-directory").getByTestId("navigation-back");
            await expect(back).toHaveAttribute("href", "/lt/dashboard?category=menu#organization-areas-link");
            await back.click();
            await expect(ssr).toHaveURL(url => url.pathname === "/lt/dashboard"
              && url.search === "?category=menu" && url.hash === "#organization-areas-link");
            await expect(ssr.getByTestId("organization-areas-link")).toBeInViewport({ ratio: 1 });
            await expect(ssr.getByTestId("organization-areas-link")).toBeFocused();
          } finally {
            await native.close();
          }
        }
      }
      await ctx.close();
    }
  }
});
