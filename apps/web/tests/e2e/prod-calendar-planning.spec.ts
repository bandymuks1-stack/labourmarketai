import { existsSync } from "node:fs";
import { resolve } from "node:path";
import lt from "../../messages/lt.json";

import { test, expect, type Browser, type Locator, type Page } from "./prod-walk";
import { bearerOf, qaApi, qaAppOrigin } from "./prod-qa-api";
import { PROD_QA_AGENCY_EMAIL, PROD_QA_OWNER_EMAIL, PROD_QA_SECOND_WORKER_EMAIL } from "../../lib/testing/prod-qa-guard";
import { navAnchors } from "../../lib/planning/planning-model";

/**
 * PRODUCTION CALENDAR & PLANNING — owner programme 2026-10-12 §3A: leave,
 * a work plan, the conflict between them, and the same facts on the worker's
 * own calendar, across sessions and organizations.
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=calendar-planning)
 * with the synthetic cast:
 *   worker   qa.worker+multiw   — Vytas Darbininkas, employee of QA-SYNTHETIC Alfa
 *   owner    qa.owner+multiw    — owns QA-SYNTHETIC Alfa
 *   agency                      — independently verified, read-only agency session
 *
 * The current run writes one marked pair and cancels it in afterAll. An
 * explicitly resumed run must already have one recent, approved fixture pair
 * owned by these actors, and runs only the readback and cancellation steps.
 */
const RESUME_RUN = process.env.PROD_QA_CALENDAR_RESUME_RUN || null;
const RUN = RESUME_RUN ?? process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const ABSENCE_NOTE = `QA-SYNTHETIC ${RUN}`;
const NOTE = ABSENCE_NOTE + " planas";
const ALFA = "QA-SYNTHETIC Alfa";
const AGENCY = "QA-SYNTHETIC Agentūra";
const WORKER_NAME = /Vytas Darbininkas/;
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1" && ["worker", "owner"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 180_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

/** A weekday 14–40 days ahead, varied by run so reruns rarely meet old rows. */
function walkDay(): string {
  const seed = Number(String(RUN).replace(/\D/g, "").slice(-4) || "0");
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 14 + (seed % 26));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
let DAY = walkDay();

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ACTIVE_ABSENCES = ["requested", "approved"];
const TRANSITION = { timeout: 30_000 };

type Actor = { token: string; id: string };
type Fixture = { worker: Actor; owner: Actor; workerId: string; orgId: string };
type DatedFixture = { id: string; status: string; start_date: string; end_date: string; created_at: string };
type Absence = DatedFixture & { reviewed_by: string | null };
type Plan = DatedFixture & { cancelled_by: string | null };

let fixture: Fixture | undefined;
let agencyScope: Awaited<ReturnType<typeof qualifyAgency>> | undefined;
let absenceId: string | undefined;
let planId: string | undefined;

async function qaRows<Row>(token: string, table: string, query: Record<string, string>): Promise<Row[]> {
  const response = await qaApi(`/rest/v1/${table}?${new URLSearchParams(query)}`, token);
  expect(response.ok, "fixture read succeeds under the ordinary QA actor").toBe(true);
  const data: unknown = await response.json();
  expect(Array.isArray(data), "fixture read returned rows").toBe(true);
  return data as Row[];
}

async function actor(slot: "worker" | "owner" | "agency", expectedEmail: string): Promise<Actor> {
  const token = bearerOf(slot);
  const response = await qaApi("/auth/v1/user", token);
  expect(response.ok, "QA actor can read their own identity").toBe(true);
  const user = await response.json();
  expect(user.email === expectedEmail, "the expected allowlisted QA actor is signed in").toBe(true);
  if (slot !== "agency") {
    expect(user.app_metadata?.qa_synthetic === true, "the fixture writer is marked synthetic").toBe(true);
  }
  expect(typeof user.id === "string" && UUID.test(user.id), "QA profile ID is valid").toBe(true);
  return { token, id: user.id };
}

