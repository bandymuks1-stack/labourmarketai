import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { QUEUE_CUTOVER, countAgentQueue, encodeCoordinatorRegister, evaluateAdmission, evaluateClaimTransition, evaluateOpeningBinding, queueBaselineDrift, queueSummary, readClaims, readWorkRegistry, registerExecutor } from "./work-in-progress.mjs";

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
  number: n + 1, state: "open", draft: true, head: { ref: "fix/old-" + n },
}));
const active = backlog.slice(0, 5).map((_, n) => ({
  item: "OI-" + (n + 40), branch: "fix/other-" + n, session: "s" + n, state: "ACTIVE",
}));
const comment = (body, login = owner, updated = "2026-12-05T10:00:00Z") => ({
  user: { id: 265228753, login, type: "User" }, performed_via_github_app: null,
  body, created_at: "2026-12-05T10:00:00Z", updated_at: updated,
});

const foreign = (body) => ({ ...comment(body), user: { id: 7, login: "other", type: "User" } });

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
    foreign("WIP: OI-14 fix/three s3 ACTIVE"),
    { ...comment("WIP: OI-15 fix/four s4 ACTIVE"), user: { id: 41898282, login: "github-actions[bot]", type: "Bot" } },
  ], owner), [{ ...claim, pull: 4023, openedAt }]);
});

test("the fifth ACTIVE slot is counted even when a foreign account posts claims, and a hidden one stops the check", () => {
  const four = active.slice(0, 4).map((c) => comment(`WIP: ${c.item} ${c.branch} ${c.session} ACTIVE`));
  const claims = readClaims([...four, foreign("WIP: OI-60 fix/foreign s9 ACTIVE")], owner);
  assert.equal(claims.length, 4);
  assert.deepEqual(check({ claims, reserving: true, claim: undefined }).filter((p) => /active slots/.test(p)), []);
  const five = [...claims, { item: "OI-61", branch: "fix/fifth", session: "s8", state: "ACTIVE" }];
  assert.match(check({ claims: five, reserving: true }).join(), /All 5 active slots/);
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
    assert.match(check({ pulls: backlog, reserving: true, claims: [], comments: [reserve] }).join(), /10 open/);
    assert.match(check({ pulls: backlog, action: "opened", pull: pr, comments: [incident] }).join(), /10 open/);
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
  const started = transition("reserve", {}, { pulls: backlog.slice(0, 9)
    .map((pull) => ({ ...pull, head: { ...pull.head, repo: headRepo } })), claims: active.slice(0, 4)
    .map((entry, i) => ({ ...entry, pull: backlog[i].number, branch: backlog[i].head.ref })) });
  assert.deepEqual(started, { problems: [], claim: { ...claim, pull: null, openedAt: null } });
  assert.deepEqual(transition("reserve", {}, { branchExists: true }).problems, ["WIP_BRANCH_EXISTS"]);
  assert.deepEqual(transition("reserve", {}, { branchExists: null }).problems, ["WIP_UNKNOWN_BRANCH"]);
  assert.match(transition("reserve", {}, { claims: active }).problems.join(), /5 active/);
  assert.match(transition("reserve", {}, { pulls: backlog }).problems.join(), /10 open/);
  assert.match(transition("reserve", {}, { pulls: backlog.slice(0, 9), claims: [active[0]] })
    .problems.join(), /10 open/);
  assert.match(transition("reserve", {},
    { pulls: backlog, comments: [comment("owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z")] })
    .problems.join(), /10 open/);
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
  const snapshot = { claims: [released, ...active.slice(0, 4)], pulls: [live, ...backlog],
    openings: { [live.number]: opening } };
  assert.deepEqual(transition("activate", {}, snapshot).claim, bound);
  assert.match(transition("activate", {}, { ...snapshot, claims: [released, ...active] })
    .problems.join(), /5 active/);
  const reopened = { ...opening, openedAt: "2026-12-07T10:00:00Z", reopened: true };
  assert.match(transition("activate", {}, { ...snapshot, openings: { [live.number]: reopened } })
    .problems.join(), /completed admission/);
  assert.deepEqual(transition("activate", {}, { ...snapshot, pulls: backlog }).problems,
    ["WIP_STALE_BINDING"]);
});

