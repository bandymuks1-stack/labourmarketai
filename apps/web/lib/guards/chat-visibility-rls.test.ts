/**
 * CHAT VISIBILITY AUDIT — permanent CI guard (doctrine §4 default-closed, §7
 * "encode the negative-visibility checks as permanent CI tests so they
 * survive every future refactor").
 *
 * The live, behavioural proof is the hostile negative suite
 * `tests/e2e/chat-visibility-rls.spec.ts` (runs against the local Supabase
 * stack via `pnpm e2e:local`). That suite SKIPS in plain CI (no stack), so
 * THIS static guard pins, in CI, the schema + code invariants that make the
 * negative results hold — if a future refactor weakens any of them, this
 * fails without needing a database.
 *
 * Findings fixed (see docs/audits/CHAT_VISIBILITY_AUDIT.md):
 *   F0 recursion — is_conversation_participant() is SECURITY DEFINER.
 *   F1 revocation — conversation_participants has revoked_at + revoked_by.
 *   F2 revoke path — revoke_conversation_participant() RPC (UPDATE, not DELETE).
 *   F3 own-row UPDATE — narrowed to UPDATE(last_read_at) at the grant layer.
 *   F4 anon grants — anon/public hold zero privileges; authenticated holds
 *      only SELECT/INSERT (+ participants UPDATE(last_read_at)).
 */

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const APP = resolve(__dirname, "..", "..");
const REPO = resolve(APP, "..", "..");
const MIG_DIR = join(REPO, "supabase", "migrations");
const read = (rel: string): string => readFileSync(join(APP, rel), "utf8");
const readMig = (name: string): string => readFileSync(join(MIG_DIR, name), "utf8");

const BASE_MIG = "0021_communication.sql";
const FIX_MIG = "20260612170000_conversation_participant_revocation.sql";

// Executable SQL only (strip comments — the ROLLBACK block legitimately
// mentions the old definitions).
const exec = (sql: string): string =>
  sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");

describe("chat visibility — base migration 0021 invariants", () => {
  const sql = exec(readMig(BASE_MIG));

  it("all three tables enable RLS", () => {
    for (const t of [
      "conversations",
      "conversation_participants",
      "conversation_messages",
    ]) {
      expect(sql).toMatch(
        new RegExp(`alter table public\\.${t} enable row level security`, "i"),
      );
    }
  });

  it("messages are append-only — no UPDATE/DELETE policy on conversation_messages", () => {
    expect(sql).not.toMatch(/create policy[^;]*conversation_messages[^;]*for\s+update/i);
    expect(sql).not.toMatch(/create policy[^;]*conversation_messages[^;]*for\s+delete/i);
  });

  it("no participant DELETE policy exists (revocation is an UPDATE, never a delete)", () => {
    expect(sql).not.toMatch(/create policy[^;]*conversation_participants[^;]*for\s+delete/i);
    expect(exec(readMig(FIX_MIG))).not.toMatch(/for\s+delete/i);
  });

  it("conversation SELECT is participant/creator/admin only — never `using (true)`/to anon", () => {
    expect(sql).toMatch(/conversations_select[\s\S]*is_conversation_participant\(id\)/i);
    expect(sql).not.toMatch(/using\s*\(\s*true\s*\)/i);
    expect(sql).not.toMatch(/\bto\s+anon\b/i);
  });
});

describe("chat visibility — fix migration (F0–F4) invariants", () => {
  const raw = readMig(FIX_MIG);
  const sql = exec(raw);

  it("filename follows §16 timestamp convention", () => {
    expect(FIX_MIG).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
  });

  it("F0: is_conversation_participant() is SECURITY DEFINER with a pinned search_path", () => {
    const fn = sql.match(
      /create or replace function public\.is_conversation_participant[\s\S]*?\$\$[\s\S]*?\$\$/i,
    )?.[0];
    expect(fn, "function definition not found").toBeTruthy();
    expect(fn!).toMatch(/security\s+definer/i);
    expect(fn!).toMatch(/set\s+search_path\s*=\s*public/i);
    // and it filters out revoked grants (F1 wired into the helper)
    expect(fn!).toMatch(/revoked_at\s+is\s+null/i);
  });

  it("F1: conversation_participants gains revoked_at + revoked_by", () => {
    expect(sql).toMatch(/add column if not exists revoked_at\s+timestamptz/i);
    expect(sql).toMatch(/add column if not exists revoked_by\s+uuid/i);
  });

  it("F2: revoke RPC is SECURITY DEFINER, creator/admin-gated, an UPDATE, audit-logged", () => {
    const fn = sql.match(
      /create or replace function public\.revoke_conversation_participant[\s\S]*?end \$\$/i,
    )?.[0];
    expect(fn, "revoke RPC not found").toBeTruthy();
    expect(fn!).toMatch(/security\s+definer/i);
    expect(fn!).toMatch(/created_by\b[\s\S]*is_admin\(\)/i); // creator OR admin
    expect(fn!).toMatch(/update public\.conversation_participants[\s\S]*set\s+revoked_at\s*=\s*now\(\)/i);
    expect(fn!).not.toMatch(/delete\s+from/i); // never a delete
    expect(fn!).toMatch(/insert into public\.audit_logs/i); // §3.4
    expect(sql).toMatch(
      /grant execute on function public\.revoke_conversation_participant\(uuid, uuid\) to authenticated/i,
    );
  });

  it("F3: participant UPDATE grant is narrowed to the last_read_at column only", () => {
    expect(sql).toMatch(
      /revoke all on public\.conversation_participants\s+from authenticated/i,
    );
    expect(sql).toMatch(
      /grant update \(last_read_at\)\s+on public\.conversation_participants\s+to authenticated/i,
    );
  });

  it("F4: anon/public lose all privileges; authenticated keeps only SELECT/INSERT", () => {
    for (const t of [
      "conversations",
      "conversation_participants",
      "conversation_messages",
    ]) {
      expect(sql).toMatch(
        new RegExp(`revoke all on public\\.${t}\\s+from anon, public`, "i"),
      );
      expect(sql).toMatch(
        new RegExp(`grant select, insert\\s+on public\\.${t}\\s+to authenticated`, "i"),
      );
    }
    // No broad re-grant sneaks back in.
    expect(sql).not.toMatch(/grant\s+all\s+on public\.conversation/i);
    expect(sql).not.toMatch(/\bto\s+anon\b/i);
    // Reversible (RED migrations still ship a rollback).
    expect(raw).toMatch(/--[^\n]*\bROLLBACK\b/i);
  });
});

