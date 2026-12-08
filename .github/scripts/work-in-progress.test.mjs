import assert from "node:assert/strict";
import test from "node:test";
import { evaluateAdmission, readClaims } from "./work-in-progress.mjs";

const owner = "owner";
const sha = "a".repeat(40);
const context = {
  owner, item: "OI-12", branch: "fix/one", coordination: "| OI-12 | One |",
  functions: "| 2.13 | Existing function |", now: Date.parse("2026-12-05T11:00:00Z"),
};
const claim = { item: "OI-12", branch: "fix/one", session: "s1", state: "ACTIVE" };
const headRepo = { full_name: "bandymuks1-stack/labourmarketai" };
const openedAt = "2026-12-05T10:00:00Z";
const pr = { number: 4023, head: { ref: claim.branch, sha, repo: headRepo },
  body: "Work item: OI-12", created_at: openedAt };
const check = (options = {}) => evaluateAdmission({ ...context, pulls: [], claims: [claim], ...options });
const backlog = Array.from({ length: 10 }, (_, n) => ({
  number: n + 1, draft: true, head: { ref: "fix/old-" + n },
}));
const active = backlog.slice(0, 5).map((_, n) => ({
  item: "OI-" + (n + 40), branch: "fix/other-" + n, session: "s" + n, state: "ACTIVE",
}));
const comment = (body, login = owner, updated = "2026-12-05T10:00:00Z") => ({
  user: { login, type: "User" }, body, created_at: "2026-12-05T10:00:00Z", updated_at: updated,
});

test("nine open PRs admit the tenth; all drafts count", () => {
  assert.deepEqual(check({ pulls: [...backlog.slice(0, 9), pr], pull: pr, action: "opened" }), []);
  assert.match(check({ pulls: [...backlog, pr], pull: pr, action: "opened" }).join(), /10 open/);
});
test("four active slots admit a fifth reservation; a sixth is rejected", () => {
  assert.deepEqual(check({ claims: active.slice(0, 4), reserving: true }), []);
  assert.match(check({ claims: active, reserving: true }).join(), /5 active/);
  assert.deepEqual(check({ claims: [...active.slice(0, 4), claim] }), []);
  assert.match(check({ claims: [...active, claim] }).join(), /5 active/);
});
test("waiting work frees its active slot and keeps its open PR", () => {
  const waiting = { ...active[0], state: "WAITING" };
  assert.deepEqual(check({ claims: [waiting, ...active.slice(1), claim] }), []);
  assert.match(check({ pulls: backlog, claims: [waiting, claim] }).join(), /10 open/);
});
test("register, claim and duplicate branch or item checks", () => {
  assert.match(check({ item: "OI-13", claims: [] }).join(), /existing register/);
  assert.match(check({ claims: [] }).join(), /one ACTIVE/);
  assert.match(check({ pulls: [{ ...pr, number: 88 }] }).join(), /existing open PR/);
  assert.match(check({ claims: [claim, { ...claim, branch: "fix/other" }] }).join(), /coordination claim/);
  assert.match(check({ claims: [claim, claim] }).join(), /one ACTIVE/);
  assert.deepEqual(check({ item: "FN-2.13", claims: [{ ...claim, item: "FN-2.13" }] }), []);
});
test("legacy repairs and admitted remediation continue; reopening must qualify", () => {
  const old = { ...pr, number: 3900 };
  assert.deepEqual(check({ pulls: backlog, claims: active, pull: old, action: "synchronize" }), []);
  assert.match(check({ pulls: backlog, pull: old, action: "reopened" }).join(), /10 open/);
  assert.deepEqual(check({ pulls: backlog, claims: [{ ...claim, state: "WAITING", pull: pr.number, openedAt }], pull: pr, action: "synchronize" }), []);
});
test("incident exception requires an unedited owner comment scoped to the claim and SHA", () => {
  const approval = "owner-wip-incident OI-12 " + sha + " 2026-12-05T12:00:00Z";
  const inputs = { pull: pr, action: "opened", pulls: backlog, claims: [...active, claim] };
  assert.deepEqual(check({ ...inputs, comments: [comment(approval)] }), []);
  for (const bad of [comment(approval, "other"), comment(approval, owner, "2026-12-05T10:05:00Z"),
    comment(approval.replace(sha, "b".repeat(40))), comment(approval.replace("12:00", "10:30"))]) {
    assert.match(check({ ...inputs, comments: [bad] }).join(), /10 open/);
  }
  assert.deepEqual(check({ pulls: backlog, claims: active, reserving: true,
    comments: [comment("owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z")] }), []);
});
test("only the configured owner can publish lane claims", () => {
  assert.deepEqual(readClaims([
    comment("WIP: OI-12 fix/one s1 ACTIVE #4023@2026-12-05T10:00:00Z"),
    comment("WIP: OI-13 fix/two s2 DONE"),
    comment("WIP: OI-14 fix/three s3 ACTIVE", "other"),
  ], owner), [{ ...claim, pull: 4023, openedAt }]);
});

