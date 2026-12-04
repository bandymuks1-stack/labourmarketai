import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `trackSignupCompleted` (lib/telemetry/task.ts): the device claim is saved
 * only AFTER the server accepted the row, holds only a time (nothing
 * account-derived), and stops a reload or second tab inside the window.
 */

const recordMock = vi.fn();
vi.mock("@/lib/telemetry/actions", () => ({
  recordTelemetryEvent: (...args: unknown[]) => recordMock(...args),
}));
vi.mock("@/lib/consent/analytics-consent", () => ({ hasAnalyticsConsent: () => true }));

import { SIGNUP_CLAIM_TTL_MS, trackSignupCompleted } from "@/lib/telemetry/task";

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

beforeEach(() => {
  store.clear();
  recordMock.mockReset();
  (globalThis as { window?: unknown }).window = {
    localStorage: storage,
    sessionStorage: storage,
    location: { hostname: "labourmarket.ai" },
  };
  (globalThis as { document?: unknown }).document = { location: { pathname: "/lt/onboarding" } };
});
afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
});

const T = Date.parse("2026-12-04T10:00:00Z");

describe("signup_completed device claim", () => {
  it("a failed write saves no claim, so the next visit still sends it", async () => {
    recordMock.mockResolvedValueOnce({ ok: false, code: "insert_failed", message: "x" });
    expect(await trackSignupCompleted("signup_completed", { surface: "google" }, T)).toBe(false);
    expect([...store.keys()].some((k) => k.startsWith("lm.funnel.signup_completed"))).toBe(false);

    recordMock.mockResolvedValueOnce({ ok: true });
    expect(await trackSignupCompleted("signup_completed", { surface: "google" }, T + 1000)).toBe(true);
    expect(recordMock).toHaveBeenCalledTimes(2);
    expect(recordMock.mock.calls[1][0]).toMatchObject({ eventName: "signup_completed" });
  });

  it("after a successful write, a reload inside the window sends nothing; the claim holds only a time", async () => {
    recordMock.mockResolvedValue({ ok: true });
    expect(await trackSignupCompleted("signup_completed", { surface: "email" }, T)).toBe(true);
    expect(await trackSignupCompleted("signup_completed", { surface: "email" }, T + 60_000)).toBe(false);
    expect(recordMock).toHaveBeenCalledTimes(1);
    expect(store.get("lm.funnel.signup_completed.v2")).toBe(String(T));
  });

  it("a later signup on the same device, past the window, is sent", async () => {
    recordMock.mockResolvedValue({ ok: true });
    await trackSignupCompleted("signup_completed", { surface: "email" }, T);
    expect(await trackSignupCompleted("signup_completed", { surface: "google" }, T + SIGNUP_CLAIM_TTL_MS + 1)).toBe(true);
    expect(recordMock).toHaveBeenCalledTimes(2);
  });

  it("a rejected call resolves false and never throws", async () => {
    recordMock.mockRejectedValueOnce(new Error("network"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(trackSignupCompleted("signup_completed", { surface: "google" }, T)).resolves.toBe(false);
    warn.mockRestore();
  });
});
