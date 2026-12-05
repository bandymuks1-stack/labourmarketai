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
//   mechanism  — the same section AND the owner-gate label.
//
// HONESTY ABOUT WHAT THIS ENFORCES. Until agents act through their own GitHub
// identity, the label is an honour-system control: an agent session acts
// through the owner's account and GitHub cannot tell who added the label.
// Agents never add it (§1.14 P11). The hard enforcement is CODEOWNERS plus
// branch protection's "Require review from Code Owners", which an agent
// identity cannot satisfy.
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
      out += ".*";
      i++;
    } else if (c === "*") {
      out += "[^/]*";
    } else {
      out += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  // A pattern naming a directory (trailing slash) covers everything under it.
  if (p.endsWith("/")) out += ".*";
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
    ownerGateLabel: primary.ownerGateLabel ?? "owner-gate",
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

// ── owner-gate freshness: a new push invalidates the label ──────────────────
//
// The owner gate approves a specific head. A push after the label was added
// brings code the owner has not seen, so the label only counts when its LAST
// `labeled` event is strictly later than the latest push of the head.
//
// The push time is not a field GitHub exposes for an ordinary push, so the
// gate takes the LATEST of three times and fails closed without the server one:
//   - firstRunAt: the earliest workflow run GitHub created for the head SHA —
//     server time, set when the head was pushed (REQUIRED);
//   - head_ref_force_pushed issue events — server time of a force-push, which
//     covers rewinding the branch to an older, earlier-run commit;
//   - commitDate: the head commit's committer date — author-controlled, so it
//     can only make the rule stricter (a future date), never looser.

const toTime = (t) => (t == null || t === "" ? NaN : Date.parse(String(t)));

/** The latest push time of the head (ISO), or `null` when unknown (fail closed). */
export function headPushedAt({ commitDate, firstRunAt, events }) {
  const server = toTime(firstRunAt);
  if (!Number.isFinite(server)) return null;
  const forcePushes = (events ?? [])
    .filter((e) => e?.event === "head_ref_force_pushed")
    .map((e) => toTime(e.created_at));
  const times = [server, toTime(commitDate), ...forcePushes].filter(Number.isFinite);
  return new Date(Math.max(...times)).toISOString();
}

/**
 * Is the owner-gate label fresh, i.e. added after the latest push?
 * `events` are the PR's issue events (`labeled` / `unlabeled` with
 * `label.name` and `created_at`), as GitHub returns them.
 */
export function ownerGateFreshness({ label, events, headPushedAt: pushedAt }) {
  if (!pushedAt || !Number.isFinite(toTime(pushedAt))) {
    return { fresh: false, labeledAt: null, reason: "the time of the latest push is unknown — fail closed" };
  }
  const own = (events ?? [])
    .map((e, i) => ({ e, i, t: toTime(e?.created_at) }))
    .filter(({ e, t }) => (e?.event === "labeled" || e?.event === "unlabeled") && e?.label?.name === label && Number.isFinite(t))
    .sort((a, b) => a.t - b.t || a.i - b.i);
  const last = own.at(-1);
  if (!last || last.e.event !== "labeled") {
    return { fresh: false, labeledAt: null, reason: `no current "${label}" label event` };
  }
  if (last.t <= toTime(pushedAt)) {
    return {
      fresh: false,
      labeledAt: last.e.created_at,
      reason: `"${label}" was added at ${last.e.created_at}, not after the latest push (${pushedAt}); a new push needs the owner gate again`,
    };
  }
  return { fresh: true, labeledAt: last.e.created_at, reason: null };
}

/**
 * Decide one pull request.
 * @param {{ changedFiles: string[], baseList: object|null, headList: object|null,
 *           body: string, labels: string[],
 *           ownerGateFreshness?: { fresh: boolean, reason: string|null } }} input
 * `ownerGateFreshness` is supplied by the CI run (mandatory there); without it
 * only the label's presence is checked (unit tests, local runs).
 */
export function evaluateProtectedChange({ changedFiles, baseList, headList, body, labels, ownerGateFreshness: freshness }) {
  const list = mergeLists(baseList, headList);
  const hits = protectedHits(changedFiles, list);
  const mechanism = hits.filter((h) => h.tier === "mechanism");
  const problems = [];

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
  const labelPresent = (labels ?? []).includes(list.ownerGateLabel);
  const ownerGateStale = labelPresent && freshness != null && !freshness.fresh;
  const ownerGatePresent = labelPresent && !ownerGateStale;
  if (mechanism.length > 0 && !ownerGatePresent) {
    problems.push(
      ownerGateStale
        ? `a protection mechanism changed (${mechanism.map((h) => h.file).join(", ")}); the "${list.ownerGateLabel}" label does not cover the latest push: ${freshness.reason}`
        : `a protection mechanism changed (${mechanism.map((h) => h.file).join(", ")}); only the owner may add the "${list.ownerGateLabel}" label`,
    );
  }
  return {
    hits,
    requiresSection: hits.length > 0,
    requiresOwnerGate: mechanism.length > 0,
    ownerGatePresent,
    ownerGateStale,
    ownerGateLabel: list.ownerGateLabel,
    problems,
    pass: problems.length === 0,
  };
}
