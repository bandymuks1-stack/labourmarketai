import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * KNOWN-STATE-FIRST COUNTS ARE ABOUT THE PERSON (decision 0022 fix,
 * 2026-12-02). `loadPersonStarterFacts` answers "does this account already
 * hold something real about THIS person?". Its journal count had no owner
 * filter, so it counted every entry the caller's RLS lets them read. On
 * production, an organization owner with no entries of their own was counted
 * as holding 201 — their team's records. Every count in the person facts is
 * scoped to the caller's own worker row.
 */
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