test("a legacy PR can be adopted while a new or reopened PR requires an admitted reservation", () => {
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
    assert.match(transition("reserve", {}, { pulls: [candidate], openings: { [candidate.number]: lifecycle } })
      .problems.join(), /completed admission/);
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
  assert.match(bind({ snapshot: { ...snapshot, pulls: [live, ...backlog] } }).problems.join(), /10 open/);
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
const botPr = { ...pinnedPr, number: 4029, user: { type: "Bot", login: "dependabot[bot]", id: 49699333 },
  head: { ...pinnedPr.head, ref: "dependabot/npm_and_yarn/web" } };
const registryWithQueue = (claims = [], policy = queueBaseline) =>
  readWorkRegistry([ownerLane, executorComment(claims, signedAfterCutover)], owner, { ...executor, queueBaseline: policy });

test("only the verified register enables a protected historical baseline and exact Dependabot identity", () => {
  const registry = registryWithQueue();
  const pulls = [...backlog, pinnedPr, botPr];
  for (const raw of [undefined, queueBaseline, { ...registry.queue }]) {
    // Decision B holds without a baseline; the historical backlog does not.
    assert.deepEqual(countAgentQueue({ pulls, claims: [], queue: raw }), { charged: 11, historical: 0, dependabot: 1 });
  }
  assert.deepEqual(countAgentQueue({ pulls, ...registry }), { charged: 10, historical: 1, dependabot: 1 });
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

test("resuming a parked PR needs capacity and a bound WAITING claim stays charged until closure", () => {
  const registry = registryWithQueue();
  const pulls = [...backlog, pinnedPr, botPr];
  const resume = (values = {}) => evaluateAdmission({ ...context, ...registry, pulls, pull: pinnedPr,
    branch: pin.branch, resuming: true, session: claim.session, ...values });
  assert.match(resume().join(), /10 open/);
  assert.deepEqual(resume({ pulls: pulls.slice(1) }), []);
  assert.deepEqual(resume({ resuming: false }), []); // An untouched historical PR remains reviewable.
  const changed = { ...pinnedPr, updated_at: openedAt, head: { ...pinnedPr.head, sha: "b".repeat(40) } };
  assert.match(resume({ pull: changed, resuming: false, action: "synchronize" }).join(), /signed queue activation/);
  assert.match(resume({ pull: changed, resuming: false, pulls: [changed], claims: active }).join(), /signed queue activation/);
  const own = { ...managedClaim, pull: pin.number, branch: pin.branch, openedAt: pinnedPr.created_at };
  for (const state of ["ACTIVE", "WAITING"]) {
    const bound = registryWithQueue([{ ...own, state }]);
    assert.deepEqual(countAgentQueue({ ...bound, pulls }), { charged: 11, historical: 0, dependabot: 1 });
    assert.deepEqual(resume(bound), []); // Existing admitted work can still be fixed above the cap.
  }
  const reserve = (rows, registered) => evaluateAdmission({ ...context, ...registered, pulls: rows, reserving: true });
  assert.match(reserve(pulls, registry).join(), /10 open/);
  assert.deepEqual(reserve(pulls.slice(1), registry), []);
  assert.match(reserve(pulls.slice(1), { claims: [] }).join(), /10 open/);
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
  const excess = [...Array.from({ length: 5 }, (_, i) => ({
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

test("owner queue rule: many historical PRs never block, the 11th active PR is refused", () => {
  const legacy = Array.from({ length: 15 }, (_, n) => ({ ...pinnedPr, number: 3000 + n,
    head: { ...pinnedPr.head, ref: "held/" + n } }));
  const pins = legacy.map((p) => ({ number: p.number, branch: p.head.ref, sha, seenAt: p.updated_at }));
  const registry = registryWithQueue([], { cutoverAt: QUEUE_CUTOVER, historical: pins });
  const charged = (count) => Array.from({ length: count }, (_, n) => ({ ...pinnedPr, number: 4100 + n,
    body: "Work item: OI-" + (60 + n), head: { ...pinnedPr.head, ref: "fix/q-" + n } }));
  const fresh = { ...pinnedPr, number: 4200, body: "Work item: OI-12", head: { ...pinnedPr.head, ref: claim.branch } };
  const own = [{ ...claim }];
  const admitOwn = (open) => evaluateAdmission({ ...context, queue: registry.queue, claims: own,
    pulls: [...legacy, ...open, fresh], pull: fresh, action: "opened", openedAt: fresh.created_at });
  assert.deepEqual(admitOwn(charged(9)), []);
  assert.match(admitOwn(charged(10)).join(), /10 open/);
  assert.equal(queueSummary({ queue: registry.queue, claims: own, pulls: [...legacy, ...charged(9), fresh] }),
    "active queue 10/10, historical 15, dependabot 0 (not in the 10)");
  // Without the protected baseline every legacy PR is charged (fail closed).
  assert.match(evaluateAdmission({ ...context, claims: own, pulls: [...legacy, fresh], pull: fresh,
    action: "opened", openedAt: fresh.created_at }).join(), /10 open/);
  // A new commit on a pinned PR moves it into the active queue; a closed pin only shrinks.
  const moved = { ...legacy[0], head: { ...legacy[0].head, sha: "d".repeat(40) } };
  assert.deepEqual(countAgentQueue({ ...registry, pulls: [moved, ...legacy.slice(1)] }),
    { charged: 1, historical: 14, dependabot: 0 });
  assert.deepEqual(queueBaselineDrift({ ...registry, pulls: legacy.slice(5) }), []);
  assert.deepEqual(queueBaselineDrift({ ...registry,
    pulls: [{ ...legacy[0], head: { ...legacy[0].head, ref: "swapped" } }] }), [legacy[0].number]);
});

test("decision B: exact Dependabot needs no register ID or slot; humans and other bots still do", () => {
  const deps = [4029, 4030, 4031].map((number) => ({ ...botPr, number, state: "open",
    head: { ...botPr.head, ref: "dependabot/npm_and_yarn/p" + number } }));
  const admitBot = (pull, pulls = deps) => evaluateAdmission({ ...context, item: undefined, branch: undefined,
    claims: [], pulls, pull, action: "opened", openedAt: pull.created_at });
  for (const pull of deps) assert.deepEqual(admitBot(pull), []);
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
  assert.deepEqual(countAgentQueue({ pulls: deps, claims: [] }), { charged: 0, historical: 0, dependabot: 3 });
  // An agent claim on a Dependabot branch gets no exemption from the 5 ACTIVE limit.
  assert.match(evaluateAdmission({ ...context, item: "OI-12", branch: deps[0].head.ref, claims: active,
    pulls: deps, pull: deps[0], resuming: true, session: "s9", openedAt: deps[0].created_at }).join(), /5 active/);
});

test("a recorded but disabled executor keeps both gates on the owner's lines; anything else is verified", async () => {
  const { readFileSync } = await import("node:fs");
  const list = JSON.parse(readFileSync(new URL("../protected-paths.json", import.meta.url), "utf8"));
  assert.equal(list.wipExecutor.enabled, false);
  assert.equal(registerExecutor(list.wipExecutor), undefined);
  assert.deepEqual(readWorkRegistry([ownerLane], owner, registerExecutor(list.wipExecutor)).claims, readClaims([ownerLane], owner));
  // Enabling without the App's own comment id fails closed in both gates.
  const enabled = { ...list.wipExecutor, enabled: true };
  assert.equal(registerExecutor(enabled), enabled);
  assert.throws(() => readWorkRegistry([ownerLane], owner, registerExecutor(enabled)), /WIP_COORDINATOR_CONFIG_INVALID/);
  // The owner's register comment can never stand in for the App's entry.
  const ownerComment = { ...ownerLane, id: 7458677244,
    issue_url: "https://api.github.com/repos/bandymuks1-stack/labourmarketai/issues/3265" };
  assert.throws(() => readWorkRegistry([ownerComment], owner, { ...enabled, commentId: 7458677244 }),
    /WIP_COORDINATOR_SNAPSHOT_UNVERIFIED/);
});