async function readOutsiderFlag(
  outsider: Actor,
  name: "manages_organization" | "is_org_member_or_engaged_v1" | "is_admin",
  body: Record<string, string>,
) {
  const response = await qaApi(`/rest/v1/rpc/${name}`, outsider.token, { method: "POST", body });
  expect(response.ok, "the agency's own authority check succeeded").toBe(true);
  expect(await response.json() === false, `agency authority check ${name} is false`).toBe(true);
}

async function qualifyAgency(ctx: Fixture) {
  const outsider = await actor("agency", PROD_QA_AGENCY_EMAIL);
  expect(outsider.id !== ctx.owner.id && outsider.id !== ctx.worker.id, "the agency is independent of both fixture actors").toBe(true);
  const agencyOrgs = await qaRows<{ id: string }>(outsider.token, "organizations", {
    select: "id", owner_profile_id: `eq.${outsider.id}`, display_name: `eq.${AGENCY}`, limit: "2",
  });
  const outsiderOrgId = onlyRow(agencyOrgs, "one named QA workspace belongs to the signed-in agency").id;
  expect(outsiderOrgId !== ctx.orgId, "the agency owns a separate QA workspace").toBe(true);
  await Promise.all([
    readOutsiderFlag(outsider, "manages_organization", { org: ctx.orgId }),
    readOutsiderFlag(outsider, "is_org_member_or_engaged_v1", { p_organization_id: ctx.orgId }),
    readOutsiderFlag(outsider, "is_admin", {}),
  ]);
  return { outsider, outsiderOrgId };
}

function absenceFixture(ctx: Fixture) {
  return qaRows<Absence>(ctx.worker.token, "worker_absences", {
    select: "id,status,start_date,end_date,reviewed_by,created_at",
    worker_id: `eq.${ctx.workerId}`, requested_by: `eq.${ctx.worker.id}`, note: `eq.${ABSENCE_NOTE}`, limit: "2",
  });
}

function planFixture(ctx: Fixture) {
  return qaRows<Plan>(ctx.owner.token, "work_plan_entries", {
    select: "id,status,start_date,end_date,cancelled_by,created_at",
    worker_id: `eq.${ctx.workerId}`, created_by: `eq.${ctx.owner.id}`, organization_id: `eq.${ctx.orgId}`,
    note: `eq.${NOTE}`, limit: "2",
  });
}

function activeAbsences(ctx: Fixture) {
  return qaRows<{ id: string }>(ctx.worker.token, "worker_absences", {
    select: "id", worker_id: `eq.${ctx.workerId}`, status: "in.(requested,approved)",
    start_date: `lte.${DAY}`, end_date: `gte.${DAY}`, limit: "2",
  });
}

function onlyRow<Row extends { id: string }>(rows: Row[], message: string): Row {
  expect(rows.length, message).toBe(1);
  expect(UUID.test(rows[0].id), "fixture ID is valid").toBe(true);
  return rows[0];
}

function checkDay(row: { start_date: string; end_date: string }) {
  expect(row.start_date === DAY && row.end_date === DAY, "fixture occupies exactly the selected day").toBe(true);
}

