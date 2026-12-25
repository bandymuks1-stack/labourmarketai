import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { EARLY_INPUT_SCRIPT } from "../../lib/compat/early-input-script";

/**
 * WHAT A PERSON DOES BEFORE REACT IS ATTACHED COUNTS (lib/compat/early-input-script.ts),
 * in a real browser. The first part runs the React that Next ships over a small server-rendered
 * form and holds it back until the person has filled the form, with and without the script:
 * without it the button stays disabled for good. The second part does the same at every moment
 * React can be in while it attaches a part of the page late. The third is the built auth pages.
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

/** The same three fields in a part React attaches to after the page around it (a Suspense
 *  boundary), which reads a store that has moved on by then, as every dashboard screen reads
 *  the notification badges (lib/auth/context.tsx): React renders the part again at once. */
const LATE_APP = `var h = React.createElement, moved = 0;
function same() { return function () {}; }
function Badges() { React.useLayoutEffect(function () { moved = 1; document.body.dataset.around = "attached"; }, []); return null; }
/** Longer than one turn of React's work, so React pauses after it. */
function Long() { var until = performance.now() + 6; while (performance.now() < until); return null; }
function Late() {
  React.useSyncExternalStore(same, function () { return moved; }, function () { return 0; });
  var text = React.useState(""), agreed = React.useState(false), project = React.useState("");
  var calls = React.useState([]);
  React.useEffect(function () { document.body.dataset.part = "attached"; }, []);
  function told(name, value) { calls[1](function (c) { return c.concat(name + ":" + value); }); }
  return h("form", { "data-calls": calls[0].join() },
    h("input", { "aria-label": "Name", value: text[0], onChange: function (e) { text[1](e.target.value); told("name", e.target.value); } }),
    h("input", { "aria-label": "Agree", type: "checkbox", checked: agreed[0], onChange: function (e) { agreed[1](e.target.checked); told("agree", e.target.checked); } }),
    h("select", { "aria-label": "Project", value: project[0], onChange: function (e) { project[1](e.target.value); told("project", e.target.value); } },
      h("option", { value: "" }, "-"), h("option", { value: "p1" }, "Warehouse")),
    h("button", { type: "button", disabled: !text[0] && !agreed[0] && !project[0] }, "Assign"),
    h(Long), h(Long));
}
function App() { return h("main", null, h(Badges), h(React.Suspense, { fallback: null }, h(Late))); }`;

const LATE_HTML = `<main><!--$--><form data-calls=""><input aria-label="Name" value=""/><input aria-label="Agree" type="checkbox"/><select aria-label="Project"><option value="" selected="">-</option><option value="p1">Warehouse</option></select><button type="button" disabled="">Assign</button></form><!--/$--></main>`;

const LATE = { app: LATE_APP, html: LATE_HTML };

/** The same part with one text that is no longer what the server wrote (a time, a count): React
 *  throws the part's server HTML away and builds it from scratch, with new elements. It finds
 *  the difference before it comes to the fields, or after it has been over them. */
const REBUILT = {
  "before the fields": {
    app: LATE_APP.replace('h("input", { "aria-label": "Name"', 'h("p", null, "now"), h("input", { "aria-label": "Name"'),
    html: LATE_HTML.replace("<input", "<p>earlier</p><input"),
  },
  "after the fields": {
    app: LATE_APP.replace("h(Long), h(Long)", 'h(Long), h("p", null, "now"), h(Long)'),
    html: LATE_HTML.replace("</form>", "<p>earlier</p></form>"),
  },
};
/** A second select nothing tells from the first. */
const TWO_ALIKE = (({ app, html }) => ({
  app: app.replace("h(Long), h(Long)", 'h("select", { "aria-label": "Project" }, h("option", { value: "" }, "-"), h("option", { value: "p1" }, "Warehouse")), h(Long)'),
  html: html.replace("</form>", '<select aria-label="Project"><option value="">-</option><option value="p1">Warehouse</option></select></form>'),
}))(REBUILT["before the fields"]);

/** React asks for its next turn through a MessageChannel. Here the test gives the turns. */
const TURNS = `(function () {
  var turns = [];
  window.MessageChannel = function () {
    var port = (this.port1 = { onmessage: null });
    this.port2 = { postMessage: function () { turns.push(function () { port.onmessage({}); }); } };
  };
  window.turnsUntil = function (done) {
    for (var i = 0; i < 100 && turns.length && !done(); i++) turns.shift()();
  };
  window.turnsFreely = function () { setInterval(function () { if (turns.length) turns.shift()(); }, 0); };
})();`;

