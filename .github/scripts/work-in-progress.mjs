import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { COORDINATOR_LOGIN, ownerLogin, trustedCoordinator } from "./protected-paths.mjs";

const repo = "bandymuks1-stack/labourmarketai";
const coordinationIssue = 3265;
const lastLegacyPull = 4022;
const intakePolicyStart = '2026-12-05T11:00:00Z';
const openLimit = 10;
const activeLimit = 5;
const itemPattern = /^(?:OI-\d+|FN-\d+(?:\.\d+)+)$/;
const branchPattern = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const claimPattern = /^WIP: (\S+) (\S+) (\S+) (ACTIVE|WAITING|DONE)(?: #(\d+)(?:@(\S+))?)?$/;
// Coordinator exceptions (owner order 2026-12-08): posted only on the
// coordination issue, unedited, expiry 1 h to 12 h after the comment, at most
// 2 counted at a time (an incident counts while its PR is open).
const coordinatorWindow = 12 * 60 * 60 * 1000;
const coordinatorMinimum = 60 * 60 * 1000;
const coordinatorLiveLimit = 2;
const expiryPattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
// ONE strict format for a coordinator line, shared with the evidence filter in
// architecture-protection.yml and architecture-status.yml (jq `--arg re`; the
// tests check the workflows carry this exact source). The WHOLE comment body
// is one line, single spaces, nothing else; no backslash, so the same source
// reads identically in JS and jq. jq anchors ^/$ per line, so both sides also
// refuse any CR or LF in the body.
export const COORDINATOR_LINE_SOURCE =
  "^coordinator-wip-(reserve (OI-[0-9]+|FN-[0-9]+([.][0-9]+)+) [A-Za-z0-9][A-Za-z0-9._/-]* " +
  "|incident (OI-[0-9]+|FN-[0-9]+([.][0-9]+)+) #[1-9][0-9]* [a-f0-9]{40} )" +
  "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$";
export const COORDINATOR_LINE_PATTERN = new RegExp(COORDINATOR_LINE_SOURCE);

/** Parse one coordinator line (the whole body) or return null. */
export function parseCoordinatorLine(body) {
  const text = String(body ?? "");
  if (/[\r\n]/.test(text) || !COORDINATOR_LINE_PATTERN.test(text)) return null;
  const words = text.split(" ");
  return words[0] === "coordinator-wip-reserve"
    ? { kind: "reserve", item: words[1], branch: words[2], expires: words[3] }
    : { kind: "incident", item: words[1], pull: Number(words[2].slice(1)), sha: words[3], expires: words[4] };
}

/**
 * JS mirror of the workflows' jq evidence filter: is this comment a
 * coordinator line that names PR `number`? Must agree with parseCoordinatorLine.
 */
export function laneLineNamesPull(comment, number, coordinator = COORDINATOR_LOGIN) {
  const body = String(comment?.body ?? "");
  return trustedCoordinator(comment?.user, coordinator) && !/[\r\n]/.test(body) &&
    COORDINATOR_LINE_PATTERN.test(body) && body.split(" ")[2] === "#" + number;
}

function trustedUser(user, login) {
  return user?.type === "User" && ownerLogin(user.login) === login;
}

// Lane claims come from the owner or the coordinator App (COORDINATOR_LOGIN).
export function readClaims(comments, owner, coordinator = COORDINATOR_LOGIN) {
  const claims = [];
  for (const comment of comments) {
    if (!trustedUser(comment.user, ownerLogin(owner)) && !trustedCoordinator(comment.user, coordinator)) continue;
    for (const line of String(comment.body).split(/\r?\n/)) {
      if (!line.startsWith("WIP:")) continue;
      const match = claimPattern.exec(line);
      if (!match) throw new Error("Malformed claim in the coordination issue.");
      const [, item, branch, session, state, pull, openedAt] = match;
      if (!itemPattern.test(item) || !branchPattern.test(branch)) {
        throw new Error("Invalid register item or branch in the coordination claim.");
      }
      if (state !== "DONE") claims.push({ item, branch, session, state, pull: Number(pull) || null, openedAt: openedAt ?? null });
    }
  }
  return claims;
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
    if (!trustedUser(comment.user, login) || !comment.created_at || comment.updated_at !== comment.created_at) return false;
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

/**
 * The coordinator's time-boxed exceptions, read ONLY from the coordination
 * issue's comments (`laneComments`):
 *   coordinator-wip-reserve <ITEM> <branch> <UTC expiry>
 *   coordinator-wip-incident <ITEM> #<pr> <full head sha> <UTC expiry>
 * A line is well formed when the comment is by the coordinator App, unedited,
 * already posted, and its expiry lies at least 1 h and at most 12 h after the
 * comment. The 2-cap counts every well-formed line that still holds a slot:
 *   - a reserve while it has not expired;
 *   - an incident while it has not expired OR while the PR it names is still
 *     open, whatever its expiry (so short expiries cannot be chained to
 *     admit more PRs than the cap; the slot frees when that PR closes or
 *     merges).
 * When more than two hold a slot, only the oldest two count. Expiry limits
 * only when a line can admit: a counted line admits only before its expiry.
 * `openPulls` are the numbers of the repository's open PRs.
 * Residual NOT enforceable here: a deleted comment is gone from the API, so
 * deleting a line frees its slot. That rule violation may not be visible at
 * all (a user-owned repository has no organization audit log); the hard,
 * deletion-proof limit is belowCoordinatorCeiling below
 * (docs/program/COORDINATION_REGISTER.md).
 */
export function countedCoordinatorExceptions(laneComments, now, openPulls = [], coordinator = COORDINATOR_LOGIN) {
  const open = new Set(openPulls);
  const counted = [];
  for (const comment of laneComments ?? []) {
    if (!trustedCoordinator(comment?.user, coordinator)) continue;
    if (!comment.created_at || comment.updated_at !== comment.created_at) continue;
    const start = Date.parse(comment.created_at);
    const exception = parseCoordinatorLine(comment.body);
    if (!exception || !itemPattern.test(exception.item) || !expiryPattern.test(exception.expires)) continue;
    if (exception.kind === "reserve" && !branchPattern.test(exception.branch)) continue;
    const end = Date.parse(exception.expires);
    if (!(start <= now && end - start >= coordinatorMinimum && end - start <= coordinatorWindow)) continue;
    const live = now < end;
    if (!live && !(exception.kind === "incident" && open.has(exception.pull))) continue;
    counted.push({ ...exception, start, live, id: Number(comment.id) || 0 });
  }
  return counted.sort((a, b) => a.start - b.start || a.id - b.id).slice(0, coordinatorLiveLimit);
}

// Dependabot bounds itself: its PRs never use agent open or active slots.
function isDependabot(candidate) {
  return candidate?.user?.type === "Bot" && candidate.user.login === "dependabot[bot]";
}

/**
 * Deletion-proof ceiling (owner order 2026-12-08): a coordinator exception
 * admits only while the coordinator App's own open PRs, excluding the one
 * judged, number fewer than openLimit + 2. The count comes from the open-PR
 * list, so deleting or editing comments cannot raise it.
 */
function belowCoordinatorCeiling({ pull, pulls, coordinator }) {
  const own = pulls.filter((candidate) => candidate.number !== pull?.number &&
    coordinatorAuthored(candidate, coordinator)).length;
  return own < openLimit + coordinatorLiveLimit;
}

/** Is this PR authored by the coordinator App itself? */
function coordinatorAuthored(candidate, coordinator) {
  return candidate?.user?.type === "Bot" && trustedCoordinator(candidate.user, coordinator);
}

/**
 * A coordinator reservation is for a PR the App itself opens: a PR on a
 * branch that a well-formed coordinator reserve covered when the PR opened
 * must be authored by the App (so it is counted by the ceiling).
 */
function reservedForCoordinator({ pull, item, openedAt, laneComments, coordinator }) {
  const opened = Date.parse(openedAt ?? pull?.created_at ?? "");
  return (laneComments ?? []).some((comment) => {
    if (!trustedCoordinator(comment?.user, coordinator)) return false;
    const line = parseCoordinatorLine(comment.body);
    if (line?.kind !== "reserve" || line.branch !== pull.head.ref || line.item !== item) return false;
    const start = Date.parse(comment.created_at);
    return start <= opened && opened < Date.parse(line.expires);
  });
}

function hasCoordinatorException({ pull, item, branch, laneComments, pulls, now, coordinator }) {
  if (pull && pull.head.repo?.full_name !== repo) return false;
  // Only a PR the App itself authored can be admitted by its exception, so
  // every PR it admits is counted by the ceiling below.
  if (pull && !coordinatorAuthored(pull, coordinator)) return false;
  if (!belowCoordinatorCeiling({ pull, pulls, coordinator })) return false;
  const openPulls = [...pulls.map((candidate) => candidate.number), ...(pull ? [pull.number] : [])];
  return countedCoordinatorExceptions(laneComments, now, openPulls, coordinator).some((exception) =>
    exception.live && exception.item === item &&
    (pull
      ? exception.kind === "incident" && exception.pull === pull.number && exception.sha === pull.head.sha
      : exception.kind === "reserve" && exception.branch === branch));
}

export function evaluateAdmission({
  pull = null, action = "", reserving = false, resuming = false,
  item = readItem(pull?.body), branch = pull?.head.ref,
  openedAt = pull?.created_at, reopened = action === "reopened",
  session, pulls, claims, coordination, functions, owner, comments = [], laneComments = [], now = Date.now(),
  coordinator = COORDINATOR_LOGIN,
}) {
  if (pull && pull.number <= lastLegacyPull && !reopened && !resuming) return [];
  if (pull && pull.head.repo?.full_name !== repo) return ["Admission requires a branch in the project repository."];
  const problems = [];
  if (!knownItem(item, coordination, functions)) problems.push("Use one existing register ID in the Work item field.");
  if (!branchPattern.test(String(branch))) problems.push("Use a named branch in the project repository.");

  const others = pulls.filter((candidate) => candidate.number !== pull?.number);
  const own = claims.filter((claim) => claim.item === item && claim.branch === branch);
  if (others.some((candidate) => candidate.head.repo?.full_name === repo &&
      (readItem(candidate.body) === item || candidate.head.ref === branch)) ||
      claims.some((claim) => !own.includes(claim) && (claim.item === item || claim.branch === branch))) {
    problems.push("This item or branch has an existing open PR or coordination claim.");
  }
  if (!resuming && pull && action !== "opened" && action !== "reopened" &&
      own.length === 1 && own[0].pull === pull.number &&
      openedAt && own[0].openedAt === openedAt) return problems;
  if (reserving && own.length > 0) problems.push("This item already has a reservation.");
  if (session && own.some((claim) => claim.session !== session)) {
    problems.push("This coordination claim belongs to a different session.");
  }
  if (resuming && (own.length > 1 || (own[0]?.pull && own[0].pull !== pull.number))) {
    problems.push("The existing PR has a conflicting coordination claim.");
  }
  if (resuming && (pull.number > lastLegacyPull || reopened) &&
      (own[0]?.pull !== pull.number || !openedAt || own[0].openedAt !== openedAt)) {
    problems.push("This opening period needs a completed admission before work can resume.");
  }
  if (!reserving && !resuming && (own.length !== 1 || own[0].state !== "ACTIVE" ||
      (own[0].pull && own[0].pull !== pull?.number))) {
    problems.push("Reserve one ACTIVE claim in the existing coordination issue before starting.");
  }

  if (pull && !coordinatorAuthored(pull, coordinator) &&
      reservedForCoordinator({ pull, item, openedAt, laneComments, coordinator })) {
    problems.push("A coordinator reservation can only be used by a PR the coordinator App opens.");
  }
  const exception = hasIncidentApproval({ pull, item, branch, comments, owner, now }) ||
    hasCoordinatorException({ pull, item, branch, laneComments, pulls, now, coordinator });
  const unfinishedReservations = claims.filter((claim) =>
    claim.state === "ACTIVE" && !own.includes(claim) && !pulls.some((candidate) =>
      candidate.head.repo?.full_name === repo && candidate.head.ref === claim.branch &&
      (claim.pull ? candidate.number === claim.pull : readItem(candidate.body) === claim.item)),
  );
  const countedOthers = others.filter((candidate) => !isDependabot(candidate));
  if (!exception && !resuming && countedOthers.length + unfinishedReservations.length >= openLimit) {
    problems.push("All 10 open PR slots are in use, including drafts and reserved branches.");
  }
  const usingNewSlot = reserving || (resuming && own[0]?.state !== "ACTIVE");
  const active = claims.filter((claim) => claim.state === "ACTIVE").length + Number(usingNewSlot);
  if (!exception && active > activeLimit && (!resuming || usingNewSlot)) {
    problems.push("All 5 active slots are in use. Release a slot before admitting additional work.");
  }
  return problems;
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

function loadSnapshot() {
  const owner = JSON.parse(readFileSync(".github/protected-paths.json", "utf8")).owner;
  if (!ownerLogin(owner)) throw new Error("Coordination owner is missing.");
  const read = (file) => readFileSync(file, "utf8");
  const prefix = "repos/" + repo;
  const laneComments = apiPages(prefix + "/issues/" + coordinationIssue + "/comments?per_page=100");
  return {
    owner,
    coordination: read("docs/program/COORDINATION_REGISTER.md"),
    functions: read("docs/program/FUNCTION_REGISTER.md"),
    pulls: apiPages(prefix + "/pulls?state=open&per_page=100"),
    claims: readClaims(laneComments, owner),
    comments: laneComments,
    laneComments,
  };
}

function openingPeriod(pull, action) {
  const events = apiPages("repos/" + repo + "/issues/" + pull.number + "/events?per_page=100");
  const lastReopen = events.filter((entry) => entry.event === "reopened")
    .map((entry) => entry.created_at).sort().at(-1);
  if (action === "reopened" && !lastReopen) throw new Error("Reopen is not visible in the GitHub snapshot yet.");
  return {
    reopened: action === "reopened" || Boolean(lastReopen && lastReopen >= intakePolicyStart),
    openedAt: lastReopen ?? pull.created_at,
  };
}

function main() {
  const [mode, item, branch, session] = process.argv.slice(2);
  if (mode === "preflight" || mode === "reserve-check") {
    const snapshot = loadSnapshot();
    if (!session) throw new Error("Supply this agent's native session ID.");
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
    const pull = snapshot.pulls.find((candidate) => candidate.number === number);
    if (!pull) throw new Error("Resume-check requires an existing open PR in this repository.");
    const declaredItem = readItem(pull.body);
    if (declaredItem && workItem && declaredItem !== workItem) throw new Error("Use the existing PR work item.");
    const opening = openingPeriod(pull);
    return evaluateAdmission({ ...snapshot, ...opening, pull, item: declaredItem ?? workItem,
      resuming: true, session: executor, comments: [], laneComments: [] });
  }
  if (mode !== "check-pr") throw new Error("Use reserve-check <id> <branch> <session>, preflight <id> <branch> <session>, resume-check <PR> <session> [<id>], or check-pr.");
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  if (event.repository.full_name !== repo) throw new Error("Wrong project repository.");
  const number = event.pull_request.number;
  const prefix = "repos/" + repo + "/issues/" + number;
  const opening = openingPeriod(event.pull_request, event.action);
  if (number <= lastLegacyPull && !opening.reopened) return [];

  const snapshot = loadSnapshot();
  const pull = snapshot.pulls.find((candidate) => candidate.number === event.pull_request.number);
  if (!pull) throw new Error("Open PR missing from the GitHub snapshot.");
  if (pull.head.sha !== event.pull_request.head.sha) throw new Error("PR head advanced; run again for the current head.");
  // Owner incidents live on the PR; coordinator incidents only on the
  // coordination issue (snapshot.laneComments).
  const comments = apiPages(prefix + "/comments?per_page=100");
  return evaluateAdmission({ ...snapshot, ...opening, pull, action: event.action, comments });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = main();
  for (const problem of problems) console.error("WIP policy: " + problem);
  process.exitCode = Number(problems.length > 0);
}
