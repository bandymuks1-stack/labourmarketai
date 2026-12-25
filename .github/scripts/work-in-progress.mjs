import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isOwnerComment, OWNER_USER_ID, ownerLogin } from "./protected-paths.mjs";

const repo = "bandymuks1-stack/labourmarketai";
const coordinationIssue = 3265;
const lastLegacyPull = 4022;
const intakePolicyStart = '2026-12-05T11:00:00Z';
// Owner order 2026-12-09: 10 active work items and 20 open PRs. The count is
// not the problem; uncoordinated work is.
const openLimit = 20;
const activeLimit = 10;
// Owner order 2026-12-09: parked work (a WAITING claim on a draft PR) stays
// open without an open PR slot, so PRs never need to be closed to free slots.
const parkedLimit = 30;
// Owner rule 2026-12-08: the historical backlog is frozen at this instant.
// A protected baseline may pin only PRs whose head predates it.
export const QUEUE_CUTOVER = "2026-12-08T00:00:00Z";
const projectRepoId = 1243113536;
const dependabotId = 49699333;
const itemPattern = /^(?:OI-\d+|FN-\d+(?:\.\d+)+)$/;
const branchPattern = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const claimPattern = /^WIP: (\S+) (\S+) (\S+) (ACTIVE|WAITING|DONE)(?: #(\d+)(?:@(\S+))?)?$/;

export function readClaims(comments, owner) {
  const claims = [];
  const login = ownerLogin(owner);
  for (const comment of comments) {
    const trusted = isOwnerComment(comment, owner);
    // A claim that only LOOKS like the owner's (the pinned ID or the owner's
    // login, but not a direct User comment without App provenance) must stop
    // the check: silently skipping it would hide an ACTIVE claim and free a
    // slot that is in use. Bots and clearly different accounts are ignored.
    const user = comment?.user;
    const ownerLike = user?.type !== "Bot" && (user?.id === OWNER_USER_ID || String(user?.id) === String(OWNER_USER_ID) ||
      (login !== "" && ownerLogin(user?.login) === login));
    if (!trusted && !ownerLike) continue;
    const commentId = Number.isSafeInteger(comment.id) && comment.id > 0 ? comment.id : "unknown";
    for (const [index, line] of String(comment.body).split(/\r?\n/).entries()) {
      if (!line.startsWith("WIP:")) continue;
      const location = `comment=${commentId} line=${index + 1}`;
      if (!trusted) throw new Error(`Unverified owner identity on a coordination claim. WIP_UNVERIFIED_OWNER_CLAIM ${location}`);
      const match = claimPattern.exec(line);
      if (!match) throw new Error(`Malformed claim in the coordination issue. WIP_MALFORMED_CLAIM ${location}`);
      const [, item, branch, session, state, pull, openedAt] = match;
      if (!itemPattern.test(item) || !branchPattern.test(branch)) {
        throw new Error(`Invalid register item or branch in the coordination claim. WIP_INVALID_ITEM_OR_BRANCH ${location}`);
      }
      if (state !== "DONE") claims.push({ item, branch, session, state, pull: Number(pull) || null, openedAt: openedAt ?? null });
    }
  }
  return claims;
}

const coordinatorRegisterPrefix = "WIP-REGISTER-V1 ";
const registerIssueUrl = "https://api.github.com/repos/" + repo + "/issues/" + coordinationIssue;

function registryDigest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function safeId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

/** The trusted executor publishes one complete snapshot to its pinned #3265 comment. */
export function encodeCoordinatorRegister({ ownerClaims, claims, commentId, privateKey, now = Date.now() }) {
  const payload = JSON.stringify({
    repository: repo, issue: coordinationIssue, commentId, signedAt: new Date(now).toISOString(),
    ownerDigest: registryDigest(ownerClaims), claims,
  });
  const signature = sign(null, Buffer.from(payload), privateKey).toString("base64url");
  return coordinatorRegisterPrefix + JSON.stringify({ payload, signature });
}

function gitHubTimestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().replace(".000Z", "Z") === value;
}

function isCoordinatorClaim(claim) {
  if (!claim || typeof claim !== "object") return false;
  const parked = Object.hasOwn(claim, "parked");
  if (Object.keys(claim).length !== (parked ? 7 : 6) ||
      (parked && (claim.parked !== true || claim.state !== "WAITING" || !safeId(claim.pull)))) return false;
  const { item, branch, session, state, pull, openedAt } = claim;
  return typeof item === "string" && itemPattern.test(item) &&
    typeof branch === "string" && branchPattern.test(branch) &&
    typeof session === "string" && sessionPattern.test(session) &&
    (state === "ACTIVE" || state === "WAITING") &&
    ((pull === null && openedAt === null) || (safeId(pull) && gitHubTimestamp(openedAt)));
}

/**
 * Both gates consume this same authoritative register. The coordinator entry
 * never grants owner approval or an incident exception.
 */
export function readWorkRegistry(comments, owner, executor) {
  const ownerClaims = readClaims(comments, owner);
  if (executor === undefined) return { claims: ownerClaims, revision: registryDigest(ownerClaims) };
  if (![executor?.appId, executor?.botId, executor?.commentId].every(safeId) || typeof executor.publicKey !== "string") {
    throw new Error("WIP_COORDINATOR_CONFIG_INVALID");
  }

  const snapshots = comments.filter((comment) => comment?.id === executor.commentId);
  const entry = snapshots[0];
  const body = entry?.body;
  if (snapshots.length !== 1 || entry.issue_url !== registerIssueUrl ||
      entry.user?.type !== "Bot" || entry.user.id !== executor.botId ||
      entry.performed_via_github_app?.id !== executor.appId ||
      typeof body !== "string" || !body.startsWith(coordinatorRegisterPrefix)) {
    throw new Error("WIP_COORDINATOR_SNAPSHOT_UNVERIFIED");
  }

  let snapshot;
  let signedPayload;
  try {
    const { payload, signature } = JSON.parse(body.slice(coordinatorRegisterPrefix.length));
    const key = createPublicKey(executor.publicKey);
    if (key.asymmetricKeyType !== "ed25519" || typeof payload !== "string" ||
        typeof signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(signature) ||
        !verify(null, Buffer.from(payload), key, Buffer.from(signature, "base64url"))) {
      throw new Error("Invalid coordinator signature");
    }
    snapshot = JSON.parse(payload);
    signedPayload = payload;
  } catch {
    throw new Error("WIP_COORDINATOR_SNAPSHOT_INVALID");
  }

  // The writer serializes revisions and publishes at most one per GitHub
  // timestamp second. A previously signed revision cannot validate a later edit.
  const signedAt = Date.parse(snapshot?.signedAt);
  const writtenSecond = Number.isFinite(signedAt)
    ? new Date(Math.floor(signedAt / 1000) * 1000).toISOString().replace(".000Z", "Z")
    : null;
  if (!snapshot || Object.keys(snapshot).length !== 6 || snapshot.repository !== repo ||
      snapshot.issue !== coordinationIssue || snapshot.commentId !== executor.commentId ||
      !gitHubTimestamp(entry.updated_at) || writtenSecond !== entry.updated_at ||
      !Array.isArray(snapshot.claims) || !snapshot.claims.every(isCoordinatorClaim)) {
    throw new Error("WIP_COORDINATOR_SNAPSHOT_INVALID");
  }
  if (snapshot.ownerDigest !== registryDigest(ownerClaims)) {
    throw new Error("WIP_COORDINATOR_OWNER_BASELINE_CHANGED");
  }

  const items = new Set();
  const branches = new Set();
  const pulls = new Set();
  for (const claim of snapshot.claims) {
    if (items.has(claim.item) || branches.has(claim.branch) || pulls.has(claim.pull)) {
      throw new Error("WIP_COORDINATOR_DUPLICATE_CLAIM");
    }
    items.add(claim.item);
    branches.add(claim.branch);
    if (claim.pull !== null) pulls.add(claim.pull);
  }
  if (snapshot.claims.filter((claim) => claim.state === "ACTIVE").length > activeLimit) {
    throw new Error("WIP_COORDINATOR_ACTIVE_LIMIT");
  }
  return { claims: snapshot.claims, revision: registryDigest(signedPayload),
    ...verifiedQueue(executor, ownerClaims, snapshot.claims, writtenSecond) };
}

