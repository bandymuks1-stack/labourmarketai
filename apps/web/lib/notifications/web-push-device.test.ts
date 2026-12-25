import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { mayHoldPushSubscription, releaseThisDevicePush, type PushDeviceNavigator } from "./web-push-device";

function nav(opts: { controller?: boolean; sub?: "yes" | "none" | "throws" | "refuses"; hang?: boolean }) {
  const unsubscribe = vi.fn(async () => opts.sub !== "refuses");
  const sw: PushDeviceNavigator = {
    controller: opts.controller === false ? null : {},
    getRegistration: vi.fn(async () => {
      if (opts.hang) await new Promise(() => undefined);
      if (opts.sub === "throws") throw new Error("boom");
      return {
        pushManager: {
          getSubscription: async () => (opts.sub === "none" ? null : { unsubscribe }),
        },
      };
    }),
  };
  return { sw, unsubscribe };
}

describe("sign-out releases this device's push subscription", () => {
  it("no controlling service worker: nothing to wait for", async () => {
    const { sw } = nav({ controller: false });
    expect(mayHoldPushSubscription(sw)).toBe(false);
    expect(mayHoldPushSubscription(null)).toBe(false);
    expect(await releaseThisDevicePush(sw)).toBe("none");
    expect(sw.getRegistration).not.toHaveBeenCalled();
  });

  it("a subscription is unsubscribed", async () => {
    const { sw, unsubscribe } = nav({ sub: "yes" });
    expect(await releaseThisDevicePush(sw)).toBe("released");
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("no subscription on this device", async () => {
    expect(await releaseThisDevicePush(nav({ sub: "none" }).sw)).toBe("none");
  });

  it("a browser error or refusal never blocks sign-out", async () => {
    expect(await releaseThisDevicePush(nav({ sub: "throws" }).sw)).toBe("failed");
    expect(await releaseThisDevicePush(nav({ sub: "refuses" }).sw)).toBe("failed");
  });

  it("a browser that never answers is bounded", async () => {
    expect(await releaseThisDevicePush(nav({ hang: true }).sw, 20)).toBe("timeout");
  });
});

describe("the one sign-out listener uses it, and sign-out always continues", () => {
  const src = readFileSync(resolve(__dirname, "../../components/app/intake-draft-sign-out-clear.tsx"), "utf8");
  it("forms submit after the release settles", () => {
    expect(src).toContain("void releaseThisDevicePush(sw).finally(() => form.submit());");
  });
  it("links open after the release settles, plain clicks only", () => {
    expect(src).toContain("void releaseThisDevicePush(sw).finally(() => window.location.assign(href));");
    expect(src).toMatch(/plain && !link\.target && mayHoldPushSubscription\(sw\)/);
  });
  it("waits only when a push service worker controls the page", () => {
    expect(src.match(/if \(mayHoldPushSubscription\(sw\)\)|mayHoldPushSubscription\(sw\)\) \{/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
