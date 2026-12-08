// PROTECTED PATHS — the rules behind `product-gate.mjs --protected-paths`.
//
// Owner order 2026-12-05 (OWNER_TARGET_ARCHITECTURE_V1 §1.14 P11): changes to
// the architecture, the principle code and the protection mechanisms
// themselves (CI, workflows, CODEOWNERS, rules, tests, waivers, deploy gates)
// are gated. The ONE list is `.github/protected-paths.json`; `.github/CODEOWNERS`
// lists exactly its mechanism-tier paths (owner order 2026-12-08), checked by
// `apps/web/lib/guards/architecture-protection.test.ts`.
//
// Two tiers:
//   principle  — the PR body needs a filled "Foundational principles (§1.14)"
//                section: at least one ticked P-id and real answers to review
//                questions (A) and (B).
//   mechanism  — the same section AND the owner's approval of the exact head:
//                an unedited PR comment `owner-approve <full head sha>` by the
//                owner login named in the list, or the owner's native GitHub
//                review with state APPROVED on that exact commit (see
//                ownerApproval below).
//
// HONESTY ABOUT WHAT THIS ENFORCES. The approval is bound to the owner's LOGIN
// and to one SHA, so it cannot outlive a push. But while agent sessions act
// through the owner's own GitHub account, GitHub cannot tell the owner's
// comment from an agent's: until then this is an honour-system control, and
// agents never post `owner-approve` (§1.14 P11). It becomes binding the day
// agents use a separate GitHub identity (COORDINATOR_LOGIN below names the
// coordinator App; nothing it posts or reviews approves a protected change).
// Hard enforcement exists only once the owner's ruleset is active (required
// status `architecture-protection/head` from GitHub Actions, Code Owner review
// with stale approvals dismissed). Until then CODEOWNERS only requests review.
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
  const primary = baseList ?? headList ?? {};
  return {
    owner: primary.owner,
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

/** Parse the "Foundational principles" section of a PR body. */
export function parsePrinciplesSection(body) {
  const text = stripComments(String(body ?? "")).replace(/\r\n/g, "\n");
  const head = /^##[ \t]+Foundational principles\b.*$/m.exec(text);
  if (!head) return { present: false, ticked: [], answerA: "", answerB: "" };
  const after = text.slice(head.index + head[0].length);
  const next = /^##[ \t]/m.exec(after);
  const section = next ? after.slice(0, next.index) : after;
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
//   - the comment author's login equals the list's `owner` (case-insensitive);
//   - the SHA equals the head SHA being evaluated (any new head — a push, a
//     fast-forward to a descendant that already ran CI, a force-push back to
//     an older commit — has a different SHA and needs a new approval);
//   - the comment was never edited (`updated_at === created_at`), so an old
//     approval cannot be re-pointed at a new SHA.
// No label, push time or event order is consulted: the SHA is the binding.

export const OWNER_APPROVE_COMMAND = "owner-approve";
const SHA_RE = /^[0-9a-f]{40}$/;
const APPROVE_RE = /^owner-approve[ \t]+([0-9a-fA-F]{40})$/;

// ── coordinator identity (owner order 2026-12-08) ───────────────────────────
//
// ONE separate GitHub App identity may administer WIP reservations and
// time-boxed exceptions under fixed rules (work-in-progress.mjs). It is a
// coordinator, never the owner: it can never approve a protected change, and
// its `owner-*` lines, comments and reviews never count as the owner's.
// The name below is a PLACEHOLDER: the owner sets the real App slug
// (`<app-slug>[bot]`) when installing the App. Only a repository admin (the
// owner) can install an App on this repository, so another App that happens
// to use this slug gains no trust unless the owner installs it here (its
// comments would have to be posted on this repository's #3265). If the
// owner's App ends up with a different slug, changing this constant is a
// protected change: this file is a protected path (mechanism tier) and needs
// the owner's approval. An empty value switches coordinator trust off (fail
// closed).
export const COORDINATOR_LOGIN = "lm-coordinator[bot]";

/** Is `user` the configured coordinator App? Empty login = trust off. */
export function trustedCoordinator(user, coordinatorLogin = COORDINATOR_LOGIN) {
  const login = String(coordinatorLogin ?? "");
  return Boolean(login) && user?.type === "Bot" && user?.login === login;
}

/** `@login` / `login` → lower-case login, or "" when unusable. */
export function ownerLogin(owner) {
  const s = String(owner ?? "").trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(s) ? s : "";
}

/**
 * The owner's native GitHub review of the exact head (owner order 2026-12-08).
 * Counts when the owner's LATEST decisive review (APPROVED, CHANGES_REQUESTED
 * or DISMISSED; COMMENTED and PENDING decide nothing, as on GitHub) is
 * APPROVED, by the owner login with GitHub type `User`, and its `commit_id`
 * is the evaluated head SHA. GitHub keeps the commit each review was given
 * on, so a new push leaves the old review on an older commit: a new head
 * needs a new review. A coordinator (Bot) review never counts.
 * `reviews` are the PR's reviews as GitHub returns them, oldest first.
 */
export function ownerReviewApproval({ owner, headSha, reviews }) {
  const login = ownerLogin(owner);
  const sha = String(headSha ?? "").trim().toLowerCase();
  if (!login || !SHA_RE.test(sha)) return { approved: false, reviewId: null, olderCommit: false };
  let latest = null;
  for (const r of reviews ?? []) {
    if (r?.user?.type !== "User" || trustedCoordinator(r?.user)) continue;
    if (ownerLogin(r?.user?.login) !== login) continue;
    if (!["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r?.state)) continue;
    latest = r;
  }
  const onHead = String(latest?.commit_id ?? "").toLowerCase() === sha;
  return {
    approved: Boolean(latest && latest.state === "APPROVED" && onHead),
    reviewId: latest && latest.state === "APPROVED" && onHead ? latest.id ?? null : null,
    olderCommit: Boolean(latest && latest.state === "APPROVED" && !onHead),
  };
}

/**
 * Is the head approved by the owner?
 * `comments` are the PR's issue comments as GitHub returns them
 * (`user.login`, `body`, `created_at`, `updated_at`); `reviews` the PR's
 * reviews (`user`, `state`, `commit_id`). Either an unedited
 * `owner-approve <head sha>` comment or the owner's APPROVED review of the
 * head approves it. Nothing by the coordinator identity ever counts.
 */
export function ownerApproval({ owner, headSha, comments, reviews = [] }) {
  const login = ownerLogin(owner);
  const sha = String(headSha ?? "").trim().toLowerCase();
  if (!login) return { approved: false, commentId: null, reason: "the protected list names no usable owner login — fail closed" };
  if (!SHA_RE.test(sha)) return { approved: false, commentId: null, reason: "the evaluated head SHA is unknown — fail closed" };
  const review = ownerReviewApproval({ owner, headSha: sha, reviews });
  if (review.approved) return { approved: true, commentId: null, reviewId: review.reviewId, reason: null };
  let otherSha = null;
  let edited = false;
  for (const c of comments ?? []) {
    if (trustedCoordinator(c?.user)) continue;
    if (ownerLogin(c?.user?.login) !== login) continue;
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
      : review.olderCommit
        ? `@${login} approved an older commit by review, not the current head ${sha}; every new head needs a new approval`
        : `no "${OWNER_APPROVE_COMMAND} ${sha}" comment and no APPROVED review of ${sha} by @${login}`;
  return { approved: false, commentId: null, reason: why };
}

/** A path with a control character (newline, tab, NUL, DEL …) is refused outright. */
export const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Decide one pull request.
 * @param {{ changedFiles: string[], baseList: object|null, headList: object|null,
 *           body: string, headSha?: string|null, comments?: object[], reviews?: object[] }} input
 * Without `headSha` + `comments`/`reviews` nothing is owner-approved (fail closed).
 */
export function evaluateProtectedChange({ changedFiles, baseList, headList, body, headSha, comments, reviews }) {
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
  const approval = ownerApproval({ owner: list.owner, headSha, comments, reviews });
  if (mechanism.length > 0 && !approval.approved) {
    problems.push(
      `a protection mechanism changed (${mechanism.map((h) => h.file).join(", ")}); it needs the owner's comment "${OWNER_APPROVE_COMMAND} <head sha>" or the owner's APPROVED review of the head: ${approval.reason}`,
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
