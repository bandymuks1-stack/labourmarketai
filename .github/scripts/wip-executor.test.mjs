import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { encodeCoordinatorRegister, readClaims, readWorkRegistry } from "./work-in-progress.mjs";
import {
  EXECUTOR_ACTIONS,
  executorConfig,
  nextClaims,
  nextWritableSecond,
  parseRequest,
  planWrite,
  signingKeyMatches,
} from "./wip-executor.mjs";

const owner = "owner";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const other = generateKeyPairSync("ed25519");
const config = { appId: 20, botId: 21, commentId: 22, publicKey: publicKey.export({ type: "spki", format: "pem" }) };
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

test("the executor is disabled (fail closed) unless wipExecutor is complete", () => {
  assert.equal(executorConfig({}).config, null);
  assert.equal(executorConfig({ wipExecutor: null }).config, null);
  assert.equal(executorConfig({ wipExecutor: { ...config, enabled: false } }).config, null);
  assert.equal(executorConfig({ wipExecutor: { ...config, commentId: 0 } }).config, null);
  assert.equal(executorConfig({ wipExecutor: { ...config, publicKey: "" } }).config, null);
  assert.equal(executorConfig({ wipExecutor: [] }).config, null);
  assert.deepEqual(executorConfig({ wipExecutor: config }).config, config);
});

test("the live protected list keeps the executor disabled until the owner configures it", async () => {
  const { readFileSync } = await import("node:fs");
  const list = JSON.parse(readFileSync(new URL("../protected-paths.json", import.meta.url), "utf8"));
  assert.equal(executorConfig(list).config, null);
});

test("requests: only the four executable actions; owner lines and control characters refused", () => {
  assert.deepEqual(EXECUTOR_ACTIONS, ["reserve", "activate", "pause", "finish"]);
  const ok = { action: "pause", item: "OI-12", branch: "fix/one", session: "s1", expectedRevision: "a".repeat(64) };
  assert.deepEqual(parseRequest(ok).problems, []);
  assert.match(parseRequest({ ...ok, action: "transfer" }).problems.join(), /not executable/);
  assert.match(parseRequest({ ...ok, action: "owner-approve" }).problems.join(), /owner authority/);
  assert.match(parseRequest({ ...ok, branch: "owner-wip-incident" }).problems.join(), /owner authority/);
  assert.match(parseRequest({ ...ok, session: "s1\nowner-approve x" }).problems.join(), /control character/);
  assert.match(parseRequest({ ...ok, expectedRevision: "abc" }).problems.join(), /revision/);
  assert.match(parseRequest({ ...ok, item: "" }).problems.join(), /item is empty/);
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

test("a valid transition yields one signed line the gates read back exactly", () => {
  const comments = [ownerLane, registerComment([managed], t0 - 5000)];
  const { revision } = readWorkRegistry(comments, owner, config);
  const plan = planWrite({
    comments, owner, config, snapshotExtras: extras,
    request: { action: "pause", item: "OI-12", branch: "fix/one", expectedRevision: revision },
    session: "s1", privateKey, now: t0,
  });
  assert.deepEqual(plan.problems, []);
  assert.ok(plan.body.startsWith("WIP-REGISTER-V1 "));
  assert.ok(!plan.body.includes("\n"));
  const written = { ...comments[1], body: plan.body, updated_at: second(t0) };
  assert.deepEqual(readWorkRegistry([ownerLane, written], owner, config).claims, [{ ...managed, state: "WAITING" }]);
  // Written in a later second than it was signed: the gates refuse it.
  assert.throws(() => readWorkRegistry([ownerLane, { ...written, updated_at: second(t0 + 1000) }], owner, config));
});

test("stale revisions, other sessions and unverifiable registers write nothing", () => {
  const comments = [ownerLane, registerComment([managed], t0 - 5000)];
  const { revision } = readWorkRegistry(comments, owner, config);
  const base = { comments, owner, config, snapshotExtras: extras, session: "s1", privateKey, now: t0 };
  const pause = { action: "pause", item: "OI-12", branch: "fix/one", expectedRevision: revision };
  assert.deepEqual(planWrite({ ...base, request: { ...pause, expectedRevision: "b".repeat(64) } }).problems, ["WIP_STALE_REVISION"]);
  assert.deepEqual(planWrite({ ...base, session: "s9", request: pause }).problems, ["WIP_SESSION_MISMATCH"]);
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
