import { expect, test } from "@playwright/test";

import { BASE, isolatedStack, lit, mailsTo, onboard, setUpCompany, signUp, sql, sqlExec, userId } from "./isolated-web-a-helpers";

/**
 * THE SCHEDULED JOBS, END TO END, ON SYNTHETIC DATA (journey matrix I16, C19,
 * M07, W23; register 1.13 / 3.34 / 6.16) - on the THROWAWAY local stack of
 * signup-isolated.yml. Until now these cron routes were covered by unit tests
 * only; here each REAL route runs against the REAL migrated database and the
 * test reads what it changed:
 *
 *   CR-0 every route refuses a call without / with a wrong machine secret;
 *   CR-1 forecast-recompute computes a due project once, then not again today;
 *   CR-2 timesheet-reports runs a due schedule once and records its outcome,
 *        and a second tick leaves it alone;
 *   CR-3 commercial-handoffs is inert while the partner door is not configured
 *        (no row of the queue changes);
 *   CR-4 referral-reprocess: a partner referral stored while no mailbox was
 *        configured is counted by the dry run (nothing changes), then the
 *        control run mails exactly that one person - to the CI catcher only -
 *        with a working invitation link, and marks it sent;
 *   CR-5 invitation-delivery-retry: health counts that delivery; retry mode
 *        runs and never touches an invitation that is not due.
 *
 * Mail goes only to the job's local catcher (MAIL_APP_BASE / APP_MAIL_API, the
 * same rule as notifications-isolated-web-a.spec.ts); production hosts are
 * blackholed on the runner. Not run here: billing-recovery and privacy-erasure
 * (their own gates), weekly-digest and job-alerts (notifications walk).
 * Result class: PASS_CI_ONLY.
 */

const APP = process.env.MAIL_APP_BASE ?? "";
const APP_MAIL = process.env.APP_MAIL_API ?? "";
const CRON = process.env.CRON_SECRET ?? "";
const SECRET = (process.env.EXTERNAL_REFERRAL_TOKEN_NONSTOP ?? "").trim();

test.skip(
  !isolatedStack() || !/^http:\/\/127\.0\.0\.1:\d+$/.test(APP) || APP_MAIL !== "http://127.0.0.1:54334" || !CRON,
  "local stack with the CI mail catcher only (MAIL_APP_BASE, APP_MAIL_API, CRON_SECRET)",
);
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const RUN = Date.now().toString(36);
const OWNER = `cron.owner.${RUN}@local.test`;
/** Not a synthetic-pattern address (those are never re-sent by design); the
 *  .invalid domain cannot exist and the catcher relays nothing. */
const REFERRED = `cron-referral-${RUN}@catcher.invalid`;

const s: { owner?: string; org?: string; project?: string; schedule?: string; invitation?: string } = {};

type Method = "GET" | "POST";
async function cron(method: Method, route: string, query = "", secret: string | null = CRON) {
  const headers: Record<string, string> = {};
  if (secret !== null) headers.Authorization = `Bearer ${secret}`;
  const r = await fetch(`${APP}/api/cron/${route}${query}`, { method, headers });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

test("CR-0. every scheduled route refuses a caller without the machine secret", async () => {
  const routes: Array<[Method, string]> = [
    ["GET", "timesheet-reports"],
    ["GET", "forecast-recompute"],
    ["GET", "commercial-handoffs"],
    ["GET", "eurostat-import"],
    ["POST", "invitation-delivery-retry"],
    ["POST", "referral-reprocess"],
  ];
  for (const [method, route] of routes) {
    expect((await cron(method, route, "", null)).status, `${route} without a secret`).toBe(401);
    expect((await cron(method, route, "", `${CRON}x`)).status, `${route} with a wrong secret`).toBe(401);
  }
});

test("CR-1. forecast-recompute computes a due project once, and not again the same day", async ({ page }) => {
  await signUp(page, BASE, OWNER);
  await onboard(page, "hire", `Synthetic Cron Owner ${RUN}`);
  await setUpCompany(page, `QA-SYNTHETIC Cron Company ${RUN}`);
  s.owner = await userId(OWNER);
  const orgs = sql<{ id: string }>(
    `select id from public.organizations where owner_profile_id = ${lit(s.owner)} and organization_type <> 'team'`,
  );
  expect(orgs.length, "the setup created one organization").toBe(1);
  s.org = orgs[0]!.id;

  // A live project of that organization, recomputed DAILY (due at once: never computed).
  sqlExec(`insert into public.organization_forecast_settings (organization_id, mode, enabled)
           values (${lit(s.org)}, 'daily', true)
           on conflict (organization_id) do update set mode = 'daily', enabled = true`);
  sqlExec(`insert into public.projects (organization_id, title, city, status)
           values (${lit(s.org)}, ${lit(`QA-SYNTHETIC forecast ${RUN}`)}, 'Vilnius', 'live')`);
  const [project] = sql<{ id: string }>(
    `select id from public.projects where title = ${lit(`QA-SYNTHETIC forecast ${RUN}`)}`,
  );
  s.project = project!.id;
  const state = () =>
    sql<{ last_computed_at: string; last_version: number }>(
      `select last_computed_at, last_version from public.project_forecast_state where project_id = ${lit(s.project!)}`,
    );
  const versions = () =>
    sql<{ n: number }>(`select count(*)::int as n from public.project_forecasts where project_id = ${lit(s.project!)}`)[0]!.n;
  expect(state(), "never computed before the tick").toEqual([]);

  // A pass is bounded (25 projects); other walks' projects may be due too, so
  // tick until ours is reached - each project leaves the due list once computed.
  for (let i = 0; i < 12 && state().length === 0; i += 1) {
    const r = await cron("GET", "forecast-recompute");
    expect(r.status, "the recompute pass runs").toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.failed, "no project failed").toBe(0);
  }
  const [first] = state();
  expect(first, "the due project was computed").toBeTruthy();
  expect(first!.last_version).toBe(1);
  expect(versions(), "one stored forecast version").toBe(1);

  const again = await cron("GET", "forecast-recompute");
  expect(again.status).toBe(200);
  expect(state()[0]!.last_computed_at, "a daily project is not recomputed twice a day").toBe(first!.last_computed_at);
  expect(versions()).toBe(1);
});

