import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Worker conversation journey — runtime security invariants (Phase B).
 *
 * These complement the pure unit tests (confirmation-token, dispatch-core) by
 * pinning the SHAPE of the server dispatcher + client flow so a refactor cannot
 * silently drop a control: server-derived identity, mandatory confirmation for
 * strong/important tiers, no client-asserted profile ids, no PII in telemetry,
 * and no LLM dependency in the deterministic surface.
 */

const APP_ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(APP_ROOT, rel), "utf8");

describe("dispatcher enforces confirmation + server-derived identity", () => {
  const src = read("lib/conversation/dispatch.ts");

  it("derives the acting user server-side and never accepts a client profile id", () => {
    expect(src).toMatch(/supabase\.auth\.getUser\(\)/);
    // No parameter/among-input path that would let the caller assert who they are.
    expect(src).not.toMatch(/profileId/);
    expect(src).not.toMatch(/userId\s*:\s*input/);
  });

  it("requires a confirmation token for important/strong tiers and rejects when missing", () => {
    expect(src).toMatch(/requiresConfirmation\(/);
    expect(src).toContain("confirmation_required");
    expect(src).toContain("stale_confirmation");
    expect(src).toMatch(/verifyConfirmationToken\(/);
  });

  it("validates every input with a zod schema before executing", () => {
    // Both schema registries (worker + PR-E employer) feed the ONE Map the
    // dispatcher validates through.
    expect(src).toMatch(/Object\.entries\(WORKER_ACTION_SCHEMAS\)/);
    expect(src).toMatch(/Object\.entries\(COMPANY_ACTION_SCHEMAS\)/);
    expect(src).toMatch(/SCHEMA_MAP\.get\(/);
    expect(src).toMatch(/\.safeParse\(/);
    expect(src).toContain('code: "invalid"');
  });

  it("resolves schemas/executors via Map.get — never by bracket-indexing with a user-controlled id", () => {
    // CodeQL js/unvalidated-dynamic-method-call: a user-controlled actionId
    // must never index an object (prototype-chain / unexpected-callable
    // hazard). The Maps are built from the frozen records at module load and
    // unknown ids answer not_executable.
    expect(src).toMatch(/EXECUTOR_MAP\.get\(/);
    expect(src).not.toMatch(/WORKER_EXECUTORS\[/);
    expect(src).not.toMatch(/COMPANY_EXECUTORS\[/);
    expect(src).not.toMatch(/WORKER_ACTION_SCHEMAS\[/);
    expect(src).not.toMatch(/COMPANY_ACTION_SCHEMAS\[/);
    expect(src).toContain('code: "not_executable"');
  });

  it("re-checks authorization via the pure core (role gate) before executing", () => {
    expect(src).toMatch(/authorizeDispatch\(/);
  });
});

describe("executors delegate only — never write the DB directly", () => {
  const src = read("lib/conversation/worker-executors.ts");
  it("imports canonical server actions, not the supabase client", () => {
    expect(src).not.toMatch(/from\s+["']@\/lib\/supabase/);
    expect(src).toMatch(/from\s+["']@\/lib\/booking\/booking-actions["']/);
    expect(src).toMatch(/from\s+["']@\/lib\/worker\//);
  });
  it("marks itself server-only", () => {
    expect(src).toMatch(/["']server-only["']/);
  });
});

describe("company executors delegate only — canonical modules, no DB access (PR-E)", () => {
  const src = read("lib/conversation/company-executors.ts");

  it("imports ONLY the canonical action layer (closed allowlist)", () => {
    // Every module the employer executors may reach. A new import means a new
    // write path — it must be a canonical server action and must be added
    // here CONSCIOUSLY, never silently.
    const ALLOWED = new Set([
      "server-only",
      "zod",
      "@/lib/demand/demand-request-actions", // §17 canonical intake (submit)
      "@/lib/demand/demand-drafts-actions", // §17 canonical intake (draft)
      "@/lib/demand/demand-lifecycle-actions", // §19 confirm + close/reopen
      "@/lib/demand/demand-lifecycle", // result TYPE only
      // The ONE pure mapper to structured_v2 (no IO), shared with the MCP
      // confirm so the two doors cannot drift apart (F7 / AI-2).
      "@/lib/demand/structured-demand-v2",
      "@/lib/scouting/scouting-actions",
      "@/lib/communication/request-worker-conversation",
      "@/lib/booking/booking-actions",
      "@/lib/projects/actions",
      "@/lib/tasks/task-chat-actions", // THE ONE task create, no redirect
      "@/lib/projects/stages-actions", // stage status — the operations page's own action
      "@/lib/agency/bridge-actions",
      // Real recruiter pilot (2026-09-04): the canonical ROSTER invite
      // (invite_company_worker via lib/company/actions) and the ONE employer
      // resolver — the chat never knows a company id, so the agency invite
      // resolves the ACTIVE workspace's company the way every employer write
      // does (M-P0-3). Reads only; the write stays in the canonical action.
      "@/lib/company/actions",
      "@/lib/company/employer-company-context",
      // 2026-10-11 — the receiver's answer to a brigade / company offer: the
      // SAME server action the scouting page's buttons call (thin; the RPC
      // respond_team_demand_offer_v1 decides authority). No DB access here.
      "@/lib/company/team-offer-actions",
      // Owner program 2026-09-23 (CASE 3/4/12) — added CONSCIOUSLY: the ONE
      // organization-rename domain core. It composes the canonical name writer
      // (`saveCompanySetup` → `save_company_setup_v3`, the settings form's own
      // write) behind the ONE employer resolver and `manage-company-profile`,
      // and has NO direct table write of its own — pinned below and in
      // lib/guards/rename-organization-by-sentence.test.ts.
      "@/lib/company/organization-rename",
      "@/lib/conversation/company-schemas",
      "@/lib/conversation/executor-contract",
      // Owner contract 2026-09-04 §15 — the education institution's commands
      // by sentence: the SAME canonical programme/cohort/member server
      // actions the company page's forms call, and the SAME invitation layer
      // the network panel uses (student relationship). The two telemetry
      // modules emit the institution's `first_real_action` server-side (no
      // write of their own). Added consciously.
      "@/lib/education/program-actions",
      "@/lib/invitations/actions",
      "@/lib/telemetry/server-funnel",
      "@/lib/telemetry/funnel-events",
      // Owner correction 2026-09-05 (§11/§12/§16 — readiness must end in a
      // corrective ACTION, not a read): the operations page's OWN checklist
      // writes (upsert / seed, both over `upsert_worker_readiness_item`), the
      // operations centre's own read to list the people a seed covers (RLS:
      // null = not the caller's project), the default checklist KEYS (labels
      // come from `projectOps.defaults` in the caller's locale — hence
      // next-intl server), and the instructions page's own send (a work
      // instruction in the project's thread). Added consciously; no RPC here.
      "@/lib/projects/operations-actions",
      "@/lib/projects/operations",
      "@/lib/projects/readiness-items",
      "@/lib/instructions/actions",
      "next-intl/server",
      // Owner contract §14 (2026-09-05): the inbox's one-tap confirm (approve +
      // verify skills through the gated RPC chain) and the membership RPC
      // wrapper that switches a person's journal review on. Added consciously.
      "@/lib/journal/quick-confirm-actions",
      "@/lib/operations/org-membership",
      // FN-7.15 (2026-12-09): the plan-cap refusal's words for a chat reply.
      // A PURE module (no DB, no I/O): it only formats the refusal the
      // project action already returned.
      "@/lib/billing/plan-caps-core",
      // OI-191: a PURE module too (the agency-tools refusal sentence for the
      // MCP door); the gate itself runs inside the bridge actions.
      "@/lib/billing/agency-tools-core",
    ]);
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(5);
    for (const imp of imports) {
      expect(ALLOWED.has(imp), `unexpected import in company-executors: ${imp}`).toBe(true);
    }
    // The demand writes really go through lib/demand/* — nothing else could
    // create/close/reopen a customer_request from the conversation layer.
    expect(src).toMatch(/from\s+["']@\/lib\/demand\/demand-request-actions["']/);
    expect(src).toMatch(/from\s+["']@\/lib\/demand\/demand-lifecycle-actions["']/);
  });

  it("never touches supabase and performs no direct write / rpc", () => {
    expect(src).not.toMatch(/from\s+["']@\/lib\/supabase/);
    expect(src).not.toMatch(/\.(insert|upsert)\s*\(/);
    expect(src).not.toMatch(/\.rpc\s*\(/);
    expect(src).not.toMatch(/\.from\([^)]*\)[^;]{0,300}\.(update|delete)\s*\(/);
  });

  it("the organization-rename core it reaches has no DB access of its own either", () => {
    // The allowlist entry above is only honest while the rename core stays a
    // COMPOSITION of the canonical writer. A supabase import or a direct
    // write/rpc there would be a second name writer reached from the chat.
    const core = read("lib/company/organization-rename.ts");
    expect(core).toMatch(/saveCompanySetup\(/);
    expect(core).not.toMatch(/from\s+["']@\/lib\/supabase/);
    expect(core).not.toMatch(/\.(insert|upsert|update|delete|rpc)\s*\(/);
  });

  it("marks itself server-only", () => {
    expect(src).toMatch(/["']server-only["']/);
  });

  it("never fabricates a success literal — every ok:true is a mapped canonical result", () => {
    // The executors may only return ok:true after inspecting the canonical
    // result (r.ok / r.kind / r.status / a returned row). A bare unconditional
    // `return { ok: true }` with no canonical check in the function body would
    // be fake success (§7). Approximation: every `ok: true` in the file must
    // sit in a conditional/mapped position (`? {`, `if (r...`, `=== "ok"`).
    const okSites = [...src.matchAll(/ok:\s*true/g)];
    expect(okSites.length).toBeGreaterThan(0);
    for (const m of okSites) {
      const before = src.slice(Math.max(0, m.index - 400), m.index);
      expect(
        /r\.ok|r\.kind|r\.status|\brow\b|=== "ok"/.test(before),
        `unguarded ok:true at index ${m.index}`,
      ).toBe(true);
    }
  });
});

describe("conversation telemetry carries no PII", () => {
  const booking = read("components/app/conversation/worker-booking-action.tsx");
  it("the booking flow emits only bounded scalars (surface/role_context/success)", () => {
    // No free-text, no names, no ids in the tracked metadata.
    expect(booking).toMatch(/surface:\s*"conversation"/);
    expect(booking).not.toMatch(/trackFunnel\([^)]*\b(name|email|title|note|bookingId)\b/);
  });
});

describe("deterministic surface does not depend on the LLM", () => {
  // Pinned on the surface that actually SHIPS. The orphaned `conversation-shell`
  // this used to read was deleted once `/dashboard` became the real chat: an
  // invariant asserted against a component no route renders proves nothing.
  const chat = read("components/app/conversation/chat/conversation-chat.tsx");
  const page = read("app/[locale]/dashboard/page.tsx");
  it("chat + page never import an AI runtime / provider", () => {
    for (const src of [chat, page]) {
      expect(src).not.toMatch(/from\s+["']@\/lib\/ai\//);
      expect(src).not.toMatch(/runAiAgent|getAiRuntimeConfig|resolveAiRuntimeConfig/);
    }
  });
  it("intent resolution is the deterministic router, not a model call", () => {
    expect(chat).toMatch(/classifyIntent\(/);
  });
  it("there is exactly ONE conversation surface — no orphaned second shell", () => {
    // A dead parallel surface is how two conversation products start.
    expect(existsSync(join(APP_ROOT, "components/app/conversation/conversation-shell.tsx"))).toBe(
      false,
    );
  });
});
