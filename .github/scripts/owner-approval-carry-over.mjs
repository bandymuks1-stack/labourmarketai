// OWNER APPROVAL CARRY-OVER (owner order 2026-12-10).
//
// The owner approves one head SHA. Merging main into the PR afterwards makes a
// new SHA without changing what was approved. Such an approval stays valid for
// the later head ONLY when all of this holds, read from git objects:
//
//   - the owner's `owner-approve <sha>` comment is direct and unedited;
//   - every commit after <sha> is a merge whose first parent is the PR and whose
//     second parent is a commit of main itself (so <sha> is an ancestor);
//   - the PR's COMPLETE own change against main (every path, mode and blob,
//     before and after) is byte-identical. Main may therefore not have touched
//     any file of the PR: no conflict and no automatic merge can be hidden;
//   - the PR does not touch the gate's own files, and the LIVE main, not only
//     the part merged into the PR, has changed no protected path of either tier
//     and no file of the PR since the approval.
//
// Any doubt or git error means no carry-over: the owner approves the new head.
// Imported by product-gate.mjs, which runs from the trusted main checkout. PR
// content is only compared by object id, never checked out or executed.

import { OWNER_APPROVE_COMMAND, isOwnerComment, matchesPattern, mergeLists } from "./protected-paths.mjs";

/** The gate's own files: they never carry over, on either side. */
export const GATE_PATTERNS = [".github/**", "apps/web/lib/guards/architecture-protection.test.ts"];

const MAX_MERGES = 100;

/** Head SHAs the owner approved with a direct, unedited comment. */
function approvals(owner, comments) {
  const re = new RegExp(`^${OWNER_APPROVE_COMMAND}[ \\t]+([0-9a-fA-F]{40})$`);
  return (Array.isArray(comments) ? comments : []).flatMap((c) => {
    if (!isOwnerComment(c, owner)) return [];
    if (!c.created_at || c.updated_at !== c.created_at) return [];
    const sha = re.exec(String(c.body ?? "").trim())?.[1]?.toLowerCase();
    return sha ? [{ sha, commentId: c.id ?? null }] : [];
  });
}

/** Why the approval of `approved` does not cover `head`, or null when it does. */
function refusal({ git, approved, head, base, list }) {
  const run = (...args) => {
    const out = git(["--no-replace-objects", ...args]);
    // Bytes that are not UTF-8 decode to U+FFFD: two names could look equal.
    if (out.includes("�")) throw new Error("a path is not valid UTF-8");
    return out;
  };
  const lines = (...args) => run(...args).split("\n").filter(Boolean);

  for (const sha of [approved, head]) {
    if (run("cat-file", "-t", sha).trim() !== "commit") return `${sha} is not a commit`;
  }
  const baseSha = run("rev-parse", "--verify", `${base}^{commit}`).trim();
  const main = new Set(lines("rev-list", "--first-parent", baseSha));
  if (main.has(approved)) return `${approved} is a commit of the base branch`;

  let at = head;
  for (let n = 0; at !== approved; n++) {
    if (n >= MAX_MERGES) return "too many commits after the approved head";
    const [, ...parents] = run("rev-list", "--parents", "-n", "1", at).trim().split(" ");
    if (parents.length !== 2 || !main.has(parents[1]))
      return `${at} is not a plain merge of the base branch after ${approved}`;
    at = parents[0];
  }

  const ownBase = (sha) => {
    const found = lines("merge-base", "--all", baseSha, sha);
    if (found.length !== 1 || !main.has(found[0])) throw new Error(`${sha} has no single merge base on the base branch`);
    return found[0];
  };
  const diff = (from, to) =>
    run("diff-tree", "-r", "-z", "--raw", "--no-abbrev", "--no-renames", "--ignore-submodules=none", from, to);
  // --raw -z gives ":<modes> <blobs> <status>" NUL "<path>" NUL, per path.
  const pathsOf = (raw) => raw.split("\0").filter((_, i) => i % 2 === 1);

  const approvedBase = ownBase(approved);
  const headBase = ownBase(head);
  const own = diff(approvedBase, approved);
  if (own === "") return "the approved head has no change of its own";
  if (own !== diff(headBase, head)) return "the PR's own change differs from what was approved";

  const files = pathsOf(own);
  const isGate = (f) => GATE_PATTERNS.some((p) => matchesPattern(f, p));
  if (files.some(isGate)) return "the PR changes the gate's own files";
  const held = (f) => isGate(f) || files.includes(f) || list.paths.some((e) => matchesPattern(f, e.pattern));
  const moved = pathsOf(diff(approvedBase, baseSha)).find(held);
  return moved ? `the base branch changed ${moved} since the approval` : null;
}

/**
 * Same shape as ownerApproval(), plus `from`: the approved SHA that covers `head`.
 * `git(args)` returns stdout as UTF-8 text and throws on failure.
 */
export function carriedOverApproval({ git, base, head, baseList, headList, comments }) {
  let reason = "no earlier owner approval to carry over";
  try {
    const list = mergeLists(baseList, headList);
    for (const { sha, commentId } of approvals(list.owner, comments)) {
      if (sha === head) continue;
      try {
        reason = refusal({ git, approved: sha, head, base, list });
      } catch (e) {
        reason = `could not be proven (${String(e?.message ?? e).split("\n")[0]})`;
      }
      if (reason === null) return { approved: true, commentId, from: sha, reason: null };
    }
  } catch (e) {
    reason = `could not be proven (${String(e?.message ?? e).split("\n")[0]})`;
  }
  return { approved: false, commentId: null, from: null, reason };
}
