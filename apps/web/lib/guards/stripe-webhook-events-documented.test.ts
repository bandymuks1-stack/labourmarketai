import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { HANDLED_EVENT_TYPES } from "@/lib/billing/webhook-core";

/**
 * Stripe delivers only the events an endpoint is subscribed to. An event the
 * code handles but the owner's list omits never arrives, and nothing fails:
 * a delayed payment would simply never be granted. Both owner documents must
 * therefore name exactly the events the code acts on.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), "utf8");
/** Any quoted dotted name: an event family nobody thought of must count too. */
const EVENT = /["'`]([a-z][a-z_]*(?:\.[a-z_]+)+)["'`]/g;
const events = (text: string): string[] => [...new Set([...text.matchAll(EVENT)].map((m) => m[1]))].sort();

const route = read("apps", "web", "app", "api", "billing", "webhook", "route.ts");
// What the running code compares against, not what its source looks like.
const handled = [...HANDLED_EVENT_TYPES].sort();
const creditNotes = events(route).filter((e) => e.startsWith("credit_note."));
const expected = [...handled, ...creditNotes].sort();

describe("the owner's Stripe event lists", () => {
  it("the code's own list was read", () => {
    expect(handled.length).toBeGreaterThan(10);
    expect(creditNotes).toEqual(["credit_note.created", "credit_note.updated", "credit_note.voided"]);
  });

  it("the TEST pilot package names every event the code acts on, and no other", () => {
    const doc = read("docs", "billing", "STRIPE_TEST_ENV_OWNER_PACKAGE.md");
    const list = doc.slice(doc.indexOf("<!-- webhook-events:start -->"), doc.indexOf("<!-- webhook-events:end -->"));
    // Only what the reader sees: a bullet hidden in a comment is not an instruction.
    const shown = list.replace(/<!--[\s\S]*?-->/g, "").split("\n").filter((l) => /^\s*[-*+] /.test(l)).join("\n");
    expect(events(shown)).toEqual(expected);
  });

  it("the LIVE gate document names the same events in its webhook step", () => {
    const step = read("docs", "human-gates", "payments-price-table-gate.md")
      .split("\n")
      .find((l) => l.startsWith("3. **Stripe") && l.includes("Webhooks"));
    expect(events(step ?? "")).toEqual(expected);
  });
});
