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
 *       owner gate, and the workflow judges a PR with the BASE branch's gate.
 *
 * This guard is itself a protected mechanism. STRENGTHENED, never disabled.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PRINCIPLE_IDS,
  PROTECTED_LIST_FILE,
  evaluateProtectedChange,
  matchesPattern,
  parsePrinciplesSection,
  type ProtectedList,
} from "../../../../.github/scripts/protected-paths.mjs";
import { WAIVER_FILE, evaluateFindings } from "../../../../.github/scripts/owner-waivers.mjs";

const here = resolve(fileURLToPath(import.meta.url), "..");
const repoRoot = resolve(here, "..", "..", "..", "..");
const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

const LIST = JSON.parse(read(PROTECTED_LIST_FILE)) as ProtectedList & {
  owner: string;
  ownerGateLabel: string;
};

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
  it("the list names the owner and the owner-gate label", () => {
    expect(LIST.owner).toMatch(/^@[A-Za-z0-9-]+$/);
    expect(LIST.ownerGateLabel).toBe("owner-gate");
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
  const run = (changedFiles: string[], body: string, labels: string[] = []) =>
    evaluateProtectedChange({ changedFiles, baseList: LIST, headList: LIST, body, labels });

  it("an unprotected change needs nothing", () => {
    const v = run(["apps/web/components/app/x.tsx"], "");
    expect(v.requiresSection).toBe(false);
    expect(v.pass).toBe(true);
  });

  it("a principle-tier change without the section is blocked", () => {
    const v = run(["apps/web/lib/journal/professional-experience.ts"], "## What and why\nfix");
    expect(v.requiresSection).toBe(true);
    expect(v.requiresOwnerGate).toBe(false);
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

  it("the waiver file is a protected mechanism needing the owner gate", () => {
    const v = evaluateProtectedChange({
      changedFiles: [WAIVER_FILE],
      baseList: LIST,
      headList: LIST,
      body: FILLED_BODY,
      labels: [],
    });
    expect(v.requiresOwnerGate).toBe(true);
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
    "CLAUDE.md",
    "AGENTS.md",
    "docs/AGENT_CHANGE_RULES.md",
    "apps/web/lib/guards/architecture-protection.test.ts",
    "apps/web/lib/guards/scoped-owner-waiver.test.ts",
    "apps/web/lib/guards/product-gate.test.ts",
  ];

  it("every protection file is mechanism-tier in the live list", () => {
    for (const f of SELF) {
      const tiers = LIST.paths.filter((e) => matchesPattern(f, e.pattern)).map((e) => e.tier);
      expect(tiers, f).toContain("mechanism");
    }
  });

  it("weakening the gate without the owner gate is blocked, even with the section", () => {
    const v = evaluateProtectedChange({
      changedFiles: [".github/scripts/product-gate.mjs"],
      baseList: LIST,
      headList: LIST,
      body: FILLED_BODY,
      labels: ["needs-human-gate"],
    });
    expect(v.pass).toBe(false);
    expect(v.problems.join()).toMatch(/owner-gate/);
  });

  it("with the owner gate AND the section it passes; the label alone does not", () => {
    const changed = [".github/workflows/quality.yml"];
    const both = evaluateProtectedChange({ changedFiles: changed, baseList: LIST, headList: LIST, body: FILLED_BODY, labels: ["owner-gate"] });
    expect(both.pass).toBe(true);
    const labelOnly = evaluateProtectedChange({ changedFiles: changed, baseList: LIST, headList: LIST, body: "", labels: ["owner-gate"] });
    expect(labelOnly.pass).toBe(false);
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
      labels: [],
    });
    expect(v.hits.map((h) => h.file)).toEqual([PROTECTED_LIST_FILE, "supabase/migrations/20990101000000_x.sql"]);
    expect(v.requiresOwnerGate).toBe(true);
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
      labels: [],
    });
    expect(v.requiresOwnerGate).toBe(true);
  });

  it("the gate is run from the BASE branch on every body/label change, and never executes PR code", () => {
    const wf = read(".github/workflows/architecture-protection.yml");
    expect(wf).toMatch(/pull_request_target:/);
    for (const t of ["opened", "synchronize", "edited", "labeled", "unlabeled"]) expect(wf).toContain(t);
    expect(wf).toContain("ref: ${{ github.event.pull_request.base.sha }}");
    expect(wf).toContain("persist-credentials: false");
    expect(wf).toContain("node .github/scripts/product-gate.mjs --protected-paths");
    expect(wf).not.toMatch(/ref:\s*\$\{\{\s*github\.event\.pull_request\.head/);
    expect(wf).not.toMatch(/\b(pnpm|npm|yarn)\s+(install|i|ci|run|exec)\b/);
    expect(wf).not.toMatch(/secrets\./);
    expect(wf).toMatch(/permissions:\s*\n\s*contents:\s*read\s*\n/);
  });

  it("the gate entry wires the protected-paths mode and its self-tests", () => {
    const gate = read(".github/scripts/product-gate.mjs");
    expect(gate).toContain('process.argv.includes("--protected-paths")');
    expect(gate).toContain("readListAt(base)");
    expect(gate).toContain('"--no-renames"');
    for (const c of ["protected_glob_deep", "principles_section_filled", "mechanism_needs_owner_gate"]) {
      expect(gate).toContain(`["${c}"`);
    }
  });
});