test.beforeAll(async () => {
  if (RESUME_RUN && (!/^[1-9][0-9]{0,15}$/.test(RESUME_RUN) || RESUME_RUN === process.env.GITHUB_RUN_ID)) {
    throw new Error("Calendar resume requires a previous numeric run identifier");
  }
  const [worker, owner] = await Promise.all([
    actor("worker", PROD_QA_SECOND_WORKER_EMAIL),
    actor("owner", PROD_QA_OWNER_EMAIL),
  ]);
  const [workers, organizations] = await Promise.all([
    qaRows<{ id: string }>(worker.token, "workers", { select: "id", profile_id: `eq.${worker.id}`, limit: "2" }),
    qaRows<{ id: string; display_name: string | null; legal_name: string | null }>(owner.token, "organizations", {
      select: "id,display_name,legal_name", owner_profile_id: `eq.${owner.id}`,
    }),
  ]);
  const alfa = organizations.filter((org) =>
    [org.display_name, org.legal_name].some((name) => name === ALFA || name?.startsWith(ALFA + " ")),
  );
  const ctx = {
    worker, owner,
    workerId: onlyRow(workers, "one worker identity belongs to the signed-in synthetic worker").id,
    orgId: onlyRow(alfa, "one allowlisted Alfa workspace belongs to the signed-in synthetic owner").id,
  };
  const [absences, plans] = await Promise.all([absenceFixture(ctx), planFixture(ctx)]);
  if (RESUME_RUN) {
    const absence = onlyRow(absences, "one exact prior absence marker belongs to the synthetic worker");
    const plan = onlyRow(plans, "one exact prior plan marker belongs to the synthetic owner and workspace");
    DAY = plan.start_date;
    expect(/^\d{4}-\d{2}-\d{2}$/.test(DAY), "resume date is a stored calendar day").toBe(true);
    checkDay(absence);
    checkDay(plan);
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    expect([absence, plan].every(row => Date.parse(row.created_at) >= cutoff), "both resume fixtures are recent").toBe(true);
    expect(absence.status === "approved" && absence.reviewed_by === owner.id && plan.status === "planned",
      "the prior pair is approved, planned and attributable to the exact QA actors").toBe(true);
    const active = await activeAbsences(ctx);
    expect(active.length === 1 && active[0].id === absence.id, "only the exact marked absence overlaps the resume day").toBe(true);
    absenceId = absence.id;
    planId = plan.id;
    console.info("[calendar] verified previous fixture pair; setup steps are skipped");
  } else {
    expect(absences.length + plans.length, "this run marker has no existing records").toBe(0);
    expect((await activeAbsences(ctx)).length, "the synthetic worker has no existing active leave on the fixture day").toBe(0);
  }
  // A verified resumed pair still needs cleanup if the read-only agency preflight fails.
  fixture = ctx;
  agencyScope = await qualifyAgency(ctx);
});

function currentFixture(): Fixture {
  if (!fixture) throw new Error("Calendar fixture scope was not verified");
  return fixture;
}

function checkedMarker<Row extends DatedFixture>(rows: Row[], expectedId: string | undefined, message: string) {
  if (rows.length === 0 && !expectedId) return undefined;
  const row = onlyRow(rows, message);
  checkDay(row);
  expect(!expectedId || row.id === expectedId, "fixture identity stays the same").toBe(true);
  return row;
}

async function cancelFixture(token: string, command: "cancel_work_plan_entry_v1" | "cancel_worker_absence_v1", body: Record<string, string>) {
  const response = await qaApi(`/rest/v1/rpc/${command}`, token, { method: "POST", body });
  expect(response.ok, "the owning QA actor cancelled the exact fixture through the normal command").toBe(true);
}

async function as(browser: Browser, slot: string, action: (page: Page) => Promise<void>) {
  const ctx = await browser.newContext({ storageState: state(slot), locale: "lt-LT" });
  try {
    await action(await ctx.newPage());
  } finally {
    await ctx.close();
  }
}

async function workspace(page: Page, orgName: string): Promise<void> {
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if ((await chip.innerText()).includes(orgName)) return;
  await chip.getByRole("button").first().click();
  await page.getByTestId("workspace-chip-menu").locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first().click();
  await expect(chip).toContainText(orgName, { timeout: 30_000 });
}

