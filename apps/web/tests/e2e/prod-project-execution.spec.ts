import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, type Browser, type BrowserContext, type Locator, type Page, type Response } from "./prod-walk";
import { proveActionTiles } from "./action-tile-proof";

import { bearerOf, qaApi, qaMcp } from "./prod-qa-api";
import { readForecastProof, type ForecastProofSnapshot } from "../../lib/testing/prod-qa-forecast-proof";
import { expandShiftRuns, parseShiftPattern } from "../../lib/planning/shift-pattern";

/**
 * PRODUCTION PROJECT EXECUTION — owner areas 5 (projects, objects, tasks) and
 * 7 (calendar, planning, hours): the rows the functional registry still holds
 * as IMPLEMENTED_UNVERIFIED or PARTIAL, walked as one company's real chain.
 *
 *   project → dates → stage → task → worker assigned → a clash kept knowingly
 *   (override receipt) → readiness → defect → handover note → budget line →
 *   a site's hours on the project board → the worker's own planner shows it →
 *   the operations report downloads, and nobody else can download it.
 *
 * Cast (`lib/testing/prod-qa-guard.ts`, all synthetic):
 *   owner    owns "QA-SYNTHETIC Alfa" — runs the chain
 *   worker   Vytas Darbininkas, employee of Alfa — the person assigned
 *   manager  also belongs to Alfa; agency is the unrelated organization
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=project-execution)
 * with minted sessions. Every write is what a person does in the browser; the
 * API calls READ with the caller's own token (own worker row, own projects, the
 * receipt the owner may read). Failure messages carry counts and states only.
 *
 * Idempotent: the two projects and the site have fixed synthetic names and are
 * reused; stages, tasks, defects and budget lines the run adds are removed or
 * closed at the end, and both assignments are ended, so a rerun starts clean.
 * The handover note (append-only by design) and the override receipt
 * (immutable by design, idempotent per assignment + clash) stay as evidence.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const SUPA = process.env.PROD_QA_SUPABASE_URL ?? "";
const ANON = process.env.PROD_QA_ANON_KEY ?? "";
const ALFA = "QA-SYNTHETIC Alfa";
const PROJECT_A = "QA-SYNTHETIC vykdymo projektas";
const PROJECT_B = "QA-SYNTHETIC vykdymo projektas B";
const SITE_A = "QA-SYNTHETIC vykdymo objektas";
const MARK = `QA-SYNTHETIC ${RUN}`;
const WORKER_NAME = /Vytas/;
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED =
  process.env.PROD_QA_WALK === "1" &&
  SUPA !== "" &&
  ANON !== "" &&
  ["worker", "owner", "manager", "agency"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 240_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

const iso = (d: Date) => d.toISOString().slice(0, 10);
const TODAY = new Date();
/** The project window: today → +20 days, so the worker's forward-only agenda shows it. */
const START = iso(TODAY);
const END = iso(new Date(TODAY.getTime() + 20 * 86_400_000));

async function as(browser: Browser, slot: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ storageState: state(slot), locale: "lt-LT" });
  const page = await ctx.newPage();
  // Retain only the framework code for these two surfaces. A page error on
  // the roster during workspace selection is distinct from a list failure.
  page.on("pageerror", (error) => {
    const path = new URL(page.url()).pathname;
    const surface = path === "/lt/dashboard/company/people" ? "roster"
      : path === "/lt/dashboard/projects" ? "projects" : null;
    const code = /^Minified React error #([0-9]{1,3});/.exec(error.message)?.[1];
    if (surface && code) console.log("[project-surface] %s react=%s", surface, code);
  });
  return { ctx, page };
}

/**
 * The page content, never the streaming holder. Dashboard pages stream through
 * a hidden `<div id="S:n">` whose reveal is rAF-driven; in a never-painting
 * headless tab that hidden copy sits outside <main> beside the rendered one,
 * so a bare testid fails strict mode at once and a count reads double
 * (project-execution 40081437313 E-11 `hours-worker-select`, and its cleanup
 * `toHaveCount(0)`; calendar-journal-history.spec.ts). Strict inside <main>
 * still fails if a page really renders something twice.
 */
const inMain = (page: Page): Locator => page.getByRole("main");

/** Make `orgName` the active workspace through the real header chip. */
async function selectWorkspace(page: Page, orgName: string, orgId?: string): Promise<void> {
  await page.goto(orgId ? "/lt/dashboard/projects" : "/lt/dashboard/company/people");
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if ((await chip.innerText()).includes(orgName)) return;
  await chip.getByRole("button").first().click();
  const menu = page.getByTestId("workspace-chip-menu");
  const option = orgId ? menu.getByTestId(`workspace-option-${orgId}`)
    : menu.locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first();
  await option.click();
  await expect(chip).toContainText(orgName, { timeout: 30_000 });
}

/** A page that rendered, for a person who is signed in, without an error boundary. */
async function rendered(page: Page, label: string): Promise<void> {
  expect(/\/auth\/(login|sign-?in)/.test(page.url()), `${label}: bounced to sign-in`).toBe(false);
  await expect(page.getByTestId("error-boundary-message"), `${label}: error boundary`).toHaveCount(0);
  await expect(page.getByTestId("global-error-message"), `${label}: global error`).toHaveCount(0);
}

/** The owner's own project id by its synthetic title (own token, RLS-scoped read). */
async function projectIdByTitle(title: string): Promise<string | null> {
  const res = await qaApi(
    `/rest/v1/projects?select=id&title=eq.${encodeURIComponent(title)}&order=created_at.asc&limit=1`,
    bearerOf("owner"),
  );
  expect(res.status, "own projects answered").toBe(200);
  const rows = (await res.json()) as { id: string }[];
  return rows[0]?.id ?? null;
}

/** The first number in a chip's text ("Paskirstyta: 1,5 val." → 1.5). */
function hoursIn(text: string): number {
  const m = text.split(":").slice(1).join(":").match(/(\d+(?:[.,]\d+)?)/);
  return m ? Number(m[1].replace(",", ".")) : Number.NaN;
}

const ops = (id: string) => `/lt/dashboard/projects/${id}/operations`;
const assignmentRow = (page: Page, title: string): Locator =>
  page
    .getByTestId("project-assignments")
    .filter({ has: page.locator("p", { hasText: new RegExp(`^${title}(\\s·|$)`) }) })
    .first()
    .getByTestId("roster-worker-chip")
    .filter({ hasText: WORKER_NAME });

let workerId = "";
/** What E-6 saw in the clash notice's alternatives list (read before the keep). */
/** Colleagues are identified by the profile id on their swap control
 *  (`data-profile-id`), never by a name: names are not unique and never go
 *  into an assertion message or an annotation. */
let alternativesSeen: { count: number; profileIds: string[]; includesAssigned: boolean; swapButtons: number } | null =
  null;
/** The overlap with project A the post-save notice showed in E-6: THIS run's clash. */
let clashShown: { start: string; end: string } | null = null;
/** EVERY collision the post-save notice showed, as `kind|sourceId|start|end`
 *  (the notice rows' `data-collision-kind` / `data-collision-source-id` /
 *  `data-overlap-*`; an absence carries no id, as in the receipt): the receipt
 *  for the keep must hold exactly this set, not only the clash with A. */
let collisionsShown: string[] | null = null;
/** When E-6 began: a receipt created since then is this run's keep. */
let e6StartedAt = "";
/** Who the owner's own REST reads found free on B's dates, read in E-6 AFTER
 *  the keep was recorded (independent of the list the product rendered). */
let freeByRest: FreeColleagues | null = null;
/** The ACTIVE assignment of the worker on project B that E-6's keep is about. */
let assignmentB = "";
/** The receipt id THIS run's Keep action returned, read from the success
 *  notice's `data-receipt-id` (an opaque id): on a same-day replay the action
 *  returns the EXISTING receipt, so only this id binds a receipt to this keep. */
let keepReceiptId = "";

/** `freeProfiles` / `busyProfiles`: each colleague's PROFILE id, the id the
 *  product's swap control carries, so a listed alternative is checked by who
 *  it is, not by a name two people can share. */
type FreeColleagues =
  | { status: "ok"; free: number; freeProfiles: Set<string>; busyProfiles: Set<string> }
  | { status: "unknown"; why: string };

/** A dated hold overlaps the project window [START, END]; an undated one is
 *  not "free" (the reservation rule reports it as a gap, never as clear). */
