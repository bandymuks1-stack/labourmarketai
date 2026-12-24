/**
 * Guard — ARCHITECTURE PROTECTION (owner order 2026-12-05).
 *
 * OWNER_TARGET_ARCHITECTURE_V1 §1.14 P11: "A change to a protection mechanism
 * (CI gate, guard, hook, branch protection, waiver rule, this principle) is
 * itself owner-gated. Agents never grant themselves a waiver."
 *
 * Proves, against the LIVE files:
 *   (a) .github/CODEOWNERS and .github/protected-paths.json are the same list,
 *       owned by the owner, and every protected path really exists;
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
 *       `owner-approve <sha>` with no App provenance); any new head needs a
 *       new approval, and a GitHub review never approves;
 *   (h) a PR that removes, disables or limits an existing function states the
 *       functional state before and after; PRs opened before the rule reached
 *       the base branch are not blocked (§1.15.3).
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
  CAPABILITY_REGISTER_FILE,
  FUNCTIONAL_STATE_RULE,
  PLAN_CATALOGUE_FILE,
  evaluateProtectedChange,
  functionalStateBinds,
  functionalStateProblems,
  functionalStateSignals,
  matchesPattern,
  ownerApproval,
  parsePrinciplesSection,
  type PrIssueComment,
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

describe("(a) CODEOWNERS covers exactly the protected list", () => {
  it("the list names the owner login (the only one whose approval counts)", () => {
    expect(LIST.owner).toMatch(/^@[A-Za-z0-9-]+$/);
    expect(LIST).not.toHaveProperty("ownerGateLabel");
    expect(LIST.paths.length).toBeGreaterThan(0);
    for (const e of LIST.paths) expect(["principle", "mechanism"]).toContain(e.tier);
  });

  it("every protected pattern has a CODEOWNERS rule owned by the owner", () => {
    const rules = codeownersRules();
    for (const e of LIST.paths) {
      const rule = rules.find((r) => r.pattern === e.pattern);
      expect(rule, `CODEOWNERS has no rule for ${e.pattern}`).toBeTruthy();
      expect(rule!.owners).toEqual([LIST.owner]);
    }
  });

  it("CODEOWNERS has no rule the list does not know (no drift either way)", () => {
    const listed = new Set(LIST.paths.map((e) => e.pattern));
    for (const r of codeownersRules()) expect(listed.has(r.pattern), r.pattern).toBe(true);
  });

  it("auth, roles, access rights and the foundational architecture stay owner-reviewed (owner 2026-12-09)", () => {
    const rules = codeownersRules().map((r) => r.pattern);
    for (const p of [
      "apps/web/lib/product-gate/**",
      "apps/web/lib/auth/active-role-core*",
      "apps/web/lib/config/roles.ts",
      "apps/web/lib/cv-export/**",
      "apps/web/lib/skills/potential-skills*",
      "apps/web/lib/journal/hours-ledger*",
      "apps/web/lib/journal/professional-experience*",
    ]) {
      expect(LIST.paths.some((e) => e.pattern === p), p).toBe(true);
      expect(rules, p).toContain(p);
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
    // A GitHub review is never an approval, so the gate never reads reviews.
    expect(wf).not.toMatch(/\/reviews/);
    expect(wf).not.toContain("PR_REVIEWS");
    // The push-time heuristics are gone: the SHA is the binding.
    expect(wf).not.toMatch(/HEAD_FIRST_RUN_AT|HEAD_COMMIT_DATE|actions\/runs/);
    expect(wf).toContain("owner-approve <full 40-character head sha>");
    const gate = read(".github/scripts/product-gate.mjs");
    expect(gate).toContain('process.env.GITHUB_ACTIONS === "true"');
    expect(gate).toContain('"rev-parse", "--verify"');
    expect(gate).toContain("headSha,\n    comments,\n  });");
    expect(gate).not.toContain("PR_REVIEWS");
  });

  it("neither the verifier nor the status writer reads reviews into the evidence", () => {
    const verify = read(".github/workflows/architecture-protection.yml");
    const publish = read(".github/workflows/architecture-status.yml");
    for (const source of [verify, publish]) expect(source).not.toMatch(/\/reviews\?per_page/);
    expect(verify).toContain(`jq -cS -s '[.[0].body, .[1]]' "$RUNNER_TEMP/pr.json" "$RUNNER_TEMP/pr-comments.json"`);
    expect(publish).toContain(`jq -cS -s '[.[0].body, .[1]]'`);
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
    // Enabled state (owner-approved change, 2026-12-19): both gates read the
    // one signed comment the register App posted at the one-time bootstrap;
    // the bootstrap flag is gone, and each agent dispatches through its own
    // separate identity.
    const executorEntry = (LIST as {
      wipExecutor?: {
        enabled?: unknown;
        commentId?: unknown;
        botId?: number;
        dispatchers?: { id: number; login: string; type: string; session: string; canTransfer?: boolean }[];
      };
    }).wipExecutor;
    expect(executorEntry?.enabled).toBe(true);
    expect(executorEntry).not.toHaveProperty("bootstrap");
    expect(executorEntry?.commentId).toBe(7873288875);
    // Never the owner's legacy register comment.
    expect(executorEntry?.commentId).not.toBe(7458677244);
    const dispatchers = executorEntry?.dispatchers ?? [];
    expect(dispatchers.map((d) => d.login)).toEqual(["labourmarketai-codex[bot]", "labourmarketai-claude[bot]"]);
    expect(dispatchers.every((d) => d.type === "Bot")).toBe(true);
    // Never the owner's account, never the register App itself.
    expect(dispatchers.some((d) => d.id === 265228753 || d.id === executorEntry?.botId)).toBe(false);
    expect(new Set(dispatchers.map((d) => d.id)).size).toBe(2);
    expect(new Set(dispatchers.map((d) => d.session)).size).toBe(2);
    expect(dispatchers.filter((d) => d.canTransfer === true).map((d) => d.login)).toEqual(["labourmarketai-claude[bot]"]);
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
      "owner_review_never_approves",
      "owner_approve_app_provenance_refused",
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

  // A GitHub review is never owner approval: reviews carry no App provenance,
  // so an App holding the owner's user token could submit one (review of #3801).
  it("a review is not approval, whatever its state, identity or commit", () => {
    const review = { id: 7, user: { id: OWNER_USER_ID, login: OWNER, type: "User" },
      state: "APPROVED", commit_id: SHA, submitted_at: at };
    const input = {
      changedFiles: [".github/workflows/quality.yml"], baseList: LIST, headList: LIST,
      body: FILLED_BODY, headSha: SHA, comments: [] as PrIssueComment[], reviews: [review],
    };
    const v = evaluateProtectedChange(input as Parameters<typeof evaluateProtectedChange>[0]);
    expect(v.ownerApproved).toBe(false);
    expect(v.pass).toBe(false);
    expect(v.problems.join()).toMatch(/no "owner-approve [0-9a-f]{40}" comment/);
    expect(ownerApproval({ owner: LIST.owner, headSha: SHA, comments: [], reviews: [review] } as Parameters<typeof ownerApproval>[0]).approved).toBe(false);
    // The comment path is unchanged.
    expect(evaluateProtectedChange({ ...input, comments: [comment(`owner-approve ${SHA}`)] } as Parameters<typeof evaluateProtectedChange>[0]).pass).toBe(true);
  });
});

// ── (h) functional state, owner directive 2026-12-10 (§1.15.3) ─────────────

describe("(h) removing, disabling or limiting a function needs the functional state", () => {
  const STATE = (before: string, after: string, limit: string) =>
    `## Functional state (§1.15.3)\n\n- Before: ${before}\n- After: ${after}\n- Temporary limit: ${limit}\n\n## Class\nGREEN\n`;
  const OK = STATE("visitors open the page /x", "the page moved to /y, /x redirects", "none");
  const page = "apps/web/app/[locale]/x/page.tsx";

  it("sees a removed route, but not a move that keeps the URL", () => {
    expect(functionalStateSignals({ deleted: [page, "apps/web/app/api/x/route.ts"] })).toHaveLength(2);
    expect(functionalStateSignals({ deleted: [page], added: ["apps/web/app/[locale]/(g)/x/page.tsx"] })).toEqual([]);
    expect(functionalStateSignals({ deleted: ["apps/web/lib/x.ts", "docs/x.md"] })).toEqual([]);
  });

  it("sees a capability lowered or removed in the LIVE register, but not one raised", () => {
    const now = read(CAPABILITY_REGISTER_FILE);
    const lowered = now.replace('status: "BUILT_AND_USABLE"', 'status: "BLOCKED"');
    expect(functionalStateSignals({ registerBefore: now, registerAfter: now })).toEqual([]);
    expect(functionalStateSignals({ registerBefore: now, registerAfter: lowered })).toEqual(["capability PER-1: BUILT_AND_USABLE -> BLOCKED"]);
    expect(functionalStateSignals({ registerBefore: lowered, registerAfter: now })).toEqual([]);
    expect(functionalStateSignals({ registerBefore: now, registerAfter: now.replace('id: "PER-1"', 'id: "PER-999"') })).toEqual([
      "capability PER-1: BUILT_AND_USABLE -> removed",
    ]);
  });

  it("sees a switch turned off, but not on", () => {
    const off = "-export const THING_ENABLED = true;\n+export const THING_ENABLED: boolean = false as const;";
    const on = "-export const THING_ENABLED = false;\n+export const THING_ENABLED = true;";
    expect(functionalStateSignals({ switchDiff: off })).toEqual(["switch turned off: THING_ENABLED"]);
    expect(functionalStateSignals({ switchDiff: on })).toEqual([]);
  });

  it("sees a plan value lowered in the LIVE catalogue, but not raised", () => {
    const now = read(PLAN_CATALOGUE_FILE);
    const lowered = now.replace("organization_projects: true", "organization_projects: 1");
    expect(lowered).not.toBe(now);
    expect(functionalStateSignals({ plansBefore: now, plansAfter: lowered })).toEqual(["plan value lowered or removed: CATALOGUE_FREE_ORGANIZATION_KEY/organization_projects"]);
    expect(functionalStateSignals({ plansBefore: lowered, plansAfter: now })).toEqual([]);
  });

  it("needs Before, After and Temporary limit; the unfilled template does not pass", () => {
    const s = ["route removed: x"];
    expect(functionalStateProblems([], "")).toEqual([]);
    expect(functionalStateProblems(s, "")).toHaveLength(1);
    expect(functionalStateProblems(s, read(".github/pull_request_template.md"))).toHaveLength(3);
    expect(functionalStateProblems(s, STATE("", "kept as it was", "none")).join()).toMatch(/"Before"/);
    expect(functionalStateProblems(s, STATE("worked for everyone", "off", "none")).join()).toMatch(/"After"/);
    expect(functionalStateProblems(s, STATE("worked for everyone", "worked as before", "yes")).join()).toMatch(/"Temporary limit"/);
    expect(functionalStateProblems(s, OK)).toEqual([]);
    expect(functionalStateProblems(s, STATE("worked for everyone", "off for new users", "lifted by the owner after the VAT check"))).toEqual([]);
  });

  it("does not bind a PR opened before the rule; an unknown date binds", () => {
    expect(functionalStateBinds({ openedAt: "2026-12-09T00:00:00Z", ruleSince: "2026-12-10T10:00:00+02:00" })).toBe(false);
    expect(functionalStateBinds({ openedAt: "2026-12-11T00:00:00Z", ruleSince: "2026-12-10T10:00:00+02:00" })).toBe(true);
    expect(functionalStateBinds({ openedAt: "", ruleSince: "2026-12-10T10:00:00Z" })).toBe(true);
    expect(functionalStateBinds({ openedAt: "2026-12-09T00:00:00Z", ruleSince: "" })).toBe(true);
  });

  it("the gate itself blocks a new PR and only warns an older one", () => {
    const dir = mkdtempSync(join(tmpdir(), "lm-functional-state-"));
    try {
      const g = (...args: string[]) =>
        execFileSync("git", args, {
          cwd: dir,
          encoding: "utf8",
          env: { ...process.env, GIT_COMMITTER_DATE: "2026-12-10T12:00:00Z" },
        });
      g("init", "-q", "-b", "main");
      g("config", "user.email", "fixture@example.invalid");
      g("config", "user.name", "fixture");
      mkdirSync(join(dir, ".github", "scripts"), { recursive: true });
      mkdirSync(join(dir, dirname(page)), { recursive: true });
      writeFileSync(join(dir, PROTECTED_LIST_FILE), JSON.stringify(LIST));
      writeFileSync(join(dir, ".github/scripts/protected-paths.mjs"), `// ${FUNCTIONAL_STATE_RULE}\n`);
      writeFileSync(join(dir, page), "export default null;\n");
      g("add", "-A");
      g("commit", "-q", "-m", "base");
      g("checkout", "-q", "-b", "pr");
      g("rm", "-q", page);
      g("commit", "-q", "-m", "head");
      const run = (openedAt: string, body: string) =>
        spawnSync("node", [join(repoRoot, ".github/scripts/product-gate.mjs"), "--protected-paths"], {
          cwd: dir,
          encoding: "utf8",
          env: { ...process.env, GITHUB_ACTIONS: "", PR_JSON_FILE: "", PR_NUMBER: "1", BASE_SHA: "main", HEAD_REF: "pr", PR_BODY: body, PR_COMMENTS: "[]", PR_CREATED_AT: openedAt },
        });
      const older = run("2026-12-09T00:00:00Z", "");
      expect(older.stdout).toMatch(/::notice::functional state \(PR opened before the rule/);
      expect(older.status).toBe(0);
      const newer = run("2026-12-11T00:00:00Z", "");
      expect(newer.stdout).toMatch(/::error::.*route removed/);
      expect(newer.status).toBe(1);
      expect(run("2026-12-11T00:00:00Z", OK).status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
