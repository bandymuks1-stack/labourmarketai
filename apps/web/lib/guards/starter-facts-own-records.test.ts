import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Starter facts count only the current worker's own journal records. */
const SRC = readFileSync(join(__dirname, "..", "conversation", "starter-signals.ts"), "utf8");
const body = SRC.slice(
  SRC.indexOf("export async function loadPersonStarterFacts"),
  SRC.indexOf("export async function loadCompanyStarterContext"),
);

describe("person starter facts count only the person's own records", () => {
  it("the journal count joins the caller's own worker row", () => {
    expect(body).toMatch(
      /\.from\("journal_entries"\)\s*\.select\("id, workers!inner\(profile_id\)", \{ count: "exact", head: true \}\)\s*\.eq\("workers\.profile_id", uid\)/,
    );
  });

  it("it still counts only live entries (no deleted, no superseded)", () => {
    expect(body).toMatch(/liveJournalEntriesOnly\(\s*c\s*\.from\("journal_entries"\)/);
  });

  it("no journal count in the person facts is left unscoped", () => {
    expect(body).not.toMatch(/\.from\("journal_entries"\)\.select\("id", \{ count: "exact", head: true \}\)/);
  });

  it("the skills count keeps its own-row scope", () => {
    expect(body).toMatch(/\.from\("worker_skills"\)\s*\.select\("id, workers!inner\(profile_id\)"[^)]*\)\s*\.eq\("workers\.profile_id", uid\)/);
  });
});
