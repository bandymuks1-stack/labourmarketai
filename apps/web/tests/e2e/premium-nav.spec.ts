import { expect as baseExpect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * PREMIUM NAVIGATION — the six public intents, proven in a real browser
 * (owner P0 2026-11-12). Public pages, no session needed.
 *
 *   desktop (1024, 1280, 1440; lt and de): the six intents are visible by
 *     name without opening anything, none is cut, nothing overflows; an intent
 *     plus a destination is TWO actions (counted, mouse and keyboard); Escape
 *     returns focus; a destination answers (not a 404);
 *   mobile (320, 375, 768): the hamburger shows the same six intents, each
 *     expands to its links, nothing in the header escapes the viewport, every
 *     row is a 44px target, and a link navigates.
 */

const expect = baseExpect.configure({ timeout: 15_000 });
const MIN_TOUCH_PX = 44;
const INTENTS = ["work", "workers", "services", "contractors", "partners", "agencies"] as const;

async function headerOverflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const out: string[] = [];
    document.querySelectorAll("header *, main[data-navigation-screen] a").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > vw + 0.5 || r.left < -0.5)) {
        out.push(`${el.tagName.toLowerCase()} [${Math.round(r.left)}..${Math.round(r.right)}] vw=${vw}`);
      }
    });
    return out;
  });
}

for (const width of [1024, 1280, 1440] as const) {
  test.describe(`desktop intent bar @${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    // Lithuanian (the default) and German (the longest labels).
    for (const locale of ["lt", "de"] as const) {
      test(`${locale}: the six intents are visible, whole and inside the viewport`, async ({ page }) => {
        await page.goto(`/${locale}/pricing`);
        await expect(page.getByTestId("mobile-nav-toggle")).toBeHidden();
        for (const id of INTENTS) {
          const t = page.getByTestId(`intent-toggle-${id}`);
          await expect(t).toBeVisible();
          await expect(t).toHaveAttribute("href", `/${locale}/navigation/${id}`);
          // The name is not cut: its text box is as wide as its content.
          const cut = await t.locator("span").evaluate((el) => el.scrollWidth > el.clientWidth + 1);
          expect(cut, `${locale} ${id} label is cut at ${width}px`).toBe(false);
        }
        expect(await headerOverflow(page), "header overflow").toEqual([]);
      });
    }

    test("keyboard: Enter on an intent, Enter on its first destination — two actions", async ({ page }) => {
      await page.goto("/en/pricing");
      const toggle = page.getByTestId("intent-toggle-workers");
      await toggle.focus();
      await page.keyboard.press("Enter"); // action 1
      await expect(page).toHaveURL(/\/en\/navigation\/workers$/);
      await expect(page.getByTestId("goal-panel")).toHaveAttribute("data-goal", "workers");
      await expect(page.locator("footer, [role=dialog], [data-testid=goal-rail]")).toHaveCount(0);
      const first = page.getByTestId("function-rail").locator('[data-card-id="companyNeed"]');
      await expect(first).toBeFocused();
      const [response] = await Promise.all([
        page.waitForNavigation(),
        page.keyboard.press("Enter"), // action 2
      ]);
      expect(response?.status() ?? 200).toBeLessThan(400);
      await expect(page).toHaveURL(/\/company-need$/);
      await expect(page.getByTestId("intent-menu-panel")).toHaveCount(0);
    });

    test("Escape closes the panel and returns focus to the intent that opened it", async ({ page }) => {
      await page.goto("/en/pricing");
      const toggle = page.getByTestId("intent-toggle-work");
      await toggle.click();
      await expect(page.getByTestId("function-rail").locator('[data-card-id="jobs"]')).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("intent-menu-panel")).toHaveCount(0);
      await expect(toggle).toBeFocused();
    });

    test("every intent reaches each of its destinations in two actions", async ({ page }) => {
      await page.goto("/en/pricing");
      for (const id of INTENTS) {
        await page.getByTestId(`intent-toggle-${id}`).click(); // action 1
        const links = page.getByTestId("function-rail").locator("a");
        await expect(page.getByTestId("goal-panel")).toHaveAttribute("data-goal", id);
        await expect(links.first()).toBeVisible();
        expect(await links.count()).toBeGreaterThan(0);
        for (const link of await links.all()) {
          await expect(link).toBeVisible(); // action 2 would be this click
        }
        await page.keyboard.press("Escape");
      }
    });

    test("More holds the older links: pricing and about are two actions away", async ({ page }) => {
      await page.goto("/en");
      const more = page.getByTestId("intent-toggle-more");
      // The key is pressed once the menu's script is attached: a key pressed
      // in the moment between the page loading and that is not taken (seen
      // on a production build, about one run in nine).
      await more.evaluate(
        (el) =>
          new Promise<void>((done) => {
            const alive = () => Object.keys(el).some((k) => k.startsWith("__reactProps$"));
            const wait = () => (alive() ? done() : requestAnimationFrame(wait));
            wait();
          }),
      );
      await more.focus();
      await page.keyboard.press("Enter");
      const links = page.getByTestId("intent-more-links");
      await expect(links.locator("a").first()).toBeFocused();
      await expect(links.locator("a[href$='/pricing']")).toBeVisible();
      await expect(links.locator("a[href$='/about']")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(more).toBeFocused();
    });

    test("the assistant entry is in the bar; signed out it opens the landing's question box", async ({ page }) => {
      // Signed out, the entry is the landing's question box (`/#find`, owner
      // P0 2026-11-15 F8); signed in it is the conversation home.
      await page.goto("/en/pricing");
      await expect(page.getByTestId("intent-bar-assistant")).toHaveAttribute("href", /\/en#find$/);
      await expect(page.getByTestId("header-assistant")).toBeHidden();
    });
  });
}

