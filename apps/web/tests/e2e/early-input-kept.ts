import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { EARLY_INPUT_SCRIPT } from "../../lib/compat/early-input-script";

/**
 * WHAT A PERSON DOES BEFORE REACT IS ATTACHED COUNTS (lib/compat/early-input-script.ts),
 * in a real browser. The first part runs the React that Next ships over a small server-rendered
 * form and holds it back until the person has filled the form, with and without the script:
 * without it the button stays disabled for good. The second part is the built auth pages.
 */
const COMPILED = join(process.cwd(), "..", "..", "node_modules", "next", "dist", "compiled");
const MODULES: Record<string, string> = {
  "next/dist/compiled/scheduler": "scheduler/cjs/scheduler.production.js",
  "next/dist/compiled/react": "react/cjs/react.production.js",
  "next/dist/compiled/react-dom": "react-dom/cjs/react-dom.production.js",
  "next/dist/compiled/react-dom/client": "react-dom/cjs/react-dom-client.production.js",
};

/** The form. `calls` is what the component was told; the mount effect re-renders it, so React
 *  writes its own values over the fields, as many real screens do. */
const APP = `function App() {
  var h = React.createElement;
  var text = React.useState(""), agreed = React.useState(false), project = React.useState("");
  var secret = React.useState(""), open = React.useState(false), paid = React.useState(0);
  var calls = React.useState([]), again = React.useState(0);
  React.useEffect(function () { again[1](1); }, []);
  function told(name) { calls[1](function (c) { return c.concat(name); }); }
  return h("form", { "data-calls": calls[0].join(), "data-paid": paid[0], "data-ready": again[0] },
    h("input", { "aria-label": "Name", value: text[0], onChange: function (e) { text[1](e.target.value); told("name"); } }),
    h("input", { "aria-label": "Agree", type: "checkbox", checked: agreed[0], onChange: function () { agreed[1](function (v) { return !v; }); told("agree"); } }),
    h("select", { "aria-label": "Project", value: project[0], onChange: function (e) { project[1](e.target.value); told("project"); } },
      h("option", { value: "" }, "-"), h("option", { value: "p1" }, "Warehouse")),
    h("input", { "aria-label": "Password", type: "password", value: secret[0], onChange: function (e) { secret[1](e.target.value); told("password"); } }),
    h("button", { type: "button", disabled: !text[0] || !agreed[0] || !project[0] }, "Assign"),
    h("button", { type: "button", onClick: function () { paid[1](paid[0] + 1); } }, "Pay"),
    h("button", { type: "button", "aria-expanded": open[0], onClick: function () { open[1](function (v) { return !v; }); told("details"); } }, "Details"));
}`;

/** The server HTML of the first render. */
const HTML = `<form data-calls="" data-paid="0" data-ready="0"><input aria-label="Name" value=""/><input aria-label="Agree" type="checkbox"/><select aria-label="Project"><option value="" selected="">-</option><option value="p1">Warehouse</option></select><input aria-label="Password" type="password" value=""/><button type="button" disabled="">Assign</button><button type="button">Pay</button><button type="button" aria-expanded="false">Details</button></form>`;

function reactBundle(): string {
  const parts = Object.entries(MODULES).map(
    ([name, file]) => `${JSON.stringify(name)}: function (module, exports, require) {${readFileSync(join(COMPILED, file), "utf8")}\n}`,
  );
  return `(function () {
    var defs = {${parts.join(",")}}, made = {};
    function require(name) {
      if (!made[name]) { made[name] = { exports: {} }; defs[name](made[name], made[name].exports, require); }
      return made[name].exports;
    }
    var React = require("next/dist/compiled/react");
    ${APP}
    require("next/dist/compiled/react-dom/client").hydrateRoot(document.getElementById("root"), React.createElement(App), {
      onRecoverableError: function (e) { document.title = "mismatch: " + e.message; }
    });
  })();`;
}

