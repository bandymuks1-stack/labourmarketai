/**
 * Guard — ARCHITECTURE PROTECTION (owner order 2026-12-05).
 *
 * OWNER_TARGET_ARCHITECTURE_V1 §1.14 P11: "A change to a protection mechanism
 * (CI gate, guard, hook, branch protection, waiver rule, this principle) is
 * itself owner-gated. Agents never grant themselves a waiver."
 *
 * Proves, against the LIVE files:
 *   (a) .github/CODEOWNERS lists exactly the mechanism-tier paths of
 *       .github/protected-paths.json, owned by the owner (principle-tier paths
 *       are enforced by the §1.14 body check, not by owner review), and every
 *       protected path really exists;
 *   (b) the gate detects a protected-path change and requires the filled
 *       "Foundational principles (§1.14)" PR section;
 *   (c) a waiver cannot be added or edited in the PR it waives, and the waiver
 *       file itself is a protected mechanism;
 *   (d) self-protection: the protection's own files stay mechanism-tier,
 *       dropping a path from the list or weakening the gate still needs the
 *       owner gate, and the workflow judges a PR with the BASE branch's gate;
 *   (e) only waivers already on the BASE branch count — one added or edited
 *       in the PR waives nothing, not even through the unrelated-PR branch;
 *   (f) the gate lists exact paths: a non-ASCII path under .github/ is caught,
 *       `**` crosses a newline and a path with a control character is refused;
 *   (g) the owner approves one exact head SHA by login (unedited comment
 *       `owner-approve <sha>`, or the owner's native APPROVED review whose
 *       commit is that head); any new head needs a new approval.
 *
 * This guard is itself a protected mechanism. STRENGTHENED, never disabled.
 */
import { describe, it, expect } from "vitest";
import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PRINCIPLE_IDS,
  PROTECTED_LIST_FILE,
  OWNER_APPROVE_COMMAND,
  OWNER_USER_ID,
  evaluateProtectedChange,
  matchesPattern,
  ownerApproval,
  ownerReviewApproval,
  parsePrinciplesSection,
  type PrIssueComment,
  type PrReview,
  type ProtectedList,
} from "../../../../.github/scripts/protected-paths.mjs";
import { WAIVER_FILE, evaluateFindings, waiversOnBase } from "../../../../.github/scripts/owner-waivers.mjs";

