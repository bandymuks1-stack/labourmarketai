import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * RED 20261201110000 (prepared 2026-12-01, NOT applied): the public company-need
 * intake admits 'uk' once Ukrainian is activated (owner decision 2026-12-01,
 * PR #3892). It must change exactly one line of the applied 20261110140000
 * definition, and its rollback must restore that definition byte for byte.
 */
const REPO = join(__dirname, "..", "..", "..", "..");
const norm = (s: string): string => s.replace(/\r\n/g, "\n");
const read = (...p: string[]): string => norm(readFileSync(join(REPO, ...p), "utf8"));
const NAME = "20261201110000_company_need_intake_locale_uk_v1";
const PREVIOUS = "20261110140000_company_need_intake_keep_locale_v1";
const statement = (sql: string): string => {
  const i = sql.indexOf("create or replace function public.submit_company_need_public_v1(");
  expect(i, "function statement not found").toBeGreaterThan(-1);
  return sql.slice(i);
};
const OLD = "  if v_locale not in ('en','lt','lv','et','nl','de','da','no','sv','pl','ru') then v_locale := 'lt'; end if;";
const NEW = "  if v_locale not in ('en','lt','lv','et','nl','de','da','no','sv','pl','ru','uk') then v_locale := 'lt'; end if;";

const forward = read("supabase", "migrations", `${NAME}.sql`);
const down = read("supabase", "rollbacks", `${NAME}.down.sql`);
const previous = read("supabase", "migrations", `${PREVIOUS}.sql`);

describe("RED: the intake RPC admits 'uk' and changes nothing else", () => {
  it("adds 'uk' to the closed set; the fallback stays 'lt'", () => {
    expect(statement(forward)).toContain(NEW);
    expect(statement(forward)).not.toContain(OLD);
  });

  it("is the applied definition with exactly that one line changed", () => {
    expect(statement(previous)).toContain(OLD);
    expect(statement(forward).replace(NEW, OLD)).toBe(statement(previous));
  });

  it("the rollback restores the applied definition byte for byte", () => {
    expect(statement(down)).toBe(statement(previous));
  });

  it("carries the RED human-gate route and changes no grant, policy or ownership", () => {
    expect(forward).toMatch(/^-- @human-gate-approved/m);
    expect(forward).toMatch(/NOT applied/);
    const code = forward.replace(/--.*$/gm, "").toLowerCase();
    for (const word of ["grant ", "revoke ", "policy", "owner to", "alter function", "drop "]) {
      expect(code, `migration contains "${word}"`).not.toContain(word);
    }
  });
});
