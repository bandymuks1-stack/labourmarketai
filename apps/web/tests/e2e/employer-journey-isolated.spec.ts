import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { clickUntilVisible } from "./click-until-visible";
import {
  accessToken,
  BASE,
  SB_ANON,
  SB_URL,
  isolatedStack,
  lit,
  onboard,
  publishNeed,
  setUpCompany,
  signUp,
  sql,
  sqlExec,
  userId,
  verifyCompanyAsLocalAdmin,
} from "./isolated-web-a-helpers";

/**
 * THE OWNER'S EMPLOYER JOURNEY, END TO END, on a THROWAWAY LOCAL Supabase stack, at 390 px (phone,
 * touch) and 1440 px. Coordinator order 2026-11-22: sign-up → company profile → posting a need →
 * candidate search → offers → messaging → agreeing terms → choosing the worker → project →
 * journals. Each step checks that the data is SAVED, that the result SHOWS (and survives a
 * reload), that RIGHTS hold (a second, unrelated company sees nothing), and that errors are clear.
 *
 *   E-1  sign-up: a new person creates an account and chooses to hire;
 *   E-2  company profile: the company is set up and its public description saved and reopened;
 *   E-3  posting a need: the need is stored once and listed on the company's own needs page;
 *   E-4  candidate search: a discoverable, available worker is found among the need's candidates;
 *   E-5  offers: the company proposes a start (with its terms) to the worker;
 *   E-6  messaging: worker and company write both ways; the stranger reads nothing;
 *   E-7  agreeing terms: the worker sees the proposed start and the company's terms before deciding;
 *   E-8  choosing the worker: the worker accepts; the hire is stored as an active engagement;
 *   E-9  project: the company creates a project and puts the hired worker on it;
 *   E-9b a work instruction reaches the hired worker, who is notified of the new message (MSG-3);
 *   E-10 journals: the hire is a work relationship (HIRE-5); the worker records a day on the project; the
 *        company confirms it; the hours show on the worker's Living CV and on the company's project.
 */
const RUN = `${Date.now().toString(36)}`;
const email = (who: string) => `emp-${who}-${RUN}@walk.labourmarket.test`;

type Width = { name: string; viewport: { width: number; height: number }; mobile: boolean };
const WIDTHS: Width[] = [
  { name: "1440", viewport: { width: 1440, height: 900 }, mobile: false },
  { name: "390", viewport: { width: 390, height: 844 }, mobile: true },
];

test.skip(!isolatedStack(), "isolated stack only (SIGNUP_ISOLATED=1 against a local Supabase)");
test.setTimeout(240_000);

const sessions = new Map<string, Awaited<ReturnType<BrowserContext["storageState"]>>>();

async function open(browser: Browser, w: Width, who?: string): Promise<{ page: Page; done: () => Promise<void> }> {
  const ctx = await browser.newContext({
    viewport: w.viewport,
    isMobile: w.mobile,
    hasTouch: w.mobile,
    timezoneId: "UTC",
    storageState: who ? sessions.get(who) : undefined,
  });
  const page = await ctx.newPage();
  return {
    page,
    done: async () => {
      if (who) sessions.set(who, await ctx.storageState());
      await ctx.close();
    },
  };
}

/** A read under RLS with the person's OWN session; an error is a failure, never "zero". */
async function rowsAs(address: string, path: string): Promise<unknown[]> {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    headers: { apikey: SB_ANON, Authorization: `Bearer ${await accessToken(address)}` },
  });
  if (!r.ok) throw new Error(`read as ${address.split("@")[0]} → ${r.status}`);
  return (await r.json()) as unknown[];
}

async function fits(page: Page, what: string): Promise<void> {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, `${what}: no sideways scroll`).toBeLessThanOrEqual(1);
}

const message = (page: Page, text: string) => page.locator('[data-testid^="message-text-"]', { hasText: text }).first();