function holdsWindow(start: string | null | undefined, end: string | null | undefined): boolean {
  if (!start) return true;
  return start <= END && (end ?? start) >= START;
}

/**
 * THE ALTERNATIVES, MEASURED INDEPENDENTLY. Which of the owner's roster
 * colleagues (not the clashing worker) are confirmed free across project B's
 * window, read with the owner's own token over the same sources and the same
 * rule as `findWorkersFreeInWindow` (lib/planning/worker-reservation.ts):
 * accepted bookings, active project assignments on their project's dates
 * (project B itself excluded), active team assignments (task- or object-level
 * ones are undated, so they hold the person), planned work windows, approved
 * or completed business trips, approved absences. An undated hold is never
 * free. A planned window with a shift pattern holds only its shift days,
 * projected by the product's own `expandShiftRuns` (lib/planning/shift-
 * pattern.ts, the same projection the reservation rule uses); a pattern that
 * cannot be read holds the whole window. Any unread source makes the answer
 * unknown, and unknown never fails the walk.
 */
async function freeColleaguesByRest(): Promise<FreeColleagues> {
  const token = bearerOf("owner");
  const read = async <T,>(path: `/${string}`): Promise<T[] | null> => {
    const res = await qaApi(path, token);
    return res.status === 200 ? ((await res.json()) as T[]) : null;
  };
  const roster = await read<{
    workers: { id: string; profile_id: string | null } | null;
  }>("/rest/v1/company_workers?select=workers!inner(id,profile_id)&status=eq.active&limit=500");
  if (!roster) return { status: "unknown", why: "roster unread" };
  const profileOf = new Map<string, string>();
  for (const r of roster) {
    const w = r.workers;
    if (w?.profile_id && w.id !== workerId && w.profile_id !== workerProfileId) {
      profileOf.set(w.id, w.profile_id.toLowerCase());
    }
  }
  if (profileOf.size === 0) return { status: "ok", free: 0, freeProfiles: new Set(), busyProfiles: new Set() };
  const ids = [...profileOf.keys()].join(",");
  const busy = new Set<string>();

  const bookings = await read<{ worker_id: string; start_date: string | null; expected_end_date: string | null }>(
    `/rest/v1/booking_requests?select=worker_id,start_date,expected_end_date&worker_id=in.(${ids})&status=eq.accepted&limit=500`,
  );
  if (!bookings) return { status: "unknown", why: "bookings unread" };
  for (const b of bookings) if (holdsWindow(b.start_date, b.expected_end_date)) busy.add(b.worker_id);

  const projectHolds: { workerId: string; projectId: string }[] = [];
  const assigned = await read<{ worker_id: string; project_id: string }>(
    `/rest/v1/project_worker_assignments?select=worker_id,project_id&worker_id=in.(${ids})&status=eq.active&limit=500`,
  );
  if (!assigned) return { status: "unknown", why: "assignments unread" };
  for (const a of assigned) projectHolds.push({ workerId: a.worker_id, projectId: a.project_id });

  const teams = await read<{ id: string; project_id: string; work_object_id: string | null; task_id: string | null }>(
    "/rest/v1/team_assignments?select=id,project_id,work_object_id,task_id&ended_at=is.null&limit=501",
  );
  if (!teams) return { status: "unknown", why: "team assignments unread" };
  if (teams.length > 500) return { status: "unknown", why: "team assignments incomplete" };
  // Independent of the application reader: the database examines at most
  // 100 IDs. Require an exact row count before treating anyone as free.
  const byId = new Map(teams.map((t) => [t.id, t]));
  for (let i = 0; i < teams.length; i += 100) {
    const res = await qaApi("/rest/v1/rpc/list_team_assignment_members_v1", token, {
      method: "POST",
      prefer: "count=exact",
      body: { p_assignment_ids: teams.slice(i, i + 100).map((t) => t.id) },
    });
    if (res.status !== 200) return { status: "unknown", why: "team members unread" };
    const rows = (await res.json()) as { assignment_id: string; worker_id: string | null }[];
    const total = res.headers.get("content-range")?.split("/")[1];
    if (!Array.isArray(rows) || total !== String(rows.length)) {
      return { status: "unknown", why: "team members incomplete" };
    }
    for (const m of rows) {
      const t = byId.get(m.assignment_id);
      if (!t || !m.worker_id || !profileOf.has(m.worker_id)) continue;
      if (t.work_object_id || t.task_id) busy.add(m.worker_id);
      else projectHolds.push({ workerId: m.worker_id, projectId: t.project_id });
    }
  }
  const held = projectHolds.filter((h) => h.projectId.toLowerCase() !== projectB.toLowerCase());
  if (held.length > 0) {
    const pids = [...new Set(held.map((h) => h.projectId))].join(",");
    const projects = await read<{ id: string; start_date: string | null; end_date: string | null }>(
      `/rest/v1/projects?select=id,start_date,end_date&id=in.(${pids})&limit=500`,
    );
    if (!projects) return { status: "unknown", why: "projects unread" };
    const dates = new Map(projects.map((p) => [p.id, p]));
    for (const h of held) {
      const p = dates.get(h.projectId);
      if (holdsWindow(p?.start_date ?? null, p?.end_date ?? null)) busy.add(h.workerId);
    }
  }

  type PlanRow = { worker_id: string; start_date: string | null; end_date: string | null; recurrence?: unknown };
  const planPath = (cols: string) =>
    `/rest/v1/work_plan_entries?select=${cols}&worker_id=in.(${ids})&status=eq.planned&limit=500` as const;
  // Before the shift-pattern column exists every window is one-off: read again without it.
  const plans =
    (await read<PlanRow>(planPath("worker_id,start_date,end_date,recurrence"))) ??
    (await read<PlanRow>(planPath("worker_id,start_date,end_date")));
  if (!plans) return { status: "unknown", why: "planned work unread" };
  for (const p of plans) {
    const pattern = p.recurrence == null ? null : parseShiftPattern(p.recurrence);
    const runs =
      p.start_date && p.end_date && pattern
        ? expandShiftRuns(pattern, p.start_date, p.end_date)
        : [{ startDate: p.start_date, endDate: p.end_date }];
    if (runs.some((r) => holdsWindow(r.startDate, r.endDate))) busy.add(p.worker_id);
  }

  const workerOfProfile = new Map([...profileOf].map(([w, p]) => [p, w]));
  const trips = await read<{ profile_id: string; date_from: string | null; date_to: string | null }>(
    `/rest/v1/business_trips?select=profile_id,date_from,date_to&profile_id=in.(${[...profileOf.values()].join(",")})&status=in.(approved,completed)&limit=500`,
  );
  if (!trips) return { status: "unknown", why: "trips unread" };
  for (const t of trips) {
    const w = workerOfProfile.get(t.profile_id);
    if (w && holdsWindow(t.date_from, t.date_to)) busy.add(w);
  }

  const absences = await read<{ worker_id: string; start_date: string | null; end_date: string | null }>(
    `/rest/v1/worker_absence_scheduling?select=worker_id,start_date,end_date&worker_id=in.(${ids})&status=eq.approved&limit=500`,
  );
  if (!absences) return { status: "unknown", why: "absences unread" };
  for (const a of absences) if (holdsWindow(a.start_date, a.end_date)) busy.add(a.worker_id);

  const freeIds = [...profileOf.keys()].filter((id) => !busy.has(id));
  return {
    status: "ok",
    free: freeIds.length,
    freeProfiles: new Set(freeIds.map((id) => profileOf.get(id)!)),
    busyProfiles: new Set([...busy].filter((id) => profileOf.has(id)).map((id) => profileOf.get(id)!)),
  };
}

/** The independent read, bounded: a throw or a stall is "unknown" with its
 *  reason, never a failure of the step that called it. */