test("reopened PRs cannot rely on stale admission and forks cannot borrow a claim", () => {
  const reopenedAt = "2026-12-05T11:01:00Z";
  const old = { ...pr, number: 3900 };
  assert.match(check({ pulls: backlog, pull: old, action: "synchronize", reopened: true, openedAt: reopenedAt,
    claims: [{ ...claim, pull: old.number, openedAt }] }).join(), /10 open/);
  const fork = { ...pr, head: { ...pr.head, repo: { full_name: "someone/fork" } } };
  assert.match(check({ pull: fork, action: "opened" }).join(), /project repository/);
  assert.deepEqual(check({ pulls: [{ ...fork, number: 4024 }] }), []);
});

test("resuming work keeps the open backlog unblocked and uses the next active slot", () => {
  const legacy = { ...pr, number: 3900 };
  const waiting = { ...claim, pull: legacy.number, state: "WAITING", openedAt };
  const inputs = { pull: legacy, pulls: backlog, resuming: true };
  assert.deepEqual(check({ ...inputs, claims: [...active.slice(0, 4), waiting] }), []);
  assert.match(check({ ...inputs, claims: [...active, waiting] }).join(), /5 active/);
  assert.deepEqual(check({ ...inputs, claims: [...active.slice(0, 4), { ...waiting, state: "ACTIVE" }] }), []);
  assert.match(check({ ...inputs, reopened: true, openedAt: "2026-12-05T12:00:00Z", claims: [waiting] }).join(), /completed admission/);
  assert.match(check({ pull: pr, resuming: true }).join(), /completed admission/);
  assert.deepEqual(check({ pull: pr, resuming: true, claims: [{ ...waiting, pull: pr.number }] }), []);
});


test("unopened reservations consume capacity once and only their session can use them", () => {
  const reserved = { ...active[0], branch: "fix/reserved" };
  assert.match(check({ pulls: backlog.slice(0, 9), claims: [reserved], reserving: true }).join(), /10 open/);
  const ownPull = { number: 22, head: { ref: reserved.branch, repo: headRepo }, body: "Work item: " + reserved.item };
  assert.deepEqual(check({ pulls: [...backlog.slice(0, 8), ownPull], claims: [reserved], reserving: true }), []);
  assert.match(check({ session: "unrelated" }).join(), /different session/);
  assert.deepEqual(check({ session: claim.session }), []);
  assert.throws(() => readClaims([comment("WIP: invalid")], owner), /Malformed claim/);
});

test("only the assigned session can resume a waiting claim and the fifth active slot cannot be reused", () => {
  const waiting = { ...claim, state: "WAITING", pull: pr.number, openedAt };
  const resume = { pull: pr, resuming: true, session: claim.session, pulls: backlog };
  assert.deepEqual(check({ ...resume, claims: [...active.slice(0, 4), waiting] }), []);
  assert.match(check({ ...resume, claims: [waiting], session: "other" }).join(), /different session/);
  assert.match(check({ ...resume, claims: [...active, waiting] }).join(), /5 active/);
  assert.match(check({ claims: [waiting], session: claim.session }).join(), /one ACTIVE/);
});

test("an incident cannot transfer a claim or excuse a duplicate branch", () => {
  const approval = comment("owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z");
  const inputs = { pulls: backlog, comments: [approval] };
  assert.match(check({ ...inputs, session: "other" }).join(), /different session/);
  assert.match(check({ ...inputs, claims: [{ ...claim, item: "OI-13" }] }).join(), /coordination claim/);
});

