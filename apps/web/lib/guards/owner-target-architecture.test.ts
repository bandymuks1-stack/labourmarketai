import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PRODUCT_GRAPH } from "@/lib/product-gate/product-graph";
import { JOURNEY_REGISTER } from "@/lib/product-gate/journey-register";
import { SEMANTIC_SEPARATIONS } from "@/lib/product-gate/semantic-separations";
import { CAPABILITY_REGISTER } from "@/lib/product-gate/capability-register";

const REPO = resolve(__dirname, "../../../..");
const read = (rel: string) => readFileSync(resolve(REPO, rel), "utf8");

/**
 * Markdown prose, flattened to one line: blockquote markers and wrapping
 * removed. Sentences in this document legitimately wrap and legitimately sit
 * inside `>` quotes, so a regex over the raw text asserts the LINE BREAKS as
 * much as the words — it goes red on a reflow that changed nothing. Three of
 * the pins below are whole sentences, so they match against this instead.
 */
const prose = (rel: string) =>
  read(rel)
    .replace(/^\s*>\s?/gm, "")
    .replace(/\s+/g, " ");

const CANONICAL = "docs/OWNER_TARGET_ARCHITECTURE_V1.md";

/**
 * WHAT THIS PROTECTS — that exactly ONE document is the architecture, and that
 * it stays reconciled with the machine halves.
 *
 * THE FAILURE THIS WAS WRITTEN FOR, 2026-09-14. The owner asked which document
 * was the canonical final architecture. There was no answer. `CLAUDE.md` named
 * TWO entry points four lines apart; three different graphs described the same
 * product, all machine-enforced and none identical; `docs/ARCHITECTURE.md` §10
 * promised a supersession registry and listed nothing; and the most recent
 * full audit had been measured against an architecture pasted into a chat
 * prompt, because no repo document contained it.
 *
 * None of that was disagreement. Every one of those documents was sincere and
 * locally correct. The product still got narrowed, because an agent reads one
 * real document and everything it omits stops being anybody's business.
 *
 * So the invariants below are structural, and deliberately few. This guard
 * cannot check that the product IS the architecture — see the canonical file's
 * §8 on what is not machine-checkable. It checks that there is one file to
 * read, that it has not drifted from the registers, and that no second file
 * has quietly reclaimed the title.
 */
