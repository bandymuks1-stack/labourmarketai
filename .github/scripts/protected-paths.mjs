// PROTECTED PATHS — the rules behind `product-gate.mjs --protected-paths`.
//
// Owner order 2026-12-05 (OWNER_TARGET_ARCHITECTURE_V1 §1.14 P11): changes to
// the architecture, the principle code and the protection mechanisms
// themselves (CI, workflows, CODEOWNERS, rules, tests, waivers, deploy gates)
// are gated. The ONE list is `.github/protected-paths.json`; `.github/CODEOWNERS`
// is checked against it by `apps/web/lib/guards/architecture-protection.test.ts`.
//
// Two tiers:
//   principle  — the PR body needs a filled "Foundational principles (§1.14)"
//                section: at least one ticked P-id and real answers to review
//                questions (A) and (B).
//   mechanism  — the same section AND the owner's approval of the exact head:
//                an unedited PR comment `owner-approve <full head sha>` by the
//                owner named in the list (see ownerApproval below). A GitHub
//                review never approves: reviews carry no App provenance, so an
//                App holding the owner's user token could submit one.
//
// HONESTY ABOUT WHAT THIS ENFORCES. The approval is bound to the owner's LOGIN
// and to one SHA, so it cannot outlive a push. But while agent sessions act
// through the owner's own GitHub account, GitHub cannot tell the owner's
// comment from an agent's: until then this is an honour-system control, and
// agents never post `owner-approve` (§1.14 P11). It becomes binding the day
// agents use a separate GitHub identity. The hard enforcement meanwhile is
// CODEOWNERS plus branch protection's "Require review from Code Owners".
//
// THIS FILE IS THE SINGLE IMPLEMENTATION: the gate imports it and the vitest
// guard imports the same module. Pure functions only — no git, no env, no I/O.

export const PROTECTED_LIST_FILE = ".github/protected-paths.json";
export const PRINCIPLE_IDS = Array.from({ length: 11 }, (_, i) => `P${i + 1}`);
export const MIN_ANSWER_LENGTH = 10;

/** CODEOWNERS-style pattern → RegExp. `**` any depth, `*` within one segment. */
export function patternToRegExp(pattern) {
  const p = pattern.replace(/^\/+/, "");
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "*" && p[i + 1] === "*") {
      // [\s\S], not ".": "." stops at a newline, so ".*" would let a path
      // with a newline escape "**" (paths with control characters are also
      // refused outright by evaluateProtectedChange).
      out += "[\\s\\S]*";
      i++;
    } else if (c === "*") {
      out += "[^/]*";
    } else {
      out += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  // A pattern naming a directory (trailing slash) covers everything under it.
  if (p.endsWith("/")) out += "[\\s\\S]*";
  return new RegExp(`^${out}$`);
}

export function matchesPattern(file, pattern) {
  return patternToRegExp(pattern).test(file);
}

/**
 * Union of the base and head lists. The BASE list is what binds a PR: a pattern
 * the PR removes still protects the PR's own diff. When the two disagree on a
 * pattern's tier, the stricter one (mechanism) wins.
 */
export function mergeLists(baseList, headList) {
  const lists = [baseList, headList].filter(Boolean);
  const byPattern = new Map();
  for (const l of lists) {
    for (const e of l.paths ?? []) {
      const prev = byPattern.get(e.pattern);
      if (!prev || e.tier === "mechanism") byPattern.set(e.pattern, { ...e });
    }
  }
  // The PR can add protected paths, but only the trusted base supplies the owner.
  return {
    owner: baseList?.owner,
    paths: [...byPattern.values()],
  };
}

/** Which changed files hit which protected pattern (strictest tier per file). */
export function protectedHits(changedFiles, list) {
  const hits = [];
  for (const file of changedFiles) {
    const matching = (list.paths ?? []).filter((e) => matchesPattern(file, e.pattern));
    if (matching.length === 0) continue;
    const strict = matching.find((e) => e.tier === "mechanism") ?? matching[0];
    hits.push({ file, pattern: strict.pattern, tier: strict.tier });
  }
  return hits;
}

/** Remove HTML comments so template placeholders never count as answers. */
function stripComments(s) {
  // Repeat until stable (nested / re-formed markers), then drop an unclosed
  // comment to the end: nothing inside a comment ever counts as an answer.
  let prev;
  let out = s;
  do {
    prev = out;
    out = out.replace(/<!--[\s\S]*?-->/g, "");
  } while (out !== prev);
  const open = out.indexOf("<!--");
  return open === -1 ? out : out.slice(0, open);
}