// Coordinator identity (owner order 2026-12-08): a separate GitHub App
// administers lane claims and at most two live, 12-hour exceptions, posted
// only on the coordination issue.
const bot = "lm-coordinator[bot]";
const botComment = (body, { created = "2026-12-05T10:00:00Z", updated = created, id = 1, login = bot, type = "Bot" } = {}) => ({
  id, user: { login, type }, body, created_at: created, updated_at: updated,
});
const incident = (shaValue = sha, expiry = "2026-12-05T21:00:00Z", number = 4023) =>
  "coordinator-wip-incident OI-12 #" + number + " " + shaValue + " " + expiry;
const full = { pull: pr, action: "opened", pulls: backlog, claims: [...active, claim] };

test("the coordinator App can publish lane claims; other bots and an empty login cannot", () => {
  const line = "WIP: OI-12 fix/one s1 ACTIVE #4023@2026-12-05T10:00:00Z";
  assert.deepEqual(readClaims([botComment(line)], owner), [{ ...claim, pull: 4023, openedAt }]);
  assert.deepEqual(readClaims([botComment(line, { login: "other-app[bot]" })], owner), []);
  assert.deepEqual(readClaims([botComment(line, { type: "User" })], owner), []);
  assert.deepEqual(readClaims([botComment(line)], owner, ""), []);
});

test("a coordinator reservation on the coordination issue admits a reserved branch", () => {
  const reserve = botComment("coordinator-wip-reserve OI-12 fix/one 2026-12-05T21:00:00Z");
  const inputs = { pulls: backlog, claims: active, reserving: true };
  assert.deepEqual(check({ ...inputs, laneComments: [reserve] }), []);
  assert.match(check({ ...inputs, laneComments: [botComment("coordinator-wip-reserve OI-12 fix/two 2026-12-05T21:00:00Z")] }).join(), /10 open/);
  assert.match(check({ ...inputs, laneComments: [reserve], coordinator: "" }).join(), /10 open/);
});

test("a coordinator incident binds to the exact PR, head SHA, 12 hours and an unedited lane comment", () => {
  assert.deepEqual(check({ ...full, laneComments: [botComment(incident())] }), []);
  for (const bad of [
    botComment(incident("b".repeat(40))),
    botComment(incident(sha, "2026-12-05T21:00:00Z", 4024)),
    botComment(incident(sha, "2026-12-05T22:30:00Z")),
    botComment(incident(sha, "2026-12-05T10:30:00Z")),
    botComment(incident(), { updated: "2026-12-05T10:05:00Z" }),
    botComment(incident(), { login: "other-app[bot]" }),
    botComment(incident(), { type: "User" }),
  ]) {
    assert.match(check({ ...full, laneComments: [bad] }).join(), /10 open/);
  }
  // Posted on the PR instead of the coordination issue: not counted.
  assert.match(check({ ...full, comments: [botComment(incident())] }).join(), /10 open/);
  assert.match(check({ ...full, laneComments: [botComment(incident())], coordinator: "" }).join(), /10 open/);
  const fork = { ...pr, head: { ...pr.head, repo: { full_name: "someone/fork" } } };
  assert.match(check({ ...full, pull: fork, laneComments: [botComment(incident())] }).join(), /project repository/);
});

test("at most two coordinator exceptions are live; the oldest two win", () => {
  const others = [
    botComment("coordinator-wip-reserve OI-40 fix/x 2026-12-05T20:00:00Z", { created: "2026-12-05T09:00:00Z", id: 1 }),
    botComment("coordinator-wip-reserve OI-41 fix/y 2026-12-05T20:00:00Z", { created: "2026-12-05T09:30:00Z", id: 2 }),
  ];
  const ours = botComment(incident(), { id: 3 });
  assert.match(check({ ...full, laneComments: [...others, ours] }).join(), /10 open/);
  const expired = botComment("coordinator-wip-reserve OI-41 fix/y 2026-12-05T10:30:00Z", { created: "2026-12-05T09:30:00Z", id: 2 });
  assert.deepEqual(check({ ...full, laneComments: [others[0], expired, ours] }), []);
  const oldest = botComment(incident(sha, "2026-12-05T19:00:00Z"), { created: "2026-12-05T08:00:00Z", id: 0 });
  assert.deepEqual(check({ ...full, laneComments: [...others, oldest] }), []);
});