async function freeColleaguesBounded(): Promise<FreeColleagues> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      freeColleaguesByRest(),
      new Promise<FreeColleagues>((done) => {
        timer = setTimeout(() => done({ status: "unknown", why: "reads timed out after 45 s" }), 45_000);
      }),
    ]);
  } catch (error) {
    return { status: "unknown", why: `reads failed: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    clearTimeout(timer);
  }
}
let workerProfileId = "";
let projectA = "";
let projectB = "";

test("E-0. the worker's own ids (own row, own token)", async () => {
  const token = bearerOf("worker");
  const sub = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).sub as string;
  const res = await qaApi(`/rest/v1/workers?select=id,profile_id&profile_id=eq.${encodeURIComponent(sub)}`, token);
  expect(res.status, "own worker row answered").toBe(200);
  const rows = (await res.json()) as { id: string; profile_id: string }[];
  expect(rows.length, "exactly one own worker row").toBe(1);
  workerId = rows[0].id;
  workerProfileId = rows[0].profile_id;
});

test("E-1 (3.2). Alfa has its two walk projects — created through the project form when missing", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  for (const title of [PROJECT_A, PROJECT_B]) {
    if (await projectIdByTitle(title)) continue;
    await page.goto("/lt/dashboard/company/projects/new");
    await inMain(page).getByTestId("project-name-input").fill(title);
    await inMain(page).getByTestId("project-create-submit").click();
    const ok = inMain(page).getByTestId("project-context-created");
    const err = inMain(page).getByTestId("project-create-error");
    await expect(ok.or(err)).toBeVisible({ timeout: 30_000 });
    if (await err.isVisible()) throw new Error(`project not created: ${await err.getAttribute("data-code")}`);
  }
  projectA = (await projectIdByTitle(PROJECT_A)) ?? "";
  projectB = (await projectIdByTitle(PROJECT_B)) ?? "";
  expect(projectA, "project A exists").toMatch(/^[0-9a-f-]{36}$/);
  expect(projectB, "project B exists").toMatch(/^[0-9a-f-]{36}$/);
  await ctx.close();
});

let countryFixture: { id: string; org: string; owner: string; title: string };
// Reuses the existing production project walk; one bounded synthetic fixture.
test("E-1a. a project place requires a country and preserves the chosen ISO value", async ({ browser }) => {
  const token = bearerOf("owner");
  const identityResponse = await qaApi("/auth/v1/user", token);
  expect(identityResponse.ok).toBe(true);
  const identity = await identityResponse.json();
  expect(identity.app_metadata?.qa_synthetic).toBe(true);
  const orgResponse = await qaApi(
    ("/rest/v1/organizations?select=id,display_name,legal_name&owner_profile_id=eq." + identity.id) as Parameters<typeof qaApi>[0], token,
  );
  expect(orgResponse.ok).toBe(true);
  const organizations = (await orgResponse.json() as { id: string; display_name: string | null; legal_name: string | null }[])
    .filter((row) => (row.display_name ?? row.legal_name ?? "").startsWith(ALFA));
  expect(organizations).toHaveLength(1);
  const title = "QA-SYNTHETIC project country SE";
  const read = async () => {
    const res = await qaApi(
      ("/rest/v1/projects?select=id,country,city&organization_id=eq." + organizations[0].id + "&title=eq." + encodeURIComponent(title)) as Parameters<typeof qaApi>[0], token,
    );
    expect(res.ok).toBe(true);
    return await res.json() as { id: string; country: string | null; city: string | null }[];
  };
  const { ctx, page } = await as(browser, "owner");
  try {
    await selectWorkspace(page, ALFA);
    await page.goto("/lt/dashboard/company/projects/new");
    const main = inMain(page);
    await expect(main.getByTestId("project-country-select")).toBeVisible();
    const existing = await read();
    expect(existing.length).toBeLessThanOrEqual(1);
    if (!existing.length) {
      await main.getByTestId("project-name-input").fill(title);
      await main.locator('input[name="location"]').fill("Stockholm");
      await main.getByTestId("project-create-submit").click();
      await expect(main.getByTestId("project-create-error")).toHaveAttribute("data-code", "country_required");
      expect(await read(), "the refused form saved nothing").toHaveLength(0);
      await main.getByTestId("project-name-input").fill(title);
      await main.locator('input[name="location"]').fill("Stockholm");
      await main.getByTestId("project-country-select").selectOption("SE");
      await main.getByTestId("project-create-submit").click();
      await expect(main.getByTestId("project-context-created")).toBeVisible({ timeout: 30_000 });
    }
    const saved = await read();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ country: "SE", city: "Stockholm" });
    const other = await qaApi(
      ("/rest/v1/projects?select=id&id=eq." + saved[0].id) as Parameters<typeof qaApi>[0], bearerOf("agency"),
    );
    expect(other.ok).toBe(true);
    expect(await other.json()).toEqual([]);
    expect((organizations[0].display_name ?? organizations[0].legal_name) === ALFA + " (testinis subjektas)").toBe(true);
    countryFixture = { id: saved[0].id, org: organizations[0].id, owner: identity.id, title };
    console.info("[project-country] createdNow=" + !existing.length + " storedCountry=SE crossOrgDenied=true");
  } finally { await ctx.close(); }
});

// Best-effort second cleanup budget if the step times out. This callback
// is armed only by this run's own form submission and never re-assigns.
let pendingResponsibilityCleanup: ((page: Page, finalCheck: boolean) => Promise<void>) | undefined;
test.afterAll(async ({ browser }) => {
  if (!pendingResponsibilityCleanup || !ENABLED) return;
  test.setTimeout(120_000);
  const { ctx, page } = await as(browser, "owner");
  try {
    await selectWorkspace(page, ALFA, countryFixture.org);
    await pendingResponsibilityCleanup(page, true);
  } finally { await ctx.close(); }
});

// Check the actual link and a single navigation. This list is account-wide:
// a workspace switch must not silently narrow the results to one company.
async function openResponsibleFilter(page: Page) {
  const filter = inMain(page).getByTestId("projects-view-responsible");
  const source = new URL(page.url());
  const target = new URL("/lt/dashboard/projects?status=responsible", source.origin);
  const href = await filter.getAttribute("href");
  expect(!!href && new URL(href, source).href === target.href, "responsible link keeps the requested scope").toBe(true);

  // The Next router may serve a prefetched result without a new response.
  // Never emit request URLs, headers or query values into the walk log.
  const started = Date.now();
  const statuses: number[] = [];
  const observe = (response: Response) => {
    const url = new URL(response.url());
    if (url.origin === target.origin && url.pathname === target.pathname && url.searchParams.get("status") === "responsible") {
      statuses.push(response.status());
    }
  };
  page.on("response", observe);
  try {
    await filter.click();
    await expect.poll(() => page.url() === target.href, { timeout: 30_000, message: "responsible filter URL committed" }).toBe(true);
    await expect(filter).toHaveAttribute("aria-current", "page", { timeout: 30_000 });
    expect(statuses.every(status => status >= 200 && status < 400), "no failed project filter response").toBe(true);
    return filter;
  } finally {
    page.off("response", observe);
    console.log("[project-filter] ms=%d responses=%s target=%s", Date.now() - started, statuses.join(",") || "unobserved", page.url() === target.href);
  }
}

// The country fixture has no team assignments. Only a current responsibility
// may reveal its card to the employee. Never replace an existing assignment.
test("E-1a.1 (3.41). manager filter, employee responsibility, return and revocation", async ({ browser }) => {
  const { id, org, owner, title } = countryFixture;
  expect(Boolean(id && org && owner && workerProfileId && owner !== workerProfileId)).toBe(true);
  const workerIdentity = await qaApi("/auth/v1/user", bearerOf("worker"));
  expect(workerIdentity.ok).toBe(true);
  const worker = await workerIdentity.json();
  expect(worker.app_metadata?.qa_synthetic === true && worker.id === workerProfileId).toBe(true);
  const current = async (): Promise<string | null> => {
    const response = await qaApi(
      `/rest/v1/projects?select=responsible_profile_id&id=eq.${id}&organization_id=eq.${org}&title=eq.${encodeURIComponent(title)}`,
      bearerOf("owner"),
    );
    expect(response.ok).toBe(true);
    const rows = await response.json();
    expect(rows.length === 1 && Object.hasOwn(rows[0], "responsible_profile_id")).toBe(true);
    return rows[0].responsible_profile_id;
  };
  expect((await current()) === null, "fixture must be free").toBe(true);

  const manager = await as(browser, "owner");
  const employee = await as(browser, "worker");
  const { page } = manager;
  const person = employee.page;
  const detail = `/lt/dashboard/projects/${id}`;
  const card = inMain(person).getByTestId("project-responsibilities").locator(`a[href*="/dashboard/projects/${id}"]`);
  let expected: string | null = null;
  let attempted: string | null = null;
  const save = async (page: Page, target: string | null) => {
    const form = inMain(page).getByTestId("ops-manage-responsible-form");
    const picker = form.locator('select[name="profileId"]');
    await page.goto(ops(id));
    await expect(picker).toHaveValue("keep");
    await picker.selectOption(target ?? "clear");
    expect((await current()) === expected, "responsibility unchanged before saving").toBe(true);
    attempted = target;
    if (target !== null) pendingResponsibilityCleanup = restore;
    await form.getByTestId("ops-manage-responsible-save").click();
    await expect(inMain(page).getByTestId("ops-notice-updated")).toBeVisible({ timeout: 30_000 });
    expect((await current()) === target, "exact responsibility persisted").toBe(true);
    expected = target;
    attempted = null;
  };
  async function restore(page: Page, finalCheck = false) {
    // A timed-out POST may still commit. A first read of the old NULL
    // must not disarm the recovery hook. Do not retry the assignment.
    if (attempted !== null) {
      if (!finalCheck) return;
      const start = Date.now();
      await expect.poll(async () => {
        const observed = await current();
        return observed === attempted || Date.now() - start >= 35_000;
      }, { timeout: 50_000, intervals: [2_000, 5_000, 10_000] }).toBe(true);
    }
    const assigned = await current();
    const confirmed = attempted === null || assigned === attempted;
    if (assigned !== null) {
      expect(assigned === attempted || assigned === expected, "refuse to clear an unrelated assignment").toBe(true);
      expected = assigned;
      await save(page, null);
    }
    expect(confirmed, "cleanup unconfirmed: the submitted assignment never settled").toBe(true);
    pendingResponsibilityCleanup = undefined;
  }
  try {
    await selectWorkspace(page, ALFA, org);
    await selectWorkspace(person, ALFA, org);
    await person.goto(detail);
    await expect(inMain(person).getByTestId("stadium-not-authorized")).toBeVisible();

    await save(page, owner);
    await page.goto("/lt/dashboard/projects");
    const filter = await openResponsibleFilter(page);
    const result = inMain(page).getByTestId("project-map").locator(`a[data-testid="project-stadium-link"][href*="/dashboard/projects/${id}"]`);
    await expect(result).toContainText(title);
    const count = Number(await filter.locator("span").innerText());
    expect(count).toBeGreaterThan(0);
    const filteredList = page.url();

    await save(page, workerProfileId);
    await page.goto(filteredList);
    await expect(filter).toHaveAttribute("aria-current", "page");
    await expect(filter.locator("span")).toHaveText(String(count - 1));
    await expect(result).toHaveCount(0);
    await person.goto("/lt/dashboard/projects");
    await expect(card).toContainText(title);
    await card.click();
    await expect(inMain(person).getByTestId("responsible-project")).toContainText(title);
    await inMain(person).getByTestId("project-list-back").click();
    await expect(card).toBeVisible();
  } finally {
    try {
      if (pendingResponsibilityCleanup) await restore(page);
    } finally {
      await manager.ctx.close();
      await employee.ctx.close();
    }
  }
  const revoked = await as(browser, "worker");
  try {
    await revoked.page.goto(detail);
    await expect(inMain(revoked.page).getByTestId("stadium-not-authorized")).toBeVisible();
  } finally { await revoked.ctx.close(); }
});

// A run that stopped before E-14 and whose afterAll cleanup also failed
// (project-execution 41359872373 during a deploy, then 41360971243) leaves
// Vytas assigned to A and B with a kept clash and a walk stage on A. The next
// run then re-assigns an already-assigned, already-overridden worker and
// measures that, not the chain. Every run starts from the clean state E-14
// leaves behind.
test("E-1b. leftovers of an earlier unfinished run are cleared first", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await cleanUp(page);
  await ctx.close();
});

test("E-2 (3.13). both projects get the same dates on their operations board", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  for (const id of [projectA, projectB]) {
    await page.goto(ops(id));
    await rendered(page, "operations");
    const form = inMain(page).getByTestId("ops-manage-facts-form");
    await expect(form, "facts form (a completed project is read-only)").toBeVisible({ timeout: 30_000 });
    await form.getByTestId("ops-manage-facts-start").fill(START);
    await form.getByTestId("ops-manage-facts-end").fill(END);
    await form.getByTestId("ops-manage-facts-save").click();
    await expect(inMain(page).getByTestId("ops-notice-updated")).toBeVisible({ timeout: 30_000 });
    await page.goto(ops(id));
    await expect(inMain(page).getByTestId("ops-centre-dates")).toContainText(START.slice(0, 4), { timeout: 30_000 });
  }
  await ctx.close();
});

const STAGE = `${MARK} etapas`;
/** Any run's stage of this walk (STAGE is `QA-SYNTHETIC <run> etapas`). */
const WALK_STAGE = /QA-SYNTHETIC \d+ etapas/;

test("E-3 (3.4). a stage is added to project A and its status persists", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await page.goto(ops(projectA));
  const panel = inMain(page).getByTestId("project-stages-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(inMain(page).getByTestId("project-stages-preapply")).toHaveCount(0);
  await panel.getByTestId("project-stage-name").fill(STAGE);
  await panel.getByTestId("project-stage-planned-start").fill(START);
  await panel.getByTestId("project-stage-planned-end").fill(END);
  await panel.getByTestId("project-stage-add").click();
  await expect(panel.getByTestId("project-stages-msg")).toBeVisible({ timeout: 30_000 });

  await page.goto(ops(projectA));
  const row = inMain(page).getByTestId("project-stage-row").filter({ hasText: STAGE });
  await expect(row, "the stage persists").toHaveCount(1, { timeout: 30_000 });
  await row.getByTestId("project-stage-status-select").selectOption("in_progress");
  await expect(inMain(page).getByTestId("project-stages-msg")).toBeVisible({ timeout: 30_000 });
  await page.goto(ops(projectA));
  await expect(
    inMain(page).getByTestId("project-stage-row").filter({ hasText: STAGE }).getByTestId("project-stage-status-select"),
    "the status change persists",
  ).toHaveValue("in_progress", { timeout: 30_000 });
  await ctx.close();
});

const TASK = `${MARK} užduotis`;

test("E-4 (3.5). a task on project A is created, started and completed", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await page.goto(`/lt/dashboard/tasks?project=${projectA}&create=1`);
  await expect(inMain(page).getByTestId("tasks-unavailable")).toHaveCount(0);
  const form = inMain(page).getByTestId("tasks-create");
  await expect(form).toBeVisible({ timeout: 30_000 });
  await form.locator('input[name="title"]').fill(TASK);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await form.locator('input[name="dueDate"]').fill(yesterday);
  await inMain(page).getByTestId("tasks-create-submit").click();
  await expect(inMain(page).getByTestId("tasks-notice-created")).toBeVisible({ timeout: 30_000 });

  // THIS run's card, by its own title line. A card's text also holds the
  // "parent task" picker, whose <option>s list every other task of the
  // project — so `hasText: TASK` matched the OLDEST card that offers this
  // task as a parent (10-23 run 39968362991 started and completed the 10-22
  // task instead of its own; run 40051762490 then met that task done, with no
  // start control). Scoped to <main> (hidden streaming copy) and exactly one.
  const card = page
    .getByRole("main")
    .locator('[data-testid^="task-card-"]')
    .filter({ has: page.locator("p", { hasText: TASK }) });
  await expect(card).toHaveCount(1, { timeout: 30_000 });
  await expect(card).toBeVisible();
  const taskId = ((await card.getAttribute("data-testid")) ?? "").replace(/^task-card-/, "");
  expect(taskId).toMatch(/^[0-9a-f-]{36}$/);
  await page.goto("/lt/dashboard/tasks?view=attention");
  const attention = inMain(page).getByTestId("tasks-attention");
  const attentionCard = attention.getByTestId(`task-card-${taskId}`);
  await expect(attentionCard.getByTestId("task-flag-overdue")).toBeVisible();
  await expect(inMain(page).getByTestId("tasks-create")).toHaveCount(0);
  for (const action of ["start", "complete"]) {
    await attentionCard.getByTestId(`task-action-${action}-${taskId}`).click();
    await expect(inMain(page).getByTestId("tasks-notice-updated")).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(url => url.searchParams.get("view") === "attention");
  }
  await expect(attentionCard).toHaveCount(0);
  // Done work leaves the open list; it is still there behind "closed".
  await page.goto(`/lt/dashboard/tasks?project=${projectA}`);
  const closed = inMain(page).getByTestId("tasks-closed-toggle");
  if (await closed.isVisible().catch(() => false)) await closed.click();
  // Scoped to <main> after a fresh load (hidden streaming copy, see org-roster).
  await expect(page.getByRole("main").getByTestId(`task-card-${taskId}`), "the completed task persists").toBeVisible({ timeout: 30_000 });
  await page.goto(`/lt/dashboard/tasks?task=${taskId}#task-${taskId}`);
  await expect(inMain(page).getByTestId(`task-card-${taskId}`), "the notice opens the completed task without toggling the list").toBeVisible();
  await ctx.close();
});