describe("chat visibility — no service-role bypass in user-facing chat paths", () => {
  // Every file that reads/writes the chat tables through the user session.
  const USER_PATHS = [
    "lib/communication/actions.ts",
    "lib/communication/direct-conversation.ts",
    "lib/communication/translation.ts",
    "app/[locale]/dashboard/communication/page.tsx",
    "app/[locale]/dashboard/communication/[conversationId]/page.tsx",
  ];

  for (const rel of USER_PATHS) {
    it(`${rel} never imports the service-role admin client`, () => {
      const src = read(rel);
      expect(src, `${rel} must not use createAdminClient`).not.toMatch(/createAdminClient/);
      expect(src, `${rel} must not read the service-role key`).not.toMatch(
        /SUPABASE_SERVICE_ROLE_KEY/,
      );
      expect(src).not.toMatch(/from "@\/lib\/supabase\/admin"/);
    });
  }

  it("the ONLY runtime createAdminClient() caller is the anon leads funnel (§17.2)", () => {
    // Audit-pinned inventory: scan the app for runtime createAdminClient()
    // call sites (not the helper definition, not scripts, not tests). If a
    // new one appears, this fails so the audit doc must be updated and the
    // new bypass justified.
    // `components` joined the scan 2026-08-09, when the vacancy-sources
    // section became the FIRST server component to call createAdminClient —
    // an unscanned root is a blind spot, and registering my own caller while
    // leaving the hole open would be exploiting the guard, not passing it.
    const roots = ["app", "lib", "components"];
    const callers: string[] = [];
    const walk = (absDir: string, relDir: string) => {
      for (const e of readdirSync(absDir, { withFileTypes: true })) {
        const childAbs = join(absDir, e.name);
        const childRel = `${relDir}/${e.name}`;
        if (e.isDirectory()) {
          walk(childAbs, childRel);
        } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) {
          const src = readFileSync(childAbs, "utf8");
          // a call, not the definition in lib/supabase/admin.ts
          if (/createAdminClient\(\)/.test(src) && childRel !== "/lib/supabase/admin.ts") {
            callers.push(childRel.replace(/^\//, ""));
          }
        }
      }
    };
    for (const r of roots) walk(join(APP, r), `/${r}`);
    // Audited service-role callers:
    //  (2026-07-27: app/api/leads/route.ts LEFT this list — security audit
    //   M-04. It was an UNAUTHENTICATED endpoint holding a service-role,
    //   RLS-bypassing client with no rate limit, and its own comment called it
    //   "currently dormant" while it stayed deployed and reachable. It had zero
    //   callers — every other mention in the tree is prose explaining that it is
    //   NOT used — so the route was deleted rather than rate-limited. The
    //   `leads` TABLE and its superadmin-gated read path in
    //   lib/sales/lead-intake.ts are untouched.)
    //  - lib/billing/subscription-store.ts — the Stripe TEST webhook write path.
    //    A webhook has NO user session (Stripe calls it), so service-role is the
    //    correct path for the billing tables, which by design carry NO
    //    authenticated write policy (owner/admin SELECT only).
    //  - lib/admin/billing-actions.ts — admin manual pilot-access override
    //    (admin-gated via isSuperadmin); same billing tables, plus the names of
    //    organizations for the invoice plan; no chat table.
    //  - lib/admin/company-need-intakes.ts — Public Intake Owner Queue v1.
    //    Reads/updates ONLY company_need_public_intakes, which by design
    //    carries NO anon/authenticated RLS policy (PR #678: write-only via
    //    the anon RPC, read-only via service role). Every entry point is
    //    fenced behind an explicit isSuperadmin() re-check; it touches no
    //    chat table and sends nothing outbound.
    //  - components/admin/product-metrics-section.tsx — operator product
    //    metrics (owner programme 2026-10-12 §8). READ-ONLY aggregate counts
    //    via lib/ops/product-metrics.ts, rendered only by the launch-readiness
    //    page AFTER requireSuperadmin(). From the
    //    chat tables it reads only conversations.created_at/source_type to
    //    COUNT threads — no subject, body, participant or id leaves the module.
    //  - lib/admin/launch-readiness.ts — operator launch-readiness view
    //    (launch repair Scope E). READ-ONLY head-counts over workers /
    //    profiles / companies / company_need_public_intakes /
    //    customer_requests / organizations (the intake table has no
    //    anon/authenticated read policy by design, so service role is the
    //    only read path). Fenced behind an explicit isSuperadmin() re-check,
    //    touches no chat table, writes nothing, sends nothing outbound.
    //  - lib/sales/lead-intake.ts — superadmin-gated READ-ONLY waitlist
    //    read (§8.14): `waitlist` carries no authenticated read policy BY
    //    DESIGN (0005 — anon INSERT only, reads restricted to service
    //    role), the call is fenced behind an explicit isSuperadmin()
    //    re-check, SELECTs only `waitlist`, and writes nothing.
    //  - lib/vacancy-store/vacancy-translation-read.ts — the reader-locale
    //    rendering of PUBLIC job advertisements (owner P0 2026-09-22 Section 9).
    //    Service role is genuinely required, not convenient: migration
    //    20260809160000 grants `authenticated` SELECT on public_vacancies and
    //    NOTHING else by design (ingestion is a trusted server job), so the
    //    rendering cannot be written back beside the original under the
    //    caller's own client. It touches ONE table, `public_vacancies`, and
    //    only its `translations` column; it reads nothing about a person; the
    //    rows it writes are DERIVED renderings of text that is already public
    //    to the whole internet. The originals are never overwritten. Touches
    //    no chat table; sends nothing outbound beyond the audited AI runtime.
    //  - lib/vacancy-store/vacancy-translation-entitlement.ts — the TRANSLATION
    //    ALLOWANCE meter (owner decision 2026-09-22). Service role is genuinely
    //    required, not convenient: `usage_cost_events` has NO insert policy or
    //    grant for `authenticated` BY DESIGN (migration 20260728114008 — admin
    //    SELECT only, append-only, service role is the single write path), which
    //    is the same reason lib/usage/usage-cost-store.ts is on this list. It
    //    touches ONE table, counts and appends rows keyed to the CALLER'S OWN
    //    profile id (resolved server-side from the session, never from an
    //    argument), stores no advertisement text and no personal data beyond
    //    that id, and reads nothing about anyone else. Touches no chat table;
    //    sends nothing outbound.
    //  - lib/supply-bridge/feed-source.ts — the first-party supply feed
    //    reader. Service role is genuinely required, not convenient: the
    //    human-gated migration 20260904120000 grants EXECUTE on
    //    first_party_supply_feed_v1() to service_role ONLY (revoked from
    //    public/anon/authenticated — proven 42501 for authenticated), because
    //    the function answers with every AUTHORISED person at once, which is
    //    right for the emitter and wrong for any signed-in account. The
    //    authority filter lives INSIDE that SQL function (current granted
    //    partner_supply_representation consent + live, unexpired declaration),
    //    so the service key opens the front door and never the authority
    //    check. It calls exactly one RPC, reads and writes no table directly,
    //    touches no chat table, and sends nothing outbound — the projection it
    //    returns carries no name, email, phone or address by construction.
    //  - lib/commercial/live-payments-flag.ts (#2441): reads only the
    //    live_payments_enabled flag through lmc_flag_enabled. Only true
    //    opens a new live checkout. No user or chat data and no writes.
    //  - lib/commercial/handoff-dispatch.ts — the outgoing commercial-handoff
    //    dispatcher (worker → real vacancy → interest → Nonstop, 2026-09-17).
    //    A cron sweep with no user session. It calls exactly ONE RPC,
    //    list_queued_commercial_handoffs_v1 — SECURITY DEFINER, granted to
    //    service_role ONLY by 20260917160000, projecting an allow-listed set
    //    of declared facts (no note, journal, CV, document or contact column)
    //    — and updates commercial_handoffs.status (service_role SELECT,UPDATE
    //    only; never INSERT). service_role holds no table grant on
    //    worker_skills / worker_professions / worker_languages / profiles
    //    and needs none. Its one outbound target is the owner-configured
    //    partner door; while NONSTOP_HANDOFF_ENDPOINT / _TOKEN are unset it
    //    returns not_configured before touching the key at all. Touches no
    //    chat table.
    //  - lib/invitations/external-referral-receive.ts — the approved-partner
    //    referral door's writer (universal network v1). The caller is a
    //    MACHINE (a partner's careers intake) with no user session, so there
    //    is no RLS-scoped client to use; and service_role holds NO table
    //    grant on `invitations` in production (verified 2026-09-17), so the
    //    key opens nothing by itself. It calls exactly two RPCs —
    //    receive_external_referral_v1 and mark_external_referral_delivery_v1,
    //    both granted to service_role ONLY (revoked from public / anon /
    //    authenticated) by 20260917120000 — which re-check consent and
    //    idempotency inside SQL, insert one `invitations` row and never read
    //    a profile. Reached only after the per-source machine secret
    //    (lib/api/external-referral-auth.ts) and the strict contract passed.
    //    Reads or writes no table directly, touches no chat table.
    //  - lib/invitations/external-referral-reprocess-run.ts — the owner's
    //    by-hand reprocess of unsent partner referrals (2026-10-27). The
    //    caller is the VPS operator script behind CRON_SECRET, no user
    //    session. It calls exactly three service_role-only RPCs —
    //    external_referral_reprocess_candidates_v1 (read),
    //    reissue_external_referral_v1 (re-checks consent, expiry, account,
    //    delivery and the reissue ceiling) and
    //    mark_external_referral_delivery_v1. Reads or writes no table
    //    directly, touches no chat table.
    //  - lib/invitations/delivery-attempts.ts — keeps WHY an invitation send
    //    failed (owner P0 2026-11-13). Calls exactly one service_role-only
    //    RPC, record_invitation_delivery_attempt_v1 (reason CODE + class +
    //    next retry; never an address, never delivery_status). Reads no
    //    table, touches no chat table.
    //  - lib/invitations/delivery-retry-run.ts — the scheduled retry of
    //    TEMPORARY failures of already-authorised partner referral sends
    //    (owner P0 2026-11-13), behind CRON_SECRET, no user session. Only the
    //    service_role-only RPCs invitation_delivery_retry_candidates_v1,
    //    reissue_external_referral_v1, mark_external_referral_delivery_v1,
    //    record_invitation_delivery_attempt_v1, dead_letter_invitation_delivery_v1
    //    and invitation_delivery_health_v1, plus record_invitation_dsn_v1 for bounce
    //    reconciliation (our Message-IDs only), and invitation_known_historical_unknown_v1
    //    (one integer: owner-registered historical unknown outcomes, 2026-11-14).
    //    Touches no chat table.
    //  - lib/invitations/public-preview.ts — the logged-out invitation
    //    landing's read (universal network v1). A stranger holding a link has
    //    no session; the alternative — granting a preview function to anon —
    //    is the 20260722160000 closure in reverse. Calls exactly one RPC,
    //    get_invitation_public_preview_v1 (service_role ONLY), whose return
    //    is a fixed minimal object (kind, status, organization / project
    //    name, inviter name, capacity, campaign, locale, expiry — no
    //    addressee, no message, no need, no declared context, no id), and
    //    re-applies that allowlist in TypeScript so a widened function cannot
    //    widen the page. Reads or writes no table directly.
    //  - lib/email/send-ledger-store.ts - the durable outbound-email cost
    //    guardrail (2026-10-06). Calls ONE service_role-only RPC
    //    (reserve_email_send_v1) that records a recipient HASH + organization
    //    id + timestamp in a RLS-locked ledger. Reads/writes no chat table, no
    //    other table, stores no address/subject/body, sends nothing itself.
    //  - lib/company/claim-public-intake.ts— canonical-journey P3 claim
    //    bridge. Reads company_need_public_intakes rows ONLY where the
    //    caller's AUTHENTICATED email equals contact_email (re-checked on
    //    the claimed row), and updates ONLY that row's status to
    //    'converted' after the owner-scoped save_demand_draft RPC (caller
    //    session, RLS) created the draft. Touches no chat table, exposes no
    //    third-party data, sends nothing outbound.
    //    (2026-07-23: lib/opportunities/contact-employer.ts LEFT this list —
    //    its service-role owner read died 42501 under the allowlisted
    //    service_role grants posture; the owner resolution moved into the
    //    gated SECURITY DEFINER RPC contact_demand_owner_v1, so the action
    //    no longer touches the admin client at all.)
    //  - lib/lmc/compensation.ts — typed caller for the production-applied
    //    lmc_compensate_spend_v1 RPC (commercial safe-prep v1). Service role
    //    is genuinely required, not convenient: the human-gated migration
    //    20260828090000 grants EXECUTE on the RPC to service_role ONLY
    //    (revoked from public/anon/authenticated) — a deliberate posture for
    //    a credit-creating SECURITY DEFINER function. The wrapper is
    //    server-only, REQUIRES an explicit actorProfileId, and the RPC
    //    re-checks that the actor owns the affected account or is an admin —
    //    the service key opens the front door, never the authority check. It
    //    calls exactly one RPC, reads/writes no table directly, touches no
    //    chat table, sends nothing outbound. No product call site yet (no
    //    spend caller exists); it is the prepared seam for spend-failure
    //    compensation.
    //  - lib/lmc/wallet.ts — LMC Wagon 2 wallet server layer (owner order
    //    2026-10-21: build purchase/spend behind the flags, leave them OFF).
    //    Typed callers for lmc_record_purchase_v1 and lmc_spend_v1. Service
    //    role is genuinely required, not convenient: applied migration
    //    20261006100300 revokes EXECUTE on both from public/anon/authenticated
    //    and grants service_role ONLY. Every entry point returns `disabled`
    //    on its literal-false TS kill-switch BEFORE the client is built
    //    (pinned by lib/guards/lmc-wallet-flags-off.test.ts); behind it the
    //    RPCs re-check lmc_settings, and lmc_spend_v1 re-checks that the actor
    //    owns the debited account or is an admin. Calls exactly two RPCs
    //    (+ compensation via lib/lmc/compensation.ts), reads/writes no table
    //    directly, touches no chat table, sends nothing outbound, and has no
    //    product call site.
    //  - lib/ai/runtime/audit-store.ts — AI Router v1 append-only run audit.
    //    Best-effort INSERT of one ai_runs row per LIVE AI run + a head-only
    //    COUNT for the daily-run budget. ai_runs by design carries NO
    //    anon/authenticated write path (admin-only SELECT, append-only;
    //    gated draft 20260714150000), so the service role is the only write
    //    path — the billing-webhook pattern. The row carries field NAMES +
    //    a bounded validated-output excerpt, never input content; touches
    //    no chat table, sends nothing outbound.
    //  - lib/usage/usage-cost-store.ts — W14 Pilot Analytics slice v1: the
    //    canonical usage_cost_events ledger's first writer. Best-effort
    //    INSERT of one event_type='usage' row per LIVE AI run (alongside the
    //    ai_runs audit row above). usage_cost_events by design carries NO
    //    anon/authenticated write path (admin-only SELECT; INSERT granted to
    //    service_role only; UPDATE/DELETE/TRUNCATE revoked AND
    //    trigger-blocked — applied migration 20260728114353), so the service
    //    role is the only write path — the same billing-webhook pattern. The
    //    row carries usage facts (provider/model/tokens/EUR-cent cost),
    //    never prompts or outputs; touches no chat table, sends nothing
    //    outbound.
    //  - lib/billing/customer-store.ts — Stripe TEST multi-subject v2:
    //    the per-billing-subject Stripe customer mapping. Same
    //    billing-webhook pattern as subscription-store.ts above: the
    //    billing_customers table by design carries NO anon/authenticated
    //    write policy (owner/admin SELECT only), webhook + checkout-session
    //    flows have no user session on the write side, so service-role is
    //    the only write path. Touches no chat table, sends nothing outbound.
    //  - components/admin/vacancy-sources-section.tsx +
    //    lib/vacancy-runner/vacancy-admin-actions.ts — the vacancy-source
    //    operator SECTION on the admin control room (real-supply train; a
    //    section, not a page — the constitution blocks new screens).
    //    Superadmin-gated twice: the admin layout + requireSuperadmin around
    //    the rendering page, and an explicit isSuperadmin() FIRST in every
    //    action. Service role is
    //    genuinely required, not convenient: `vacancy_import_cursors` is
    //    RLS-enabled with ZERO policies (operator-only by construction), so
    //    no user-session client can read checkpoint health or record a run.
    //    Writes touch ONLY the two vacancy tables (pinned by
    //    vacancy-source-boundary section (j) — the store layer may name only
    //    `public_vacancies` and `vacancy_import_cursors`). Imports past a
    //    closed governance row or env switch are refused by the runner
    //    regardless of the admin's wishes. Touches no chat table, sends
    //    nothing outbound.
    //  - lib/profile/avatar.ts — D1 (owner 2026-09-30): signs ONE storage
    //    path for one hour, and only a path the database has just returned
    //    to the VIEWER's own session through `worker_avatar_path_v1` (the
    //    worker, or an ACTIVE work relationship — never discovery alone,
    //    never a role alone; the path must be in the worker's own folder).
    //    The service key is used for storage signing only: no table read,
    //    no chat table, no write, nothing public.
    //  - lib/notifications/event-emitters.ts — durable notification events
    //    v1. Emits ONE append-only notification_events row per completed
    //    domain write (booking propose/respond, absence request/review,
    //    engagement creation), for the OTHER party — a cross-user insert no
    //    user-session client can perform, and notification_events by design
    //    grants authenticated NO INSERT at all (users must not fabricate
    //    events), so service role is the only write path — the audit-store
    //    pattern. Recipients are resolved from the domain rows themselves;
    //    metadata is allowlisted (country/roleSlug/startDate — never free
    //    text). Fire-and-forget AFTER the domain RPC succeeded; touches no
    //    chat table, sends nothing outbound. Owner-gated store
    //    (docs/human-gates/notification-events-gate.md) — every call
    //    degrades to feature_unavailable until applied.
    //    v6 (value train 2, B2) adds ONE more emitter in this same file: the
    //    weekly personal digest, materialized read-time on a dashboard visit
    //    at most once per ISO week (deterministic per-week entity id + the
    //    UNIQUE dedupe key). Recipient is the signed-in worker themselves,
    //    the row carries NO metadata (§19(d): computed fit values are never
    //    persisted), and the same fire-and-forget/service-role posture
    //    applies — no new caller file, no new bypass.
    //    Completion v1 (notifications) updates the "sends nothing outbound"
    //    clause for THIS file only: after a successful durable insert the
    //    awaited deliver path MAY send one notification email through the
    //    audited transactional adapter (lib/email/transactional.ts) — but
    //    ONLY where the recipient stored an explicit per-type email opt-in
    //    (consent-first, default OFF) and the owner configured a real
    //    provider; otherwise it is a tagged no-op. The same file also gained
    //    the weekly-digest cron sweep (service-role reads of journal_entries
    //    / workers to resolve recipients) — still no chat table, still the
    //    one audited emitter home.
    //
    //  - lib/billing/checkout-operations-store.ts — billing safety v1 (owner
    //    directive 2026-09-05): the SERVER-side checkout-operation identity
    //    (`billing_checkout_operations`) behind every Checkout Session — the
    //    row the Stripe idempotency key is derived from, so a double click /
    //    two tabs / a retry reuse one session. Same billing-table posture as
    //    subscription-store.ts: the table carries NO authenticated write
    //    policy by design (admin SELECT only — it is an evidence record), the
    //    checkout route and the webhook write it with no user-session write
    //    path. Writes ONLY that table; touches no chat table; sends nothing
    //    outbound.
    //  - lib/billing/reconcile.ts — billing safety v1 READ-ONLY reconciliation
    //    (superadmin-gated by an explicit isSuperadmin() re-check; the
    //    launch-readiness pattern). Reads billing_subscriptions /
    //    billing_customers / payment_webhook_events /
    //    billing_checkout_operations — the last three are admin-SELECT via
    //    public.is_admin() (active_role only) while the app's admin signal is
    //    dual, so the service role is the only read path that agrees with the
    //    app gate. Writes NOTHING (the report states writesPerformed: 0);
    //    provider access is the adapter's read-only methods; never a charge;
    //    touches no chat table; sends nothing outbound.
    //  - lib/billing/effective-entitlements.ts — payments production calm v1
    //    (2026-09-22): the ORGANIZATION-subject entitlement read. READ-ONLY
    //    over billing_subscriptions, and only when the server-resolved
    //    billing subject is an organization. Service role is genuinely
    //    required, not convenient: the table's ONLY SELECT policy is
    //    `owner_id = auth.uid() or is_admin()` (20260613200000), so through
    //    the user client an organization's plan was visible solely to the
    //    profile that paid — a co-manager holding manage-billing in the same
    //    workspace resolved as free and never got the 10-position limit.
    //    The authority is the SERVER-resolved subject (resolveBillingSubject
    //    → resolveEmployerCompanyContext: the caller's own active
    //    company_memberships row through the RLS-scoped session — the same
    //    subject the checkout route binds a session to), never a client
    //    value; the query is filtered by that organization id AND the
    //    adapter mode; the projection is plan_key / status /
    //    provider_subscription_id / updated_at (no payer identity, no
    //    customer id, no amount); it writes nothing (P7 guard) and falls
    //    back to the user client when no service key is configured.
    //    Personal subjects keep the user-scoped read (owner_id = auth.uid()
    //    IS the policy). No RLS change; touches no chat table; sends
    //    nothing outbound.
    //  - lib/communication/communication-core.ts — THE ONE EXCEPTION to "no
    //    chat table is touched with the service role" (authority closure,
    //    audit 2026-10-06 F-1). It performs exactly ONE service-role write:
    //    inserting the OTHER participant(s) into a conversation THE CALLER
    //    JUST CREATED under their own RLS, and only after a ContactAuthority
    //    (lib/communication/contact-authority.ts) proves the section 8.1
    //    contact gate held. Service role is genuinely required, not
    //    convenient: migration 20261006100100 makes the database refuse any
    //    end-user session that inserts ANOTHER profile into a conversation
    //    (before it, any signed-in account could add anyone and message them,
    //    bypassing the gate entirely), and the section 8.1 permission is a
    //    server-side evaluation over many relationship facts that must not be
    //    re-implemented in SQL as a parallel authorization system. The
    //    authority is an identity-checked server-side token a browser cannot
    //    forge; the browser-callable action (actions.ts) never has one and
    //    never imports this client. Nothing is READ with the service role
    //    (participants are still read under the sender's session), the
    //    creator's own row and the thread are written under their own RLS,
    //    and nothing is sent outbound. Pinned in
    //    lib/guards/authority-closure-first-package.test.ts (exactly one
    //    call, after the authority gate, only conversation_participants).
    //  - (RETIRED 2026-10-12: lib/company/team-offer-conversation.ts now reads
    //    through the party-gated team_offer_thread_party_v1 and holds no
    //    service-role client; prod service_role could not read these tables.)
    //    Former note — the brigade-offer
    //    negotiation thread (2026-10-11). READ-ONLY, three columns, AFTER the
    //    caller's side was proven by their OWN authorized read (the offer row
    //    under team_demand_offers_select_v1 for the supplier; the
    //    receiver-gated list_team_offers_for_request_v1 for the need's owner):
    //    the counterpart's profile id (customer_requests.profile_id or
    //    team_demand_offers.offered_by) and the offering team's name. The ids
    //    never reach the client; they only become the other participant of
    //    the gated thread. Service role is required because the two parties
    //    deliberately cannot read each other's rows. Forward-fix: the supply
    //    offer negotiation migration (20261011200000) can expose the
    //    counterpart through a party-gated RPC and retire this read.
    //
    // None of the others touch a chat table; they write only billing_* /
    // payment_webhook_events / one intake status column / the append-only
    // ai_runs audit row / the two operator-only vacancy tables / the
    // append-only notification_events rows (the reads write nothing at all).
    expect(
      callers.sort(),
      `unexpected service-role caller(s) — update docs/audits/CHAT_VISIBILITY_AUDIT.md and justify: ${callers.join(", ")}`,
    ).toEqual([
      // 2026-10-19: the automated GDPR erasure sweep. It calls ONLY the
      // service-role-granted privacy_erasure_* / erase_user_account_v3 RPCs and
      // the Storage API for the listed files of the person being erased; it
      // reads no chat table itself (the executor severs message authorship
      // inside the database, by the reviewed registry).
      "app/api/cron/privacy-erasure/route.ts",
      "app/api/internal/capability-readback/v1/route.ts",
      "app/api/internal/commercial-requests/v1/route.ts",
      // 2026-11-14: registrations daily, aggregate counts only through the service_role-only
      // lm_registrations_daily_v1 RPC; reads no chat table.
      "app/api/internal/registrations-daily/v1/route.ts",
      "components/admin/product-metrics-section.tsx",
      "components/admin/vacancy-sources-section.tsx",
      "lib/admin/billing-actions.ts",
      "lib/admin/company-need-intakes.ts",
      "lib/admin/launch-readiness.ts",
      "lib/ai/runtime/audit-store.ts",
      // OI-190 billing notices: reads ONLY billing_subscriptions (org by
      // provider customer), company_memberships (active owners) and
      // profiles (their e-mail + locale) from the signed webhook, which has
      // no user session, to address a billing e-mail through the existing
      // guarded transactional sender. Its ONE write (review of #4056 N4) is
      // the per-event notice claim on the event's own payment_webhook_events
      // payload, so a redelivery never e-mails twice. No chat table.
      "lib/billing/billing-notices.ts",
      "lib/billing/checkout-operations-store.ts",
      "lib/billing/customer-store.ts",
      // 2026-12-09 (review of #4056 N3): READ-ONLY dispute hold of ONE
      // organization (its billing_subscriptions ids, then the dispute records
      // in payment_webhook_events) for the change-plan route; the organization
      // is the server-resolved billing subject. Writes nothing; no chat table.
      "lib/billing/dispute-state.ts",
      "lib/billing/effective-entitlements.ts",
      // 2026-12-10 (owner decision 2026-12-09, no new limit for existing
      // organizations): READ-ONLY, one column (organizations.created_at) of
      // the ONE organization the caller's employer gate proved. Service role
      // because a governance member without an engagement row cannot see the
      // row, and "cannot see" must not become "exempt". Returns
      // existing|new|unknown; writes nothing; touches no chat table.
      "lib/billing/existing-organization.ts",
      // 2026-12-09 (OI-188): the checkout route's Paid Services Terms
      // acceptance writer — billing_paid_terms_acceptances only, insert-only,
      // service role is the only write path. No chat table, nothing outbound.
      "lib/billing/paid-terms-store.ts",
      // 2026-12-09 (FN-7.15, plan caps): ONE head-only COUNT of an
      // organization's ACTIVE governance memberships, only when a person
      // ACCEPTS an invitation (they are not a member yet, so RLS hides the
      // member list from them). Scoped by the organization their OWN
      // invitation names; returns a number, never a row; writes nothing;
      // touches no chat table. CHAT_VISIBILITY_AUDIT.md row.
      // 2026-12-10 (OI-197): READ-ONLY chargeback-hold read for the caller's OWN
      // add-ons (dispute-state.ts, the same read effective-entitlements makes).
      // Runs only with BILLING_PERSON_ENABLED on (off). No chat table.
      "lib/billing/person-ai-allowance.ts",
      "lib/billing/plan-caps-gate.ts",
      // 2026-12-10 (cancel self-service): READ-ONLY billing_subscriptions,
      // because their RLS shows a row only to the PAYER and any billing
      // manager must reach the organization's subscription. The organization
      // is the server-resolved billing subject; every subscription on the
      // customer is re-checked against the caller's manage-billing authority.
      // Writes nothing; touches no chat table.
      "lib/billing/portal-customer.ts",
      "lib/billing/reconcile.ts",
      // 2026-12-09 (owner decision, SELLER_AND_VAT): the sale-record store.
      // Writes ONLY billing_sale_records (append-only: SELECT + INSERT) from the
      // signed webhook, which has no user session, and reads the same table for
      // the OSS running total. No chat table, nothing outbound.
      "lib/billing/sale-record-store.ts",
      "lib/billing/subscription-store.ts",
      // 2026-10-23 (Stripe Tax, owner order): the tax evidence store. Writes
      // ONLY billing_tax_evidence from the signed webhook (no user session) —
      // the same billing-table design: no authenticated write policy, the
      // service role is the only writer. Its admin review list and "mark
      // reviewed" re-check isSuperadmin() inside the module. No chat table,
      // nothing outbound.
      "lib/billing/tax-evidence-store.ts",
      "lib/commercial/handoff-dispatch.ts",
      "lib/commercial/live-payments-flag.ts",
      // 2026-12-01: CDN purge after a participant removal (OI-137). Runs only
      // after the caller's own revoke_conversation_participant succeeded;
      // reads ONLY storage_path of that one thread with the CALLER's session
      // (service_role has no grant on the table; paged, never returned or
      // logged), and uses the service client only for Storage purgeCache,
      // which accepts only the service key. Writes, copies, moves and deletes
      // nothing; nothing outbound.
      "lib/communication/attachment-cdn-purge.ts",
      "lib/communication/communication-core.ts",
      "lib/company/claim-public-intake.ts",
      "lib/email/send-ledger-store.ts",
      // 2026-12-23: the weekly Eurostat refresh (cron eurostat-import). Inserts
      // public EU aggregates into market_intelligence_observations and closes
      // the superseded ones; no person, no chat table, no caller input.
      "lib/eurostat-import/eurostat-refresh.ts",
      // 2026-11-01: the project forecast on read. Calls ONLY the service-role-
      // granted forecast_project_facts_v1 (opaque keys, statuses, dates, numbers;
      // no text, no names), and only AFTER the viewer's own session passed the
      // database's can_manage_project for that project. Reads no chat table,
      // writes nothing.
      "lib/forecast/forecast-read.ts",
      // 2026-10-24: the forecast scheduler (cron forecast-recompute). ONLY the
      // three service-role forecast doors; no chat table; nothing outbound.
      "lib/forecast/forecast-store.ts",
      "lib/invitations/delivery-attempts.ts",
      "lib/invitations/delivery-retry-run.ts",
      // 2026-11-30 (P3): "send a new link" on an expired partner invitation,
      // pressed by the person. Only service_role RPCs: resend_invitation_v1
      // (partner path), mark_external_referral_delivery_v1 and, via
      // signup-bridge / delivery-attempts, their own reads. No chat table.
      "lib/invitations/expired-referral-renewal.ts",
      "lib/invitations/external-referral-receive.ts",
      "lib/invitations/external-referral-reprocess-run.ts",
      "lib/invitations/public-preview.ts",
      "lib/invitations/signup-bridge.ts",
      "lib/lmc/compensation.ts",
      "lib/lmc/wallet.ts",
      "lib/notifications/event-emitters.ts",
      // 2026-12-10 (OI-197): READ-ONLY chargeback-hold read for the caller's OWN
      // add-ons (dispute-state.ts, the same read effective-entitlements makes).
      // Runs only with BILLING_PERSON_ENABLED on (off). No chat table.
      "lib/person-addons/cv-translation.ts",
      "lib/profile/avatar.ts",
      "lib/sales/lead-intake.ts",
      "lib/supply-bridge/feed-source.ts",
      // Owner-approved self opt-in dispatcher: three service-only bounded schedule RPCs;
      // no chat reads, actor input, direct report writes or approval decisions.
      "lib/timesheets/timesheet-schedule-runner.ts",
      "lib/usage/usage-cost-store.ts",
      "lib/vacancy-runner/vacancy-admin-actions.ts",
      "lib/vacancy-store/vacancy-translation-entitlement.ts",
      "lib/vacancy-store/vacancy-translation-read.ts",
    ]);
  });

  /**
   * Replaces "the anon leads funnel writes only `leads`" — security audit M-04.
   * The funnel route is gone, so the stronger assertion is that it stays gone:
   * an unauthenticated endpoint holding a service-role client must not be
   * reintroduced. Re-adding the file is exactly the regression this catches.
   */
  it("the unauthenticated service-role leads funnel stays deleted (M-04)", () => {
    expect(
      existsSync(join(APP, "app/api/leads/route.ts")),
      "app/api/leads/route.ts is back. It was removed by security audit M-04: an " +
        "UNAUTHENTICATED route holding a service-role (RLS-bypassing) client with no " +
        "rate limit and no callers. If an anonymous lead funnel is genuinely needed, " +
        "it must use an anon RLS policy or a contained SECURITY DEFINER RPC plus a " +
        "rate limit — not the admin client.",
    ).toBe(false);
  });
});

describe("chat visibility — the hostile negative e2e exists and is wired", () => {
  const spec = read("tests/e2e/chat-visibility-rls.spec.ts");

  it("covers all six required negative scenarios", () => {
    // 1 same-org non-participant, 2 other-org + ID guess, 3 owner grant+revoke,
    // 4 anon zero access, 6 revocation-not-delete.
    expect(spec).toMatch(/same-organization non-participant sees nothing/i);
    expect(spec).toMatch(/other-organization user sees nothing/i);
    expect(spec).toMatch(/un-revoked grant row/i);
    expect(spec).toMatch(/cannot un-revoke themselves/i);
    expect(spec).toMatch(/anon role has zero access/i);
    expect(spec).toMatch(/cannot be DELETEd/i);
  });

  it("runs serial against the local stack only (never cloud)", () => {
    expect(spec).toMatch(/describe\.configure\(\{ mode: "serial" \}\)/);
    expect(spec).toMatch(/refuses non-local stack/i);
  });
});