/** Opens the form with React held back; the returned function lets it through. */
async function openForm(page: Page, script: string): Promise<() => Promise<void>> {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("http://early-input.test/**", async (route) => {
    if (route.request().url().endsWith("/react.js")) {
      await held;
      return route.fulfill({ contentType: "text/javascript", body: reactBundle() });
    }
    return route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>form</title><script>${script}</script><script src="/react.js" async></script><div id="root">${HTML}</div>`,
    });
  });
  await page.goto("http://early-input.test/", { waitUntil: "commit" });
  return async () => {
    release();
    await expect(page.locator("form")).toHaveAttribute("data-ready", "1");
    await expect(page).toHaveTitle("form");
  };
}

async function fill(page: Page) {
  await page.getByLabel("Name").fill("Crew");
  await page.getByLabel("Agree").click();
  await page.getByLabel("Project").selectOption("p1");
}

/** Opens a built page with its scripts held back; the returned function lets them through. */
async function holdScripts(page: Page, path: string): Promise<() => void> {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/chunks/**", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(path, { waitUntil: "commit" });
  return release;
}

/** The value React has for the field, not the one on screen. */
function heldByReact(field: Locator): Promise<string | undefined> {
  return field.evaluate((el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return key ? (el as unknown as Record<string, { value?: string }>)[key]?.value : "not attached";
  });
}

/** Registered by translated-page-survives.spec.ts, which the e2e-smoke check runs. */
export function earlyInputTests(): void {
  test("without the script, fields filled before React attaches leave the button dead", async ({ page }) => {
    const attach = await openForm(page, "");
    await fill(page);
    await attach();
    await page.waitForTimeout(1000);
    await expect(page.getByRole("button", { name: "Assign" })).toBeDisabled();
    await expect(page.locator("form")).toHaveAttribute("data-calls", "");
  });

  test("with it, a text, a checkbox and a select filled early each reach React once", async ({ page }) => {
    const attach = await openForm(page, EARLY_INPUT_SCRIPT);
    await fill(page);
    await page.getByLabel("Password").fill("not read");
    await attach();
    await expect(page.getByRole("button", { name: "Assign" })).toBeEnabled();
    await page.waitForTimeout(500);
    await expect(page.locator("form")).toHaveAttribute("data-calls", "name,agree,project");
    await expect(page.getByLabel("Name")).toHaveValue("Crew");
    await expect(page.getByLabel("Agree")).toBeChecked();
    await expect(page.getByLabel("Project")).toHaveValue("p1");
  });

  test("an early press opens what it opens, once, and never presses anything else", async ({ page }) => {
    const attach = await openForm(page, EARLY_INPUT_SCRIPT);
    await page.getByRole("button", { name: "Pay" }).click();
    await page.getByRole("button", { name: "Details" }).click();
    await attach();
    await expect(page.getByRole("button", { name: "Details" })).toHaveAttribute("aria-expanded", "true");
    await page.waitForTimeout(500);
    await expect(page.locator("form")).toHaveAttribute("data-calls", "details");
    await expect(page.locator("form")).toHaveAttribute("data-paid", "0");
  });

  test("an early press is forgotten once the person goes on to a field or moves with Tab", async ({ page }) => {
    for (const goOn of [
      () => page.getByLabel("Password").fill("typing"),
      () => page.keyboard.press("Tab"),
    ]) {
      const attach = await openForm(page, EARLY_INPUT_SCRIPT);
      await page.getByRole("button", { name: "Details" }).click();
      await goOn();
      await attach();
      await page.waitForTimeout(500);
      await expect(page.getByRole("button", { name: "Details" })).toHaveAttribute("aria-expanded", "false");
      await page.unrouteAll();
    }
  });

  test.describe("built auth pages at 390px, filled in before the scripts arrive", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    for (const [path, typed] of [
      ["/en/auth/login", { email: "person@example.test", password: "Early-pass-1" }],
      ["/en/auth/forgot-password", { email: "person@example.test" }],
      ["/en/auth/signup", { email: "person@example.test", password: "Early-pass-1", confirm_password: "Early-pass-1" }],
    ] as const) {
      test(`${path}: every field stays on screen and is what the form holds`, async ({ page }) => {
        const release = await holdScripts(page, path);
        for (const [name, value] of Object.entries(typed)) await page.locator(`input[name="${name}"]`).fill(value);
        release();
        for (const [name, value] of Object.entries(typed)) {
          const field = page.locator(`input[name="${name}"]`);
          await expect.poll(() => heldByReact(field), { message: name }).toBe(value);
          await expect(field).toHaveValue(value);
        }
      });
    }

    test("the language menu pressed early does not open over a person already typing", async ({ page }) => {
      const release = await holdScripts(page, "/en/auth/login");
      const language = page.locator("button[aria-haspopup=menu][aria-expanded=false]").filter({ visible: true }).first();
      await language.click();
      const email = page.locator('input[name="email"]');
      await email.fill("person@example.test");
      release();
      await expect.poll(() => heldByReact(email)).toBe("person@example.test");
      await page.waitForTimeout(1000);
      await expect(language).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("menu").filter({ visible: true })).toHaveCount(0);
    });
  });
}