async function assign(page: Page, projectId: string): Promise<void> {
  await page.goto("/lt/dashboard/projects");
  const form = inMain(page).getByTestId("project-assign");
  await expect(form, "the assign form (owner sees the roster)").toBeVisible({ timeout: 30_000 });
  await form.locator('select[name="project_id"]').selectOption(projectId);
  await form.getByTestId("assign-worker-select").selectOption(workerProfileId);
  await form.locator("#assign-worker-submit").click();
  // Wait for the action's OWN answer before anyone navigates. A fixed 2 s
  // sleep and then a fresh load raced the write (project-execution
  // 41283540387 E-5): the assign action queues behind the pre-save clash
  // check, so the reload rendered before the RPC committed, and a static page
  // never shows a chip that was written a second later. A refusal now fails
  // here, with its own message, instead of as a missing chip 30 s on.
  const done = form.getByTestId("assign-worker-done");
  const failed = form.getByTestId("assign-worker-failed");
  await expect(done.or(failed), "the assign action answered").toBeVisible({ timeout: 60_000 });
  if (await failed.isVisible()) throw new Error(`assign refused: ${(await failed.innerText()).slice(0, 160)}`);
}

/** Fresh loads of the projects page until `check` holds (the read side of a
 *  write that already answered; never a substitute for that answer). */
