import "server-only";

import { normalizeViesResponse, type ViesLookup } from "@/lib/billing/sale-record-core";

/**
 * VIES lookup (owner decision 2026-12-09): reverse charge is recorded only
 * after a VIES-valid result — Stripe alone accepts any well-formed number.
 * One READ of the European Commission's public VIES REST service per business
 * sale with a VAT number in another EU state. Bounded (5 s); any failure is
 * `unavailable` (the sale is then recorded as a consumer-for-VAT sale and
 * flagged for review — never as reverse charge). Injectable: the webhook uses
 * this default, tests pass a double (no live call in any test).
 */
export const VIES_REST_BASE = "https://ec.europa.eu/taxation_customs/vies/rest-api/ms";

export function createViesLookup(fetchImpl: typeof fetch = fetch, timeoutMs = 5_000): ViesLookup {
  return async ({ countryCode, number }) => {
    // Never a live call under the test runner: a test passes its own double.
    if (fetchImpl === globalThis.fetch && process.env.VITEST) return "unavailable";
    if (!/^[A-Z]{2}$/.test(countryCode) || !/^[0-9A-Z+*]{2,14}$/.test(number)) return "unavailable";
    try {
      const res = await fetchImpl(`${VIES_REST_BASE}/${countryCode}/vat/${number}`, {
        method: "GET", cache: "no-store", redirect: "error",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok || res.redirected) return "unavailable";
      const result: unknown = await res.json();
      if (!result || typeof result !== "object" || Array.isArray(result)) return "unavailable";
      // EC responses can echo the requested country and/or VAT number. Never
      // apply a response for a different business to this payment.
      const echo = result as Record<string, unknown>;
      if ("countryCode" in echo && echo.countryCode !== countryCode &&
          !(countryCode === "EL" && echo.countryCode === "GR")) return "unavailable";
      if ("vatNumber" in echo) {
        if (typeof echo.vatNumber !== "string") return "unavailable";
        const value = echo.vatNumber.replace(/[\s.-]/g, "").toUpperCase();
        if (value !== number && value !== countryCode + number &&
            !(countryCode === "EL" && value === "GR" + number)) return "unavailable";
      }
      return normalizeViesResponse(result);
    } catch {
      return "unavailable";
    }
  };
}