test("CR-2. timesheet-reports runs a due schedule once and records the outcome", async () => {
  expect(s.org && s.owner, "CR-1 created the company").toBeTruthy();
  sqlExec(`insert into public.workflow_definitions (organization_id, slug, name, context_entity_type, created_by)
           values (${lit(s.org!)}, ${lit(`cron_timesheet_${RUN}`)}, 'Synthetic timesheet approval', 'timesheet', ${lit(s.owner!)})`);
  const [def] = sql<{ id: string }>(
    `select id from public.workflow_definitions where organization_id = ${lit(s.org!)} and slug = ${lit(`cron_timesheet_${RUN}`)}`,
  );
  sqlExec(`insert into public.timesheet_schedules
             (profile_id, organization_id, definition_id, frequency, local_time, time_zone, enabled, next_run_at)
           values (${lit(s.owner!)}, ${lit(s.org!)}, ${lit(def!.id)}, 'daily', '06:00', 'UTC', true, now() - interval '1 minute')`);
  const [schedule] = sql<{ id: string; next_run_at: string }>(
    `select id, next_run_at from public.timesheet_schedules
      where profile_id = ${lit(s.owner!)} and organization_id = ${lit(s.org!)}`,
  );
  s.schedule = schedule!.id;
  const row = () =>
    sql<{ enabled: boolean; last_outcome: string | null; last_run_at: string | null; next_run_at: string }>(
      `select enabled, last_outcome, last_run_at, next_run_at from public.timesheet_schedules where id = ${lit(s.schedule!)}`,
    )[0]!;
  expect(row().last_run_at, "not run before the tick").toBeNull();

  const r = await cron("GET", "timesheet-reports");
  expect(r.status, "the schedule runner answers").toBe(200);
  expect(r.body.ok).toBe(true);
  expect(Number(r.body.processed), "our due schedule was processed").toBeGreaterThanOrEqual(1);

  const after = row();
  expect(after.last_run_at, "the run is recorded").not.toBeNull();
  // The owner set up a company, not a worker record, and the template has no
  // published version: the runner must REFUSE (never fabricate a timesheet)
  // and switch the schedule off so it does not fail every minute.
  const hasWorker = sql<{ n: number }>(`select count(*)::int as n from public.workers where profile_id = ${lit(s.owner!)}`)[0]!.n > 0;
  expect(after.last_outcome).toBe(hasWorker ? "no_template" : "not_allowed");
  expect(after.enabled, "a refused schedule is switched off").toBe(false);
  expect(after.next_run_at).toBe(schedule!.next_run_at);
  expect(
    sql<{ n: number }>(`select count(*)::int as n from public.timesheets where organization_id = ${lit(s.org!)}`)[0]!.n,
    "no timesheet was created",
  ).toBe(0);

  const again = await cron("GET", "timesheet-reports");
  expect(again.status).toBe(200);
  expect(row().last_run_at, "a switched-off schedule is not run again").toBe(after.last_run_at);
});

test("CR-3. commercial-handoffs is inert while the partner door is not configured", async () => {
  const snapshot = () =>
    sql<{ status: string; n: number }>(
      `select status, count(*)::int as n from public.commercial_handoffs group by status order by status`,
    );
  const before = snapshot();
  const r = await cron("GET", "commercial-handoffs");
  expect(r.status).toBe(503);
  expect(r.body.reason, "the job has no partner endpoint or token").toBe("not_configured");
  expect(snapshot(), "no queued hand-off changed").toEqual(before);
});