// A queue policy is inert until the protected checkout pins the cutover
// and the existing signed register verifies. Raw PR input is never a policy.
const verifiedQueues = new WeakMap();

function verifiedQueue(executor, ownerClaims, signedClaims, signedSecond) {
  const policy = executor.queueBaseline;
  const invalid = () => { throw new Error("WIP_QUEUE_BASELINE_INVALID"); };
  if (policy === undefined) {
    if (signedClaims.some((c) => c.parked)) invalid();
    return {};
  }
  if (executor.enabled === false || policy?.cutoverAt !== QUEUE_CUTOVER ||
      policy.cutoverAt > signedSecond || !Array.isArray(policy.historical)) invalid();
  const pins = new Map(), branches = new Set();
  // seenAt is GitHub server time, before the cutover, at which the pinned
  // sha was already the PR head (a pre-cutover export's updated_at, or the
  // first CI run for that head). Comments or labels after the cutover do not
  // matter; only a different head (a new commit) or a claim does.
  for (const pin of policy.historical) {
    if (!pin || typeof pin !== "object" ||
        Object.keys(pin).some((key) => !["number", "branch", "sha", "seenAt", "initialWaiting"].includes(key)) ||
        !safeId(pin.number) || pin.number > lastLegacyPull || pins.has(pin.number) ||
        typeof pin.branch !== "string" || !branchPattern.test(pin.branch) || branches.has(pin.branch) ||
        typeof pin.sha !== "string" || !/^[a-f0-9]{40}$/.test(pin.sha) ||
        !gitHubTimestamp(pin.seenAt) || pin.seenAt >= policy.cutoverAt) invalid();
    const waiting = pin.initialWaiting;
    const source = ownerClaims.filter((c) => c.pull === pin.number || c.branch === pin.branch || c.item === waiting?.item);
    if (waiting === undefined) {
      if (source.length) invalid();
    } else {
      const [row] = source;
      if (source.length !== 1 || row.state !== "WAITING" || row.pull !== pin.number || row.branch !== pin.branch ||
          row.item !== waiting?.item || !gitHubTimestamp(waiting.openedAt) || waiting.openedAt > pin.seenAt ||
          (row.openedAt !== null && row.openedAt !== waiting.openedAt)) invalid();
    }
    pins.set(pin.number, { branch: pin.branch, sha: pin.sha, seenAt: pin.seenAt,
      initialWaiting: waiting && { item: waiting.item, openedAt: waiting.openedAt } });
    branches.add(pin.branch);
  }
  // The signed marker may only originate at cutover. Activation builds a
  // fresh ACTIVE claim without it. Neither pause nor transfer recreates it.
  for (const c of signedClaims) {
    if (!c.parked) continue;
    const pin = pins.get(c.pull);
    if (!pin?.initialWaiting || pin.branch !== c.branch ||
        pin.initialWaiting.item !== c.item || pin.initialWaiting.openedAt !== c.openedAt) invalid();
  }
  const queue = Object.freeze({});
  verifiedQueues.set(queue, pins);
  return { queue };
}

// Owner decision B: the exact Dependabot identity on a project branch is
// counted and checked, but never takes one of the agents' open PR slots.
// The PR author alone proves nothing: anyone who can push to the branch can
// add commits. A PR counts as Dependabot only when the snapshot loader read
// every commit on it (GitHub's pulls/{n}/commits) and each one is authored by
// dependabot[bot], committed by dependabot[bot] or GitHub's web-flow signer,
// and verified by GitHub, AND every changed file (pulls/{n}/files) is a
// dependency manifest, a lockfile, or a workflow whose changed lines are only
// `uses:` version pins and their comments. A REST API commit can carry
// Dependabot's noreply author and still be web-flow verified, so identity
// alone can be forged; the scope cannot exceed a dependency bump. Anything
// else, an API error included, is charged and needs full admission.
const webFlowId = 19864447;
const maxPullCommits = 250; // GitHub's pulls/{n}/commits returns at most 250.
const maxPullFiles = 3000; // GitHub's pulls/{n}/files returns at most 3000.
const dependabotVerified = new WeakSet();
const lockFile = /^(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/;
const packageFile = /^(?:[A-Za-z0-9._@-]+\/)*package\.json$/;
const workflowFile = /^\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml$/;
// A workflow `uses:` line: prefix (indent, optional list dash), action path, ref,
// optional trailing version comment.
const usesLine = /^([ \t]*(?:-[ \t]+)?)uses:[ \t]*([A-Za-z0-9._\/-]+)@([A-Za-z0-9._\/-]+)[ \t]*(?:#[^\r\n]*)?$/;
const commentOnly = /^[ \t]*#[^\r\n]*$/;
// A package.json dependency entry: "name": "version", nothing else on the line.
const dependencySections = new Set(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]);
const dependencyEntry = /^[ \t]*"((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)":[ \t]*"([\^~]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)",?[ \t]*$/;
const packageManagerEntry = /^[ \t]*"packageManager":[ \t]*"(?:npm|pnpm|yarn)@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.]+)?",?[ \t]*$/;
const sectionOpen = /^[ \t]*"([A-Za-z]+)":[ \t]*\{[ \t]*$/;
const sectionClose = /^[ \t]*\},?[ \t]*$/;

function dependabotIdentity(pr) {
  return projectPull(pr) && pr.head.repo.id === projectRepoId && pr.user?.type === "Bot" &&
    pr.user.id === dependabotId && pr.user.login === "dependabot[bot]";
}

function dependabotCommit(entry) {
  const author = entry?.author;
  const committer = entry?.committer;
  return author?.type === "Bot" && author.id === dependabotId && author.login === "dependabot[bot]" &&
    ((committer?.type === "Bot" && committer.id === dependabotId && committer.login === "dependabot[bot]") ||
      (committer?.id === webFlowId && committer.login === "web-flow")) &&
    entry.commit?.verification?.verified === true;
}

/** Every commit on the PR's current head is Dependabot's own and verified. */
export function verifyDependabotCommits(pr, commits) {
  return dependabotIdentity(pr) && Array.isArray(commits) && commits.length > 0 &&
    commits.length < maxPullCommits && commits.at(-1)?.sha === pr.head.sha &&
    commits.every(dependabotCommit);
}

// Split a unified-diff patch into hunks of { kind, text } lines. Returns null
// for anything that is not a plain, parseable text patch (fail closed).
function patchHunks(patch) {
  if (typeof patch !== "string" || patch === "" || patch.includes("\r")) return null;
  const hunks = [];
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@")) {
      hunks.push(Object.assign([], { start: Number(/^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line)?.[1]) }));
      continue;
    }
    if (!hunks.length) return null;
    if (line === "\\ No newline at end of file") continue;
    const kind = line[0];
    if (kind !== " " && kind !== "+" && kind !== "-") return null;
    hunks.at(-1).push({ kind, text: line.slice(1) });
  }
  return hunks.length ? hunks : null;
}