const here = resolve(fileURLToPath(import.meta.url), "..");
const repoRoot = resolve(here, "..", "..", "..", "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

const LIST = JSON.parse(read(PROTECTED_LIST_FILE)) as ProtectedList & { owner: string };

const FILLED_BODY = [
  "## What and why",
  "x",
  "## Foundational principles (§1.14)",
  "- [x] P3 Organizations, workspaces and projects do not split history",
  "- [ ] P4 Organization isolation never costs the person their history",
  "- (A) Did we break something that worked? No — the ledger tests pass unchanged.",
  "- (B) Did we make impossible something the architecture allowed? No, no path is narrowed.",
  "## Class",
  "GREEN",
].join("\n");

/** CODEOWNERS rule lines → { pattern, owners }. */
function codeownersRules() {
  return read(".github/CODEOWNERS")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const [pattern, ...owners] = l.split(/\s+/);
      return { pattern: pattern.replace(/^\//, ""), owners };
    });
}

/** Every file under `dir` (repo-relative), skipping dependency folders. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(join(repoRoot, rel))) {
      if (name === "node_modules" || name === ".next") continue;
      const child = rel ? `${rel}/${name}` : name;
      if (statSync(join(repoRoot, child)).isDirectory()) walk(child);
      else out.push(child);
    }
  };
  walk(dir);
  return out;
}

/** The fixed prefix of a pattern (up to the first wildcard), as a directory. */
const staticDir = (pattern: string) => {
  const cut = pattern.indexOf("*");
  return cut === -1 ? dirname(pattern) : pattern.slice(0, cut).replace(/\/[^/]*$/, "");
};

// ── (a) CODEOWNERS ↔ the one list ─────────────────────────────────────────

describe("(a) CODEOWNERS covers exactly the mechanism tier of the protected list", () => {
  it("the list names the owner login (the only one whose approval counts)", () => {
    expect(LIST.owner).toMatch(/^@[A-Za-z0-9-]+$/);
    expect(LIST).not.toHaveProperty("ownerGateLabel");
    expect(LIST.paths.length).toBeGreaterThan(0);
    for (const e of LIST.paths) expect(["principle", "mechanism"]).toContain(e.tier);
  });

  it("every mechanism-tier pattern has a CODEOWNERS rule owned by the owner", () => {
    const rules = codeownersRules();
    for (const e of LIST.paths.filter((p) => p.tier === "mechanism")) {
      const rule = rules.find((r) => r.pattern === e.pattern);
      expect(rule, `CODEOWNERS has no rule for ${e.pattern}`).toBeTruthy();
      expect(rule!.owners).toEqual([LIST.owner]);
    }
  });

  it("CODEOWNERS has no rule outside the mechanism tier (no drift either way)", () => {
    // Owner order 2026-12-08: Code Owner review must only hold owner-critical
    // PRs; principle-only and ordinary PRs never wait for the owner.
    const mechanism = new Set(LIST.paths.filter((e) => e.tier === "mechanism").map((e) => e.pattern));
    const rules = codeownersRules();
    for (const r of rules) expect(mechanism.has(r.pattern), r.pattern).toBe(true);
    expect(rules.map((r) => r.pattern).sort()).toEqual([...mechanism].sort());
    for (const e of LIST.paths.filter((p) => p.tier === "principle")) {
      expect(rules.some((r) => r.pattern === e.pattern), `principle path ${e.pattern} must not require the owner`).toBe(false);
    }
  });

  it("SQL and the architecture decisions are owner-only (mechanism tier)", () => {
    for (const p of ["supabase/migrations/**", "docs/OWNER_TARGET_ARCHITECTURE_V1.md", "docs/PLATFORM_DOCTRINE.md", "docs/DECISIONS/**"]) {
      expect(LIST.paths.find((e) => e.pattern === p)?.tier, p).toBe("mechanism");
    }
  });

  it("every protected pattern matches at least one real file", () => {
    for (const e of LIST.paths) {
      if (!e.pattern.includes("*")) {
        expect(existsSync(join(repoRoot, e.pattern)), e.pattern).toBe(true);
        continue;
      }
      const dir = staticDir(e.pattern);
      const files = e.pattern.includes("**")
        ? filesUnder(dir)
        : readdirSync(join(repoRoot, dir)).map((n) => `${dir}/${n}`);
      expect(files.some((f) => matchesPattern(f, e.pattern)), e.pattern).toBe(true);
    }
  });

  it("the owner's principle code named by the order is covered", () => {
    for (const f of [
      "docs/OWNER_TARGET_ARCHITECTURE_V1.md",
      "docs/PLATFORM_DOCTRINE.md",
      "docs/DECISIONS/0025-one-person-one-continuous-professional-history.md",
      "docs/AGENT_CHANGE_RULES.md",
      "CLAUDE.md",
      "AGENTS.md",
      "apps/web/lib/journal/professional-experience.ts",
      "apps/web/lib/journal/hours-ledger.ts",
      "apps/web/lib/skills/potential-skills.ts",
      "apps/web/lib/cv-export/cv-sections.ts",
      "apps/web/lib/config/roles.ts",
      "apps/web/lib/auth/active-role-core.ts",
      "apps/web/lib/product-gate/capability-register.ts",
      "supabase/migrations/20990101000000_example.sql",
      "apps/web/lib/guards/owner-target-architecture.test.ts",
      "apps/web/lib/guards/professional-experience-one-history.test.ts",
      "apps/web/lib/guards/capability-register.test.ts",
      "apps/web/lib/guards/product-graph-journeys.test.ts",
    ]) {
      expect(LIST.paths.some((e) => matchesPattern(f, e.pattern)), f).toBe(true);
    }
  });

  it("an unprotected file stays unprotected (the matcher is not a catch-all)", () => {
    for (const f of ["apps/web/components/app/x.tsx", "docs/program/COORDINATION_REGISTER.md", "README.md"]) {
      expect(LIST.paths.some((e) => matchesPattern(f, e.pattern)), f).toBe(false);
    }
  });
});

// ── (b) the gate requires the §1.14 section ───────────────────────────────

describe("(b) a protected-path change requires the Foundational principles section", () => {
  const run = (changedFiles: string[], body: string) =>
    evaluateProtectedChange({ changedFiles, baseList: LIST, headList: LIST, body });

  it("an unprotected change needs nothing", () => {
    const v = run(["apps/web/components/app/x.tsx"], "");
    expect(v.requiresSection).toBe(false);
    expect(v.pass).toBe(true);
  });

  it("a principle-tier change without the section is blocked", () => {
    const v = run(["apps/web/lib/journal/professional-experience.ts"], "## What and why\nfix");
    expect(v.requiresSection).toBe(true);
    expect(v.requiresOwnerApproval).toBe(false);
    expect(v.pass).toBe(false);
    expect(v.problems.join()).toMatch(/Foundational principles/);
  });

  it("the unfilled PR template does not pass (placeholders are not answers)", () => {
    const template = read(".github/pull_request_template.md");
    const s = parsePrinciplesSection(template);
    expect(s.present).toBe(true);
    expect(s.ticked).toEqual([]);
    expect(run(["supabase/migrations/20990101000000_x.sql"], template).pass).toBe(false);
  });

  it("the template lists P1-P11 and both review questions", () => {
    const template = read(".github/pull_request_template.md");
    for (const id of PRINCIPLE_IDS) expect(template).toMatch(new RegExp(`- \\[ \\] ${id} `));
    expect(template).toContain("(A) Did we break something that worked?");
    expect(template).toContain("(B) Did we make impossible something the architecture allowed?");
  });

  it("a ticked P-id without answers is blocked; with both answers it passes", () => {
    const noAnswers = "## Foundational principles (§1.14)\n- [x] P8\n- (A) Did we break something that worked?\n";
    expect(run(["apps/web/lib/journal/hours-ledger.ts"], noAnswers).pass).toBe(false);
    expect(run(["apps/web/lib/journal/hours-ledger.ts"], FILLED_BODY).pass).toBe(true);
  });

  it("answers without any ticked principle are blocked", () => {
    const body = FILLED_BODY.replace("- [x] P3", "- [ ] P3");
    expect(run(["docs/DECISIONS/0099-x.md"], body).pass).toBe(false);
  });

  it("a rename out of a protected path still counts (delete side is protected)", () => {
    const v = run(["apps/web/lib/journal/professional-experience.ts", "apps/web/lib/x.ts"], "");
    expect(v.hits.map((h) => h.file)).toContain("apps/web/lib/journal/professional-experience.ts");
  });
});

// ── (c) owner waivers cannot be self-granted ──────────────────────────────

describe("(c) a waiver cannot be added or edited in the PR it waives", () => {
  const finding = { code: "not_reflected_on_map", axiom: "A-01", what: "components/app/x.tsx" };
  const waiver = {
    id: "fixture-self-grant",
    axioms: ["A-01"],
    scope: "fixture",
    pullRequests: [5000],
    approvedHeadShas: [] as string[],
    files: ["components/app/x.tsx"],
    expectedFindings: [{ code: "not_reflected_on_map", file: "components/app/x.tsx" }],
    reason: "fixture",
    resolvedBy: "E.7",
    approvedAt: "2026-12-05",
    owner: "fixture owner ruling",
  };
  const ctx = (changedFiles: string[] | null) => ({
    pullRequest: 5000,
    headSha: null,
    today: "2026-12-06",
    changedFiles,
  });

  it("the waived PR passes when the waiver already sits on the base branch", () => {
    expect(evaluateFindings([finding], ctx(["apps/web/components/app/x.tsx"]), [waiver]).pass).toBe(true);
  });

  it("the same PR changing owner-waivers.mjs is rejected as self-granted", () => {
    const v = evaluateFindings([finding], ctx(["apps/web/components/app/x.tsx", WAIVER_FILE]), [waiver]);
    expect(v.pass).toBe(false);
    expect(v.blockingFindings[0].decision.rejection).toBe("self-granted");
  });

  it("unknown changed files are treated as touching the waiver file (cautious)", () => {
    expect(evaluateFindings([finding], ctx(null), [waiver]).pass).toBe(false);
  });

  it("the waiver file is a protected mechanism needing the owner's approval", () => {
    const v = evaluateProtectedChange({
      changedFiles: [WAIVER_FILE],
      baseList: LIST,
      headList: LIST,
      body: FILLED_BODY,
    });
    expect(v.requiresOwnerApproval).toBe(true);
    expect(v.pass).toBe(false);
  });
});

// ── (d) self-protection ───────────────────────────────────────────────────

describe("(d) the protection protects itself", () => {
  const SELF = [
    ".github/CODEOWNERS",
    PROTECTED_LIST_FILE,
    ".github/scripts/product-gate.mjs",
    ".github/scripts/protected-paths.mjs",
    WAIVER_FILE,
    ".github/scripts/migration-safety.mjs",
    ".github/pull_request_template.md",
    ".github/workflows/architecture-protection.yml",
    ".github/workflows/quality.yml",
    ".github/workflows/migration-safety.yml",
    ".github/workflows/deploy-vps.yml",
    ".github/workflows/architecture-status.yml",
    ".github/workflows/wip-executor.yml",
    "CLAUDE.md",
    "AGENTS.md",
    "docs/AGENT_CHANGE_RULES.md",
    "apps/web/lib/guards/architecture-protection.test.ts",
    "apps/web/lib/guards/scoped-owner-waiver.test.ts",
    "apps/web/lib/guards/product-gate.test.ts",
    // The waiver expiry runs through the ONE internal validity rule.
    "apps/web/lib/authority/internal-authority-validity.mjs",
    "apps/web/lib/authority/internal-authority-validity.d.mts",
    // Binding guards AGENTS.md / CLAUDE.md name.
    "apps/web/lib/guards/living-cv-potential-inference.test.ts",
    "apps/web/lib/guards/memory-architecture-0024.test.ts",
    "apps/web/lib/guards/public-claims-registry.test.ts",
    "apps/web/lib/guards/public-content-status-labels.test.ts",
    "apps/web/lib/guards/product-copy-forbidden-terms.test.ts",
  ];

  it("every protection file is mechanism-tier in the live list", () => {
    for (const f of SELF) {
      const tiers = LIST.paths.filter((e) => matchesPattern(f, e.pattern)).map((e) => e.tier);
      expect(tiers, f).toContain("mechanism");
    }
  });

  it("weakening the gate without the owner's approval is blocked, even with the section", () => {
    const v = evaluateProtectedChange({
      changedFiles: [".github/scripts/product-gate.mjs"],
      baseList: LIST,
      headList: LIST,
      body: FILLED_BODY,
      headSha: "a".repeat(40),
      comments: [],
    });
    expect(v.pass).toBe(false);
    expect(v.problems.join()).toMatch(/owner-approve/);
  });

  it("with the owner's approval AND the section it passes; the approval alone does not", () => {
    const changed = [".github/workflows/quality.yml"];
    const sha = "a".repeat(40);
    const comments = [{
      user: { id: OWNER_USER_ID, login: LIST.owner.slice(1), type: "User" },
      performed_via_github_app: null,
      body: `owner-approve ${sha}`,
      created_at: "t",
      updated_at: "t",
    }];
    const both = evaluateProtectedChange({ changedFiles: changed, baseList: LIST, headList: LIST, body: FILLED_BODY, headSha: sha, comments });
    expect(both.pass).toBe(true);
    const approvalOnly = evaluateProtectedChange({ changedFiles: changed, baseList: LIST, headList: LIST, body: "", headSha: sha, comments });
    expect(approvalOnly.pass).toBe(false);
  });

  it("removing a path from the list in the same PR does not unprotect it (base list binds)", () => {
    const weakened: ProtectedList = {
      ...LIST,
      paths: LIST.paths.filter((e) => e.pattern !== "supabase/migrations/**" && e.pattern !== ".github/**"),
    };
    const v = evaluateProtectedChange({
      changedFiles: [PROTECTED_LIST_FILE, "supabase/migrations/20990101000000_x.sql"],
      baseList: LIST,
      headList: weakened,
      body: "",
    });
    expect(v.hits.map((h) => h.file)).toEqual([PROTECTED_LIST_FILE, "supabase/migrations/20990101000000_x.sql"]);
    expect(v.requiresOwnerApproval).toBe(true);
    expect(v.pass).toBe(false);
  });

  it("downgrading a mechanism pattern to principle in the head list keeps it mechanism", () => {
    const downgraded: ProtectedList = {
      ...LIST,
      paths: LIST.paths.map((e) => (e.pattern === ".github/**" ? { ...e, tier: "principle" as const } : e)),
    };
    const v = evaluateProtectedChange({
      changedFiles: [".github/workflows/deploy-vps.yml"],
      baseList: LIST,
      headList: downgraded,
      body: FILLED_BODY,
    });
    expect(v.requiresOwnerApproval).toBe(true);
  });

  it("the gate is run from the BASE branch on every push and body change, and never executes PR code", () => {
    const wf = read(".github/workflows/architecture-protection.yml");
    expect(wf).toMatch(/pull_request_target:/);
    for (const t of ["opened", "synchronize", "reopened", "edited"]) expect(wf).toContain(t);
    expect(wf).toContain("ref: ${{ github.sha }}");
    expect(wf).toContain("BASE_SHA: ${{ github.sha }}");
    expect(wf).not.toContain("github.event.pull_request.base.sha");
    expect(wf).toContain("persist-credentials: false");
    expect(wf).toContain("node .github/scripts/product-gate.mjs --protected-paths");
    expect(wf).not.toMatch(/ref:\s*\$\{\{\s*github\.event\.pull_request\.head/);
    expect(wf).not.toMatch(/\b(pnpm|npm|yarn)\s+(install|i|ci|run|exec)\b/);
    expect(wf).not.toMatch(/secrets\./);
    // Read-only token, every scope read-only.
    const perms = /^permissions:\n((?:[ \t]+.*\n)+)/m.exec(wf)?.[1] ?? "";
    expect(perms).toMatch(/contents:\s*read/);
    for (const line of perms.trim().split("\n")) expect(line.trim(), line).toMatch(/^[a-z-]+:\s*read$/);
  });

  it("the run judges the event's exact head SHA and re-reads body + comments at run time", () => {
    const wf = read(".github/workflows/architecture-protection.yml");
    expect(wf).toContain("HEAD_REF: ${{ github.event.pull_request.head.sha }}");
    expect(wf).toContain("EVENT_HEAD_SHA: ${{ github.event.pull_request.head.sha }}");
    // The event's frozen copies of the body and labels are never used.
    expect(wf).not.toContain("github.event.pull_request.body");
    expect(wf).not.toContain("github.event.pull_request.labels");
    expect(wf).toMatch(/gh api "repos\/\$\{REPO\}\/pulls\/\$\{PR_NUMBER\}"/);
    expect(wf).toMatch(/issues\/\$\{PR_NUMBER\}\/comments/);
    expect(wf).toContain("PR_JSON_FILE:");
    expect(wf).toContain("PR_COMMENTS_FILE:");
    // The owner's native review is the other approval path: read at run time
    // and mandatory in Actions (unreadable fails closed).
    expect(wf).toMatch(/pulls\/\$\{PR_NUMBER\}\/reviews/);
    expect(wf).toContain("PR_REVIEWS_FILE:");
    // The push-time heuristics are gone: the SHA is the binding.
    expect(wf).not.toMatch(/HEAD_FIRST_RUN_AT|HEAD_COMMIT_DATE|actions\/runs/);
    expect(wf).toContain("owner-approve <full 40-character head sha>");
    const gate = read(".github/scripts/product-gate.mjs");
    expect(gate).toContain('process.env.GITHUB_ACTIONS === "true"');
    expect(gate).toContain('"rev-parse", "--verify"');
    expect(gate).toContain("headSha,\n    comments,\n    reviews,");
    expect(gate).toContain('readFileSync(process.env.PR_REVIEWS_FILE || "", "utf8")');
    expect(gate).toContain('throw new Error("PR_REVIEWS_FILE is not a JSON array")');
  });

  it("reviews join the evidence hash in both the verifier and the status writer", () => {
    const verify = read(".github/workflows/architecture-protection.yml");
    const publish = read(".github/workflows/architecture-status.yml");
    const reviewProjection = (source: string) =>
      source.match(/reviews\?per_page=100"[\s\\]*--jq '(\.\[\] \| \{id, user: [^']+)'/)?.[1];
    const fields = reviewProjection(verify);
    expect(fields).toContain("id: .user.id, login: .user.login, type: .user.type");
    expect(fields).toContain("state, commit_id");
    expect(reviewProjection(publish)).toBe(fields);
    expect(verify).toContain(`jq -cS -s '[.[0].body, .[1], .[2]]' "$RUNNER_TEMP/pr.json" "$RUNNER_TEMP/pr-comments.json" "$RUNNER_TEMP/pr-reviews.json"`);
    expect(publish).toContain(`jq -cS -s '[.[0].body, .[1], .[2]]'`);
  });

  it("isolates status writes and requires the same evidence in the current run attempt", () => {
    const gate = read(".github/workflows/architecture-protection.yml");
    const writer = read(".github/workflows/architecture-status.yml");
    const verifier = gate.split("\n  architecture-protection:\n")[1]?.split("\n  publish-head-status:\n")[0];
    expect(verifier).toBeTruthy();
    expect(verifier).not.toContain("statuses: write");
    expect(gate).toMatch(/branches: \[main\]/);
    expect(gate).toContain("needs: [pending-head-status, architecture-protection]");
    expect(gate).toContain("needs.architecture-protection.result == 'success'");
    expect(writer).not.toMatch(/^[ \t]*(?:- )?uses:/m);
    expect(writer).not.toContain("secrets.");
    expect(writer).not.toMatch(/\bgit (?:fetch|checkout)\b/);
    expect(writer).toContain("statuses: write");
    expect(writer).not.toMatch(/(contents|issues|pull-requests): write/);
    expect(writer).toContain(".head.sha == $head and .base.ref == $ref");
    expect(writer).toContain(".head.repo.full_name == $repo and .base.repo.full_name == $repo");
    expect(writer).not.toContain(".base.sha");
    // The default branch can advance between the original approval and its
    // revocation. Only a new success depends on an up-to-date trusted checkout.
    const final = writer.split("            final)")[1]?.split("            revoke)")[0];
    expect(final).toContain('live_base=$(gh api "repos/$repo/git/ref/heads/$default_branch"');
    expect(writer.match(/git\/ref\/heads/g)).toHaveLength(1);
    expect(writer).toContain('[[ "$VERIFIED_ATTEMPT" == "$GITHUB_RUN_ATTEMPT"');
    expect(final).toContain('[[ "$live_base" == "$GITHUB_SHA" && "$snapshot" == "$EVIDENCE" && "$same_head" == 1 ]]');
    expect(writer).toContain('gh api --method POST "repos/$repo/statuses/$head_sha"');
    expect(writer).toContain("context=architecture-protection/head");
  });

  it("the WIP executor is inert until configured, serialized, and writes only through the App token", () => {
    const wf = read(".github/workflows/wip-executor.yml");
    const triggers = /^on:\n((?:[ \t]+.*\n)+)/m.exec(wf)?.[1] ?? "";
    expect(triggers.split("\n").filter((l) => /^  [a-z_]+:/.test(l)).map((l) => l.trim())).toEqual(["workflow_dispatch:"]);
    expect(wf).toContain("environment: wip-executor");
    expect(wf).toMatch(/concurrency:\n\s+group: wip-register-writer\n\s+cancel-in-progress: false/);
    const perms = /^permissions:\n((?:[ \t]+.*\n)+)/m.exec(wf)?.[1] ?? "";
    expect(perms.trim().split("\n").map((l) => l.trim()).sort()).toEqual(["contents: read", "issues: read", "pull-requests: read"]);
    expect(wf).toContain("GH_TOKEN: ${{ github.token }}");
    expect(wf).toContain("WIP_WRITE_TOKEN: ${{ steps.app-token.outputs.token }}");
    expect(wf.match(/^ +permission-[\w-]+: .+$/gm)?.map((l) => l.trim())).toEqual(["permission-issues: write"]);
    expect(wf).toMatch(/uses: actions\/create-github-app-token@[0-9a-f]{40} #/);
    for (const u of wf.match(/uses: \S+/g) ?? []) expect(u, u).toMatch(/@[0-9a-f]{40}$/);
    expect(wf).toContain("vars.WIP_EXECUTOR_APP_ID");
    expect(wf).toContain("secrets.WIP_EXECUTOR_APP_KEY");
    expect(wf).toContain("secrets.WIP_REGISTER_SIGNING_KEY");
    expect(wf).toContain("persist-credentials: false");
    expect(wf).toContain("if: github.ref == 'refs/heads/main'");
    // Inputs reach the script through env only, never interpolated into a shell line.
    for (const line of wf.split("\n").filter((l) => l.includes("${{ inputs."))) {
      expect(line, line).toMatch(/^\s+INPUT_[A-Z_]+: \$\{\{ inputs\.[a-z_]+ \}\}$/);
    }
    expect(wf).toContain("options: [reserve, activate, pause, finish, transfer, bind, bootstrap]");
    expect(wf).toContain("INPUT_TO_SESSION: ${{ inputs.to_session }}");
    expect(wf).toContain("INPUT_BINDING: ${{ inputs.binding }}");
    // The executor stays disabled in the live list until an owner-approved
    // change enables it with the App's own register comment and a separate
    // dispatcher identity: no comment id, no dispatcher, explicitly disabled.
    const executorEntry = (LIST as { wipExecutor?: { enabled?: unknown; dispatchers?: unknown } }).wipExecutor;
    expect(executorEntry?.enabled).toBe(false);
    expect(executorEntry).not.toHaveProperty("commentId");
    expect(executorEntry?.dispatchers).toEqual([]);
    const script = read(".github/scripts/wip-executor.mjs");
    expect(script).toContain('from "./work-in-progress.mjs"');
    expect(script).toContain("dispatchSession(config, dispatch.event, dispatch.env)");
    expect(script).toContain("evaluateOpeningBinding({ snapshot, pull, opening })");
    expect(script).toContain("transferDestination: destination.session");
    expect(script).toContain("evaluateClaimTransition({ snapshot, request, actor: { session } })");
    // It edits the one configured comment. Its only POST is the one-time
    // bootstrap: exactly one literal, the #3265 comments endpoint, used once.
    expect(script.match(/"POST"/g)).toHaveLength(1);
    expect(script).toContain('export const BOOTSTRAP_POST = Object.freeze(["api", "--method", "POST", "repos/bandymuks1-stack/labourmarketai/issues/3265/comments", "--input", "-"]);');
    expect(script.match(/BOOTSTRAP_POST/g)).toHaveLength(5);
    expect(script).toContain("gh([...BOOTSTRAP_POST], JSON.stringify({ body: BOOTSTRAP_PENDING }))");
    expect(script).toContain('executorConfig(list, { bootstrap: true })');
    const res = spawnSync(process.execPath, ["--test", ".github/scripts/wip-executor.test.mjs"], { cwd: repoRoot, encoding: "utf8" });
    expect(res.status, res.stdout + res.stderr).toBe(0);
  });

  it("the gate entry wires the protected-paths mode and its self-tests", () => {
    const gate = read(".github/scripts/product-gate.mjs");
    expect(gate).toContain('process.argv.includes("--protected-paths")');
    expect(gate).toContain("readListAt(base)");
    expect(gate).toContain('"--no-renames"');
    for (const c of [
      "protected_glob_deep",
      "protected_glob_newline",
      "protected_control_char_refused",
      "principles_section_filled",
      "mechanism_needs_owner_gate",
      "owner_approve_exact_sha",
      "owner_approve_other_sha_refused",
      "owner_approve_other_login_refused",
      "owner_approve_edited_refused",
      "owner_review_approved_on_head",
      "owner_review_old_commit_refused",
      "owner_review_not_approved_refused",
      "owner_review_changes_after_approval_refused",
      "owner_review_bot_type_refused",
      "owner_review_other_id_refused",
      "owner_comment_path_still_valid_with_reviews",
      "owner_review_unlocks_mechanism_gate",
    ]) {
      expect(gate).toContain(`["${c}"`);
    }
  });
});

// ── (e) only base-branch waivers count ────────────────────────────────────

describe("(e) a waiver counts only if it already exists on the base branch", () => {
  const finding = { code: "not_reflected_on_map", axiom: "A-01", what: "components/app/old.tsx" };
  // Names ANOTHER PR and a file this PR never touches: the unrelated-PR branch.
  const smuggled = {
    id: "fixture-smuggled",
    axioms: ["A-01"],
    scope: "fixture",
    pullRequests: [9999],
    approvedHeadShas: [] as string[],
    files: ["components/app/old.tsx"],
    expectedFindings: [{ code: "not_reflected_on_map", file: "components/app/old.tsx" }],
    reason: "fixture",
    resolvedBy: "E.7",
    approvedAt: "2026-12-05",
    owner: "fixture owner ruling",
  };
  const ctx = { pullRequest: 5000, headSha: null, today: "2026-12-06", changedFiles: ["apps/web/components/app/new.tsx"] };

  it("without the base filter the unrelated-PR branch would excuse it (the hole)", () => {
    expect(evaluateFindings([finding], ctx, [smuggled]).pass).toBe(true);
  });

  it("a waiver added in the PR is ignored: base has none", () => {
    expect(evaluateFindings([finding], ctx, waiversOnBase([smuggled], [])).pass).toBe(false);
  });

  it("a waiver edited in the PR is ignored: the base record differs", () => {
    const onBase = { ...smuggled, files: ["components/app/other.tsx"] };
    expect(waiversOnBase([smuggled], [onBase])).toEqual([]);
  });

  it("the same record on the base still counts (key order is irrelevant)", () => {
    const reordered = Object.fromEntries(Object.entries(smuggled).reverse()) as typeof smuggled;
    expect(waiversOnBase([smuggled], [reordered])).toEqual([smuggled]);
    expect(evaluateFindings([finding], ctx, waiversOnBase([smuggled], [reordered])).pass).toBe(true);
  });

  it("an unreadable base list yields no waivers (fail closed)", () => {
    expect(waiversOnBase([smuggled], null)).toEqual([]);
  });

  it("the gate filters the live list through the base copy", () => {
    const gate = read(".github/scripts/product-gate.mjs");
    expect(gate).toContain("waiversOnBase(SCOPED_OWNER_WAIVERS, await loadBaseWaivers(base))");
    expect(gate).toMatch(/evaluateFindings\([\s\S]*?waiverCtx,\s*effectiveWaivers,?\s*\)/);
  });
});

// ── (f) exact paths: non-ASCII ────────────────────────────────────────────

describe("(f) the gate sees a non-ASCII protected path exactly", () => {
  it("a .github/ file with a non-ASCII name blocks without the owner gate", () => {
    const dir = mkdtempSync(join(tmpdir(), "lm-protected-paths-"));
    try {
      const g = (...args: string[]) =>
        execFileSync("git", ["-c", "core.quotepath=true", ...args], { cwd: dir, encoding: "utf8" });
      g("init", "-q", "-b", "main");
      g("config", "user.email", "fixture@example.invalid");
      g("config", "user.name", "fixture");
      g("config", "core.quotepath", "true");
      g("config", "core.autocrlf", "false");
      mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
      writeFileSync(join(dir, PROTECTED_LIST_FILE), JSON.stringify(LIST));
      g("add", "-A");
      g("commit", "-q", "-m", "base");
      g("checkout", "-q", "-b", "pr");
      const name = ".github/workflows/ąžuolas-šaka.yml";
      writeFileSync(join(dir, name), "name: x\n");
      g("add", "-A");
      g("commit", "-q", "-m", "head");
      // Without core.quotepath=off git would print "\304\205..." in quotes.
      expect(g("diff", "--name-only", "main...pr")).toContain('"');

      const res = spawnSync("node", [join(repoRoot, ".github/scripts/product-gate.mjs"), "--protected-paths"], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, GITHUB_ACTIONS: "", PR_NUMBER: "1", BASE_SHA: "main", HEAD_REF: "pr", PR_BODY: FILLED_BODY, PR_COMMENTS: "[]" },
      });
      expect(res.stdout).toContain(name);
      expect(res.stdout).toMatch(/1 protected/);
      expect(res.status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("'**' crosses a newline, and a changed path with a control character is refused outright", () => {
    expect(matchesPattern(".github/a\nb.yml", ".github/**")).toBe(true);
    expect(matchesPattern("docs/DECISIONS/x\ny.md", "docs/DECISIONS/**")).toBe(true);
    for (const bad of ["notes/a\nb.md", "notes/a\tb.md", "notes/a\u0000b", "notes/a\u007fb"]) {
      const v = evaluateProtectedChange({ changedFiles: [bad], baseList: LIST, headList: LIST, body: FILLED_BODY });
      expect(v.unsafePaths, JSON.stringify(bad)).toEqual([bad]);
      expect(v.pass).toBe(false);
      expect(v.problems.join()).toMatch(/control character/);
    }
  });

  it("the gate refuses a real commit whose path contains a newline (fail closed)", () => {
    const dir = mkdtempSync(join(tmpdir(), "lm-protected-paths-nl-"));
    try {
      const g = (args: string[], input?: string) =>
        execFileSync("git", args, { cwd: dir, encoding: "utf8", input });
      g(["init", "-q", "-b", "main"]);
      g(["config", "user.email", "fixture@example.invalid"]);
      g(["config", "user.name", "fixture"]);
      mkdirSync(join(dir, ".github"), { recursive: true });
      writeFileSync(join(dir, PROTECTED_LIST_FILE), JSON.stringify(LIST));
      g(["add", "-A"]);
      g(["commit", "-q", "-m", "base"]);
      g(["checkout", "-q", "-b", "pr"]);
      // The file system may not allow the name; the index does (Git for
      // Windows refuses it under core.protectNTFS, Linux CI accepts it as is).
      const blob = g(["hash-object", "-w", "--stdin"], "x\n").trim();
      g(["-c", "core.protectNTFS=false", "update-index", "--add", "--cacheinfo", `100644,${blob},notes/a\nb.md`]);
      g(["commit", "-q", "-m", "head"]);

      const res = spawnSync("node", [join(repoRoot, ".github/scripts/product-gate.mjs"), "--protected-paths"], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, GITHUB_ACTIONS: "", PR_NUMBER: "1", BASE_SHA: "main", HEAD_REF: "pr", PR_BODY: "", PR_COMMENTS: "[]" },
      });
      expect(res.stdout).toMatch(/control character/);
      expect(res.status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── (g) owner approval binds to the head SHA and the owner login ──────────

describe("(g) the owner approves one exact head SHA, by login, with an unedited comment", () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const NEXT = "89abcdef0123456789abcdef0123456789abcdef";
  const OWNER = LIST.owner.replace(/^@/, "");
  const at = "2026-12-05T12:00:00Z";
  const comment = (body: string, login = OWNER, updated = at): PrIssueComment => ({
    id: 1,
    user: { id: OWNER_USER_ID, login, type: "User" },
    performed_via_github_app: null,
    body,
    created_at: at,
    updated_at: updated,
  });
  const mechanismChange = (headSha: string, comments: PrIssueComment[], body = FILLED_BODY) =>
    evaluateProtectedChange({
      changedFiles: [".github/workflows/quality.yml"],
      baseList: LIST,
      headList: LIST,
      body,
      headSha,
      comments,
    });

  it("the owner's unedited `owner-approve <head sha>` comment approves that head", () => {
    expect(OWNER_APPROVE_COMMAND).toBe("owner-approve");
    const v = mechanismChange(SHA, [comment(`owner-approve ${SHA}`)]);
    expect(v.requiresOwnerApproval).toBe(true);
    expect(v.ownerApproved).toBe(true);
    expect(v.pass).toBe(true);
    // Login comparison is case-insensitive; surrounding whitespace is ignored.
    expect(mechanismChange(SHA, [comment(`  owner-approve ${SHA.toUpperCase()}\n`, OWNER.toUpperCase())]).pass).toBe(true);
  });

  it("requires a direct User comment from the pinned account including explicit provenance", () => {
    expect(OWNER_USER_ID).toBe(265228753);
    const direct = comment(`owner-approve ${SHA}`);
    const user = { id: OWNER_USER_ID, login: OWNER, type: "User" };
    const invalid: PrIssueComment[] = [
      { ...direct, user: { ...user, type: "Bot" } },
      { ...direct, user: { ...user, id: 1 } },
      { ...direct, user: { login: OWNER, type: "User" } },
      { ...direct, user: { login: OWNER, id: OWNER_USER_ID } },
      { ...direct, performed_via_github_app: { id: 123 } },
      { ...direct, performed_via_github_app: true },
      { user, body: direct.body, created_at: at, updated_at: at },
    ];
    for (const candidate of invalid) expect(mechanismChange(SHA, [candidate]).pass).toBe(false);
    expect(evaluateProtectedChange({
      changedFiles: [PROTECTED_LIST_FILE],
      baseList: null, headList: LIST, body: FILLED_BODY, headSha: SHA, comments: [direct],
    }).pass).toBe(false);
  });

  it("preserves identity evidence across verification and final publication, even for missing App metadata", () => {
    const verify = read(".github/workflows/architecture-protection.yml");
    const publish = read(".github/workflows/architecture-status.yml");
    const projection = (source: string) => source.match(/--jq '(\.\[\] \| \{id, user: [^']+)'/)?.[1];
    const fields = projection(verify);
    expect(fields).toContain("id: .user.id, login: .user.login, type: .user.type");
    expect(fields).toContain('if has("performed_via_github_app") and .performed_via_github_app == null then null else true end');
    expect(projection(publish)).toBe(fields);
    expect(verify).toContain(`github.event.comment.user.id == ${OWNER_USER_ID}`);
    expect(publish).toContain(`.comment.user.type == "User" and .comment.user.id == ${OWNER_USER_ID}`);
    expect(publish).toContain(".comment.user.id == .repository.owner.id");
    expect(publish).toContain(".comment.user.login == .repository.owner.login");
  });

  it("an owner-comment edit whose earlier text GitHub did not send revokes the status (fail closed)", () => {
    const publish = read(".github/workflows/architecture-status.yml");
    // Without `.changes.body.from` the edit cannot be proven harmless; only a
    // proven non-approval edit may skip revocation.
    expect(publish).toContain('(.action == "edited" and ((.changes.body.from | type) != "string")) or');
    expect(publish).toMatch(/\(\[\.comment\.body, \.changes\.body\.from\] \|\s+any\(\.\[\] \| strings; test\("\^\[\[:space:\]\]\*owner-\(approve\|wip-incident\)\[\[:space:\]\]"\)\)\)/);
  });

  it("the approval does not replace the Foundational principles section", () => {
    expect(mechanismChange(SHA, [comment(`owner-approve ${SHA}`)], "").pass).toBe(false);
  });

  it("any new head — a push or a fast-forward to an already-CI'd descendant — needs a new approval", () => {
    const v = mechanismChange(NEXT, [comment(`owner-approve ${SHA}`)]);
    expect(v.ownerApproved).toBe(false);
    expect(v.pass).toBe(false);
    expect(v.problems.join()).toMatch(/not the current head/);
    expect(mechanismChange(NEXT, [comment(`owner-approve ${SHA}`), comment(`owner-approve ${NEXT}`)]).pass).toBe(true);
  });

  it("someone other than the owner login approves nothing", () => {
    expect(mechanismChange(SHA, [comment(`owner-approve ${SHA}`, "someone-else")]).pass).toBe(false);
    expect(mechanismChange(SHA, [comment(`owner-approve ${SHA}`, `${OWNER}-bot`)]).pass).toBe(false);
  });

  it("an edited comment never counts, even when it now names the head", () => {
    const v = mechanismChange(SHA, [comment(`owner-approve ${SHA}`, OWNER, "2026-12-05T12:05:00Z")]);
    expect(v.pass).toBe(false);
    expect(v.problems.join()).toMatch(/edited/);
  });

  it("a short SHA, extra text or a quoted command is not an approval", () => {
    for (const body of [
      `owner-approve ${SHA.slice(0, 12)}`,
      `owner-approve ${SHA} and the next one`,
      `> owner-approve ${SHA}`,
      `LGTM owner-approve ${SHA}`,
    ]) {
      expect(mechanismChange(SHA, [comment(body)]).pass, body).toBe(false);
    }
  });

  it("a label approves nothing any more; no comments or no head SHA fails closed", () => {
    expect(mechanismChange(SHA, []).pass).toBe(false);
    expect(mechanismChange("", [comment(`owner-approve ${SHA}`)]).pass).toBe(false);
    expect(ownerApproval({ owner: "", headSha: SHA, comments: [comment(`owner-approve ${SHA}`)] }).approved).toBe(false);
    expect(
      evaluateProtectedChange({ changedFiles: [".github/workflows/quality.yml"], baseList: LIST, headList: LIST, body: FILLED_BODY }).pass,
    ).toBe(false);
  });

  it("the owner login comes from the BASE list: a PR cannot name itself the owner", () => {
    const hijacked: ProtectedList = { ...LIST, owner: "@agent-account" };
    const v = evaluateProtectedChange({
      changedFiles: [PROTECTED_LIST_FILE],
      baseList: LIST,
      headList: hijacked,
      body: FILLED_BODY,
      headSha: SHA,
      comments: [comment(`owner-approve ${SHA}`, "agent-account")],
    });
    expect(v.pass).toBe(false);
  });

  // Owner order 2026-12-08: the owner's native review is an alternative path
  // with the same SHA binding; the comment path stays valid.
  const review = (state: string, commit = SHA, extra: Partial<PrReview> = {}): PrReview => ({
    id: 7,
    user: { id: OWNER_USER_ID, login: OWNER, type: "User" },
    state,
    commit_id: commit,
    submitted_at: at,
    ...extra,
  });
  const reviewedChange = (headSha: string, reviews: PrReview[], comments: PrIssueComment[] = [], body = FILLED_BODY) =>
    evaluateProtectedChange({
      changedFiles: [".github/workflows/quality.yml"],
      baseList: LIST,
      headList: LIST,
      body,
      headSha,
      comments,
      reviews,
    });

  it("the owner's APPROVED review of the exact head approves it (no comment needed)", () => {
    const v = reviewedChange(SHA, [review("APPROVED")]);
    expect(v.ownerApproved).toBe(true);
    expect(v.pass).toBe(true);
    expect(ownerReviewApproval({ owner: LIST.owner, headSha: SHA, reviews: [review("APPROVED")] }).reviewId).toBe(7);
  });

  it("a newer commit invalidates the review exactly as it invalidates the comment", () => {
    const v = reviewedChange(NEXT, [review("APPROVED")], [comment(`owner-approve ${SHA}`)]);
    expect(v.pass).toBe(false);
    expect(v.problems.join()).toMatch(/not the current head/);
    expect(ownerReviewApproval({ owner: LIST.owner, headSha: NEXT, reviews: [review("APPROVED")] }).olderCommit).toBe(true);
  });

  it("only the owner's LATEST decisive review counts; COMMENTED decides nothing", () => {
    expect(reviewedChange(SHA, [review("APPROVED"), review("CHANGES_REQUESTED")]).pass).toBe(false);
    expect(reviewedChange(SHA, [review("APPROVED"), review("DISMISSED")]).pass).toBe(false);
    expect(reviewedChange(SHA, [review("APPROVED"), review("COMMENTED")]).pass).toBe(true);
    expect(reviewedChange(SHA, [review("CHANGES_REQUESTED"), review("APPROVED")]).pass).toBe(true);
    for (const state of ["COMMENTED", "CHANGES_REQUESTED", "DISMISSED", "PENDING"]) {
      expect(reviewedChange(SHA, [review(state)]).pass, state).toBe(false);
    }
  });

  it("a review by anyone but the pinned owner identity approves nothing", () => {
    const user = { id: OWNER_USER_ID, login: OWNER, type: "User" };
    for (const u of [
      { ...user, type: "Bot" },
      { ...user, id: 1 },
      { ...user, login: "someone-else" },
      { login: OWNER, type: "User" },
    ]) {
      expect(reviewedChange(SHA, [review("APPROVED", SHA, { user: u })]).pass, JSON.stringify(u)).toBe(false);
    }
    expect(reviewedChange(SHA, [review("APPROVED", SHA, { commit_id: null })]).pass).toBe(false);
  });

  it("the review never replaces the §1.14 section, and the comment path stays valid", () => {
    expect(reviewedChange(SHA, [review("APPROVED")], [], "").pass).toBe(false);
    expect(reviewedChange(SHA, [review("CHANGES_REQUESTED")], [comment(`owner-approve ${SHA}`)]).pass).toBe(true);
  });
});
