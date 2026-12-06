import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { EVIDENCE_IMPORT_SOURCE_LANGUAGES } from "./source-languages";

const MIGRATIONS = join(__dirname, "..", "..", "..", "..", "supabase", "migrations");

describe("evidence import source languages = the database CHECK", () => {
  it("matches the newest migration that declares the source_language CHECK", () => {
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
    let set: string[] | null = null;
    for (const f of files) {
      const sql = readFileSync(join(MIGRATIONS, f), "utf8");
      const m = /source_language[^;]*?check\s*\(\s*source_language\s+in\s*\(([^)]*)\)/i.exec(sql);
      if (m) set = [...m[1].matchAll(/'([a-z]{2})'/g)].map((x) => x[1]);
    }
    expect(set, "no source_language CHECK found").not.toBeNull();
    expect([...EVIDENCE_IMPORT_SOURCE_LANGUAGES].sort()).toEqual([...set!].sort());
  });
});
