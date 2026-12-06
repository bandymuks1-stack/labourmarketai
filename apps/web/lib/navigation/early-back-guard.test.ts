import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { EARLY_BACK_GUARD_SCRIPT } from "@/lib/navigation/early-back-guard";

type Listener = (event: { state: unknown }) => void;

/** A minimal window the script can run against. */
function fakeWindow() {
  const listeners: Listener[] = [];
  const nativePush = () => {};
  const w = {
    history: { pushState: nativePush as unknown },
    location: { reload: vi.fn() },
    addEventListener: (type: string, fn: Listener) => {
      if (type === "popstate") listeners.push(fn);
    },
  };
  new Function("window", EARLY_BACK_GUARD_SCRIPT)(w);
  const pop = (state: unknown) => listeners.forEach((fn) => fn({ state }));
  return { w, pop };
}

describe("Back before the router is ready", () => {
  // A streamed response can commit before <head> arrives. No popstate event
  // will be replayed for a listener installed after that traversal.
  function installAfterBack(loaded: string, current: string, type = "reload", state: unknown = { __NA: true }) {
    const reload = vi.fn();
    const w = {
      history: { pushState: () => {}, state },
      performance: { getEntriesByType: () => [{ type, name: loaded }] },
      location: { href: current, reload },
      addEventListener: vi.fn(),
      URL,
      URLSearchParams,
    };
    new Function("window", EARLY_BACK_GUARD_SCRIPT)(w);
    return reload;
  }

  const menu = "https://example.test/lt/dashboard?category=menu";
  const workers = "https://example.test/lt/dashboard?category=workers";

  it("recovers a router Back to the menu that arrived before the head script", () => {
    expect(installAfterBack(workers, menu)).toHaveBeenCalledTimes(1);
    expect(installAfterBack(menu, menu)).not.toHaveBeenCalled();
  });

  it("leaves unrelated navigations, hashes and non-router entries alone at startup", () => {
    expect(installAfterBack(workers, menu, "navigate")).not.toHaveBeenCalled();
    expect(installAfterBack(workers, menu, "reload", null)).not.toHaveBeenCalled();
    expect(installAfterBack(workers, menu, "reload", { goalOpener: {} })).not.toHaveBeenCalled();
    expect(installAfterBack(workers, workers + "#section")).not.toHaveBeenCalled();
    expect(installAfterBack(workers, menu.replace("/lt/", "/en/"))).not.toHaveBeenCalled();
    expect(installAfterBack(workers, menu.replace("example.test", "other.test"))).not.toHaveBeenCalled();
    expect(installAfterBack(workers.replace("dashboard", "other"), menu.replace("dashboard", "other"))).not.toHaveBeenCalled();
  });

  it("loads a router entry as a document while nobody listens to popstate", () => {
    const { w, pop } = fakeWindow();
    pop({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: [] });
    expect(w.location.reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing once the router has taken over history.pushState", () => {
    const { w, pop } = fakeWindow();
    w.history.pushState = () => {};
    pop({ __NA: true });
    expect(w.location.reload).not.toHaveBeenCalled();
  });

  it("never touches an entry the router did not create", () => {
    const { w, pop } = fakeWindow();
    pop(null);
    pop({ goalOpener: { id: "work" } });
    expect(w.location.reload).not.toHaveBeenCalled();
  });

  it("runs in <head> before any application module", () => {
    const layout = readFileSync(join(__dirname, "..", "..", "app", "[locale]", "layout.tsx"), "utf8");
    const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
    expect(head).toContain("__html: EARLY_BACK_GUARD_SCRIPT");
  });
});

describe("the Next.js router still behaves the way the guard assumes", () => {
  // The guard reads "router ready" from the router replacing
  // `window.history.pushState`, and recognises a router entry by `state.__NA`.
  // A Next upgrade that changes either must fail HERE, not in production.
  const nextDir = dirname(createRequire(join(process.cwd(), "package.json")).resolve("next/package.json"));
  const appRouter = readFileSync(join(nextDir, "dist", "client", "components", "app-router.js"), "utf8");

  it("marks its history entries with __NA", () => {
    expect(appRouter).toMatch(/__NA: true/);
    expect(appRouter).toMatch(/event\.state\.__NA/);
  });

  it("patches history.pushState in the effect that subscribes to popstate", () => {
    const patch = appRouter.indexOf("window.history.pushState = function");
    const subscribe = appRouter.indexOf("window.addEventListener('popstate', onPopState)");
    expect(patch).toBeGreaterThan(-1);
    expect(subscribe).toBeGreaterThan(patch);
  });
});