async function onFreshProjectsPage(page: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.goto("/lt/dashboard/projects");
    await check();
  }).toPass({ timeout: 60_000, intervals: [1_000, 3_000, 5_000] });
}

test("E-5 (3.6). the worker is assigned to project A, and it persists", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await assign(page, projectA);
  // Persisted = visible after a FRESH load, not in the action's own render.
  await onFreshProjectsPage(page, () =>
    expect(assignmentRow(page, PROJECT_A), "Vytas is on project A").toHaveCount(1, { timeout: 10_000 }),
  );
  await ctx.close();
});

test("E-6 (3.17). on project B the clash with A is shown, kept knowingly, and leaves a receipt", async ({ browser }) => {
  // A minute of slack for clock skew between this runner and the database.
  e6StartedAt = new Date(Date.now() - 60_000).toISOString();
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await assign(page, projectB);
  // The pre-save check renders the SAME notice above the button (advisory, no
  // reason picker); the post-save notice is the one with the reason picker, so
  // that is the signal the assignment was written and the clash measured.
  const reason = inMain(page).getByTestId("assign-reservation-reason");
  const shown = await reason
    .waitFor({ state: "visible", timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) {
    const collides = await inMain(page).getByTestId("assign-reservation-collides").count();
    const unknown = await inMain(page).getByTestId("assign-reservation-unknown").count();
    const done = await inMain(page).getByTestId("assign-worker-done").count();
    throw new Error(`no post-save clash notice on B (collides=${collides} unknown=${unknown} done=${done})`);
  }
  await expect(inMain(page).getByTestId("assign-reservation-collides").last()).toBeVisible();
  // 3.35, the ALTERNATIVES step, read BEFORE the decision (the list leaves
  // with the notice once the keep is recorded). READ ONLY: no swap is
  // clicked, so the walk writes exactly what it wrote before. Scoped to the
  // POST-save notice (the one holding the reason picker): the pre-save notice
  // can list its own alternatives and must not be read as this one.
  const postSave = inMain(page)
    .getByTestId("assign-reservation-collides")
    .filter({ has: page.getByTestId("assign-reservation-reason") });
  await expect(postSave).toHaveCount(1);
  const alternatives = postSave.getByTestId("assign-reservation-alternatives");
  if ((await alternatives.count()) > 0) {
    const list = alternatives.first();
    // Each offered colleague by the profile id on their swap control. A
    // control without one is recorded as "" and fails E-6b (fail-closed).
    const swaps = list.getByTestId("assign-reservation-swap");
    const profileIds: string[] = [];
    for (let i = 0; i < (await swaps.count()); i++) {
      profileIds.push(((await swaps.nth(i).getAttribute("data-profile-id")) ?? "").toLowerCase());
    }
    alternativesSeen = {
      count: await list.locator("li").count(),
      profileIds,
      includesAssigned: profileIds.includes(workerProfileId.toLowerCase()),
      swapButtons: profileIds.length,
    };
  } else {
    alternativesSeen = { count: 0, profileIds: [], includesAssigned: false, swapButtons: 0 };
  }
  // Every collision row of the post-save notice, by its kind and shared days.
  const collisionRows = postSave.locator("[data-collision-kind]");
  const shownSet: string[] = [];
  for (let i = 0; i < (await collisionRows.count()); i++) {
    const row = collisionRows.nth(i);
    shownSet.push(
      [
        await row.getAttribute("data-collision-kind"),
        ((await row.getAttribute("data-collision-source-id")) ?? "").toLowerCase(),
        await row.getAttribute("data-overlap-start"),
        await row.getAttribute("data-overlap-end"),
      ].join("|"),
    );
  }
  collisionsShown = shownSet;
  // THIS run's clash as the notice shows it: the row for project A
  // ("<title> · <start> – <end>", or one date for a one-day overlap). The
  // " · " after the title keeps project B's longer title out.
  const clashRow = (await postSave.locator("li").allInnerTexts()).find((t) => t.includes(`${PROJECT_A} · `));
  const shownDates = clashRow?.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  clashShown = shownDates.length > 0 ? { start: shownDates[0]!, end: shownDates[shownDates.length - 1]! } : null;
  await reason.selectOption("agreed_with_worker");
  await inMain(page).getByTestId("assign-reservation-keep").last().click();
  const decided = inMain(page).getByTestId("assign-reservation-decided");
  const failed = inMain(page).getByTestId("assign-reservation-keep-failed");
  await expect(decided.or(failed)).toBeVisible({ timeout: 30_000 });
  expect(await failed.isVisible(), "the keep decision was recorded").toBe(false);
  keepReceiptId = ((await decided.getAttribute("data-receipt-id")) ?? "").toLowerCase();

  // After the keep is recorded: who is free on B's dates, by the owner's own
  // reads, never inferred from the list the product rendered. Bounded and
  // caught: a failure here is "not proven" in E-6b, never a lost keep.
  freeByRest = await freeColleaguesBounded();
  test.info().annotations.push({
    type: "evidence",
    description: `alternatives listed on the clash: ${alternativesSeen.count}; free colleagues by REST: ${
      freeByRest.status === "ok" ? freeByRest.free : `unknown (${freeByRest.why})`
    }; clash with A shown: ${clashShown ? `${clashShown.start}..${clashShown.end}` : "not read"}; collisions shown: ${
      collisionsShown?.length ?? 0
    }`,
  });

  // The assignment this keep is about: the worker's ACTIVE row on B.
  const asg = await qaApi(
    `/rest/v1/project_worker_assignments?select=id&project_id=eq.${projectB}&worker_id=eq.${workerId}&status=eq.active`,
    bearerOf("owner"),
  );
  expect(asg.status, "assignment answered").toBe(200);
  const asgRows = (await asg.json()) as { id: string }[];
  expect(asgRows.length, "one active assignment on B for this worker").toBe(1);
  assignmentB = asgRows[0]!.id;

  // The receipt exists and the owner (who manages B) can read it.
  const res = await qaApi(
    `/rest/v1/commitment_override_receipts?select=id,reason_code&project_id=eq.${projectB}&worker_id=eq.${workerId}`,
    bearerOf("owner"),
  );
  expect(res.status, "receipts answered").toBe(200);
  const rows = (await res.json()) as { id: string; reason_code: string | null }[];
  expect(rows.length, "at least one override receipt on B for this worker").toBeGreaterThan(0);
  await ctx.close();
});

test("E-6b (3.35). the same clash offered colleagues free on those dates, and the kept decision is audited with its reason", async () => {
  // overlap (E-6: collides) → warning (E-6: the notice) → ALTERNATIVES (here)
  // → override (E-6: kept knowingly) → audit (here: the receipt carries the
  // reason the owner picked). Nothing is written in this step.
  expect(alternativesSeen, "E-6 did not reach the clash notice").not.toBeNull();
  expect(freeByRest, "E-6 read who is free").not.toBeNull();
  expect(assignmentB, "E-6 found the assignment on B").not.toBe("");
  // Why the ALTERNATIVES half is not proven by this run, if it is not. The
  // receipt audit below runs either way: an empty list never skips it.
  let offeredUnproven = "";
  if (alternativesSeen!.count === 0) {
    // An empty list is only "nobody is free" when the owner's own reads agree.
    if (freeByRest!.status === "ok") {
      expect(
        freeByRest!.free,
        "colleagues are free on project B's dates by the owner's own reads, but the clash listed no alternatives",
      ).toBe(0);
    }
    offeredUnproven =
      freeByRest!.status === "ok"
        ? "no colleague is free on project B's dates (owner's own reads agree), so no alternatives were listed"
        : `no alternatives listed and who is free could not be read (${freeByRest!.why})`;
  } else {
    expect(alternativesSeen!.includesAssigned, "the person who clashes is offered as their own alternative").toBe(false);
    expect(alternativesSeen!.swapButtons, "every listed colleague can be assigned instead").toBe(alternativesSeen!.count);
    // Every OFFERED colleague is free on B's dates by the same independent
    // reads, matched by profile id (the swap control's `data-profile-id`). One
    // the reads find busy fails; so does one not on the owner's roster, and so
    // does a control without an id. Messages name the row's position only.
    if (freeByRest!.status === "ok") {
      const { freeProfiles, busyProfiles } = freeByRest!;
      alternativesSeen!.profileIds.forEach((id, i) => {
        expect(id, `offered alternative #${i + 1} carries no profile id on its swap control`).not.toBe("");
        expect(
          freeProfiles.has(id),
          busyProfiles.has(id)
            ? `offered alternative #${i + 1} is booked on project B's dates by the owner's own reads`
            : `offered alternative #${i + 1} is not an active colleague on the owner's roster`,
        ).toBe(true);
      });
    } else {
      offeredUnproven = `the offered colleagues' availability could not be read (${freeByRest!.why})`;
    }
  }
  // The audit: the receipt for E-6's keep names the clash with A and the
  // reason the owner picked. Receipts are immutable and idempotent per
  // assignment + decider + clash + reason, so a same-day rerun gets the
  // EXISTING receipt back (created on the earlier run) instead of a new one.
  // Every receipt counted is bound to THIS run's keep: the CURRENT active
  // assignment on B (read in E-6), the owner as decider, the reason picked,
  // and a clash with project A over exactly this run's window (A and B both
  // run START..END, so the overlap is that window, day for day). An older
  // receipt on other dates or another assignment is never a replay of this.
  // A read with the owner's own token.
  const ownerToken = bearerOf("owner");
  const ownerId = JSON.parse(Buffer.from(ownerToken.split(".")[1], "base64url").toString("utf8")).sub as string;
  const res = await qaApi(
    `/rest/v1/commitment_override_receipts?select=id,assignment_id,reason_code,collisions,window_start,window_end,decided_by,created_at&project_id=eq.${projectB}&worker_id=eq.${workerId}`,
    ownerToken,
  );
  expect(res.status, "receipts answered").toBe(200);
  type Collision = { kind?: string; sourceId?: string; overlapStart?: string; overlapEnd?: string };
  const rows = (await res.json()) as {
    id: string;
    assignment_id: string;
    reason_code: string | null;
    collisions: Collision[];
    window_start: string | null;
    window_end: string | null;
    decided_by: string | null;
    created_at: string;
  }[];
  // THIS run's clash: the overlap with project A the E-6 notice showed, which
  // must be this run's window day for day (A and B both run START..END).
  expect(clashShown, "E-6 read the clash with project A from the notice").not.toBeNull();
  expect(clashShown, "the notice's clash with A is this run's window").toEqual({ start: START, end: END });
  // The receipt holds EXACTLY the collisions the notice showed (kind and
  // shared days, as a multiset), not only the clash with A: a receipt whose
  // other collisions changed is not this keep's audit.
  expect(collisionsShown?.length ?? 0, "E-6 read the notice's collision rows").toBeGreaterThan(0);
  const shownKey = [...collisionsShown!].sort().join(",");
  const receiptKey = (cs: Collision[]) =>
    cs
      .map((c) => [c.kind, (c.sourceId ?? "").toLowerCase(), c.overlapStart, c.overlapEnd].join("|"))
      .sort()
      .join(",");
  const matchesKeep = (r: (typeof rows)[number]) =>
    receiptKey(r.collisions ?? []) === shownKey &&
    r.assignment_id === assignmentB &&
    r.reason_code === "agreed_with_worker" &&
    r.decided_by === ownerId &&
    r.window_start === START &&
    r.window_end === END &&
    r.collisions.some(
      (c) =>
        c.kind === "project" &&
        c.sourceId === projectA.toLowerCase() &&
        c.overlapStart === clashShown!.start &&
        c.overlapEnd === clashShown!.end,
    );
  // The receipt is the one the CURRENT Keep returned (new, or the existing
  // one on a same-day replay), never merely some historical receipt that
  // happens to match: a Keep that returned nothing, or another id, fails.
  expect(keepReceiptId, "E-6's Keep returned its receipt id on the success notice").not.toBe("");
  const since = Date.parse(e6StartedAt);
  const returned = rows.find((r) => r.id.toLowerCase() === keepReceiptId);
  test.info().annotations.push({
    type: "evidence",
    description: `keep receipt: ${
      !returned ? "not readable" : Date.parse(returned.created_at) >= since ? "new" : "existing (same-day replay)"
    }`,
  });
  expect(returned, "the receipt the Keep returned is readable on B for this worker").toBeDefined();
  expect(
    matchesKeep(returned!),
    "the receipt the Keep returned records E-6's clashes with A and the reason picked",
  ).toBe(true);
  // Audited above either way; the alternatives themselves are not proven
  // when their availability could not be read.
  test.skip(offeredUnproven !== "", `3.35 NOT PROVEN by this run: ${offeredUnproven}`);
});

test("E-7 (3.9). the worker's readiness checklist on project A exists and persists", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await page.goto(ops(projectA));
  const card = inMain(page).getByTestId("ops-worker-card").filter({ hasText: WORKER_NAME }).first();
  await expect(card, "Vytas has a card on the board").toBeVisible({ timeout: 30_000 });
  const seed = card.getByTestId("ops-checklist-seed");
  if (await seed.isVisible().catch(() => false)) {
    await seed.click();
    await page.waitForTimeout(2_000);
  }
  await page.goto(ops(projectA));
  const items = page
    .getByTestId("ops-worker-card")
    .filter({ hasText: WORKER_NAME })
    .first()
    .getByTestId("ops-item-status-select");
  await expect.poll(() => items.count(), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(inMain(page).getByTestId("ops-centre-readiness")).toBeVisible();
  await ctx.close();
});

const DEFECT = `${MARK} defektas`;

test("E-8 (3.10). a defect is reported, acknowledged, and then removed", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await page.goto(ops(projectA));
  const panel = inMain(page).getByTestId("project-defects-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId("defects-preapply")).toHaveCount(0);
  await panel.getByTestId("defect-description").fill(DEFECT);
  await panel.getByTestId("defect-report").click();
  await expect(panel.getByTestId("defects-msg")).toBeVisible({ timeout: 30_000 });

  await page.goto(ops(projectA));
  const row = inMain(page).getByTestId("defect-row").filter({ hasText: DEFECT });
  await expect(row, "the defect persists").toHaveCount(1, { timeout: 30_000 });
  await row.getByTestId("defect-status").selectOption("acknowledged");
  await expect(inMain(page).getByTestId("defects-msg")).toBeVisible({ timeout: 30_000 });
  await page.goto(ops(projectA));
  await expect(inMain(page).getByTestId("defect-row").filter({ hasText: DEFECT }).getByTestId("defect-status")).toHaveValue(
    "acknowledged",
    { timeout: 30_000 },
  );
  // Cleanup: the walk's own defect leaves the project.
  await inMain(page).getByTestId("defect-row").filter({ hasText: DEFECT }).getByTestId("defect-delete").click();
  await page.waitForTimeout(2_000);
  await page.goto(ops(projectA));
  await expect(inMain(page).getByTestId("defect-row").filter({ hasText: DEFECT })).toHaveCount(0, { timeout: 30_000 });
  await ctx.close();
});

test("E-9 (3.11). a handover note is recorded on the passport and persists", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await page.goto(ops(projectA));
  const panel = inMain(page).getByTestId("handover-passport-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId("handover-passport-preapply")).toHaveCount(0);
  const type = panel.getByTestId("handover-entry-type");
  if (await type.isVisible().catch(() => false)) await type.selectOption("note");
  await panel.getByTestId("handover-entry-body").fill(`${MARK} perdavimo pastaba`);
  await panel.getByTestId("handover-entry-submit").click();
  await expect(panel.getByTestId("handover-passport-msg")).toBeVisible({ timeout: 30_000 });
  await page.goto(ops(projectA));
  await expect(inMain(page).getByTestId("handover-entries")).toContainText(MARK, { timeout: 30_000 });
  await ctx.close();
});

test("E-10 (3.12). a budget line gives the project a baseline, and is removed again", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await page.goto(ops(projectA));
  const panel = inMain(page).getByTestId("project-economics-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId("economics-preapply")).toHaveCount(0);
  await panel.getByTestId("economics-category").selectOption("materials");
  await panel.getByTestId("economics-amount").fill("100");
  await panel.getByTestId("economics-save").click();
  await expect(panel.getByTestId("economics-msg")).toBeVisible({ timeout: 30_000 });
  await page.goto(ops(projectA));
  await expect(inMain(page).getByTestId("economics-line").first(), "the line persists").toBeVisible({ timeout: 30_000 });
  await expect(inMain(page).getByTestId("economics-baseline")).toBeVisible();
  // The actual is the viewer-scoped ledger figure or says it is unknown — both
  // are honest; it must render.
  await expect(inMain(page).getByTestId("economics-actual")).toBeVisible();
  // Cleanup: every line on this synthetic project goes.
  for (let i = 0; i < 10 && (await inMain(page).getByTestId("economics-delete").count()) > 0; i++) {
    await inMain(page).getByTestId("economics-delete").first().click();
    await page.waitForTimeout(2_000);
    await page.goto(ops(projectA));
  }
  await expect(inMain(page).getByTestId("economics-line")).toHaveCount(0, { timeout: 30_000 });
  await ctx.close();
});

test("E-11 (3.3 / 2.23). a site of project A records the worker's hours, and the project board counts them", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);

  // The site, linked to project A (reused across runs).
  await page.goto("/lt/dashboard/projects#company-locations");
  const rowA = inMain(page).getByTestId("work-object-row").filter({ hasText: SITE_A });
  const form = inMain(page).getByTestId("work-object-add-form");
  await expect(form).toBeVisible({ timeout: 30_000 });
  if ((await rowA.count()) === 0) {
    await form.locator('input[name="name"]').fill(SITE_A);
    await form.locator('select[name="projectId"]').selectOption(projectA);
    await form.getByTestId("work-object-add-submit").click();
    await expect(inMain(page).getByTestId("work-object-row").filter({ hasText: SITE_A }).first()).toBeVisible({ timeout: 30_000 });
  }
  await expect(
    inMain(page).getByTestId("work-object-row").filter({ hasText: SITE_A }).first(),
    "the site names its project",
  ).toContainText(PROJECT_A);

  await page.goto(ops(projectA));
  const chip = inMain(page).getByTestId("ops-centre-hours-allocated");
  await expect(chip).toBeVisible({ timeout: 30_000 });
  const before = hoursIn(await chip.innerText());
  expect(Number.isFinite(before), "the board measured the organization's hours (not unavailable)").toBe(true);

  await page.goto("/lt/dashboard/hours");
  await inMain(page).getByTestId("hours-worker-select").selectOption(workerId);
  await inMain(page).getByTestId("hours-object-picker").locator('[data-testid^="hours-object-"]', { hasText: SITE_A }).first().click();
  await inMain(page).getByTestId("hours-input").fill("0.5");
  await inMain(page).getByTestId("hours-note").fill(`${MARK} projektas`);
  await inMain(page).getByTestId("hours-save").click();
  const saved = inMain(page).getByTestId("hours-saved");
  const error = inMain(page).getByTestId("hours-error");
  await expect(saved.or(error)).toBeVisible({ timeout: 30_000 });
  if (await error.isVisible()) throw new Error(`hours not saved: ${await error.innerText()}`);

  await page.goto(ops(projectA));
  await expect
    .poll(async () => hoursIn(await inMain(page).getByTestId("ops-centre-hours-allocated").innerText()), { timeout: 30_000 })
    .toBeCloseTo(before + 0.5, 2);
  await ctx.close();
});