test.afterAll(async ({ browser }) => {
  const ctx = fixture;
  if (!ctx) return; // Never cancel when identity or fixture preflight failed.
  const cleanup = await Promise.allSettled([
    (async () => {
      const before = checkedMarker(await planFixture(ctx), planId, "cleanup found exactly the scoped plan");
      if (!before) return;
      if (before.status === "planned") await cancelFixture(ctx.owner.token, "cancel_work_plan_entry_v1", { p_entry_id: before.id });
      const after = checkedMarker(await planFixture(ctx), before.id, "the cancelled plan remains in history");
      expect(after?.status === "cancelled" && after.cancelled_by === ctx.owner.id, "no active plan remains for the exact fixture").toBe(true);
      planId = before.id;
    })(),
    (async () => {
      const before = checkedMarker(await absenceFixture(ctx), absenceId, "cleanup found exactly the scoped leave");
      if (!before) return;
      if (ACTIVE_ABSENCES.includes(before.status)) {
        await cancelFixture(ctx.worker.token, "cancel_worker_absence_v1", { p_absence_id: before.id });
      }
      const after = checkedMarker(await absenceFixture(ctx), before.id, "the cancelled absence remains in history");
      expect(after?.status, "no active leave remains for the exact fixture").toBe("cancelled");
      absenceId = before.id;
    })(),
  ]);
  const failures = cleanup.filter((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failures.length) throw new AggregateError(failures.map(result => result.reason), "Calendar fixture cleanup failed");
  if (!absenceId && !planId) return;

  await as(browser, "worker", async (page) => {
    await page.goto(calendarHref("day"));
    await expect(page.getByTestId("planning-day-view")).toBeVisible(TRANSITION);
    if (planId) await expect(page.getByTestId(`planning-item-plan:${planId}`)).toHaveCount(0);
    if (absenceId) await expect(page.getByTestId(`planning-item-absence:${absenceId}`)).toHaveCount(0);
  });
});

test("1. the worker asks for a day of leave", async ({ browser }) => {
  test.skip(!!RESUME_RUN, "setup skipped: verified an existing pair");
  const ctx = currentFixture();
  await as(browser, "worker", async (page) => {
    await page.goto("/lt/dashboard/absences");
    await expect(page.getByTestId("my-absences-panel")).toBeVisible({ timeout: 30_000 });
    for (const blocked of ["absences-no-worker", "absences-preapply"]) {
      if (await page.getByTestId(blocked).isVisible().catch(() => false)) {
        throw new Error(`leave form not offered (${blocked}): ${await page.getByTestId("my-absences-panel").innerText()}`);
      }
    }
    // The form is controlled: a fill before hydration is lost, so refill until
    // the submit button reflects both dates.
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
    for (let i = 0; i < 6 && !(await page.getByTestId("absence-submit").isEnabled()); i += 1) {
      await page.getByTestId("absence-start").fill(DAY);
      await page.getByTestId("absence-end").fill(DAY);
      await page.waitForTimeout(1_000);
    }
    await page.getByTestId("absence-note").fill(ABSENCE_NOTE);
    await page.getByTestId("absence-submit").click();
    await expect(page.getByTestId("absences-msg")).toBeVisible({ timeout: 30_000 });
    const absence = onlyRow(await absenceFixture(ctx), "the UI wrote one exact marked leave request");
    checkDay(absence);
    expect(absence.status).toBe("requested");
    absenceId = absence.id;
  });
});

test("2. the employer sees the request and approves it", async ({ browser }) => {
  test.skip(!!RESUME_RUN, "setup skipped: verified an existing pair");
  const ctx = currentFixture();
  await as(browser, "owner", async (page) => {
    await page.goto("/lt/dashboard");
    await workspace(page, ALFA);
    await page.goto("/lt/dashboard/absences");
    const row = page.getByTestId("manager-absence-row").filter({ hasText: WORKER_NAME }).filter({ hasText: `${DAY} → ${DAY}` });
    await expect(row).toHaveCount(1, TRANSITION);
    await expect(row).toBeVisible(TRANSITION);
    const bell = page.getByTestId("notification-bell");
    await bell.click();
    const href = `/lt/dashboard/absences?absence=${absenceId}`;
    const notice = page.locator(`[data-notification-type="event_absence_requested"] a[href="${href}"]:visible`);
    await expect(notice).toBeVisible(TRANSITION);
    await notice.click();
    await expect(page).toHaveURL(url => url.pathname + url.search === href);
    await expect(bell).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("manager-absence-row")).toHaveCount(1);
    await expect(page.getByTestId("absence-submit")).toHaveCount(0);
    await row.getByTestId("absence-approve").click();
    await expect(page.getByTestId("manager-absences-msg")).toBeVisible({ timeout: 30_000 });
    await expect(row).toHaveCount(0, TRANSITION);
    const absence = checkedMarker(await absenceFixture(ctx), absenceId, "the reviewed absence is the fixture request");
    expect(absence?.status === "approved" && absence.reviewed_by === ctx.owner.id,
      "the exact fixture request was approved by the QA owner").toBe(true);
  });
});

