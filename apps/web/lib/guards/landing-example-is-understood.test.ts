import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { classifyIntent } from "@/lib/conversation/intent-router";

/**
 * The example in the landing's one field is what a visitor types first. The
 * product must understand it in their own language at once, with no extra
 * question: shortening it for a phone once made two languages unclear.
 */
const DIR = join(__dirname, "..", "..", "messages");
/** "Pvz., ", "E.g. ", "Z. B. ", "Напр., " …: said to the reader, not typed. */
const LEAD_IN = /^(?:Pvz\.,|E\.g\.|Z\. B\.|Np\.|Bijv\.|T\.ex\.|F\.eks\.|Напр\.,|Наприклад,) /u;

describe("the landing's example is understood in every language", () => {
  // Languages without an own landing show the English one; they have no key here.
  const examples = readdirSync(DIR)
    .filter((f) => /^[a-z]{2}\.json$/.test(f))
    .map((f) => [f, JSON.parse(readFileSync(join(DIR, f), "utf8")).landing?.entry?.placeholder] as const)
    .filter((e): e is readonly [string, string] => typeof e[1] === "string");

  it("the examples were read", () => expect(examples.length).toBeGreaterThanOrEqual(9));

  for (const [file, placeholder] of examples) {
    it(file, () => {
      expect(placeholder).toMatch(LEAD_IN);
      const typed = placeholder.replace(LEAD_IN, "");
      expect(classifyIntent(typed).intent, typed).toBe("need-workers");
    });
  }
});
