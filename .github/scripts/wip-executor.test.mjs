import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { countAgentQueue, encodeCoordinatorRegister, readClaims, readWorkRegistry } from "./work-in-progress.mjs";
import {
  EXECUTOR_ACTIONS,
  BOOTSTRAP_PENDING,
  activationPreflight,
  bootstrapClaims,
  planBootstrap,
  executorConfig,
  dispatchSession,
  liveOpenings,
  nextClaims,
  nextWritableSecond,
  parseRequest,
  planWrite,
  signingKeyMatches,
  verifyWriteReceipt,
  recoveryView,
  checkRecoveryResult,
  attemptReceipt,
  requireCurrentPolicy,
  writeMoment,
  writerView,
} from "./wip-executor.mjs";

const owner = "owner";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const other = generateKeyPairSync("ed25519");
const sender = { id: 126, login: "technical-agent", type: "User" };
const config = { appId: 20, botId: 21, commentId: 22, publicKey: publicKey.export({ type: "spki", format: "pem" }),
  dispatchers: [{ ...sender, session: "s1" }] };
const repo = { id: 1243113536, full_name: "bandymuks1-stack/labourmarketai" };
const dispatch = {
  event: { sender, repository: repo },
  env: {
    GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_RUN_ATTEMPT: "1",
    GITHUB_REPOSITORY: repo.full_name, GITHUB_REPOSITORY_ID: String(repo.id), GITHUB_REF: "refs/heads/main",
    GITHUB_WORKFLOW_REF: repo.full_name + "/.github/workflows/wip-executor.yml@refs/heads/main",
    GITHUB_ACTOR_ID: String(sender.id), GITHUB_ACTOR: sender.login, GITHUB_TRIGGERING_ACTOR: sender.login,
  },
};
const issueUrl = "https://api.github.com/repos/bandymuks1-stack/labourmarketai/issues/3265";
const ownerLane = {
  id: 5, issue_url: issueUrl, user: { id: 265228753, login: owner, type: "User" }, performed_via_github_app: null,
  body: "WIP: OI-12 fix/one s1 ACTIVE", created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:00:00Z",
};
const second = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
const registerComment = (claims, ms) => ({
  id: config.commentId, issue_url: issueUrl,
  user: { id: config.botId, type: "Bot" }, performed_via_github_app: { id: config.appId },
  updated_at: second(ms),
  body: encodeCoordinatorRegister({
    ownerClaims: readClaims([ownerLane], owner), claims, commentId: config.commentId, privateKey, now: ms,
  }),
});
const managed = { item: "OI-12", branch: "fix/one", session: "s1", state: "ACTIVE", pull: null, openedAt: null };
const extras = { pulls: [], pullStates: {}, openings: {}, coordination: "| OI-12 | One |\n| OI-13 | Two |", functions: "| 2.13 | F |" };
const t0 = Date.parse("2026-12-08T10:00:00.200Z");

// Synthetic cutover capture. No network, installed App or real keys.
function cutoverFixture({ number = 1200, binding = "", state = "ACTIVE" } = {}) {
  const opening = "2026-12-01T10:00:00Z";
  const lane = { ...ownerLane, body: "WIP: OI-12 fix/one s1 " + state + " #" + number + binding };
  const pull = { number, created_at: opening, state: "open", body: "Work item: OI-12",
    head: { repo, ref: managed.branch, sha: "a".repeat(40) } };
  const claim = { ...managed, state, pull: number, openedAt: opening };
  const comment = registerComment([], t0);
  const sign = (claims) => encodeCoordinatorRegister({
    ownerClaims: readClaims([lane], owner), claims, commentId: config.commentId, privateKey, now: t0,
  });
  comment.body = sign([claim]);
  const snapshot = { complete: true, repository: repo.full_name, issue: 3265,
    comments: [lane, comment], pulls: [pull], eventsByPull: { [number]: [] } };
  const run = (capture = snapshot, list = { owner, wipExecutor: config }) =>
    activationPreflight({ snapshot: capture, list, coordination: extras.coordination, functions: extras.functions });
  return { run, lane, claim, pull, snapshot, comment, sign };
}

test("offline activation audit verifies the pinned signed state against every legacy claim", () => {
  const { run, snapshot, comment, claim, sign } = cutoverFixture();
  const original = JSON.stringify(snapshot);
  assert.deepEqual(run(), { offline: true, total: 1, active: 1, matched: 1, holds: [] });
  assert.equal(JSON.stringify(snapshot), original);
  assert.equal(cutoverFixture({ state: "WAITING" }).run().active, 0);
  assert.deepEqual(run(snapshot, { owner }).holds, [
    { code: "WIP_PUBLIC_CONFIG_REQUIRED" }, { code: "WIP_SIGNED_REGISTER_UNVERIFIED" },
  ]);
  assert.equal(run({ ...snapshot, comments: [snapshot.comments[0]] }).holds[0].code, "WIP_SIGNED_REGISTER_UNVERIFIED");
  assert.equal(run(snapshot, { owner, wipExecutor: { ...config, enabled: false } }).holds[0].code, "WIP_PUBLIC_CONFIG_REQUIRED");
  const noActor = { ...config, dispatchers: [{ ...sender, session: "s2" }] };
  assert.equal(run(snapshot, { owner, wipExecutor: noActor }).holds[0].code, "WIP_DISPATCH_BINDING_REQUIRED");
  for (const claims of [[], [{ ...claim, state: "WAITING" }], [{ ...claim, session: "s2" }]]) {
    comment.body = sign(claims);
    assert.equal(run().holds[0].code, "WIP_CUTOVER_MISMATCH");
  }
  comment.body = sign([claim]) + "x";
  assert.equal(run().holds[0].code, "WIP_SIGNED_REGISTER_UNVERIFIED");
  comment.body = sign([claim]);
  comment.performed_via_github_app = null;
  assert.equal(run().holds[0].code, "WIP_SIGNED_REGISTER_UNVERIFIED");
});