// Changed lines grouped into maximal runs of consecutive +/- lines.
function changeRuns(hunk) {
  const runs = [];
  let run = null;
  for (const line of hunk) {
    if (line.kind === " ") { run = null; continue; }
    if (!run) runs.push(run = { removed: [], added: [] });
    (line.kind === "-" ? run.removed : run.added).push(line.text);
  }
  return runs;
}

// Workflow: every run swaps `uses:` refs in -/+ pairs with the same prefix and
// the same action path; comment-only lines may change beside them. Adding,
// deleting or swapping a step's action is charged.
function workflowPinPatch(patch) {
  const hunks = patchHunks(patch);
  if (!hunks) return false;
  let pairs = 0;
  for (const run of hunks.flatMap(changeRuns)) {
    const removed = run.removed.filter((t) => !commentOnly.test(t));
    const added = run.added.filter((t) => !commentOnly.test(t));
    if (removed.length === 0 || removed.length !== added.length) return false;
    for (let i = 0; i < removed.length; i++) {
      const before = usesLine.exec(removed[i]);
      const after = usesLine.exec(added[i]);
      if (!before || !after || before[1] !== after[1] || before[2] !== after[2] || before[3] === after[3]) return false;
      pairs++;
    }
  }
  return pairs > 0;
}

// The top-level section a hunk of the head's package.json starts in, or null
// when the hunk does not match that file line for line.
function sectionAt(manifest, hunk) {
  if (typeof manifest !== "string" || !safeId(hunk.start)) return null;
  const lines = manifest.split("\n");
  const after = hunk.filter((line) => line.kind !== "-");
  if (!after.every((line, i) => lines[hunk.start - 1 + i] === line.text)) return null;
  const open = [];
  for (const line of lines.slice(0, hunk.start - 1)) {
    if (/^[ \t]*[}\]]/.test(line)) open.pop();
    if (/[{[][ \t]*$/.test(line)) open.push(sectionOpen.exec(line)?.[1] ?? "");
  }
  return open.length === 2 ? open[1] : "";
}

// package.json: every changed line is a version entry inside a dependency
// section, changed in a -/+ pair for the same package, or the packageManager
// pin. The enclosing section must be visible in the hunk's own context or in
// the head's file, because GitHub's three context lines rarely reach the
// section name. A change that cannot be placed is charged.
function packageVersionPatch(patch, manifest) {
  const hunks = patchHunks(patch);
  if (!hunks) return false;
  let pairs = 0;
  for (const hunk of hunks) {
    let section = sectionAt(manifest, hunk);
    let run = null;
    const closeRun = () => {
      if (!run) return true;
      const ok = run.removed.length > 0 && run.removed.length === run.added.length &&
        run.removed.every((entry, i) => entry === run.added[i]);
      pairs += run.removed.length;
      run = null;
      return ok;
    };
    for (const { kind, text } of hunk) {
      if (kind === " ") {
        if (!closeRun()) return false;
        const open = sectionOpen.exec(text);
        if (open) section = open[1];
        else if (sectionClose.test(text)) section = "";
        continue;
      }
      let key;
      if (packageManagerEntry.test(text)) key = "packageManager";
      else {
        const entry = dependencyEntry.exec(text);
        if (!entry || !dependencySections.has(section)) return false;
        key = section + "/" + entry[1];
      }
      if (!run) run = { removed: [], added: [] };
      if (kind === "-" && run.added.length) return false; // a removal after an addition is not a pair
      (kind === "-" ? run.removed : run.added).push(key);
    }
    if (!closeRun()) return false;
  }
  return pairs > 0;
}

function dependencyFile(file, manifests) {
  const name = file?.filename;
  if (typeof name !== "string" || (file.previous_filename !== undefined && file.previous_filename !== name)) return false;
  // Only modified files: an added, removed or renamed lockfile or manifest is charged.
  if (file.status !== "modified") return false;
  if (lockFile.test(name)) return true;
  if (packageFile.test(name)) return packageVersionPatch(file.patch, manifests?.get(name));
  return workflowFile.test(name) && workflowPinPatch(file.patch);
}

/**
 * Every changed file is a dependency manifest, a lockfile or a workflow `uses:` pin bump.
 * `manifests` maps a package.json path to its text at the PR's head.
 */
export function dependabotScope(files, manifests) {
  return Array.isArray(files) && files.length > 0 && files.length < maxPullFiles &&
    files.every((file) => dependencyFile(file, manifests));
}

/**
 * Record a PR as Dependabot's only when its commits are Dependabot's own and
 * verified AND its changed files stay within a dependency bump. Returns the verdict.
 */
export function verifyDependabotPull(pr, commits, files, manifests) {
  if (!verifyDependabotCommits(pr, commits) || !dependabotScope(files, manifests)) return false;
  dependabotVerified.add(pr);
  return true;
}

function isDependabotPull(pr) {
  return dependabotIdentity(pr) && dependabotVerified.has(pr);
}

// Parked (owner order 2026-12-09): a project-branch draft PR bound to exactly
// one WAITING claim with the same number and branch, for this PR's creation or
// a later reopening. A draft flag alone proves nothing: unclaimed, ACTIVE-bound,
// ready and fork PRs are charged. Marking the PR ready for review ends parking
// and needs a free place, so no register write is required to continue it.
function parkedPull(pr, claims) {
  if (!projectPull(pr) || pr.draft !== true) return false;
  const bound = claims.filter((c) => c.pull === pr.number || c.branch === pr.head.ref);
  if (bound.length !== 1) return false;
  const [c] = bound;
  return c.state === "WAITING" && c.pull === pr.number && c.branch === pr.head.ref &&
    (c.openedAt == null || c.openedAt >= pr.created_at);
}

// A claim bound to a PR that is no longer open (merged or closed) holds nothing:
// no place, no item and no branch. The register writer still finishes it later.
// `pulls` is the complete list of open PRs.
function liveClaims(claims, pulls) {
  return claims.filter((claim) => !claim.pull || pulls.some((pr) => pr.number === claim.pull));
}

// An unclaimed project draft is its own reservation and is being worked on, so
// it uses an active place. Ready for review is waiting (§1.2).
function selfReservedDraft(pr, claims) {
  return pr.draft === true && pr.head.repo?.full_name === repo &&
    !claims.some((claim) => claim.pull === pr.number || (claim.state === "ACTIVE" && claim.branch === pr.head.ref));
}