test("the coordinator's owner lines never count as the owner's", () => {
  const ownerIncident = "owner-wip-incident OI-12 " + sha + " 2026-12-05T12:00:00Z";
  assert.match(check({ ...full, comments: [botComment(ownerIncident)], laneComments: [botComment(ownerIncident)] }).join(), /10 open/);
  assert.match(check({ pulls: backlog, claims: active, reserving: true,
    comments: [botComment("owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z")] }).join(), /10 open/);
});

test("an expired coordinator incident keeps its slot while its PR is open, so expiries cannot be chained", () => {
  const first = botComment("coordinator-wip-incident OI-40 #1 " + "c".repeat(40) + " 2026-12-05T08:30:00Z",
    { created: "2026-12-05T07:00:00Z", id: 1 });
  const second = botComment("coordinator-wip-incident OI-41 #2 " + "d".repeat(40) + " 2026-12-05T09:30:00Z",
    { created: "2026-12-05T08:00:00Z", id: 2 });
  const ours = botComment(incident(), { id: 3 });
  // #1 and #2 are still open (in the backlog): the third incident is refused.
  assert.match(check({ ...full, laneComments: [first, second, ours] }).join(), /10 open/);
  // #1 closed or merged: its slot frees and the new incident admits.
  const filler = { number: 99, draft: true, head: { ref: "fix/old-x" } };
  assert.deepEqual(check({ ...full, pulls: [...backlog.slice(1), filler], laneComments: [first, second, ours] }), []);
  // An expired reserve frees its slot at expiry.
  const expiredReserve = botComment("coordinator-wip-reserve OI-42 fix/z 2026-12-05T09:30:00Z",
    { created: "2026-12-05T08:00:00Z", id: 2 });
  assert.deepEqual(check({ ...full, laneComments: [first, expiredReserve, ours] }), []);
});

test("a coordinator exception needs an expiry at least one hour after the comment", () => {
  const short = botComment(incident(sha, "2026-12-05T11:20:00Z"), { created: "2026-12-05T10:30:00Z" });
  assert.match(check({ ...full, laneComments: [short] }).join(), /10 open/);
  const hour = botComment(incident(sha, "2026-12-05T11:30:00Z"), { created: "2026-12-05T10:30:00Z" });
  assert.deepEqual(check({ ...full, laneComments: [hour] }), []);
});

test("Dependabot PRs use no agent open or active slot", () => {
  const dependabot = backlog.map((entry, n) => ({ ...entry, number: 200 + n,
    head: { ref: "dependabot/npm/x-" + n, repo: headRepo }, user: { login: "dependabot[bot]", type: "Bot" } }));
  assert.deepEqual(check({ pulls: [...dependabot, ...backlog.slice(0, 9), pr], pull: pr, action: "opened" }), []);
  assert.deepEqual(check({ pulls: dependabot, claims: [...active.slice(0, 4), claim] }), []);
  // A look-alike that is not GitHub's Dependabot bot still counts.
  const lookalike = dependabot.map((entry) => ({ ...entry, user: { login: "dependabot[bot]", type: "User" } }));
  assert.match(check({ pulls: [...lookalike, pr], pull: pr, action: "opened" }).join(), /10 open/);
});

test("a coordinator exception admits only below the coordinator's own open-PR ceiling", () => {
  const botPulls = (count) => Array.from({ length: count }, (_, n) => ({
    number: 300 + n, draft: false, head: { ref: "fix/bot-" + n, repo: headRepo }, user: { login: bot, type: "Bot" },
  }));
  const reserve = botComment("coordinator-wip-reserve OI-12 fix/one 2026-12-05T21:00:00Z");
  // At the ceiling (10 + 2 open coordinator PRs): refused, even with no other live exception.
  assert.match(check({ pulls: botPulls(12), claims: active, reserving: true, laneComments: [reserve] }).join(), /10 open/);
  assert.match(check({ ...full, pulls: botPulls(12), laneComments: [botComment(incident())] }).join(), /10 open/);
  // Below it: admitted.
  assert.deepEqual(check({ pulls: botPulls(11), claims: active, reserving: true, laneComments: [reserve] }), []);
  assert.deepEqual(check({ ...full, pulls: botPulls(11), laneComments: [botComment(incident())] }), []);
  // The PR being judged does not count toward its own ceiling.
  const ownBotPr = { ...pr, user: { login: bot, type: "Bot" } };
  assert.deepEqual(check({ ...full, pull: ownBotPr, pulls: [...botPulls(11), ownBotPr], laneComments: [botComment(incident())] }), []);
});
