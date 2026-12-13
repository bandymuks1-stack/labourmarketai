import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import {
  BASE,
  PASSWORD,
  SB_ANON,
  SB_SERVICE,
  SB_URL,
  isolatedStack,
  lit,
  onboard,
  publishNeed,
  setUpCompany,
  signUp,
  sql,
  stackMailLink,
  userId,
  verifyCompanyAsLocalAdmin,
} from "./isolated-web-a-helpers";

/**
 * THE CROSS-AUDIENCE CHAIN, END TO END (owner requirement 2026-12-13), on the
 * THROWAWAY local stack of .github/workflows/signup-isolated.yml. Synthetic
 * people only. One walk across the three audiences, through the product's own
 * doors, asserting every hand-off: who writes which row, and whether the next
 * party can see it and act.
 *
 *   X-1 a COMPANY publishes a need (verified, so it is on the open board);
 *   X-2 an AGENCY offers its company on the open need and names a roster
 *       worker; roster membership is not consent, so it is refused until the
 *       WORKER chooses to be visible to companies;
 *   X-3 the company reads an anonymised candidate (pseudonym, never the name)
 *       and chooses it; a booking is proposed to the worker;
 *   X-4 the worker accepts; the engagement is the company's;
 *   X-5 the company creates a project and assigns the worker; the placement
 *       opens the worker's collaboration with the company;
 *   X-6 the worker records work on the project; the company confirms it; the
 *       worker is told; the Living CV counts it;
 *   X-7 the company ends the assignment (the worker's last one with it): the
 *       collaboration and the placement engagement end, the worker is told,
 *       and the confirmed work STAYS in the worker's own history and Living CV
 *       — nothing is deleted (§1.14 P3, P4; decision 0033).
 *
 * Earlier specs walk parts of it (agency-open-need-candidates-isolated: X-1…X-4;
 * role-journeys-isolated J-AGY/J-WRK: the bridge path to a confirmed entry;
 * former-employer-access-isolated: retained history of an EMPLOYMENT). None
 * walked the placement from an open need to its end and back to the worker's
 * history; this one does.
 */
const RUN = Date.now().toString(36);
const mail = (who: string) => `xchain-${who}-${RUN}@walk.labourmarket.test`;
const CO = mail("company");
const AG = mail("agency");
const W = mail("worker");
const ADM = mail("admin");
const CO_ORG = `Synthetic Chain Client ${RUN}`;
const AG_ORG = `Synthetic Chain Agency ${RUN}`;
const W_NAME = `Synthetic Chain Worker ${RUN}`;
const ROLE = `Chain walk plasterer ${RUN}`;
const PROJECT = `Chain walk project ${RUN}`;
const ENTRY_MARK = `QA-SYNTHETIC chain entry ${RUN}`;
const ENTRY = `${ENTRY_MARK}: plastered 20 m2 of wall, 6 hours`;

const s: Record<string, string> = {};
const people = new Map<string, { ctx: BrowserContext; page: Page }>();

test.describe.configure({ mode: "serial" });
test.skip(!isolatedStack(), "isolated local stack only (SIGNUP_ISOLATED=1 against a local Supabase)");
test.setTimeout(240_000);

test.afterAll(async () => {
  for (const { ctx } of people.values()) await ctx.close().catch(() => {});
});

async function fresh(browser: Browser, address: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "UTC" });
  const page = await ctx.newPage();
  people.set(address, { ctx, page });
  return page;
}
function as(address: string): Page {
  const p = people.get(address);
  if (!p) throw new Error(`${address.split("@")[0]} has no session (an earlier step failed)`);
  return p.page;
}

