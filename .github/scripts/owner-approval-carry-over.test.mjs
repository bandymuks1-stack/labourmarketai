// Adversarial tests for the owner approval carry-over, on real git repositories.
// Run by apps/web/lib/guards/architecture-protection.test.ts (d).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { carriedOverApproval } from "./owner-approval-carry-over.mjs";
import { OWNER_USER_ID, evaluateProtectedChange } from "./protected-paths.mjs";

const GATE = resolve(dirname(fileURLToPath(import.meta.url)), "product-gate.mjs");
const MIGRATION = "supabase/migrations/1_pr.sql";
const LIST = {
  owner: "@owner",
  paths: [
    { pattern: "supabase/migrations/**", tier: "mechanism" },
    { pattern: "AGENTS.md", tier: "mechanism" },
    { pattern: ".github/**", tier: "mechanism" },
    { pattern: "app/principle.ts", tier: "principle" },
  ],
};
const BODY = [
  "## Foundational principles (§1.14)",
  "- [x] P11 Owner approval gates",
  "- (A) Did we break something that worked? No, verified.",
  "- (B) Did we make impossible something the architecture allowed? No, verified.",
].join("\n");

const approve = (sha, extra = {}) => ({
  id: 7,
  user: { id: OWNER_USER_ID, login: "owner", type: "User" },
  performed_via_github_app: null,
  body: `owner-approve ${sha}`,
  created_at: "t",
  updated_at: "t",
  ...extra,
});