test("incomplete or ambiguous exports, missing openings and new PRs without admission remain on hold", () => {
  const { run, snapshot, lane, pull } = cutoverFixture();
  for (const change of [{ complete: false }, { repository: "not/the-project" }, { issue: 2 },
    { comments: [] }, { comments: [lane, { ...lane, id: 8, user: null }] }, { comments: [lane, lane] }, { eventsByPull: null }, { pulls: [pull, pull] }]) {
    assert.equal(run({ ...snapshot, ...change }).holds[0].code, "WIP_INCOMPLETE_EXPORT");
  }
  assert.equal(run({ ...snapshot, pulls: [] }).holds[0].code, "WIP_STALE_BINDING");
  assert.equal(run({ ...snapshot, eventsByPull: {} }).holds[0].code, "WIP_UNVERIFIED_OPENING");
  assert.equal(run({ ...snapshot, pulls: [{ ...pull, body: "Work item: OI-13" }] }).holds[0].code, "WIP_WRONG_WORK_ITEM");
  const reopened = { event: "reopened", created_at: "2026-12-06T10:00:00Z" };
  assert.equal(run({ ...snapshot, eventsByPull: { [pull.number]: [reopened] } }).holds[0].code, "WIP_ADMISSION_REQUIRED");
  const unadmitted = cutoverFixture({ number: 4567 });
  assert.deepEqual(unadmitted.run().holds[0], { code: "WIP_ADMISSION_REQUIRED", pull: 4567 });
  const admitted = cutoverFixture({ number: 4567, binding: "@" + pull.created_at });
  assert.deepEqual(admitted.run().holds, []);
  lane.body += "\n" + lane.body;
  assert.equal(run().holds[0].code, "WIP_CONFLICTING_CLAIM");
  lane.body = "WIP: OI-12 fix/one s1 ACTIVE";
  assert.equal(run().holds[0].code, "WIP_UNBOUND_CLAIM");
  lane.body = "WIP: OI-12 fix/one s1 ACTIVE #1200\n".repeat(11);
  assert.equal(run().holds[0].code, "WIP_ACTIVE_LIMIT");
});

test("a genuinely unopened WAITING reservation survives exactly, without adopting any live PR", () => {
  const { snapshot, run, lane, pull, comment, sign } = cutoverFixture();
  const waiting = { ...managed, state: "WAITING" };
  lane.body = "WIP: OI-12 fix/one s1 WAITING";
  const paused = { ...snapshot, pulls: [], eventsByPull: {} };
  comment.body = sign([waiting]);
  assert.deepEqual(run(paused), { offline: true, active: 0, total: 1, matched: 1, holds: [] });
  assert.equal(run().holds[0].code, "WIP_UNBOUND_CLAIM");
  const otherBranch = { ...pull, head: { ...pull.head, ref: "other/branch" } };
  assert.equal(run({ ...paused, pulls: [otherBranch] }).holds[0].code, "WIP_UNBOUND_CLAIM");
  assert.equal(run({ ...paused, pulls: [{ ...pull, body: null }] }).holds[0].code, "WIP_UNBOUND_CLAIM");
  comment.body = sign([]);
  assert.equal(run(paused).holds[0].code, "WIP_CUTOVER_MISMATCH");
  for (const suffix of [" #0", " #0@2026-12-01T10:00:00Z"]) {
    lane.body = "WIP: OI-12 fix/one s1 WAITING" + suffix;
    comment.body = sign([waiting]);
    assert.equal(run(paused).holds[0].code, "WIP_INCOMPLETE_EXPORT");
  }
});

test("offline preflight and the writer count the same pinned legacy PR, never a request-supplied policy", () => {
  const { snapshot, run, pull } = cutoverFixture();
  const parked = { ...pull, number: 101, body: null, user: { type: "User", id: 123 },
    head: { ...pull.head, ref: "old/pr" }, updated_at: "2026-12-02T00:00:00Z" };
  const queueBaseline = { cutoverAt: "2026-12-08T00:00:00Z",
    historical: [{ number: parked.number, branch: parked.head.ref, sha: parked.head.sha, seenAt: parked.updated_at }] };
  const list = { owner, wipExecutor: { ...config, queueBaseline } };
  const trusted = executorConfig(list).config;
  const capture = { ...snapshot, pulls: [pull, parked] };
  assert.deepEqual(run(capture, list).queue, { charged: 1, historical: 1, dependabot: 0, parked: 0 });
  assert.equal(run(capture, list).queueSummary, "active queue 1/20, historical 1, dependabot 0 (not in the 20), parked 0/30");
  assert.deepEqual(run(capture, list).holds, []);
  // A pinned PR closed or merged after the cutover only shrinks the backlog.
  assert.deepEqual(run(snapshot, list).holds, []);
  assert.deepEqual(run(snapshot, list).queue, { charged: 1, historical: 0, dependabot: 0, parked: 0 });
  // A comment or label after the cutover is not a new commit.
  const commented = { ...parked, updated_at: "2026-12-08T06:19:47Z" };
  assert.deepEqual(run({ ...snapshot, pulls: [pull, commented] }, list).queue, { charged: 1, historical: 1, dependabot: 0, parked: 0 });
  // The same number on another branch would substitute work: hold.
  const substituted = { ...parked, head: { ...parked.head, ref: "other/pr" } };
  assert.deepEqual(run({ ...snapshot, pulls: [pull, substituted] }, list).holds,
    [{ code: "WIP_QUEUE_BASELINE_MISMATCH", pull: parked.number }]);
  const registry = readWorkRegistry(snapshot.comments, owner, trusted);
  const more = Array.from({ length: 18 }, (_, n) =>
    ({ ...parked, number: 700 + n, head: { ...parked.head, ref: "old/" + n } }));
  const request = { item: "OI-13", action: "reserve", branch: "fix/two", expectedRevision: registry.revision };
  const snapshotExtras = { ...extras, pulls: [...capture.pulls, ...more], branchExists: false, queue: registry.queue };
  const base = { request, snapshotExtras, comments: snapshot.comments, owner, config: trusted,
    session: "s1", dispatch, privateKey, now: t0 + 3000 };
  assert.deepEqual(planWrite(base).problems, []);
  assert.match(planWrite({ ...base, config }).problems.join(), /20 open/);
  const changed = { ...parked, updated_at: "2026-12-08T01:00:00Z", head: { ...parked.head, sha: "c".repeat(40) } };
  assert.match(planWrite({ ...base, snapshotExtras: { ...snapshotExtras, pulls: [pull, changed, ...more] } })
    .problems.join(), /20 open/);
});