/** One password grant per person per run (the local auth rate limit counts them). */
const tokens = new Map<string, string>();
async function tokenOf(address: string): Promise<string> {
  const cached = tokens.get(address);
  if (cached) return cached;
  const t = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: SB_ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email: address, password: PASSWORD }),
  });
  if (!t.ok) throw new Error(`local sign-in for an RLS read → ${t.status}`);
  const { access_token } = (await t.json()) as { access_token: string };
  tokens.set(address, access_token);
  return access_token;
}
/** A REST read AS that person (anon key + their own token): what RLS lets THEM see. An error fails. */
async function readAs<T>(address: string, path: string): Promise<T[]> {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    headers: { apikey: SB_ANON, Authorization: `Bearer ${await tokenOf(address)}` },
  });
  if (!r.ok) throw new Error(`rls read ${path.split("?")[0]} as ${address.split("@")[0]} → ${r.status}`);
  return (await r.json()) as T[];
}
/** A database function called AS that person: the same door the app calls. */
async function rpcAs<T>(address: string, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SB_ANON, Authorization: `Bearer ${await tokenOf(address)}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`rpc ${fn} as ${address.split("@")[0]} → ${r.status}`);
  const body = await r.text();
  return (body ? JSON.parse(body) : null) as T;
}
/** A service read of the local database (never a write). */
async function db<T>(path: string): Promise<T> {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: { apikey: SB_SERVICE, Authorization: `Bearer ${SB_SERVICE}` } });
  if (!r.ok) throw new Error(`local db read ${path.split("?")[0]} → ${r.status}`);
  return (await r.json()) as T;
}
/** Notification rows of one type for one recipient and entity (ids only). */
function bells(type: string, recipient: string, entityId: string): number {
  return sql<{ n: number }>(
    `select count(*)::int as n from public.notification_events where event_type = ${lit(type)} and recipient_profile_id = ${lit(recipient)} and entity_id::text = ${lit(entityId)}`,
  )[0]!.n;
}
async function verifyEmail(page: Page, address: string): Promise<void> {
  await page.goto(`${BASE}/en/dashboard/network`);
  const prompt = page.getByTestId("network-email-unverified");
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  await prompt.getByTestId("verify-email-send").click();
  await expect(prompt.getByTestId("verify-email-sent")).toBeVisible({ timeout: 30_000 });
  await page.goto(await stackMailLink(address));
  await page.waitForURL((u) => !u.pathname.includes("/auth/callback"), { timeout: 60_000 });
}
/** The worker's Living CV: the confirmed-work fact and its entry count (0 when absent). */
async function cvConfirmedEntries(page: Page): Promise<number> {
  await page.goto(`${BASE}/en/cv?tab=experience`);
  await expect(page.getByRole("main")).toBeVisible({ timeout: 60_000 });
  const fact = page.getByTestId("cv-confirmed-work").filter({ visible: true });
  if ((await fact.count()) === 0) return 0;
  return Number(await fact.first().getAttribute("data-entries"));
}

test("X-1. a verified company publishes a need", async ({ browser }) => {
  const co = await fresh(browser, CO);
  await signUp(co, BASE, CO);
  await onboard(co, "hire", `Synthetic Chain Client Owner ${RUN}`);
  await setUpCompany(co, CO_ORG);
  await verifyEmail(co, CO);
  await publishNeed(co, BASE, ROLE, "LT");
  await verifyCompanyAsLocalAdmin(CO, ADM);
  s.coId = await userId(CO);
  const needs = sql<{ id: string; status: string }>(
    `select id, status from public.customer_requests where (title = ${lit(ROLE)} or role_or_work_type = ${lit(ROLE)}) and profile_id = ${lit(s.coId)}`,
  );
  expect(needs.map((n) => n.status), "the need is stored once, open").toEqual(["submitted"]);
  s.need = needs[0]!.id;
});

test("X-2. the agency offers on the open need; its worker is proposed only after their own consent", async ({ browser }) => {
  const ag = await fresh(browser, AG);
  await signUp(ag, BASE, AG);
  await onboard(ag, "agency", `Synthetic Chain Agency Owner ${RUN}`);
  await setUpCompany(ag, AG_ORG);
  await verifyEmail(ag, AG);
  s.agId = await userId(AG);

  const w = await fresh(browser, W);
  await signUp(w, BASE, W);
  await onboard(w, "work", W_NAME);
  await w.waitForURL(/\/en\/dashboard/, { timeout: 60_000 });
  await verifyEmail(w, W);
  s.wId = await userId(W);
  s.worker = sql<{ id: string }>(`select id from public.workers where profile_id = ${lit(s.wId)}`)[0]!.id;

  // The agency puts the worker on its roster; the worker accepts.
  await ag.goto(`${BASE}/en/dashboard/company/people#company-team`);
  await ag.getByTestId("company-workers-invite-email").fill(W);
  await ag.getByTestId("company-workers-invite-submit").click();
  await expect(ag.getByTestId("company-workers-invite-result")).toBeVisible({ timeout: 30_000 });
  await w.goto(`${BASE}/en/dashboard`);
  const acc = w.locator('[data-testid^="worker-invitation-accept-company-"]').filter({ visible: true }).first();
  await expect(acc, "the worker sees the agency's invitation").toBeVisible({ timeout: 30_000 });
  await acc.click();
  await expect
    .poll(() => sql<{ n: number }>(`select count(*)::int as n from public.company_workers where worker_id = ${lit(s.worker)} and status = 'active'`)[0]!.n, {
      timeout: 30_000,
    })
    .toBe(1);

  // The agency offers its company on the open need.
  await ag.goto(`${BASE}/en/dashboard/services`);
  await ag.waitForLoadState("networkidle").catch(() => {});
  const sec = ag.locator('[data-testid^="team-demand-offer-section-"]').first();
  await expect(sec, "the open need is offerable to the agency").toBeVisible({ timeout: 30_000 });
  if ((await sec.getAttribute("open")) === null) await sec.locator(":scope > summary").click();
  await ag.locator('[data-testid^="team-offer-demand-"]').first().selectOption(s.need);
  await ag.locator('[data-testid^="team-offer-note-"]').first().fill("A plasterer from our roster.");
  await ag.locator('[data-testid^="team-offer-submit-"]').first().click();
  await expect(ag.locator('[data-testid^="team-offer-sent-"]').first()).toBeVisible({ timeout: 30_000 });
  s.offer = sql<{ id: string }>(`select id from public.team_demand_offers where request_id = ${lit(s.need)} order by offered_at desc limit 1`)[0]!.id;
  await expect
    .poll(() => bells("team_offer_received", s.coId!, s.offer!), { message: "the company is told of the offer", timeout: 30_000 })
    .toBe(1);

  // Roster membership is not consent: refused until the worker chooses.
  await ag.getByTestId(`offer-candidate-add-select-${s.offer}`).selectOption(s.worker);
  await ag.getByTestId(`offer-candidate-add-submit-${s.offer}`).click();
  await expect(ag.getByTestId(`offer-candidates-${s.offer}`).getByRole("status")).toContainText(/has not chosen to be visible to companies/, {
    timeout: 30_000,
  });
  expect(sql<{ n: number }>(`select count(*)::int as n from public.team_demand_offer_candidates where offer_id = ${lit(s.offer)}`)[0]!.n).toBe(0);

  await w.goto(`${BASE}/en/dashboard/privacy`);
  const open = w.getByTestId("discoverability-open");
  if (await open.isVisible().catch(() => false)) await open.click();
  await w.getByTestId("discoverability-grant").click();
  await expect(w.getByTestId("discoverability-granted")).toBeVisible({ timeout: 30_000 });

  await ag.getByTestId(`offer-candidate-add-select-${s.offer}`).selectOption(s.worker);
  await ag.getByTestId(`offer-candidate-add-submit-${s.offer}`).click();
  const candidateId = () => sql<{ id: string }>(`select id from public.team_demand_offer_candidates where offer_id = ${lit(s.offer)}`)[0]?.id ?? null;
  await expect.poll(candidateId, { message: "the candidate is stored after consent", timeout: 30_000 }).not.toBeNull();
  s.candidate = candidateId()!;

  // The worker sees the proposal on their own side, without the client's name.
  await w.goto(`${BASE}/en/dashboard/bookings`);
  const mine = w.getByTestId(`my-offer-candidacy-${s.candidate}`);
  await expect(mine, "the worker sees that the agency proposed them").toBeVisible({ timeout: 30_000 });
  await expect(w.getByTestId("my-offer-candidacies"), "the client is not named to the worker").not.toContainText(CO_ORG);
});