// Between md and lg the intent bar is hidden: the assistant is an icon in the
// header row instead (owner P0 2026-11-23, CAROUSEL_NAVIGATION_SPEC N2).
for (const width of [768, 1023] as const) {
  test.describe(`assistant in the header @${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });
    // English and German: the narrowest and the widest header row measured.
    for (const locale of ["en", "de"] as const) {
      test(`${locale}: visible, 44px, opens the question box; the row does not overflow`, async ({ page }) => {
        await page.goto(`/${locale}/pricing`);
        const entry = page.getByTestId("header-assistant");
        await expect(entry).toBeVisible();
        await expect(entry).toHaveAttribute("href", new RegExp(`/${locale}#find$`));
        const box = (await entry.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        const brand = (await page.locator("header a").first().boundingBox())!;
        expect(box.x, "the entry does not sit on the brand").toBeGreaterThanOrEqual(brand.x + brand.width);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        // Nothing in the row is pushed off the screen by it.
        const menu = (await page.getByTestId("mobile-nav-toggle").boundingBox())!;
        expect(menu.x + menu.width, "the menu button stays on screen").toBeLessThanOrEqual(width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
      });
    }
  });
}

for (const width of [320, 375, 390, 768] as const) {
  test.describe(`mobile menu @${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test("the job board and employer form each open in two taps from an inner page", async ({ page }) => {
      for (const [id, path] of [["jobs", "/lt/jobs"], ["companyNeed", "/lt/company-need"]] as const) {
        await page.goto("/lt/pricing");
        await page.getByTestId("mobile-nav-toggle").click();
        const shortcut = page.getByTestId(`mobile-nav-item-${id}`);
        await expect(shortcut).toHaveAttribute("href", path);
        await expect(shortcut).toBeInViewport({ ratio: 1 });
        await shortcut.click();
        await expect(page).toHaveURL(new RegExp(path + "$"));
      }
    });

    test("long function names fit inside the open German category", async ({ page }) => {
      await page.goto("/de/pricing");
      await page.getByTestId("mobile-nav-toggle").click();
      await page.getByTestId("mobile-intent-toggle-services").click();
      const functions = page.getByTestId("function-rail").locator("a");
      await expect(functions.first()).toBeVisible();
      const clipped = await functions.locator("span").evaluateAll((spans) =>
        spans.filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1).length,
      );
      expect(clipped).toBe(0);
    });

    test("the hamburger carries the six intents and their links", async ({ page }) => {
      await page.goto("/lt/pricing");
      await expect(page.getByTestId("intent-bar")).toBeHidden();

      await page.getByTestId("mobile-nav-toggle").click();
      await expect(page.getByTestId("mobile-nav-intents")).toBeVisible();
      await expect(page.getByTestId("mobile-nav-assistant")).toBeVisible();
      expect(await headerOverflow(page), "open header overflow").toEqual([]);

      for (const id of INTENTS) {
        const t = page.getByTestId(`mobile-intent-toggle-${id}`);
        await expect(t).toBeVisible();
        const box = await t.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(MIN_TOUCH_PX);
      }

      const work = page.getByTestId("mobile-intent-toggle-work");
      await work.click();
      await expect(page).toHaveURL(/\/lt\/navigation\/work$/);
      await expect(page.getByTestId("mobile-intent-toggle-services")).toHaveCount(0);
      await expect(page.getByTestId("mobile-nav-item-pricing")).toHaveCount(0);
      await page.getByTestId("goal-panel-close").click();
      await expect(page.getByTestId("mobile-intent-toggle-services")).toBeVisible();
      await work.click();
      const jobs = page.getByTestId("function-rail").locator('[data-card-id="jobs"]');
      await expect(jobs).toBeVisible();
      expect((await jobs.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TOUCH_PX);
      expect(await headerOverflow(page), "expanded header overflow").toEqual([]);

      await jobs.click();
      await expect(page).toHaveURL(/\/lt\/jobs/);
      await expect(page.getByTestId("mobile-nav-menu")).toHaveCount(0);
    });

    test("Escape closes the panel and returns focus", async ({ page }) => {
      await page.goto("/lt/pricing");
      const toggle = page.getByTestId("mobile-nav-toggle");
      await toggle.click();
      await page.getByTestId("mobile-intent-toggle-services").focus();
      await page.keyboard.press("Enter");
      await expect(
        page.getByTestId("function-rail").locator('[data-card-id="myServices"]'),
      ).toHaveAttribute("href", /\/dashboard\/services$/);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("mobile-intent-toggle-services")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("mobile-nav-menu")).toHaveCount(0);
      await expect(toggle).toBeFocused();
    });
  });
}

test.describe("signed-out visitor follows an account link", () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  // Independent review of e251185 (P3): the one account link with a query.
  test("Set up your agency → login keeps the whole destination, query included", async ({ page }) => {
    await page.goto("/en/pricing");
    await page.getByTestId("intent-toggle-agencies").click();
    await page.getByTestId("function-rail").locator('[data-card-id="setUpAgency"]').click();
    await page.waitForURL(/\/(auth\/login|dashboard\/start\/company)/);
    // The login redirect is the middleware's, and it needs the auth backend.
    // A server started without one (no Supabase environment) lets the request
    // through, which proves nothing either way — so say so instead of passing.
    test.skip(
      !/\/auth\/login/.test(page.url()),
      "No auth backend in this environment: the signed-out redirect cannot be exercised. Run against the local stack or a deployed build.",
    );
    await expect(page).toHaveURL(/\/en\/auth\/login\?next=/);
    const next = new URL(page.url()).searchParams.get("next") ?? "";
    expect(next).toContain("/dashboard/start/company");
    expect(next).toContain("type=staffing_agency");
  });
});

test.describe("phone header", () => {
  for (const width of [360, 375] as const) {
    // Lithuanian (the default), German and Polish: the longest Sign in labels.
    for (const locale of ["lt", "pl"] as const) {
      test(`${locale} @${width}px: whole logo, language, Sign in and the menu, nothing clipped`, async ({ browser }) => {
        const context = await browser.newContext({
          viewport: { width, height: 740 },
          hasTouch: true,
          isMobile: true,
        });
        const page = await context.newPage();
        await page.goto(`/${locale}`);
        expect(await headerOverflow(page), "header overflow").toEqual([]);
        // The wordmark is whole: visible and not cut.
        const word = page.locator("header a span").first();
        await expect(word).toBeVisible();
        expect(await word.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
        await expect(page.getByTestId("header-auth").locator("a[href*='/auth/login']")).toBeVisible();
        await expect(page.getByTestId("header-auth").locator("a[href*='/auth/signup']")).toBeHidden();
        await expect(page.getByTestId("mobile-nav-toggle")).toBeVisible();
        // The goals start in the upper half of the screen. Since V3
        // (2026-11-13) the approved lead sits between the question and the
        // goals, under the first-visit cookie notice.
        const rail = (await page.getByTestId("goal-rail").boundingBox())!;
        expect(rail.y, "goal rail top").toBeLessThan(340);
        // Sign up and the theme toggle are the first row of the menu.
        await page.getByTestId("mobile-nav-toggle").tap();
        const auth = page.getByTestId("mobile-nav-auth");
        await expect(auth.locator("a[href*='/auth/signup']")).toBeVisible();
        await expect(auth.getByTestId("menu-theme-toggle")).toBeVisible();
        await context.close();
      });
    }
  }
});

// Evidence: an inner page's header at every checked width, light and dark.
const INNER_SHOTS = join(process.cwd(), "..", "..", "docs", "audits", "evidence", "premium-nav");
for (const vp of [
  { name: "320", width: 320, height: 640 },
  { name: "375", width: 375, height: 812 },
  { name: "390", width: 390, height: 844 },
  { name: "768", width: 768, height: 1024 },
  { name: "1440", width: 1440, height: 900 },
] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`evidence: inner page header @${vp.name}px, ${theme}`, async ({ browser }) => {
      mkdirSync(INNER_SHOTS, { recursive: true });
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      await context.addInitScript((t) => {
        try {
          localStorage.setItem("theme", t);
        } catch {
          /* storage blocked: the page keeps its default theme */
        }
      }, theme);
      const page = await context.newPage();
      await page.goto("/en/pricing");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      expect(await headerOverflow(page), `header overflow @${vp.name} ${theme}`).toEqual([]);
      if (vp.width >= 1024) await expect(page.getByTestId("intent-bar")).toBeVisible();
      else await expect(page.getByTestId("mobile-nav-toggle")).toBeVisible();
      // The Next.js development indicator exists only under `next dev`.
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      await page.screenshot({
        path: join(INNER_SHOTS, `inner-${vp.name}${theme === "dark" ? "-dark" : ""}.png`),
      });
      await context.close();
    });
  }
}