test("signed cutover WAITING survives transfer, first activation consumes its marker permanently", () => {
  const { snapshot, run, pull, claim, sign, comment } = cutoverFixture({ state: "WAITING" });
  pull.updated_at = "2026-12-02T00:00:00Z";
  pull.user = { type: "User", id: 123 };
  const initialWaiting = { item: claim.item, openedAt: claim.openedAt };
  const pin = { number: pull.number, branch: claim.branch, sha: pull.head.sha, seenAt: pull.updated_at, initialWaiting };
  const trusted = { ...config, queueBaseline: { cutoverAt: "2026-12-08T00:00:00Z", historical: [pin] },
    dispatchers: [{ ...sender, session: "s1", canTransfer: true }, { ...sender, id: 128, login: "second", session: "s2" }] };
  const list = { owner, wipExecutor: trusted };
  assert.deepEqual(run(snapshot, list).holds, [{ code: "WIP_QUEUE_BASELINE_MISMATCH", pull: pull.number }]);
  comment.body = sign([{ ...claim, parked: true }]);
  assert.deepEqual(run(snapshot, list).holds, []);
  assert.deepEqual(run(snapshot, list).queue, { charged: 0, historical: 1, dependabot: 0, parked: 0 });
  assert.throws(() => readWorkRegistry(snapshot.comments, owner, config), /WIP_QUEUE_BASELINE_INVALID/);
  const registry = () => readWorkRegistry(snapshot.comments, owner, trusted);
  const snapshotExtras = { ...extras, pulls: [pull],
    openings: { [pull.number]: { number: pull.number, openedAt: pull.created_at, reopened: false } } };
  const apply = (action, now, options = {}) => planWrite({
    request: { action, item: claim.item, branch: claim.branch, expectedRevision: registry().revision, toSession: "s2" },
    comments: snapshot.comments, owner, config: trusted, session: "s1", dispatch, privateKey, now, snapshotExtras, ...options,
  });
  assert.equal(apply("transfer", t0 + 1000).claims[0].parked, true);
  const backlog = Array.from({ length: 20 }, (_, n) =>
    ({ ...pull, number: 700 + n, body: null, head: { ...pull.head, ref: "held/" + n } }));
  assert.match(apply("activate", t0 + 1000, { snapshotExtras: { ...snapshotExtras, pulls: [pull, ...backlog] } })
    .problems.join(), /20 open/);
  for (const [action, now] of [["activate", t0 + 2000], ["pause", t0 + 3000]]) {
    const plan = apply(action, now);
    assert.deepEqual(plan.problems, []);
    comment.body = plan.body;
    comment.updated_at = second(now);
    assert.equal(registry().claims[0].parked, undefined);
    assert.equal(countAgentQueue({ ...registry(), pulls: [pull] }).charged, 1);
  }
  assert.equal(registry().claims[0].state, "WAITING");
  assert.equal(apply("transfer", t0 + 4000).claims[0].parked, undefined);
  assert.equal(apply("finish", t0 + 4000).body, undefined);
});

test("offline CLI never enters the writer, leaks raw input or requires a GitHub executable", () => {
  const { snapshot, lane } = cutoverFixture();
  const exec = (input, ...options) => spawnSync(process.execPath,
    [".github/scripts/wip-executor.mjs", "--activation-preflight", ...options], {
      cwd: new URL("../../", import.meta.url), encoding: "utf8", env: { PATH: "" }, input,
    });
  const malformed = exec("{fixture-private-text");
  assert.equal(malformed.status, 1);
  assert.equal(malformed.stderr.trim(), "WIP_PREFLIGHT_INPUT_INVALID");
  assert.equal(exec("{}", "--write").stderr.trim(), "WIP_UNEXPECTED_ARGUMENTS");
  lane.body = "WIP: OI-12 fix/one fixture-private-text ACTIVE #1200";
  const result = exec(JSON.stringify(snapshot));
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).offline, true);
  assert.doesNotMatch(result.stdout + result.stderr, /fixture-private-text|WIP-REGISTER-V1|GH_TOKEN|runs only from main/);
});

test("the executor is disabled (fail closed) unless wipExecutor is complete", () => {
  assert.equal(executorConfig({}).config, null);
  assert.equal(executorConfig({ wipExecutor: null }).config, null);
  assert.equal(executorConfig({ wipExecutor: { ...config, enabled: false } }).config, null);
  assert.equal(executorConfig({ wipExecutor: { ...config, commentId: 0 } }).config, null);
  assert.equal(executorConfig({ wipExecutor: { ...config, publicKey: "" } }).config, null);
  assert.equal(executorConfig({ wipExecutor: [] }).config, null);
  assert.deepEqual(executorConfig({ wipExecutor: config }).config, config);
});

test("the live protected list enables the executor on the App's own register comment", async () => {
  const { readFileSync } = await import("node:fs");
  const list = JSON.parse(readFileSync(new URL("../protected-paths.json", import.meta.url), "utf8"));
  const live = executorConfig(list);
  assert.equal(live.reason, null);
  assert.equal(live.config.commentId, 7873288875);
  // Never the owner's legacy register comment.
  assert.notEqual(live.config.commentId, 7458677244);
  // The one-time bootstrap is over: the flag is gone, so the action refuses.
  assert.equal(Object.hasOwn(list.wipExecutor, "bootstrap"), false);
  assert.deepEqual(executorConfig(list, { bootstrap: true }), { config: null, reason: "WIP_BOOTSTRAP_DISABLED" });
  // Switching it off again is fail closed, not a silent return to another register.
  assert.equal(executorConfig({ wipExecutor: { ...list.wipExecutor, enabled: false } }).config, null);
  const { commentId: _omitted, ...unpinned } = list.wipExecutor;
  assert.equal(executorConfig({ wipExecutor: unpinned }).config, null);
});

test("one pinned independent identity per dispatch session, without owner or writer authority", () => {
  const [actor] = config.dispatchers;
  const secondActor = { ...actor, id: 127, login: "other", session: "s2" };
  for (const dispatchers of [undefined, [], [null], [{ ...actor, id: ownerLane.user.id }],
    [{ ...actor, id: config.botId }], [{ ...actor, id: String(sender.id) }], [{ ...actor, session: "s1 " }],
    [actor, { ...secondActor, id: actor.id }], [actor, { ...secondActor, session: actor.session }],
    [actor, { ...secondActor, login: actor.login.toUpperCase() }]]) {
    assert.equal(executorConfig({ wipExecutor: { ...config, dispatchers } }).config, null);
  }
  assert.equal(dispatchSession(config, dispatch.event, dispatch.env), "s1");
  for (const delta of [{ GITHUB_ACTOR_ID: "2" }, { GITHUB_ACTOR: "other" }, { GITHUB_TRIGGERING_ACTOR: "other" },
    { GITHUB_ACTIONS: "false" }, { GITHUB_RUN_ATTEMPT: "2" }, { GITHUB_REF: "refs/heads/feature" },
    { GITHUB_WORKFLOW_REF: "elsewhere" }, { GITHUB_REPOSITORY_ID: "2" }, { GITHUB_REPOSITORY: "other/repo" },
    { GITHUB_EVENT_NAME: "pull_request" }]) {
    assert.equal(dispatchSession(config, dispatch.event, { ...dispatch.env, ...delta }), null);
  }
  for (const invalid of [{ ...sender, id: 777 }, { ...sender, login: "other" }, { ...sender, type: "Bot" }, null]) {
    assert.equal(dispatchSession(config, { ...dispatch.event, sender: invalid }, dispatch.env), null);
  }
  assert.equal(dispatchSession(config, { ...dispatch.event, repository: { ...repo, id: 1 } }, dispatch.env), null);
});