test("X-3. the company reads an anonymised candidate and chooses it; a booking is proposed to the worker", async () => {
  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/company/scouting?request=${s.need}`);
  await co.waitForLoadState("networkidle").catch(() => {});
  const card = co.getByTestId(`offer-candidate-${s.candidate}`);
  await expect(card, "the candidate reaches the company").toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText(/Candidate [0-9A-F]{6}/);
  await expect(co.locator("body"), "the worker's name is not shown before consent to identity").not.toContainText(W_NAME);
  await co.getByTestId(`offer-candidate-select-${s.candidate}`).click();
  await expect(card).toContainText(/Booking request sent/, { timeout: 30_000 });
  const row = sql<{ id: string; status: string; booking_id: string | null }>(
    `select a.id, a.status, a.booking_id from public.agency_candidate_offers a join public.team_demand_offer_candidates k on k.candidate_offer_id = a.id where k.id = ${lit(s.candidate)}`,
  )[0]!;
  expect(row.status, "the candidate offer is accepted by the company").toBe("accepted");
  expect(row.booking_id, "a booking is proposed").toBeTruthy();
  s.aco = row.id;
  s.booking = row.booking_id!;
  expect(sql<{ status: string; worker_id: string }>(`select status, worker_id from public.booking_requests where id = ${lit(s.booking)}`)[0]).toEqual({
    status: "proposed",
    worker_id: s.worker,
  });
  // KNOWN GAP (reported, not fixed here: the file is in open PRs #4064/#4065/#4052):
  // selectOfferCandidate (lib/company/team-offer.ts) does not ring the
  // booking_proposed bell that the bridge path rings. Measured, not asserted.
  console.log(`[x-chain] booking_proposed bells to the worker on the open-need path: ${bells("booking_proposed", s.wId!, s.booking)}`);
});

test("X-4. the worker accepts; the engagement is the company's and the company is told", async () => {
  const w = as(W);
  await w.goto(`${BASE}/en/dashboard/bookings`);
  const card = w.getByTestId(`booking-${s.booking}`).filter({ visible: true }).first();
  await expect(card, "the booking reaches the worker").toBeVisible({ timeout: 30_000 });
  await card.getByTestId("booking-accept-open").click();
  await card.getByTestId("booking-accept-confirm").click();
  await expect
    .poll(() => sql<{ status: string }>(`select status from public.booking_requests where id = ${lit(s.booking)}`)[0]!.status, { timeout: 30_000 })
    .toBe("accepted");
  const coCompany = sql<{ id: string }>(
    `select o.legacy_company_id as id from public.organizations o where o.owner_profile_id = ${lit(s.coId!)}`,
  )[0]!.id;
  s.coCompany = coCompany;
  await expect
    .poll(
      () =>
        sql<{ id: string; company_id: string }>(
          `select id, company_id from public.company_worker_engagements where source_booking_id = ${lit(s.booking)} and status = 'active'`,
        ),
      { message: "one active engagement, with the COMPANY (not the agency)", timeout: 30_000 },
    )
    .toEqual([expect.objectContaining({ company_id: coCompany })]);
  s.engagement = sql<{ id: string }>(`select id from public.company_worker_engagements where source_booking_id = ${lit(s.booking)}`)[0]!.id;
  await expect
    .poll(() => bells("booking_accepted", s.coId!, s.booking!), { message: "the company is told the worker accepted", timeout: 30_000 })
    .toBe(1);
});

test("X-5. the company creates a project and assigns the worker; the collaboration opens", async () => {
  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/company/projects/new`);
  const main = co.getByRole("main");
  await main.getByTestId("project-name-input").fill(PROJECT);
  await main.getByTestId("project-create-submit").click();
  const ok = main.getByTestId("project-context-created");
  const err = main.getByTestId("project-create-error");
  await expect(ok.or(err)).toBeVisible({ timeout: 30_000 });
  if (await err.isVisible()) throw new Error(`project not created: ${await err.getAttribute("data-code")}`);
  s.project = sql<{ id: string }>(`select id from public.projects where title = ${lit(PROJECT)}`)[0]!.id;

  await co.goto(`${BASE}/en/dashboard/projects`);
  const assign = co.getByRole("main").getByTestId("project-assign");
  await expect(assign).toBeVisible({ timeout: 60_000 });
  await assign.locator('select[name="project_id"]').selectOption(s.project);
  const picker = assign.getByTestId("assign-worker-select");
  await expect(picker.locator(`option[value="${s.wId}"]`), "the placed worker is offered for assignment").toHaveCount(1);
  await picker.selectOption(s.wId!);
  await assign.locator("#assign-worker-submit").click();
  await expect
    .poll(
      () => sql<{ status: string }>(`select status from public.project_worker_assignments where project_id = ${lit(s.project)} and worker_id = ${lit(s.worker)}`).map((r) => r.status),
      { message: "the assignment is stored", timeout: 30_000 },
    )
    .toEqual(["active"]);
  const coOrg = sql<{ id: string }>(`select id from public.organizations where owner_profile_id = ${lit(s.coId!)}`)[0]!.id;
  s.coOrg = coOrg;
  await expect
    .poll(
      () =>
        sql<{ id: string }>(
          `select id from public.engagement_contexts where profile_id = ${lit(s.wId!)} and organization_id = ${lit(coOrg)} and relationship_slug = 'collaborator' and status = 'active'`,
        ).length,
      { message: "the placement opens the worker's collaboration with the company", timeout: 30_000 },
    )
    .toBe(1);
  s.collab = sql<{ id: string }>(
    `select id from public.engagement_contexts where profile_id = ${lit(s.wId!)} and organization_id = ${lit(coOrg)} and relationship_slug = 'collaborator'`,
  )[0]!.id;

  // The worker sees the project in their own list.
  const w = as(W);
  await w.goto(`${BASE}/en/dashboard/projects`);
  await expect(w.getByRole("main").getByTestId("worker-projects-list"), "the worker sees the project").toContainText(PROJECT, { timeout: 60_000 });
});

