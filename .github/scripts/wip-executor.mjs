// WIP EXECUTOR — the only writer of the signed WIP register comment on #3265.
//
// Run by .github/workflows/wip-executor.yml (workflow_dispatch, environment
// `wip-executor`, serialized by the `wip-register-writer` concurrency group).
// INERT until the owner configures it: without a complete `wipExecutor` entry
// in .github/protected-paths.json, the App id variable, the App key and the
// signing key it exits 1 and writes nothing.
//
// What it does, and nothing else:
//   1. reads the authoritative register exactly as both gates do
//      (readWorkRegistry from work-in-progress.mjs); the one exception is its
//      own last write that GitHub stamped one to three seconds after the
//      signed second, which it reads as signed so the next accepted request
//      can write a valid revision (writerView), the one-time recovery
//      reads a separate, strictly verified archive instead;
//   2. validates one transition or opening binding with the shared WIP rules;
//   3. signs the complete next snapshot with encodeCoordinatorRegister and
//      PATCHes the one configured register comment on #3265;
//   4. reads it back through readWorkRegistry and fails if the gates would not
//      accept exactly the snapshot it wrote.
//
// It posts exactly one comment ever (the one-time `bootstrap` action, see
// BOOTSTRAP_POST), never edits any other comment, and never
// accepts or writes `owner-approve` / `owner-wip-*` lines: owner authority is
// the owner's alone. The WIP rules themselves live in work-in-progress.mjs
// (Codex-owned); this file only wires them to GitHub and adds no policy.
//
// Activation config (placeholders; added to .github/protected-paths.json only
// in an owner-approved change, never before the App exists):
//   "wipExecutor": {
//     "appId":     <numeric App ID of lm-wip-executor>,
//     "botId":     <numeric id of lm-wip-executor[bot]>,
//     "commentId": <id of the first #3265 comment POSTED BY THAT APP, holding the
//                   bootstrapClaims() snapshot; never the owner's 7458677244>,
//     "publicKey": "<Ed25519 SPKI PEM of WIP_REGISTER_SIGNING_KEY>",
//     "dispatchers": [{ "id": <n>, "login": "<agent identity>", "type": "User",
//                       "session": "<register session>", "canTransfer": false }],
//     "queueBaseline": { "cutoverAt": "2026-12-08T00:00:00Z",
//                        "historical": [{ "number": <= 4022, "branch": "...",
//                          "sha": "<head at cutover>", "seenAt": "<server time < cutover>" }] }
//   }
// While any id is missing the executor and the queue baseline stay off.

import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  auditLegacyBaseline,
  countAgentQueue,
  encodeCoordinatorRegister,
  queueBaselineDrift,
  queueSummary,
  evaluateClaimTransition,
  evaluateOpeningBinding,
  loadDependabotEvidence,
  openingPeriod,
  readClaims,
  readWorkRegistry,
} from "./work-in-progress.mjs";
import { OWNER_USER_ID, ownerLogin } from "./protected-paths.mjs";

export const REPO = "bandymuks1-stack/labourmarketai";
export const REGISTER_ISSUE = 3265;
export const CONFIG_FILE = ".github/protected-paths.json";
export const EXECUTOR_ACTIONS = ["reserve", "activate", "pause", "finish", "transfer", "bind"];
// The one POST the executor can make: the first register comment, once.
export const BOOTSTRAP_POST = Object.freeze(["api", "--method", "POST", "repos/bandymuks1-stack/labourmarketai/issues/3265/comments", "--input", "-"]);
export const BOOTSTRAP_PENDING = "WIP-REGISTER-V1 bootstrap-pending";
const OWNER_AUTHORITY_RE = /owner-(?:approve|wip)/i;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/**
 * The executor config from the protected list, or a reason it is disabled.
 * Disabled (fail closed) when absent, not an object, `enabled === false`, or
 * any id / key is missing. `readWorkRegistry` re-checks the same fields.
 */
export function executorConfig(list, { bootstrap = false } = {}) {
  const cfg = list?.wipExecutor;
  if (cfg === undefined || cfg === null) return { config: null, reason: "wipExecutor is not configured — the executor is disabled" };
  if (typeof cfg !== "object" || Array.isArray(cfg)) return { config: null, reason: "wipExecutor is not an object" };
  // Bootstrap runs only while the gates are still on the owner's lines
  // (enabled:false), the protected list asks for it, and no register comment
  // is pinned. Normal writes refuse while the bootstrap flag is still set.
  if (bootstrap) {
    if (cfg.enabled !== false || cfg.bootstrap !== true || Object.hasOwn(cfg, "commentId")) {
      return { config: null, reason: "WIP_BOOTSTRAP_DISABLED" };
    }
  } else if (cfg.enabled === false || cfg.bootstrap !== undefined) {
    return { config: null, reason: "wipExecutor is disabled" };
  }
  const ids = bootstrap ? ["appId", "botId"] : ["appId", "botId", "commentId"];
  if (!ids.every((k) => Number.isSafeInteger(cfg[k]) && cfg[k] > 0) || typeof cfg.publicKey !== "string" || !cfg.publicKey) {
    return { config: null, reason: "wipExecutor needs appId, botId, commentId and publicKey" };
  }
  // Each protected main-branch binding maps one independent GitHub actor to
  // one lane. Neither the owner account nor the register writer is a dispatcher.
  const actors = cfg.dispatchers;
  const invalid = { config: null, reason: "WIP_DISPATCH_BINDINGS_INVALID" };
  if (!Array.isArray(actors) || !actors.length) return invalid;
  const idsSeen = new Set(), logins = new Set(), sessions = new Set();
  for (const actor of actors) {
    if (!Number.isSafeInteger(actor?.id) || actor.id <= 0 || actor.id === OWNER_USER_ID || actor.id === cfg.botId ||
        !["User", "Bot"].includes(actor.type) || typeof actor.login !== "string" ||
        (actor.canTransfer !== undefined && typeof actor.canTransfer !== "boolean") ||
        !/^[a-zA-Z0-9][a-zA-Z0-9-]*(?:\[bot\])?$/.test(actor.login) ||
        typeof actor.session !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(actor.session) ||
        idsSeen.has(actor.id) || logins.has(actor.login.toLowerCase()) || sessions.has(actor.session)) return invalid;
    idsSeen.add(actor.id);
    logins.add(actor.login.toLowerCase());
    sessions.add(actor.session);
  }
  return { config: { appId: cfg.appId, botId: cfg.botId, commentId: bootstrap ? null : cfg.commentId, publicKey: cfg.publicKey, dispatchers: actors,
    ...(cfg.queueBaseline === undefined ? {} : { queueBaseline: cfg.queueBaseline }) }, reason: null };
}