/** A repository with main and a PR branch whose head `approved` changes a migration and the app. */
function repo(t, prFiles = { [MIGRATION]: "select 1;\n", "app/a.ts": "a\n" }) {
  const dir = mkdtempSync(join(tmpdir(), "lm-carry-over-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (args) =>
    execFileSync("git", ["-c", "core.quotepath=off", "-c", "core.autocrlf=false", "-c", "core.safecrlf=false", ...args], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  const g = (...args) => git(args).trim();
  const r = {
    dir,
    g,
    git,
    sha: (ref = "HEAD") => g("rev-parse", ref),
    commit(files, message = "c") {
      for (const [file, text] of Object.entries(files)) {
        if (text === null) {
          g("rm", "-q", file);
          continue;
        }
        mkdirSync(join(dir, dirname(file)), { recursive: true });
        writeFileSync(join(dir, file), text);
      }
      g("add", "-A");
      g("commit", "-q", "-m", message);
      return r.sha();
    },
    onMain(files) {
      g("checkout", "-q", "main");
      r.commit(files);
      g("checkout", "-q", "pr");
    },
    mergeMain: () => g("merge", "-q", "--no-ff", "--no-edit", "main"),
    verdict: (comments, head = r.sha("pr"), extra = {}) =>
      carriedOverApproval({ git, base: "main", head, baseList: LIST, headList: LIST, comments, ...extra }),
  };
  g("init", "-q", "-b", "main");
  g("config", "user.email", "fixture@example.invalid");
  g("config", "user.name", "fixture");
  r.commit({
    ".github/protected-paths.json": JSON.stringify(LIST),
    "AGENTS.md": "rules\n",
    "app/a.ts": "base\n",
    "app/long.ts": Array.from({ length: 40 }, (_, i) => `line ${i}\n`).join(""),
    "other.md": "x\n",
  });
  g("checkout", "-q", "-b", "pr");
  r.approved = r.commit(prFiles);
  return r;
}

const refused = (r, comments, why, head, extra) => {
  const v = r.verdict(comments, head, extra);
  assert.equal(v.approved, false);
  assert.match(v.reason, why);
};

test("merging main in, once or repeatedly, keeps the approval", (t) => {
  const r = repo(t);
  for (const n of [1, 2]) {
    r.onMain({ [`other-${n}.md`]: "y\n" });
    r.mergeMain();
    const v = r.verdict([approve(r.approved)]);
    assert.deepEqual(v, { approved: true, commentId: 7, from: r.approved, reason: null });
  }
});

test("the gate itself passes the merged head and blocks one more byte", (t) => {
  const r = repo(t);
  r.onMain({ "other.md": "y\n" });
  r.mergeMain();
  const run = (comments) =>
    spawnSync(process.execPath, [GATE, "--protected-paths"], {
      cwd: r.dir,
      encoding: "utf8",
      env: { ...process.env, GITHUB_ACTIONS: "", PR_JSON_FILE: "", PR_NUMBER: "1", BASE_SHA: "main", HEAD_REF: "pr", PR_BODY: BODY, PR_COMMENTS: JSON.stringify(comments) },
    });
  const ok = run([approve(r.approved)]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, new RegExp(`carried over from ${r.approved}`));
  assert.equal(run([]).status, 1);
  assert.equal(run([approve(r.approved, { updated_at: "u" })]).status, 1);
  r.commit({ "app/a.ts": "a \n" });
  const bad = run([approve(r.approved)]);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /not a plain merge/);
});

test("any own commit after the approval is refused: protected, unprotected, empty, reverted", (t) => {
  const r = repo(t);
  const c = [approve(r.approved)];
  const at = (why = /not a plain merge/) => {
    refused(r, c, why);
    r.g("reset", "-q", "--hard", r.approved);
  };
  r.commit({ [MIGRATION]: "drop table x;\n" });
  at();
  r.commit({ "app/b.ts": "new\n" });
  at();
  r.g("commit", "-q", "--allow-empty", "-m", "empty");
  at();
  r.commit({ "app/b.ts": "evil\n" });
  r.commit({ "app/b.ts": null });
  at();
  r.commit({ "app/b.ts": "evil\n" });
  r.onMain({ "other.md": "y\n" });
  r.mergeMain();
  at();
});

test("an evil merge is refused: edit, dropped main change or new file hidden in the merge commit", (t) => {
  for (const edit of [{ "app/a.ts": "evil\n" }, { [MIGRATION]: "drop table x;\n" }, { "other.md": "x\n" }, { "evil.ts": "e\n" }]) {
    const r = repo(t);
    r.onMain({ "other.md": "y\n" });
    r.g("merge", "-q", "--no-ff", "--no-commit", "main");
    for (const [f, text] of Object.entries(edit)) writeFileSync(join(r.dir, f), text);
    r.g("add", "-A");
    r.g("commit", "-q", "-m", "Merge branch 'main'");
    refused(r, [approve(r.approved)], /differs from what was approved/);
  }
});

test("main touching a file of the PR is refused, even when it merges cleanly or to the same bytes", (t) => {
  const long = (first, last) =>
    Array.from({ length: 40 }, (_, i) => `${i === 0 ? first : i === 39 ? last : `line ${i}`}\n`).join("");
  const clean = repo(t, { "app/long.ts": long("pr", "line 39") });
  clean.onMain({ "app/long.ts": long("line 0", "main") });
  clean.mergeMain();
  refused(clean, [approve(clean.approved)], /differs/);

  const same = repo(t);
  same.onMain({ "app/a.ts": "a\n" });
  same.mergeMain();
  refused(same, [approve(same.approved)], /differs/);

  const conflict = repo(t);
  conflict.onMain({ "app/a.ts": "main\n" });
  conflict.g("merge", "-q", "--no-ff", "-X", "ours", "--no-edit", "main");
  refused(conflict, [approve(conflict.approved)], /differs/);
});

test("rename tricks are refused: main renames the PR's file or its folder", (t) => {
  const file = repo(t, { "app/long.ts": "changed\n" + Array.from({ length: 39 }, (_, i) => `line ${i + 1}\n`).join("") });
  file.g("checkout", "-q", "main");
  file.g("mv", "app/long.ts", "app/moved.ts");
  file.g("commit", "-q", "-m", "rename");
  file.g("checkout", "-q", "pr");
  file.mergeMain();
  refused(file, [approve(file.approved)], /differs/);

  const folder = repo(t, { "app/new.ts": "n\n" });
  folder.g("checkout", "-q", "main");
  folder.g("mv", "app", "lib");
  folder.g("commit", "-q", "-m", "rename folder");
  folder.g("checkout", "-q", "pr");
  folder.g("-c", "merge.directoryRenames=true", "merge", "-q", "--no-ff", "--no-edit", "main");
  refused(folder, [approve(folder.approved)], /differs/);
});

test("a mode change hidden in the merge is refused", (t) => {
  const r = repo(t);
  r.onMain({ "other.md": "y\n" });
  r.g("merge", "-q", "--no-ff", "--no-commit", "main");
  r.g("update-index", "--chmod=+x", "app/a.ts");
  r.g("commit", "-q", "-m", "Merge branch 'main'");
  refused(r, [approve(r.approved)], /differs/);
});

test("merging anything but main is refused: a side branch, an unmerged main, an octopus, swapped parents", (t) => {
  const side = repo(t);
  side.g("checkout", "-q", "-b", "side", "main");
  side.commit({ "side.ts": "s\n" });
  side.g("checkout", "-q", "pr");
  side.g("merge", "-q", "--no-ff", "--no-edit", "side");
  refused(side, [approve(side.approved)], /not a plain merge/);

  // A commit reachable from main only through a merged branch is not a state of main.
  side.g("checkout", "-q", "main");
  side.g("merge", "-q", "--no-ff", "--no-edit", "side");
  side.g("checkout", "-q", "pr");
  refused(side, [approve(side.approved)], /not a plain merge/);

  const octopus = repo(t);
  octopus.g("branch", "x", "main");
  octopus.g("checkout", "-q", "x");
  octopus.commit({ "x.ts": "x\n" });
  octopus.onMain({ "other.md": "y\n" });
  octopus.g("merge", "-q", "--no-edit", "main", "x");
  refused(octopus, [approve(octopus.approved)], /not a plain merge/);

  const swapped = repo(t);
  swapped.onMain({ "other.md": "y\n" });
  swapped.g("checkout", "-q", "--detach", "main");
  swapped.g("merge", "-q", "--no-ff", "--no-edit", "pr");
  refused(swapped, [approve(swapped.approved)], /not a plain merge/, swapped.sha());
});

test("a rewritten history is refused: rebase, or an approval of another branch", (t) => {
  const r = repo(t);
  r.onMain({ "other.md": "y\n" });
  r.g("rebase", "-q", "main");
  refused(r, [approve(r.approved)], /not a plain merge/);
  refused(r, [approve(r.sha("main"))], /commit of the base branch/);
});

test("any protected path of either tier changing on main since the approval is refused", (t) => {
  for (const file of ["supabase/migrations/2_main.sql", ".github/workflows/quality.yml", "AGENTS.md", "app/principle.ts"]) {
    const r = repo(t);
    r.onMain({ [file]: "changed\n" });
    r.mergeMain();
    refused(r, [approve(r.approved)], /base branch changed/);
  }
});

test("main is read LIVE: merging only up to just before the protected change is refused", (t) => {
  for (const file of ["AGENTS.md", "app/a.ts"]) {
    const r = repo(t);
    r.onMain({ "other.md": "y\n" });
    r.mergeMain();
    assert.equal(r.verdict([approve(r.approved)]).approved, true);
    r.onMain({ [file]: "changed on main, not merged into the PR\n" });
    refused(r, [approve(r.approved)], /base branch changed/);
  }
});

test("a symlink or a submodule swapped in by the merge is refused; unchanged ones carry over", (t) => {
  const link = (r, mode, text) => {
    const id = mode === "160000" ? text.repeat(40) : execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: r.dir, encoding: "utf8", input: text }).trim();
    r.g("update-index", "--add", "--cacheinfo", `${mode},${id},app/link`);
  };
  for (const mode of ["120000", "160000"]) {
    const r = repo(t);
    link(r, mode, "a");
    r.g("commit", "-q", "-m", "link");
    const approved = r.sha();
    const tip = (text) => {
      const commit = r.g("commit-tree", r.g("write-tree"), "-p", approved, "-p", r.sha("main"), "-m", text);
      return commit;
    };
    r.g("checkout", "-q", "-f", "main");
    r.commit({ "other.md": "y\n" });
    r.g("read-tree", approved);
    const other = r.g("rev-parse", "main:other.md");
    r.g("update-index", "--cacheinfo", `100644,${other},other.md`);
    assert.equal(r.verdict([approve(approved)], tip("same")).approved, true);
    link(r, mode, "b");
    refused(r, [approve(approved)], /differs/, tip("other target"));
    r.g("update-index", "--cacheinfo", `${mode === "120000" ? "100644" : "120000"},${other},app/link`);
    refused(r, [approve(approved)], /differs/, tip("other type"));
  }
});