// Places go in the order they were taken. Only a proven later moment puts a PR
// behind this one; an unreadable time never does.
function takenAfter(moment, candidate, since, pull) {
  return gitHubTimestamp(moment) && gitHubTimestamp(since) &&
    (moment > since || (moment === since && candidate.number > pull.number));
}

const latest = (...moments) => moments.filter(gitHubTimestamp).sort().at(-1) ?? null;

// An ACTIVE reservation whose PR is not open yet. A PR on its branch, whatever
// item its body names, already uses the place.
function unopenedReservation(claim, pulls) {
  return claim.state === "ACTIVE" && !pulls.some((pr) => pr.head.repo?.full_name === repo &&
    pr.head.ref === claim.branch && (!claim.pull || pr.number === claim.pull));
}

// A bound ACTIVE or WAITING claim cannot finish while its PR is open.
// Pausing or transferring therefore cannot put a promoted PR back into
// history, and a new commit changes the head sha for good (agents never
// force-push). Never trust Git author/committer times, labels or PR body
// flags; a draft counts only together with its WAITING claim (parked).
function queueClass(pr, claims, pins) {
  // Without a verified queue every open PR counts, Dependabot's included, as on
  // main. The exclusion exists only once the protected register verifies.
  if (pins && isDependabotPull(pr)) return "dependabot";
  // The frozen historical backlog keeps its own class; parking applies in both modes.
  const pinned = pins ? historicalClass(pr, claims, pins) : "charged";
  if (pinned !== "charged") return pinned;
  return parkedPull(pr, claims) ? "parked" : "charged";
}

function historicalClass(pr, claims, pins) {
  if (!projectPull(pr) || pr.head.repo.id !== projectRepoId) return "charged";
  const pin = pins.get(pr.number);
  if (!pin || pr.user?.type !== "User" || !safeId(pr.user.id) ||
      !gitHubTimestamp(pr.created_at) || pr.created_at > pin.seenAt ||
      pr.head.ref !== pin.branch || pr.head.sha !== pin.sha) return "charged";
  const bound = claims.filter((c) => c.pull === pr.number || c.branch === pin.branch);
  if (pin.initialWaiting) {
    return bound.length === 1 && bound[0].parked === true && bound[0].pull === pr.number ? "historical" : "charged";
  }
  return bound.length ? "charged" : "historical";
}

export function countAgentQueue({ pulls, claims, queue }) {
  const pins = verifiedQueues.get(queue);
  const counts = { charged: 0, historical: 0, dependabot: 0, parked: 0 };
  for (const pr of pulls) counts[queueClass(pr, claims, pins)]++;
  return counts;
}

/** Report line: ACTIVE reservations whose PR is not open yet also hold a queue place. */
export function queueSummary({ pulls, claims, queue }) {
  const counts = countAgentQueue({ pulls, claims, queue });
  const reserved = liveClaims(claims, pulls).filter((claim) => unopenedReservation(claim, pulls)).length;
  return `active queue ${counts.charged + reserved}/${openLimit}, historical ${counts.historical}` +
    `, dependabot ${counts.dependabot} (not in the ${openLimit}), parked ${counts.parked}/${parkedLimit}`;
}

/**
 * Activation check: a pinned number may close or merge (the backlog shrinks),
 * but it may never reappear under another branch, and a WAITING claim pinned
 * at cutover must carry its signed marker.
 */
export function queueBaselineDrift({ pulls, claims, queue }) {
  const pins = verifiedQueues.get(queue);
  if (!pins) return [];
  const drift = [];
  for (const [number, pin] of pins) {
    const pr = pulls.find((candidate) => candidate.number === number);
    if (!pr) continue;
    if (!projectPull(pr) || pr.head.ref !== pin.branch) { drift.push(number); continue; }
    const waiting = pin.initialWaiting;
    if (waiting && pr.head.sha === pin.sha && claims.some((c) => c.pull === number && !c.parked &&
        c.state === "WAITING" && c.item === waiting.item && c.openedAt === waiting.openedAt)) drift.push(number);
  }
  return drift;
}

function readItem(body = "") {
  const references = [...String(body).matchAll(/^Work item:[ \t]+(\S+)[ \t]*\r?$/gm)];
  return references.length === 1 ? references[0][1] : null;
}

function knownItem(item, coordination, functions) {
  if (!item || !itemPattern.test(item)) return false;
  const registry = item.startsWith("OI-") ? coordination : functions;
  const id = item.replace(/^FN-/, "");
  return registry.split(/\r?\n/).some((line) => line.split("|")[1]?.trim() === id);
}

function hasIncidentApproval({ pull, item, branch, comments, owner, now }) {
  const login = ownerLogin(owner);
  return Boolean(login && comments.some((comment) => {
    if (!isOwnerComment(comment, login) || !comment.created_at || comment.updated_at !== comment.created_at) return false;
    const [command, namedItem, scope, expires, extra] = String(comment.body).trim().split(/\s+/);
    const end = Date.parse(expires);
    const start = Date.parse(comment.created_at);
    const matchingScope = pull
      ? command === "owner-wip-incident" && /^[a-f0-9]{40}$/.test(scope) && scope === pull.head.sha
      : command === "owner-wip-reserve" && scope === branch;
    return !extra && namedItem === item && matchingScope &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(expires) &&
      start <= now && now < end && end - start <= 24 * 60 * 60 * 1000;
  }));
}