function reactBundle(app = APP): string {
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
    ${app}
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

const FIELDS = {
  text: { act: (page: Page) => page.getByLabel("Name").fill("Crew"), told: "name:Crew" },
  checkbox: { act: (page: Page) => page.getByLabel("Agree").click(), told: "agree:true" },
  select: { act: (page: Page) => page.getByLabel("Project").first().selectOption("p1"), told: "project:p1" },
};
/** How far React has got with the late part: how to tell, and [on the select, the part finished]. */
const MOMENTS = {
  "the page around it is attached, the part is not": { until: `document.body.dataset.around`, state: [false, false] },
  "React is between two turns of work on the part": { until: `onSelect()`, state: [true, false] },
  "the part has just been attached": { until: `document.body.dataset.part`, state: [true, true] },
};
type Moment = keyof typeof MOMENTS;

/** Opens the late part and stops React at `moment`; the field is used there, or before React
 *  starts (then the script's own timer runs there). */
async function openLatePart(page: Page, script: string, field: keyof typeof FIELDS, moment: Moment, before = false, part = LATE) {
  await page.route("http://early-input.test/**", (route) =>
    route.fulfill(
      route.request().url().endsWith("/react.js")
        ? { contentType: "text/javascript", body: reactBundle(part.app) }
        : {
            contentType: "text/html",
            body: `<!doctype html><title>form</title><script>${TURNS}</script><script>${script}</script><body><div id="root">${part.html}</div>`,
          },
    ),
  );
  await page.goto("http://early-input.test/");
  // The fields are on screen before React is on the page.
  if (before) await FIELDS[field].act(page);
  await page.addScriptTag({ url: "/react.js" });
  const { until, state } = MOMENTS[moment];
  const at = await page.evaluate(`(function () {
    function onSelect() { return Object.keys(document.querySelector("select")).some(function (k) { return k.indexOf("__reactProps$") === 0; }); }
    turnsUntil(function () { return ${until}; });
    return [onSelect(), document.body.dataset.part === "attached"];
  })()`);
  expect(at, `React has stopped where ${moment}`).toEqual(state);
  if (before) await page.waitForTimeout(150);
  else await FIELDS[field].act(page);
  await page.evaluate("turnsFreely()");
  await expect(page.locator("body")).toHaveAttribute("data-part", "attached");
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

  test("without the script, a choice in a part React attaches late is taken back and the button stays dead", async ({ page }) => {
    await openLatePart(page, "", "select", "the page around it is attached, the part is not");
    await page.waitForTimeout(500);
    await expect(page.getByLabel("Project")).toHaveValue("");
    await expect(page.getByRole("button", { name: "Assign" })).toBeDisabled();
  });

  for (const moment of Object.keys(MOMENTS) as Moment[]) {
    test(`with it, each field reaches React once in a late part when ${moment}`, async ({ page }) => {
      for (const [field, { told }] of Object.entries(FIELDS)) {
        for (const before of [false, true]) {
          const name = `${field}, ${before ? "filled in before React started" : "filled in at that moment"}`;
          await openLatePart(page, EARLY_INPUT_SCRIPT, field as keyof typeof FIELDS, moment, before);
          await expect(page.getByRole("button", { name: "Assign" }), name).toBeEnabled();
          await page.waitForTimeout(300);
          await expect(page.locator("form"), name).toHaveAttribute("data-calls", told);
          if (field === "text") await expect(page.getByLabel("Name")).toHaveValue("Crew");
          if (field === "checkbox") await expect(page.getByLabel("Agree")).toBeChecked();
          if (field === "select") await expect(page.getByLabel("Project")).toHaveValue("p1");
          await expect(page, "React attached to the server HTML").toHaveTitle("form");
          await page.unrouteAll();
        }
      }
    });
  }

  test("without the script, a choice in a part React builds from scratch is gone and the button stays dead", async ({ page }) => {
    await openLatePart(page, "", "select", "the page around it is attached, the part is not", true, REBUILT["before the fields"]);
    await page.waitForTimeout(500);
    await expect(page).toHaveTitle(/^mismatch/);
    await expect(page.getByLabel("Project")).toHaveValue("");
    await expect(page.getByRole("button", { name: "Assign" })).toBeDisabled();
  });

  for (const [difference, part] of Object.entries(REBUILT)) {
    test(`with it, a choice reaches React once in a part built from scratch, the difference ${difference}`, async ({ page }) => {
      for (const [field, { told }] of Object.entries(FIELDS)) {
        for (const moment of Object.keys(MOMENTS) as Moment[]) {
          for (const before of [true, false]) {
            // A press or a focus makes React build the part before there is a choice to keep;
            // only a select is changed by its own event.
            if (!before && field !== "select") continue;
            const name = `${field}, ${before ? "filled in before React started" : "filled in at that moment"}, ${moment}`;
            await openLatePart(page, EARLY_INPUT_SCRIPT, field as keyof typeof FIELDS, moment, before, part);
            await expect(page.getByRole("button", { name: "Assign" }), name).toBeEnabled();
            await page.waitForTimeout(300);
            await expect(page.locator("form"), name).toHaveAttribute("data-calls", told);
            if (field === "text") await expect(page.getByLabel("Name")).toHaveValue("Crew");
            if (field === "checkbox") await expect(page.getByLabel("Agree")).toBeChecked();
            if (field === "select") await expect(page.getByLabel("Project")).toHaveValue("p1");
            await expect(page, "React built the part again").toHaveTitle(/^mismatch/);
            await page.unrouteAll();
          }
        }
      }
    });
  }

  test("of two fields nothing tells apart in a part built from scratch, neither is filled in", async ({ page }) => {
    await openLatePart(page, EARLY_INPUT_SCRIPT, "select", "the page around it is attached, the part is not", true, TWO_ALIKE);
    await page.waitForTimeout(500);
    await expect(page).toHaveTitle(/^mismatch/);
    for (const i of [0, 1]) await expect(page.getByLabel("Project").nth(i)).toHaveValue("");
    await expect(page.locator("form")).toHaveAttribute("data-calls", "");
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