test("a path that is not valid UTF-8 is refused, though nothing changed", (t) => {
  const r = repo(t);
  const raw = (args, input) => execFileSync("git", args, { cwd: r.dir, input });
  const withBadName = (ref) => {
    const entry = Buffer.concat([Buffer.from(`100644 blob ${r.g("rev-parse", "main:other.md")}\tbad`), Buffer.from([0xff, 0])]);
    return raw(["mktree", "-z"], Buffer.concat([raw(["ls-tree", "-z", ref]), entry])).toString().trim();
  };
  const approved = r.g("commit-tree", withBadName(r.approved), "-p", r.approved, "-m", "bad name");
  r.onMain({ "app/b.ts": "y\n" });
  r.mergeMain();
  const head = r.g("commit-tree", withBadName("pr"), "-p", approved, "-p", r.sha("main"), "-m", "merge");
  refused(r, [approve(approved)], /not valid UTF-8/, head);
});

test("a PR that changes the gate's own files never carries over", (t) => {
  const r = repo(t, { ".github/workflows/x.yml": "on: push\n" });
  r.onMain({ "other.md": "y\n" });
  r.mergeMain();
  refused(r, [approve(r.approved)], /gate's own files/);
});

test("only a direct, unedited, complete owner comment counts", (t) => {
  const r = repo(t);
  r.onMain({ "other.md": "y\n" });
  r.mergeMain();
  const a = r.approved;
  const user = { id: OWNER_USER_ID, login: "owner", type: "User" };
  for (const c of [
    approve(a, { updated_at: "u" }),
    approve(a, { created_at: undefined, updated_at: undefined }),
    approve(a, { performed_via_github_app: { id: 1 } }),
    approve(a, { performed_via_github_app: undefined }),
    approve(a, { user: { ...user, id: 1 } }),
    approve(a, { user: { ...user, login: "agent" } }),
    approve(a, { user: { ...user, type: "Bot" } }),
    approve(a, { body: `owner-approve ${a.slice(0, 12)}` }),
    approve(a, { body: `owner-approve ${a} and later heads` }),
    approve(a, { body: `> owner-approve ${a}` }),
    approve(a, { body: `Owner-Approve ${a}` }),
  ]) refused(r, [c], /no earlier owner approval/);
  // The owner comes from main's list: the PR cannot name one.
  refused(r, [approve(a, { user: { ...user, login: "agent" } })], /no earlier/, undefined, { headList: { ...LIST, owner: "@agent" } });
  refused(r, [approve(a)], /no earlier/, undefined, { baseList: { paths: LIST.paths } });
  refused(r, null, /no earlier/);
});

test("missing objects, replaced objects and failing git fail closed", (t) => {
  const r = repo(t);
  r.onMain({ "other.md": "y\n" });
  r.mergeMain();
  refused(r, [approve("a".repeat(40))], /could not be proven/);
  refused(r, [approve(r.sha(`${r.approved}^{tree}`))], /not a commit/);
  refused(r, [approve(r.approved)], /could not be proven/, undefined, { base: "no-such-branch" });
  refused(r, [approve(r.approved)], /could not be proven/, undefined, {
    git: () => {
      throw new Error("git failed");
    },
  });
  // A replace ref that shows an own commit as a merge of main is not honoured.
  const merge = r.sha();
  const evil = r.commit({ "app/b.ts": "evil\n" });
  r.g("replace", evil, merge);
  refused(r, [approve(r.approved)], /not a plain merge/, evil);
});

test("an ambiguous merge base is refused", (t) => {
  const r = repo(t);
  // Main itself merged the PR branch back and forth: no single base on main.
  r.onMain({ "other.md": "y\n" });
  r.g("checkout", "-q", "main");
  r.g("merge", "-q", "--no-ff", "--no-edit", "pr");
  r.g("checkout", "-q", "pr");
  r.mergeMain();
  assert.equal(r.verdict([approve(r.approved)]).approved, false);
});

test("the decision is not used unless the exact-head rule failed, and never replaces the §1.14 section", () => {
  const carriedOver = { approved: true, commentId: 7, from: "b".repeat(40), reason: null };
  const decide = (extra) =>
    evaluateProtectedChange({
      changedFiles: [MIGRATION], baseList: LIST, headList: LIST, body: BODY, headSha: "a".repeat(40), comments: [], ...extra,
    });
  assert.equal(decide({}).pass, false);
  assert.equal(decide({ carriedOver }).pass, true);
  assert.equal(decide({ carriedOver, body: "" }).pass, false);
  for (const bad of [null, {}, { approved: false }, { approved: "true" }]) assert.equal(decide({ carriedOver: bad }).pass, false);
});