for (const w of WIDTHS) {
  const COMPANY = email(`company${w.name}`);
  const STRANGER = email(`stranger${w.name}`);
  const WORKER = email(`worker${w.name}`);
  const ORG = `Synthetic Employer Journey ${w.name} ${RUN}`;
  const STRANGER_ORG = `Synthetic Stranger Employer ${w.name} ${RUN}`;
  const ROLE = `Employer journey tiler ${w.name} ${RUN}`;
  const ABOUT = `We renovate bathrooms ${w.name} ${RUN}`;
  const TERMS = `Two weeks, own tools, start at 8:00 ${w.name} ${RUN}`;
  const PROJECT = `Employer journey project ${w.name} ${RUN}`;
  const ASK = `Can you start on the proposed day? ${w.name} ${RUN}`;
  const ANSWER = `Yes, I can start then. ${w.name} ${RUN}`;
  const DAY = `Tiled the second bathroom ${w.name} ${RUN}`;
  const WORKER_NAME = `Synthetic Employer Worker ${w.name} ${RUN}`;
  const START = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const s = {
    companyId: "",
    orgId: "",
    needId: "",
    workerProfileId: "",
    workerId: "",
    bookingId: "",
    conversationId: "",
    projectId: "",
    engagementId: "",
    entryId: "",
  };

  test.describe(`employer journey at ${w.viewport.width} px`, () => {
    test.describe.configure({ mode: "serial" });

    test(`E-1 (${w.name}). sign-up: a new person creates an account and chooses to hire`, async ({ browser }) => {
      const { page, done } = await open(browser, w);
      await signUp(page, BASE, COMPANY);
      await onboard(page, "hire", `Synthetic Owner ${ORG}`);
      // The session is saved only after onboarding is stored: the submit
      // answers with a redirect into the dashboard (the company setup door).
      await page.waitForURL(/\/en\/dashboard/, { timeout: 60_000 });
      sessions.set(COMPANY, await page.context().storageState());
      await done();
      s.companyId = await userId(COMPANY);
      expect(s.companyId, "the account exists").toMatch(/^[0-9a-f-]{36}$/);
    });

    test(`E-2 (${w.name}). company profile: set up, description saved and reopened`, async ({ browser }) => {
      const { page, done } = await open(browser, w, COMPANY);
      await page.goto(`${BASE}/en/dashboard/start/company`);
      await setUpCompany(page, ORG);
      const orgs = sql<{ id: string }>(
        `select organization_id::text as id from public.company_memberships where profile_id = ${lit(s.companyId)} and role = 'owner' and status = 'active'`,
      );
      expect(orgs, "the company organization exists, owned by the person").toHaveLength(1);
      s.orgId = orgs[0]!.id;
      await page.goto(`${BASE}/en/dashboard/company/settings#public-business-profile`);
      const panel = page.getByRole("main").getByTestId("business-public-profile-panel");
      await expect(panel).toBeVisible({ timeout: 60_000 });
      await panel.getByTestId("business-description-input").fill(ABOUT);
      await panel.locator("button").last().click();
      await expect(panel.getByRole("status"), "the panel says it saved").toBeVisible({ timeout: 30_000 });
      await expect
        .poll(
          () =>
            sql<{ n: number }>(
              `select count(*)::int as n from public.organizations o join public.companies c on c.id = o.legacy_company_id
                where o.id = ${lit(s.orgId)} and c.description = ${lit(ABOUT)}`,
            )[0]?.n,
          { message: "the description is stored on the company", timeout: 30_000 },
        )
        .toBe(1);
      await page.reload();
      await expect(
        page.getByRole("main").getByTestId("business-public-profile-panel").getByTestId("business-description-input"),
        "the description reopens",
      ).toHaveValue(ABOUT, { timeout: 60_000 });
      await fits(page, "the company settings");
      await done();
      await verifyCompanyAsLocalAdmin(COMPANY, email(`admin${w.name}`));
    });

    test(`E-3 (${w.name}). posting a need: stored once, listed on the company's needs`, async ({ browser }) => {
      const { page, done } = await open(browser, w, COMPANY);
      await publishNeed(page, BASE, ROLE, "LT");
      const needs = sql<{ id: string; status: string }>(
        `select id, status from public.customer_requests where (title = ${lit(ROLE)} or role_or_work_type = ${lit(ROLE)}) and profile_id = ${lit(s.companyId)}`,
      );
      expect(needs, "the need is stored once").toHaveLength(1);
      expect(needs[0]!.status, "and published").toBe("submitted");
      s.needId = needs[0]!.id;
      await page.goto(`${BASE}/en/dashboard/company/scouting?request=${s.needId}`);
      await expect(page.getByRole("main"), "the need's own page answers").toBeVisible({ timeout: 60_000 });
      await page.reload();
      await expect(page.getByRole("main").getByTestId("scouting-privacy-note"), "it still opens after a reload").toBeVisible({ timeout: 60_000 });
      await fits(page, "the need's page");
      await done();

      // A second, unrelated verified company exists (for the rights checks below).
      const st = await open(browser, WIDTHS[0]!);
      await signUp(st.page, BASE, STRANGER);
      await onboard(st.page, "hire", `Synthetic Owner ${STRANGER_ORG}`);
      await setUpCompany(st.page, STRANGER_ORG);
      sessions.set(STRANGER, await st.page.context().storageState());
      await st.done();
      await verifyCompanyAsLocalAdmin(STRANGER, email(`admin2${w.name}`));
    });

    test(`E-4 (${w.name}). candidate search: a discoverable, available worker is found for the need`, async ({ browser }) => {
      const wk = await open(browser, w);
      await signUp(wk.page, BASE, WORKER);
      await onboard(wk.page, "work", WORKER_NAME);
      await wk.page.waitForURL(/\/en\/dashboard/, { timeout: 60_000 });
      s.workerProfileId = await userId(WORKER);
      sessions.set(WORKER, await wk.page.context().storageState());
      await wk.page.goto(`${BASE}/en/dashboard/privacy#visibility`);
      const vis = wk.page.getByRole("main").getByTestId("privacy-visibility");
      await expect(vis).toBeVisible({ timeout: 60_000 });
      await clickUntilVisible(vis.getByTestId("discoverability-open"), vis.getByTestId("discoverability-grant"));
      await vis.getByTestId("discoverability-grant").click();
      await expect(vis.getByTestId("discoverability-granted")).toBeVisible({ timeout: 30_000 });
      await wk.page.goto(`${BASE}/en/dashboard/profile?tab=details#work-card-editor-section`);
      const editor = wk.page.getByRole("main").getByTestId("work-card-editor");
      await clickUntilVisible(wk.page.getByRole("main").getByTestId("work-card-editor-toggle"), editor);
      await editor.locator('select[name="availability_status"]').selectOption("available");
      await editor.getByTestId("work-card-save").click();
      await expect(wk.page.getByTestId("work-card-saved")).toBeVisible({ timeout: 30_000 });
      s.workerId = sql<{ id: string }>(`select id from public.workers where profile_id = ${lit(s.workerProfileId)}`)[0]!.id;
      // The worker applies from the work board (the employer's candidate list is built from it).
      await wk.page.goto(`${BASE}/en/dashboard/opportunities?view=all`);
      const card = wk.page.getByRole("main").locator(`li[id="opp-${s.needId}"]`).first();
      await expect(card, "the need is on the work board").toBeVisible({ timeout: 60_000 });
      const box = card.getByTestId(`interest-${s.needId}`);
      await clickUntilVisible(box.getByTestId("interest-express"), box.getByTestId("interest-sent"));
      await wk.done();

      const { page, done } = await open(browser, w, COMPANY);
      await page.goto(`${BASE}/en/dashboard/company/scouting?request=${s.needId}`);
      const cand = page.getByRole("main").getByTestId(`scout-candidate-${s.workerId}`);
      await expect(cand, "the worker is among the need's candidates").toBeVisible({ timeout: 60_000 });
      await page.reload();
      await expect(page.getByRole("main").getByTestId(`scout-candidate-${s.workerId}`), "still after a reload").toBeVisible({ timeout: 60_000 });
      await fits(page, "the candidates");
      await done();

      const st = await open(browser, w, STRANGER);
      await st.page.goto(`${BASE}/en/dashboard/company/scouting?request=${s.needId}`);
      await expect(st.page.getByRole("main").getByTestId("scouting-privacy-note"), "the stranger's page rendered").toBeVisible({ timeout: 60_000 });
      await expect(st.page.getByTestId(`scout-candidate-${s.workerId}`), "the stranger finds nobody for another company's need").toHaveCount(0);
      await st.done();
      expect(await rowsAs(STRANGER, `demand_interest_signals?request_id=eq.${s.needId}&select=id`), "the stranger reads no application").toHaveLength(0);
    });

    test(`E-5 (${w.name}). offers: the company proposes a start, with its terms`, async ({ browser }) => {
      const { page, done } = await open(browser, w, COMPANY);
      await page.goto(`${BASE}/en/dashboard/company/scouting?request=${s.needId}`);
      const c = page.getByRole("main").getByTestId(`scout-candidate-${s.workerId}`);
      await expect(c).toBeVisible({ timeout: 60_000 });
      await clickUntilVisible(c.getByTestId("propose-booking-open"), c.getByTestId("propose-booking-form"));
      await c.getByTestId("propose-booking-start-date").fill(START);
      await c.getByTestId("propose-booking-note").fill(TERMS);
      await c.getByTestId("propose-booking-send").click();
      await expect(c.getByTestId("propose-booking-sent"), "the proposal is sent").toBeVisible({ timeout: 30_000 });
      await done();
      const rows = sql<{ id: string; status: string }>(
        `select id, status from public.booking_requests where request_id = ${lit(s.needId)} and worker_id = ${lit(s.workerId)}`,
      );
      expect(rows.map((r) => r.status), "one proposal, stored").toEqual(["proposed"]);
      s.bookingId = rows[0]!.id;
      expect(await rowsAs(STRANGER, `booking_requests?id=eq.${s.bookingId}&select=id`), "the stranger reads no proposal").toHaveLength(0);
    });

    test(`E-6 (${w.name}). messaging: both ways; the stranger reads nothing`, async ({ browser }) => {
      const wk = await open(browser, w, WORKER);
      await wk.page.goto(`${BASE}/en/dashboard/opportunities?view=all`);
      const box = wk.page.getByRole("main").locator(`li[id="opp-${s.needId}"]`).first().getByTestId(`interest-${s.needId}`);
      await expect(box.getByTestId("interest-contact-employer")).toBeVisible({ timeout: 60_000 });
      await box.getByTestId("interest-contact-employer").click();
      await wk.page.waitForURL(/\/en\/dashboard\/communication\/[0-9a-f-]{36}/, { timeout: 60_000 });
      s.conversationId = /\/communication\/([0-9a-f-]{36})/.exec(wk.page.url())![1]!;
      await wk.page.getByTestId("communication-composer-input").fill(ASK);
      await wk.page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(message(wk.page, ASK)).toBeVisible({ timeout: 30_000 });
      await fits(wk.page, "the worker's thread");
      await wk.done();

      const co = await open(browser, w, COMPANY);
      await co.page.goto(`${BASE}/en/dashboard/communication/${s.conversationId}`);
      await expect(message(co.page, ASK), "the company reads it").toBeVisible({ timeout: 60_000 });
      await co.page.getByTestId("communication-composer-input").fill(ANSWER);
      await co.page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(message(co.page, ANSWER)).toBeVisible({ timeout: 30_000 });
      await co.page.reload();
      for (const t of [ASK, ANSWER]) await expect(message(co.page, t), `after a reload: ${t}`).toBeVisible({ timeout: 60_000 });
      await co.done();
      expect(
        sql<{ n: string }>(`select count(*)::text as n from public.conversation_messages where conversation_id = ${lit(s.conversationId)}`)[0]?.n,
        "both messages are stored",
      ).toBe("2");

      const st = await open(browser, w, STRANGER);
      const res = await st.page.goto(`${BASE}/en/dashboard/communication/${s.conversationId}`);
      expect(res?.status() ?? 0, "the thread URL answers the stranger without a server error").toBeLessThan(500);
      await expect(st.page.getByRole("main")).toBeVisible({ timeout: 60_000 });
      for (const t of [ASK, ANSWER]) await expect(st.page.getByText(t), "the stranger reads nothing").toHaveCount(0);
      await st.done();
      expect(await rowsAs(STRANGER, `conversation_messages?conversation_id=eq.${s.conversationId}&select=id`)).toHaveLength(0);
    });

    test(`E-7 (${w.name}). agreeing terms: the worker sees the proposed start and the terms`, async ({ browser }) => {
      const { page, done } = await open(browser, w, WORKER);
      await page.goto(`${BASE}/en/dashboard/bookings`);
      const card = page.getByRole("main").getByTestId(`booking-${s.bookingId}`);
      await expect(card, "the proposal reaches the worker").toBeVisible({ timeout: 60_000 });
      await expect(card, "with the company's terms").toContainText(TERMS);
      await expect(card.locator(`time[datetime^="${START}"]`).or(card.getByText(START)), "and the proposed start").toHaveCount(1);
      await fits(page, "the worker's bookings");
      await done();
    });

    test(`E-8 (${w.name}). choosing the worker: the worker accepts; the hire is stored`, async ({ browser }) => {
      const { page, done } = await open(browser, w, WORKER);
      await page.goto(`${BASE}/en/dashboard/bookings`);
      const card = page.getByRole("main").getByTestId(`booking-${s.bookingId}`);
      await clickUntilVisible(card.getByTestId("booking-accept-open"), card.getByTestId("booking-accept-confirm"));
      await card.getByTestId("booking-accept-confirm").click();
      await expect
        .poll(() => sql<{ status: string }>(`select status from public.booking_requests where id = ${lit(s.bookingId)}`)[0]?.status, {
          timeout: 30_000,
        })
        .toBe("accepted");
      await page.reload();
      await expect(page.getByRole("main").getByTestId(`booking-${s.bookingId}`), "the accepted booking still shows").toBeVisible({ timeout: 60_000 });
      await done();
      await expect
        .poll(
          () =>
            sql<{ n: string }>(
              `select count(*)::text as n from public.company_worker_engagements where worker_id = ${lit(s.workerId)} and status = 'active'`,
            )[0]?.n,
          { message: "the hire is an active engagement", timeout: 30_000 },
        )
        .toBe("1");
      const co = await open(browser, w, COMPANY);
      await co.page.goto(`${BASE}/en/dashboard/bookings`);
      await expect(co.page.getByRole("main").getByTestId(`booking-${s.bookingId}`), "the company sees the accepted booking").toBeVisible({ timeout: 60_000 });
      await co.done();
    });

    test(`E-9 (${w.name}). project: created, the hired worker put on it`, async ({ browser }) => {
      const { page, done } = await open(browser, w, COMPANY);
      await page.goto(`${BASE}/en/dashboard/company/projects/new`);
      const main = page.getByRole("main");
      await main.getByTestId("project-name-input").fill(PROJECT);
      await main.locator('input[name="location"]').fill("Göteborg");
      await main.getByTestId("project-country-select").selectOption("SE");
      await main.getByTestId("project-create-submit").click();
      const ok = main.getByTestId("project-context-created");
      const err = main.getByTestId("project-create-error");
      await expect(ok.or(err)).toBeVisible({ timeout: 30_000 });
      if (await err.isVisible()) throw new Error(`project not created: ${await err.getAttribute("data-code")}`);
      const projects = sql<{ id: string; country: string }>(`select id, country from public.projects where title = ${lit(PROJECT)}`);
      expect(projects, "the project is stored once").toHaveLength(1);
      expect(projects[0]!.country).toBe("SE");
      s.projectId = projects[0]!.id;
      await page.goto(`${BASE}/en/dashboard/projects`);
      const assign = page.getByRole("main").getByTestId("project-assign");
      await expect(assign).toBeVisible({ timeout: 60_000 });
      await assign.locator('select[name="project_id"]').selectOption(s.projectId);
      await assign.getByTestId("assign-worker-select").selectOption(s.workerProfileId);
      await assign.locator("#assign-worker-submit").click();
      await expect(assign.getByTestId("assign-worker-done").or(assign.getByTestId("assign-worker-failed"))).toBeVisible({ timeout: 30_000 });
      await expect(assign.getByTestId("assign-worker-failed"), "the assignment is not refused").toHaveCount(0);
      await expect
        .poll(
          () =>
            sql<{ n: string }>(
              `select count(*)::text as n from public.project_worker_assignments where project_id = ${lit(s.projectId)} and worker_id = ${lit(s.workerId)} and status = 'active'`,
            )[0]?.n,
          { message: "the assignment is stored", timeout: 30_000 },
        )
        .toBe("1");
      await page.reload();
      await expect(page.getByRole("main"), "the project lists the worker after a reload").toContainText(WORKER_NAME, { timeout: 60_000 });
      await fits(page, "the projects page");
      await done();
      expect(await rowsAs(STRANGER, `projects?id=eq.${s.projectId}&select=id`), "the stranger reads no project").toHaveLength(0);
    });

    test(`E-9b (${w.name}). a work instruction reaches the hired worker, who is told a message arrived`, async ({ browser }) => {
      const INSTRUCTION = `Bring the tile cutter on Monday ${w.name} ${RUN}`;
      // E-6 already messaged in this thread. Reset ONLY those disposable
      // notification fixtures in this isolated database, so a prior burst
      // cannot satisfy either instruction/clarification notification assertion.
      expect(isolatedStack()).toBe(true);
      sqlExec(`delete from public.notification_events
        where recipient_profile_id in (${lit(s.workerProfileId)}, ${lit(s.companyId)})
          and event_type = 'message_received' and metadata->>'conversationId' = ${lit(s.conversationId)}`);
      const co = await open(browser, w, COMPANY);
      await co.page.goto(`${BASE}/en/dashboard/instructions`);
      const composer = co.page.getByRole("main").getByTestId("manager-instruction-composer");
      await expect(composer, "the company can write a work instruction").toBeVisible({ timeout: 60_000 });
      await composer.getByTestId("instruction-worker-select").selectOption(s.workerProfileId);
      const scope = composer.getByTestId("instruction-project-scope");
      if (await scope.count()) await scope.selectOption(s.projectId);
      await composer.locator('textarea[name="body"]').fill(INSTRUCTION);
      await composer.getByTestId("instruction-send").click();
      await expect(composer.getByTestId("instruction-sent").or(composer.getByTestId("instruction-send-failed"))).toBeVisible({ timeout: 30_000 });
      await expect(composer.getByTestId("instruction-send-failed"), "the instruction is not refused").toHaveCount(0);
      await fits(co.page, "the instructions page");
      await co.done();
      const [msg] = sql<{ c: string; id: string }>(
        `select conversation_id::text as c, id::text from public.conversation_messages where body = ${lit(INSTRUCTION)} and author_id = ${lit(s.companyId)}`,
      );
      expect(msg?.c, "the instruction is stored as a message").toMatch(/^[0-9a-f-]{36}$/);
      // MSG-3: the worker gets the same "new message" notification as any other message.
      await expect
        .poll(
          () =>
            sql<{ n: string }>(
              `select count(*)::text as n from public.notification_events
                where recipient_profile_id = ${lit(s.workerProfileId)} and event_type = 'message_received'
                  and metadata->>'conversationId' = ${lit(msg!.c)}`,
            )[0]?.n,
          { message: "the worker is told a new message arrived", timeout: 30_000 },
        )
        .not.toBe("0");
      const wk = await open(browser, w, WORKER);
      await wk.page.goto(`${BASE}/en/dashboard/communication`);
      const attention = wk.page.getByTestId("attention-instruction-view").filter({ hasText: INSTRUCTION.slice(0, 80) });
      const target = `/en/dashboard/instructions?instruction=${msg!.id}#instruction-${msg!.id}`;
      await expect(attention).toHaveAttribute("href", target, { timeout: 60_000 });
      await attention.click();
      await expect(wk.page.getByTestId("worker-instruction-card")).toHaveCount(1);
      await expect(wk.page.getByTestId("worker-instruction-card")).toContainText(INSTRUCTION);
      const pendingInstructions = `${BASE}/en/dashboard/instructions?view=attention#attention-instruction-records`;
      await wk.page.goto(pendingInstructions);
      await expect(wk.page.locator(`#instruction-${msg!.id}`)).toBeVisible();
      await wk.page.goto(`${BASE}/en/dashboard/communication/${msg!.c}`);
      await expect(message(wk.page, INSTRUCTION), "the worker reads the instruction").toBeVisible({ timeout: 60_000 });
      await expect.poll(() => sql<{ read: boolean }>(
        `select p.last_read_at >= m.created_at as read from public.conversation_participants p
          join public.conversation_messages m on m.conversation_id = p.conversation_id
          where p.profile_id = ${lit(s.workerProfileId)} and m.id = ${lit(msg!.id)}`,
      )[0]?.read).toBe(true);
      await wk.page.goto(pendingInstructions);
      await expect(wk.page.locator(`#instruction-${msg!.id}`)).toHaveCount(0);
      await wk.page.goto(`${BASE}${target}`);
      const instruction = wk.page.getByTestId("worker-instruction-card").filter({ hasText: INSTRUCTION });
      await instruction.getByTestId("instruction-clarify").click();
      await expect(instruction.getByTestId("instruction-clarify-thread-link")).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => sql<{ n: string }>(
        `select count(*)::text as n from public.notification_events
          where recipient_profile_id = ${lit(s.companyId)} and event_type = 'message_received'
            and metadata->>'conversationId' = ${lit(msg!.c)}`,
      )[0]?.n, { message: "the manager is told the worker asked for clarification", timeout: 30_000 }).not.toBe("0");
      await wk.done();
      expect(await rowsAs(STRANGER, `conversation_messages?conversation_id=eq.${msg!.c}&select=id`), "the stranger reads nothing").toHaveLength(0);
    });

    test(`E-10 (${w.name}). journals: the hire is a work relationship; the day reaches the Living CV and the company's project`, async ({ browser }) => {
      // HIRE-5 (owner addendum 2026-11-23): the accepted booking opened ONE 'collaborator'
      // relationship with the company (20261123113700), so the day is recorded FOR the company.
      const eng = sql<{ id: string; slug: string }>(
        `select id, relationship_slug as slug from public.engagement_contexts
          where profile_id = ${lit(s.workerProfileId)} and organization_id = ${lit(s.orgId)} and status = 'active'`,
      );
      expect(eng.map((e) => e.slug), "the hire opened one work relationship with the company").toEqual(["collaborator"]);
      s.engagementId = eng[0]!.id;

      const co = await open(browser, w, COMPANY);
      await co.page.goto(`${BASE}/en/dashboard/company/people#org-members`);
      const toggle = co.page.getByRole("main").getByTestId(`toggle-review-${s.engagementId}`);
      await expect(toggle, "the company can review the hired worker's journal").toBeVisible({ timeout: 60_000 });
      await toggle.click();
      await expect
        .poll(
          () => sql<{ r: boolean | null }>(`select journal_review_enabled as r from public.engagement_contexts where id = ${lit(s.engagementId)}`)[0]?.r ?? null,
          { message: "review is on for the relationship", timeout: 30_000 },
        )
        .toBe(true);
      await co.done();

      const wk = await open(browser, w, WORKER);
      await wk.page.goto(`${BASE}/en/dashboard/journal`);
      const main = wk.page.getByRole("main");
      await main.getByTestId("journal-quick-record-text").fill(`${DAY}, 8 hours`);
      await main.getByTestId("journal-quick-record-understand").click();
      await expect(main.getByTestId("worklog-flow")).toBeVisible({ timeout: 60_000 });
      const context = main.getByTestId("worklog-context");
      if (await context.count()) await context.selectOption(s.engagementId);
      const project = main.getByTestId("worklog-project");
      if (await project.count()) await project.selectOption(s.projectId);
      await main.getByTestId("worklog-save").click();
      await main.getByTestId("worklog-confirm").click();
      await expect(main.getByTestId("worklog-done").or(main.getByTestId("worklog-error")).or(main.getByTestId("worklog-blocked"))).toBeVisible({
        timeout: 30_000,
      });
      await expect(main.getByTestId("worklog-done"), "the entry is saved").toBeVisible();
      await wk.done();
      const entries = sql<{ id: string; e: string | null; p: string | null }>(
        `select id, engagement_context_id::text as e, project_id::text as p from public.journal_entries
          where worker_id = ${lit(s.workerId)} and original_text ilike ${lit(`%${RUN}%`)}`,
      );
      expect(entries.map((x) => [x.e, x.p]), "one entry, for the company relationship, on its project").toEqual([[s.engagementId, s.projectId]]);
      s.entryId = entries[0]!.id;

      const co2 = await open(browser, w, COMPANY);
      const members = `${BASE}/en/dashboard/company/people?view=members`;
      await co2.page.goto(`${members}&review=off&organization=00000000-0000-4000-8000-000000000000#org-members`);
      await expect(co2.page.getByTestId("member-review-workspace-unavailable")).toBeVisible();
      await expect(co2.page.getByTestId("org-members-panel")).toHaveCount(0);

      await co2.page.goto(members);
      const memberToggle = co2.page.getByTestId(`toggle-review-${s.engagementId}`);
      await expect(memberToggle).toBeVisible();
      await memberToggle.click();
      await expect(co2.page.getByTestId(`org-member-${s.engagementId}`)).toHaveAttribute("data-review", "off");

      await co2.page.goto(`${members}&review=off&organization=${s.orgId}#org-members`);
      const focused = co2.page.getByTestId("company-people-review");
      await expect(focused).toHaveAttribute("data-review", "off");
      await expect(focused.getByTestId(`org-member-${s.engagementId}`)).toHaveCount(0);

      await co2.page.goto(`${members}&review=recorded&organization=${s.orgId}#org-members`);
      await expect(focused).toHaveAttribute("data-review", "recorded");
      await expect(focused.getByTestId(`org-member-${s.engagementId}`)).toHaveAttribute("data-review", "off");
      await expect(focused.getByTestId("org-add-member-select")).toHaveCount(0);
      await expect(focused.getByTestId(`remove-member-${s.engagementId}`)).toHaveCount(0);
      await focused.getByTestId(`toggle-review-${s.engagementId}`).click();
      await expect(focused.getByTestId(`org-member-${s.engagementId}`)).toHaveCount(0);

      await co2.page.goto(`${BASE}/en/dashboard/inbox`);
      const m2 = co2.page.getByRole("main");
      await expect(m2.getByTestId(`inbox-entry-${s.entryId}`), "the day waits in the company's queue").toBeVisible({ timeout: 60_000 });
      await m2.getByTestId(`journal-approve-entry-${s.entryId}`).click();
      await expect
        .poll(
          () =>
            sql<{ d: string | null }>(
              `select confirmation_scope->>'decision' as d from public.journal_entry_confirmations where entry_id = ${lit(s.entryId)}`,
            ).map((r) => r.d),
          { message: "the company confirmed the day once", timeout: 30_000 },
        )
        .toEqual(["approved"]);
      // The company's own history of the work: the project's confirmed hours.
      await co2.page.goto(`${BASE}/en/dashboard/projects/${s.projectId}/operations`);
      await expect(co2.page.getByRole("main").getByTestId("ops-centre-hours-confirmed"), "the project counts the confirmed hours").toContainText(/\b8\b/, {
        timeout: 60_000,
      });
      await co2.done();

      // The worker's Living CV: the company, with the day's hours from the journal.
      const wk2 = await open(browser, w, WORKER);
      await wk2.page.goto(`${BASE}/en/cv`);
      const cv = wk2.page.getByRole("main").first();
      const line = cv.getByTestId("cv-history-node").filter({ hasText: ORG });
      await expect(line, "the company is on the Living CV").toHaveCount(1, { timeout: 60_000 });
      await expect(line.getByTestId("cv-history-recorded"), "with the day's hours").toContainText(/8 h/);
      await fits(wk2.page, "the Living CV");
      await wk2.done();
      expect(await rowsAs(STRANGER, `journal_entries?id=eq.${s.entryId}&select=id`), "the stranger reads no journal entry").toHaveLength(0);
    });
  });
}