test("CR-4. referral-reprocess: the dry run changes nothing; the control run mails exactly the one unsent referral", async ({ request }) => {
  expect(SECRET.length, "the job sets a throwaway EXTERNAL_REFERRAL_TOKEN_NONSTOP").toBeGreaterThanOrEqual(32);
  // Stored through the REAL partner door on the instance WITHOUT a mailbox:
  // the referral is kept, and nobody is mailed.
  const res = await request.post(`${BASE}/api/referrals/external/v1`, {
    headers: { "x-referral-source": "nonstop", authorization: `Bearer ${SECRET}`, "content-type": "application/json" },
    data: {
      v: 1,
      kind: "NONSTOP_WORKER_REFERRAL",
      leadId: `lead_cron_${RUN}`,
      locale: "en",
      worker: {
        subjectType: "INDIVIDUAL_WORKER",
        professions: [{ id: "welder", raw: "Welder" }],
        sectors: ["construction"],
        skills: [],
        languages: ["English"],
        destinations: [],
        contact: { name: "Cron Referral Person", email: REFERRED },
      },
      consent: { given: true, text: "Synthetic consent text for the isolated walk.", version: "worker-broader-search-v1" },
      requests: ["WORKER_PROFILE"],
    },
  });
  expect(res.status(), "the door stores the referral").toBe(201);
  s.invitation = ((await res.json()) as { invitationId: string }).invitationId;
  const inv = () =>
    sql<{ delivery_status: string; token_hash: string; last_sent_at: string | null }>(
      `select delivery_status, token_hash, last_sent_at from public.invitations where id = ${lit(s.invitation!)}`,
    )[0]!;
  const stored = inv();
  expect(stored.delivery_status, "stored while no mailbox was configured").toBe("not_sent");

  const dry = await cron("POST", "referral-reprocess", "?mode=dry_run");
  expect(dry.status).toBe(200);
  expect(dry.body.outcome).toBe("dry_run");
  expect(dry.body.emailConfigured, "the mail instance has a mailbox").toBe(true);
  expect(Number(dry.body.eligible), "the unsent referral is counted").toBeGreaterThanOrEqual(1);
  expect(dry.body.sent).toBe(0);
  expect(inv(), "a dry run rotates nothing and sends nothing").toEqual(stored);
  expect(await mailsTo(APP_MAIL, REFERRED)).toEqual([]);

  expect((await cron("POST", "referral-reprocess", "?mode=everything")).status, "an unknown mode is refused").toBe(400);

  const control = await cron("POST", "referral-reprocess", "?mode=control");
  expect(control.status).toBe(200);
  expect(control.body.outcome).toBe("done");
  expect(control.body.attempted, "the control run touches exactly one referral").toBe(1);
  expect(control.body.sent).toBe(1);
  const after = inv();
  expect(after.delivery_status).toBe("sent");
  expect(after.last_sent_at).not.toBeNull();

  let mails: Awaited<ReturnType<typeof mailsTo>> = [];
  for (let i = 0; i < 30 && mails.length === 0; i += 1) {
    mails = await mailsTo(APP_MAIL, REFERRED);
    if (mails.length === 0) await new Promise((r) => setTimeout(r, 1000));
  }
  expect(mails, "exactly one invitation mail reached the CI catcher").toHaveLength(1);
  const link = mails[0]!.text.replace(/&amp;/g, "&").match(/https:\/\/[^\s"'<>]+\/en\/invite\/[^\s"'<>]+/)?.[0];
  expect(link, "the mail carries the person's English invitation link on the canonical origin").toBeTruthy();
  // The link opens the invitation on this stack (same path, local origin).
  const landing = await request.get(`${BASE}${new URL(link!).pathname}`);
  expect(landing.status(), "the mailed link opens").toBe(200);
});

test("CR-5. invitation-delivery-retry: health counts the delivery; retry never touches what is not due", async () => {
  expect(s.invitation, "CR-4 created the referral").toBeTruthy();
  const health = await cron("POST", "invitation-delivery-retry", "?mode=health");
  expect(health.status).toBe(200);
  expect(health.body.ok).toBe(true);
  const h = health.body.health as { attempts: number; sent: number } | undefined;
  expect(h, "the health snapshot is returned").toBeTruthy();
  const attempts = sql<{ n: number }>(
    `select count(*)::int as n from public.invitation_delivery_attempts_v1
      where invitation_id = ${lit(s.invitation!)} and outcome = 'sent'`,
  )[0]!.n;
  expect(attempts, "the control send was recorded as an attempt").toBeGreaterThanOrEqual(1);
  expect(h!.sent, "health counts it").toBeGreaterThanOrEqual(attempts);
  expect(health.body.attempted, "health mode sends nothing").toBe(0);

  const before = sql<{ delivery_status: string; last_sent_at: string }>(
    `select delivery_status, last_sent_at from public.invitations where id = ${lit(s.invitation!)}`,
  )[0];
  const retry = await cron("POST", "invitation-delivery-retry", "?mode=retry");
  expect(retry.status).toBe(200);
  expect(retry.body.ok).toBe(true);
  expect(
    sql<{ delivery_status: string; last_sent_at: string }>(
      `select delivery_status, last_sent_at from public.invitations where id = ${lit(s.invitation!)}`,
    )[0],
    "a delivered invitation is never retried",
  ).toEqual(before);
  expect((await mailsTo(APP_MAIL, REFERRED)).length, "no second mail").toBe(1);

  expect((await cron("POST", "invitation-delivery-retry", "?mode=nope")).status).toBe(400);
});