describe("owner target architecture — one file, and it stays reconciled", () => {
  it("the canonical architecture exists and declares version, date and status", () => {
    expect(existsSync(resolve(REPO, CANONICAL))).toBe(true);
    const s = read(CANONICAL);
    expect(s).toMatch(/\|\s*\*\*Version\*\*\s*\|/);
    expect(s).toMatch(/\|\s*\*\*Date\*\*\s*\|/);
    expect(s).toMatch(/ACTIVE — THE canonical architecture/);
  });

  it("CLAUDE.md sends agents to it FIRST", () => {
    // The two-entry-point defect in its original form: CLAUDE.md named
    // ARCHITECTURE.md as "the ONE canonical architecture entry point" and
    // ARCHITECTURE_UNIVERSAL four lines later.
    const claude = read("CLAUDE.md");
    expect(claude).toContain(CANONICAL);
    const firstCanonical = claude.indexOf(CANONICAL);
    for (const other of [
      "docs/ARCHITECTURE.md",
      "docs/ARCHITECTURE_UNIVERSAL_LABOURMARKETAI.md",
    ]) {
      const at = claude.indexOf(other);
      if (at === -1) continue;
      expect(
        at > firstCanonical,
        `CLAUDE.md points at ${other} before the canonical architecture. Whichever is named first is the one an agent reads.`,
      ).toBe(true);
    }
  });

  it("no OTHER document claims to be the canonical architecture entry point", () => {
    // The claim, not the word. "Canonical" appears legitimately in dozens of
    // files (canonical reader, canonical path, canonical mark); what may not
    // recur is a second file announcing itself as THE entry point.
    for (const rel of [
      "docs/ARCHITECTURE.md",
      "docs/ARCHITECTURE_UNIVERSAL_LABOURMARKETAI.md",
      "LABOURMARKET_AI_PREMIUM_FULL_PROJECT_COMPLETION_MASTER_COMMAND_V2.md",
      "LABOURMARKET_AI_FUNCTIONAL_COMPLETION_MASTER_REPORT_2026-08-17.md",
      "LABOURMARKET_AI_WORK_OS_VECTICUM_COMPLETION_REPORT.md",
    ]) {
      if (!existsSync(resolve(REPO, rel))) continue;
      const s = read(rel);
      expect(
        /CANONICAL ARCHITECTURE ENTRY POINT|Status:\*{0,2} CANONICAL BASELINE/.test(s),
        `${rel} still announces itself as the canonical entry point. Two entry points is the defect this guard exists for.`,
      ).toBe(false);
      expect(
        /NOT THE CANONICAL ARCHITECTURE|SUPERSEDED AS ARCHITECTURE/.test(s),
        `${rel} carries no ACTIVE/SUPPORTING/SUPERSEDED banner, so a reader cannot tell it is not the architecture.`,
      ).toBe(true);
    }
  });

  it("every graph node in the register appears in the canonical target graph", () => {
    // Drift in the direction that matters: the registers are what the guards
    // and the product-truth bootstrap actually read, so a node present there
    // and absent from the architecture means the architecture has silently
    // stopped describing the product.
    const s = read(CANONICAL);
    for (const node of PRODUCT_GRAPH) {
      const words = node.id.split("_").filter((w) => w.length > 3);
      const hit = words.every((w) => new RegExp(w, "i").test(s));
      expect(
        hit,
        `Graph node "${node.id}" is in product-graph.ts and not described in ${CANONICAL} §1.2. Either add it to the target or record its removal as an owner decision — never let the two drift.`,
      ).toBe(true);
    }
  });

  it("ARCH-1's four nodes are REAL nodes, not prose (owner APPROVED 2026-09-14)", () => {
    // Before ARCH-1 these lived only in the value chain and the flywheel text.
    // A concept with no node cannot lose its last capability, so the one
    // mechanism built to stop silent narrowing was blind to four of the
    // twenty-eight things it protects. This is the assertion that closes that.
    const ids = new Set(PRODUCT_GRAPH.map((n) => n.id));
    for (const id of ["institutions", "supply", "matching", "recognition"]) {
      expect(
        ids.has(id as (typeof PRODUCT_GRAPH)[number]["id"]),
        `"${id}" is an owner-approved first-class node (ARCH-1) and is not in product-graph.ts. Removing it re-opens the silent-narrowing hole ARCH-1 closed; that needs a NEW owner decision, not a deletion.`,
      ).toBe(true);
    }
    expect(PRODUCT_GRAPH.length).toBe(28);
  });

  it("ARCH-1 added MEANING, not modules — every new node reuses existing capabilities", () => {
    // The owner approved the nodes with an explicit limit: "not authorization
    // to create four duplicate modules, routes, databases or UI sections."
    // The check that enforces it is that each new node's capabilities were
    // ALREADY in the register — a node inventing its own capability id is the
    // duplication the decision forbade.
    const registered = new Set(CAPABILITY_REGISTER.map((c) => c.id));
    for (const id of ["institutions", "supply", "matching", "recognition"]) {
      const node = PRODUCT_GRAPH.find((n) => n.id === id);
      expect(node, `${id} missing`).toBeTruthy();
      expect(node!.capabilities.length).toBeGreaterThan(0);
      for (const cap of node!.capabilities) {
        expect(
          registered.has(cap),
          `Node "${id}" names capability ${cap}, which is not in the register. ARCH-1 was approved as a semantic decision only — a new node may not bring a new capability with it.`,
        ).toBe(true);
      }
    }
  });

  it("RECOGNITION does not absorb demonstrated capability (SEP-6)", () => {
    // SKL-2 is deterministic journal → skill recognition: DEMONSTRATED
    // capability. This node is RECOGNISED EQUIVALENCE against a formal
    // requirement. One node holding both IS the SEP-6 collapse — demonstrated
    // capability silently satisfying a formal requirement.
    const recognition = PRODUCT_GRAPH.find((n) => n.id === "recognition");
    expect(recognition?.capabilities).not.toContain("SKL-2");
    expect(read(CANONICAL)).toMatch(/SKL-2[\s\S]{0,400}SEP-6/);
  });

  it("every permanent journey id is named", () => {
    const s = read(CANONICAL);
    for (const j of JOURNEY_REGISTER) {
      expect(s, `journey ${j.id} is missing from the canonical architecture`).toContain(j.id);
    }
  });

  it("every semantic separation is carried, by id", () => {
    const s = read(CANONICAL);
    for (const sep of SEMANTIC_SEPARATIONS) {
      expect(s, `${sep.id} is missing from the canonical architecture`).toContain(sep.id);
    }
  });

  it("TARGET and STATUS stay separate sections", () => {
    // The whole point of the file. A target that absorbs current status is a
    // target that shrinks every time something is hard to build.
    const s = read(CANONICAL);
    const target = s.indexOf("## 1. THE TARGET ARCHITECTURE");
    const status = s.indexOf("## 11. CURRENT IMPLEMENTATION STATUS");
    expect(target).toBeGreaterThan(-1);
    expect(status).toBeGreaterThan(target);
    expect(s).toMatch(/Missing code never weakens/i);
  });

  it("names the six distribution surfaces", () => {
    // Absent from the entire authority stack before 2026-09-14: the
    // constitution and the doctrine contain zero references to any of them.
    const s = read(CANONICAL);
    for (const surface of ["PWA", "Google Play", "App Store", "ChatGPT", "Claude connector", "MCP"]) {
      expect(s, `distribution surface "${surface}" is missing`).toContain(surface);
    }
  });

  it("ARCH-2 keeps RPL independence binding while its structure stays deferred", () => {
    // The principle binds NOW even though nothing is built. The risk this
    // pins is the opposite of the usual one: not that someone builds it, but
    // that a later reader sees "deferred" and treats the rule as undecided.
    const s = read(CANONICAL);
    expect(s).toMatch(/### 1\.10 Recognised equivalence/);
    expect(prose(CANONICAL)).toMatch(/never by the beneficiary/i);
    // The five mandatory properties. Dropping any one is how an equivalence
    // becomes an unfalsifiable claim about a person.
    for (const property of ["Evidence", "Provenance", "Requirement linkage", "validity", "receipt"]) {
      expect(s.toLowerCase(), `ARCH-2 property "${property}" dropped`).toContain(property.toLowerCase());
    }
    // Still no structure — the deferral is real, and this is what proves it.
    const graph = PRODUCT_GRAPH.find((n) => n.id === "recognition");
    expect(graph?.capabilities).toContain("SKL-9");
  });

  it("ARCH-4 disclosure stays consent-scoped, and aggregate-only", () => {
    const s = read(CANONICAL);
    expect(s).toMatch(/### 1\.11 Team capability disclosure — consent-scoped/);
    expect(prose(CANONICAL)).toMatch(/never exposed to arbitrary authenticated employers/i);
    // The columns are the boundary. Widening past aggregate counts to member
    // identities is a NEW owner decision, and this names what "aggregate"
    // meant when the owner approved it.
    for (const col of ["skill_slug", "members_declared", "members_confirmed"]) {
      expect(s).toContain(col);
    }
    expect(s).toMatch(/No names, no worker ids/i);
  });

  it("UNAUTHORIZED is not ZERO is recorded as a standing rule, not a team footnote", () => {
    // The owner raised it while deciding ARCH-4 and scoped it wider than
    // teams. Recording it under ARCH-4 alone would lose that.
    const s = read(CANONICAL);
    expect(s).toMatch(/### 1\.12 UNAUTHORIZED is not ZERO/);
    expect(prose(CANONICAL)).toMatch(/must never be interpreted as zero capability/i);
    expect(s).toMatch(/SEP-7/);
  });

  it("§1.14 carries P1–P11, each with a source, a quote and an enforcing test or a tracked gap (owner 2026-12-05)", () => {
    // The owner ruled that the foundational concept is unchanged and that
    // implementation deviating from it is what gets fixed. A principle with no
    // test and no open item is a principle nobody will notice breaking.
    const s = read(CANONICAL);
    expect(s).toMatch(/### 1\.14 Person-centred foundational principles/);
    const register = read("docs/program/COORDINATION_REGISTER.md");
    for (let n = 1; n <= 11; n++) {
      const row = s.split("\n").find((l) => l.startsWith(`| **P${n}** |`));
      expect(row, `principle P${n} is missing from §1.14`).toBeTruthy();
      const cells = row!.split(" | ");
      expect(cells.length, `P${n} row lost a column`).toBeGreaterThanOrEqual(5);
      // Columns: | Id | Principle | Primary source | Quote | Enforced by |.
      // Check the source and quote cells themselves, not a keyword anywhere in the row.
      const source = cells[2].trim();
      const quote = cells[3].trim().replace(/^"|"$/g, "").trim();
      expect(source.length, `P${n} has an empty primary-source cell`).toBeGreaterThan(0);
      expect(quote.length, `P${n} has an empty quote cell`).toBeGreaterThan(0);
      expect(quote.split(/\s+/).length, `P${n} quote is longer than 15 words`).toBeLessThanOrEqual(15);
      expect(row!, `P${n} names no enforcing test`).toMatch(/\.test\.ts`/);
      // Every cited test exists — a principle "enforced" by a deleted file is not enforced.
      for (const m of row!.matchAll(/`(lib\/[^`]+\.test\.ts)`/g)) {
        expect(existsSync(resolve(REPO, "apps/web", m[1])), `P${n} cites ${m[1]}, which does not exist`).toBe(true);
      }
      // Every "to add" clause cites at least one open item, and every cited
      // open item exists in the one register. A gap without an OI id is a gap
      // nobody tracks.
      const toAdd = [...row!.matchAll(/\bto add\b[:*\s]*([^|]*)/gi)];
      for (const clause of toAdd) {
        const ids = [...clause[1].matchAll(/OI-(\d+)/g)];
        expect(ids.length, `P${n} has a "To add" clause citing no OI id: ${clause[0].trim()}`).toBeGreaterThan(0);
      }
      for (const m of row!.matchAll(/OI-(\d+)/g)) {
        expect(register, `P${n} cites OI-${m[1]}, which is not in the coordination register`).toContain(`| OI-${m[1]} |`);
      }
    }
  });

  it("§1.14.1 states the one document hierarchy, and superseded provisions are annotated, not deleted", () => {
    const s = read(CANONICAL);
    expect(s).toMatch(/#### 1\.14\.1 Document hierarchy/);
    expect(prose(CANONICAL)).toMatch(/Superseded provisions are annotated, never deleted/);
    for (const rel of [
      "docs/DECISIONS/0006-profession-specific-journals.md",
      "docs/DECISIONS/0009-five-skill-verification-levels.md",
      "docs/DECISIONS/0012-multi-role-per-user.md",
      "docs/product/canonical-identity-workspace-contract-v1.md",
    ]) {
      expect(s, `${rel} is annotated but not in the §9 registry`).toContain(rel);
      const doc = read(rel);
      expect(doc, `${rel} lost its status annotation`).toMatch(/## Status annotation \(appended 2026-12-05/);
      expect(doc, `${rel} lost its top pointer`).toMatch(/SUPERSEDED IN PART/);
    }
    expect(s).toContain("docs/PROJECT_VISION.md");
    expect(read("docs/PROJECT_VISION.md")).toMatch(/NOT the canonical vision/);
  });

  it("P11: the coordinator merges ordinary PRs only under all six conditions; critical changes need the owner's own comment", () => {
    const p11 = read(CANONICAL)
      .split("\n").find((line) => line.startsWith("| **P11** |"));
    for (const phrase of [
      "fits the approved product concept",
      "all required checks pass",
      "the required independent review is done",
      "no unresolved conflicts or review comments remain",
      "it adds no duplicate functionality",
      "the foundational architecture principles and security mechanisms are unchanged",
      "Critical changes to architecture, security, access rights, database migrations and the control mechanisms themselves",
      "protected paths, workflows, guards, CODEOWNERS, the WIP gate, this principle",
      "Owner approval is only the owner's own `owner-approve <head sha>` comment with no App provenance",
      "Agents never imitate it",
      "so GitHub cannot tell an agent from the owner",
      "until identity separation (OI-172) the owner also gives the approval in chat in their own words",
      "The lm-wip-executor App is meant for register writes only",
    ]) expect(p11, phrase).toContain(phrase);
    // Owner decision 2026-12-09: nothing broader than the six conditions.
    expect(p11).not.toMatch(/without individual owner approval|after the #3801 safeguards are activated/i);

    for (const f of ["CLAUDE.md", "AGENTS.md"]) {
      const doc = prose(f);
      expect(doc, f).toMatch(/The coordinator may merge an ordinary PR on its own only when ALL of these hold/);
      expect(doc, f).toMatch(/the change fits the approved product concept/);
      expect(doc, f).toMatch(/all required checks pass/);
      expect(doc, f).toMatch(/the required independent review is done/);
      expect(doc, f).toMatch(/no unresolved conflicts or review comments remain/);
      expect(doc, f).toMatch(/it adds no duplicate functionality/);
      expect(doc, f).toMatch(/the foundational architecture principles and the security mechanisms are unchanged/);
      expect(doc, f).toMatch(/If any condition fails or cannot be shown, the coordinator does not merge/);
      expect(doc, f).toMatch(/Critical changes to the architecture, security, access rights, database migrations and the control mechanisms themselves \(protected paths, workflows, guards, CODEOWNERS, the WIP gate\) merge only after the owner approves that exact head/);
      expect(doc, f).toMatch(/The gate accepts only the PR comment `owner-approve <full head sha>` posted by the owner's account with `performed_via_github_app` null/);
      expect(doc, f).toMatch(/not a GitHub review/);
      expect(doc, f).toMatch(/Agents never imitate owner approval/);
      expect(doc, f).toMatch(/never enable GitHub auto-merge/);
      expect(doc, f).toMatch(/GitHub cannot tell an agent's comment or merge from the owner's/);
      expect(doc, f).toMatch(/must ALSO be given by the owner in chat, in the owner's own words, and the agent quotes that line/);
      expect(doc, f).toMatch(/an `owner-approve` comment is valid only when it corresponds to such a chat approval/);
      expect(doc, f).toMatch(/agents never post `owner-approve`, `owner-wip-\*` or `WIP:` lines that grant slots on the owner's behalf/);
      expect(doc, f).toMatch(/After separation \(agents act through their own App or machine-user identity, without the owner's token\), the owner's comment alone suffices/);
      expect(doc, f).not.toMatch(/Agent identities stay separate/);
      expect(doc, f).toMatch(/RED class → hard human gate/);
      expect(doc, f).not.toMatch(/GREEN class → zero-human auto-merge/);
      expect(doc, f).not.toMatch(/Chat-Claude approval|need no individual owner approval|Review changes → Approve/);
    }
  });

  it("§1.15 carries the owner vision mandate whole, as TARGET, and agents are sent to it (owner 2026-12-10)", () => {
    // The owner's mandate XX: the vision is never replaced by an agent's summary.
    const s = read(CANONICAL).replace(/\r\n/g, "\n");
    const start = s.indexOf("<!-- owner-mandate:start -->");
    const end = s.indexOf("<!-- owner-mandate:end -->");
    expect(start).toBeGreaterThan(s.indexOf("### 1.15 Owner vision mandate"));
    expect(end).toBeGreaterThan(start);
    // TARGET, never STATUS.
    expect(end).toBeLessThan(s.indexOf("## 2. THE ELEVEN REDUCTIONS"));
    const text = s
      .slice(start + "<!-- owner-mandate:start -->".length, end)
      .replace(/^##### /gm, "")
      .replace(/\s+/g, " ")
      .trim();
    const sections = s.slice(start, end).match(/^##### [IVX]+\. /gm) ?? [];
    expect(sections).toHaveLength(26);
    // The exact words. A change here needs the owner's own new text.
    expect(createHash("sha256").update(text, "utf8").digest("hex")).toBe(
      "8f7fd2bba26375cab17e7b432dfacab1ea5cd854e7ee74f8da9e841e20134543",
    );
    for (const f of ["CLAUDE.md", "AGENTS.md", "docs/AGENT_CHANGE_RULES.md", ".claude/skills/doctrine-guard/SKILL.md"]) {
      expect(read(f), `${f} does not send agents to §1.15`).toContain("§1.15");
    }
  });

  it("§1.15.3 crystal growth and §11.1 CURRENT exist, and agents are sent to them (owner 2026-12-10)", () => {
    const s = read(CANONICAL);
    const rule = s.indexOf("#### 1.15.3 Crystal growth");
    expect(rule).toBeGreaterThan(s.indexOf("<!-- owner-mandate:end -->"));
    expect(rule).toBeLessThan(s.indexOf("## 2. THE ELEVEN REDUCTIONS"));
    // §1.15 points at §11.1 as CURRENT; it must be there, in the STATUS section.
    expect(s.indexOf("### 11.1 CURRENT")).toBeGreaterThan(s.indexOf("## 11. CURRENT IMPLEMENTATION STATUS"));
    for (const f of ["CLAUDE.md", "AGENTS.md", "docs/AGENT_CHANGE_RULES.md"]) {
      expect(read(f), f).toContain("§1.15.3");
    }
  });

  it("keeps the open owner decisions visible and unresolved by agents", () => {
    const s = read(CANONICAL);
    for (const id of ["PER-11", "ORG-2", "EVID-2", "EVID-6", "MKT-7", "GOV-1"]) {
      expect(s, `carried-forward owner decision ${id} was dropped`).toContain(id);
    }
    expect(s).toMatch(/no agent may settle these/i);
  });
});