export function evaluateAdmission({
  pull = null, action = "", reserving = false, resuming = false, claimRequired = false,
  item = readItem(pull?.body), branch = pull?.head.ref,
  openedAt = pull?.created_at, reopened = action === "reopened", readyAt = null, draftAt = null,
  openingOf = () => null, session, pulls, claims: registered, queue, coordination, functions, owner, comments = [], now = Date.now(),
}) {
  const pins = verifiedQueues.get(queue);
  const pinned = pull && pins?.has(pull.number);
  const claims = liveClaims(registered, pull ? [...pulls, pull] : pulls);
  const others = pulls.filter((candidate) => candidate.number !== pull?.number);
  const own = claims.filter((claim) => claim.item === item && claim.branch === branch);
  const fromBacklog = pinned && !claims.some((c) => !c.parked && c.pull === pull.number &&
    c.branch === pull.head.ref && c.openedAt === openedAt);
  const pullClass = pull && queueClass(pull, registered, pins);
  const waiting = Boolean(pull) && claims.some((c) => c.state === "WAITING" && c.pull === pull.number);
  // A parked draft holds no place, so its check stays refused after any event:
  // otherwise a commit refused by one event would pass with the next one.
  if (!resuming && waiting && pull.draft === true && pullClass !== "historical") {
    return ["This PR is parked. Mark it ready for review to take a free place, or activate its claim, then continue."];
  }

  // A PR is measured only against places taken before its own, so a later event
  // on another PR never refuses it. A paused PR that left draft took its place
  // then. Creation times settle most cases; `openingOf` (one PR's own events)
  // is asked only when the limit seems reached. What cannot be proven, a failed
  // read included, refuses a PR that is taking a place now, never one that is
  // already open.
  const takesNewPlace = !pull || (resuming && (fromBacklog || pullClass === "parked"));
  const entering = !pull || resuming ||
    ["opened", "reopened", "ready_for_review", "converted_to_draft"].includes(action);
  // Whether these count can change without an event of their own.
  const provenPeriod = (candidate) => pins && (dependabotIdentity(candidate) || pins.has(candidate.number))
    ? null : openingOf(candidate);
  const takenBefore = (candidates, since, room, momentOf) => {
    const first = candidates.filter((candidate) => !takenAfter(candidate.created_at, candidate, since, pull));
    return first.length < room ? first : first.filter((candidate) => {
      const period = provenPeriod(candidate);
      return period ? !takenAfter(momentOf(candidate, period), candidate, since, pull) : entering;
    });
  };
  const exception = hasIncidentApproval({ pull, item, branch, comments, owner, now });
  const placeProblems = () => {
    const room = openLimit - claims.filter((claim) => !own.includes(claim) && unopenedReservation(claim, pulls)).length;
    const charged = others.filter((candidate) => queueClass(candidate, registered, pins) === "charged");
    const since = takesNewPlace ? null : waiting ? latest(openedAt, readyAt) : openedAt;
    const used = takenBefore(charged, since, room, (candidate, period) =>
      claims.some((c) => c.state === "WAITING" && c.pull === candidate.number)
        ? latest(period.openedAt, period.readyAt) : period.openedAt).length;
    return !exception && used >= room
      ? [`All ${openLimit} open PR slots are in use, including drafts and reserved branches.`] : [];
  };

  if (pull && pull.number <= lastLegacyPull && !reopened && !resuming) {
    if (pullClass === "historical") return [];
    if (!fromBacklog) return waiting && pull.draft !== true && readyAt ? placeProblems() : [];
    return ["A changed historical PR needs a signed queue activation before admission."];
  }
  if (pull && pull.head.repo?.full_name !== repo) return ["Admission requires a branch in the project repository."];
  // Decision B: a Dependabot PR's own check needs no register ID or slot; all
  // other CI checks still apply. Never an exemption for an agent claim on it.
  // Only with a verified queue; without one Dependabot is admitted as on main.
  if (pull && pins && isDependabotPull(pull) && !reserving && !resuming) return [];
  const problems = [];
  if (!knownItem(item, coordination, functions)) problems.push("Use one existing register ID in the Work item field.");
  if (!branchPattern.test(String(branch))) problems.push("Use a named branch in the project repository.");

  if (others.some((candidate) => candidate.head.repo?.full_name === repo &&
      ((item != null && readItem(candidate.body) === item) || candidate.head.ref === branch)) ||
      claims.some((claim) => !own.includes(claim) && (claim.item === item || claim.branch === branch))) {
    problems.push("This item or branch has an existing open PR or coordination claim.");
  }
  if (!resuming && pull && action !== "opened" && action !== "reopened" &&
      own.length === 1 && own[0].pull === pull.number &&
      openedAt && own[0].openedAt === openedAt) {
    // Admitted work continues. Paused work that left draft took its place again then.
    return own[0].state === "WAITING" && pull.draft !== true && readyAt ? [...problems, ...placeProblems()] : problems;
  }
  if (reserving && own.length > 0) problems.push("This item already has a reservation.");
  if (session && own.some((claim) => claim.session !== session)) {
    problems.push("This coordination claim belongs to a different session.");
  }
  if (resuming && (own.length > 1 || (own[0]?.pull && own[0].pull !== pull.number))) {
    problems.push("The existing PR has a conflicting coordination claim.");
  }
  // An unclaimed open PR that names its item is its own reservation, so a
  // session may claim it under the same checks as the PR's own admission.
  const adopting = resuming && own.length === 0 && (pull.number > lastLegacyPull || reopened) &&
    readItem(pull.body) === item && Boolean(openedAt);
  if (resuming && !adopting && (pull.number > lastLegacyPull || reopened) &&
      (own[0]?.pull !== pull.number || !openedAt || own[0].openedAt !== openedAt)) {
    problems.push("This opening period needs a completed admission before work can resume.");
  }
  // A PR reserves itself: its item and branch are free (checked above) and the
  // places below are too. Before a PR exists, and to bind a claim, one ACTIVE
  // claim is still required.
  const claimed = own.length === 1 && own[0].state === "ACTIVE" && (!own[0].pull || own[0].pull === pull?.number);
  if (!reserving && !resuming && !claimed && (!pull || claimRequired || own.length > 1)) {
    problems.push("Reserve one ACTIVE claim in the existing coordination issue before starting.");
  }

  const admittingNew = reserving || action === "opened" || action === "reopened" ||
    (resuming && own[0]?.state !== "ACTIVE");
  if (!exception && admittingNew && countAgentQueue({ pulls: others, claims: registered, queue }).parked > parkedLimit) {
    problems.push(`Parked work is over the limit of ${parkedLimit}. Finish or close parked work first.`);
  }
  if (!resuming || takesNewPlace || adopting || (own[0]?.state === "WAITING" && readyAt)) problems.push(...placeProblems());

  const usingNewSlot = reserving || (resuming && own[0]?.state !== "ACTIVE");
  // A claim from an earlier opening gives a reopened draft no active place.
  const holdsActive = claimed && (!own[0].pull || own[0].openedAt === openedAt);
  const selfReserving = Boolean(pull) && !resuming && !holdsActive && pull.draft === true;
  const activeClaims = claims.filter((claim) => claim.state === "ACTIVE");
  let active = activeClaims.length + Number(usingNewSlot);
  if (usingNewSlot || selfReserving) {
    const drafts = others.filter((candidate) => selfReservedDraft(candidate, claims));
    const since = selfReserving ? latest(openedAt, draftAt) : null;
    let held = activeClaims.filter((claim) => !own.includes(claim));
    if (selfReserving && held.length + drafts.length >= activeLimit) {
      // A claim that came back when its PR was reopened later is not ahead.
      held = held.filter((claim) => {
        const candidate = claim.pull && others.find((other) => other.number === claim.pull);
        const period = candidate && provenPeriod(candidate);
        return !(period && period.openedAt !== claim.openedAt && takenAfter(period.openedAt, candidate, since, pull));
      });
    }
    active = held.length + 1 + takenBefore(drafts, since, activeLimit - held.length,
      (candidate, period) => latest(period.openedAt, period.draftAt)).length;
  }
  if (!exception && active > activeLimit && (!resuming || usingNewSlot)) {
    problems.push(`All ${activeLimit} active slots are in use. Release a slot before admitting additional work.`);
  }
  return problems;
}

const transitionActions = new Set(["reserve", "activate", "pause", "finish", "transfer"]);
const sessionPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function rejectTransition(problem) {
  return { problems: [problem], claim: null };
}

function transitionResult(problems, claim) {
  return { problems, claim: problems.length === 0 ? claim : null };
}

function completeSnapshot(snapshot) {
  if (!(snapshot && typeof snapshot.revision === "string" && snapshot.revision.length > 0 &&
      Array.isArray(snapshot.claims) && Array.isArray(snapshot.pulls) &&
      typeof snapshot.coordination === "string" && typeof snapshot.functions === "string")) {
    return false;
  }
  const seen = new Set();
  for (const pull of snapshot.pulls) {
    if (!Number.isSafeInteger(pull?.number) || pull.number <= 0 || pull.state !== "open" ||
        typeof pull.head?.ref !== "string" || seen.has(pull.number)) return false;
    const state = snapshot.pullStates?.[pull.number];
    if (state !== undefined && state !== "open") return false;
    seen.add(pull.number);
  }
  return true;
}

