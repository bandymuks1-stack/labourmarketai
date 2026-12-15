import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { MatchStatus } from "@/lib/market/match-v1";
import type { CandidateActionabilityV1 } from "@/lib/scouting/candidate-actionability";
import {
  PREPARED_SHORTLIST_MAX,
  confirmablePicks,
  prepareShortlist,
  type PreparedShortlistInput,
} from "@/lib/scouting/prepared-shortlist";
import type { ShortlistStatus } from "@/lib/scouting/scout-safe-view";

const ACTIONABLE: CandidateActionabilityV1 = { kind: "actionable" };

function cand(
  workerId: string,
  status: MatchStatus = "strong",
  shortlistStatus: ShortlistStatus | null = null,
  actionability: CandidateActionabilityV1 = ACTIONABLE,
): PreparedShortlistInput {
  return { workerId, match: { status }, shortlistStatus, actionability };
}

describe("prepareShortlist — who the platform proposes", () => {
  it("keeps the scouting order and the fit verdict", () => {
    const picks = prepareShortlist([cand("a", "strong"), cand("b", "possible")]);
    expect(picks).toEqual([
      { workerId: "a", status: "strong" },
      { workerId: "b", status: "possible" },
    ]);
  });

  it("never proposes a weak or unknown fit", () => {
    const picks = prepareShortlist([
      cand("weak", "weak"),
      cand("unknown", "insufficient_data"),
      cand("ok", "possible"),
    ]);
    expect(picks.map((p) => p.workerId)).toEqual(["ok"]);
  });

  it("never proposes someone the company already decided on", () => {
    const picks = prepareShortlist([
      cand("saved", "strong", "saved"),
      cand("notfit", "strong", "not_fit"),
      cand("reviewed", "strong", "reviewed"),
      cand("fresh", "strong"),
    ]);
    expect(picks.map((p) => p.workerId)).toEqual(["fresh"]);
  });

  it("never proposes a person no employer action is allowed on", () => {
    const picks = prepareShortlist([
      cand("withdrew", "strong", null, { kind: "not_actionable", reason: "worker_withdrew_interest" }),
      cand("hidden", "strong", null, { kind: "not_actionable", reason: "worker_not_discoverable" }),
      cand("later", "strong", null, {
        kind: "actionable_later",
        reason: "available_from_after_need_start",
        availableFrom: "2027-03-01",
      }),
    ]);
    // Available later is still a real candidate (the card says when).
    expect(picks.map((p) => p.workerId)).toEqual(["later"]);
  });

  it("is capped and lists each person once", () => {
    const many = Array.from({ length: 12 }, (_, i) => cand(`w${i}`));
    expect(prepareShortlist(many)).toHaveLength(PREPARED_SHORTLIST_MAX);
    expect(prepareShortlist([cand("a"), cand("a"), cand("b")]).map((p) => p.workerId)).toEqual(["a", "b"]);
    expect(prepareShortlist(many, { max: 2 })).toHaveLength(2);
    expect(prepareShortlist(many, { max: 0 })).toEqual([]);
  });

  it("proposes nobody when the shortlist could not be read", () => {
    expect(prepareShortlist([cand("a")], { shortlistUnreadable: true })).toEqual([]);
  });

  it("proposes nobody from an empty list", () => {
    expect(prepareShortlist([])).toEqual([]);
  });
});

describe("confirmablePicks — the confirm never trusts the client", () => {
  const fresh = prepareShortlist([cand("a"), cand("b"), cand("c")]);

  it("keeps only ids the fresh proposal still contains, in its order, once", () => {
    expect(confirmablePicks(["c", "a", "a", "x"], fresh)).toEqual(["a", "c"]);
  });

  it("drops non-string and empty ids", () => {
    expect(confirmablePicks([null, 7, "", { id: "a" }, "b"], fresh)).toEqual(["b"]);
  });

  it("writes nothing when the person was decided on meanwhile", () => {
    const after = prepareShortlist([cand("a", "strong", "not_fit"), cand("b"), cand("c")]);
    expect(confirmablePicks(["a"], after)).toEqual([]);
  });
});

describe("the confirm path is the existing shortlist write", () => {
  const read = (rel: string) => readFileSync(join(__dirname, "..", "..", rel), "utf8");

  it("re-selects on the server and writes only through setShortlist as 'saved'", () => {
    const src = read("lib/scouting/scouting-actions.ts");
    const action = src.slice(src.indexOf("export async function savePreparedShortlistAction"));
    expect(action).toMatch(/runScouting\(requestId\)/);
    expect(action).toMatch(/prepareShortlist\(scout\.candidates/);
    expect(action).toMatch(/confirmablePicks\(workerIds, fresh\)/);
    expect(action).toMatch(/setShortlist\(\{ requestId, workerId, status: "saved" \}\)/);
    expect(action).not.toMatch(/\.from\(/);
  });

  it("the scouting page offers it only for the owner's own open need", () => {
    const page = read("app/[locale]/dashboard/company/scouting/page.tsx");
    expect(page).toMatch(/!actsForClient && needOpen\s*\?\s*prepareShortlist\(/);
    expect(page).toMatch(/<PreparedShortlistPanel/);
  });
});
