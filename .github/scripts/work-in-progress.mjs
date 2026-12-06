import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isOwnerComment, OWNER_USER_ID, ownerLogin } from "./protected-paths.mjs";

const repo = "bandymuks1-stack/labourmarketai";
const coordinationIssue = 3265;
const lastLegacyPull = 4022;
const intakePolicyStart = '2026-12-05T11:00:00Z';
const openLimit = 10;
const activeLimit = 5;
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
  pull = null, action = "", reserving = false, resuming = false,
  item = readItem(pull?.body), branch = pull?.head.ref,
  openedAt = pull?.created_at, reopened = action === "reopened",
  session, pulls, claims, coordination, functions, owner, comments = [], now = Date.now(),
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

  const exception = hasIncidentApproval({ pull, item, branch, comments, owner, now });
  const unfinishedReservations = claims.filter((claim) =>
    claim.state === "ACTIVE" && !own.includes(claim) && !pulls.some((candidate) =>
      candidate.head.repo?.full_name === repo && candidate.head.ref === claim.branch &&
      (claim.pull ? candidate.number === claim.pull : readItem(candidate.body) === claim.item)),
  );
  if (!exception && !resuming && others.length + unfinishedReservations.length >= openLimit) {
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
      resuming: true, session: executor, comments: [] });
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
  const comments = apiPages(prefix + "/comments?per_page=100");
  return evaluateAdmission({ ...snapshot, ...opening, pull, action: event.action, comments });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = main();
  for (const problem of problems) console.error("WIP policy: " + problem);
  process.exitCode = Number(problems.length > 0);
}