test("an existing registered PR resumes only with current same-repository opening evidence", () => {
  const pull = { number: 4037, state: "open", body: "Work item: OI-12", created_at: second(t0 - 40000),
    head: { repo, ref: managed.branch, sha: "b".repeat(40) } };
  const pulls = [{ ...pull, number: 4038, head: { ...pull.head, repo: { full_name: "different/fork" } } }, pull];
  const waiting = { ...managed, state: "WAITING", pull: pull.number, openedAt: pull.created_at };
  const comments = [ownerLane, registerComment([waiting], t0 - 5000)];
  const { revision } = readWorkRegistry(comments, owner, config);
  const target = { comments, owner, config, session: "s1", dispatch, privateKey, now: t0,
    request: { action: "activate", item: managed.item, branch: managed.branch, expectedRevision: revision } };
  const run = (events) => planWrite({ ...target, snapshotExtras: { ...extras, pulls,
    openings: liveOpenings(pulls, managed.branch, (path) => {
      assert.equal(path, "repos/" + repo.full_name + "/issues/4037/events?per_page=100");
      return events;
    }) } });
  assert.deepEqual(run([]).claims, [{ ...waiting, state: "ACTIVE" }]);
  const closed = { event: "closed", created_at: second(t0 - 20000) };
  const reopened = { event: "reopened", created_at: second(t0 - 10000) };
  assert.match(run([reopened, closed]).problems.join(), /completed admission/);
  assert.throws(() => run([closed]), /UNVERIFIED_OPENING/);
  assert.throws(() => run([{ ...reopened, created_at: "not-a-date" }]), /UNVERIFIED_OPENING/);
  assert.throws(() => run([{ ...reopened, created_at: second(t0 - 60000) }]), /UNVERIFIED_OPENING/);
  assert.throws(() => liveOpenings([pull, pull], managed.branch), /CONFLICTING_PULL/);
  assert.deepEqual(liveOpenings([pulls[0]], managed.branch), {});
});

test("pre-policy legacy reopen keeps the exact current opening without exempting subsequent reopens", () => {
  const pull = { number: 3801, state: "open", body: "", created_at: "2026-11-24T16:36:10Z",
    head: { repo, ref: managed.branch, sha: "b".repeat(40) } };
  const pulls = [pull];
  const closed = { event: "closed", created_at: "2026-12-03T23:34:54Z" };
  const legacy = { event: "reopened", created_at: "2026-12-03T23:34:56Z" };
  const waiting = { ...managed, state: "WAITING", pull: pull.number, openedAt: legacy.created_at };
  const comments = [ownerLane, registerComment([waiting], t0 - 5000)];
  const { revision } = readWorkRegistry(comments, owner, config);
  const run = (openings) => planWrite({ comments, owner, config, session: "s1", dispatch, privateKey, now: t0,
    request: { action: "activate", item: managed.item, branch: managed.branch, expectedRevision: revision },
    snapshotExtras: { ...extras, pulls, openings } });
  const openings = liveOpenings(pulls, managed.branch, () => [closed, legacy]);
  assert.deepEqual(run(openings).claims, [{ ...waiting, state: "ACTIVE" }]);
  assert.equal(run({ 3801: { ...openings[3801], lastReopenedAt: null } }).body, undefined);
  const later = { event: "reopened", created_at: "2026-12-05T11:00:00Z" };
  const changed = liveOpenings(pulls, managed.branch, () => [closed, legacy, later]);
  assert.match(run(changed).problems.join(), /completed admission/);
  assert.equal(run({ 3801: { ...changed[3801], reopened: false } }).body, undefined);
});

test("requests: typed inputs only for their action, no owner commands or control characters", () => {
  assert.deepEqual(EXECUTOR_ACTIONS, ["reserve", "activate", "pause", "finish", "transfer", "bind"]);
  const ok = { action: "pause", item: "OI-12", branch: "fix/one", session: "s1", expectedRevision: "a".repeat(64) };
  assert.deepEqual(parseRequest(ok).problems, []);
  assert.match(parseRequest({ ...ok, action: "other" }).problems.join(), /not executable/);
  assert.match(parseRequest({ ...ok, action: "transfer" }).problems.join(), /INVALID_DESTINATION/);
  assert.match(parseRequest({ ...ok, action: "bind" }).problems.join(), /INVALID_BINDING/);
  assert.match(parseRequest({ ...ok, toSession: "s2" }).problems.join(), /UNEXPECTED_DESTINATION/);
  assert.match(parseRequest({ ...ok, binding: "4037@" + "a".repeat(40) }).problems.join(), /UNEXPECTED_BINDING/);
  assert.match(parseRequest({ ...ok, action: "owner-approve" }).problems.join(), /owner authority/);
  assert.match(parseRequest({ ...ok, branch: "owner-wip-incident" }).problems.join(), /owner authority/);
  assert.match(parseRequest({ ...ok, session: "s1\nowner-approve x" }).problems.join(), /control character/);
  assert.match(parseRequest({ ...ok, expectedRevision: "abc" }).problems.join(), /revision/);
  assert.match(parseRequest({ ...ok, item: "" }).problems.join(), /item is empty/);
});

test("binding uses the caller's own ACTIVE lane, the live PR and the exact opening; replay is refused", () => {
  const pull = { number: 4037, state: "open", body: "Work item: OI-12", created_at: second(t0 - 40000),
    head: { repo, ref: managed.branch, sha: "b".repeat(40) } };
  const pulls = [pull];
  const snapshotExtras = { ...extras, pulls, openings: liveOpenings(pulls, managed.branch, () => []) };
  const comments = [ownerLane, registerComment([managed], t0 - 5000)];
  const { revision } = readWorkRegistry(comments, owner, config);
  const binding = pull.number + "@" + pull.head.sha;
  const { request } = parseRequest({ action: "bind", item: managed.item, branch: managed.branch, session: "s1",
    binding, expectedRevision: revision });
  const base = { request, comments, owner, config, snapshotExtras, session: "s1", dispatch, privateKey, now: t0 };
  const plan = planWrite(base);
  assert.deepEqual(plan.claims, [{ ...managed, pull: pull.number, openedAt: pull.created_at }]);
  assert.equal(planWrite({ ...base, request: { ...request, binding: "4037@" + "c".repeat(40) } }).body, undefined);
  assert.equal(planWrite({ ...base, request: { ...request, item: "OI-13" } }).body, undefined);
  assert.equal(planWrite({ ...base, session: "s2" }).body, undefined);
  assert.equal(planWrite({ ...base, snapshotExtras: { ...snapshotExtras, openings: {} } }).body, undefined);
  const written = [ownerLane, { ...comments[1], body: plan.body, updated_at: second(t0) }];
  assert.deepEqual(planWrite({ ...base, comments: written }).problems, ["WIP_STALE_REVISION"]);
  const again = { ...request, expectedRevision: readWorkRegistry(written, owner, config).revision };
  assert.deepEqual(planWrite({ ...base, comments: written, request: again }).problems, ["WIP_STALE_BINDING"]);
  for (const invalid of [{ ...managed, session: "s2" }, { ...managed, state: "WAITING" }]) {
    const otherComments = [ownerLane, registerComment([invalid], t0 - 5000)];
    const expectedRevision = readWorkRegistry(otherComments, owner, config).revision;
    assert.equal(planWrite({ ...base, comments: otherComments, request: { ...request, expectedRevision } }).body, undefined);
  }
  const backlog = Array.from({ length: 20 }, (_, n) =>
    ({ ...pull, number: 3000 + n, body: "", head: { ...pull.head, ref: "other/" + n } }));
  assert.match(planWrite({ ...base, snapshotExtras: { ...snapshotExtras, pulls: [...pulls, ...backlog] } })
    .problems.join(), /20 open/);
});

