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
//      (readWorkRegistry from work-in-progress.mjs);
//   2. validates the ONE requested change with evaluateClaimTransition;
//   3. signs the complete next snapshot with encodeCoordinatorRegister and
//      PATCHes the one configured register comment on #3265;
//   4. reads it back through readWorkRegistry and fails if the gates would not
//      accept exactly the snapshot it wrote.
//
// It never posts a new comment, never edits any other comment, and never
// accepts or writes `owner-approve` / `owner-wip-*` lines: owner authority is
// the owner's alone. The WIP rules themselves live in work-in-progress.mjs
// (Codex-owned); this file only wires them to GitHub and adds no policy.

import { execFileSync } from "node:child_process";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  encodeCoordinatorRegister,
  evaluateClaimTransition,
  readClaims,
  readWorkRegistry,
} from "./work-in-progress.mjs";
import { ownerLogin } from "./protected-paths.mjs";

export const REPO = "bandymuks1-stack/labourmarketai";
export const REGISTER_ISSUE = 3265;
export const CONFIG_FILE = ".github/protected-paths.json";
/** Actions this executor performs. `transfer` needs an authorized-session
 * registry the WIP API does not provide yet, so it is refused (fail closed). */
export const EXECUTOR_ACTIONS = ["reserve", "activate", "pause", "finish"];
const OWNER_AUTHORITY_RE = /owner-(?:approve|wip)/i;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/**
 * The executor config from the protected list, or a reason it is disabled.
 * Disabled (fail closed) when absent, not an object, `enabled === false`, or
 * any id / key is missing. `readWorkRegistry` re-checks the same fields.
 */
export function executorConfig(list) {
  const cfg = list?.wipExecutor;
  if (cfg === undefined || cfg === null) return { config: null, reason: "wipExecutor is not configured — the executor is disabled" };
  if (typeof cfg !== "object" || Array.isArray(cfg)) return { config: null, reason: "wipExecutor is not an object" };
  if (cfg.enabled === false) return { config: null, reason: "wipExecutor is disabled" };
  const ids = ["appId", "botId", "commentId"];
  if (!ids.every((k) => Number.isSafeInteger(cfg[k]) && cfg[k] > 0) || typeof cfg.publicKey !== "string" || !cfg.publicKey) {
    return { config: null, reason: "wipExecutor needs appId, botId, commentId and publicKey" };
  }
  return { config: { appId: cfg.appId, botId: cfg.botId, commentId: cfg.commentId, publicKey: cfg.publicKey }, reason: null };
}

/** Validate the dispatch inputs; returns { request, session, problems }. */
export function parseRequest(input) {
  const problems = [];
  const action = String(input?.action ?? "").trim();
  const item = String(input?.item ?? "").trim();
  const branch = String(input?.branch ?? "").trim();
  const session = String(input?.session ?? "").trim();
  const expectedRevision = String(input?.expectedRevision ?? "").trim();
  for (const [name, value] of Object.entries({ action, item, branch, session, expectedRevision })) {
    if (!value) problems.push(`input ${name} is empty`);
    if (CONTROL_RE.test(value)) problems.push(`input ${name} contains a control character`);
    if (OWNER_AUTHORITY_RE.test(value)) problems.push(`input ${name} carries owner authority text — the executor never writes owner lines`);
  }
  if (action && !EXECUTOR_ACTIONS.includes(action)) {
    problems.push(`action ${JSON.stringify(action)} is not executable here (allowed: ${EXECUTOR_ACTIONS.join(", ")})`);
  }
  if (expectedRevision && !/^[a-f0-9]{64}$/.test(expectedRevision)) problems.push("expected revision is not a register revision");
  return { request: { action, item, branch, expectedRevision }, session, problems };
}