test("E-12 (5.11 / 3.14). the assigned worker sees project A on their own project page and planner", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker");
  const res = await page.goto(`/lt/dashboard/projects/${projectA}`);
  expect(res?.status() ?? 0, "project page answered").toBeLessThan(500);
  await rendered(page, "worker project page");
  await expect(page.locator("body")).toContainText(PROJECT_A, { timeout: 30_000 });

  await page.goto("/lt/dashboard/planning?view=agenda");
  await rendered(page, "worker planner");
  await expect(
    page.locator(`[data-testid="planning-item-project:${projectA}"]`).first(),
    "the dated assignment is on the worker's agenda",
  ).toBeVisible({ timeout: 30_000 });
  await ctx.close();
});

test("E-12b (3.34). the owner reads project A's forecast beside the course; the assigned worker does not", async ({ browser }) => {
  {
    const { ctx, page } = await as(browser, "owner");
    await selectWorkspace(page, ALFA);
    const res = await page.goto(`/lt/dashboard/projects/${projectA}`);
    expect(res?.status() ?? 0, "project page answered").toBeLessThan(500);
    await rendered(page, "owner project page");
    // The existing direct assignment is a separate fact from crew supply.
    // Scope the check to this worker in the individual branch, not another
    // person on the same roster or the same person in a team.
    const direct = inMain(page).getByTestId("stadium-structure")
      .locator('summary:has([data-testid="stadium-individual"]) + ul > li')
      .filter({ has: page.locator(`a[href$="/dashboard/people/${workerId}"], a[href*="/dashboard/people/${workerId}?"]`) });
    const roster = direct.getByTestId("stadium-person-company");
    await expect(roster).toBeVisible({ timeout: 30_000 });
    await expect(roster).toContainText(ALFA);
    await expect(direct).toContainText(`Įmonės „${await roster.innerText()}“ sąraše`);
    await expect(direct.getByTestId("stadium-team-company")).toHaveCount(0);
    const panel = inMain(page).getByTestId("project-forecast");
    await expect(panel, "the forecast panel renders for the project's manager").toBeVisible({ timeout: 30_000 });
    const state = await panel.getAttribute("data-state");
    console.log(`[forecast] project A forecast state: ${state}`);
    // "unavailable" means the facts door or the authority read failed in
    // production — that is the failure this step exists to catch.
    expect(["ok", "insufficient_data", "not_applicable"], `forecast read in production (got ${state})`).toContain(state);
    await expect(panel.getByTestId("project-forecast-note"), "labelled a forecast, not a fact").toBeVisible();
    const history = panel.getByTestId("forecast-history");
    await expect(history).toHaveCount(0);
    await panel.getByTestId("forecast-history-link").click();
    await expect(history).toHaveAttribute("data-state", /^(saved|empty)$/, { timeout: 30_000 });
    if ((await history.getAttribute("data-state")) === "saved") {
      const latest = history.locator("details").first();
      await latest.locator("summary").click();
      await expect(latest.locator("time")).toBeVisible();
      await expect(latest.locator("p").first()).toBeVisible();
    }
    await panel.getByTestId("forecast-history-link").click();
    await expect(history).toHaveCount(0, { timeout: 30_000 });
    await ctx.close();
  }
  {
    // The STORED forecast (3.34 storage + recompute schedule): the page above
    // computes on read, so only the recompute pass writes project_forecasts.
    // A draft can show an on-read estimate without ever entering scheduled
    // recomputation. Check the owner-visible MCP payload and the same project's
    // scheduler state; a missing payload is not an explicit empty history.
    const proof = await readForecastProof(async () => {
      const res = await qaMcp(bearerOf("owner"), {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "project_forecast_get", arguments: { projectId: projectA } },
      });
      const reply = (await res.json()) as {
        result?: { structuredContent?: { ok?: boolean; data?: { projectId?: string; forecast?: unknown; latest?: (ForecastProofSnapshot["latest"] & { projectId: string }); cadence?: { mode?: string; enabled?: boolean } | null } } };
      };
      const out = reply.result?.structuredContent;
      expect(out?.ok, `the stored-forecast read answers (HTTP ${res.status})`).toBe(true);
      const data = out?.data;
      if (data?.latest) {
        expect(data.latest.projectId === projectA, "stored version belongs to project A").toBe(true);
      } else {
        expect(data?.projectId === projectA && data.forecast === null, "explicit empty result for project A").toBe(true);
      }
      // An unchanged reading keeps its version and advances the manager-readable recompute state.
      const stateRes = await qaApi(
        `/rest/v1/project_forecast_state?project_id=eq.${projectA}&select=last_version,last_computed_at`,
        bearerOf("owner"),
      );
      expect(stateRes.status, "the owner can read this project's recompute state").toBe(200);
      const states = (await stateRes.json()) as NonNullable<ForecastProofSnapshot["state"]>[];
      expect(states.length, "at most one recompute state for this project").toBeLessThanOrEqual(1);
      return {
        latest: data?.latest ?? null, state: states[0] ?? null,
        cadence: data?.cadence?.mode, cadenceEnabled: data?.cadence?.enabled,
      };
    });
    if (!proof) {
      console.log("[forecast] no stored version visible for project A; the on-read forecast does not prove a scheduled write");
      test.info().annotations.push({ type: "3.34", description: "stored forecast: none yet" });
    } else {
      const { latest, ageDays, cadence, schedule } = proof;
      console.log(`[forecast] stored v${latest.version} (${latest.mode}), recomputed ${ageDays.toFixed(1)} days ago; setting ${cadence} (${schedule}); timing not verified`);
      expect(["weekly", "daily", "hourly", "live"], "stored under a known cadence").toContain(latest.mode);
      test.info().annotations.push({ type: "3.34", description: `stored forecast v${latest.version}, ${latest.mode}; setting ${cadence} (${schedule}); timing not verified` });
    }
  }
  {
    const { ctx, page } = await as(browser, "worker");
    await page.goto(`/lt/dashboard/projects/${projectA}?forecastHistory=1`);
    await rendered(page, "worker project page");
    await expect(page.locator("body")).toContainText(PROJECT_A, { timeout: 30_000 });
    await expect(page.getByTestId("project-forecast"), "the forecast is the manager's, not the worker's").toHaveCount(0);
    await ctx.close();
  }
});