test("3. the employer plans the same worker on that day and is told it collides with leave", async ({ browser }) => {
  test.skip(!!RESUME_RUN, "setup skipped: verified an existing pair");
  const ctx = currentFixture();
  await as(browser, "owner", async (page) => {
    await page.goto("/lt/dashboard");
    await workspace(page, ALFA);
    await page.goto("/lt/dashboard/company/planning#work-plan");
    const form = page.getByTestId("work-plan-form");
    await expect(form).toBeVisible(TRANSITION);
    await expect(form.locator('input[name="organization_id"]')).toHaveValue(ctx.orgId);
    const worker = page.getByTestId("work-plan-worker");
    await expect(worker.locator(`option[value="${ctx.workerId}"]`)).toHaveText(WORKER_NAME);
    await worker.selectOption(ctx.workerId);
    await page.getByTestId("work-plan-start").fill(DAY);
    await page.getByTestId("work-plan-end").fill(DAY);
    await form.locator('input[name="start_time"]').fill("08:00");
    await form.locator('input[name="end_time"]').fill("16:00");
    await form.locator('input[name="note"]').fill(NOTE);
    await page.getByTestId("work-plan-submit").click();
    const notice = page.getByTestId("work-plan-notice");
    await expect(notice).toBeVisible({ timeout: 30_000 });
    const outcome = await notice.getAttribute("data-outcome");
    console.info(`[calendar] plan outcome=${outcome}`);
    expect(["planned", "planned_collides", "planned_unknown"]).toContain(outcome);
    const plan = onlyRow(await planFixture(ctx), "the UI wrote one exact marked plan for this synthetic organization");
    checkDay(plan);
    expect(plan.status).toBe("planned");
    planId = plan.id;
    const entry = page.locator(`#work-plan-${planId}`);
    await expect(entry).toBeVisible(TRANSITION);
    // The approved leave of THIS worker on THIS day must be visible beside the plan.
    await expect(entry.getByTestId("work-plan-overlap")).toBeVisible();
  });
});

function calendarHref(view: "day" | "agenda", date = DAY, source?: "plan"): string {
  const query = new URLSearchParams({ view, date });
  if (source) query.set("source", source);
  return "/lt/dashboard/planning?" + query;
}

async function followCalendarLink(page: Page, link: Locator, href: string) {
  await expect(link).toHaveAttribute("href", href, TRANSITION);
  const destination = new URL(href, page.url()).href;
  await link.click();
  await expect(page).toHaveURL(destination, TRANSITION);
}

test("4. the worker's own calendar shows the leave, the plan and the conflict", async ({ browser }) => {
  await as(browser, "worker", async (page) => {
    if (!planId || !absenceId) throw new Error("The exact calendar fixture pair was not found");
    await page.goto(calendarHref("day"));
    const planTestId = `planning-item-plan:${planId}`;
    const absenceTestId = `planning-item-absence:${absenceId}`;
    await expect(page.getByTestId(absenceTestId)).toBeVisible(TRANSITION);
    await expect(page.getByTestId(planTestId)).toBeVisible(TRANSITION);
    await expect(page.getByTestId(`planning-conflict-plan:${planId}`)).toBeVisible(TRANSITION);

    const agenda = page.getByTestId("planning-view-agenda");
    const filter = page.getByTestId("planning-filter-plan");
    await followCalendarLink(page, agenda, calendarHref("agenda"));
    await expect(agenda).toHaveAttribute("aria-current", "true", TRANSITION);
    await followCalendarLink(page, filter, calendarHref("agenda", DAY, "plan"));
    await expect(filter).toHaveAttribute("aria-current", "true", TRANSITION);
    await expect(page.getByTestId("planning-agenda").getByTestId(planTestId)).toBeVisible(TRANSITION);
    await expect(page.locator('[data-testid^="planning-item-absence:"]')).toHaveCount(0, TRANSITION);

    const next = navAnchors("agenda", DAY).next;
    await followCalendarLink(page, page.getByTestId("planning-nav-next"), calendarHref("agenda", next, "plan"));
    await expect(agenda).toHaveAttribute("aria-current", "true", TRANSITION);
    await expect(filter).toHaveAttribute("aria-current", "true", TRANSITION);
    const picker = page.getByTestId("planning-date-picker");
    const date = picker.locator('input[type="date"]');
    await expect(date).toHaveValue(next, TRANSITION);
    await date.fill(DAY);
    await picker.getByRole("button").click();
    await expect(page).toHaveURL((url) => url.pathname === "/lt/dashboard/planning" &&
      url.searchParams.size === 3 && url.searchParams.get("view") === "agenda" &&
      url.searchParams.get("source") === "plan" && url.searchParams.get("date") === DAY, TRANSITION);
    await expect(agenda).toHaveAttribute("aria-current", "true", TRANSITION);
    await expect(filter).toHaveAttribute("aria-current", "true", TRANSITION);
    await expect(page.getByTestId("planning-agenda").getByTestId(planTestId)).toBeVisible(TRANSITION);
    await expect(page.locator('[data-testid^="planning-item-absence:"]')).toHaveCount(0, TRANSITION);
  });
});

