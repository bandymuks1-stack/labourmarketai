import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  CONVERSATION_ACTIONS,
  getConversationAction,
} from "@/lib/conversation/action-registry";
import {
  CONVERSATION_RESULTS,
  canRenderInline,
  getResult,
  resultForAction,
} from "@/lib/conversation/result-registry";
import { ENGAGEMENT_ACTION_SCHEMAS } from "@/lib/engagements/engagement-schemas";
import { authorizeDispatch } from "@/lib/conversation/dispatch-core";
import { roleContextForAction } from "@/lib/conversation/action-role-context";
import type { Role } from "@/lib/auth/actions";

/**
 * §7.1 — BOOKING ENGAGEMENT END. The invariants this slice must not lose.
 *
 * The defect being closed is not a bug in a function; it is a CAPABILITY WITH
 * NO DOOR. `end_company_worker_engagement_v1` has been applied in production
 * since 20260723120000 and had zero client callers — nobody could reach it.
 * Most of what follows therefore pins SHAPE (one id, one executor, one RPC,
 * one renderer) rather than behaviour, because shape is what rots first: the
 * cheapest way to break this is to add a second, side-specific path beside it.
 */

const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");

/**
 * Strip TS/JS comments before scanning for a forbidden reference.
 *
 * These modules are heavily commented, and the comments NAME the very things
 * the guards below forbid — "there is no `project_id` at any hop",
 * "`end_company_worker_engagement_v1` had zero callers". A raw substring scan
 * flags exactly the prose that explains why the rule exists, which would push
 * the next author to delete the explanation to make the test pass. The rules
 * are about CODE, so they read code.
 */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/**
 * Every application file whose CODE (not prose) names `needle`, as
 * web-relative paths.
 *
 * `lib/supabase/types.ts` is excluded because it is GENERATED from the live
 * schema: v1 appears there because it exists in the database, which is the
 * fact this guard is built on, not a violation of it. Test files are excluded
 * for the same reason — this file names both functions repeatedly.
 */
function referencesInCode(needle: string): string[] {
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".next") continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
        continue;
      }
      if (!/\.tsx?$/.test(e.name) || /\.test\.tsx?$/.test(e.name)) continue;
      const rel = p.slice(WEB.length + 1).replace(/\\/g, "/");
      if (rel === "lib/supabase/types.ts") continue;
      // The inventory of every RPC the app calls: it names them, it calls none.
      if (rel === "lib/security/canonical-authenticated-rpcs.ts") continue;
      if (code(readFileSync(p, "utf8")).includes(needle)) hits.push(rel);
    }
  };
  for (const d of ["lib", "components", "app"]) walk(join(WEB, d));
  return hits.sort();
}

const RESULT_BODY = read("components", "app", "workspace", "result-body.tsx");
const RENDERER = read("components", "app", "workspace", "engagements-result.tsx");
const READER = read("lib", "engagements", "engagements-result.ts");
const WRITER = read("lib", "engagements", "end-engagement.ts");
const EXECUTORS = read("lib", "engagements", "engagement-executors.ts");
const DISPATCH = read("lib", "conversation", "dispatch.ts");

// ═══════════════════════════════════════════════════════════════════════════
// ONE result, ONE renderer, and the renderer came FIRST
// ═══════════════════════════════════════════════════════════════════════════