test("E-13 (3.13). the operations report downloads for the owner and for nobody else", async ({ browser }) => {
  const url = `/lt/dashboard/projects/${projectA}/operations/report`;
  {
    const { ctx, page } = await as(browser, "owner");
    await selectWorkspace(page, ALFA);
    await page.goto(ops(projectA));
    await expect(inMain(page).getByTestId("ops-csv-link")).toBeVisible({ timeout: 30_000 });
    const res = await ctx.request.get(url);
    expect(res.status(), "owner gets the report").toBe(200);
    expect(res.headers()["content-type"] ?? "").toMatch(/text\/csv/);
    expect(res.headers()["content-disposition"] ?? "").toMatch(/attachment; filename="operations-.+\.csv"/);
    const lines = (await res.text()).trimEnd().split("\r\n");
    expect(lines[0].startsWith("worker_name,"), "the header row").toBe(true);
    expect(lines.length, "at least the assigned worker's row").toBeGreaterThan(1);
    await ctx.close();
  }
  {
    // Another organization: the agency slot, which belongs to no Alfa
    // workspace. NOT the manager slot — qa.manager+multiw has been an active
    // MANAGER of Alfa since 2026-08-06 (multi-workspace cast), so its 200 was
    // a member reading its own organization (run 39968362991), not a leak.
    const { ctx } = await as(browser, "agency");
    const res = await ctx.request.get(url);
    expect([403, 404], `another organization is refused (got ${res.status()})`).toContain(res.status());
    await ctx.close();
  }
  {
    const ctx = await browser.newContext();
    const res = await ctx.request.get(url, { maxRedirects: 0 });
    expect([401, 302, 307], `an anonymous caller is refused (got ${res.status()})`).toContain(res.status());
    await ctx.close();
  }
});