test("4b. the month and year views carry the same day, and the year says what it counts", async ({ browser }) => {
  await as(browser, "worker", async (page) => {
    await page.goto(`/lt/dashboard/planning?view=month&date=${DAY}`);
    await expect(page.getByTestId("planning-month")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId(`planning-month-cell-${DAY}`)).toBeVisible();

    await page.goto(`/lt/dashboard/planning?view=year&date=${DAY}`);
    await expect(page.getByTestId("planning-year-view")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("planning-year-hint")).toHaveCount(0);
    const tile = page.getByTestId(`planning-year-${DAY.slice(0, 7)}`);
    // This month holds the leave and the plan from the steps above.
    await expect(tile).toBeVisible();
    await expect(tile).not.toContainText("nėra įrašų");
    test.setTimeout(360_000);
    const yearCount = Number(/\d+/.exec(await tile.innerText())?.[0] ?? "NaN");
    await tile.click();
    await expect(page.getByTestId(`planning-month-cell-${DAY}`)).toBeVisible({ timeout: 30_000 });

    // The year tile and the day view are counted by different code. Every dated item seen
    // on any day of the month, counted once, is what the tile must say.
    const [y, m] = DAY.split("-").map(Number);
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const seen = new Set<string>();
    for (let d = 1; d <= days; d++) {
      const day = `${DAY.slice(0, 7)}-${String(d).padStart(2, "0")}`;
      await page.goto(`/lt/dashboard/planning?view=day&date=${day}`);
      await expect(page.getByTestId("planning-page")).toBeVisible({ timeout: 30_000 });
      for (const id of await page.locator('[data-testid^="planning-item-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid") ?? ""))) {
        seen.add(id);
      }
    }
    console.info(`[calendar-count] month=${DAY.slice(0, 7)} year_tile=${yearCount} distinct_items_on_days=${seen.size}`);
    expect(yearCount, "the year tile counts each dated item of the month once").toBe(seen.size);
    // At least this walk's own leave and plan are in that month.
    expect(yearCount).toBeGreaterThanOrEqual(2);
  });
});

test("5. an independent agency sees neither the exact plan nor the exact leave in its planning views", async ({ browser }) => {
  if (!planId || !absenceId) throw new Error("The exact calendar fixture pair was not found");
  if (!agencyScope) throw new Error("The independent QA agency scope was not verified");
  const { outsider, outsiderOrgId } = agencyScope;
  const [plans, absences] = await Promise.all([
    qaRows<{ id: string }>(outsider.token, "work_plan_entries", { select: "id", id: `eq.${planId}` }),
    qaRows<{ id: string }>(outsider.token, "worker_absences", { select: "id", id: `eq.${absenceId}` }),
  ]);
  expect(plans.length, "the agency's exact plan read returned no rows").toBe(0);
  expect(absences.length, "the agency's exact approved leave read returned no rows").toBe(0);

  await as(browser, "agency", async (page) => {
    const companyHref = "/lt/dashboard/company/planning#work-plan";
    await page.goto(companyHref);
    await expect(page).toHaveURL(new URL(companyHref, qaAppOrigin()).href, TRANSITION);
    const section = page.getByTestId("work-plan-section");
    await expect(section).toBeVisible(TRANSITION);
    // Read the active workspace from the menu without selecting another one.
    await page.getByTestId("workspace-chip").getByRole("button").click();
    const menu = page.getByTestId("workspace-chip-menu");
    await expect(menu.getByTestId(`workspace-option-${outsiderOrgId}`)).toHaveAttribute("aria-current", "true", TRANSITION);
    await page.keyboard.press("Escape");
    await expect(section.getByTestId("work-plan-list").or(section.getByTestId("work-plan-empty"))).toBeVisible(TRANSITION);
    await expect(section.getByTestId("work-plan-unavailable")).toHaveCount(0);
    await expect(page.locator(`#work-plan-${planId}`)).toHaveCount(0);

    const dayHref = calendarHref("day");
    await page.goto(dayHref);
    await expect(page).toHaveURL(new URL(dayHref, qaAppOrigin()).href, TRANSITION);
    await expect(page.getByTestId("planning-day-view")).toBeVisible(TRANSITION);
    await expect(page.getByTestId("planning-date-picker").locator('input[type="date"]')).toHaveValue(DAY);
    const sourceNotes = page.getByTestId("planning-source-notes");
    await expect(sourceNotes.getByText(lt.planning.sourceNotes.absenceError, { exact: true })).toHaveCount(0);
    await expect(page.getByTestId(`planning-item-plan:${planId}`)).toHaveCount(0);
    await expect(page.getByTestId(`planning-item-absence:${absenceId}`)).toHaveCount(0);
  });
});

test("6. fresh sessions read and cancel the exact plan and leave through the UI", async ({ browser }) => {
  if (!planId || !absenceId) throw new Error("The exact calendar fixture pair was not found");
  const ctx = currentFixture();
  await as(browser, "worker", async (workerPage) => {
    await workerPage.goto(calendarHref("day"));
    await expect(workerPage.getByTestId(`planning-item-absence:${absenceId}`)).toBeVisible(TRANSITION);
    await expect(workerPage.getByTestId(`planning-item-plan:${planId}`)).toBeVisible(TRANSITION);

    await as(browser, "owner", async (ownerPage) => {
      await ownerPage.goto("/lt/dashboard");
      await workspace(ownerPage, ALFA);
      await ownerPage.goto("/lt/dashboard/company/planning#work-plan");
      const entry = ownerPage.locator(`#work-plan-${planId}`);
      await expect(entry).toBeVisible(TRANSITION);
      await entry.getByTestId("work-plan-cancel").click();
      await expect(ownerPage.getByTestId("work-plan-notice"))
        .toHaveAttribute("data-outcome", "cancelled", TRANSITION);
      await expect(entry).toHaveCount(0, TRANSITION);
    });

    await workerPage.goto("/lt/dashboard/absences");
    const list = workerPage.getByTestId("my-absences-list");
    const cancel = workerPage.getByTestId("absence-cancel");
    const row = list.locator("li", { hasText: `${DAY} → ${DAY}`, has: cancel });
    await expect(row).toHaveCount(1, TRANSITION);
    // The worker UI doesn't render row IDs. Confirm that its sole cancellable
    // entry for this day is the exact marked worker record before clicking.
    const active = await activeAbsences(ctx);
    expect(active.length === 1 && active[0].id === absenceId, "the cancellable absence is the exact fixture").toBe(true);
    await row.getByTestId("absence-cancel").click();
    await expect(workerPage.getByTestId("absences-msg")).toBeVisible(TRANSITION);
    await expect(row).toHaveCount(0, TRANSITION);
    await expect(list).toBeVisible(TRANSITION);
  });
});