describe("the engagements result exists exactly once and can actually render", () => {
  it("exactly one `engagements` ResultKind is declared", () => {
    const matches = CONVERSATION_RESULTS.filter((r) => r.kind === "engagements");
    expect(matches.length, "duplicate or missing engagements result").toBe(1);
  });

  it("it is `real`, and `real` is only legal because a case exists", () => {
    // The W11 P0-4 ordering, pinned by name. `dataReadiness: "real"` makes
    // `canRenderInline` true, which SKIPS the honest fallback — so promoting
    // readiness before the renderer exists does not overstate, it actively
    // removes the way forward and dead-ends on "Preparing this result."
    const r = getResult("engagements");
    expect(r?.dataReadiness).toBe("real");
    expect(
      RESULT_BODY.includes('case "engagements":'),
      "engagements is `real` but InlineResult has no case for it",
    ).toBe(true);
    expect(RESULT_BODY).toContain("<EngagementsResult");
  });

  it("renders inline in both of its contexts and in neither other one", () => {
    expect(canRenderInline("engagements", "personal")).toBe(true);
    expect(canRenderInline("engagements", "organization")).toBe(true);
    // An engagement has no project (no FK path at any hop), so a project
    // context could only ever show rows unrelated to that project.
    expect(canRenderInline("engagements", "project")).toBe(false);
  });

  it("the renderer receives the context rather than re-deriving it", () => {
    // Two sources for one fact could disagree; `ResultBody` has already used
    // this exact value to decide the result may render at all.
    expect(RESULT_BODY).toMatch(/<EngagementsResult[\s\S]{0,160}context=\{context\}/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// TWO doors, ONE result
// ═══════════════════════════════════════════════════════════════════════════

describe("both opening actions target the same result", () => {
  const OPENERS = ["company.review-engagements", "worker.review-engagements"] as const;

  it("both ids exist in the action registry", () => {
    for (const id of OPENERS) {
      expect(getConversationAction(id), `${id} missing from the action registry`).toBeDefined();
    }
  });

  it("both resolve to `engagements` and to nothing else", () => {
    for (const id of OPENERS) {
      // `resultForAction` is first-match-wins — the trap that made the old
      // `reputation` slot unreachable. Neither id may appear on another result.
      expect(resultForAction(id)?.kind, `${id} resolves elsewhere`).toBe("engagements");
      const owners = CONVERSATION_RESULTS.filter((r) => r.openedBy.includes(id));
      expect(owners.length, `${id} is claimed by ${owners.length} results`).toBe(1);
    }
  });

  it("both are READS — an opening action never writes", () => {
    for (const id of OPENERS) {
      const a = getConversationAction(id)!;
      expect(a.confirmation, `${id} tier`).toBe("read");
      expect(a.handler.kind, `${id} handler`).toBe("deep_link");
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ONE end action, ONE executor, ONE server action, ONE RPC
// ═══════════════════════════════════════════════════════════════════════════

describe("the end action is shared by both sides and exists exactly once", () => {
  it("the forbidden side-specific pair does not exist", () => {
    const ids = CONVERSATION_ACTIONS.map((a) => a.id);
    expect(ids).not.toContain("company.end-engagement");
    expect(ids).not.toContain("worker.end-engagement");
    // …and nothing else in the registry ends an engagement either.
    const enders = ids.filter((id) => /end.*engagement|engagement.*end/i.test(id));
    expect(enders, `more than one ender: ${enders.join(", ")}`).toEqual(["engagement.end"]);
  });

  it("it belongs to the RELATIONSHIP and lists both parties", () => {
    const a = getConversationAction("engagement.end")!;
    expect(a.subject).toBe("engagement");
    expect(a.allowedRoles).toContain("worker");
    expect(a.allowedRoles).toContain("company");
    // Strong tier: there is no reopen RPC, so the confirmation card is the
    // only step before a state nobody can walk back.
    expect(a.confirmation).toBe("strong_irreversible");
  });

  it("BOTH sides pass the same authorization gate, and a stranger still may not", () => {
    const descriptor = getConversationAction("engagement.end");
    for (const role of ["worker", "company", "agency"] as const) {
      expect(
        authorizeDispatch({ descriptor, heldRoles: new Set<Role>([role]), executable: true }),
        role,
      ).toEqual({ ok: true });
    }
    expect(
      authorizeDispatch({
        descriptor,
        heldRoles: new Set<Role>(["customer"]),
        executable: true,
      }),
    ).toEqual({ ok: false, code: "not_authorized" });
  });

  it("exactly one executor, and it delegates to the ONE shared server action", () => {
    expect(Object.keys(ENGAGEMENT_ACTION_SCHEMAS)).toEqual(["engagement.end"]);
    expect(EXECUTORS).toContain("endEngagementAction");
    // No branch on who is asking: the side is re-derived in SQL, and a branch
    // here would be a second authorization model competing with it.
    expect(EXECUTORS).not.toMatch(/actorSide\s*===|viewerSide\s*===/);
  });

  it("the telemetry namespace is classified deliberately, not by fallback", () => {
    // A silent fallback reads as "an id nobody has classified yet".
    expect(roleContextForAction("engagement.end")).toBe("worker");
    expect(
      read("lib", "conversation", "action-role-context.ts"),
    ).toContain('actionId.startsWith("engagement.")');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// The input is an id and NOTHING else
// ═══════════════════════════════════════════════════════════════════════════

describe("the client supplies an engagement id and nothing else", () => {
  const schema = ENGAGEMENT_ACTION_SCHEMAS["engagement.end"];
  const ok = "11111111-2222-4333-8444-555555555555";

  it("accepts a well-formed id", () => {
    expect(schema.safeParse({ engagementId: ok }).success).toBe(true);
  });

  it("rejects a malformed id before anything could run", () => {
    for (const bad of [{}, { engagementId: "" }, { engagementId: "nope" }, { engagementId: 7 }, null]) {
      expect(schema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("rejects company id, worker id, side and project id — by parsing, not by convention", () => {
    // Authority is re-derived server-side from the actor and the row. If these
    // were merely IGNORED, a later caller could start passing them and
    // somebody would eventually read one.
    for (const extra of [
      { companyId: ok },
      { workerId: ok },
      { side: "company" },
      { projectId: ok },
      { actorSide: "worker" },
    ]) {
      expect(
        schema.safeParse({ engagementId: ok, ...extra }).success,
        Object.keys(extra)[0],
      ).toBe(false);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// The confirmation is fresh, bound and single-use
// ═══════════════════════════════════════════════════════════════════════════

describe("the strong-tier confirmation is bound to this engagement's state", () => {
  it("the dispatcher fingerprints the engagement's own status", () => {
    // Without this the token would be merely FRESH, not single-use: the same
    // card could be submitted twice within its TTL.
    expect(DISPATCH).toMatch(/actionId === "engagement\.end"/);
    expect(DISPATCH).toMatch(/from\("company_worker_engagements"\)[\s\S]{0,200}select\("status"\)/);
    expect(DISPATCH).toContain("`engagement:${(data?.status as string) ?? \"missing\"}`");
  });

  it("the renderer mints a token before every end and never dispatches without one", () => {
    expect(RENDERER).toContain('prepareConfirmationAction("engagement.end"');
    expect(RENDERER).toMatch(/dispatchWorkerAction\([\s\S]{0,200}confirmationToken: prep\.token/);
    // The token is checked BEFORE the dispatch — a `!prep.ok` that fell
    // through would send an unconfirmed write.
    expect(RENDERER).toContain("if (!prep.ok)");
  });

  it("cancelling writes nothing at all", () => {
    // Cancel only closes the card. No mint, no dispatch — pinned by the fact
    // that the cancel handler is a pure state setter.
    expect(RENDERER).toMatch(
      /engagement-end-cancel-\$\{row\.engagementId\}`\}[\s\S]{0,400}onClick=\{\(\) => setConfirming\(false\)\}/,
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// What this slice must NOT do
// ═══════════════════════════════════════════════════════════════════════════

describe("no project, no second audit trail, no new route", () => {
  it("neither the reader, the writer nor the renderer touches a project", () => {
    for (const [name, src] of [
      ["reader", READER],
      ["writer", WRITER],
      ["renderer", RENDERER],
      ["executor", EXECUTORS],
    ] as const) {
      expect(code(src), `${name} joins a project`).not.toMatch(/\bprojects?\s*\(/);
      expect(code(src), `${name} accepts a project id`).not.toMatch(/project_id|projectId/);
    }
  });

  it("nothing writes `audit_logs` — the engagement row IS the audit record", () => {
    for (const src of [READER, WRITER, EXECUTORS, RENDERER]) {
      expect(code(src)).not.toContain("audit_logs");
    }
  });

  it("no new route was added for this result", () => {
    // The `experiences` precedent: W6 slice 3B's `/dashboard/experiences` was
    // refused by Product Gate A-09 and deleted. A 73rd route would be refused
    // the same way. Both the result and the end action name an EXISTING page.
    const appDir = join(WEB, "app", "[locale]", "dashboard");
    const dirs = readdirSync(appDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    expect(dirs).not.toContain("engagements");

    for (const route of [
      getResult("engagements")!.advancedRoute,
      getConversationAction("engagement.end")!.advancedRoute,
      getConversationAction("company.review-engagements")!.advancedRoute,
      getConversationAction("worker.review-engagements")!.advancedRoute,
    ]) {
      expect(
        () =>
          readFileSync(join(WEB, "app", "[locale]", ...route.split("/").filter(Boolean), "page.tsx")),
        `${route} has no page.tsx`,
      ).not.toThrow();
    }
  });

  it("v1 still has no application caller", () => {
    // v1 is DEPRECATED, not dropped — its removal is a later, separate,
    // owner-gated migration. Until then it must stay callerless, or there
    // would be two competing APIs for one decision.
    expect(referencesInCode("end_company_worker_engagement_v1")).toEqual([]);
  });

  it("exactly one module calls the v2 RPC", () => {
    expect(referencesInCode("end_company_worker_engagement_v2")).toEqual([
      "lib/engagements/end-engagement.ts",
    ]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Honest states — an absence is never rendered as an emptiness
// ═══════════════════════════════════════════════════════════════════════════

describe("a failed read is never shown as `you have none`", () => {
  it("the reader keeps `blocked` and `needs-migration` distinct from `empty`", () => {
    expect(READER).toContain('kind: "blocked"');
    expect(READER).toContain('kind: "needs-migration"');
    expect(READER).toContain('kind: "empty"');
    // The catch arm must not collapse into an empty result.
    expect(READER).toMatch(/catch \{[\s\S]{0,300}kind: "blocked"/);
  });

  it("the renderer words all three separately", () => {
    for (const key of [
      "engagementsBlocked",
      "engagementsNeedsMigration",
      "engagementsEmptyCompany",
      "engagementsEmptyWorker",
    ]) {
      expect(RENDERER, `${key} unused`).toContain(key);
    }
  });

  it("a GDPR-detached row is never presented as the worker's own", () => {
    // `worker_id is null` is the erasure model from 20260723120000. Such a row
    // can still be the COMPANY's row, and the company may still end it.
    expect(READER).toMatch(/row\.worker_id !== null && row\.workers\?\.profile_id === profileId/);
    expect(READER).toContain("isEngagedWorker(r, user.id)");
    expect(READER).toContain("isEngagedWorker(record, user.id)");
  });

  it("the end CTA exists only on an active row", () => {
    // Offering a control the server would refuse is the fake-control class
    // this product forbids.
    expect(RENDERER).toMatch(/const ended = row\.status === "ended"/);
    expect(RENDERER).toMatch(/\{!ended &&/);
  });

  it("`already_ended` is not reported as a second write", () => {
    expect(EXECUTORS).toMatch(/case "already_ended":[\s\S]{0,200}ok: false/);
    expect(RENDERER).toContain("engagementsAlreadyEnded");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// The W11 outcome-survival lesson
// ═══════════════════════════════════════════════════════════════════════════

describe("the outcome survives the reload it triggers (W11 regression)", () => {
  it("outcome state lives in the parent, not in the row that unmounts", () => {
    // Found in the authenticated browser on the project result: the success
    // line was set and then thrown away by the refresh before anyone could
    // read it. A row reports its outcome UP.
    const parentStart = RENDERER.indexOf("export function EngagementsResult");
    const rowStart = RENDERER.indexOf("function EngagementRowView");
    expect(parentStart).toBeGreaterThan(-1);
    expect(rowStart).toBeGreaterThan(parentStart);

    const parent = RENDERER.slice(parentStart, rowStart);
    const row = RENDERER.slice(rowStart);

    expect(parent, "the parent must own the outcome").toMatch(
      /useState<Outcome \| null>\(null\)/,
    );
    expect(row, "the row must NOT hold outcome state").not.toMatch(
      /useState<Outcome \| null>/,
    );
    expect(row, "the row must report its outcome upward").toContain("onOutcome(");
  });

  it("the message is rendered in every phase the reload passes through", () => {
    // The refresh puts the parent back into `loading`. If the message were
    // rendered only in the loaded branch it would still blink out of
    // existence for the length of the round trip.
    const parent = RENDERER.slice(
      RENDERER.indexOf("export function EngagementsResult"),
      RENDERER.indexOf("function EngagementRowView"),
    );
    const occurrences = parent.match(/\{message\}/g) ?? [];
    expect(occurrences.length, "message must render in loading, error and loaded").toBeGreaterThanOrEqual(4);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// i18n
// ═══════════════════════════════════════════════════════════════════════════

describe("every locale can render this result", () => {
  const LOCALES = ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv"] as const;
  const KEYS = [
    "engagementsError",
    "engagementsBlocked",
    "engagementsNeedsMigration",
    "engagementsEmptyCompany",
    "engagementsEmptyWorker",
    "engagementsUnavailable",
    "engagementsConflict",
    "engagementsStaleConfirmation",
    "engagementsStatusActive",
    "engagementsStatusEnded",
    "engagementsStarted",
    "engagementsEndedOn",
    "engagementsUnknownParty",
    "engagementsEndAction",
    "engagementsEndTitle",
    "engagementsEndBody",
    "engagementsEndCta",
    "engagementsCancel",
    "engagementsWorking",
    "engagementsEnded",
    "engagementsEndedAt",
    "engagementsAlreadyEnded",
    "engagementsAlreadyEndedAt",
    // Shared keys the renderer also uses. `lib/i18n/request.ts` has NO
    // fallback to English, so a missing one renders as its own path.
    "openFull",
    "pendingInline",
    "retry",
  ] as const;

  for (const locale of LOCALES) {
    it(`${locale} carries every engagements string`, () => {
      const m = JSON.parse(read("messages", `${locale}.json`));
      const results = m.conversation?.results;
      expect(results, `${locale} has no conversation.results`).toBeDefined();
      expect(typeof results.engagements?.title).toBe("string");
      for (const k of KEYS) {
        expect(typeof results[k], `${locale}:${k}`).toBe("string");
        expect((results[k] as string).trim().length, `${locale}:${k}`).toBeGreaterThan(0);
      }
      for (const k of [
        "chipEngagements",
        "userEngagements",
        "engagementsOpened",
        "engagementsNone",
        "engagementsNoCompany",
        "engagementsUnavailable",
      ]) {
        expect(typeof m.conversation.chat[k], `${locale}:chat.${k}`).toBe("string");
      }
      for (const path of [
        ["worker", "reviewEngagements"],
        ["company", "reviewEngagements"],
        ["engagement", "end"],
      ] as const) {
        const node = m.conversation.actions[path[0]]?.[path[1]];
        expect(typeof node?.label, `${locale}:${path.join(".")}.label`).toBe("string");
        expect(typeof node?.description, `${locale}:${path.join(".")}.description`).toBe("string");
      }
    });
  }

  it("the confirmation copy states every consequence AND every non-consequence", () => {
    // The one screen where vagueness is most expensive. English is asserted
    // literally; the other locales are pinned only for length, because a
    // translation that dropped four clauses would be visibly short.
    const en = JSON.parse(read("messages", "en.json")).conversation.results
      .engagementsEndBody as string;
    for (const claim of ["final", "cannot be reopened", "history", "nothing is deleted"]) {
      expect(en.toLowerCase(), claim).toContain(claim);
    }
    for (const denial of ["project", "membership", "experience", "review", "invoiced"]) {
      expect(en.toLowerCase(), `must deny: ${denial}`).toContain(denial);
    }
    for (const locale of LOCALES) {
      const body = JSON.parse(read("messages", `${locale}.json`)).conversation.results
        .engagementsEndBody as string;
      expect(body.length, `${locale} confirmation body looks truncated`).toBeGreaterThan(150);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Migration ratchet + the parked worktree
// ═══════════════════════════════════════════════════════════════════════════

describe("the migration set is exactly what this slice declared", () => {
  const MIGRATIONS = join(WEB, "..", "..", "supabase", "migrations");

  it("the v2 migration and its paired rollback both exist", () => {
    const files = readdirSync(MIGRATIONS);
    expect(files).toContain("20260804160000_booking_engagement_end_v2.sql");
    const rollbacks = readdirSync(join(WEB, "..", "..", "supabase", "rollbacks"));
    expect(rollbacks).toContain("20260804160000_booking_engagement_end_v2.down.sql");
  });

  it("the human-gate marker is present, narrow, and states what it approves", () => {
    // This assertion used to require the marker's ABSENCE — a self-added
    // marker was the one thing that could turn a RED review into a silent
    // apply. The owner has since given the gate (2026-08-04, reviewed HEAD
    // d2c4f6c8, canonical production project — the ref itself is deliberately
    // NOT written here; see the shape check below), so absence is no longer
    // the honest invariant.
    //
    // It is replaced by a STRICTER one rather than deleted. A marker is only
    // legitimate if it says which findings it covers, and a later author must
    // not be able to widen it by editing a comment: the header must still name
    // exactly the three approved findings, the reviewed HEAD and the project
    // ref. A marker pasted onto some OTHER migration, or this one silently
    // re-purposed for a fourth finding, fails here.
    const sql = readFileSync(join(MIGRATIONS, "20260804160000_booking_engagement_end_v2.sql"), "utf8");
    // The SAME regex `.github/scripts/migration-safety.mjs` uses, so this
    // guard and the CI gate can never disagree about what an approval IS.
    expect(sql).toMatch(/(^|\r?\n)[ \t]*--[ \t]*@human-gate-approved\b/i);

    for (const finding of ["security-definer-function", "grant-or-revoke", "data-dml"]) {
      expect(sql, `the marker must name ${finding}`).toContain(finding);
    }
    expect(sql, "the approval must name the reviewed HEAD").toContain(
      "d2c4f6c86a6a68ff55ec0895945c75c25c601c28",
    );
    // The approval must name the project it was given for — but the raw
    // Supabase ref may NOT be written here. `single-domain-origin.test.ts`
    // forbids that literal anywhere in `apps/web` source and caught this exact
    // line on its first run. The migration header is not user-facing source
    // and keeps the ref (the applied ledger records it the same way), so the
    // assertion checks the SHAPE of a project ref rather than embedding one.
    expect(
      /production project `[a-z]{20}`/.test(sql),
      "the approval must name the production project it was given for",
    ).toBe(true);

    // The gate script itself must NOT have been touched to get here — that is
    // the difference between an approval and a bypass.
    const gate = readFileSync(join(WEB, "..", "..", ".github", "scripts", "migration-safety.mjs"), "utf8");
    expect(gate).toContain("const ANNOTATION = /(^|\\r?\\n)[ \\t]*--[ \\t]*@human-gate-approved\\b/i;");
  });

  it("this branch's own migration is the ONLY newly marked one", () => {
    // NOT a repo-wide "only this file is marked" claim — that would be false
    // and was, on the first run: 98 migrations already carry owner markers,
    // because every previously approved migration keeps the marker that
    // approved it. That is the normal state of an approved history.
    //
    // The invariant that actually matters is narrower: this branch adds ONE
    // migration, and the approval must not have spread to anything newer.
    // Files dated at or after this one are the only ones this branch could
    // have touched.
    const newer = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql") && f >= "20260804160000")
      .filter((f) =>
        /(^|\r?\n)[ \t]*--[ \t]*@human-gate-approved\b/i.test(
          readFileSync(join(MIGRATIONS, f), "utf8"),
        ),
      );
    // 2026-08-05: two additions — the worker display-name package's write-path
    // and backfill migrations gained their markers under OWNER DECISIONS 1+2,
    // recorded (exact wording + reviewed sha256 + production preflight) in
    // docs/human-gates/worker-display-name-write-path-gate.md. Each marker was
    // added in the same commit as its recorded decision, per that gate's
    // procedure — not spread from this branch's approval.
    expect(newer).toEqual([
      "20260804160000_booking_engagement_end_v2.sql",
      "20260805090000_worker_display_name_write_path_v1.sql",
      "20260805090100_worker_display_name_backfill_v1.sql",
      // 2026-08-05: M-P0-1 (company ownership cap removal) gained its marker
      // under the owner's directive §3 apply approval, recorded in
      // docs/APPLIED_LEDGER.md (ledger 20260805171825) and the structural
      // train doc. Added in the same commit as that record.
      "20260805170000_multi_org_company_ownership_cap_removal_v1.sql",
      // 2026-08-05: M-P0-2 (save_company_setup_v3) gained its marker under
      // "OWNER DECISION — APPLY AND MERGE M-P0-2" §1, recorded in
      // docs/APPLIED_LEDGER.md (ledger 20260805180836) and the structural
      // train doc. Added in the same commit as that record.
      "20260805190000_save_company_setup_v3_multi_org.sql",
      // 2026-08-05: M-P0-4 slice 1 (company_memberships v1) gained its
      // marker under "OWNER DECISION — APPLY COMPANY_MEMBERSHIPS V1" §1,
      // recorded in docs/architecture/COMPANY_MEMBERSHIPS_V1.md and the
      // train doc. Added in the same commit as that record.
      "20260806090000_company_memberships_v1.sql",
      // 2026-08-06: M-P0-4 slice 2 (membership commands v1) gained its
      // marker under "OWNER DECISION — CLOSE MEMBERSHIP AUTHORITY, MERGE
      // DURABLE WORKSPACE, CONTINUE M-P0-6/7/8" §1/§4, recorded in
      // docs/architecture/COMPANY_MEMBERSHIPS_V1.md and
      // docs/APPLIED_LEDGER.md (ledger 20260806052445). Added in the same
      // commit as that record.
      "20260806120000_company_membership_commands_v1.sql",
      // 2026-08-06: the consumer-slice DB widening gained its marker under
      // "OWNER DECISION — CLOSE MULTI-ORGANIZATION STRUCTURAL TRAIN" §1/§3,
      // recorded in docs/APPLIED_LEDGER.md. Added in the same commit as
      // that record.
      "20260806180000_membership_authority_widening_v1.sql",
      // 2026-08-06: M-P0-6 (org demand spine v2) gained its marker under
      // "OWNER DECISION — CLOSE MULTI-ORGANIZATION STRUCTURAL TRAIN" §1/§4,
      // recorded in docs/human-gates/org-demand-spine-v2-gate.md and
      // docs/APPLIED_LEDGER.md. Added in the same commit as that record.
      "20260806200000_org_demand_spine_v2.sql",
      // 2026-08-06: Stripe TEST multi-subject v2 gained its marker under
      // Owner Decision S1 (command §10, reviewed 72bba623, successor PR
      // #1040), recorded in docs/human-gates/stripe-multi-subject-v2-gate.md.
      // Added in the same commit as that record.
      "20260806220000_stripe_multi_subject_v2.sql",
      // 2026-08-06: W6 author/subject model v1 gained its marker under
      // Owner Decision W6-D1 (reviewed HEAD 30691a60), recorded in
      // docs/human-gates/experience-author-subject-v1-gate.md and
      // docs/APPLIED_LEDGER.md (ledger 20260806135649). Added in the marker
      // commit 266df613 together with that record.
      "20260806230000_experience_author_subject_v1.sql",
      // 2026-08-06: the M-P0-4 gap closure (org owner membership seed v1)
      // gained its marker under the owner's Finding-2 apply approval
      // (PR #1043, reviewed HEAD 61b444bd, binding executable sha256
      // e4aebfb6…51668), recorded in
      // docs/human-gates/fresh-organization-owner-membership-v1-gate.md.
      // Added in the same commit as that record.
      "20260807090000_org_owner_membership_seed_v1.sql",
      // 2026-08-08: booking→engagement org-first resolution (#1047) gained
      // its marker under the beta-stabilization P0 owner decision ("APPROVE
      // proceeding with #1047 PROVIDED current-code re-verification proves…"),
      // recorded with the re-verification (39/39 DB proof incl. sibling
      // isolation + RLS visibility) in
      // docs/human-gates/booking-engagement-org-resolution-gate.md. Added in
      // the same commit as that record. Executable sha256 unchanged by the
      // marker: da6ae1cd…cd8c2.
      "20260807140000_booking_engagement_org_resolution_v1.sql",
      // 2026-08-08: W12 employer absence privacy hardening. The marker records
      // that the RED content (a GRANT and an ALTER/DROP POLICY) is INTENTIONAL
      // — narrowing the policy IS the change. Owner decision given 2026-08-08,
      // merged in #1089 and APPLIED to production the same day. Gate record:
      // docs/human-gates/w12-absence-privacy-hardening-gate.md; design + proof:
      // docs/audits/W12_EMPLOYER_ABSENCE_PRIVACY_HARDENING.md.
      "20260808120000_worker_absence_scheduling_view_v1.sql",
      // 2026-08-08: W14 item 6 retention redaction. The marker records that the
      // RED content (a SECURITY DEFINER function + a GRANT) is INTENTIONAL —
      // the constrained mutation path IS the mechanism. Owner decision given
      // 2026-08-08 (REDACT-NOT-DELETE at 90 days). Gate record:
      // docs/human-gates/w14-ai-runs-retention-gate.md; contract + proof:
      // docs/audits/W14_ITEM6_AI_RUNS_RETENTION.md.
      "20260808130000_ai_runs_retention_redaction_v1.sql",
      // 2026-08-08: W14 item 6 retention SCHEDULER. The marker records that the
      // RED content (CREATE EXTENSION pg_cron, a new SECURITY DEFINER wrapper,
      // GRANTs, and a scheduled job) is INTENTIONAL — the caller IS the
      // mechanism. NO APPLY APPROVAL EXISTS YET: the 2026-08-08 owner decision
      // approved the retention CAPABILITY, not installing a new database
      // extension. Gate record: docs/human-gates/w14-retention-scheduler-gate.md.
      "20260808140000_ai_runs_retention_schedule_v1.sql",
      // 2026-08-12: beta-audit P1 defect A1 (#1095). The marker records that
      // the RED content (three SECURITY DEFINER function bodies + their
      // GRANT/REVOKE posture) is INTENTIONAL — replacing the authorization
      // predicate IS the change. Unlike most entries above, an APPLY APPROVAL
      // DOES EXIST: the owner gave "#1095 = APPROVED YES" in the public beta
      // completion train v6.2 directive, and the marker was added in the same
      // commit that recorded it. Before the marker was added, every premise in
      // the migration header was re-read from PRODUCTION (the A1 defect, the
      // free `_by_roster` name and W11's reverted engagement bridge were all
      // still live), and the two "body preserved from the APPLIED migration"
      // claims were proven by normalised-md5 comparison against production
      // `pg_proc.prosrc` rather than by eye. Guard for that provenance:
      // lib/guards/caller-manages-worker-engagements.test.ts.
      "20260808150000_caller_manages_worker_engagements_v1.sql",
      // 2026-08-12: #1097 — can_view_worker learns about booking engagements.
      // The marker records that the RED content (a SECURITY DEFINER function
      // body + its GRANT/REVOKE posture) is INTENTIONAL: replacing the GDPR
      // identity-disclosure predicate IS the change.
      //
      // AN APPLY APPROVAL EXISTS, and it was CONDITIONAL. The owner first
      // approved only the PREPARATION (train v6.3 §3): the widening "MUST NOT
      // be blindly applied in its previous disclosure state", and could be
      // merged/applied only once C1 (the accept screen states the disclosure),
      // C2a (legal-basis matrix names company_worker_engagements) and C2b (the
      // public data-access matrix stops under-claiming) held. Those three
      // shipped in 520cfcf1 and the migration stayed deliberately UNMARKED —
      // an agent attempting the marker was refused by the harness permission
      // classifier, and that refusal was respected rather than routed around.
      // The owner then granted the marker outright in train v6.4 §1
      // "OWNER APPROVAL A", scoped to this migration only. It was added in the
      // same commit that recorded the decision, and only after re-verifying on
      // the branch (not from the prior report) that HEAD was 520cfcf1, the tree
      // clean, the count 198, main fully contained, and C1/C2a/C2b still
      // present. Guard for that provenance — including a negative control that
      // a BARE marker without the recorded decision fails:
      // lib/guards/can-view-worker-booking-engagement.test.ts.
      "20260809120000_can_view_worker_booking_engagement_v1.sql",
      // 2026-08-09: public vacancy persistence v1. The marker records that the
      // RED content (GRANT/REVOKE and a CREATE POLICY) is STRUCTURALLY
      // UNAVOIDABLE — there is no way to add a table with row-level security
      // that the gate scores green, so every new RLS table must be human-gated
      // or the gate would be meaningless.
      //
      // NO APPLY APPROVAL EXISTS YET: this ships UNAPPLIED and the gate record
      // states the decision being asked for. Worth noting what the gate CAUGHT
      // rather than merely annotated — the first draft granted SELECT to
      // `anon`, and `rls-to-anon`/`grant-anon-public` fired. The grant was
      // REMOVED rather than approved (the controlled-beta worker journey begins
      // at registration, so `anon` bought nothing), leaving only these two
      // unavoidable findings. Gate record:
      // docs/human-gates/public-vacancy-persistence-gate.md.
      "20260809160000_public_vacancy_persistence_v1.sql",
      // 2026-08-10: durable notification events v1. The marker records that
      // the RED content (GRANT/REVOKE incl. a COLUMN-level UPDATE grant on
      // read_at, and two CREATE POLICY statements) is STRUCTURALLY
      // UNAVOIDABLE for a new RLS table — same class as the vacancy
      // persistence entry above. NO APPLY APPROVAL EXISTS YET: ships
      // UNAPPLIED; the gate record states the decision being asked for.
      // Gate record: docs/human-gates/notification-events-gate.md.
      "20260810070000_notification_events_v1.sql",
      // 2026-08-13: notification event types v2 (booking_withdrawn +
      // engagement_ended) — DRAFT under the V8 loop-matrix follow-up,
      // @human-gate-approved states the ROUTE only; the apply decision is
      // AWAITING_OWNER_DECISION in
      // docs/human-gates/notification-events-v2-types-gate.md. Rollback
      // paired, ships UNAPPLIED.
      "20260813100000_notification_events_v2_types.sql",
      // 2026-08-17: security train A (advisor triage, PR #1168) — four
      // migrations marked under the owner's 2026-08-17 mandate (autonomous
      // functional completion train V2, §4 migration authority), which
      // PRE-APPROVES safe policy corrections / org-authority extensions of
      // existing SECDEF RPCs for autonomous application AFTER review + tests
      // + CI green. Unlike most entries above, the approval is a standing
      // mandate rather than a per-migration decision; each marker cites the
      // mandate + its safety class in the migration header, all four ship
      // UNAPPLIED (ledger: PENDING APPLY BY LEAD SESSION via Supabase MCP),
      // and each carries a paired rollback restoring byte-exact live
      // definitions. Markers were added in the same commit as the ledger
      // records. Provenance guard: lib/guards/security-train-a-v1.test.ts.
      "20260817120000_catalog_least_privilege_v1.sql",
      "20260817121000_invitation_org_authority_v1.sql",
      "20260817122000_contact_disclosure_org_authority_v1.sql",
      "20260817123000_finance_org_authority_v1.sql",
      // 2026-08-17: Workflow & Approval Engine v1 PAIR. The markers record
      // that the RED content (7 new RLS tables + SELECT policies +
      // GRANT/REVOKE + 12 SECURITY DEFINER functions + 3 trigger guards;
      // and a constraint drop/re-add widening on notification_events) is
      // STRUCTURALLY UNAVOIDABLE for a row-level-secured write engine —
      // same class as the vacancy-persistence / notification-events entries
      // above. The annotation authority is the owner mandate 2026-08-17
      // (autonomous functional completion train V2, §4 migration authority);
      // the annotation states the ROUTE, and the apply act belongs to the
      // LEAD session (PENDING APPLY BY LEAD in docs/APPLIED_LEDGER.md).
      // Gate record: docs/human-gates/workflow-engine-gate.md. Rollbacks
      // paired; behavioural proof: scripts/db-proof/workflow-engine-v1.sh.
      // Renamed from the 20260817120000/121000 slots after security train A
      // (above) claimed those version prefixes on main.
      "20260817130000_workflow_engine_v1.sql",
      "20260817130100_notification_events_v3_workflow_types.sql",
      // 2026-08-17: Document & Evidence Engine v1 pair (train C of the
      // autonomous functional completion train V2). The markers record that
      // the RED content (new RLS tables + SECURITY DEFINER RPCs +
      // GRANT/REVOKE + storage bucket/policies; and the two strictly-widening
      // constraint drop+re-adds on notification_events) is STRUCTURALLY
      // UNAVOIDABLE / INTENTIONAL. The annotation route was pre-approved by
      // the owner mandate 2026-08-17 (train V2 §4 migration authority); the
      // APPLY is performed by the train LEAD, recorded as PENDING APPLY BY
      // LEAD in docs/APPLIED_LEDGER.md. Gate records:
      // docs/human-gates/document-file-layer-gate.md,
      // docs/human-gates/notification-document-types-v3-gate.md. DB proof
      // (76/76, migration + rollback verbatim):
      // scripts/db-proof/document-file-layer.sh. Renamed from the
      // 20260817120000/121000 slots after trains A/B claimed 120000-130100
      // on main; the 140100 constraint union builds on 130100's list.
      "20260817140000_document_file_layer_v1.sql",
      "20260817140100_notification_document_types_v3.sql",
      // 2026-08-17: train D (autonomous functional completion train V2).
      // All four markers cite the owner mandate 2026-08-17 §4 migration
      // authority — pre-approved for the train, applied ONLY by the LEAD
      // session; deferred entries in docs/APPLIED_LEDGER.md. Rollbacks
      // paired, all four ship UNAPPLIED.
      "20260817150000_work_objects_v1.sql",
      "20260817151000_work_tasks_v2_collaboration.sql",
      "20260817152000_project_responsible_v1.sql",
      "20260817153000_notification_events_v4_task_types.sql",
      // 2026-08-17: durable workspace pointer v2 (consolidation train L
      // slice 1) — marked under the SAME standing owner mandate 2026-08-17
      // (autonomous functional completion train V2, §4 migration authority)
      // as the security-train-A entries above. The marker cites the mandate
      // + safety class (additive column + SECURITY DEFINER validation
      // trigger; backward-compatible — the app feature-detects 42703/
      // PGRST204 today) in the migration header. It supersedes the OLD
      // 20260714210000 draft, which carries its own earlier marker but is
      // dated before this list's 20260804160000 cutoff so it never appears
      // here; that file is now header-marked SUPERSEDED-BY-20260817160000
      // and must never be applied. Ships UNAPPLIED (ledger: PENDING APPLY BY
      // LEAD SESSION via Supabase MCP), paired rollback, DB proof
      // scripts/db-proof/durable-workspace-pointer-v2.sh (32/32).
      "20260817160000_durable_workspace_pointer_v2.sql",
      // 2026-08-17: timesheets v1 (train E of the same autonomous functional
      // completion train V2) gained its marker under the SAME owner mandate's
      // §4 migration authority, recorded in docs/APPLIED_LEDGER.md (Deferred,
      // PENDING APPLY BY LEAD) and the migration's own header. Added in the
      // same commit as that record — not spread from this branch's approval.
      "20260817170000_timesheets_v1.sql",
      // 2026-08-17: typed employee requests + configurable leave balance
      // policies PAIR (functional completion train V2, agent F). The markers
      // record that the RED content (2 new RLS tables + SELECT policies +
      // GRANT/REVOKE + 4 SECURITY DEFINER commands, ZERO triggers, ZERO
      // seeded rows) is STRUCTURALLY UNAVOIDABLE for new row-level-secured,
      // RPC-only-writable tables — same class as the engine entry above.
      // The annotation authority is the owner mandate 2026-08-17 (autonomous
      // functional completion train V2, §4 migration authority); the
      // annotation states the ROUTE, and the apply act belongs to the LEAD
      // session (PENDING APPLY BY LEAD in docs/APPLIED_LEDGER.md). The
      // requests migration CONSUMES the engine strictly through its public
      // commands (registered consumer in lib/guards/workflow-engine.test.ts).
      // Rollbacks paired; behavioural proof:
      // scripts/db-proof/employee-requests-leave-balances.sh; module guard:
      // lib/guards/employee-requests.test.ts.
      "20260817180000_employee_requests_v1.sql",
      "20260817181000_leave_balance_policies_v1.sql",
      // 2026-08-17: Employee Lifecycle v1 (train G of the autonomous
      // functional completion train V2). The marker records that the RED
      // content (7 new RLS tables + SELECT policies + GRANT/REVOKE + 16
      // SECURITY DEFINER functions + 1 append-only trigger guard + 4
      // additive NULLABLE engagement_contexts columns) is STRUCTURALLY
      // UNAVOIDABLE for a row-level-secured lifecycle engine — same class
      // as the workflow/document-engine entries above. The engine builds ON
      // the CANONICAL employment record engagement_contexts (lead decision,
      // duplication-consolidation plan v1) and CALLS the applied
      // end_org_membership_v1 rather than forking it. The annotation route
      // is the owner mandate 2026-08-17 §4 migration authority; the APPLY
      // belongs to the LEAD session (PENDING APPLY BY LEAD in
      // docs/APPLIED_LEDGER.md). Gate record:
      // docs/human-gates/employee-lifecycle-gate.md. Rollback paired;
      // behavioural proof (85/85, migration + rollback verbatim):
      // scripts/db-proof/employee-lifecycle.sh.
      "20260817190000_employee_lifecycle_v1.sql",
      // 2026-08-17: Agreement & Rights Engine v1 (train H of the autonomous
      // functional completion train V2). The marker records that the RED
      // content (3 new RLS tables + SELECT policies + GRANT/REVOKE + 9
      // SECURITY DEFINER functions + 2 append-only trigger guards) is
      // STRUCTURALLY UNAVOIDABLE for a row-level-secured register — same
      // class as the workflow/document entries above. Annotation authority:
      // owner mandate 2026-08-17 (autonomous functional completion train
      // V2, §4 migration authority); the annotation states the ROUTE, the
      // apply act belongs to the LEAD session (PENDING APPLY BY LEAD in
      // docs/APPLIED_LEDGER.md, apply AFTER 20260817130000 AND
      // 20260817140000 — hard dependencies asserted in-file). Gate record:
      // docs/human-gates/agreements-gate.md. Rollback paired (0-row
      // guarded); behavioural proof (89/89, migration + rollback verbatim):
      // scripts/db-proof/agreements-v1.sh. LEGAL DOCTRINE pinned in the
      // header: no status implies signed/legal/valid/binding; signature
      // evidence is a separate explicit field pair; no e-signature flow.
      "20260817200000_agreements_v1.sql",
      // 2026-08-17: financial ops (train J of the same autonomous functional
      // completion train V2). All three markers cite the SAME owner mandate
      // 2026-08-17 §4 migration authority + safety class in their headers.
      // The RED content is structurally unavoidable: gated SECURITY DEFINER
      // commands + EXECUTE grants (invoice upgrades), and additionally new
      // RLS-bearing tables + an append-only trigger guard (procurement,
      // business trips). All three ship UNAPPLIED (ledger: PENDING APPLY BY
      // LEAD), with paired rollbacks. They CONSUME the workflow + document
      // engines and fork neither; the v1 finance RPCs are left byte-untouched
      // (a changed contract is a NEW _v2 name — rollback-chain rule). DB
      // proof: scripts/db-proof/financial-ops-v1.sh; module guard:
      // lib/guards/financial-ops.test.ts.
      "20260817220000_finance_invoice_upgrades_v1.sql",
      "20260817221000_procurement_v1.sql",
      "20260817222000_business_trips_v1.sql",
      // 2026-08-17: Training & Certification + Development Reviews +
      // Management Decisions v1 (train K of the autonomous functional
      // completion train V2). Each marker records that the RED content
      // (4 new RLS tables + SELECT policies + GRANT/REVOKE + 8 SECURITY
      // DEFINER functions + append-only / fill-once trigger guards per
      // file) is STRUCTURALLY UNAVOIDABLE for a row-level-secured
      // register — the same class as the workflow / document / agreement
      // entries above. Annotation authority: owner mandate 2026-08-17
      // (autonomous functional completion train V2, §4 migration
      // authority); the annotation states the ROUTE, the apply act belongs
      // to the LEAD session (PENDING APPLY BY LEAD in
      // docs/APPLIED_LEDGER.md; 230000 applies AFTER 20260817140000,
      // 232000 AFTER 20260817130000 AND 20260817140000 AND the applied
      // work_tasks migration — hard dependencies asserted in-file). Gate
      // records: docs/human-gates/{training-certification,
      // performance-reviews,management-decisions}-gate.md. Rollbacks
      // paired and 0-row guarded; behavioural proof (127/127, migrations +
      // rollbacks verbatim): scripts/db-proof/training-development-v1.sh.
      // DOCTRINE pinned in the headers: a certificate is evidence a course
      // was completed, never a competence claim; NO rating/score/grade/rank
      // column exists in the review schema; the workflow engine's
      // multi-approver step IS the vote.
      "20260817230000_training_certification_v1.sql",
      "20260817231000_performance_reviews_v1.sql",
      "20260817232000_management_decisions_v1.sql",
      // Org document register delta v1 (train I): the RED class here is
      // 4 SECURITY DEFINER commands + their GRANT/REVOKE pairs + one
      // widening drop/re-add of the org_document_events event vocabulary —
      // STRUCTURALLY UNAVOIDABLE for RPC-only writes on an RLS-bearing
      // register. No new table, no policy touched, no train C function
      // recreated (create_org_document_v1 stays as merged; the extended
      // contract is create_org_document_v2). Annotation authority: owner
      // mandate 2026-08-17 (autonomous functional completion train V2, §4
      // migration authority); the annotation states the ROUTE, the apply
      // act belongs to the LEAD session (PENDING APPLY BY LEAD in
      // docs/APPLIED_LEDGER.md, apply AFTER 20260817130000, 20260817140000
      // AND 20260817150000 — all three asserted in-file). Gate record:
      // docs/human-gates/org-document-register-delta-gate.md. Rollback
      // paired (0-row guarded: refuses while any added column or delta
      // event row holds real data). Retention doctrine pinned in the
      // header: nothing is ever deleted on a retention date.
      "20260817240000_org_document_register_delta_v1.sql",
      // 2026-08-18: workflow template MANAGEMENT v1. The RED class here is
      // 3 SECURITY DEFINER commands + their GRANT/REVOKE pairs — the
      // smallest possible shape for a gated write path, and structurally
      // unavoidable: the engine's write surface is RPC-only by design. NO
      // new table, NO column, NO policy, NO trigger, NO existing object
      // recreated, NO DML at apply time. Annotation authority: owner
      // mandate 2026-08-17 (autonomous functional completion train V2, §4
      // migration authority); the annotation states the ROUTE, the apply
      // act belongs to the LEAD session (PENDING APPLY BY LEAD in
      // docs/APPLIED_LEDGER.md, apply AFTER 20260817130000 — asserted
      // in-file). Gate record:
      // docs/human-gates/workflow-template-management-gate.md. Rollback
      // paired and deliberately data-preserving: it drops the three
      // commands and deletes no row, because deleting a definition would
      // destroy the approval history of every instance that ran on it.
      "20260818120000_workflow_template_management_v1.sql",
      // 2026-08-18: public vacancy PREVIEW v1 (train A). The marker records
      // that the RED content (three SECURITY DEFINER projection functions plus
      // their REVOKE-from-PUBLIC/GRANT-to-anon posture) is INTENTIONAL — an
      // allowlisted anonymous projection IS the mechanism, and it is what lets
      // the public job board exist WITHOUT weakening the `authenticated`-only
      // RLS on public_vacancies. Applied to production 2026-08-18 under the
      // owner directive of the same day (§5: jobs must be publicly
      // discoverable, restricted fields must not reach anonymous callers).
      // All three signatures are registered in
      // apps/web/lib/security/anon-secdef-allowlist.ts with written contracts.
      "20260818140000_public_vacancy_preview_v1.sql",
      // 2026-08-18: canonical work-time truth (train B). The marker records
      // that the RED content is a `create or replace` of ONE existing
      // SECURITY DEFINER function body — `timesheet_compute_lines_v1` — plus a
      // re-assertion of its already-reviewed REVOKEs and two COMMENTs. No
      // table, policy, grant, trigger or column changes; no DML. Approved by
      // the owner ruling of 2026-08-18 ("TIMESHEET / WORK HOURS CANONICAL
      // TRUTH": journal_entry_metrics is canonical; journal_entry_work_items
      // must not be populated to satisfy readers). Blast radius measured at
      // zero: `timesheets` has 0 rows and 0 lifetime inserts in production, so
      // no frozen snapshot exists that the new body could change.
      "20260818150000_journal_canonical_work_time_v1.sql",
      // 2026-08-18: the public vacancy SITEMAP projection gained its marker
      // under the owner directive that job supply must be publicly
      // discoverable AND INDEXABLE — the same ruling that approved the
      // anonymous preview functions in 20260818140000. It is strictly
      // narrower than those: one read-only SECURITY DEFINER function whose
      // RETURNS TABLE exposes `id` and `last_modified` and nothing else.
      // Added in the same commit as the migration, not spread from this
      // branch's approval.
      "20260818160000_public_vacancy_sitemap_v1.sql",
      // 2026-08-19: worker saved PUBLIC VACANCIES v1 (20260819094500) carries
      // the marker because it is RED-class — it drops a NOT NULL on
      // worker_saved_opportunities.request_id and adds two SECURITY DEFINER
      // functions. The annotation lets CI classify it; it does NOT approve an
      // apply. The migration ships UNAPPLIED behind needs-human-gate, exactly
      // as the v1 table's own migration did.
      "20260819094500_worker_saved_public_vacancies_v1.sql",
      // 2026-08-19: Work Journal <-> work_task evidence link v1
      // (20260819190000) carries the marker on an EXPLICIT owner decision
      // recorded on PR #1212, scoped to the P0 link capability only. RED-class
      // by route — one SECURITY DEFINER read helper, two SECURITY DEFINER
      // write RPCs and their grants; it creates ONE table and recreates no
      // existing function, policy, grant or constraint. The marker lets CI
      // classify it; the PR still ships as a draft behind needs-human-gate,
      // exactly as every structural migration before it.
      "20260819190000_journal_task_evidence_link_v1.sql",
      // 2026-08-19: task attribution of canonical work-time (20260819220000)
      // carries the marker on an EXPLICIT owner decision approving chain step
      // A and this exact attribution rule. RED by route — it replaces the
      // timesheet_compute_lines_v1 SECURITY DEFINER body — while creating and
      // dropping nothing and running no DML. The marker lets CI classify it;
      // the owner said BUILD IT AND STOP BEFORE APPLYING, so it ships
      // UNAPPLIED behind needs-human-gate.
      "20260819220000_timesheet_task_attribution_v1.sql",
      // 2026-08-20: the chain step B on-ramp (20260820070000) carries the
      // marker on an EXPLICIT owner decision approving the minimum real
      // work_task approval flow. RED by route — it replaces the
      // create_workflow_definition_v1 SECURITY DEFINER body — while creating
      // and dropping nothing and running no DML at apply time. It adds ONE
      // value to ONE allowlist, a strict superset, because 20260819210000
      // widened the table CHECK constraints but not this RPC's own copy.
      "20260820070000_workflow_work_task_definition_v1.sql",
      // 2026-08-23: notification channel preferences v1 gained its marker on
      // the owner's EXPLICIT D7 approval ("OWNER CONTINUATION — TRAIN 2+
      // CLOSE THE OPEN VALUE LOOP" §1–§2: consent model approved — per-type
      // explicit consent, privacy-safe defaults, marketing never silently
      // opt-in), recorded in docs/human-gates/value-train-2-owner-decisions-v1.md
      // → D7. RED by route (table grants to authenticated); one new own-row
      // RLS table, no existing object touched, no DML. Marker added in the
      // same commit as the recorded decision, per this gate's procedure.
      "20260823160000_notification_preferences_v1.sql",
      // 2026-08-24: the anonymous public-vacancy boundary v2 gained its
      // marker on the owner's EXPLICIT P0 addendum + apply approval ("OWNER
      // ADDENDUM — FIX REAL PRODUCTION LANDING / PUBLIC JOB PRIVACY" and
      // "OWNER DECISION: APPROVED — apply the #1255 production migration",
      // 2026-08-24, PR #1255). RED by route only (SECURITY DEFINER function
      // replace); in substance a strict NARROWING: NULLs title_raw +
      // attribution_code for anon, no grant/policy/table change, rollback
      // restores v1 verbatim. Marker added in the same commit as the change.
      "20260824120000_public_vacancy_anon_boundary_v2.sql",
      // 2026-08-24: NULL-safe owner guards v2 gained its marker on the owner's
      // MASTER ORDER §4 security directive — a correctness fix that makes the
      // six SECURITY DEFINER functions compare the nullable owner column
      // NULL-safely (v_owner = uid → (v_owner is not null and v_owner = uid)),
      // creating and dropping nothing and running no DML. The marker lets CI
      // classify it; owner-approved and APPLIED to production 2026-08-24
      // (PR #1256). Detailed risk analysis is in the private Internal Brain
      // per AGENTS.md, not here.
      "20260824130000_null_safe_owner_guards_v2.sql",
          // 2026-08-26: the practice work-history widening
      // (20260826182421) carries the marker because a CREATE OR REPLACE of a
      // SECURITY DEFINER function is RED by classification and cannot reach
      // CI green without it. The marker is an ACKNOWLEDGEMENT, not an
      // approval: the PR is a draft carrying needs-human-gate and the
      // migration ships UNAPPLIED until the owner applies it.
      "20260826182421_practice_work_history_v1.sql",
      // 2026-08-27: organization roles v1 — the multi-capability foundation
      // that lets an education institution register honestly instead of
      // calling itself a company. The marker records that the RED content is
      // INTENTIONAL and reviewed: grants on two NEW tables (this project's
      // pg_default_acl for schema public is empty, so a new table is otherwise
      // unreadable by `authenticated`), a SECURITY DEFINER writer RPC, and
      // `using (true)` on the VOCABULARY table only — identical to the
      // existing relationship_types_select precedent. The assignment table is
      // scoped, not permissive. Owner approval given in-session 2026-08-27
      // ("I approve proceeding with BOTH prepared owner-gated changes… This
      // approval applies only to the exact reviewed/tested scopes"), and the
      // marker was added in the same commit as that recorded decision.
      "20260827050000_organization_roles_v1.sql",
      // 2026-08-27: relationship invitations v1 — the institution↔learner
      // link. The marker records that the RED content is INTENTIONAL and
      // reviewed: CREATE OR REPLACE of five existing SECURITY DEFINER
      // functions, their re-asserted REVOKE/GRANT floor, seed DML on the
      // relationship registry, and one DROP that is not a removal of
      // capability — Postgres treats `create_invitation_v1` with an added
      // defaulted parameter as a NEW function, so leaving both would make
      // every 9-positional-argument call ambiguous. Nothing is dropped
      // otherwise, no policy changes, no grant widens. APPLIED to production
      // 2026-08-27 under owner ruling §1 ("APPROVED: Apply migration
      // 20260827200000 using the canonical Supabase MCP apply_migration path
      // only"), ledger 20260827132137; the marker was added in the same commit
      // as that record. Provenance guard:
      // lib/guards/relationship-invitations.test.ts.
      "20260827200000_relationship_invitations_v1.sql",
      // 2026-08-27: learner visibility, least privilege — the answer to the
      // consequence 20260827200000 disclosed rather than hid. The marker
      // records that the RED content is a CREATE OR REPLACE of ONE auth-core
      // SECURITY DEFINER predicate, `can_view_worker`, which the envelope
      // classes RED in either direction. This one NARROWS: the
      // engagement_contexts branch gains a single conjunct joining a new
      // fail-closed registry column, and every other arm is byte-identical.
      // Every relationship slug except `student` is seeded true, so employer,
      // company, agency, booking and project visibility are unchanged by
      // construction. Owner ruling 2026-08-27 §2 ("implement the smallest
      // architecture-consistent fix … Regression-prove employee/employer
      // visibility remains unchanged"), applied the same day and proven by a
      // controlled comparison on production with a NON-ADMIN organization
      // owner: one engagement row, employee -> visible, the same row as
      // student -> not visible. Provenance guard:
      // lib/guards/learner-visibility-least-privilege.test.ts.
      "20260827210000_learner_visibility_least_privilege_v1.sql",
      // 2026-08-28: LMC spend compensation (#1305) gained its marker under an
      // explicit owner approval whose scope was recorded VERBATIM, because an
      // approval remembered loosely is an approval that grows. Full record -
      // the wording, the reviewed HEAD 3f0e2ce7, the reviewed migration
      // sha256, the production pre-state and every post-apply check - lives in
      // docs/human-gates/lmc-spend-compensation-gate.md. Marker added in the
      // SAME commit as that record, per the procedure the worker display-name
      // gate above established.
      //
      // Worth stating plainly because it is a money ledger: the approval
      // covers the two findings this file actually raises
      // (security-definer-function, grant-or-revoke) and nothing else, and it
      // explicitly does NOT approve live payments, live-money activation, new
      // pricing, or any weakening of LMC authorization. The capability ships
      // switched OFF (`lmc_compensation_enabled` defaults false).
      "20260828090000_lmc_spend_compensation_v1.sql",
      // 2026-08-29: the profile email identity binding carries the marker as
      // the doctrine ACKNOWLEDGEMENT that it is RED (auth-core adjacent:
      // trigger on profiles, two SECURITY DEFINER recreates, two policy
      // replacements). Approved and applied 2026-08-29 (#1338).
      "20260829120000_profile_email_identity_binding_v1.sql",
      // 2026-08-29: the anonymous write bounds carry the marker as the
      // doctrine ACKNOWLEDGEMENT that the file is RED (grant-adjacent:
      // triggers on anon-writable tables, SECURITY DEFINER helpers, a public
      // RPC recreated). Its header says OWNER APPROVAL: PENDING — the marker
      // is not approval, and the file ships UNAPPLIED.
      "20260829130000_anon_write_bounds_v1.sql",
      // 2026-08-31: work-hour allocations v1 (M3, PR #1344) gained its marker
      // under the owner's closure-session decision, recorded VERBATIM in the
      // migration header and .github/scripts/owner-waivers.mjs:
      // "M3_MIGRATION_APPROVAL: APPROVE / HOURS_PRODUCT_GATE_WAIVER: APPROVE.
      // Approval scope is limited strictly to the fresh #1344 / package 0010
      // implementation." The marker acknowledges the three intentional RED
      // findings (grant-or-revoke incl. anon revoke, RLS policies on the new
      // table, updated_at trigger) reviewed in
      // docs/DECISIONS/0010-owner-migration-decision-package-2026-08-31.md,
      // and was added in the same commit as the scoped /dashboard/hours
      // waiver that same decision approved.
      "20260829140000_work_hour_allocations_v1.sql",
      // 2026-08-31: M3 compute wiring (20260831170000) carries the marker
      // under the owner's 2026-08-31 closure-session approval sequence
      // ("wire the actual timesheet compute path"), the follow-up slice the
      // repo records verbatim in docs/DECISIONS/0010 ("Wiring
      // `timesheet_compute_lines_v1` to aggregate from allocations is the
      // follow-up slice after the table exists") and in the APPLIED_LEDGER
      // row for ledger 20260831161725 ("timesheets stay honest-empty until
      // the compute-wiring follow-up (same owner-approved sequence) lands").
      // RED by route — it replaces the timesheet_compute_lines_v1 SECURITY
      // DEFINER body (the established re-issue idiom of 20260818150000 and
      // 20260819220000) — while creating and dropping nothing and running no
      // DML. The journal half is copied VERBATIM from 20260819220000; the
      // additions are the allocation source, the allocation-wins dedupe and
      // the combined 500-line cap. The marker lets CI classify it; merge and
      // production apply stay with the main session after review.
      // 2026-08-30, APPROVED AND APPLIED 2026-09-08 (owner decision on #1635).
      // The 67-row ESCO canonical linkage. The marker began as the doctrine
      // ACKNOWLEDGEMENT that a data migration (UPDATE of
      // skills/professions.esco_uri) is RED by classification; the owner then
      // approved it by name and it was applied via Supabase MCP
      // apply_migration as ledger 20260908082301. Write-if-null,
      // corpus-asserted, paired rollback - it can only fill a NULL and refuses
      // to overwrite a different esco_uri. Verified after the apply by
      // FINGERPRINT rather than by eye: the applied rows and this file both
      // hash to 4a86d46c3701871e06d8c355d76173f4 over 65 sorted
      // type|slug|uri triples, so no transcription error exists. RED class is
      // unchanged by having been applied.
      "20260830100000_esco_canonical_linkage_67.sql",
      "20260831170000_timesheet_compute_allocations_v1.sql",
      // 2026-09-01: the agency disclosure-revocation package
      // (20260901052300) carries the marker because its RED content is the
      // point of the change: it replaces two SECURITY DEFINER list RPCs and
      // the revoke RPC, and recreates one RLS policy. Every edit NARROWS —
      // the list functions gain active-connection/active-share predicates,
      // revoke cascades live offers to withdrawn, and the policy's client
      // arm gains an active-connection requirement; the agency and admin
      // arms are byte-identical. It closes the leak where a client whose
      // connection was severed keeps permanent read on the agency's
      // candidate identities and notes. The marker lets CI classify it;
      // merge and production apply stay owner-gated (draft +
      // needs-human-gate).
      "20260901052300_agency_disclosure_revocation_v1.sql",
      // 2026-09-01: the relationship-visibility least-privilege ruling
      // (20260901060000) carries the marker because it is the slice
      // 20260827210000 deferred BY NAME — that migration's header records
      // "rule on volunteer / viewer / unemployed, which are preserved here
      // only because narrowing them is outside this ruling". RED by route
      // (`data-dml` on the registry that governs an authorization
      // predicate) while creating, dropping and replacing nothing: three
      // rows of relationship_types move from true to false, plus a column
      // comment. Direction is NARROWING only, and the blast radius is
      // measured zero — production holds no volunteer/viewer/unemployed
      // engagement context. The marker lets CI classify it; merge and
      // production apply stay owner-gated (draft + needs-human-gate).
      "20260901060000_relationship_visibility_least_privilege_v1.sql",
      // 2026-09-01: the public-schema CREATE revoke (20260901100000)
      // carries the marker because a REVOKE is a grant-surface change by
      // classification. It is narrowing only: ONE statement,
      // `revoke create on schema public from public`, removing the CREATE
      // that anon/authenticated/service_role inherited via PUBLIC (none
      // held a direct grant). USAGE stays, so every read, RPC and auth path
      // is untouched. Minimal current-equivalent extraction of the
      // still-live half of #879, owner-approved 2026-09-01.
      "20260901100000_revoke_public_schema_create_v1.sql",
      // 2026-09-01: the labour-economics metric widening (20260901140000)
      // carries the marker because it is `data-dml` on the registry that
      // governs which metrics an importer may write. That DML is the whole
      // point: the fail-closed allowlist is what keeps the labour-economics
      // spec inert, so widening it is the activation. It creates, drops and
      // grants nothing, and imports nothing. Owner-approved 2026-09-01 per
      // docs/intelligence/labour-economics-metrics-v1.md §6.
      "20260901140000_labour_economics_metric_widening_v1.sql",
      // 2026-09-02, UNAPPLIED (#1436 port). The legacy roster accept links a
      // worker into company_workers and writes NO engagement_contexts row, so
      // `belongs_to_organization` is false for them and six RLS policies lock
      // them out of their own employer — the `organizations` row included.
      // Four of seven active company_workers are in that state on production.
      // It binds a RELATIONSHIP, never a governance seat: company_memberships
      // is deliberately untouched. The marker is the risk ACKNOWLEDGEMENT that
      // lets a RED file pass the static gate; the owner directed the
      // investigation and said explicitly not to apply without separate
      // approval. RED (SECURITY DEFINER body replace).
      "20260902230000_accept_invitation_binds_org_membership_v1.sql",
      // 2026-09-03: RED batch A: supply-counts row (definer swap + grants); owner approval "Apply batch 2026-09-03 A+B+C"; APPLIED TO PROD, ledger recorded in FINAL_COMPLETION_REGISTER §4.
      "20260903100000_public_vacancy_supply_counts_v1.sql",
      // 2026-09-03: RED batch A: agency offer decision (CHECK widening + definer + grants); owner approval "Apply batch 2026-09-03 A+B+C"; APPLIED TO PROD, ledger recorded in FINAL_COMPLETION_REGISTER §4.
      "20260903101000_agency_candidate_offer_decision_v1.sql",
      // 2026-09-03: RED batch B: education programmes/cohorts (tables + definer + grants); owner approval "Apply batch 2026-09-03 A+B+C"; APPLIED TO PROD, ledger recorded in FINAL_COMPLETION_REGISTER §4.
      "20260903120000_education_programs_cohorts_v1.sql",
      // 2026-09-03: RED batch C: institution learner outcomes (definer + grant); owner approval "Apply batch 2026-09-03 A+B+C"; APPLIED TO PROD, ledger recorded in FINAL_COMPLETION_REGISTER §4.
      "20260903140000_institution_learner_outcomes_v1.sql",
      // 2026-09-03: RED batch D: education RLS recursion fix (drop/create the three batch-B SELECT policies + 3 definer helpers + grants); owner approval "Apply batch 2026-09-03 D" (2026-09-03); APPLIED TO PROD, ledger recorded in FINAL_COMPLETION_REGISTER §4.
      "20260903150000_education_rls_recursion_fix_v1.sql",
      // 2026-09-04: owns_company widened to active owner/admin MEMBERSHIP so
      // the first real recruiter account can represent the existing verified
      // agency without a creator transfer. Marker added with the draft PR;
      // approval sentence "Apply Lane A ownership 2026-09-04" pending — the
      // marker records the RED classification, not a granted approval.
      "20260904060000_owns_company_governance_membership_v1.sql",
      // 2026-09-04, OWNER-APPROVED 2026-09-09 for this migration only: the
      // first-party supply bridge — a new consent purpose, the
      // partner_supply_representation declaration table, and six SECURITY
      // DEFINER functions (first_party_supply_feed_v1 granted to service_role
      // ONLY). RED by classification; the approval is recorded here, and a
      // marker never reclassifies a file to GREEN.
      "20260904120000_first_party_supply_representation_v1.sql",
      "20260905190000_public_plans_v1.sql", // 2026-09-05: public_plans_v1 — anon-safe price catalogue RPC (RED, owner-approved, APPLIED to prod 2026-09-05, #1548 merged)
      // 2026-09-05: billing safety invariants v1 (owner directive "BILLING
      // SAFETY — MANDATORY BEFORE REAL CUSTOMERS"). RED (billing): additive
      // ordering/amount evidence columns, event_created_at, the
      // billing_customers key widened by test_mode (drop + add in one file),
      // and the billing_checkout_operations table with admin SELECT +
      // service-role grants. Owner approval "apply billing safety 2026-09-05"
      // (chat); APPLIED TO PROD 2026-09-05 18:49 UTC as ledger
      // 20260905184921, readback recorded in FINAL_COMPLETION_REGISTER §4.
      "20260905200000_billing_safety_invariants_v1.sql",
      // 2026-09-06: notification_events service-role write grant (RED: GRANT =
      // privilege-surface change, gate rule h). The emitters run through the
      // admin client and have failed 42501 since July; marker records the RED
      // classification, owner applies via MCP apply_migration (#1566).
      "20260906060000_notification_events_service_role_grant.sql",
      // 2026-09-06, APPROVED WITH A CONDITION and applied 2026-09-08 (#1572).
      // `count(*) over ()` window-counted every live row on every anonymous
      // call, so the board exceeded anon's statement_timeout=3s and answered
      // HTTP 500. Body-only replace: same signature, same projection, no
      // GRANT, `title_raw` and `attribution_code` still NULL. The owner's
      // condition was a dedicated guard, which is
      // lib/guards/jobs-count-secdef-v2.test.ts — the original branch shipped
      // none. RED (SECURITY DEFINER body replace); applying it does not make
      // it GREEN.
      "20260906080000_search_public_vacancy_previews_count_v2.sql",
      // 2026-09-06 (owner window 7 §4): the worker board's gated read
      // served agency SUPPLY offers to workers as open jobs — measured 2 of
      // 9 rows on production. The fix is a SECURITY DEFINER body replace =
      // RED class, so it carries the acknowledgement marker and ships as a
      // DRAFT with needs-human-gate. APPLIED 2026-09-06 as ledger
      // 20260906194911 (verified live 2026-09-07: the function body now
      // carries the closed allow-list).
      "20260906140000_worker_board_excludes_supply_v1.sql",
      // 2026-09-06: the SAME defect on the agency board — found by sweeping
      // every SECURITY DEFINER reader of customer_requests for a body that
      // never mentions `kind`. list_open_demand_for_agencies served an agency
      // 12 rows, 2 of them OTHER agencies' offers presented as demand it could
      // staff. RED class (SECURITY DEFINER body replace).
      "20260906200000_agency_board_excludes_supply_v1.sql",
      // 2026-09-07 (owner decisions EVID-1 and DEM-9, gate HG-2026-09-07).
      // The owner approved BOTH by name and set the apply order: supply
      // discovery first, then the evidence import. Both were applied via
      // Supabase MCP apply_migration as ledger 20260907180546 and
      // 20260907180944, and both were verified against production
      // afterwards under real users' auth contexts. Each marker was added
      // in the same commit that records its decision, per the procedure
      // this list exists to enforce - the approval did not spread from
      // anywhere. Both stay RED class: a SECURITY DEFINER reader and eight
      // new tables with explicit GRANTs are not made GREEN by a marker.
      "20260907114500_organization_evidence_import_v1.sql",
      "20260907153000_employer_supply_discovery_v1.sql",

      // 2026-09-07, APPROVED AND APPLIED 2026-09-08 (owner decision EVID-1).
      // The marker began as a risk ACKNOWLEDGEMENT with no decision behind it;
      // the owner then approved it by name and it was applied via Supabase MCP
      // apply_migration as ledger 20260908080950. Verified afterwards against
      // production: all four formerly-recursing tables read, a full write chain
      // ran in a rolled-back transaction, and residue was re-counted at 0. RED
      // (SECURITY DEFINER + policy replace) - a marker never makes it GREEN.
      "20260907220000_evidence_parties_recursion_fix_v1.sql",
      // 2026-09-08: the recipient-discovery half of the same repair (RED:
      // GRANT = privilege-surface change, gate rule h). The write grant alone
      // left the cron returning 503 - the sweep could not READ
      // journal_entries or workers to find a recipient, so it failed 42501
      // before any insert. SELECT only on both; owner-approved and applied
      // via MCP apply_migration (#1566).
      "20260908070000_notification_recipient_discovery_service_role_select.sql",
      // An institution can CORRECT a programme it created - the field that
      // turns the employer-demand count on was fixed at creation. RED,
      // owner-gated, unapplied.
      "20260908120000_education_program_correction_v1.sql",
      // 2026-09-14: MKT-3 (one open asset assignment) gained its marker
      // under "OWNER DECISIONS — APPROVED EXECUTION WAVE" (2026-09-14),
      // which approved the minimum RED tightening that stops the same asset
      // being issued twice. Merged behind the human gate; the production
      // apply stays a separate owner act.
      "20260914120000_asset_single_open_assignment_v1.sql",
      // 2026-09-14: DEM-8 (saved searches) gained its marker under the same
      // owner decision, which approved the narrow query/criteria persistence
      // it introduces. Merged behind the human gate; the production apply
      // stays a separate owner act.
      "20260914140000_worker_saved_searches_v1.sql",
      // 2026-09-14, owner decision 2a: WRK-8. `defects.assignee_profile_id`
      // recorded who must fix a defect and appeared in no policy, so the one
      // person the row exists to instruct could not read it. ONE disjunct
      // added to `defects_select`. RED by route (any ALTER/DROP POLICY is),
      // semantically a pure widening; `defects` held 0 rows at apply time.
      // Marker added in the same commit as the owner's recorded decision.
      // Applied via MCP apply_migration as ledger 20260914195053.
      "20260914200000_defects_assignee_read_v1.sql",
      // 2026-09-15, PER-11: the owner reviewed the full approval packet and
      // approved this split as the canonical minimal implementation, with
      // three pre-apply conditions (privacy export, deletion-plan accounting,
      // guard re-pointing) met in the same slice. The annotation was added in
      // the commit that records that approval — not spread from an earlier one.
      "20260914210000_external_profiles_v1.sql",
      // 2026-09-15, RED #4 + #5: the subject-scoped contest event and the
      // clash-acknowledgement receipt. The marker records that the RED content
      // (a new SECURITY DEFINER function, its GRANT/REVOKE, and the
      // drop-and-widen of the booking_request_events event_type CHECK) is
      // INTENTIONAL. It carries a PREPARE approval only — the owner's decision
      // of 2026-09-15, recorded in
      // docs/DECISIONS/RED-4-5-subject-authority-packet.md — and NO APPLY
      // APPROVAL. The migration is unapplied; the marker was added in the same
      // commit as the packet, not spread from an earlier approval.
      "20260915180000_subject_contest_and_clash_receipt.sql",
      // 2026-09-17 — universal invitation / referral network v1. The marker
      // records that the RED content (seven new SECURITY DEFINER functions
      // with their GRANT/REVOKE — two executable by service_role only, the
      // partner door and the logged-out preview; two DROP NOT NULL on
      // `invitations` so an open link needs no addressee and an approved
      // external source needs no person as inviter; the drop-and-widen of
      // the invitations type/context CHECKs and of the notification_events
      // CHECKs) is INTENTIONAL. It carries NO approval of any kind yet: the
      // migration is PREPARED, NOT APPLIED, and the PR is a draft behind
      // `needs-human-gate`. Rollback:
      // supabase/rollbacks/20260917120000_universal_invitation_referral_network_v1.down.sql.
      "20260917120000_universal_invitation_referral_network_v1.sql",
      // 2026-09-17 — forward correction to the file above, which was APPLIED
      // to production the same day (ledger 20260917080303, owner-authorized
      // proof run). The marker records that the RED content (CREATE OR
      // REPLACE of a SECURITY DEFINER function + its GRANT/REVOKE floor) is
      // INTENTIONAL: one identifier — `role_text` → `role_or_work_type` — in
      // get_invitation_preview_v2, found by the post-apply production proof.
      // PREPARED, NOT APPLIED; owner gate. Rollback drops the function (the
      // app falls back to get_invitation_preview_v1).
      "20260917130000_invitation_preview_demand_column_fix_v1.sql",
      // 2026-09-17 — owner decision RED-1: widen the original_language CHECK to
      // add 'uk' + 'ka' across the four tables that carry it. A CHECK widening
      // (additive, reversible, paired rollback, no RLS/data change). The marker
      // records the owner's explicit RED-1 approval; added in the same commit as
      // docs/launch/OWNER_GATE_MESSAGE_LANGUAGE_SET_2026-09-17.md.
      "20260917140000_widen_original_language_uk_ka.sql",
      // 2026-09-17 — worker → real vacancy → interest → Nonstop commercial
      // handoff v1: second source on demand_interest_signals,
      // commercial_handoffs, two SECDEF functions, a withdrawal trigger. RED,
      // PREPARED, NOT APPLIED — owner gate; dry-run proven in a rolled-back
      // production transaction. Paired rollback refuses to drop written rows.
      "20260917160000_vacancy_interest_commercial_handoff_v1.sql",
      // 2026-09-17 — forward fix to the one above (APPLIED 2026-09-17, ledger
      // 20260917145229): a closed, never-delivered handoff is re-queued in
      // place when the worker raises their hand again. RED (SECDEF replace),
      // PREPARED, NOT APPLIED — owner gate; dry-run proven, rolled back.
      "20260917170000_commercial_handoff_requeue_on_reexpress_v1.sql",
      // 2026-09-18 — roster-link subject consent guard: a BEFORE UPDATE trigger
      // that refuses anyone but the linked subject from turning a roster row
      // into (linked, worker_confirmed). The manager policy admitted the
      // forgery live (#1770 finding). RED, APPLIED 2026-09-18 under owner
      // approval "APPLY ROSTER CONSENT GUARD 2026-09-18", ledger
      // 20260918070510; hostile tests proven on the live trigger, rolled back.
      "20260918070000_roster_link_subject_consent_guard_v1.sql",
      // 2026-09-19 — R-1 (HIGH, completion audit): revoke direct
      // insert/update/delete on company_workers / agency_workers from
      // `authenticated` and drop the two FOR ALL write policies; every
      // legitimate writer is a SECURITY DEFINER RPC (invite → the WORKER
      // accepts → owner-gated manage). Forge ADMITTED live before (rows=1,
      // rolled back). RED, APPLIED 2026-09-19 under the owner's verbatim
      // approval sentence, ledger 20260919104526; hostile contract (5 × 42501)
      // and the legitimate path proven live, rolled back. PR #1791.
      "20260919100000_roster_writes_rpc_only_v1.sql",
      // 2026-09-19 — R-16 (HIGH, completion window): `add_org_member` minted an
      // active `employee` engagement context for ANY worker (no roster row, no
      // invitation, no consent) — proven live, rolled back; the forged row
      // unlocks can_view_worker. The RPC now requires an active consent-backed
      // roster row ('not_linked' otherwise). RED, owner-approved and APPLIED
      // 2026-09-19 (ledger 20260919143247); contract run on the live function,
      // rolled back.
      "20260919120000_add_org_member_requires_consented_roster_v1.sql",
      // 2026-09-19 — R-3 (completion audit): `update_project_facts_v1`, the ONE
      // gated write for a project's title / city / country / start / end dates
      // (can_manage_project, validation before read, completed = read-only,
      // granularity kept truthful). RED, owner-approved and APPLIED 2026-09-19
      // (ledger 20260919145731); contract run on the live function, rolled back.
      "20260919130000_update_project_facts_v1.sql",
      // 2026-09-19 — R-13: `alter function … set search_path = public` on the
      // two usage_cost_events trigger functions (advisor WARN; SECURITY INVOKER
      // bodies that only RAISE). Owner-packet item → human gate; owner-approved
      // and APPLIED 2026-09-19 (ledger 20260919153945).
      "20260919140000_usage_cost_trigger_search_path_v1.sql",
      // 2026-09-19 — R-9: `end_roster_link_v1` — the worker or the owner ends a
      // roster relationship (status 'removed', employee engagement ended,
      // audited, never a DELETE). RED, owner-approved and APPLIED 2026-09-19
      // (ledger 20260919151920); contract run on the live function, rolled back.
      "20260919150000_end_roster_link_v1.sql",
      // 2026-09-19 — R-15: close_demand_v1 / reopen_demand_v1 (colleague lifecycle, status only). RED, owner-approved and APPLIED 2026-09-20 (ledger 20260920051619); contract run live and rolled back (PR #1805).
      "20260919190000_demand_lifecycle_colleague_v1.sql",
      // 2026-09-19 — institution loop: relationship_types.journal_reviewable + data-driven set_engagement_journal_review. RED, owner-approved and APPLIED 2026-09-20 (ledger 20260920052103); contract run live and rolled back (PR #1807).
      "20260919210000_relationship_journal_reviewable_v1.sql",
      // 2026-09-20 — PL consent legal texts (#1810): three data-only UPDATEs
      // re-pinning privacy_consent_purposes.current_text_hash because
      // consentTextHash() covers every locale and `pl` joined CONSENT_LOCALES;
      // versions unchanged, paired rollback. RED by route (data-dml);
      // owner-approved 2026-09-20 ("APPROVE MIGRATION 20260920173000_…"),
      // UNAPPLIED until the #1810 deploy — applied in the same step, read back.
      "20260920173000_privacy_consent_locale_pl_hash_repin_v1.sql",
      // 2026-09-22: submit_company_need_public_v1 kept a 10-market country list that
      // its own comment calls the "PR #675 10-market target list" — a market gate, not
      // an abuse control; one condition becomes membership in public.countries.
      // RED by route (SECDEF body replace); marker added under the owner directive
      // of 2026-09-22 ("Complete and production-verify #1829"), PR #1829.
      "20260922130000_company_need_intake_country_registry_v1.sql",
      // 2026-09-22: the three consent grant RPCs still refused p_locale = pl while
      // CONSENT_LOCALES carries it (measured on production) — one condition per
      // function, bodies byte-identical to production, paired rollback. RED by
      // route (SECDEF body replace); marker added under the owner directive of
      // 2026-09-22 ("Complete and production-verify #1828"), PR #1828.
      "20260922140000_privacy_consent_rpc_locale_pl_v1.sql",
      // 2026-09-23 — owner decision "one canonical Nonstop Group": additive
      // organizations.archived_at/archived_reason + one data DO block (grant
      // workforce_provider to 20b2c802, Donatas' manager membership, two pointer
      // repoints, one engagement ended, one test need closed, four duplicate/test
      // orgs archived — nothing deleted, every change logged to audit_logs).
      // RED (data DML + a read-only dynamic FK sweep); UNAPPLIED — the lead
      // applies after a rolled-back production dry run. Paired rollback.
      "20260923114500_nonstop_org_consolidation_v1.sql",
      // 2026-09-24 — K2-1 v2 (supersedes the unapplied #1430 draft): companies
      // SELECT narrowed to the discovery columns for authenticated + ONE
      // SECURITY DEFINER private reader (creator, active ROLES_THAT_OPEN
      // member, admin). No data change. RED (grant/revoke + definer);
      // owner-approved 2026-09-24, app half deployed first (#1868), then
      // APPLIED (ledger 20260924083740) and read back.
      "20260924120000_companies_contact_minimization_v2.sql",
      // 2026-09-24 — company description save: ONE SECURITY DEFINER write
      // (set_company_description_v1) gated by owns_company, description only,
      // <= 2000, EXECUTE for authenticated only. RED (definer + grant/revoke);
      // owner-approved; APPLIED 2026-09-24 (ledger 20260924092646) after
      // #1870 deployed, read back.
      "20260924130000_set_company_description_v1.sql",
      // 2026-09-24 — manager RLS: projects select/insert/update and
      // company_workers select gain OR manages_organization(...); no DELETE,
      // no other table. RED (ALTER POLICY); owner-approved; APPLIED
      // 2026-09-24 (ledger 20260924092836) before the app half merged.
      "20260924140000_manager_projects_roster_rls_v1.sql",
      // 2026-09-24 — invitation management by permission, never by job title:
      // per-person delegation on company_memberships, the org-invitation
      // authority narrowed to owner / owner-admin / delegated member, one
      // audited grant command. RED (definer + grant/revoke + ALTER POLICY);
      // owner-approved (#1875); APPLIED 2026-09-24 (ledger 20260924120147)
      // before its app half merged.
      "20260924150000_invitation_management_delegation_v1.sql",
      // 2026-09-27 — a person's own words for what they do: `label` +
      // generated `normalized_label` + a separate `esco_occupation_id` on the
      // EXISTING worker_professions, and `profession_id` becomes nullable so
      // a profession the 49-row registry does not carry can be recorded at
      // all. RED for exactly one reason — rule (l), `alter column ... drop
      // not null`. No new table, policy, grant, definer or RPC; no data
      // touched and no backfill. Owner-approved 2026-09-27; the marker was
      // added in the same commit as the migration, per this gate's procedure.
      // APPLIED 2026-09-27 (ledger 20260927060325) after the owner's final
      // approval, readback recorded in docs/APPLIED_LEDGER.md.
      "20260927053000_worker_self_declared_profession_v1.sql",
      // 2026-09-28 — an ACCEPTED booking is not rewritten by proposing again:
      // one guard added before the upsert of the SECURITY DEFINER
      // `propose_booking_request` (rest byte-identical to production). RED by
      // rule (redefined definer). Found by the production walk (worker
      // recorded as accepting terms they never saw); the app half (#1922)
      // refuses first. DRAFT + needs-human-gate — NOT APPLIED until the owner
      // approves this exact diff.
      "20260928140000_booking_accepted_not_rewritten_v1.sql",
      // 2026-09-28 — owner-approved RED: one agency rule (type OR declared
      // workforce role) in the two agency definers; and the reopened-booking
      // lifecycle edges (engagement ended when changed terms are not accepted;
      // expiry measured from the latest proposal).
      "20260928180000_agency_capability_one_rule_v1.sql",
      "20260928181000_booking_reopen_lifecycle_edges_v1.sql",
      // owner-approved RED 2026-09-28: agency drafts client need / share-scoped read / placement lifecycle.
      "20260928190000_agency_delegated_demand_and_placement_v1.sql",
      // #2913: restored byte-exact, production-applied, human-gated as historical SQL (owner option 2, 2026-11-01).
      "20260928190100_agency_drafted_needs_output_column_v1.sql",
      // walk 2026-09-28: a re-accepted booking restores the engagement it minted.
      "20260928200000_booking_reaccept_restores_engagement_v1.sql",
      // walk 2026-09-28: an agency placement booking carries the need's role.
      "20260928210000_agency_placement_booking_role_v1.sql",
      // owner decision 2026-09-28 (Option A): agency placement opens a client collaborator context.
      "20260928220000_placement_opens_client_collaboration_v1.sql",
      // owner 2026-09-28: the last assignment's end closes the placement's client collaboration.
      "20260928230000_placement_end_closes_client_collaboration_v1.sql",
      // owner 2026-09-29: own history keeps naming a former organization (names only).
      "20260929090000_historical_organization_names_v1.sql",
      // owner 2026-09-30 (#2001 APPROVED): assistant writes leave an audit receipt.
      "20260930090000_external_action_receipts_v1.sql",
      // owner 2026-09-30 (#2000 model approved): discovered organizations + company ingest.
      "20260930110000_discovered_organizations_v1.sql",
      // owner 2026-09-30: PASVINTINIAI duplicate marked, nothing deleted.
      "20260930120000_project_duplicate_marker_v1.sql",
      // owner 2026-09-30: continuing-business history periods (RED, GRANT on a new table).
      "20260930130000_organization_history_periods_v1.sql",
      // owner 2026-09-30 (D1 #2015 APPROVED): a worker photo for real work relationships.
      "20260930133500_worker_avatar_path_for_relations_v1.sql",
      // owner 2026-09-30: correction-chain integrity guards (RED, constraint on an existing table).
      "20260930140000_evidence_correction_integrity_v1.sql",
      // owner 2026-10-01 (#2029 APPROVED in chat): M3 source preservation only.
      "20260930160000_historical_timesheet_m3_source_preservation.sql",
      // owner 2026-10-01 (#2041 APPROVED): the human decision on a staffing collision is audited.
      "20261001100000_assignment_decision_audit_v1.sql",
      // stream N (owner approval PENDING): service_role SELECT for the job-alert sweep.
      "20261001120000_job_alert_sweep_service_role_select.sql",
      // owner 2026-10-01 (#2052 APPROVED): an application shows name + photo to the need's owner.
      "20261001163000_applicant_identity_v1.sql",
      // owner 2026-10-01 (#2065 APPROVED in chat): board reads without parallel workers; drop the unused 129 MB GIN.
      "20261001180000_public_vacancy_board_no_parallel_v1.sql",
      "20261001180100_drop_unused_vacancy_fulltext_gin_v1.sql",
      // owner approval PENDING (stream L): search function plpgsql branches so a rare profession is index-driven.
      "20261001200100_search_public_vacancy_previews_plan_v3.sql",
      "20261002120000_journal_explicit_project_attribution_v1.sql",
      // 2026-10-03: SECURITY forward-fix (NULL-safe authorization guards, auth-core) — marker is the human-gate acknowledgement; PR is draft + needs-human-gate, NOT applied.
      "20261002141500_work_task_authz_null_safe_v1.sql",
      // owner 2026-10-01: a manager staffs a project they manage from that project company roster.
      "20261002142000_manager_assigns_roster_worker_on_managed_project_v1.sql",
      // 2026-10-03: EVID-6 policy narrowing (experience_responses_select resolves the reply moderation status) — marker is the human-gate acknowledgement; draft + needs-human-gate, NOT applied.
      "20261002143000_experience_responses_select_reply_status_v1.sql",
      // stage/subtask structure on work_tasks: RED draft, needs-human-gate.
      "20261002150000_work_tasks_stage_and_subtask_v1.sql",
      // 2026-10-03: #1815/ARCH-4 disclosure-authority forward fix (list_agency_offered_candidates_for_request_v2 regains the connection/share gate) — marker is the human-gate acknowledgement.
      "20261003100000_list_agency_offered_candidates_v2_connection_gate_v1.sql",
      "20261003110000_subject_contest_withdraw_v1.sql",
      // 2026-10-03: PER-12 subject-safe export projection (new SECURITY DEFINER read fn) — marker is the human-gate acknowledgement; PR is draft + needs-human-gate, NOT applied.
      "20261003120000_privacy_export_import_lines_subject_v1.sql",
      "20261003140000_subject_contest_withdraw_constraint_reconcile_v1.sql",
      // 2026-10-03: ORG-2 agency capability authority (RED, needs-human-gate, NOT applied): list_open_demand_for_agencies / mark_agency_can_offer / job_demands_select re-gated on owns_company + company_acts_as_agency.
      "20261003150000_org2_agency_capability_authority_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150100_commitment_override_receipts_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150200_work_plan_entries_v2.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150300_marketplace_index_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150400_marketplace_public_business_expiry_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150500_journal_counterparty_review_authority_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150550_counterparty_link_assignment_kinds_review_doors_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150555_batch_review_exceptions_employer_only_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150600_brigade_work_assignment_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150700_brigade_journal_context_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150800_ai_runs_retention_classes_v2.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150900_commitment_override_receipt_brigade_basis_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003150950_commitment_override_collision_validation_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003151000_email_verified_boundary_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003151100_staff_invitation_email_binding_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003151200_market_org_capabilities_for_visible_listings_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003151300_integrity_doors_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003151400_marketplace_v1_write_rpcs_closed_v1.sql",
      // integration 2026-10-04: marker = human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261003151500_invitation_v1_doors_not_api_callable_v1.sql",
      // 2026-10-05: the subject's refuse / withdraw door (SECURITY DEFINER) - marker is the human-gate acknowledgement; PR is draft + needs-human-gate, NOT applied.
      "20261005100000_roster_link_subject_answer_v1.sql",
      // 2026-10-06: authority closure first package (audit A1/F-1/F-4/F-8) - markers are the human-gate risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261006100000_work_hour_allocations_integrity_guard_v1.sql",
      "20261006100100_conversation_participants_server_authority_v1.sql",
      "20261006100200_employer_authority_not_self_asserted_v1.sql",
      "20261006100300_lmc_ledger_server_only_execute_v1.sql",
      // 2026-10-06: append-only privilege closure (#2164) - REVOKE UPDATE/DELETE/TRUNCATE on evidence tables; marker is the risk acknowledgement, NOT approval; draft + needs-human-gate, NOT applied.
      "20261006100400_append_only_privilege_closure_v1.sql",
      // 2026-10-06: service-role-only read of the invited address for the frictionless signup page - marker is the human-gate acknowledgement; PR is draft + needs-human-gate, NOT applied.
      "20261006100500_invitation_signup_context_v1.sql",
      // 2026-10-06 (#2166): org storage usage fn + durable email send ledger (renumbered after #2161 took 20261006100000).
      "20261006120000_org_storage_usage_v1.sql",
      "20261006130000_email_send_ledger_v1.sql",
      // 2026-10-07 (#2176, owner-approved RED): photo link to a stated evidence record (new table + GRANT) - marker is the human-gate acknowledgement.
      "20261007100000_evidence_record_media_link_v1.sql",
      // 2026-10-07 (#2180, owner-approved RED): competency recognitions (new table + SECURITY DEFINER doors + GRANT) - marker is the human-gate acknowledgement.
      "20261007120000_competency_recognitions_v1.sql",
      // 2026-10-07: historical sites become completed projects (INSERT projects + link work_objects) - marker is the human-gate acknowledgement; PR is draft + needs-human-gate, NOT applied.
      "20261007130000_historical_projects_from_work_objects_v1.sql",
      "20261007140000_work_plan_scope_roster_engagement_v1.sql",
      // 2026-10-07 (E6, owner decision): a team/brigade offered against one demand (new table + SECURITY DEFINER doors + GRANT) - marker is the human-gate acknowledgement; owner-approved 2026-10-08 (separate hand-off RPC).
      "20261007150000_team_demand_offer_v1.sql",
      // #2913: restored byte-exact, production-applied, human-gated as historical SQL (owner option 2, 2026-11-01).
      "20261007155339_20261006100100_conversation_participants_service_role_insert_grant_v1.sql",
      // 2026-10-07: private evidence-media bucket + storage.objects policies (RED storage policy) - marker is the human-gate acknowledgement; owner-approved in chat 2026-10-08 (PR #2189).
      "20261007180000_evidence_media_bucket_v1.sql",
      // 2026-10-08 (#2195, owner-approved RED, narrower audience: subject + CURRENT engagement only): company-side recognitions read (SECURITY DEFINER + GRANT) - marker is the human-gate acknowledgement.
      "20261007210000_worker_recognitions_for_viewer_v1.sql",
      // 2026-10-08 (#2191, owner-approved RED): unshare withdraws live agency offers (SECURITY DEFINER replace + data DML) - marker is the human-gate acknowledgement.
      "20261008090000_chain_proof_unshare_withdraws_offers_v1.sql",
      // 2026-10-08 (R-5, owner-approved in chat, RED): manager approval raises skill confidence - one SECURITY DEFINER function + GRANT; marker is the human-gate acknowledgement.
      "20261008120000_manager_approval_skill_confidence_v1.sql",
      // 2026-10-08 (RED by GRANT, needs-human-gate): SELECT to authenticated on five RLS tables whose policies were unreachable - marker is the human-gate acknowledgement.
      "20261008210000_rls_tables_missing_select_grant_v1.sql",
      // 2026-10-11 (RED by SECURITY DEFINER replace, needs-human-gate): free-text job search matches lower() collate "C" instead of a per-row ICU ilike - marker is the human-gate acknowledgement.
      "20261011090000_search_public_vacancy_previews_c_like_v4.sql",
      // 2026-10-11 (RED by SECURITY DEFINER + RLS policy, needs-human-gate): employers see/approve absences of invitation-joined employees - marker is the human-gate acknowledgement.
      "20261011160000_absence_authority_engagement_v1.sql",
      // 2026-10-11 (supply offer negotiation: organization offers, versioned terms, need titles; RED by SECURITY DEFINER replace, needs-human-gate) - marker is the human-gate acknowledgement.
      "20261011200000_supply_offer_negotiation_v1.sql",
      // 2026-10-12 (RED, needs-human-gate, NOT applied): service_role-only aggregate product metrics - marker is the human-gate acknowledgement.
      "20261012090000_ops_product_metrics_v1.sql",
      // 2026-10-12 (RED, needs-human-gate, NOT applied): Chat First transcript per person + workspace - marker is the human-gate acknowledgement.
      "20261012100000_assistant_transcript_v1.sql",
      // 2026-10-12 (owner-approved RED in chat, APPLIED): party-gated offer thread read.
      "20261012110000_team_offer_thread_party_v1.sql",
      // 2026-10-12 (owner-approved RED in chat, APPLIED): exact service_role reads for notifications and intakes.
      "20261012120000_service_role_notification_reads_v1.sql",
      // 2026-10-12 (owner-approved RED in chat): conversation_messages.team_offer_id + party guard trigger (owner decision 3, refined).
      "20261012180000_conversation_message_team_offer_v1.sql",
      // 2026-10-12 (owner-approved RED in chat, APPLIED): staff review notice acceptance fact + record RPC (owner decision 1, step 2).
      "20261012190000_staff_review_notice_on_acceptance_v1.sql",
      // 2026-10-13 (RED, needs-human-gate, NOT applied): single-use confirmation tokens.
      "20261013120000_confirmation_spends_v1.sql",
      // 2026-10-13 (RED, needs-human-gate, NOT applied): monitor integrity rule v2 (#2327).
      "20261013140000_ops_product_metrics_staff_acceptance_v2.sql",
      // 2026-10-14 (RED, needs-human-gate, NOT applied): historical consolidation ledger + package.
      "20261014090000_historical_consolidation_ledger_v1.sql",
      "20261014090100_historical_consolidation_package_v1.sql",
      // 2026-10-14 (RED, needs-human-gate, NOT applied): brigade disband v1.
      "20261014190000_team_disband_v1.sql",
      // #2913: restored byte-exact, production-applied, human-gated as historical SQL (owner option 2, 2026-11-01).
      "20261015193211_20261015120000_esco_label_search_v1.sql",
      // 2026-10-18: the worker identity split (RED RLS policy + SECURITY DEFINER + GRANT). The
      // annotation acknowledges the RED class so CI can run; the PR stays a draft with
      // needs-human-gate and is applied only on the owner's explicit approval.
      "20261018160000_worker_identity_split_v1.sql",
      // 2026-10-19 (RED, needs-human-gate, NOT applied): an open account deletion request pauses discoverability.
      "20261019070000_discoverability_paused_by_open_deletion_request_v1.sql",
      "20261019140000_privacy_erasure_executor_v3.sql",
      // 2026-10-19 (RED by data UPDATE, owner-approved with the executor): two registry rows.
      "20261019150000_privacy_erasure_registry_not_null_authors_v1.sql",
      // 2026-10-19 (RED by SECURITY DEFINER + GRANT): the person's own public summary (PER-2).
      "20261019160000_worker_public_summary_v1.sql",
      // 2026-10-19 (RED by SECURITY DEFINER replace): the language save RPC accepts uk.
      "20261019180000_worker_language_uk_rpc_v1.sql",
      // 2026-10-19 incident fix (RED by auth.users update): sentinel banned until 2999.
      "20261019190000_erasure_sentinel_finite_ban_v1.sql",
      // 2026-10-19 (RED by SECURITY DEFINER replace): worker board company via the need's organization.
      "20261019200000_worker_board_org_company_v1.sql",
      // 2026-10-19 (RED by SECURITY DEFINER + GRANT): B2B-9 hours-only door for the project manager.
      "20261019210000_project_team_journal_hours_v1.sql",
      // 2026-10-19 (RED by SECURITY DEFINER replace): B2B-9 review fixes.
      "20261019220000_project_team_journal_hours_v2.sql",
      // 2026-10-20 (RED by SECURITY DEFINER replace): one demand-company rule.
      "20261020010000_demand_company_one_rule_v1.sql",
      // 2026-10-20 (RED by helper replace): org-less need → no company (review fix).
      "20261020015000_demand_company_one_rule_v2.sql",
      // 2026-10-20 (RED by GRANT + RLS policies on a new table): My Space pins restored.
      "20261020020000_workspace_pins_v1.sql",
      // 2026-10-20 (RED by SECURITY DEFINER replace; owner-approved #2558): counterparty metrics carry their order.
      "20261020080000_counterparty_detail_metric_order_v1.sql",
      // 2026-10-20 (RED by SECURITY DEFINER + GRANT; owner-approved #2563 principle): worked-organization names + periods.
      "20261020100000_worked_organization_history_v1.sql",
      // 2026-10-20 (RED by CREATE TRIGGER; owner-approved #2589 with conditions): a roster link is cleared whole.
      "20261020170000_roster_link_clears_both_sides_v1.sql",
      // 2026-10-20 (RED by SECURITY DEFINER trigger + backfill; owner-approved #2590 with conditions): thread last activity.
      "20261020171000_conversation_last_activity_v1.sql",
      // 2026-10-20 (RED by SECURITY DEFINER + GRANT; owner-approved #2591 with conditions): Agree names the version seen.
      "20261020172000_team_offer_agree_seen_terms_v1.sql",
      // 2026-10-21 (RED by SECURITY DEFINER replace + trigger; owner-approved #2596): server clock + offer lock.
      "20261020173000_conversation_activity_server_clock_v1.sql",
      "20261020174000_team_offer_agree_lock_offer_v1.sql",
      // 2026-10-21 (owner-approved #2601): atomic hours correction + edit-only-by-correction guard.
      "20261021090000_work_hours_corrections_atomic_v1.sql",
      // 2026-10-21 (owner-approved #2604): B2B hours supersede walk + team assignment names.
      "20261021091000_project_team_journal_hours_v3.sql",
      "20261021092000_team_assignment_names_v1.sql",
      // 2026-10-21 (owner-approved #2607): membership end closes owner authority + invitations follow authority.
      "20261021093000_membership_end_closes_owner_authority_v1.sql",
      "20261021094000_invitations_follow_org_authority_v1.sql",
      // 2026-10-21 (owner-approved #2606): interest org managers + worker interest writes + booking proposal reach/open/declined.
      "20261021095000_demand_interest_org_managers_v1.sql",
      "20261021095100_demand_interest_worker_writes_v1.sql",
      "20261021095200_booking_propose_reachable_open_v1.sql",
      // 2026-10-22: owner approved #2608 in chat ("I approve PR #2608 migration
      // 20261021095500_worker_skill_confirmation_standing_v1.sql, including its
      // reviewed SECURITY DEFINER function and GRANT permissions").
      "20261021095500_worker_skill_confirmation_standing_v1.sql",
      // 2026-10-21 (owner-approved #2613): a brigade whose only offer is on a closed need can be disbanded
      "20261021120000_team_disband_closed_need_offers_v1.sql",
      // 2026-10-21 (RED, needs-human-gate): stale booking proposals expire daily (system function + pg_cron).
      "20261021130000_booking_expiry_system_schedule_v1.sql",
      // 2026-10-22 (RED, needs-human-gate): aggregate counts for the Agentai OS capability readback (SECURITY DEFINER + GRANT).
      "20261022150000_agentai_capability_readback_counts_v1.sql",
      // 2026-10-23: owner approved #2439 in chat (same approval as #2709/#2712; owner decision N-9;
      // authorized GDPR erasure must keep working): server-side journal hash
      // chain + immutable evidence, erasure-executor-v3 compatible (renumbered from 20261016190000).
      "20261023132610_journal_evidence_integrity_v1.sql",
      // 2026-10-23: owner approved #2709 in chat ("I APPROVE deploying the features of
      // #2709, #2439 and #2712 and their required migrations"; conflicts warn, never block).
      // CAL-8 shift patterns — one nullable column on work_plan_entries,
      // create_work_plan_entry_v2, plan branch of the override validator.
      "20261023160000_work_plan_shift_patterns_v1.sql",
      // 2026-10-23: owner approved #2712 in chat (same approval as #2709; WEB_PUSH_ENABLED stays
      // false until keys + a real delivery test). COM-3 web push channel — device
      // subscriptions table, register command, 'push' value on the preferences channel CHECK.
      "20261023171500_web_push_subscriptions_v1.sql",
      // 2026-10-23: owner approved #2719 in chat (apply before deploy, then merge). Runtime
      // stall sampler evidence table — numbers only, service_role only, 14-day retention.
      "20261023190000_ops_runtime_samples_v1.sql",
      // #2913: restored byte-exact, production-applied, human-gated as historical SQL (owner option 2, 2026-11-01).
      "20261025045152_project_forecasts_v1.sql",
      // 2026-10-27: owner approved #2841 in chat (apply + merge). Two service_role-only
      // SECURITY DEFINER functions that rotate one unsent partner referral token; ledger
      // 20261027193124.
      // 2026-11-27: owner approved exact #2795 payload; manual RED release only.
      "20261025190000_booking_clash_acknowledged_marker_v1.sql",
      "20261027120000_reissue_external_referral_v1.sql",
      // 2026-10-28: owner approved #2843 in chat (apply + merge). Read-only service_role
      // candidate list that flags already-mailed addresses; ledger 20261028044705.
      "20261027210000_external_referral_reprocess_candidates_v2.sql",
      // 2026-10-28: owner approved #2846 in chat (apply + merge). The caller-scoped
      // invitations read carries the partner source; ledger 20261028034356.
      "20261027231000_list_invitations_for_me_source_slug_v1.sql",
      // 2026-10-28: owner approved #2855 in chat (apply + merge, at 35e749fc3).
      // Address lock + send reservation for partner referral sends; ledger 20261028081810.
      "20261028070000_referral_send_address_guard_v1.sql",
      // 2026-10-28: owner approved #2858 in chat (apply + merge, at d0159eb).
      // Recovery counts only this reservation's ledger row; ledger 20261028091725.
      "20261028090000_resolve_reservation_exact_window_v1.sql",
      // 2026-10-28: owner approved #2876 in chat (conditional apply, at a3a10eb7d).
      // Synthetic QA needs out of the three cross-org demand readers.
      "20261028123000_synthetic_demand_cross_org_readers_v1.sql",
      // 2026-10-29: owner approved #2887 in chat (production apply, at dbd1363ef).
      // The worker reader projects the need's required skills as catalogue slugs.
      "20261029190000_worker_board_need_skill_slugs_v1.sql",
      // 2026-11-28: owner approved the exact #2946 SQL pair for manual release — accepted service request → proposal link.
      "20261102154500_service_request_proposal_link_v1.sql",
      // 2026-11-02: J-12 learner join requests (#2959) — RED draft, the marker is the
      // human-gate acknowledgement, NOT applied until the owner approves.
      "20261102160000_education_cohort_join_requests_v1.sql",
      // 2026-11-03: J-12 follow-up — the member command refuses request rows. RED draft,
      // the marker is the human-gate acknowledgement, NOT applied until the owner approves.
      "20261103090000_education_cohort_member_request_guard_v1.sql",
      // 2026-11-03: work-plan scope predicate made internal only (client EXECUTE revoked). RED, owner-approved, the marker is the
      // human-gate acknowledgement; APPLIED ledger 20261103170942.
      "20261103120000_work_plan_worker_in_scope_internal_only_v1.sql",
      // 2026-11-03: agency docs readiness reads the live agency roster. RED, owner-approved, the marker is the
      // human-gate acknowledgement; APPLIED ledger 20261103171024.
      "20261103130000_agency_pool_docs_readiness_live_roster_v1.sql",
      // 2026-11-03: agency client records follow owns_company. RED, owner-approved, the marker is the
      // human-gate acknowledgement; APPLIED ledger 20261103171134.
      "20261103140000_agency_clients_company_authority_v1.sql",
      // 2026-11-03: pg_trgm for the job search trigram index (create-extension). RED draft,
      // the marker is the human-gate acknowledgement, NOT applied until the owner approves.
      "20261103171000_pg_trgm_extension_v1.sql",
      // 2026-11-03: production rollback record of the trigram index (drop index). RED, APPLIED ledger 20261103194208.
      "20261103171300_public_vacancies_occupation_trgm_idx_rollback_v1.sql",
      // 2026-11-04: one scan for the free-text job search (SECURITY DEFINER replace). RED draft,
      // the marker is the human-gate acknowledgement, NOT applied until the owner approves.
      "20261104160100_search_public_vacancy_previews_live_scan_v5.sql",
      // 2026-11-05: narrow search table for the free-text job search. RED draft, NOT applied.
      "20261105100000_public_vacancy_search_table_v1.sql",
      "20261105100100_search_public_vacancy_previews_narrow_v6.sql",
      // #3111: one CV statement once; marker acknowledges RED review, not apply approval.
      "20261106090000_cv_rows_one_statement_once.sql",
      // 2026-11-09: the holder cancels their own account-deletion request; 30-day grace (owner decision); row lock
      // in the erasure runner and executor. RED draft #3172, the marker is the human-gate acknowledgement, NOT applied.
      "20261109120000_privacy_cancel_account_deletion.sql",
      // 2026-11-10: the company-need intake keeps the visitor's locale (SECURITY DEFINER replace, one line).
      // RED draft #3195, the marker is the human-gate acknowledgement, NOT applied.
      "20261110140000_company_need_intake_keep_locale_v1.sql",
      // 2026-11-10: partner registration Slice 1, company takeover invitation + two-operator decision + link.
      // RED draft, the marker is the human-gate acknowledgement, NOT applied.
      "20261110190000_organization_claim_invitation_v1.sql",
      // 2026-11-12: team_offer_counterpart_v1, the gated recipient of a team offer's notification
      // (SECURITY DEFINER + EXECUTE to authenticated). RED draft #3231, the marker is the human-gate
      // acknowledgement, NOT applied.
      "20261112213100_team_offer_counterpart_v1.sql",
      // 2026-11-13: owner P0 invitation delivery reliability, codes-only send diagnostics +
      // retry / dead-letter / bounce fields. RED draft #3318, the marker is the human-gate
      // acknowledgement, NOT applied.
      "20261113190000_invitation_delivery_attempts_v1.sql",
      // 2026-11-14 owner-chosen RED: a closed need refuses a new proposal or a first accept (draft, needs-human-gate, NOT applied).
      "20261114100000_booking_refuses_closed_need_v1.sql",
      // 2026-11-14: owner decision, NEW/ACTIVE counts for five platform groups, aggregate only.
      // RED draft (SECURITY DEFINER + GRANT), the marker is the human-gate acknowledgement, NOT applied.
      "20261114120000_lm_registrations_daily_v1.sql",
      // 2026-11-14: owner decision, invitation 862a91f4 KNOWN_HISTORICAL_UNKNOWN_OUTCOME — one integer count,
      // service_role only. RED draft (SECURITY DEFINER + GRANT), the marker is the human-gate acknowledgement, NOT applied.
      "20261114150000_invitation_known_historical_unknown_v1.sql",
      // 2026-11-15: owner decision, an organization reads a learner's journal only while the learning link
      // is active and review is on (one RLS policy replaced). RED draft, the marker is the human-gate
      // acknowledgement, NOT applied.
      "20261115120000_journal_learning_access_follows_link_v1.sql",
      // 2026-09-20 — COMM-1: nullable profiles.communication_locale (CHECK = the 13 communication languages; NULL = follow the UI locale). RED by owner classification, DRAFT needs-human-gate, NOT applied.
      "20261118100100_profiles_communication_locale_v1.sql",
      // 2026-11-20: owner decision (coordinator relay) approves the 11.8 training migration at R2's reviewed
      // version; the marker is its first line, the body is pinned by md5 in
      // training-assignment-engaged-groups-v1.test.ts. NOT applied by this repository.
      "20261118143000_training_assignment_engaged_groups_v1.sql",
      // 2026-11-17: owner decision, a former employer keeps limited access (retained journal up to the end
      // date, nothing new, no more writes). RED draft, the marker is the human-gate acknowledgement, NOT applied.
      "20261118164500_former_employer_limited_access_v1.sql",
      // 2026-11-20: owner approval, the two #3474 chain fixes (direct corrections only move into an ended
      // context; cycle-safe chain root). RED draft, the marker is the human-gate acknowledgement, NOT applied.
      "20261120190000_former_employer_chain_fixes_v1.sql",
      // 2026-11-21: owner P0 security directive (sign-up role allow-list, admin grant guard, manager grant
      // consent; journal lineage and manager-labelled metrics). RED draft, the marker is the human-gate
      // acknowledgement, NOT applied.
      "20261121100000_signup_role_admin_guard_manager_consent_v1.sql",
      "20261121100100_journal_lineage_and_metrics_authorship_v1.sql",
      // 2026-11-21: owner P0 security (B): access arms follow ended governance membership; the inviter is
      // shown on a membership invitation. RED draft, the marker is the human-gate acknowledgement, NOT applied.
      "20261121100200_former_member_access_arms_v1.sql",
      "20261121100300_membership_invitation_inviter_v1.sql",
      // 2026-11-22: owner decision, a demoted owner loses owner rights at once. RED draft, the marker is the
      // human-gate acknowledgement, NOT owner approval of the SQL; NOT applied.
      "20261122140000_demoted_owner_loses_owner_authority_v1.sql",
      // 2026-11-22: owner decision (open agency board, no client identity). RED draft, the marker is the
      // human-gate acknowledgement, NOT owner approval of the SQL; NOT applied.
      "20261122170000_open_need_board_no_client_identity_v1.sql",
      // 2026-11-22: owner order, privacy requests never shared with an agency. RED draft, the marker is the
      // human-gate acknowledgement, NOT owner approval of the SQL; NOT applied.
      "20261122180000_share_refuses_privacy_requests_v1.sql",
      // 2026-11-22: owner request, erasure within one month of receipt. Owner-approved 2026-11-24,
      // APPLIED ledger 20261124052729.
      "20261122190500_privacy_deletion_within_one_month_v1.sql",
      // 2026-11-23: owner P0 #3679, three bypassed v1 doors revoked. RED draft, the marker is the
      // human-gate acknowledgement, NOT owner approval of the SQL; NOT applied.
      "20261123060000_revoke_bypassed_v1_doors_v1.sql",
      // 2026-11-27: owner approved the exact #3722 SQL and manual apply after required checks.
      "20261123113700_booking_hire_opens_work_relationship_v1.sql",
      // 2026-11-24: time-boxed read-only history grant (owner request 2026-11-23; RED draft, needs-human-gate, NOT applied).
      "20261124053000_history_read_grant_v1.sql",
      // 2026-11-26: owner approved the exact public personal-service SQL in PR #3818.
      // RED; manual owner-channel apply after merge and required checks.
      "20261125133404_public_personal_service_search_v1.sql",
      // 2026-11-27: exact source-label SQL approved by the owner; RED manual apply remains gated.
      "20261127120000_public_vacancy_source_labels_v1.sql",
      // 2026-11-27: owner approved both exact #3837 SQL payloads and manual production apply.
      // Scheduling: A5202D18C79DF732D956553BF6ED987FF36E340AA8AD25EDACF4A2C3A3E1B9EE.
      // Erasure integration: 54F50FEC6C8284A5110A87C572E1BC0DECC12FF379971C8A4C05B3B5DDEF9165.
      "20261127163000_timesheet_schedules_v1.sql",
      "20261127180000_timesheet_schedule_privacy_v1.sql",
      // Exact owner-approved booking protection, applied before the overlap marker.
      "20261128080150_booking_hire_interval_support_v1.sql",
      // #3301 reply moderation. RED, separate owner gate and manual apply.
      "20261128142955_experience_reply_moderation_atomic_v1.sql",
      // 2026-11-29 START €95 (owner decision): one-row plans data UPDATE. RED, owner gate, manual apply.
      "20261129124056_plans_start_95_v1.sql",
      // 2026-11-30 owner approval (intent): chat participants add/re-add + visible_from. RED draft, owner gate, manual apply.
      "20261130080000_conversation_participant_add_and_visible_from_v1.sql",
      // 2026-12-01 owner approval of PR #2685's SQL (apply + merge). RED, owner gate, manual apply.
      "20261130090000_billing_tax_evidence_v1.sql",
      // 2026-12-01 owner approval of PR #3885's SQL (apply + merge). RED, owner gate, manual apply.
      "20261130210000_external_referral_link_and_reservation_v1.sql",
      "20261130210100_nonstop_referral_acceptance_repair_v1.sql",
      // 2026-12-01 owner approval of PR #3887's SQL (apply + merge). RED, owner gate, manual apply.
      "20261201061500_external_referral_renewal_v1.sql",
      // 2026-12-01 Nonstop referral P2 (#3888): the person's own referral read. RED draft, needs-human-gate, NOT applied.
      "20261201090000_referral_declared_context_to_profile_v1.sql",
      // 2026-12-04 owner approval of PR #3999's SQL (apply + merge). RED, owner gate, manual apply.
      "20261204120000_public_vacancy_board_page_on_index_v1.sql",
      // 2026-12-04 registration continuity (registered-in-time referral). RED draft, needs-human-gate, NOT applied.
      "20261204130000_invitation_registered_in_time_v1.sql",
      // 2026-12-08 signup_completed once per account (#4001). RED draft, needs-human-gate, NOT applied; owner approves and applies.
      "20261208190000_signup_completed_once_per_account.sql",
      // 2026-12-08 FN-1.12 D1 (stable Google facts for revival). RED draft, needs-human-gate, NOT applied.
      "20261209060000_invitation_revival_stable_identity_v1.sql",
      // 2026-12-09 Paid Services Terms acceptance + business buyer (OI-188). RED draft, needs-human-gate, NOT applied; owner approves and applies.
      "20261209080000_billing_paid_terms_acceptances_v1.sql",
      // 2026-12-09 BUSINESS / PREMIUM plan rows (OI-189). RED draft, needs-human-gate, NOT applied; owner approves and applies.
      "20261209090000_plans_business_premium_v1.sql",
      // 2026-12-09 OI-194: subcontracting needs stored as supply reclassified as demand. RED; APPLIED 2026-12-09 on the owner's order (ledger version 20261209083254).
      "20261209120000_reclassify_subcontract_needs_v1.sql",
      // 2026-12-09 OI-195 F4+F8: open-needs board v3 (need kind) + synthetic offerer refusal. RED draft, needs-human-gate, NOT applied.
      "20261209150000_needs_board_type_synthetic_offer_guard_v1.sql",
      // Lane H #3311: the former-worker history claim (RED draft, needs-human-gate, NOT applied).
      "20261209200000_roster_history_claim_v1.sql",
      // 2026-12-09 billing subject customers + one-time purchases + sale records (OI-197 steps 7-8, SELLER_AND_VAT). RED draft, needs-human-gate, NOT applied; owner approves and applies.
      "20261209210000_billing_subject_customers_one_time_v1.sql",
      // Lane H #3651: company offer to work + agency named candidates (RED draft, needs-human-gate, NOT applied).
      "20261209230000_company_offer_to_work_v1.sql",
      "20261209233000_agency_open_need_candidates_v1.sql",
      // 2026-12-07 proposal paths (propose v3, agency offer, reschedule) refuse a withdrawn worker
      // (#3979 follow-up, PR #3980). RED draft, needs-human-gate, NOT applied.
      "20261210091000_proposal_paths_refuse_withdrawn_interest_v1.sql",
      // OI-198: a worker forbids an agency to propose them (RED draft, needs-human-gate, NOT applied).
      "20261210110000_worker_forbids_agency_proposals_v1.sql",
      // 2026-11-14 Lane H: an agency's placement term accepted at the hire decision, and a
      // worker's opt-in to a suggested agency. RED draft, the marker is the human-gate
      // acknowledgement, NOT applied.
      "20261210120000_agency_placement_terms_v1.sql",
      // 2026-11-18 Lane H (register 4.30): agency-to-agency partnerships and commissions. RED draft #3353,
      // the marker is the human-gate acknowledgement, NOT applied.
      "20261210121000_agency_partnerships_commissions_v1.sql",
      // 2026-12-10 OI-195 (#4064): a confirmation names the shown crew and terms. Owner approved the SQL by number 2026-12-13. RED, needs-human-gate, NOT applied.
      "20261210161629_offer_shown_crew_consent_v2.sql",
      // 2026-12-14 OI-197 #4053: payment atomicity (refund/OSS/checkout/async events). RED draft, needs-human-gate, NOT applied.
      "20261214120000_billing_payment_atomicity_v1.sql",
      // 2026-12-20 #4149 WRK-6: a team moves between projects in one transaction (move_team_assignment_v1 + move_request_id). RED draft, needs-human-gate, NOT applied.
      "20261220194912_team_assignment_move_between_projects.sql",
      // 2026-12-21 #4158 FN-13.4: four per-row access checks move from SQL to plpgsql, same rules and grants. RED, needs-human-gate, NOT applied.
      "20261221120000_access_check_plan_cache_v1.sql",
      // 2026-12-21 #2441 OI-63: the owner's live-payments switch, and the plan of an organization that pays by invoice. RED draft, needs-human-gate, NOT applied.
      "20261221230000_live_payments_owner_switch_v1.sql",
      "20261221231000_organization_invoice_plan_v1.sql",
      // 2026-12-22 #4188 FN-4.5: pay stated per hour or day keeps its unit (three nullable columns on workers, save_worker_card_v2, one read function). RED draft, needs-human-gate, NOT applied.
      "20261222160000_worker_pay_rate_unit_v1.sql",
      // 2026-12-22 one need draft per person, kind and organization (index, save_demand_draft, save_demand_draft_v2). RED, owner-approved, applied 2026-12-23.
      "20261222170000_need_draft_per_organization_v1.sql",
      // 2026-12-23 rows 3.37, 3.38, 3.40 (owner decision 2026-11-30 #12): lead or member label in a team, a person's role on a project (two nullable columns, two writers, one trigger). RED, owner-approved, applied 2026-12-23.
      "20261223080000_team_roles_project_role_v1.sql",
      // 2026-12-23 #3904 FN-10.22: a worker's spoken languages are ISO 639-1 (one CHECK, save_worker_language_v1). Merged with #3353, applied 2026-12-24.
      "20261223102200_worker_spoken_languages_iso639_v1.sql",
      // 2026-12-23 #3904 FN-10.22: a partial save leaves the work card's confirmation date, and a save can be refused when the row changed (save_worker_card). Merged with #3353, applied 2026-12-24.
      "20261223102300_save_worker_card_partial_stamp_v1.sql",
      // 2026-12-23 goods purchase requests (FN-6.13, 6.14): one table, two writers. RED draft, needs-human-gate, NOT applied.
      "20261223173000_listing_purchases_v1.sql",
      // 2026-12-24 FN-6.21: an organization's own services (service_offerings.organization_id, get_public_business_services_v1). RED, needs-human-gate, NOT applied.
      "20261224100000_service_offerings_organization_v1.sql",
      // 2026-12-24 what happens to an accepted service request (FN-6.23): ten columns, one function. RED draft, needs-human-gate, NOT applied.
      "20261224110000_service_request_outcome_v1.sql",
      // 2026-12-24 the retention purge may read which ads are in use (FN-10.20): one column of two tables. RED draft, needs-human-gate, NOT applied.
      "20261224120000_vacancy_retention_protected_id_reads_v1.sql",
      // 2026-12-25 rental requests for housing, premises and equipment (FN-6.25): a period on listing_purchases, two functions, one replaced. RED draft, needs-human-gate, NOT applied.
      "20261225080000_listing_rentals_v1.sql",
      // 2026-12-25 leadership that ended stays in the person's history (OI-155): one read function, one arm in another, one partial index. RED draft, needs-human-gate, NOT applied.
      "20261225100000_leadership_history_v1.sql",
      // #2996: stable jobs sitemap reads (RED draft, not applied).
      "20261226020000_public_vacancy_sitemap_keyset_v1.sql",
      "20261227013634_responsible_project_read_v1.sql",
      // #4251 FN-4.11: current authority on market demand close/reopen. Independent RED draft, not applied.
      "20261227033000_demand_lifecycle_current_authority_v1.sql",
      "20261229164600_public_vacancy_sitemap_offset_plan_v1.sql",
      "20261230010441_commercial_handoff_consent_priority_v1.sql",
    ]);
  });

  it("the ROLLBACK carries no marker — there is nothing to approve in undoing", () => {
    const down = readFileSync(
      join(MIGRATIONS, "..", "rollbacks", "20260804160000_booking_engagement_end_v2.down.sql"),
      "utf8",
    );
    expect(down).not.toMatch(/(^|\r?\n)[ \t]*--[ \t]*@human-gate-approved\b/i);
  });

  it("it is additive — v1 is deprecated, never dropped here", () => {
    const sql = readFileSync(join(MIGRATIONS, "20260804160000_booking_engagement_end_v2.sql"), "utf8");
    expect(sql).not.toMatch(/drop\s+function\s+(if\s+exists\s+)?public\.end_company_worker_engagement_v1/i);
    // …and it touches no existing object's shape or privileges.
    expect(sql).not.toMatch(/alter\s+table|create\s+policy|drop\s+policy|create\s+index/i);
  });
});