/** The live claims after an accepted transition. DONE leaves the live list. */
export function nextClaims(claims, request, claim) {
  // evaluateClaimTransition already refused any request with more than one
  // related claim, so at most one entry matches.
  const same = (c) => c.item === request.item && c.branch === request.branch;
  if (claim.state === "DONE") return claims.filter((c) => !same(c));
  const next = { item: claim.item, branch: claim.branch, session: claim.session, state: claim.state, pull: claim.pull, openedAt: claim.openedAt };
  const at = claims.findIndex(same);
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

/**
 * Pure core: decide and sign one change. Returns { problems } or
 * { body, claims } — never a body when anything is unproven.
 */
export function planWrite({ comments, owner, config, snapshotExtras, request, session, privateKey, now }) {
  let registry;
  try {
    registry = readWorkRegistry(comments, owner, config);
  } catch (e) {
    return { problems: [`the current register is not verifiable: ${e.message}`] };
  }
  const snapshot = { ...snapshotExtras, owner, claims: registry.claims, revision: registry.revision };
  const verdict = evaluateClaimTransition({ snapshot, request, actor: { session } });
  if (verdict.problems.length > 0 || !verdict.claim) return { problems: verdict.problems.length ? verdict.problems : ["transition refused"] };
  const claims = nextClaims(registry.claims, request, verdict.claim);
  const body = signRegister({ comments, owner, config, claims, privateKey, now });
  if (!body) return { problems: ["the signed register is not a single WIP-REGISTER-V1 line"] };
  return { problems: [], body, claims, revision: registry.revision };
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

// ── GitHub I/O (only in the workflow) ─────────────────────────────────────

function gh(args, input) {
  return execFileSync("gh", args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 });
}

function pages(path) {
  const result = JSON.parse(gh(["api", "--paginate", "--slurp", path]));
  if (!Array.isArray(result) || !result.length || !result.every(Array.isArray)) throw new Error("incomplete GitHub snapshot");
  return result.flat();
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const fail = (msg) => {
    console.error(`::error::wip-executor: ${msg} — nothing written.`);
    process.exit(1);
  };
  if (process.env.GITHUB_REPOSITORY !== REPO) fail("wrong repository");
  if (process.env.GITHUB_REF !== "refs/heads/main") fail("runs only from main");
  for (const name of ["GH_TOKEN", "WIP_EXECUTOR_APP_ID", "WIP_REGISTER_SIGNING_KEY"]) {
    if (!process.env[name]) fail(`${name} is missing`);
  }
  const list = JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
  const owner = list.owner;
  if (!ownerLogin(owner)) fail("the protected list names no owner");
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
  });
  if (problems.length) fail(problems.join("; "));

  const laneComments = () => pages(`repos/${REPO}/issues/${REGISTER_ISSUE}/comments?per_page=100`);
  let comments = laneComments();
  const pulls = pages(`repos/${REPO}/pulls?state=open&per_page=100`);
  const current = (() => {
    try { return readWorkRegistry(comments, owner, config).claims.find((c) => c.item === request.item || c.branch === request.branch); } catch { return null; }
  })();
  const pullStates = {};
  if (current?.pull && !pulls.some((p) => p.number === current.pull)) pullStates[current.pull] = pullState(current.pull);
  const snapshotExtras = {
    pulls,
    pullStates,
    // Opening evidence for an open PR is built by work-in-progress.mjs
    // internals that are not exported; transitions that need it fail closed
    // (WIP_UNVERIFIED_OPENING) until an exported snapshot builder exists.
    openings: {},
    branchExists: request.action === "reserve" ? branchExists(request.branch) : undefined,
    coordination: readFileSync("docs/program/COORDINATION_REGISTER.md", "utf8"),
    functions: readFileSync("docs/program/FUNCTION_REGISTER.md", "utf8"),
  };

  // At most one signed revision per second, and the signature's second must
  // equal the comment's updated_at second (readWorkRegistry checks it). The
  // transition is decided ONCE against the verified revision; a retry only
  // re-signs the same claims in a later second, and only while the owner's
  // own lines are unchanged.
  const plan = planWrite({ comments, owner, config, snapshotExtras, request, session, privateKey, now: Date.now() });
  if (plan.problems.length) fail(plan.problems.join("; "));
  console.log(`wip-executor: ${request.action} ${request.item} ${request.branch} accepted against revision ${plan.revision}.`);
  const ownerBaseline = JSON.stringify(readClaims(comments, owner));
  let lastWritten = comments.find((c) => c?.id === config.commentId)?.updated_at;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const writeAt = nextWritableSecond(lastWritten, Date.now());
    const wait = writeAt + 50 - Date.now();
    if (wait > 0) await sleep(wait);
    if (JSON.stringify(readClaims(comments, owner)) !== ownerBaseline) {
      fail("the owner's own WIP lines changed during the write; dispatch again");
    }
    const body = signRegister({ comments, owner, config, claims: plan.claims, privateKey, now: Date.now() });
    if (!body) fail("the signed register is not a single WIP-REGISTER-V1 line");
    const written = JSON.parse(gh(
      ["api", "--method", "PATCH", `repos/${REPO}/issues/comments/${config.commentId}`, "--input", "-"],
      JSON.stringify({ body }),
    ));
    lastWritten = written?.updated_at ?? lastWritten;
    comments = laneComments();
    let back = null;
    try {
      back = readWorkRegistry(comments, owner, config);
    } catch (e) {
      // Most likely the write crossed a second boundary: re-sign in a later second.
      console.log(`::warning::wip-executor: attempt ${attempt} did not verify (${e.message}).`);
      continue;
    }
    if (JSON.stringify(back.claims) !== JSON.stringify(plan.claims)) fail("the register read back differs from the snapshot written");
    console.log(`wip-executor: register written and verified; new revision ${back.revision}.`);
    return;
  }
  fail("the written register does not verify; the gates fail closed until a valid revision is written");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`::error::wip-executor: ${e.message} — fail closed.`);
    process.exit(1);
  });
}
