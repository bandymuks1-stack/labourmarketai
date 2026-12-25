import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Design QA 2026-12-20 (V5, decision 0032): the /for-companies hero said the
 * inquiry is free "even without an account", a near-copy of the banned "No
 * account needed" note. The hero keeps what the visitor needs — what to
 * describe, that the inquiry is free, and what an account adds — and drops
 * the account remark in every catalogue that carried it.
 */
const dir = join(process.cwd(), "messages");
const NO_ACCOUNT =
  /be paskyros|no account|kein Konto|zonder account|ingen konto|inget konto|nie wymaga konta|без аккаунта|без облікового запису/i;
const FREE = /nemokam|free|kostenlos|gratis|bezpłatn|бесплатн|безкоштовн/i;

describe("/for-companies hero subcopy carries no account remark", () => {
  const catalogues = readdirSync(dir).filter((f) => f.endsWith(".json"));

  it("no locale says the inquiry needs no account", () => {
    expect(catalogues.length).toBeGreaterThan(5);
    for (const file of catalogues) {
      const sub = JSON.parse(readFileSync(join(dir, file), "utf8")).pages.companies.subcopy as string;
      expect(sub, file).not.toMatch(NO_ACCOUNT);
    }
  });

  it("every translated locale still says the inquiry is free", () => {
    for (const file of catalogues) {
      const sub = JSON.parse(readFileSync(join(dir, file), "utf8")).pages.companies.subcopy as string;
      if (sub.startsWith("[EN]")) continue;
      expect(sub, file).toMatch(FREE);
      // Said once, as in the LT master: "free … a free account" read as noise.
      expect(sub.match(new RegExp(FREE.source, "gi")) ?? [], file).toHaveLength(1);
    }
  });
});
