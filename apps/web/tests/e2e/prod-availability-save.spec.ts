import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "./prod-walk";

import { sweepCvRows } from "./prod-cv-import-rows";
import { bearerOf, qaApi } from "./prod-qa-api";

/**
 * SAVING AVAILABILITY (real person's report, 2026-11-05): "Application error: a
 * client-side exception" after Save on the work card, again on every try. The
 * row was stored each time. The page they read was Lithuanian through the
 * browser's translator ("Laisvas" reached them as "Free").
 *
 * A translator swaps a page's text nodes for its own <font> elements. React still
 * holds the old nodes: `insertBefore(spinner, oldText)` then throws NotFoundError.
 *
 * WHAT THIS IS NOT. A headless run can't start Chrome's translator, so
 * `TRANSLATOR` does the same DOM swap and leaves the words as they are. It is real
 * Chrome, scripted, on the same synthetic worker as the other walks. Sign-out and
 * a new sign-in aren't walked: a minted session can't sign in again, so persistence
 * is a new browser context on the same session, a fresh load and the database.
 *
 * WRITES. Only `qa.worker+goal3`: its work card, and one education and one certificate
 * row tagged `QA-SYNTHETIC R<run id>`. `afterAll` puts the status and the country back
 * through the same RPC, and removes the rows the way the CV walk does.
 * Logs carry case names, counts and error names only.
 */
const state = resolve(__dirname, ".storage-state.prod-qa.worker2.json");
const ENABLED = process.env.PROD_QA_WALK === "1" && existsSync(state);
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ timeout: 1_080_000, retries: 0 });
test.use({ actionTimeout: 30_000, channel: "chrome" });