test("X-6. the worker records work on the project; the company confirms it; the worker is told; the Living CV counts it", async () => {
  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/company/people#org-members`);
  const toggle = co.getByRole("main").getByTestId(`toggle-review-${s.collab}`);
  await expect(toggle, "journal review is offered for the placed worker").toBeVisible({ timeout: 30_000 });
  await toggle.click();
  await expect
    .poll(() => sql<{ r: boolean | null }>(`select journal_review_enabled as r from public.engagement_contexts where id = ${lit(s.collab)}`)[0]?.r ?? null, {
      timeout: 30_000,
    })
    .toBe(true);

  const w = as(W);
  await w.goto(`${BASE}/en/dashboard/journal`);
  const main = w.getByRole("main");
  await main.getByTestId("journal-quick-record-text").fill(ENTRY);
  await main.getByTestId("journal-quick-record-understand").click();
  await expect(main.getByTestId("worklog-flow")).toBeVisible({ timeout: 30_000 });
  const context = main.getByTestId("worklog-context");
  if (await context.count()) await context.selectOption(s.collab!);
  const project = main.getByTestId("worklog-project").filter({ visible: true });
  if (await project.count()) await project.last().selectOption(s.project!);
  await main.getByTestId("worklog-save").click();
  await main.getByTestId("worklog-confirm").click();
  await expect(main.getByTestId("worklog-done"), "the entry is saved").toBeVisible({ timeout: 30_000 });
  await expect
    .poll(() => (s.entry = sql<{ id: string }>(`select id from public.journal_entries where original_text ilike ${lit(`%${ENTRY_MARK}%`)}`)[0]?.id ?? ""), {
      timeout: 30_000,
    })
    .not.toBe("");
  expect(
    sql<{ c: string; p: string | null; w: string }>(`select engagement_context_id::text as c, project_id::text as p, worker_id::text as w from public.journal_entries where id = ${lit(s.entry)}`)[0],
    "the entry belongs to the worker, the collaboration and the project",
  ).toEqual({ c: s.collab, p: s.project, w: s.worker });

  await co.goto(`${BASE}/en/dashboard/inbox`);
  const cm = co.getByRole("main");
  await expect(cm.getByTestId(`inbox-entry-${s.entry}`), "the entry waits in the company's review queue").toBeVisible({ timeout: 30_000 });
  await cm.getByTestId(`journal-approve-entry-${s.entry}`).click();
  await expect
    .poll(
      () =>
        sql<{ d: string | null; by: string }>(
          `select confirmation_scope->>'decision' as d, confirmer_id::text as by from public.journal_entry_confirmations where entry_id = ${lit(s.entry)}`,
        ),
      { message: "confirmed once, by the company owner", timeout: 30_000 },
    )
    .toEqual([{ d: "approved", by: s.coId }]);
  await expect
    .poll(
      // The entity id is a deterministic hash of entry + decision (message-coalescing.ts); this
      // worker is new to the walk, so any such bell to them is this entry's.
      () =>
        sql<{ n: number }>(
          `select count(*)::int as n from public.notification_events where event_type = 'journal_review_decided' and recipient_profile_id = ${lit(s.wId!)}`,
        )[0]!.n,
      { message: "the worker is told the work was confirmed", timeout: 30_000 },
    )
    .toBe(1);

  s.cvBefore = String(await cvConfirmedEntries(w));
  expect(Number(s.cvBefore), "the Living CV counts the confirmed work").toBeGreaterThan(0);
});