test("transfer requires a pinned coordinator role and destination, preserves binding and never adds a slot", () => {
  const pull = { number: 3801, state: "open", body: "Work item: OI-12", created_at: second(t0 - 40000),
    head: { repo, ref: managed.branch, sha: "b".repeat(40) } };
  const pulls = [pull];
  const bound = { ...managed, pull: pull.number, openedAt: pull.created_at };
  const snapshotExtras = { ...extras, pulls, openings: liveOpenings(pulls, managed.branch, () => []) };
  const comments = [ownerLane, registerComment([bound], t0 - 5000)];
  const { revision } = readWorkRegistry(comments, owner, config);
  const { request } = parseRequest({ action: "transfer", item: managed.item, branch: managed.branch, session: "s1",
    toSession: "s2", expectedRevision: revision });
  const coordinator = { ...config, dispatchers: [{ ...config.dispatchers[0], canTransfer: true },
    { id: 127, login: "second-agent", type: "User", session: "s2" }] };
  const base = { request, comments, owner, config: coordinator, snapshotExtras, session: "s1", dispatch, privateKey, now: t0 };
  const plan = planWrite(base);
  assert.deepEqual(plan.claims, [{ ...bound, session: "s2" }]);
  const written = [ownerLane, { ...comments[1], body: plan.body, updated_at: second(t0) }];
  assert.deepEqual(planWrite({ ...base, comments: written }).problems, ["WIP_STALE_REVISION"]);
  assert.deepEqual(planWrite({ ...base, config, request: { ...request, canTransfer: true } }).problems, ["WIP_TRANSFER_FORBIDDEN"]);
  for (const toSession of ["s1", "unknown"]) {
    assert.equal(planWrite({ ...base, request: { ...request, toSession } }).body, undefined);
  }
  const reopened = liveOpenings(pulls, managed.branch, () => [{ event: "reopened", created_at: second(t0 - 20000) }]);
  assert.equal(planWrite({ ...base, snapshotExtras: { ...snapshotExtras, openings: reopened } }).body, undefined);
});

test("next claims: replace in place, append a reservation, drop DONE", () => {
  const otherClaim = { ...managed, item: "OI-13", branch: "fix/two", session: "s2" };
  const req = { item: "OI-12", branch: "fix/one" };
  assert.deepEqual(nextClaims([managed, otherClaim], req, { ...managed, state: "WAITING" }), [{ ...managed, state: "WAITING" }, otherClaim]);
  assert.deepEqual(nextClaims([otherClaim], req, managed), [otherClaim, managed]);
  assert.deepEqual(nextClaims([managed, otherClaim], req, { ...managed, state: "DONE" }), [otherClaim]);
});

test("the signing key must be the pinned ed25519 register key", () => {
  assert.equal(signingKeyMatches(privateKey, config.publicKey), true);
  assert.equal(signingKeyMatches(other.privateKey, config.publicKey), false);
  assert.equal(signingKeyMatches(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey, config.publicKey), false);
});

test("at most one signed revision per second", () => {
  assert.equal(nextWritableSecond("2026-12-08T10:00:00Z", Date.parse("2026-12-08T10:00:00.400Z")), Date.parse("2026-12-08T10:00:01Z"));
  assert.equal(nextWritableSecond("2026-12-08T09:00:00Z", Date.parse("2026-12-08T10:00:00.400Z")), Date.parse("2026-12-08T10:00:00Z"));
});

test("a write is signed early in a writable second, never late in one", () => {
  const at = (iso) => Date.parse(iso);
  // Early in a writable second: now.
  assert.equal(writeMoment("2026-12-08T10:00:00Z", at("2026-12-08T10:00:01.100Z")), at("2026-12-08T10:00:01.100Z"));
  assert.equal(writeMoment("2026-12-08T09:00:00Z", at("2026-12-08T10:00:00.300Z")), at("2026-12-08T10:00:00.300Z"));
  // Late in a writable second: the start of the next one.
  assert.equal(writeMoment("2026-12-08T10:00:00Z", at("2026-12-08T10:00:01.908Z")), at("2026-12-08T10:00:02.050Z"));
  assert.equal(writeMoment("2026-12-08T09:00:00Z", at("2026-12-08T10:00:00.301Z")), at("2026-12-08T10:00:01.050Z"));
  // The current second already holds the last revision: the next one.
  assert.equal(writeMoment("2026-12-08T10:00:01Z", at("2026-12-08T10:00:01.100Z")), at("2026-12-08T10:00:02.050Z"));
});

test("the writer reads a crossed write as the snapshot it signed; the gates still refuse it", () => {
  const signed = registerComment([managed], t0);
  const crossed = { ...signed, updated_at: second(t0 + 1000) };
  // Both gates refuse the crossed write.
  assert.throws(() => readWorkRegistry([ownerLane, crossed], owner, config), /SNAPSHOT_INVALID/);
  // The writer reads exactly the claims it signed, and only for writing.
  const view = writerView({ comments: [ownerLane, crossed], owner, config });
  assert.equal(view.crossed, true);
  const { revision, claims } = readWorkRegistry(view.comments, owner, config);
  assert.deepEqual(claims, [managed]);
  assert.equal(revision, readWorkRegistry([ownerLane, signed], owner, config).revision);
  // The next accepted request writes a valid revision of those claims.
  const plan = planWrite({
    comments: view.comments, owner, config, snapshotExtras: extras,
    request: { action: "pause", item: "OI-12", branch: "fix/one", expectedRevision: revision },
    session: "s1", dispatch, privateKey, now: t0 + 3000,
  });
  assert.deepEqual(plan.problems, []);
  const rewritten = { ...crossed, body: plan.body, updated_at: second(t0 + 3000) };
  assert.deepEqual(readWorkRegistry([ownerLane, rewritten], owner, config).claims, [{ ...managed, state: "WAITING" }]);
  // A valid register is read as it is.
  const valid = [ownerLane, signed];
  assert.deepEqual(writerView({ comments: valid, owner, config }), { comments: valid, crossed: false });
  // Up to three seconds late is read as signed.
  for (const late of [2000, 3000]) {
    assert.equal(writerView({ comments: [ownerLane, { ...signed, updated_at: second(t0 + late) }], owner, config }).crossed, true);
  }
  // Never more than three seconds late, never earlier than signed.
  assert.throws(() => writerView({ comments: [ownerLane, { ...signed, updated_at: second(t0 + 4000) }], owner, config }), /SNAPSHOT_INVALID/);
  assert.throws(() => writerView({ comments: [ownerLane, { ...signed, updated_at: second(t0 - 1000) }], owner, config }), /SNAPSHOT_INVALID/);
  // Never another key, another author, or claims edited after signing.
  const otherKey = { ...crossed, body: encodeCoordinatorRegister({
    ownerClaims: readClaims([ownerLane], owner), claims: [managed], commentId: config.commentId,
    privateKey: other.privateKey, now: t0,
  }) };
  assert.throws(() => writerView({ comments: [ownerLane, otherKey], owner, config }), /SNAPSHOT_INVALID/);
  assert.throws(() => writerView({ comments: [ownerLane, { ...crossed, user: { ...crossed.user, id: 99 } }], owner, config }), /SNAPSHOT_UNVERIFIED/);
  const edited = { ...crossed, body: crossed.body.replace("fix/one", "fix/two") };
  assert.throws(() => writerView({ comments: [ownerLane, edited], owner, config }), /SNAPSHOT_INVALID/);
  // The owner lines must still match what was signed.
  assert.throws(() => writerView({ comments: [{ ...ownerLane, body: "" }, crossed], owner, config }));
});