// GitHub supplies the event and default environment. Dispatch inputs only
// identify the requested lane; they never determine the acting identity.
export function dispatchSession(config, event, env) {
  const sender = event?.sender;
  if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
      env.GITHUB_RUN_ATTEMPT !== "1" || env.GITHUB_REF !== "refs/heads/main" ||
      env.GITHUB_REPOSITORY !== REPO || env.GITHUB_REPOSITORY_ID !== "1243113536" ||
      env.GITHUB_WORKFLOW_REF !== REPO + "/.github/workflows/wip-executor.yml@refs/heads/main" ||
      event?.repository?.id !== 1243113536 || event.repository.full_name !== REPO ||
      !sender || env.GITHUB_ACTOR_ID !== String(sender.id) || env.GITHUB_ACTOR !== sender.login ||
      env.GITHUB_TRIGGERING_ACTOR !== sender.login) return null;
  const actor = config.dispatchers.find((entry) =>
    entry.id === sender.id && entry.login === sender.login && entry.type === sender.type);
  return actor?.session ?? null;
}

/** Validate the dispatch inputs; returns { request, session, problems }. */
export function parseRequest(input) {
  const problems = [];
  const action = String(input?.action ?? "").trim();
  const item = String(input?.item ?? "").trim();
  const branch = String(input?.branch ?? "").trim();
  const session = String(input?.session ?? "").trim();
  const expectedRevision = String(input?.expectedRevision ?? "").trim();
  const toSession = String(input?.toSession ?? "");
  const binding = String(input?.binding ?? "");
  for (const [name, value] of Object.entries({ action, item, branch, session, expectedRevision })) {
    if (!value) problems.push(`input ${name} is empty`);
    if (CONTROL_RE.test(value)) problems.push(`input ${name} contains a control character`);
    if (OWNER_AUTHORITY_RE.test(value)) problems.push(`input ${name} carries owner authority text — the executor never writes owner lines`);
  }
  if (action && !EXECUTOR_ACTIONS.includes(action)) {
    problems.push(`action ${JSON.stringify(action)} is not executable here (allowed: ${EXECUTOR_ACTIONS.join(", ")})`);
  }
  if (expectedRevision && !/^[a-f0-9]{64}$/.test(expectedRevision)) problems.push("expected revision is not a register revision");
  const request = { action, item, branch, expectedRevision };
  if (action === "transfer") {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(toSession) || OWNER_AUTHORITY_RE.test(toSession)) {
      problems.push("WIP_INVALID_DESTINATION");
    }
    request.toSession = toSession;
  } else if (toSession) problems.push("WIP_UNEXPECTED_DESTINATION");
  if (action === "bind") {
    if (!/^[1-9][0-9]*@[a-f0-9]{40}$/.test(binding)) problems.push("WIP_INVALID_BINDING");
    request.binding = binding;
  } else if (binding) problems.push("WIP_UNEXPECTED_BINDING");
  return { request, session, problems };
}

/** The live claims after an accepted transition. DONE leaves the live list. */
export function nextClaims(claims, request, claim) {
  // evaluateClaimTransition already refused any request with more than one
  // related claim, so at most one entry matches.
  const same = (c) => c.item === request.item && c.branch === request.branch;
  if (claim.state === "DONE") return claims.filter((c) => !same(c));
  const next = { item: claim.item, branch: claim.branch, session: claim.session, state: claim.state, pull: claim.pull, openedAt: claim.openedAt };
  const at = claims.findIndex(same);
  // A transfer can carry an existing initial marker, never mint one.
  if (request.action === "transfer" && claims[at]?.parked && claim.parked) next.parked = true;
  return at === -1 ? [...claims, next] : claims.map((c, i) => (i === at ? next : c));
}

/** The signing key must be the configured register key (ed25519). */
export function signingKeyMatches(privateKey, publicKeyPem) {
  try {
    if (privateKey.asymmetricKeyType !== "ed25519") return false;
    const derived = createPublicKey(privateKey).export({ type: "spki", format: "der" });
    const pinned = createPublicKey(publicKeyPem).export({ type: "spki", format: "der" });
    return derived.equals(pinned);
  } catch {
    return false;
  }
}

/** A second strictly after `lastSecondIso` (GitHub's updated_at), as epoch ms. */
export function nextWritableSecond(lastSecondIso, nowMs) {
  const last = Date.parse(String(lastSecondIso ?? ""));
  const floor = Number.isFinite(last) ? last + 1000 : 0;
  return Math.max(Math.floor(nowMs / 1000) * 1000, floor);
}

/** How far into a second a write may still be signed (the PATCH must land in it). */
export const WRITE_LEAD_MS = 300;
/** Where in a fresh second a delayed write is signed. */
export const WRITE_OFFSET_MS = 50;