function projectPull(pull) {
  return Number.isSafeInteger(pull?.number) && pull.number > 0 && pull.state === "open" &&
    pull.head?.repo?.full_name === repo && typeof pull.head.ref === "string";
}

function verifiedOpening(opening, pull) {
  if (opening?.number !== pull.number || typeof opening.reopened !== "boolean" ||
      !gitHubTimestamp(opening.openedAt) || !gitHubTimestamp(pull.created_at) ||
      opening.openedAt < pull.created_at) return false;
  if (opening.reopened) return true;
  if (opening.lastReopenedAt == null) return opening.openedAt === pull.created_at;
  // A legacy PR reopened before intake enforcement keeps its real opening
  // timestamp. It did not receive a new admission under the later policy.
  return pull.number <= lastLegacyPull && opening.openedAt === opening.lastReopenedAt &&
    opening.openedAt < intakePolicyStart;
}

/**
 * The caller authenticates the actor, fetches the complete registry and GitHub
 * state, and serializes the check and write. A rejected request has no claim.
 * The caller records DONE as history. It must not include DONE in live claims.
 */
export function evaluateClaimTransition({ snapshot, request, actor }) {
  if (!completeSnapshot(snapshot)) return rejectTransition("WIP_INCOMPLETE_SNAPSHOT");
  if (request?.expectedRevision !== snapshot.revision) return rejectTransition("WIP_STALE_REVISION");
  if (typeof actor?.session !== "string" || !sessionPattern.test(actor.session)) {
    return rejectTransition("WIP_UNVERIFIED_ACTOR");
  }
  const { action, item, branch } = request;
  if (!transitionActions.has(action)) return rejectTransition("WIP_INVALID_ACTION");
  if (typeof item !== "string" || !knownItem(item, snapshot.coordination, snapshot.functions) ||
      typeof branch !== "string" || !branchPattern.test(branch)) {
    return rejectTransition("WIP_INVALID_ITEM_OR_BRANCH");
  }

  const branchPulls = snapshot.pulls.filter((pull) => projectPull(pull) && pull.head.ref === branch);
  if (branchPulls.length > 1) return rejectTransition("WIP_CONFLICTING_PULL");
  const pull = branchPulls[0] ?? null;
  const related = snapshot.claims.filter((entry) =>
    entry.item === item || entry.branch === branch || (pull && entry.pull === pull.number));
  const current = related[0];
  if (related.length > 1 || (current && (current.item !== item || current.branch !== branch))) {
    return rejectTransition("WIP_CONFLICTING_CLAIM");
  }
  if (action === "reserve" ? current : !current) {
    return rejectTransition(action === "reserve" ? "WIP_ALREADY_RESERVED" : "WIP_CLAIM_MISSING");
  }
  if (current && current.state !== "ACTIVE" && current.state !== "WAITING") {
    return rejectTransition("WIP_INVALID_CLAIM_STATE");
  }
  if (action === "transfer") {
    if (actor.canTransfer !== true) return rejectTransition("WIP_TRANSFER_FORBIDDEN");
    // The executor resolves the destination against authorized sessions before calling.
    if (typeof request.toSession !== "string" || !sessionPattern.test(request.toSession) ||
        request.toSession !== actor.transferDestination || request.toSession === current.session) {
      return rejectTransition("WIP_INVALID_DESTINATION");
    }
    if (current.pull) {
      const currentOpening = snapshot.openings?.[current.pull];
      const declared = pull && readItem(pull.body);
      if (pull?.number !== current.pull || !verifiedOpening(currentOpening, pull) ||
          current.openedAt !== currentOpening.openedAt ||
          (declared !== item && (declared || pull.number > lastLegacyPull || currentOpening.reopened ||
            /^Work item:/m.test(String(pull.body ?? ""))))) {
        return rejectTransition("WIP_STALE_BINDING");
      }
    }
    return transitionResult([], { ...current, session: request.toSession });
  }
  if (current && current.session !== actor.session) return rejectTransition("WIP_SESSION_MISMATCH");
  if (action === "finish") {
    const open = snapshot.pulls.some((pull) => pull.state === "open" &&
      (pull.number === current.pull || (projectPull(pull) && pull.head.ref === branch)));
    if (open) return rejectTransition("WIP_OPEN_PULL_USE_PAUSE");
    const state = snapshot.pullStates?.[current.pull];
    if (current.pull && state !== "closed" && state !== "merged") {
      return rejectTransition("WIP_UNVERIFIED_CLOSURE");
    }
    return transitionResult([], { ...current, state: "DONE" });
  }
  if (action === "pause") {
    if (current.state !== "ACTIVE") return rejectTransition("WIP_INVALID_CLAIM_STATE");
    const paused = { ...current, state: "WAITING" };
    if (pull && current.pull === pull.number) {
      const claims = snapshot.claims.map((entry) => entry === current ? paused : entry);
      if (pull.draft === true && countAgentQueue({ ...snapshot, claims }).parked > parkedLimit) {
        return rejectTransition("WIP_PARKED_LIMIT");
      }
      // A paused PR holds its place from when it last left draft. Never pause it out of its place.
      const period = snapshot.openings?.[pull.number];
      if (pull.draft !== true && period?.readyAt && evaluateAdmission({ ...snapshot, ...period, pull, item, branch,
        claims, comments: [], action: "ready_for_review" }).some((problem) => problem.includes("open PR slots"))) {
        return rejectTransition("WIP_PAUSE_LOSES_PLACE");
      }
    }
    return transitionResult([], paused);
  }
  if (action === "activate" && current.state !== "WAITING") {
    return rejectTransition("WIP_INVALID_CLAIM_STATE");
  }

  if (current?.pull && current.pull !== pull?.number) return rejectTransition("WIP_STALE_BINDING");
  if (!pull && action === "reserve" && snapshot.branchExists !== false) {
    return rejectTransition(snapshot.branchExists === true ? "WIP_BRANCH_EXISTS" : "WIP_UNKNOWN_BRANCH");
  }
  const declaredItem = pull && readItem(pull.body);
  if (pull && ((declaredItem && declaredItem !== item) ||
      (!declaredItem && /^Work item:/m.test(String(pull.body ?? ""))))) {
    return rejectTransition("WIP_WRONG_WORK_ITEM");
  }
  const opening = pull && snapshot.openings?.[pull.number];
  if (pull && !verifiedOpening(opening, pull)) return rejectTransition("WIP_UNVERIFIED_OPENING");

  // A normal agent transition never consumes an owner incident exception.
  const problems = evaluateAdmission({
    ...snapshot, pull, item, branch, session: actor.session, comments: [],
    claims: !pull && current ? snapshot.claims.filter((entry) => entry !== current) : snapshot.claims,
    reserving: !pull, resuming: Boolean(pull), openedAt: opening?.openedAt, reopened: opening?.reopened,
    readyAt: opening?.readyAt,
  });
  // The signed snapshot itself may never hold more ACTIVE claims than the limit,
  // or both gates refuse it, so claims of closed PRs are finished first.
  if (!problems.length && snapshot.claims.filter((entry) => entry !== current && entry.state === "ACTIVE").length >= activeLimit) {
    return rejectTransition("WIP_FINISH_CLOSED_CLAIMS_FIRST");
  }
  return transitionResult(problems, {
    item, branch, session: actor.session, state: "ACTIVE",
    pull: pull?.number ?? null, openedAt: opening?.openedAt ?? null,
  });
}