function answerOf(section, letter) {
  const re = new RegExp(`^\\s*(?:[-*]\\s*)?\\**\\(${letter}\\)\\**(.*)$`, "m");
  const rest = re.exec(section)?.[1] ?? "";
  // The template line carries the question; the answer follows the first "?".
  const afterQuestion = rest.includes("?") ? rest.slice(rest.indexOf("?") + 1) : rest;
  return afterQuestion.replace(/^[\s:*\-—–]+/, "").trim();
}

/** The text under one `## ` heading of a PR body, or null when the heading is absent. */
function bodySection(body, heading) {
  const text = stripComments(String(body ?? "")).replace(/\r\n/g, "\n");
  const head = heading.exec(text);
  if (!head) return null;
  const after = text.slice(head.index + head[0].length);
  const next = /^##[ \t]/m.exec(after);
  return next ? after.slice(0, next.index) : after;
}

/** Parse the "Foundational principles" section of a PR body. */
export function parsePrinciplesSection(body) {
  const section = bodySection(body, /^##[ \t]+Foundational principles\b.*$/m);
  if (section === null) return { present: false, ticked: [], answerA: "", answerB: "" };
  const ticked = [
    ...new Set(
      [...section.matchAll(/^\s*[-*]\s*\[[xX]\]\s*\**\s*(P\d{1,2})\b/gm)]
        .map((m) => m[1])
        .filter((id) => PRINCIPLE_IDS.includes(id)),
    ),
  ];
  return { present: true, ticked, answerA: answerOf(section, "A"), answerB: answerOf(section, "B") };
}

// ── owner approval: bound to the exact head SHA and the owner's login ───────
//
// The owner approves ONE commit: an issue comment on the PR whose whole body is
//
//     owner-approve <full 40-character head SHA>
//
// It counts only when ALL hold:
//   - the direct GitHub User matches the pinned account ID and the base owner's login;
//   - the SHA equals the head SHA being evaluated (any new head — a push, a
//     fast-forward to a descendant that already ran CI, a force-push back to
//     an older commit — has a different SHA and needs a new approval);
//   - the comment was never edited (`updated_at === created_at`), so an old
//     approval cannot be re-pointed at a new SHA.
// No label, push time or event order is consulted: the SHA is the binding.

export const OWNER_APPROVE_COMMAND = "owner-approve";
const SHA_RE = /^[0-9a-f]{40}$/;
const APPROVE_RE = /^owner-approve[ \t]+([0-9a-fA-F]{40})$/;

/** `@login` / `login` → lower-case login, or "" when unusable. */
export function ownerLogin(owner) {
  const s = String(owner ?? "").trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(s) ? s : "";
}

// This ID is part of the trusted base's gate. A login can be renamed or reused.
// Only a GitHub REST comment with explicit null App provenance conveys authority.
export const OWNER_USER_ID = 265228753;
export function isOwnerComment(comment, owner) {
  const login = ownerLogin(owner);
  const user = comment?.user;
  return login !== "" && user?.type === "User" && user.id === OWNER_USER_ID &&
    typeof user.login === "string" && user.login.toLowerCase() === login &&
    comment.performed_via_github_app === null;
}

/**
 * Is the head approved by the owner?
 * `comments` are the PR's issue comments as GitHub returns them
 * with caller identity, App provenance, body and creation/update timestamps.
 * Only an unedited `owner-approve <head sha>` comment by the owner, with
 * `performed_via_github_app === null`, approves it. Reviews are never read.
 */
export function ownerApproval({ owner, headSha, comments }) {
  const login = ownerLogin(owner);
  const sha = String(headSha ?? "").trim().toLowerCase();
  if (!login) return { approved: false, commentId: null, reason: "the protected list names no usable owner login — fail closed" };
  if (!SHA_RE.test(sha)) return { approved: false, commentId: null, reason: "the evaluated head SHA is unknown — fail closed" };
  let otherSha = null;
  let edited = false;
  for (const c of comments ?? []) {
    if (!isOwnerComment(c, login)) continue;
    const m = APPROVE_RE.exec(String(c?.body ?? "").trim());
    if (!m) continue;
    const named = m[1].toLowerCase();
    if (named !== sha) {
      otherSha = named;
      continue;
    }
    if (!c?.created_at || c?.updated_at !== c?.created_at) {
      edited = true;
      continue;
    }
    return { approved: true, commentId: c?.id ?? null, reason: null };
  }
  const why = edited
    ? `an "${OWNER_APPROVE_COMMAND} ${sha}" comment by @${login} was edited after posting; an edited approval never counts — post a new one`
    : otherSha
      ? `@${login} approved ${otherSha}, not the current head ${sha}; every new head needs a new approval`
      : `no "${OWNER_APPROVE_COMMAND} ${sha}" comment by @${login}`;
  return { approved: false, commentId: null, reason: why };
}

/** A path with a control character (newline, tab, NUL, DEL …) is refused outright. */
export const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Decide one pull request.
 * @param {{ changedFiles: string[], baseList: object|null, headList: object|null,
 *           body: string, headSha?: string|null, comments?: object[] }} input
 * Without `headSha` + `comments` nothing is owner-approved (fail closed).
 */
export function evaluateProtectedChange({ changedFiles, baseList, headList, body, headSha, comments }) {
  const list = mergeLists(baseList, headList);
  const problems = [];

  // Fail closed on a path no pattern can be trusted to judge.
  const unsafe = (changedFiles ?? []).filter((f) => CONTROL_CHAR_RE.test(String(f)));
  if (unsafe.length > 0) {
    problems.push(
      `${unsafe.length} changed path(s) contain a control character (newline, tab, …): ${unsafe.map((f) => JSON.stringify(f)).join(", ")} — refused`,
    );
  }

  const hits = protectedHits(changedFiles ?? [], list);
  const mechanism = hits.filter((h) => h.tier === "mechanism");

  if (hits.length > 0) {
    const s = parsePrinciplesSection(body);
    if (!s.present) {
      problems.push(
        'the PR body has no "## Foundational principles (§1.14)" section (see .github/pull_request_template.md)',
      );
    } else {
      if (s.ticked.length === 0) problems.push("no principle P1-P11 is ticked in the Foundational principles section");
      if (s.answerA.length < MIN_ANSWER_LENGTH)
        problems.push("review question (A) did we break something that worked? is not answered");
      if (s.answerB.length < MIN_ANSWER_LENGTH)
        problems.push("review question (B) did we make impossible something the architecture allowed? is not answered");
    }
  }
  const approval = ownerApproval({ owner: list.owner, headSha, comments });
  if (mechanism.length > 0 && !approval.approved) {
    problems.push(
      `a protection mechanism changed (${mechanism.map((h) => h.file).join(", ")}); it needs the owner's comment "${OWNER_APPROVE_COMMAND} <head sha>": ${approval.reason}`,
    );
  }
  return {
    hits,
    unsafePaths: unsafe,
    requiresSection: hits.length > 0,
    requiresOwnerApproval: mechanism.length > 0,
    ownerApproved: approval.approved,
    ownerApprovalReason: approval.reason,
    problems,
    pass: problems.length === 0,
  };
}

// ── functional state (owner directive 2026-12-10, §1.15.3) ──────────────────
//
// A PR that removes, disables or newly limits an existing function states the
// functional state before and after and, for a temporary limit, its removal
// condition. Only signals the diff proves are gated here; a limit the diff
// cannot show (a new condition in code, a SQL check) is the reviewer's duty
// (docs/AGENT_CHANGE_RULES.md §5).
//
// Not retroactive: the gate finds the base commit that first carried
// FUNCTIONAL_STATE_RULE. A PR opened before that commit gets a notice only.

export const FUNCTIONAL_STATE_RULE = "functional-state-rule-2026-12-10";
export const CAPABILITY_REGISTER_FILE = "apps/web/lib/product-gate/capability-register.ts";
export const PLAN_CATALOGUE_FILE = "apps/web/lib/commercial/plan-catalogue.ts";

const ROUTE_FILE = /^apps\/web\/app\/(.*\/)?(page\.tsx|route\.tsx?)$/;
const CAPABILITY_RANK = { BUILT_AND_USABLE: 2, PARTIAL: 1 };
const SWITCH_RE = /^([+-])\s*export const ([A-Z][A-Z0-9_]*_(?:ENABLED|ENABLE|LIVE|PUBLIC|AVAILABLE|OPEN))\b[^=]*=\s*(true|false)\b/;

/** The URL a route file answers; route groups `(x)` are not part of it. */
function routeKey(file) {
  return file.replace(/^apps\/web\/app\//, "").replace(/\([^)/]+\)\//g, "");
}

function capabilityStatuses(src) {
  return new Map(
    [...String(src ?? "").matchAll(/\bid:\s*"([A-Z]+-\d+)",[\s\S]*?\bstatus:\s*"([A-Z_]+)"/g)].map((m) => [m[1], m[2]]),
  );
}

/** `plan/key` -> value for every `key: <number|true|false>` under a plan's `slug:`. `true` means no ceiling. */
function planValues(src) {
  const out = new Map();
  let plan = "";
  for (const m of String(src ?? "").matchAll(/\bslug:\s*([\w"-]+),|\b([a-z][a-z_]*):\s*(\d[\d_]*|true|false)\b/g)) {
    if (m[1]) plan = m[1].replace(/"/g, "");
    else out.set(`${plan}/${m[2]}`, m[3] === "true" ? Infinity : m[3] === "false" ? 0 : Number(m[3].replace(/_/g, "")));
  }
  return out;
}

/**
 * What the diff proves was removed, disabled or limited.
 * `switchDiff` is a `git diff --unified=0` of the application code.
 */
export function functionalStateSignals({ added, deleted, switchDiff, registerBefore, registerAfter, plansBefore, plansAfter }) {
  const signals = [];
  const kept = new Set((added ?? []).filter((f) => ROUTE_FILE.test(f)).map(routeKey));
  for (const f of deleted ?? []) {
    if (ROUTE_FILE.test(f) && !kept.has(routeKey(f))) signals.push(`route removed: ${f}`);
  }
  if (registerBefore) {
    const after = capabilityStatuses(registerAfter);
    for (const [id, was] of capabilityStatuses(registerBefore)) {
      const now = after.get(id);
      if ((CAPABILITY_RANK[now] ?? 0) < (CAPABILITY_RANK[was] ?? 0)) {
        signals.push(`capability ${id}: ${was} -> ${now ?? "removed"}`);
      }
    }
  }
  const was = new Set();
  const now = new Set();
  for (const line of String(switchDiff ?? "").split(/\r?\n/)) {
    const m = SWITCH_RE.exec(line);
    if (m?.[1] === "-" && m[3] === "true") was.add(m[2]);
    if (m?.[1] === "+" && m[3] === "false") now.add(m[2]);
  }
  for (const name of was) if (now.has(name)) signals.push(`switch turned off: ${name}`);
  if (plansBefore) {
    const after = planValues(plansAfter);
    for (const [key, v] of planValues(plansBefore)) {
      if ((after.get(key) ?? 0) < v) signals.push(`plan value lowered or removed: ${key}`);
    }
  }
  return signals;
}

/** Parse the "Functional state" section of a PR body. */
export function parseFunctionalState(body) {
  const section = bodySection(body, /^##[ \t]+Functional state\b.*$/m);
  const answer = (label) => {
    const re = new RegExp(
      `^[ \\t]*[-*][ \\t]*\\**${label}\\b[^:\\n]*:([\\s\\S]*?)(?=^[ \\t]*[-*][ \\t]*\\**(?:Before|After|Temporary limit)\\b|(?![\\s\\S]))`,
      "m",
    );
    return (re.exec(section ?? "")?.[1] ?? "").replace(/^[\s*]+/, "").trim();
  };
  return { present: section !== null, before: answer("Before"), after: answer("After"), limit: answer("Temporary limit") };
}

/** Does the rule bind this PR? Unknown dates bind (fail closed). */
export function functionalStateBinds({ openedAt, ruleSince }) {
  const opened = Date.parse(openedAt ?? "");
  const since = Date.parse(ruleSince ?? "");
  return !(opened < since);
}

export function functionalStateProblems(signals, body) {
  if (signals.length === 0) return [];
  const s = parseFunctionalState(body);
  const why = `this PR removes, disables or limits an existing function (${signals.join("; ")})`;
  if (!s.present) return [`${why}; the PR body has no "## Functional state" section (see .github/pull_request_template.md)`];
  const problems = [];
  if (s.before.length < MIN_ANSWER_LENGTH) problems.push(`${why}; "Before" is not answered in the Functional state section`);
  if (s.after.length < MIN_ANSWER_LENGTH) problems.push(`${why}; "After" is not answered in the Functional state section`);
  if (!/^none\b/i.test(s.limit) && s.limit.length < MIN_ANSWER_LENGTH)
    problems.push(`${why}; "Temporary limit" needs "none" or its removal condition and who removes it`);
  return problems;
}