/**
 * The moment to sign and PATCH: now, when now is early in a writable second;
 * otherwise the start of the next writable second. The reads before a write
 * take most of a second, so signing at whatever moment they end often put the
 * PATCH into the next GitHub second (three times in a row on 2026-12-19,
 * leaving a register no gate accepts).
 */
export function writeMoment(lastSecondIso, nowMs) {
  const current = Math.floor(nowMs / 1000) * 1000;
  const writable = nextWritableSecond(lastSecondIso, nowMs);
  if (writable === current && nowMs - current <= WRITE_LEAD_MS) return nowMs;
  return Math.max(writable, current + 1000) + WRITE_OFFSET_MS;
}

const registerPrefix = "WIP-REGISTER-V1 ";
const githubSecond = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");

/**
 * The register as the WRITER reads it. A snapshot this executor signed whose
 * edit GitHub stamped one to three seconds after the signed second (a write
 * that crossed a second on every attempt) reads as the snapshot it signed:
 * every other invariant, the signature included, must still hold. Both gates
 * keep rejecting it, so this only lets the next accepted request write a
 * valid revision of the same claims. Returns the comments unchanged when the
 * register verifies; throws when it is neither valid nor such a crossed write.
 */
export function writerView({ comments, owner, config }) {
  try {
    readWorkRegistry(comments, owner, config);
    return { comments, crossed: false };
  } catch (e) {
    if (e?.message !== "WIP_COORDINATOR_SNAPSHOT_INVALID") throw e;
  }
  const entries = comments.filter((c) => c?.id === config.commentId);
  if (entries.length !== 1) throw new Error("WIP_COORDINATOR_SNAPSHOT_INVALID");
  const [entry] = entries;
  let signedAt = NaN;
  try {
    const { payload } = JSON.parse(String(entry.body).slice(registerPrefix.length));
    signedAt = Date.parse(JSON.parse(payload).signedAt);
  } catch {
    throw new Error("WIP_COORDINATOR_SNAPSHOT_INVALID");
  }
  const updated = Date.parse(String(entry.updated_at ?? ""));
  const second = Math.floor(signedAt / 1000) * 1000;
  if (!String(entry.body).startsWith(registerPrefix) || !Number.isFinite(signedAt) || !Number.isFinite(updated) ||
      updated <= second || updated - second > 3000) {
    throw new Error("WIP_COORDINATOR_SNAPSHOT_INVALID");
  }
  const view = comments.map((c) => (c === entry ? { ...c, updated_at: githubSecond(signedAt) } : c));
  readWorkRegistry(view, owner, config);
  return { comments: view, crossed: true };
}

// Owner-authorized restore for #3265, run 51802252670 only. The incident
// is a compare-before-write lock, NEVER the source of the restored claims.
// The earlier, independently signed backup was committed by #4055. Run
// 51779486124 finished its FN-4.8 reservation. Subsequent temporary claims
// were finished (51788632326, 51793791278), except the now merged #4235.
// Both the backup and the complete intended result are pinned by review.
const recovery = Object.freeze({
  commentId: 7873288875,
  updated: "2026-12-25T14:49:40Z",
  digest: "3647719e81bdf009cafe5f4606d4def49a86439b282a87b52112fd63adca8332",
  revision: "e32d730022900e2d11797bbc1f1150fb5389f80e52b457c20d3c696323c1a504",
  output: "9c0892c232bf8f030e382061f5b256e9eb554acef1d7ed2e0b14ca1c406a3a7e",
});

const hash = (s) => createHash("sha256").update(s).digest("hex");