/** Bind an admitted reservation using live GitHub opening evidence, never command fields. */
export function evaluateOpeningBinding({ snapshot, pull, opening }) {
  if (!completeSnapshot(snapshot)) return rejectTransition("WIP_INCOMPLETE_SNAPSHOT");
  if (!projectPull(pull) || !verifiedOpening(opening, pull) ||
      (pull.number <= lastLegacyPull && !opening.reopened)) {
    return rejectTransition("WIP_UNVERIFIED_OPENING");
  }
  const live = snapshot.pulls.find((candidate) => candidate.number === pull.number);
  const latestOpening = snapshot.openings?.[pull.number];
  if (!projectPull(live) || !verifiedOpening(latestOpening, live) ||
      latestOpening.openedAt !== opening.openedAt || latestOpening.reopened !== opening.reopened) {
    return rejectTransition("WIP_STALE_OPENING");
  }
  if (!/^[a-f0-9]{40}$/.test(pull.head.sha) ||
      live.head.sha !== pull.head.sha || live.head.ref !== pull.head.ref || live.created_at !== pull.created_at) {
    return rejectTransition("WIP_STALE_BINDING");
  }
  const item = readItem(live.body);
  const branch = live.head.ref;
  const current = snapshot.claims.find((entry) => entry.item === item && entry.branch === branch);
  if (snapshot.claims.some((entry) => entry !== current && entry.pull === live.number)) {
    return rejectTransition("WIP_CONFLICTING_CLAIM");
  }
  const problems = evaluateAdmission({
    ...snapshot, pull: live, item, branch, comments: [], claimRequired: true,
    action: opening.reopened ? "reopened" : "opened", openedAt: opening.openedAt, reopened: opening.reopened,
  });
  if (problems.length || !current) return transitionResult(problems, null);
  return transitionResult([], { ...current, pull: live.number, openedAt: opening.openedAt });
}