const SAVE_WAIT = 60_000;
const TAG = `QA-SYNTHETIC R${process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`}`;
const LOCALES = ["en", "ru", "pl", "de", "nl"] as const;
let rebuilds = 0;
const short = (e: unknown) => (e as Error).message.split("\n")[0].slice(0, 160);

/** After load, every text node becomes <font><font>text</font></font>, and so does each new one. */
const TRANSLATOR = `(() => {
  const swap = (t) => {
    const p = t.parentNode;
    if (!p || !t.nodeValue || !t.nodeValue.trim()) return;
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|OPTION|FONT|TITLE)$/.test(p.nodeName)) return;
    const outer = document.createElement("font");
    const inner = document.createElement("font");
    inner.textContent = t.nodeValue;
    outer.appendChild(inner);
    p.replaceChild(outer, t);
    window.__translatedNodes = (window.__translatedNodes || 0) + 1;
  };
  const sweep = () => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(swap);
  };
  window.addEventListener("load", () => setTimeout(() => {
    sweep();
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      setTimeout(() => { queued = false; sweep(); }, 50);
    }).observe(document.body, { childList: true, subtree: true });
  }, 1500));
})();`;

async function open(browser: Browser, translated: boolean): Promise<{ ctx: BrowserContext; page: Page; crashes: string[] }> {
  const ctx = await browser.newContext({ storageState: state, locale: "lt-LT" });
  if (translated) await ctx.addInitScript(TRANSLATOR);
  const page = await ctx.newPage();
  const crashes: string[] = [];
  // #418: the translator reached the page before React finished hydrating, and React
  // rebuilt it on the client. The page lives, so it is counted and logged, not a crash.
  page.on("pageerror", (e) => {
    if (e.message.includes("#418")) rebuilds++;
    else crashes.push(`${e.name}: ${e.message.slice(0, 60)}`);
  });
  return { ctx, page, crashes };
}

const inMain = (page: Page): Locator => page.getByRole("main");

/** The dead screen, either kind. */
async function deadScreen(page: Page): Promise<boolean> {
  const text = (await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "")).slice(0, 2_000);
  return text.includes("Application error") || (await page.getByTestId("global-error-message").count()) > 0;
}

async function storedCard(): Promise<{ status: string | null; country: string | null }> {
  const token = bearerOf("worker2");
  const id = (JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { sub: string }).sub;
  const res = await qaApi(`/rest/v1/workers?profile_id=eq.${id}&select=availability_status,current_location_country`, token);
  if (!res.ok) throw new Error(`reading the card answered ${res.status}`);
  const [row] = (await res.json()) as { availability_status: string | null; current_location_country: string | null }[];
  return { status: row?.availability_status ?? null, country: row?.current_location_country ?? null };
}

/** On a translated page the scope's words are already the translator's before anything is clicked. */
async function translationDone(page: Page, scope: Locator, translated: boolean): Promise<void> {
  if (translated) await expect(scope.locator("font").first()).toBeAttached({ timeout: 30_000 });
}

/** A crash lands after the answer, in the updates it starts: nothing in flight means they have run. */
const settled = (page: Page) => page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);

/** The chat's work card form, opened by the sentence that opens it for a person. */
async function chatForm(page: Page, translated: boolean): Promise<Locator> {
  await page.goto("/lt/dashboard");
  await page.waitForLoadState("load");
  const composer = inMain(page).getByTestId("composer-input");
  await expect(composer).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  await composer.fill("galiu dirbti nuo spalio 1 d.");
  await inMain(page).getByTestId("composer-send").click();
  const form = inMain(page).getByTestId("inline-action-form-worker.save-work-card").last();
  await expect(form).toBeVisible({ timeout: 60_000 });
  await translationDone(page, form, translated);
  await form.getByTestId("field-availableFrom").fill("");
  return form;
}

type Case = { name: string; status: string; country: string; expectCountry?: string; click?: "dbl"; invalid?: boolean };

const results: string[] = [];
function record(label: string, pass: boolean, detail: string): void {
  results.push(`${label} ${pass ? "PASS" : "FAIL"}`);
  console.info(`[result] ${label}: ${pass ? "PASS" : "FAIL"} ${detail}`);
  expect.soft(pass, `${label}: ${detail}`).toBe(true);
}

/** One save through the chat form: the same steps the person took. */
async function chatSave(browser: Browser, translated: boolean, c: Case): Promise<void> {
  const label = `chat ${translated ? "translated" : "plain"} ${c.name}`;
  const { ctx, page, crashes } = await open(browser, translated);
  try {
    const form = await chatForm(page, translated);
    await form.getByTestId("field-availabilityStatus").selectOption(c.status);
    await form.getByTestId("field-locationCountry").fill(c.country);
    await form.getByTestId("inline-action-continue").click();
    await expect(form.getByTestId("inline-action-review")).toBeVisible({ timeout: 30_000 });
    await translationDone(page, form.getByTestId("inline-action-save"), translated);
    const nodes = await page.evaluate(() => (window as unknown as { __translatedNodes?: number }).__translatedNodes ?? 0);
    const save = form.getByTestId("inline-action-save");
    if (c.click === "dbl") await save.dblclick({ timeout: 10_000 });
    else await save.click({ timeout: 10_000 });
    const done = inMain(page).getByTestId("inline-action-done").last();
    const refused = inMain(page).getByTestId("inline-action-error").last();
    const answered = await done.or(refused).first().waitFor({ state: "visible", timeout: SAVE_WAIT }).then(() => true, () => false);
    await settled(page);
    const dead = await deadScreen(page);
    const refusedShown = answered && (await refused.isVisible().catch(() => false));
    const stored = await storedCard();
    const rowOk = c.invalid ? true : stored.status === c.status && stored.country === (c.expectCountry ?? c.country);
    const ok = !dead && crashes.length === 0 && answered && (c.invalid ? refusedShown : !refusedShown) && rowOk;
    record(label, ok, `translated_nodes=${nodes} crash=${crashes.join("/") || "none"} dead_screen=${dead} answered=${answered} refused=${refusedShown} stored=${stored.status}/${stored.country}`);
  } catch (e) {
    record(label, false, `stopped (${short(e)}) crash=${crashes.join("/") || "none"} dead_screen=${await deadScreen(page)}`);
  } finally {
    await ctx.close();
  }
}

let original: { status: string | null; country: string | null } | null = null;

test("the work card saves through a translated page and a plain one, and what was saved stays", async ({ browser }) => {
  original = await storedCard();
  console.info(`[browser] ${browser.browserType().name()} ${browser.version()} channel=chrome scripted, translator emulated`);

  // The person's own steps first, then the same on an untranslated page as the control.
  await chatSave(browser, true, { name: "available + Bangladesh", status: "available", country: "Bangladesh", expectCountry: "BD" });
  await chatSave(browser, false, { name: "available + Bangladesh", status: "available", country: "Bangladesh", expectCountry: "BD" });
  await chatSave(browser, true, { name: "same again", status: "available", country: "BD" });
  await chatSave(browser, true, { name: "double click", status: "busy", country: "BD", click: "dbl" });
  await chatSave(browser, true, { name: "unavailable", status: "unavailable", country: "bd", expectCountry: "BD" });
  await chatSave(browser, true, { name: "label as listed", status: "available", country: "Bangladesh (BD)", expectCountry: "BD" });
  await chatSave(browser, true, { name: "unknown country", status: "available", country: "Xyzland", invalid: true });

  // The country isn't what breaks: other countries, by name and by code.
  await chatSave(browser, true, { name: "another country by name", status: "available", country: "Vietnam", expectCountry: "VN" });
  await chatSave(browser, true, { name: "another country by code", status: "available", country: "SE" });
  await chatSave(browser, true, { name: "back to Bangladesh", status: "available", country: "BD" });

  // Empty country keeps the stored one.
  await chatSave(browser, true, { name: "empty country", status: "busy", country: "", expectCountry: "BD" });

  // The profile's editor: the same save, the other door.
  {
    const { ctx, page, crashes } = await open(browser, true);
    try {
      await page.goto("/lt/dashboard/profile?tab=details#cv-availability");
      await page.waitForLoadState("load");
      const main = inMain(page);
      await expect(main.getByTestId("profile-work-card-editor")).toBeVisible({ timeout: 60_000 });
      const toggle = main.getByTestId("work-card-editor-toggle");
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      const form = main.getByTestId("work-card-editor");
      await translationDone(page, form, true);
      await form.locator('select[name="availability_status"]').selectOption("available");
      await form.getByTestId("work-card-save").dblclick();
      await expect(form.getByTestId("work-card-saved").or(form.getByTestId("work-card-error")).first()).toBeVisible({ timeout: SAVE_WAIT });
      await settled(page);
      const dead = await deadScreen(page);
      const shownSaved = await form.getByTestId("work-card-saved").isVisible().catch(() => false);
      const shownError = await form.getByTestId("work-card-error").isVisible().catch(() => false);
      const stored = await storedCard();
      record("profile editor translated double click", !dead && crashes.length === 0 && shownSaved && !shownError && stored.status === "available", `crash=${crashes.join("/") || "none"} dead_screen=${dead} saved=${shownSaved} error=${shownError} stored=${stored.status}/${stored.country}`);
    } catch (e) {
      record("profile editor translated double click", false, `stopped (${short(e)}) crash=${crashes.join("/") || "none"}`);
    } finally {
      await ctx.close();
    }
  }

  // Every other language, translated, through the editor every language has.
  for (const locale of LOCALES) {
    const label = `profile editor translated ${locale}`;
    const { ctx, page, crashes } = await open(browser, true);
    try {
      await page.goto(`/${locale}/dashboard/profile?tab=details#cv-availability`);
      await page.waitForLoadState("load");
      const main = inMain(page);
      await expect(main.getByTestId("profile-work-card-editor")).toBeVisible({ timeout: 60_000 });
      const toggle = main.getByTestId("work-card-editor-toggle");
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      const form = main.getByTestId("work-card-editor");
      await translationDone(page, form, true);
      await form.locator('select[name="availability_status"]').selectOption("available");
      await form.getByTestId("work-card-save").dblclick();
      await expect(form.getByTestId("work-card-saved").or(form.getByTestId("work-card-error")).first()).toBeVisible({ timeout: SAVE_WAIT });
      await settled(page);
      const dead = await deadScreen(page);
      const saved = await form.getByTestId("work-card-saved").isVisible().catch(() => false);
      record(label, !dead && crashes.length === 0 && saved, `crash=${crashes.join("/") || "none"} dead_screen=${dead} saved=${saved}`);
    } catch (e) {
      record(label, false, `stopped (${short(e)}) crash=${crashes.join("/") || "none"}`);
    } finally {
      await ctx.close();
    }
  }

  // The profile's other forms, translated: add with a double click, then remove.
  for (const f of [
    { name: "education", hash: "cv-education", box: "worker-education", open: "worker-education-add-open", form: "worker-education-form", input: "worker-education-institution", type: "worker-education-type", typeName: "Profesinis", save: "worker-education-save", row: "worker-education-row", remove: '[data-testid^="worker-education-remove-"]', confirm: '[data-testid^="worker-education-remove-"][data-testid$="-yes"]' },
    { name: "certificate", hash: "cv-achievements", box: "worker-achievements", open: "worker-achievements-add-open", form: "worker-achievements-form", input: "worker-achievements-title", type: "worker-achievements-type", typeName: "Nurodytas sertifikatas", save: "worker-achievements-save", row: "worker-achievements-row", remove: '[data-testid^="worker-achievements-remove-"]' },
  ]) {
    const label = `profile ${f.name} form translated`;
    const title = `${TAG} vertimas ${f.name}`;
    const { ctx, page, crashes } = await open(browser, true);
    try {
      await page.goto(`/lt/dashboard/profile?tab=background#${f.hash}`);
      await page.waitForLoadState("load");
      const box = inMain(page).getByTestId(f.box);
      await expect(box).toBeVisible({ timeout: 60_000 });
      await translationDone(page, box, true);
      await box.getByTestId(f.open).click();
      const form = box.getByTestId(f.form);
      await form.getByTestId(f.input).fill(title);
      await form.getByTestId(f.type).click();
      await page.getByRole("option", { name: f.typeName, exact: true }).first().click();
      await form.getByTestId(f.save).dblclick();
      const row = box.getByTestId(f.row).filter({ hasText: title });
      await expect(row.first()).toBeVisible({ timeout: SAVE_WAIT });
      await settled(page);
      const rows = await row.count();
      await row.first().locator(f.remove).first().click();
      // Education removal asks once (InlineConfirm, FN-11.2 S12). This walk
      // runs against production, which may still be a build without the step:
      // confirm when it appears, never wait on a step the build does not have.
      if (f.confirm) {
        const yes = row.first().locator(f.confirm).first();
        if (await yes.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false)) await yes.click();
      }
      await expect(row).toHaveCount(0, { timeout: SAVE_WAIT });
      await settled(page);
      const dead = await deadScreen(page);
      record(label, !dead && crashes.length === 0 && rows === 1, `crash=${crashes.join("/") || "none"} dead_screen=${dead} rows_shown=${rows}`);
    } catch (e) {
      record(label, false, `stopped (${short(e)}) crash=${crashes.join("/") || "none"}`);
    } finally {
      await ctx.close();
    }
  }

  // A new browser context on the same session, a fresh load, and the database.
  {
    const { ctx, page } = await open(browser, false);
    try {
      await page.goto("/lt/dashboard/profile?tab=details#cv-availability");
      const main = inMain(page);
      await expect(main.getByTestId("profile-work-card-editor")).toBeVisible({ timeout: 60_000 });
      const toggle = main.getByTestId("work-card-editor-toggle");
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      const form = main.getByTestId("work-card-editor");
      const status = await form.locator('select[name="availability_status"]').inputValue();
      const country = await form.locator('[name="location_country"]').inputValue();
      const stored = await storedCard();
      record("persisted after a new context and fresh load", status === "available" && country === "BD" && stored.status === "available" && stored.country === "BD", `page=${status}/${country} db=${stored.status}/${stored.country}`);
    } catch (e) {
      record("persisted after a new context and fresh load", false, `stopped (${short(e)})`);
    } finally {
      await ctx.close();
    }
  }
  console.info(`[hydration rebuilds on translated pages] ${rebuilds}`);
  console.info(`[summary] ${results.filter((r) => r.endsWith("PASS")).length}/${results.length} PASS`);
});

test.afterAll(async () => {
  for (const kind of ["education", "certificate"] as const) {
    const { removed, left } = await sweepCvRows(kind, TAG);
    console.info(`[cleanup] ${kind}: removed=${removed} left=${left}`);
    expect(left, `${kind} rows left`).toBe(0);
  }
  if (!original) return;
  const res = await qaApi("/rest/v1/rpc/save_worker_card", bearerOf("worker2"), {
    method: "POST",
    body: {
      p_availability_status: original.status,
      p_available_from: null,
      p_location_country: original.country,
      p_preferred_countries: null,
      p_salary_min: null,
      p_salary_max: null,
    },
  });
  const back = await storedCard();
  console.info(`[restore] answered=${res.status} status_back=${back.status === (original.status ?? back.status)} country_back=${back.country === (original.country ?? back.country)} never_saved=${original.status === null || original.country === null}`);
  expect(res.ok, "the synthetic worker's card is put back").toBe(true);
});