// Additional evidence only. Does not confer registry authority or replace
// readWorkRegistry. Neither this function nor the caller edits timestamps.
function signedByWriter(entry, config) {
  if (entry?.id !== config.commentId || entry.issue_url !== "https://api.github.com/repos/" + REPO + "/issues/3265" ||
      entry.user?.type !== "Bot" || entry.user.id !== config.botId ||
      entry.performed_via_github_app?.id !== config.appId ||
      typeof entry.body !== "string" || !entry.body.startsWith(registerPrefix)) return false;
  try {
    const { payload, signature } = JSON.parse(entry.body.slice(registerPrefix.length));
    const key = createPublicKey(config.publicKey);
    return key.asymmetricKeyType === "ed25519" && typeof payload === "string" &&
      typeof signature === "string" && verify(null, Buffer.from(payload), key, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}

export function recoveryView({ comments, owner, config, request, session, backup }, pin = recovery) {
  const invalid = () => { throw new Error("WIP_RECOVERY_REFUSED"); };
  const entries = comments.filter(c => c?.id === pin.commentId);
  const [entry] = entries;
  if (entries.length !== 1 || config.commentId !== pin.commentId ||
      entry.updated_at !== pin.updated || !signedByWriter(entry, config) || hash(entry.body) !== pin.digest ||
      request.action !== "finish" || request.item !== "FN-4.8" || request.branch !== "codex/public-need-worker-count" ||
      request.expectedRevision !== pin.revision) invalid();
  // Use only the protected checkout's snapshot and today's public key and
  // queue policy. A change to any owner reservation invalidates the restore.
  const verified = readWorkRegistry(backup, owner, config);
  const old = verified.claims.find(c => c.item === request.item);
  if (verified.revision !== pin.revision || !old || old.branch !== request.branch ||
      old.session !== session || old.pull !== null || old.state !== "WAITING" ||
      JSON.stringify(readClaims(comments, owner)) !== JSON.stringify(readClaims(backup, owner))) invalid();
  return { comments: backup, recoveryOutput: pin.output };
}

export function checkRecoveryResult(view, facts, comments, owner, claims) {
  if (view.recoveryOutput === undefined) return;
  if (facts.pullStates?.[4235] !== "merged" ||
      facts.pulls.some(pr => pr.number === 4235 || (pr.head?.repo?.full_name === REPO &&
        ["codex/public-need-worker-count", "feat/cc/inquiry-path-priority-markets",
          "codex/stripe-hosted-test-forms", "codex/market-listing-kind"].includes(pr.head.ref))) ||
      hash(JSON.stringify({ ownerClaims: readClaims(comments, owner), claims })) !== view.recoveryOutput) {
    throw new Error("WIP_RECOVERY_CONFLICT");
  }
}

// A slow ack does NOT authorize this or any later request. Only the same
// serialized process may retry its already authorized, unmodified plan.
// A lost response, changed owner lines, conflicting read or clock jump
// cannot establish an echo. The next iteration rechecks policy and PRs.
export function attemptReceipt(input, timing) {
  try {
    return verifyWriteReceipt(input);
  } catch (e) {
    if (e.message !== "WIP_WRITE_CLOCK_DRIFT") throw e;
    const { written, comments, owner, config, signedAt } = input;
    // verifyWriteReceipt already checked exact id, body and server time
    // against the single readback. Verify the publisher and signature too.
    const entry = comments.find(c => c?.id === config.commentId);
    const stamp = Date.parse(written.updated_at);
    if (!timing || ![1, 2, 3].includes(timing.attempt) || !Number.isFinite(timing.elapsed) || !Number.isFinite(timing.receivedAt) ||
        !Number.isFinite(stamp) || githubSecond(stamp) !== written.updated_at ||
        stamp <= signedAt || stamp > timing.receivedAt || stamp - signedAt > timing.elapsed ||
        !signedByWriter(entry, config) || written.issue_url !== entry.issue_url ||
        written.user?.type !== "Bot" || written.user.id !== config.botId ||
        (written.performed_via_github_app != null && written.performed_via_github_app.id !== config.appId) ||
        JSON.stringify(readClaims(comments, owner)) !== timing.ownerBaseline) throw e;
    if (timing.attempt === 3) {
      throw new Error("WIP_RECOVERY_REQUIRED: final slow receipt unverified; stop and retain the source revision");
    }
    // No late read is returned as a valid state. Only a strictly verified
    // receipt in the exact server second can complete the write.
    return null;
  }
}

/**
 * Pure core: decide and sign one change. Returns { problems } or
 * { body, claims } — never a body when anything is unproven.
 */
export function planWrite({ comments, owner, config, snapshotExtras, request, session: requestedSession, dispatch, privateKey, now }) {
  const session = dispatch && dispatchSession(config, dispatch.event, dispatch.env);
  if (!session || session !== requestedSession) return { problems: ["WIP_DISPATCH_UNAUTHORIZED"] };
  let registry;
  try {
    registry = readWorkRegistry(comments, owner, config);
  } catch (e) {
    return { problems: [`the current register is not verifiable: ${e.message}`] };
  }
  const snapshot = { ...snapshotExtras, owner, claims: registry.claims, revision: registry.revision, queue: registry.queue };
  if (request.expectedRevision !== registry.revision) return { problems: ["WIP_STALE_REVISION"] };
  const verdict = decideRequest(snapshot, request, session, config);
  if (verdict.problems.length > 0 || !verdict.claim) return { problems: verdict.problems.length ? verdict.problems : ["transition refused"] };
  const claims = nextClaims(registry.claims, request, verdict.claim);
  const body = signRegister({ comments, owner, config, claims, privateKey, now });
  if (!body) return { problems: ["the signed register is not a single WIP-REGISTER-V1 line"] };
  return { problems: [], body, claims, revision: registry.revision };
}

function decideRequest(snapshot, request, session, config) {
  const { item, branch, action } = request;
  const current = snapshot.claims.find((claim) => claim.item === item && claim.branch === branch);
  const related = snapshot.pulls.filter((pr) => pr.head?.repo?.full_name === REPO && pr.head.ref === branch);
  if (related.length > 1) return { problems: ["WIP_CONFLICTING_PULL"] };
  const [pull] = related;
  if (action === "bind") {
    if (!current || current.session !== session || current.state !== "ACTIVE") {
      return { problems: ["WIP_SESSION_MISMATCH"] };
    }
    const opening = snapshot.openings?.[pull?.number];
    if (!pull || request.binding !== pull.number + "@" + pull.head.sha ||
        (current.pull === pull.number && current.openedAt === opening?.openedAt)) {
      return { problems: ["WIP_STALE_BINDING"] };
    }
    const result = evaluateOpeningBinding({ snapshot, pull, opening });
    if (result.claim && (result.claim.item !== item || result.claim.session !== session)) {
      return { problems: ["WIP_WRONG_WORK_ITEM"] };
    }
    return result;
  }
  if (action === "transfer") {
    const source = config.dispatchers.find((entry) => entry.session === session);
    const destination = config.dispatchers.find((entry) => entry.session === request.toSession);
    if (!source?.canTransfer) return { problems: ["WIP_TRANSFER_FORBIDDEN"] };
    if (!destination) return { problems: ["WIP_INVALID_DESTINATION"] };
    if (pull && current?.pull !== pull.number) return { problems: ["WIP_STALE_BINDING"] };
    return evaluateClaimTransition({ snapshot, request, actor: {
      session, canTransfer: source.canTransfer, transferDestination: destination.session,
    } });
  }
  return evaluateClaimTransition({ snapshot, request, actor: { session } });
}

/**
 * Sign `claims` (already validated) as the complete register. The body is one
 * line starting with the register prefix, so it can never read as an
 * `owner-*` command line.
 */
export function signRegister({ comments, owner, config, claims, privateKey, now }) {
  const body = encodeCoordinatorRegister({
    ownerClaims: readClaims(comments, owner), claims, commentId: config.commentId, privateKey, now,
  });
  return body.startsWith("WIP-REGISTER-V1 ") && !CONTROL_RE.test(body) ? body : null;
}

// Only an exact echo of our own signed payload with a different server
// second is retryable. Never overwrite another revision on a failed read.
export function verifyWriteReceipt({ comments, owner, config, body, written, signedAt }) {
  const entries = comments.filter((entry) => entry?.id === config.commentId);
  const entry = entries[0];
  if (entries.length !== 1 || written?.id !== config.commentId || written.body !== body ||
      entry.body !== body || entry.updated_at !== written.updated_at) throw new Error("WIP_WRITE_CONFLICT");
  const second = new Date(Math.floor(signedAt / 1000) * 1000).toISOString().replace(".000Z", "Z");
  if (entry.updated_at === second) return readWorkRegistry(comments, owner, config);
  if (!Number.isFinite(Date.parse(entry.updated_at)) || Math.abs(Date.parse(entry.updated_at) - Date.parse(second)) > 3000) {
    throw new Error("WIP_WRITE_CLOCK_DRIFT");
  }
  // Check every other invariant, including the signature, using the expected
  // second. This is diagnostic only. Both real readers still reject the edit.
  readWorkRegistry(comments.map((c) => c === entry ? { ...c, updated_at: second } : c), owner, config);
  return null;
}

// Offline only: node .github/scripts/wip-executor.mjs --activation-preflight < export.json
// Supply {repository, issue, complete, comments, pulls, eventsByPull} with
// every page of #3265, open PRs and their opening histories keyed by PR number.
// Only the checkout supplies policy and public pins. Never echo the export.
export function activationPreflight({ snapshot, list, coordination, functions }) {
  const report = { offline: true, total: 0, active: 0, matched: 0, holds: [] };
  let baseline;
  try {
    baseline = auditLegacyBaseline({ snapshot, owner: list?.owner, coordination, functions });
  } catch {
    report.holds.push({ code: "WIP_INCOMPLETE_EXPORT" });
    return report;
  }
  const { normalized, active, total, holds } = baseline;
  Object.assign(report, { active, total, matched: normalized.length, holds });
  const { config } = executorConfig(list);
  if (!config || !config.publicKey.startsWith("-----BEGIN PUBLIC KEY-----")) {
    holds.push({ code: "WIP_PUBLIC_CONFIG_REQUIRED" }, { code: "WIP_SIGNED_REGISTER_UNVERIFIED" });
    return report;
  }
  for (const claim of normalized) {
    if (!config.dispatchers.some((actor) => actor.session === claim.session)) {
      holds.push({ code: "WIP_DISPATCH_BINDING_REQUIRED", pull: claim.pull });
    }
  }
  let signed;
  try {
    signed = readWorkRegistry(snapshot.comments, list.owner, config);
  } catch {
    holds.push({ code: "WIP_SIGNED_REGISTER_UNVERIFIED" });
    return report;
  }
  if (signed.queue) {
    report.queue = countAgentQueue({ ...signed, pulls: snapshot.pulls });
    report.queueSummary = queueSummary({ ...signed, pulls: snapshot.pulls });
    // Closed or merged pins only shrink the backlog. A pinned number on
    // another branch, or a cutover WAITING claim without its signed marker,
    // would substitute or misplace work, so activation holds.
    for (const pull of queueBaselineDrift({ ...signed, pulls: snapshot.pulls })) {
      holds.push({ code: "WIP_QUEUE_BASELINE_MISMATCH", pull });
    }
  }
  // At first activation the signed state must preserve every live owner
  // claim. Ordering is immaterial. A valid signature alone is insufficient.
  if (signed.claims.length !== total || normalized.some((claim) =>
    !signed.claims.some((c) => Object.keys(claim).every((key) => c[key] === claim[key])))) {
    holds.push({ code: "WIP_CUTOVER_MISMATCH" });
  }
  return report;
}

/**
 * First signed entry (empty-register bootstrap), offline and pure: the exact
 * claims the first WIP-REGISTER-V1 revision must carry. Every live owner
 * claim is kept as audited; a WAITING claim pinned as initialWaiting in the
 * protected queueBaseline gets its one-time parked marker. Anything the audit
 * holds returns no claims. Signing and the one-time post stay with the App;
 * activationPreflight must then accept the posted comment before the owner
 * pins its id as wipExecutor.commentId.
 */
export function bootstrapClaims({ snapshot, list, coordination, functions }) {
  let baseline;
  try {
    baseline = auditLegacyBaseline({ snapshot, owner: list?.owner, coordination, functions });
  } catch {
    return { claims: null, holds: [{ code: "WIP_INCOMPLETE_EXPORT" }] };
  }
  if (baseline.holds.length) return { claims: null, holds: baseline.holds };
  const pins = list?.wipExecutor?.queueBaseline?.historical;
  const waiting = Array.isArray(pins) ? pins.filter((pin) => pin?.initialWaiting) : [];
  const claims = baseline.normalized.map((claim) => waiting.some((pin) => claim.state === "WAITING" &&
    pin.number === claim.pull && pin.branch === claim.branch && pin.initialWaiting.item === claim.item &&
    pin.initialWaiting.openedAt === claim.openedAt) ? { ...claim, parked: true } : claim);
  return { claims, holds: [] };
}

/**
 * One-time bootstrap, pure core. Only a listed dispatcher, only while the
 * protected list is in bootstrap state, and only if the App has no comment on
 * #3265 yet (or exactly its own unfinished pending placeholder, to resume).
 * Returns { problems } or { claims, resumeId } — never a body.
 */
export function planBootstrap({ list, dispatch, snapshot, coordination, functions }) {
  const { config, reason } = executorConfig(list, { bootstrap: true });
  if (!config) return { problems: [reason] };
  if (!dispatch || !dispatchSession(config, dispatch.event, dispatch.env)) return { problems: ["WIP_DISPATCH_UNAUTHORIZED"] };
  const comments = Array.isArray(snapshot?.comments) ? snapshot.comments : null;
  if (!comments) return { problems: ["WIP_INCOMPLETE_EXPORT"] };
  const own = comments.filter((c) => c?.user?.id === config.botId || c?.performed_via_github_app?.id === config.appId);
  let resumeId = null;
  if (own.length === 1 && own[0].body === BOOTSTRAP_PENDING && own[0].user?.id === config.botId &&
      own[0].user?.type === "Bot" && own[0].performed_via_github_app?.id === config.appId &&
      Number.isSafeInteger(own[0].id) && own[0].id > 0) resumeId = own[0].id;
  else if (own.length) return { problems: ["WIP_BOOTSTRAP_EXISTS"] };
  const first = bootstrapClaims({ snapshot, list, coordination, functions });
  if (!first.claims) return { problems: first.holds.map((hold) => hold.code) };
  return { problems: [], config, claims: first.claims, resumeId };
}

function offlinePreflight() {
  try {
    const report = activationPreflight({
      snapshot: JSON.parse(readFileSync(0, "utf8")),
      list: JSON.parse(readFileSync(CONFIG_FILE, "utf8")),
      coordination: readFileSync("docs/program/COORDINATION_REGISTER.md", "utf8"),
      functions: readFileSync("docs/program/FUNCTION_REGISTER.md", "utf8"),
    });
    console.log(JSON.stringify(report));
    process.exitCode = report.holds.length ? 1 : 0;
  } catch {
    console.error("WIP_PREFLIGHT_INPUT_INVALID");
    process.exitCode = 1;
  }
}

// ── GitHub I/O (only in the workflow) ─────────────────────────────────────

function gh(args, input) {
  // Only the pinned comment PATCH receives the App token. No gh subprocess
  // needs signing material, and all reads use the read-only workflow token.
  const { WIP_WRITE_TOKEN, WIP_REGISTER_SIGNING_KEY, ...env } = process.env;
  if (input !== undefined) {
    const bootstrapPost = args.length === BOOTSTRAP_POST.length && args.every((arg, i) => arg === BOOTSTRAP_POST[i]);
    if ((!bootstrapPost && (args[1] !== "--method" || args[2] !== "PATCH")) || !WIP_WRITE_TOKEN) throw new Error("WIP_WRITE_REFUSED");
    env.GH_TOKEN = WIP_WRITE_TOKEN;
  }
  return execFileSync("gh", args, { encoding: "utf8", input, env, maxBuffer: 64 * 1024 * 1024 });
}

function pages(path) {
  const result = JSON.parse(gh(["api", "--paginate", "--slurp", path]));
  if (!Array.isArray(result) || !result.length || !result.every(Array.isArray)) throw new Error("incomplete GitHub snapshot");
  return result.flat();
}

export function liveOpenings(pulls, branch, readPages = pages) {
  const matched = pulls.filter((pr) => pr.head?.repo?.full_name === REPO && pr.head.ref === branch);
  if (matched.length > 1) throw new Error("WIP_CONFLICTING_PULL");
  if (!matched.length) return {};
  const [pr] = matched;
  if (pr.state !== "open" || !/^[0-9a-f]{40}$/.test(pr.head.sha)) throw new Error("WIP_UNVERIFIED_OPENING");
  return { [pr.number]: { number: pr.number, ...openingPeriod(pr, undefined, readPages) } };
}

function branchExists(branch) {
  try {
    gh(["api", `repos/${REPO}/branches/${encodeURIComponent(branch)}`, "--silent"]);
    return true;
  } catch (e) {
    return /HTTP 404/.test(String(e?.stderr ?? e?.message)) ? false : undefined;
  }
}

function pullState(number) {
  const pr = JSON.parse(gh(["api", `repos/${REPO}/pulls/${number}`]));
  return pr.merged ? "merged" : pr.state;
}

export function requireCurrentPolicy(sha, readRef = (path) => JSON.parse(gh(["api", path]))) {
  if (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha) ||
      readRef(`repos/${REPO}/git/ref/heads/main`)?.object?.sha !== sha) {
    throw new Error("WIP_STALE_POLICY");
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const fail = (msg) => {
    console.error(`::error::wip-executor: ${msg}`);
    process.exit(1);
  };
  if (process.env.GITHUB_REPOSITORY !== REPO) fail("wrong repository");
  if (process.env.GITHUB_REF !== "refs/heads/main") fail("runs only from main");
  for (const name of ["GH_TOKEN", "WIP_WRITE_TOKEN", "WIP_EXECUTOR_APP_ID", "WIP_REGISTER_SIGNING_KEY"]) {
    if (!process.env[name]) fail(`${name} is missing`);
  }
  const list = JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
  const owner = list.owner;
  if (!ownerLogin(owner)) fail("the protected list names no owner");
  if (process.env.INPUT_ACTION === "bootstrap") return bootstrap(list, owner, fail);
  const { config, reason } = executorConfig(list);
  if (!config) fail(reason);
  if (String(config.appId) !== String(process.env.WIP_EXECUTOR_APP_ID).trim()) fail("WIP_EXECUTOR_APP_ID does not match wipExecutor.appId");

  let privateKey;
  try {
    privateKey = createPrivateKey(process.env.WIP_REGISTER_SIGNING_KEY);
  } catch {
    fail("WIP_REGISTER_SIGNING_KEY is not a private key");
  }
  if (!signingKeyMatches(privateKey, config.publicKey)) fail("the signing key does not match wipExecutor.publicKey");

  const { request, session, problems } = parseRequest({
    action: process.env.INPUT_ACTION, item: process.env.INPUT_ITEM, branch: process.env.INPUT_BRANCH,
    session: process.env.INPUT_SESSION, expectedRevision: process.env.INPUT_EXPECTED_REVISION,
    toSession: process.env.INPUT_TO_SESSION, binding: process.env.INPUT_BINDING,
  });
  if (problems.length) fail(problems.join("; "));

  const dispatch = { event: JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")), env: process.env };
  if (dispatchSession(config, dispatch.event, dispatch.env) !== session) fail("WIP_DISPATCH_UNAUTHORIZED");
  const laneComments = () => pages(`repos/${REPO}/issues/${REGISTER_ISSUE}/comments?per_page=100`);
  let comments = laneComments();
  let view;
  try {
    view = writerView({ comments, owner, config });
  } catch (e) {
    if (e.message !== "WIP_COORDINATOR_SNAPSHOT_INVALID") fail(e.message);
    const backup = JSON.parse(readFileSync(".github/scripts/work-in-progress.replay.json", "utf8")).comments;
    view = recoveryView({ comments, owner, config, request, session, backup });
  }
  if (view.crossed) {
    console.log("::warning::wip-executor: the last write crossed a GitHub second; this write re-signs the same claims with the accepted change.");
  }
  const registry = readWorkRegistry(view.comments, owner, config);
  if (registry.revision !== request.expectedRevision) fail("WIP_STALE_REVISION");
  const current = registry.claims.find((c) => c.item === request.item || c.branch === request.branch);
  const readFacts = () => {
    const pulls = pages(`repos/${REPO}/pulls?state=open&per_page=100`).map((pr) => ({
      number: pr.number, state: pr.state, draft: pr.draft, body: pr.body, created_at: pr.created_at,
      user: { id: pr.user?.id, login: pr.user?.login, type: pr.user?.type },
      head: { ref: pr.head.ref, sha: pr.head.sha, repo: { full_name: pr.head.repo?.full_name, id: pr.head.repo?.id } },
    })).sort((a, b) => a.number - b.number);
    // Same commit-provenance check as the read-only gates (fail closed).
    loadDependabotEvidence(pulls, pages, (path) => gh(["api", "-H", "Accept: application/vnd.github.raw+json", path]));
    const pullStates = {};
    if (view.recoveryOutput) pullStates[4235] = pullState(4235);
    if (current?.pull && !pulls.some((p) => p.number === current.pull)) pullStates[current.pull] = pullState(current.pull);
    return {
      pulls, pullStates, openings: liveOpenings(pulls, request.branch),
      branchExists: request.action === "reserve" && !pulls.some((p) =>
        p.head.repo.full_name === REPO && p.head.ref === request.branch) ? branchExists(request.branch) : undefined,
    };
  };
  const facts = readFacts();
  const snapshotExtras = {
    ...facts,
    coordination: readFileSync("docs/program/COORDINATION_REGISTER.md", "utf8"),
    functions: readFileSync("docs/program/FUNCTION_REGISTER.md", "utf8"),
  };

  // At most one signed revision per second, and the signature's second must
  // equal the comment's updated_at second (readWorkRegistry checks it). The
  // transition is decided ONCE against the verified revision; a retry only
  // re-signs the same claims in a later second, and only while the owner's
  // own lines are unchanged.
  const plan = planWrite({ comments: view.comments, owner, config, snapshotExtras, request, session, dispatch, privateKey, now: Date.now() });
  if (plan.problems.length) fail(plan.problems.join("; "));
  checkRecoveryResult(view, facts, comments, owner, plan.claims);
  console.log(`wip-executor: ${request.action} ${request.item} ${request.branch} accepted against revision ${plan.revision}.`);
  const ownerBaseline = JSON.stringify(readClaims(comments, owner));
  let previous = comments.find((c) => c?.id === config.commentId);
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (JSON.stringify(readFacts()) !== JSON.stringify(facts)) fail("WIP_CHANGED_PULL_SNAPSHOT");
    comments = laneComments();
    const live = comments.filter((entry) => entry?.id === config.commentId);
    if (live.length !== 1 || live[0].body !== previous.body || live[0].updated_at !== previous.updated_at ||
        live[0].user?.id !== config.botId || live[0].performed_via_github_app?.id !== config.appId) fail("WIP_WRITE_CONFLICT");
    if (JSON.stringify(readClaims(comments, owner)) !== ownerBaseline) {
      fail("the owner's own WIP lines changed during the write; dispatch again");
    }
    // Last network read on every attempt, after paginating PRs and comments.
    requireCurrentPolicy(process.env.GITHUB_SHA);
    // Sign and PATCH early in a writable second: the reads above take most of
    // a second, and GitHub stamps the edit with its own second.
    const writeAt = writeMoment(previous.updated_at, Date.now());
    const wait = writeAt - Date.now();
    if (wait > 4000) fail("WIP_WRITE_CLOCK_DRIFT");
    if (wait > 0) await sleep(wait);
    const started = performance.now();
    const signedAt = Date.now();
    const body = signRegister({ comments, owner, config, claims: plan.claims, privateKey, now: signedAt });
    if (!body) fail("the signed register is not a single WIP-REGISTER-V1 line");
    const written = JSON.parse(gh(
      ["api", "--method", "PATCH", `repos/${REPO}/issues/comments/${config.commentId}`, "--input", "-"],
      JSON.stringify({ body }),
    ));
    const timing = { attempt, ownerBaseline, elapsed: performance.now() - started, receivedAt: Date.now() };
    previous = written;
    comments = laneComments();
    const back = attemptReceipt({ comments, owner, config, body, written, signedAt }, timing);
    if (!back) {
      console.log(`::warning::wip-executor: attempt ${attempt} crossed a GitHub timestamp second.`);
      continue;
    }
    if (JSON.stringify(back.claims) !== JSON.stringify(plan.claims)) fail("the register read back differs from the snapshot written");
    console.log(`wip-executor: register written and verified; new revision ${back.revision}.`);
    return;
  }
  // The gates refuse this write; the next accepted request heals it. Print
  // the revision that request is prepared against (nothing else can).
  try {
    const signed = readWorkRegistry(writerView({ comments: laneComments(), owner, config }).comments, owner, config);
    console.log(`::warning::wip-executor: prepare the next request against revision ${signed.revision}.`);
  } catch {
    // Not a crossed write of this executor: nothing to print.
  }
  fail("the written register does not verify; the gates fail closed until a valid revision is written");
}

// One-time: create the App's register comment and sign the audited first
// snapshot into it. Its id goes into wipExecutor.commentId only through an
// owner-approved change, after activationPreflight accepts it.
async function bootstrap(list, owner, fail) {
  const { config, reason } = executorConfig(list, { bootstrap: true });
  if (!config) fail(reason);
  if (String(config.appId) !== String(process.env.WIP_EXECUTOR_APP_ID).trim()) fail("WIP_EXECUTOR_APP_ID does not match wipExecutor.appId");
  let privateKey;
  try {
    privateKey = createPrivateKey(process.env.WIP_REGISTER_SIGNING_KEY);
  } catch {
    fail("WIP_REGISTER_SIGNING_KEY is not a private key");
  }
  if (!signingKeyMatches(privateKey, config.publicKey)) fail("the signing key does not match wipExecutor.publicKey");
  for (const name of ["INPUT_ITEM", "INPUT_BRANCH", "INPUT_EXPECTED_REVISION", "INPUT_TO_SESSION", "INPUT_BINDING"]) {
    if (process.env[name]) fail("bootstrap takes only the session input");
  }
  const dispatch = { event: JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")), env: process.env };
  const session = dispatchSession(config, dispatch.event, dispatch.env);
  if (!session || session !== String(process.env.INPUT_SESSION ?? "").trim()) fail("WIP_DISPATCH_UNAUTHORIZED");
  const laneComments = () => pages(`repos/${REPO}/issues/${REGISTER_ISSUE}/comments?per_page=100`);
  const exportNow = () => {
    const comments = laneComments();
    const pulls = pages(`repos/${REPO}/pulls?state=open&per_page=100`);
    const eventsByPull = {};
    for (const claim of readClaims(comments, owner)) {
      if (claim.pull) eventsByPull[claim.pull] = pages(`repos/${REPO}/issues/${claim.pull}/events?per_page=100`);
    }
    return { complete: true, repository: REPO, issue: REGISTER_ISSUE, comments, pulls, eventsByPull };
  };
  const files = {
    coordination: readFileSync("docs/program/COORDINATION_REGISTER.md", "utf8"),
    functions: readFileSync("docs/program/FUNCTION_REGISTER.md", "utf8"),
  };
  let snapshot = exportNow();
  const plan = planBootstrap({ list, dispatch, snapshot, ...files });
  if (plan.problems.length) fail(plan.problems.join("; "));
  requireCurrentPolicy(process.env.GITHUB_SHA);
  let commentId = plan.resumeId;
  if (!commentId) {
    const created = JSON.parse(gh([...BOOTSTRAP_POST], JSON.stringify({ body: BOOTSTRAP_PENDING })));
    if (!Number.isSafeInteger(created?.id) || created.user?.id !== config.botId) fail("WIP_BOOTSTRAP_CREATE_UNVERIFIED");
    commentId = created.id;
  }
  const target = { ...config, commentId };
  let previous = laneComments().find((c) => c?.id === commentId);
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (!previous || previous.body !== BOOTSTRAP_PENDING) fail("WIP_WRITE_CONFLICT");
    const writeAt = nextWritableSecond(previous.updated_at, Date.now());
    const wait = writeAt + 50 - Date.now();
    if (wait > 4000) fail("WIP_WRITE_CLOCK_DRIFT");
    if (wait > 0) await sleep(wait);
    // Re-audit right before signing: the claims must not have moved.
    snapshot = exportNow();
    const again = planBootstrap({ list, dispatch, snapshot, ...files });
    if (again.problems.length || again.resumeId !== commentId ||
        JSON.stringify(again.claims) !== JSON.stringify(plan.claims)) fail("WIP_CHANGED_PULL_SNAPSHOT");
    requireCurrentPolicy(process.env.GITHUB_SHA);
    const signedAt = Date.now();
    const body = signRegister({ comments: snapshot.comments, owner, config: target, claims: plan.claims, privateKey, now: signedAt });
    if (!body) fail("the signed register is not a single WIP-REGISTER-V1 line");
    const written = JSON.parse(gh(
      ["api", "--method", "PATCH", `repos/${REPO}/issues/comments/${commentId}`, "--input", "-"],
      JSON.stringify({ body }),
    ));
    const back = verifyWriteReceipt({ comments: laneComments(), owner, config: target, body, written, signedAt });
    if (!back) {
      // Crossed a second: put the placeholder back so a retry starts clean.
      previous = JSON.parse(gh(
        ["api", "--method", "PATCH", `repos/${REPO}/issues/comments/${commentId}`, "--input", "-"],
        JSON.stringify({ body: BOOTSTRAP_PENDING }),
      ));
      continue;
    }
    if (JSON.stringify(back.claims) !== JSON.stringify(plan.claims)) fail("the register read back differs from the snapshot written");
    console.log(`wip-executor: bootstrap register comment ${commentId} written and verified (revision ${back.revision}).`);
    console.log("Next: activationPreflight on a fresh export, then an owner-approved change sets commentId, removes bootstrap and enables.");
    return;
  }
  fail("the bootstrap register does not verify; nothing is pinned, retry once the clock settles");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length === 3 && process.argv[2] === "--activation-preflight") offlinePreflight();
  else if (process.argv.length !== 2) {
    console.error("WIP_UNEXPECTED_ARGUMENTS");
    process.exitCode = 1;
  } else main().catch((e) => {
    console.error(`::error::wip-executor: ${e.message} — fail closed.`);
    process.exit(1);
  });
}