test("a valid transition yields one signed line the gates read back exactly", () => {
  const comments = [ownerLane, registerComment([managed], t0 - 5000)];
  const { revision } = readWorkRegistry(comments, owner, config);
  const plan = planWrite({
    comments, owner, config, snapshotExtras: extras,
    request: { action: "pause", item: "OI-12", branch: "fix/one", expectedRevision: revision },
    session: "s1", dispatch, privateKey, now: t0,
  });
  assert.deepEqual(plan.problems, []);
  assert.ok(plan.body.startsWith("WIP-REGISTER-V1 "));
  assert.ok(!plan.body.includes("\n"));
  const written = { ...comments[1], body: plan.body, updated_at: second(t0) };
  assert.deepEqual(readWorkRegistry([ownerLane, written], owner, config).claims, [{ ...managed, state: "WAITING" }]);
  // Written in a later second than it was signed: the gates refuse it.
  assert.throws(() => readWorkRegistry([ownerLane, { ...written, updated_at: second(t0 + 1000) }], owner, config));
});

test("each write attempt checks current main after the paginated reads and refuses a superseded policy", async () => {
  const sha = "a".repeat(40);
  const reference = (path) => {
    assert.equal(path, "repos/" + repo.full_name + "/git/ref/heads/main");
    return { object: { sha } };
  };
  assert.doesNotThrow(() => requireCurrentPolicy(sha, reference));
  assert.throws(() => requireCurrentPolicy("b".repeat(40), reference), /WIP_STALE_POLICY/);
  assert.throws(() => requireCurrentPolicy(undefined, reference), /WIP_STALE_POLICY/);
  assert.throws(() => requireCurrentPolicy(sha, () => ({})), /WIP_STALE_POLICY/);
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./wip-executor.mjs", import.meta.url), "utf8");
  const attempt = source.slice(source.indexOf("for (let attempt = 1;"));
  const recheck = attempt.indexOf("requireCurrentPolicy(process.env.GITHUB_SHA)");
  assert.ok(attempt.indexOf("readFacts()") >= 0 && attempt.indexOf("readFacts()") < recheck);
  assert.ok(attempt.indexOf("comments = laneComments()") >= 0 && attempt.indexOf("comments = laneComments()") < recheck);
  assert.ok(recheck < attempt.indexOf("const body = signRegister("));
  // A crossed write is decided against its signed claims; the live checks use the real comment.
  const setup = source.slice(source.indexOf("let comments = laneComments();"), source.indexOf("for (let attempt = 1;"));
  assert.ok(setup.includes("view = writerView({ comments, owner, config })"));
  assert.ok(setup.includes("const registry = readWorkRegistry(view.comments, owner, config)"));
  assert.ok(setup.includes("planWrite({ comments: view.comments, owner, config,"));
  assert.ok(setup.includes("const ownerBaseline = JSON.stringify(readClaims(comments, owner))"));
  assert.ok(setup.includes("let previous = comments.find((c) => c?.id === config.commentId)"));
  assert.ok(attempt.includes("const body = signRegister({ comments, owner, config, claims: plan.claims"));
  // The moment is chosen after every read, right before signing.
  const moment = attempt.indexOf("writeMoment(previous.updated_at, Date.now())");
  assert.ok(recheck < moment && moment < attempt.indexOf("const signedAt = Date.now()"));
  assert.ok(attempt.indexOf("const signedAt = Date.now()") < attempt.indexOf("const body = signRegister("));
  assert.ok(attempt.indexOf("const body = signRegister(") < attempt.indexOf('"PATCH"'));
});

test("readback only retries our own signed revision after a timestamp boundary", () => {
  const written = registerComment([managed], t0);
  const check = (entry, comments = [ownerLane, entry]) =>
    verifyWriteReceipt({ comments, owner, config, body: written.body, written: entry, signedAt: t0 });
  assert.deepEqual(check(written).claims, [managed]);
  const late = { ...written, updated_at: second(t0 + 1000) };
  assert.equal(check(late), null);
  assert.throws(() => check(late, [ownerLane, written]), /WRITE_CONFLICT/);
  assert.throws(() => check({ ...late, body: "changed" }), /WRITE_CONFLICT/);
  assert.throws(() => check({ ...late, user: { ...late.user, id: 700 } }), /SNAPSHOT_UNVERIFIED/);
  assert.throws(() => check({ ...late, updated_at: second(t0 + 6000) }), /CLOCK_DRIFT/);
  assert.throws(() => check(late, [{ ...ownerLane, body: "" }, late]), /OWNER_BASELINE_CHANGED/);
});

test("stale revisions, other sessions and unverifiable registers write nothing", () => {
  const comments = [ownerLane, registerComment([managed], t0 - 5000)];
  const { revision } = readWorkRegistry(comments, owner, config);
  const base = { comments, owner, config, snapshotExtras: extras, session: "s1", dispatch, privateKey, now: t0 };
  const pause = { action: "pause", item: "OI-12", branch: "fix/one", expectedRevision: revision };
  assert.deepEqual(planWrite({ ...base, request: { ...pause, expectedRevision: "b".repeat(64) } }).problems, ["WIP_STALE_REVISION"]);
  assert.deepEqual(planWrite({ ...base, session: "s9", request: pause }).problems, ["WIP_DISPATCH_UNAUTHORIZED"]);
  assert.deepEqual(planWrite({ ...base, dispatch: undefined, request: pause }).problems, ["WIP_DISPATCH_UNAUTHORIZED"]);
  const otherSession = { ...config, dispatchers: [{ ...sender, session: "s9" }] };
  assert.deepEqual(planWrite({ ...base, config: otherSession, session: "s9", request: pause }).problems, ["WIP_SESSION_MISMATCH"]);
  assert.equal(planWrite({ ...base, request: pause }).problems.length, 0);
  const forged = { ...comments[1], user: { ...comments[1].user, id: 99 } };
  assert.match(planWrite({ ...base, comments: [ownerLane, forged], request: pause }).problems.join(), /not verifiable/);
  const otherKey = { ...comments[1], body: encodeCoordinatorRegister({
    ownerClaims: readClaims([ownerLane], owner), claims: [managed], commentId: config.commentId,
    privateKey: other.privateKey, now: t0 - 5000,
  }) };
  assert.match(planWrite({ ...base, comments: [ownerLane, otherKey], request: pause }).problems.join(), /not verifiable/);
  for (const r of [planWrite({ ...base, session: "s9", request: pause })]) assert.equal(r.body, undefined);
});