/**
 * The run's own leftovers, through the owner's real controls: this run's stage
 * on project A, and the worker's assignments on both walk projects. Shared by
 * E-14 (which asserts it) and `afterAll` (which runs it when a red step
 * stopped the serial walk before E-14). Run 39968362991 stopped at E-13 and
 * left the worker on A and B; with three active projects every journal walk
 * of that worker is then asked "which project?" (`projectPromptFor` → ask),
 * which is how sectors-languages 40048799023 and journal-confirm 40069162731
 * went red on a question they did not answer.
 */
async function cleanUp(page: Page): Promise<void> {
  await selectWorkspace(page, ALFA);
  if (projectA) {
    // Every stage this walk ever left on project A (`QA-SYNTHETIC <run> etapas`
    // — this run's and any earlier run's whose cleanup did not finish), never
    // another walk's stage (`… plano ir fakto etapas` does not match).
    const walkStages = () => inMain(page).getByTestId("project-stage-row").filter({ hasText: WALK_STAGE });
    for (let i = 0; i < 12; i += 1) {
      await page.goto(ops(projectA));
      await expect(inMain(page).getByTestId("project-stages-panel")).toBeVisible({ timeout: 30_000 });
      if ((await walkStages().count()) === 0) break;
      await walkStages().first().getByTestId("project-stage-delete").click();
      // The delete's own answer, then the next fresh load (no fixed sleep). A
      // refused delete leaves the count unchanged and the final check says so.
      await expect(inMain(page).getByTestId("project-stages-msg")).toBeVisible({ timeout: 30_000 });
    }
    await expect(async () => {
      await page.goto(ops(projectA));
      await expect(walkStages(), "no stage of this walk is left on A").toHaveCount(0, { timeout: 10_000 });
    }).toPass({ timeout: 60_000, intervals: [1_000, 3_000, 5_000] });
  }

  for (const title of [PROJECT_B, PROJECT_A]) {
    await page.goto("/lt/dashboard/projects");
    const row = assignmentRow(page, title);
    if ((await row.count()) === 0) continue;
    await row.getByTestId("assignment-end").click();
    // The end action's own answer, in any of its shapes: the revalidated page
    // reads active assignments only, so a successful end usually REMOVES the
    // chip; before that re-render lands it is marked `data-ended="true"`; a
    // refusal says so in the row. Persistence is proven below on a fresh load.
    await expect(async () => {
      const gone = (await row.count()) === 0;
      const markedEnded = (await row.and(page.locator('[data-ended="true"]')).count()) > 0;
      const refused = (await row.getByTestId("assignment-end-failed").count()) > 0;
      expect(gone || markedEnded || refused, `the end of ${title === PROJECT_A ? "A" : "B"} answered`).toBe(true);
    }).toPass({ timeout: 30_000, intervals: [500, 1_000, 2_000] });
  }
  await onFreshProjectsPage(page, async () => {
    for (const title of [PROJECT_A, PROJECT_B]) {
      await expect(assignmentRow(page, title), `Vytas is no longer on ${title === PROJECT_A ? "A" : "B"}`).toHaveCount(0, {
        timeout: 10_000,
      });
    }
  });
}

let cleanedUp = false;

test("E-14. cleanup: the stage goes, the task stays closed, both assignments end", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await cleanUp(page);
  cleanedUp = true;
  await ctx.close();
});

// A red step stops a serial walk before E-14; the leftovers must still go
// (company-chain #2699 pattern). Own budget: the default 30 s hook timeout is
// less than one page round trip on a cold origin. Logged, never thrown over
// the result.
test.afterAll(async ({ browser }) => {
  if (cleanedUp || !ENABLED) return;
  test.setTimeout(180_000);
  const { ctx, page } = await as(browser, "owner");
  try {
    await cleanUp(page);
    console.info("[cleanup] stage and assignments: removed after a red step");
  } catch (e) {
    console.info(`[cleanup] stage and assignments: NOT removed (${(e as Error).message.split("\n")[0].slice(0, 160)})`);
  } finally {
    await ctx.close();
  }
});

// ── T (#2828): the Work page's action tiles. Read-only: real links, exactly
// ONE gold primary ("Naujas projektas"), no route twice, 1280 and 390.
test("T-1 (#2828). Alfa's Work page shows one primary action tile and its tools", async ({ browser }) => {
  await proveActionTiles(
    async (mobile) => {
      const ctx = await browser.newContext({
        storageState: state("owner"),
        locale: "lt-LT",
        ...(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } }),
      });
      return { page: await ctx.newPage(), close: () => ctx.close() };
    },
    "/lt/dashboard/projects",
    { primaries: 1, prepare: (page) => selectWorkspace(page, ALFA) },
  );
});