function apiPages(path) {
  const raw = execFileSync("gh", ["api", "--paginate", "--slurp", path], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  const result = JSON.parse(raw);
  if (!Array.isArray(result) || !result.length || !result.every(Array.isArray)) {
    throw new Error("Incomplete GitHub snapshot.");
  }
  return result.flat();
}

// A recorded but disabled executor leaves both gates on the owner's lines.
// Any other value is verified in full by readWorkRegistry (fail closed).
export function registerExecutor(wipExecutor) {
  return wipExecutor?.enabled === false ? undefined : wipExecutor;
}

function apiText(path) {
  return execFileSync("gh", ["api", "-H", "Accept: application/vnd.github.raw+json", path], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
}

// Read each Dependabot-looking PR's commits and changed files once, and a
// changed package.json at the head only when its patch does not show the
// section. Any read error leaves the PR unverified, so it is charged and needs
// full admission.
export function loadDependabotEvidence(pulls, readPages = apiPages, readText = apiText) {
  for (const pr of pulls) {
    if (!dependabotIdentity(pr)) continue;
    try {
      const base = "repos/" + repo + "/pulls/" + pr.number;
      const commits = readPages(base + "/commits?per_page=100");
      const files = readPages(base + "/files?per_page=100");
      if (verifyDependabotPull(pr, commits, files) || !verifyDependabotCommits(pr, commits)) continue;
      const names = files.map((file) => file?.filename).filter((name) => packageFile.test(name));
      verifyDependabotPull(pr, commits, files, new Map(names.map((name) =>
        [name, readText("repos/" + repo + "/contents/" + name + "?ref=" + pr.head.sha)])));
    } catch { /* unverified: charged */ }
  }
  return pulls;
}

function loadSnapshot() {
  const { owner, wipExecutor } = JSON.parse(readFileSync(".github/protected-paths.json", "utf8"));
  if (!ownerLogin(owner)) throw new Error("Coordination owner is missing.");
  const read = (file) => readFileSync(file, "utf8");
  const prefix = "repos/" + repo;
  const laneComments = apiPages(prefix + "/issues/" + coordinationIssue + "/comments?per_page=100");
  return {
    owner,
    coordination: read("docs/program/COORDINATION_REGISTER.md"),
    functions: read("docs/program/FUNCTION_REGISTER.md"),
    pulls: loadDependabotEvidence(apiPages(prefix + "/pulls?state=open&per_page=100")),
    ...readWorkRegistry(laneComments, owner, registerExecutor(wipExecutor)),
    comments: laneComments,
  };
}

// Use the same GitHub opening evidence for the writer and both read-only gates.
export function openingPeriod(pull, action, readPages = apiPages) {
  if (!safeId(pull?.number) || !gitHubTimestamp(pull.created_at)) throw new Error("WIP_UNVERIFIED_OPENING");
  const events = readPages("repos/" + repo + "/issues/" + pull.number + "/events?per_page=100");
  const periods = events.filter((entry) => entry.event === "reopened" || entry.event === "closed");
  if (periods.some((entry) => !gitHubTimestamp(entry.created_at) || entry.created_at < pull.created_at)) {
    throw new Error("WIP_UNVERIFIED_OPENING");
  }
  const lastReopen = periods.filter((entry) => entry.event === "reopened")
    .map((entry) => entry.created_at).sort().at(-1);
  if (periods.some((entry) => entry.event === "closed" && (!lastReopen || entry.created_at >= lastReopen))) {
    throw new Error("WIP_UNVERIFIED_OPENING");
  }
  if (action === "reopened" && !lastReopen) throw new Error("Reopen is not visible in the GitHub snapshot yet.");
  // The event list can lag the event itself; the PR's own update time then
  // stands in for it.
  const lastOf = (event, own) => latest(...events.filter((entry) => entry.event === event).map((entry) => entry.created_at),
    action === own ? pull.updated_at : null);
  return {
    reopened: action === "reopened" || Boolean(lastReopen && lastReopen >= intakePolicyStart),
    openedAt: lastReopen ?? pull.created_at,
    lastReopenedAt: lastReopen ?? null,
    readyAt: lastOf("ready_for_review", "ready_for_review"),
    draftAt: lastOf("convert_to_draft", "converted_to_draft"),
  };
}

/** Another PR's opening evidence, read once and only when asked; null when it cannot be read. */
export function openingReader(readPages = apiPages) {
  const read = new Map();
  return (pull) => {
    if (!read.has(pull.number)) {
      let period = null;
      try { period = openingPeriod(pull, undefined, readPages); } catch { /* unproven */ }
      read.set(pull.number, period);
    }
    return read.get(pull.number);
  };
}

// Offline cutover audit only. An export cannot prove its own freshness or
// completeness. Never turn its contents into an admission or a register write.
export function auditLegacyBaseline({ snapshot, owner, coordination, functions }) {
  const invalid = () => { throw new Error("WIP_INCOMPLETE_EXPORT"); };
  if (snapshot?.repository !== repo || snapshot.issue !== coordinationIssue || snapshot.complete !== true ||
      !Array.isArray(snapshot.comments) || !snapshot.eventsByPull || Array.isArray(snapshot.eventsByPull) ||
      typeof snapshot.eventsByPull !== "object" || !ownerLogin(owner)) invalid();
  const { comments, pulls, eventsByPull } = snapshot;
  const ids = new Set();
  for (const comment of comments) {
    if (!safeId(comment?.id) || ids.has(comment.id) || comment.issue_url !== registerIssueUrl ||
        typeof comment.body !== "string") invalid();
    if (/^WIP:/m.test(comment.body) && (!safeId(comment.user?.id) ||
        typeof comment.user?.login !== "string" || !comment.user.login || !comment.user.type)) invalid();
    // The legacy reader maps #0 to null. An explicit invalid PR is never
    // proof that a WAITING claim was genuinely unbound.
    if (isOwnerComment(comment, owner)) {
      for (const line of comment.body.split(/\r?\n/)) {
        const match = claimPattern.exec(line);
        if (match && match[4] !== "DONE" && match[5] !== undefined && !safeId(Number(match[5]))) invalid();
      }
    }
    ids.add(comment.id);
  }
  if (!comments.some((comment) => isOwnerComment(comment, owner) && /^WIP:/m.test(comment.body))) invalid();
  const registry = readWorkRegistry(comments, owner);
  if (!completeSnapshot({ ...registry, pulls, coordination, functions }) ||
      pulls.some((pr) => typeof pr.head.repo?.full_name !== "string" ||
        !(pr.body === null || typeof pr.body === "string"))) invalid();

  const active = registry.claims.filter((c) => c.state === "ACTIVE").length;
  const holds = [], normalized = [];
  if (active > activeLimit) holds.push({ code: "WIP_ACTIVE_LIMIT" });
  for (const claim of registry.claims) {
    const { item, branch, pull } = claim;
    const hold = (code) => holds.push({ code, ...(safeId(pull) ? { pull } : {}) });
    if (!knownItem(item, coordination, functions)) { hold("WIP_UNKNOWN_ITEM"); continue; }
    if (registry.claims.some((c) => c !== claim &&
        (c.item === item || c.branch === branch || (pull && c.pull === pull)))) {
      hold("WIP_CONFLICTING_CLAIM"); continue;
    }
    const matches = pulls.filter((pr) => projectPull(pr) &&
      (pr.head.ref === branch || pr.number === pull || String(pr.body).split(/\r?\n/).some((line) => readItem(line) === item)));
    if (!pull) {
      // A paused reservation need not have opened a PR. Preserve it exactly,
      // without adopting a live PR or granting an ACTIVE slot.
      if (claim.state !== "WAITING" || claim.openedAt !== null || matches.length || !isCoordinatorClaim(claim)) {
        hold("WIP_UNBOUND_CLAIM"); continue;
      }
      normalized.push(claim);
      continue;
    }
    const [pr] = matches;
    if (matches.length !== 1 || pr.number !== pull || pr.head.ref !== branch || !/^[a-f0-9]{40}$/.test(pr.head.sha)) {
      hold("WIP_STALE_BINDING"); continue;
    }
    const events = eventsByPull[pull];
    if (!Array.isArray(events) || events.some((event) => typeof event?.event !== "string" ||
        (event.issue?.number !== undefined && event.issue.number !== pull))) {
      hold("WIP_UNVERIFIED_OPENING"); continue;
    }
    let period;
    try {
      // Always inject the captured events. No implicit GitHub I/O here.
      period = { number: pull, ...openingPeriod(pr, undefined, () => events) };
    } catch { hold("WIP_UNVERIFIED_OPENING"); continue; }
    const legacy = pull <= lastLegacyPull && !period.reopened;
    if (readItem(pr.body) !== item && (!legacy || /^Work item:/m.test(String(pr.body)))) {
      hold("WIP_WRONG_WORK_ITEM"); continue;
    }
    if (!verifiedOpening(period, pr) || (claim.openedAt !== null && claim.openedAt !== period.openedAt) ||
        (!legacy && claim.openedAt === null)) {
      hold("WIP_ADMISSION_REQUIRED"); continue;
    }
    const bound = { ...claim, openedAt: period.openedAt };
    if (!isCoordinatorClaim(bound)) { hold("WIP_INVALID_CLAIM"); continue; }
    normalized.push(bound);
  }
  return { active, total: registry.claims.length, normalized, holds };
}

function main() {
  const [mode, item, branch, session] = process.argv.slice(2);
  if (mode === "preflight" || mode === "reserve-check") {
    const snapshot = loadSnapshot();
    if (!session) throw new Error("Supply this agent's native session ID.");
    console.log("WIP queue: " + queueSummary(snapshot));
    const problems = evaluateAdmission({ item, branch, session, reserving: mode === "reserve-check", ...snapshot });
    if (branchPattern.test(String(branch))) {
      const existing = execFileSync("git", [
        "ls-remote", "--heads", "https://github.com/" + repo + ".git", "refs/heads/" + branch,
      ], { encoding: "utf8" }).trim();
      if (existing) problems.push("This remote branch already exists. Continue its existing work.");
    }
    return problems;
  }
  if (mode === "resume-check") {
    if (!branch) throw new Error("Supply this agent's native session ID.");
    const [number, executor, workItem] = [Number(item), branch, session];
    const snapshot = loadSnapshot();
    console.log("WIP queue: " + queueSummary(snapshot));
    const pull = snapshot.pulls.find((candidate) => candidate.number === number);
    if (!pull) throw new Error("Resume-check requires an existing open PR in this repository.");
    const declaredItem = readItem(pull.body);
    if (declaredItem && workItem && declaredItem !== workItem) throw new Error("Use the existing PR work item.");
    const opening = openingPeriod(pull);
    return evaluateAdmission({ ...snapshot, ...opening, pull, item: declaredItem ?? workItem,
      resuming: true, session: executor, comments: [] });
  }
  if (mode !== "check-pr") throw new Error("Use reserve-check <id> <branch> <session>, preflight <id> <branch> <session>, resume-check <PR> <session> [<id>], or check-pr.");
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  if (event.repository.full_name !== repo) throw new Error("Wrong project repository.");
  const number = event.pull_request.number;
  const prefix = "repos/" + repo + "/issues/" + number;
  const opening = openingPeriod(event.pull_request, event.action);
  if (number <= lastLegacyPull && !opening.reopened &&
      registerExecutor(JSON.parse(readFileSync(".github/protected-paths.json", "utf8")).wipExecutor)?.queueBaseline === undefined) return [];

  const snapshot = loadSnapshot();
  console.log("WIP queue: " + queueSummary(snapshot));
  const pull = snapshot.pulls.find((candidate) => candidate.number === event.pull_request.number);
  if (!pull) throw new Error("Open PR missing from the GitHub snapshot.");
  if (pull.head.sha !== event.pull_request.head.sha) throw new Error("PR head advanced; run again for the current head.");
  const comments = apiPages(prefix + "/comments?per_page=100");
  return evaluateAdmission({ ...snapshot, ...opening, openingOf: openingReader(), pull, action: event.action, comments });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = main();
  for (const problem of problems) console.error("WIP policy: " + problem);
  process.exitCode = Number(problems.length > 0);
}