test("bootstrap derives the first signed entry that activation accepts, never from a held export", () => {
  const { snapshot, run, pull, claim, sign, comment } = cutoverFixture({ state: "WAITING" });
  pull.updated_at = "2026-12-02T00:00:00Z";
  pull.user = { type: "User", id: 123 };
  const pin = { number: pull.number, branch: claim.branch, sha: pull.head.sha, seenAt: pull.updated_at,
    initialWaiting: { item: claim.item, openedAt: claim.openedAt } };
  const list = { owner, wipExecutor: { ...config, queueBaseline: { cutoverAt: "2026-12-08T00:00:00Z", historical: [pin] } } };
  const args = { snapshot, list, coordination: extras.coordination, functions: extras.functions };
  const first = bootstrapClaims(args);
  assert.deepEqual(first, { claims: [{ ...claim, parked: true }], holds: [] });
  comment.body = sign(first.claims);
  assert.deepEqual(run(snapshot, list).holds, []);
  assert.equal(run(snapshot, list).queueSummary, "active queue 0/20, historical 1, dependabot 0 (not in the 20), parked 0/30");
  // Without a pin the claim is kept exactly and charged.
  assert.deepEqual(bootstrapClaims({ ...args, list: { owner, wipExecutor: config } }).claims, [claim]);
  assert.deepEqual(bootstrapClaims({ ...args, snapshot: { ...snapshot, complete: false } }),
    { claims: null, holds: [{ code: "WIP_INCOMPLETE_EXPORT" }] });
  assert.equal(bootstrapClaims({ ...args, snapshot: { ...snapshot, pulls: [] } }).claims, null);
});

test("one-time bootstrap: only in bootstrap state, only a listed dispatcher, never once the App has a comment", () => {
  const { snapshot, claim, pull } = cutoverFixture({ state: "WAITING" });
  pull.updated_at = "2026-12-02T00:00:00Z";
  pull.user = { type: "User", id: 123 };
  const { commentId, ...base } = config;
  assert.equal(commentId, 22);
  const ready = { ...base, enabled: false, bootstrap: true };
  const exportOnly = { ...snapshot, comments: [snapshot.comments[0]] };
  const args = (wipExecutor, extra = {}) => ({ list: { owner, wipExecutor }, dispatch, snapshot: exportOnly,
    coordination: extras.coordination, functions: extras.functions, ...extra });
  const ok = planBootstrap(args(ready));
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.claims, [claim]);
  assert.equal(ok.resumeId, null);
  assert.equal(ok.config.commentId, null);
  // Refused when disabled or not in bootstrap state.
  for (const state of [{ ...base, enabled: false }, { ...ready, enabled: true }, { ...ready, bootstrap: "yes" },
    { ...ready, commentId: 22 }, undefined, null]) {
    assert.deepEqual(planBootstrap(args(state)).problems, [state == null ? executorConfig({}).reason : "WIP_BOOTSTRAP_DISABLED"]);
  }
  // Refused for anyone who is not a listed dispatcher, and with no dispatchers at all.
  const stranger = { ...dispatch, event: { ...dispatch.event, sender: { id: 999, login: "stranger", type: "User" } },
    env: { ...dispatch.env, GITHUB_ACTOR_ID: "999", GITHUB_ACTOR: "stranger", GITHUB_TRIGGERING_ACTOR: "stranger" } };
  assert.deepEqual(planBootstrap(args(ready, { dispatch: stranger })).problems, ["WIP_DISPATCH_UNAUTHORIZED"]);
  assert.deepEqual(planBootstrap(args(ready, { dispatch: undefined })).problems, ["WIP_DISPATCH_UNAUTHORIZED"]);
  assert.deepEqual(planBootstrap(args({ ...ready, dispatchers: [] })).problems, ["WIP_DISPATCH_BINDINGS_INVALID"]);
  // Refused once the App has any comment on #3265; only its own pending placeholder resumes.
  const appComment = (body, id = 77) => ({ id, issue_url: issueUrl, user: { id: config.botId, type: "Bot" },
    performed_via_github_app: { id: config.appId }, body, updated_at: "2026-12-08T10:00:00Z" });
  const withComments = (...extra) => args(ready, { snapshot: { ...exportOnly, comments: [exportOnly.comments[0], ...extra] } });
  assert.equal(planBootstrap(withComments(appComment(BOOTSTRAP_PENDING))).resumeId, 77);
  for (const extra of [[appComment("WIP-REGISTER-V1 {}")], [appComment(BOOTSTRAP_PENDING), appComment(BOOTSTRAP_PENDING, 78)],
    [{ ...appComment(BOOTSTRAP_PENDING), performed_via_github_app: null }], [{ ...appComment("x"), user: { id: 5, type: "User" } }]]) {
    assert.deepEqual(planBootstrap(withComments(...extra)).problems, ["WIP_BOOTSTRAP_EXISTS"]);
  }
  // A held export never yields claims.
  assert.deepEqual(planBootstrap(args(ready, { snapshot: { ...exportOnly, pulls: [] } })).problems, ["WIP_STALE_BINDING"]);
  // Normal writes refuse while the bootstrap flag is set.
  assert.equal(executorConfig({ wipExecutor: { ...config, bootstrap: true } }).config, null);
  assert.equal(executorConfig({ wipExecutor: ready }).config, null);
});