test("X-7. the company ends the assignment: the placement ends, the worker is told, and the confirmed work stays in the worker's history", async () => {
  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/projects`);
  const chip = co.getByRole("main").locator(`[data-testid="roster-worker-chip"][data-project-id="${s.project}"][data-worker-profile-id="${s.wId}"]`);
  await expect(chip, "the company sees the worker on its project").toBeVisible({ timeout: 60_000 });
  // The button is a client handler: a click that lands before hydration does nothing, so the
  // click is repeated until the database says ended; a refusal on screen fails at once.
  const assignmentStatus = () =>
    sql<{ status: string }>(`select status from public.project_worker_assignments where project_id = ${lit(s.project)} and worker_id = ${lit(s.worker)}`)[0]?.status;
  for (let i = 0; i < 6 && assignmentStatus() !== "ended"; i += 1) {
    const end = chip.getByTestId("assignment-end");
    if (await end.isVisible().catch(() => false)) await end.click();
    await expect
      .poll(assignmentStatus, { timeout: 5_000 })
      .toBe("ended")
      .catch(() => {});
    const failed = co.getByRole("main").getByTestId("assignment-end-failed");
    if (await failed.isVisible().catch(() => false)) throw new Error(`the end was refused: ${await failed.textContent()}`);
  }
  expect(assignmentStatus(), "the company's end click ended the assignment").toBe("ended");

  // The unlink: assignment, collaboration and placement engagement end — by update, never delete.
  expect(
    sql<{ status: string }>(`select status from public.project_worker_assignments where project_id = ${lit(s.project)} and worker_id = ${lit(s.worker)}`).map((r) => r.status),
    "the assignment is ended, the row stays",
  ).toEqual(["ended"]);
  expect(sql<{ status: string }>(`select status from public.engagement_contexts where id = ${lit(s.collab)}`)[0]!.status, "the collaboration is ended").toBe("ended");
  expect(sql<{ status: string }>(`select status from public.company_worker_engagements where id = ${lit(s.engagement)}`)[0]!.status, "the placement engagement is ended").toBe(
    "ended",
  );
  await expect
    .poll(() => bells("engagement_ended", s.wId!, s.engagement!), { message: "the worker is told the placement ended", timeout: 30_000 })
    .toBe(1);

  // The history is the PERSON's: entry, its project and its confirmation are unchanged.
  expect(
    sql<{ c: string; p: string | null; d: string | null }>(
      `select e.engagement_context_id::text as c, e.project_id::text as p, e.deleted_at::text as d from public.journal_entries e where e.id = ${lit(s.entry)}`,
    )[0],
    "the entry keeps its context and project and is not deleted",
  ).toEqual({ c: s.collab, p: s.project, d: null });
  expect(sql<{ n: number }>(`select count(*)::int as n from public.journal_entry_confirmations where entry_id = ${lit(s.entry)}`)[0]!.n, "the confirmation stays").toBe(1);

  // Read under the WORKER's own session: their entry and its confirmation.
  expect((await readAs(W, `journal_entries?id=eq.${s.entry}&select=id`)).length, "the worker still reads the entry").toBe(1);
  expect((await readAs(W, `journal_entry_confirmations?entry_id=eq.${s.entry}&select=id`)).length, "and its confirmation").toBe(1);

  // The Living CV still counts it, exactly as before the end.
  const w = as(W);
  expect(await cvConfirmedEntries(w), "the Living CV keeps the confirmed work after the assignment ends").toBe(Number(s.cvBefore));
  await w.goto(`${BASE}/en/dashboard/journal`);
  await expect(
    w.getByRole("main").getByTestId(`journal-entry-status-${s.entry}`).locator('li[data-step="approved"]'),
    "the worker's journal still shows it confirmed",
  ).toHaveCount(1, { timeout: 30_000 });

  // Ended access: the company can no longer confirm anything new on this relationship.
  const queue = await rpcAs<unknown[]>(CO, "reviewable_journal_entry_ids", {});
  const ids = (queue ?? []).map((r) => (typeof r === "string" ? r : String(Object.values(r as Record<string, unknown>)[0] ?? "")));
  expect(ids, "the ended relationship leaves the company's review queue").not.toContain(s.entry);
  // The service read agrees nothing about the history was removed.
  const rows = await db<Array<{ id: string }>>(`journal_entries?worker_id=eq.${s.worker}&select=id`);
  expect(rows.map((r) => r.id)).toContain(s.entry);
});
