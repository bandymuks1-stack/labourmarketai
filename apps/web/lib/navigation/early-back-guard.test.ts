import { readFileSync } from "node:fs";
import { join } from "node:path";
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