test("the writer reads the same PR facts as the gates, the draft state of parked work included", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./wip-executor.mjs", import.meta.url), "utf8");
  assert.match(source, /state: pr\.state, draft: pr\.draft, body: pr\.body/);
  // Every GitHub read goes through gh(), which withholds the write token and the signing key.
  assert.match(source, /loadDependabotEvidence\(pulls, pages, \(path\) => gh\(/);
});

function recoveryFixture() {
  const prior = { ...managed, item: "FN-4.8", branch: "codex/public-need-worker-count", state: "WAITING" };
  const sibling = { ...managed, item: "OI-13", branch: "fix/two", state: "WAITING", session: "s2" };
  const backup = [ownerLane, registerComment([prior, sibling], t0)];
  const late = { ...registerComment([sibling, managed], t0 + 5000), updated_at: second(t0 + 9000) };
  const revision = readWorkRegistry(backup, owner, config).revision;
  const request = { action: "finish", item: prior.item, branch: prior.branch, expectedRevision: revision };
  const pin = { commentId: config.commentId, updated: late.updated_at, revision,
    digest: createHash("sha256").update(late.body).digest("hex"),
    output: createHash("sha256").update(JSON.stringify({ ownerClaims: readClaims(backup, owner), claims: [sibling] })).digest("hex") };
  return { late, sibling, pin, input: { comments: [ownerLane, late], owner, config, session: "s1", request, backup } };
}

test("only the unmodified signed backup supplies authority; the incident is never read as a valid ledger", () => {
  const { late, pin, sibling, input } = recoveryFixture();
  const original = JSON.stringify(input);
  assert.throws(() => readWorkRegistry(input.comments, owner, config), /SNAPSHOT_INVALID/);
  assert.throws(() => writerView(input), /SNAPSHOT_INVALID/);
  assert.throws(() => recoveryView(input), /RECOVERY_REFUSED/);
  const view = recoveryView(input, pin);
  assert.equal(view.comments, input.backup);
  const facts = { ...extras, functions: "| 4.8 | Work |", pullStates: { 4235: "merged" } };
  const plan = planWrite({ ...input, comments: view.comments, snapshotExtras: facts, dispatch, privateKey, now: t0 + 15000 });
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.claims, [sibling]);
  checkRecoveryResult(view, facts, input.comments, owner, plan.claims);
  for (const state of [undefined, "open", "closed"]) {
    assert.throws(() => checkRecoveryResult(view, { ...facts, pullStates: { 4235: state } },
      input.comments, owner, plan.claims), /RECOVERY_CONFLICT/);
  }
  for (const ref of [input.request.branch, "codex/stripe-hosted-test-forms", "codex/market-listing-kind",
    "feat/cc/inquiry-path-priority-markets"]) {
    assert.throws(() => checkRecoveryResult(view, { ...facts, pulls: [{ head: { repo, ref } }] },
      input.comments, owner, plan.claims), /RECOVERY_CONFLICT/);
  }
  assert.throws(() => checkRecoveryResult(view, facts, input.comments, owner, []), /RECOVERY_CONFLICT/);
  assert.throws(() => checkRecoveryResult(view, facts, input.comments, owner, [sibling, managed]), /RECOVERY_CONFLICT/);
  assert.equal(JSON.stringify(input), original);
  const actual = { ...late, body: plan.body, updated_at: second(t0 + 15000) };
  const comments = [ownerLane, actual];
  assert.deepEqual(readWorkRegistry(comments, owner, config).claims, [sibling]);
  assert.throws(() => recoveryView({ ...input, comments }, pin), /RECOVERY_REFUSED/);
  assert.throws(() => recoveryView({ ...input, comments: [ownerLane, { ...late, updated_at: actual.updated_at }] }, pin));
});

test("recovery refuses another operation, session, pin, owner baseline, publisher or signature", () => {
  const { input, pin, late } = recoveryFixture();
  for (const change of [{ action: "reserve" }, { action: "pause" }, { branch: "fix/two" },
    { item: "OI-13" }, { expectedRevision: "f".repeat(64) }]) {
    assert.throws(() => recoveryView({ ...input, request: { ...input.request, ...change } }, pin));
  }
  assert.throws(() => recoveryView({ ...input, session: "s2" }, pin));
  for (const change of [{ digest: "a" }, { commentId: 99 }, { revision: "x" }]) {
    assert.throws(() => recoveryView(input, { ...pin, ...change }));
  }
  for (const comments of [[ownerLane], [ownerLane, late, late], [ownerLane, { ...late, body: late.body + " " }],
    [{ ...ownerLane, body: "" }, late], [ownerLane, { ...late, performed_via_github_app: null }],
    [ownerLane, { ...late, user: { ...late.user, id: 9 } }]]) {
    assert.throws(() => recoveryView({ ...input, comments }, pin));
  }
  for (const backup of [input.comments, [ownerLane, registerComment([], t0)],
    [ownerLane, { ...input.backup[1], updated_at: second(t0 + 1000) }]]) {
    assert.throws(() => recoveryView({ ...input, backup }, pin));
  }
  assert.throws(() => recoveryView({ ...input, config: { ...config,
    publicKey: other.publicKey.export({ type: "spki", format: "pem" }) } }, pin));
});

test("a slow authenticated PATCH can only trigger a retry inside that attempt, never pass a gate", () => {
  const { late } = recoveryFixture();
  const timing = { attempt: 1, elapsed: 3910, receivedAt: t0 + 8910, ownerBaseline: JSON.stringify(readClaims([ownerLane], owner)) };
  const receipt = { comments: [ownerLane, late], owner, config, body: late.body, written: late, signedAt: t0 + 5000 };
  assert.throws(() => verifyWriteReceipt(receipt), /CLOCK_DRIFT/);
  assert.throws(() => attemptReceipt(receipt), /CLOCK_DRIFT/);
  assert.equal(attemptReceipt(receipt, timing), null);
  assert.equal(attemptReceipt(receipt, { ...timing, attempt: 2 }), null);
  assert.throws(() => attemptReceipt(receipt, { ...timing, attempt: 3 }), /WIP_RECOVERY_REQUIRED/);
  assert.throws(() => attemptReceipt(receipt, { ...timing, attempt: undefined }), /CLOCK_DRIFT/);
  assert.throws(() => readWorkRegistry(receipt.comments, owner, config), /SNAPSHOT_INVALID/);
  for (const change of [{ elapsed: 3000 }, { elapsed: NaN }, { receivedAt: t0 + 8000 }, { receivedAt: Infinity }]) {
    assert.throws(() => attemptReceipt(receipt, { ...timing, ...change }), /CLOCK_DRIFT/);
  }
  for (const written of [undefined, { ...late, user: undefined }, { ...late, issue_url: "another" },
    { ...late, performed_via_github_app: { id: 999 } }, { ...late, body: late.body + " " }]) {
    assert.throws(() => attemptReceipt({ ...receipt, written }, timing));
  }
  for (const comments of [[ownerLane, late, late], [{ ...ownerLane, body: "" }, late],
    [ownerLane, { ...late, updated_at: second(t0 + 5000) }], [ownerLane, { ...late, body: "other" }]]) {
    assert.throws(() => attemptReceipt({ ...receipt, comments }, timing));
  }
});

test("third slow response stops with no fourth PATCH and no accepted state", () => {
  const ownerBaseline = JSON.stringify(readClaims([ownerLane], owner));
  let attempts = 0;
  let previous = t0;
  for (const lag of [1000, 1000, 4000]) {
    const signedAt = previous + 1000;
    previous = signedAt + lag;
    const written = { ...registerComment([managed], signedAt), updated_at: second(previous) };
    const comments = [ownerLane, written];
    const verify = () => attemptReceipt({ written, body: written.body, signedAt, comments, config, owner },
      { receivedAt: previous, elapsed: lag, ownerBaseline, attempt: ++attempts });
    if (lag === 4000) assert.throws(verify, /WIP_RECOVERY_REQUIRED/);
    else assert.equal(verify(), null);
    assert.throws(() => readWorkRegistry(comments, owner, config), /SNAPSHOT_INVALID/);
  }
  assert.equal(attempts, 3);
});
