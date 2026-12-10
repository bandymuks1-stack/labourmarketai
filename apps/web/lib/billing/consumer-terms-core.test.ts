import { describe, expect, it } from "vitest";

import {
  CONSUMER_TERMS,
  consumerPriceMatches,
  evaluateConsumerAcceptance,
  personAddOnPreContract,
  withdrawalDeadline,
} from "@/lib/billing/consumer-terms-core";
import { PLATFORM_OPERATOR } from "@/lib/legal/entity-identity";

const TERMS = { slug: "consumer-terms", version: "v1", documentSha256: "a".repeat(64), path: "/legal/consumer-terms" };
const ask = (o: Record<string, unknown> = {}) =>
  evaluateConsumerAcceptance({ terms: TERMS, acceptedTermsVersion: "v1", immediateStartRequested: true, ...o });

describe("consumer terms", () => {
  it("are not published, so every consumer order is refused", () => {
    expect(CONSUMER_TERMS).toBeNull();
    expect(ask({ terms: CONSUMER_TERMS })).toEqual({ ok: false, status: 403, reason: "consumer_checkout_not_offered" });
  });
  it("an order needs the version in force and an express request to start now", () => {
    expect(ask()).toEqual({ ok: true, terms: TERMS });
    expect(ask({ acceptedTermsVersion: null })).toMatchObject({ reason: "terms_not_accepted" });
    expect(ask({ acceptedTermsVersion: "v0" })).toMatchObject({ status: 409, reason: "terms_version_stale" });
    for (const v of [undefined, false, "true", 1]) {
      expect(ask({ immediateStartRequested: v })).toMatchObject({ reason: "immediate_start_required" });
    }
  });
});

describe("pre-contract information", () => {
  it("names the operator as seller, the gross price, renewal and 14 days", () => {
    expect(personAddOnPreContract("person_ai_plus", "year")).toEqual({
      seller: PLATFORM_OPERATOR, slug: "person_ai_plus", currency: "EUR", grossCents: 2499, vat: "included",
      interval: "year", renewsAutomatically: true, withdrawalDays: 14,
    });
    expect(personAddOnPreContract("person_cv_languages", "month")?.grossCents).toBe(249);
    expect(personAddOnPreContract("person_ai_cv_bundle", "month")?.grossCents).toBe(399);
  });
  it("an interval without an approved price, or an unknown add-on, is not sold", () => {
    expect(personAddOnPreContract("person_cv_languages", "year")).toBeNull();
    expect(personAddOnPreContract("nope", "month")).toBeNull();
  });
});

describe("withdrawal deadline", () => {
  it("does not count the contract day and runs to the end of day 14", () => {
    expect(withdrawalDeadline(new Date("2026-12-10T08:00:00Z")).toISOString()).toBe("2026-12-24T23:59:59.000Z");
  });
  it("a weekend end runs to Monday, across a year end too", () => {
    expect(withdrawalDeadline(new Date("2026-12-12T23:30:00Z")).toISOString()).toBe("2026-12-28T23:59:59.000Z");
    expect(withdrawalDeadline(new Date("2026-12-19T00:00:00Z")).toISOString()).toBe("2027-01-04T23:59:59.000Z");
  });
});

describe("the charged price is the shown gross price", () => {
  const want = { grossCents: 299, interval: "month" as const };
  const price = { unitAmountCents: 299, currency: "eur", interval: "month", intervalCount: 1, taxBehavior: "inclusive", active: true };
  it("exact match only", () => {
    expect(consumerPriceMatches(want, price)).toBe(true);
    for (const o of [{ unitAmountCents: 300 }, { unitAmountCents: null }, { currency: "usd" }, { currency: null }, { interval: "year" },
      { interval: null }, { intervalCount: 3 }, { taxBehavior: "exclusive" }, { taxBehavior: "unspecified" }, { taxBehavior: null }, { active: false }]) {
      expect(consumerPriceMatches(want, { ...price, ...o }), JSON.stringify(o)).toBe(false);
    }
  });
});
