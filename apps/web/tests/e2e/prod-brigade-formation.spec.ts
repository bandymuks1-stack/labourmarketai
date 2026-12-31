import type { Route } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { clickUntilVisible } from "./click-until-visible";
import { inviteCapGate } from "./invite-cap";
import { chooseWorkContextIfAsked } from "./worklog-context";
import { bearerOf, qaApi, subOf } from "./prod-qa-api";
import { closeOwnNeed, findOwnNeed, requestIdOf } from "./prod-need-close";
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "./prod-walk";
import { closeOpenSyntheticNeedsOrFail } from "./prod-synthetic-needs";
import { chooseDemandCountryIfEmpty } from "./demand-country";

/**
 * PRODUCTION BRIGADE FORMATION — owner programme 2026-10-12, P0 §3.
 *
 * Runs ONLY inside `.github/workflows/prod-qa-walk.yml` (PROD_QA_WALK=1) against
 * https://labourmarket.ai with sessions minted for the hard-coded synthetic
 * cast (`lib/testing/prod-qa-guard.ts`). No service-role call is made here: every
 * step is what a person does in the browser, and every assertion is what that
 * person sees.
 *
 * Cast (all `app_metadata.qa_synthetic`, organizations named QA-SYNTHETIC):
 *   owner    qa.owner+multiw   — owns "QA-SYNTHETIC Alfa"; creates the brigade
 *   worker   qa.worker+multiw  — employee of Alfa; invited, accepts (desktop)
 *   worker2  qa.worker+goal3   — employee of Alfa; invited, accepts (mobile)
 *   manager  qa.manager+multiw — owns "QA-SYNTHETIC Gama", NOT Alfa → must not see it
 *
 * The brigade is named "QA-SYNTHETIC Brigada <run>", so every metric and
 * monitor classifies it TEST, never REAL market data.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const TEAM = `QA-SYNTHETIC Brigada ${RUN}`;
const ALFA = "QA-SYNTHETIC Alfa";
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1" && ["owner", "worker", "worker2", "manager"].every((s) => existsSync(state(s)));

test.describe.configure({ mode: "serial", timeout: 180_000, retries: 0 });
const cap = inviteCapGate();
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");

async function as(browser: Browser, slot: string, mobile = false): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({
    storageState: state(slot),
    locale: "lt-LT",
    ...(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}),
  });
  // A returning browser (time zone + lm_tz cookie) comes from ./prod-walk.
  return { ctx, page: await ctx.newPage() };
}

const PEOPLE = "/lt/dashboard/company/people";

/** Make `orgName` the active workspace through the real header chip, standing
 *  on `path` — the page the step works on (every dashboard page carries the
 *  chip). The heavy people page is opened only by the steps that use it. */
async function selectWorkspace(page: Page, orgName: string, path: string = PEOPLE): Promise<void> {
  await page.goto(path);
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if ((await chip.innerText()).includes(orgName)) return;
  await chip.getByRole("button").first().click();
  const menu = page.getByTestId("workspace-chip-menu");
  await menu.locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first().click();
  await expect(chip).toContainText(orgName, { timeout: 30_000 });
  await page.goto(path);
}

const links: Record<string, string> = {};
let teamTestId = "";

/**
 * 0. DISBAND — the owner disbands earlier runs' synthetic brigades through the
 * panel's own two-step control (disband_team_v1, owner-approved 2026-10-15).
 *
 * Two reasons, both real: it exercises disbanding in production exactly as a
 * person does it, and it keeps this walk honest — create_team_v1 caps an owner
 * at 20 ACTIVE brigades, and every run of this walk forms one. A brigade that
 * still has open work answers "has open work" and is left alone; that answer
 * is itself a correct product outcome, not a failure.
 */
test("0. owner disbands earlier synthetic brigades, keeping their history", async ({ browser }) => {
  // Up to twenty disband answers, each followed by the panel's own refresh of
  // a heavy page.
  test.setTimeout(480_000);
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  // The people page is heavy (many reads); 30 s like every other step — the
  // 5 s default failed a run while another walk loaded production (run
  // 39475645864) though the panel rendered.
  await expect(page.getByTestId("team-brigades-panel")).toBeVisible({ timeout: 30_000 });
  const leftovers = page
    .locator('[data-testid^="team-brigade-"]', { hasText: "QA-SYNTHETIC Brigada" })
    .filter({ has: page.locator('[data-testid^="team-disband-"]') });
  let disbanded = 0;
  let refused = 0;
  const tried = new Set<string>();
  // A brigade with an accepted offer on a need its buyer closed is refused as
  // open work (run 39573517480: the first six cards were all such brigades
  // while eight others could be disbanded, so the owner stayed at the 20-team
  // cap). Walk the whole list, and stop once three slots are free.
  for (let i = 0; i < 20 && disbanded < 3; i += 1) {
    const cards = await leftovers.all();
    let teamId = "";
    for (const c of cards) {
      const id = (await c.getAttribute("data-testid")) ?? "";
      if (!tried.has(id)) {
        teamId = id.replace("team-brigade-", "");
        tried.add(id);
        break;
      }
    }
    if (!teamId) break;
    // Addressed by its id, not by its place in a list the panel re-renders.
    const card = page.getByRole("main").getByTestId(`team-brigade-${teamId}`);
    await card.getByTestId(`team-disband-${teamId}`).click();
    await expect(card.getByTestId(`team-disband-explain-${teamId}`)).toBeVisible();
    await card.getByTestId(`team-disband-confirm-${teamId}`).click();
    const msg = page.getByTestId("team-brigades-msg");
    await expect(msg).toBeVisible({ timeout: 30_000 });
    const text = await msg.innerText();
    if (/išformuota\. Jos istorija|was disbanded\. Its history/i.test(text)) {
      disbanded += 1;
      // The panel refreshes itself after the answer (router.refresh): the
      // disbanded brigade leaves the ACTIVE list without a reload. This
      // replaces a full page reload per disband (one heavy render each,
      // prod-qa run 39795574869) and checks more: the list really updates.
      await expect(card, "a disbanded brigade leaves the active list").toHaveCount(0, { timeout: 30_000 });
    } else if (/atvirų darbų|still has open work/i.test(text)) refused += 1;
    else throw new Error(`unexpected disband answer: ${text}`);
    await expect(page.getByTestId("team-brigades-panel")).toBeVisible();
  }
  // History is kept: every disbanded brigade is listed as such — after a
  // reload, so the history is the server's, not the panel's memory.
  if (disbanded > 0) {
    await page.reload();
    await expect(page.getByTestId("team-brigades-panel")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("team-brigades-disbanded")).toBeVisible({ timeout: 30_000 });
  }
  console.info(`disband step: disbanded=${disbanded} refused_open_work=${refused}`);
  await ctx.close();
});

test("1-2. owner creates the brigade in Alfa", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await expect(page.getByTestId("team-brigades-panel")).toBeVisible();
  await page.getByTestId("team-create-name").fill(TEAM);
  await page.getByTestId("team-create-submit").click();
  const card = page.locator('[data-testid^="team-brigade-"]', { hasText: TEAM });
  // The created brigade must appear WITHOUT a reload. If it does not, reload
  // once to tell "the list did not refresh" (a UI defect, reported) from "the
  // brigade is not listed at all" (the step fails).
  const shownInPlace = await expect(card)
    .toBeVisible({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  if (!shownInPlace) {
    await page.reload();
    const shownAfterReload = await expect(card)
      .toBeVisible({ timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    console.info(`1-2 diagnostics: brigade shown in place=false, after reload=${shownAfterReload}`);
    // A brigade that appears only after a reload is still a defect: the step
    // FAILS, with the diagnostic saying which of the two it was.
    throw new Error(
      shownAfterReload
        ? "the created brigade appears only after a reload (the panel does not refresh)"
        : "the created brigade is not listed even after a reload",
    );
  }
  await expect(card).toBeVisible({ timeout: 5_000 });
  teamTestId = (await card.getAttribute("data-testid"))!;
  await ctx.close();
});

// Synthetic display names (profiles of the allowlisted cast) and the address
// each one accepts with — typed only if the product asks for it.
for (const [slot, who, email] of [
  ["worker", /Vytas Darbininkas/, "qa.worker+multiw@labourmarket.ai"],
  ["worker2", /QA-SYNTHETIC Worker/, "qa.worker+goal3@labourmarket.ai"],
] as const) {
  test(`3-4. owner invites ${slot} and gets a working link (e-mail is off)`, async ({ browser }) => {
    const { ctx, page } = await as(browser, "owner");
    await selectWorkspace(page, ALFA);
    const card = page.getByTestId(teamTestId);
    const teamId = teamTestId.replace("team-brigade-", "");
    const select = page.locator(`[id="team-add-${teamId}"]`);
    await select.waitFor({ state: "attached", timeout: 30_000 }).catch(() => undefined);
    if (!(await select.count())) {
      throw new Error(`no addable-member picker on the brigade card; card ends: ${(await card.innerText()).slice(-700)}`);
    }
    const options = await select.locator("option").allInnerTexts();
    const pick = options.find((o) => who.test(o));
    expect(pick, `addable list offers ${slot}: ${options.join(" | ")}`).toBeTruthy();
    await select.selectOption({ label: pick! });
    await page.getByTestId(`team-invite-member-${teamId}`).click();
    // The owner may not be able to read the worker's address (profiles are
    // own-row only); the product then asks for it and the owner types it.
    const typed = page.getByTestId(`team-invite-email-${teamId}`);
    const asked = await Promise.race([
      typed.waitFor({ state: "visible", timeout: 20_000 }).then(() => true),
      page.getByTestId("team-invite-link").waitFor({ state: "visible", timeout: 20_000 }).then(() => false),
    ]).catch(() => false);
    if (asked) {
      await typed.fill(email);
      await page.getByTestId(`team-invite-member-${teamId}`).click();
    }
    const box = page.getByTestId("team-invite-link");
    if (!(await box.waitFor({ state: "visible", timeout: 20_000 }).then(() => true).catch(() => false))) {
      const msg = await page.getByTestId("team-brigades-msg").innerText().catch(() => "(no message)");
      await ctx.close();
      cap.check(msg);
      throw new Error(`no invite link; the product said: ${msg}`);
    }
    const url = (await box.locator("code").innerText()).trim();
    expect(url).toMatch(/^https:\/\/labourmarket\.ai\/[a-z]{2}\/invite\//);
    links[slot] = url;
    await ctx.close();
  });
}

test("5-7. each worker opens the link, accepts, and is in the brigade (desktop + mobile)", async ({ browser }) => {
  for (const [slot, mobile] of [
    ["worker", false],
    ["worker2", true],
  ] as const) {
    const { ctx, page } = await as(browser, slot, mobile);
    await page.goto(links[slot]!);
    await expect(page.getByTestId("invite-page")).toBeVisible();
    await expect(page.getByTestId("invite-org")).toContainText("QA-SYNTHETIC Brigada");
    await page.getByTestId("invite-accept").click();
    // Accepting lands the person in their workspace with a notice.
    await page.waitForURL((u) => !u.pathname.includes("/invite/"), { timeout: 30_000 });
    console.info(`[brigade] ${slot} landed on ${new URL(page.url()).pathname}${new URL(page.url()).search}`);
    // Re-opening the same link is now closed, not a second membership.
    await page.goto(links[slot]!);
    await expect(page.getByTestId("invite-accepted-by-you").or(page.getByTestId("invite-closed"))).toBeVisible();
    await ctx.close();
  }
});

test("8-9. the owner sees both members, joined by their own acceptance", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  const card = page.getByTestId(teamTestId);
  await expect(card).toContainText(/2/);
  await expect(card.locator("li .text-state-success")).toHaveCount(2);
  await ctx.close();
});

test("org isolation: the owner of another company does not see Alfa's brigade", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  await page.goto("/lt/dashboard/company/people");
  await expect(page.locator("body")).not.toContainText(TEAM);
  await ctx.close();
});

test("14. persistence: a brand-new owner session still shows the brigade with both members", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  // A brand-new session renders the heavy people page cold: 30 s like every
  // other step (run 39582274844 failed at the 5 s default though step 8-9 of
  // the same run had shown the brigade with both members).
  await expect(page.getByTestId(teamTestId)).toContainText(TEAM, { timeout: 30_000 });
  await expect(page.getByTestId(teamTestId).locator("li .text-state-success")).toHaveCount(2, { timeout: 30_000 });
  await ctx.close();
});

// ── §3b THE PROJECT SQUARE: the brigade moves between two of Alfa's projects ──
//
// WRK-6 / PR #4149: one atomic move (move_team_assignment_v1). The brigade is
// THIS run's synthetic brigade. A is reserved for this walk: the product
// reopens an ended (project, worker) pair rather than inserting another row.
// Use a dedicated reusable target too: other walks' rosters must not skew
// the two headcounts. Only this run's team rows and roster pair are used.
// Missing production RPC = NOT VERIFIED, never a pass.
const SQUARE_FROM = "QA-SYNTHETIC perkėlimo patikra A";
const SQUARE_TO = "QA-SYNTHETIC perkėlimo patikra B";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The cleanup's bounded identity, fixed by step 14b BEFORE its first write:
 *  this run's brigade, Alfa's project A and B ids and the run marker, recorded
 *  only after a read proved the brigade had no row at all on A or B. Every row
 *  of that brigade on those two projects is therefore this run's own, even when
 *  the UI never returned A's id. The moved row on B is still traced from A's
 *  own `replaced_by_id`, never searched by name. */
const square: { armed: boolean; run: string; teamId: string; fromId: string; toId: string; sources: Set<string> } = {
  armed: false,
  run: RUN,
  teamId: "",
  fromId: "",
  toId: "",
  sources: new Set<string>(),
};

/** The ONE synthetic Alfa this owner owns, by id (names can repeat). */
async function alfaOrganizationId(token: string): Promise<string> {
  const who = await qaApi("/auth/v1/user", token);
  expect(who.ok, "the owner session answered").toBe(true);
  const identity = (await who.json()) as { id: string; app_metadata?: { qa_synthetic?: boolean } };
  expect(identity.app_metadata?.qa_synthetic, "the owner is the synthetic owner").toBe(true);
  const res = await qaApi(
    ("/rest/v1/organizations?select=id,display_name,legal_name&owner_profile_id=eq." + identity.id) as Parameters<typeof qaApi>[0],
    token,
  );
  expect(res.ok, "own organizations answered").toBe(true);
  const own = ((await res.json()) as { id: string; display_name: string | null; legal_name: string | null }[]).filter((o) =>
    (o.display_name ?? o.legal_name ?? "").startsWith(ALFA),
  );
  expect(own, "exactly one synthetic Alfa owned by this owner").toHaveLength(1);
  expect(own[0]!.id).toMatch(UUID_RE);
  return own[0]!.id;
}

/** Alfa's own project of this exact title (one, or none yet). */
async function alfaProject(alfaId: string, title: string): Promise<{ id: string; status: string } | null> {
  const res = await qaApi(
    `/rest/v1/projects?select=id,status,organization_id&organization_id=eq.${alfaId}&title=eq.${encodeURIComponent(title)}&order=created_at.asc`,
    bearerOf("owner"),
  );
  expect(res.status, "own projects answered").toBe(200);
  const rows = (await res.json()) as { id: string; status: string; organization_id: string }[];
  expect(rows.length, `at most one Alfa project titled ${title}`).toBeLessThanOrEqual(1);
  if (rows[0]) expect(rows[0].organization_id, "the project is Alfa's").toBe(alfaId);
  return rows[0] ?? null;
}

type SquareRow = {
  id: string;
  team_org_id: string;
  project_id: string;
  ended_at: string | null;
  end_reason: string | null;
  replaced_by_id: string | null;
  move_request_id: string | null;
};

const SQUARE_COLUMNS = "id,team_org_id,project_id,ended_at,end_reason,replaced_by_id,move_request_id";

async function teamRows(teamId: string, projectIds: readonly string[], slot = "owner"): Promise<SquareRow[]> {
  const res = await qaApi(
    `/rest/v1/team_assignments?select=${SQUARE_COLUMNS}&team_org_id=eq.${teamId}&project_id=in.(${projectIds.join(",")})&order=assigned_at.asc`,
    bearerOf(slot),
  );
  expect(res.status, "the brigade's team assignments answered").toBe(200);
  return (await res.json()) as SquareRow[];
}

async function rowsById(ids: readonly string[]): Promise<SquareRow[]> {
  if (ids.length === 0) return [];
  const res = await qaApi(`/rest/v1/team_assignments?select=${SQUARE_COLUMNS}&id=in.(${ids.join(",")})`, bearerOf("owner"));
  if (res.status !== 200) throw new Error(`team assignments read answered ${res.status}`);
  return (await res.json()) as SquareRow[];
}

/** Make the organization with this id the active workspace, by its id. */
async function useWorkspaceId(page: Page, orgId: string, path: string): Promise<void> {
  await page.goto(path);
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await chip.getByRole("button").first().click();
  const option = page.getByTestId(`workspace-option-${orgId}`);
  await expect(option, "Alfa is offered by its id").toBeVisible({ timeout: 30_000 });
  if ((await option.getAttribute("aria-current")) === "true") await page.keyboard.press("Escape");
  else {
    await option.click();
    await page.goto(path);
    await chip.getByRole("button").first().click();
    await expect(page.getByTestId(`workspace-option-${orgId}`), "Alfa is the active workspace").toHaveAttribute("aria-current", "true", {
      timeout: 30_000,
    });
    await page.keyboard.press("Escape");
  }
}

/** The project block of the assignments panel for this project id. */
const projectBlock = (page: Page, projectId: string) =>
  page.locator(`[data-testid="project-assignments"][data-project-id="${projectId}"]`);

const squareColumn = (page: Page, projectId: string) =>
  page.getByTestId("project-square-column").and(page.locator(`[data-project-id="${projectId}"]`));

const squareTeamCard = (page: Page, projectId: string, teamId: string) =>
  squareColumn(page, projectId).locator(`[data-testid="project-square-card"][data-team-id="${teamId}"]`);

test("14b. the owner moves the brigade from project A to B on the square; both projects and the history hold after a reload", async ({ browser }) => {
  test.setTimeout(300_000);
  expect(teamTestId, "step 1-2 created this run's brigade").not.toBe("");
  const teamId = teamTestId.replace("team-brigade-", "");
  expect(teamId, "this run's brigade id").toMatch(UUID_RE);
  const token = bearerOf("owner");

  // Is the RPC in production? An empty call is refused by its input check
  // before anything is read or written; a missing function answers 404.
  const probe = await qaApi("/rest/v1/rpc/move_team_assignment_v1", token, {
    method: "POST",
    body: { p_source_assignment_id: null, p_target_project_id: null, p_request_id: null, p_expected_member_ids: null },
  });
  const probeBody = (await probe.json().catch(() => ({}))) as { code?: string; message?: string };
  if (probe.status === 404 || probeBody.code === "PGRST202" || probeBody.code === "42883") {
    test.info().annotations.push({ type: "NOT VERIFIED", description: "move_team_assignment_v1 is not applied in production" });
    test.skip(true, "NOT VERIFIED: move_team_assignment_v1 is not applied in production; the team move was not walked");
  }
  expect(probeBody.message, "the move RPC refuses an empty call by its input check").toBe("move_input_required");

  const alfaId = await alfaOrganizationId(token);
  const { ctx, page } = await as(browser, "owner");
  try {
    await useWorkspaceId(page, alfaId, "/lt/dashboard/projects");
    // The two reusable synthetic projects of Alfa, created through the project form only when missing.
    for (const title of [SQUARE_FROM, SQUARE_TO]) {
      if (await alfaProject(alfaId, title)) continue;
      await page.goto("/lt/dashboard/company/projects/new");
      await page.getByRole("main").getByTestId("project-name-input").fill(title);
      await page.getByRole("main").getByTestId("project-country-select").selectOption("SE");
      await page.getByRole("main").getByTestId("project-create-submit").click();
      const ok = page.getByRole("main").getByTestId("project-context-created");
      const err = page.getByRole("main").getByTestId("project-create-error");
      await expect(ok.or(err)).toBeVisible({ timeout: 30_000 });
      if (await err.isVisible()) throw new Error(`project not created: ${await err.getAttribute("data-code")}`);
    }
    const from = await alfaProject(alfaId, SQUARE_FROM);
    const to = await alfaProject(alfaId, SQUARE_TO);
    expect(from?.id, "Alfa's project A exists").toMatch(UUID_RE);
    expect(to?.id, "Alfa's project B exists").toMatch(UUID_RE);
    if (!from || !to) throw new Error("the walk projects are missing");
    if (from.status === "completed" || to.status === "completed") {
      test.info().annotations.push({ type: "NOT VERIFIED", description: "a walk project is completed" });
      test.skip(true, "NOT VERIFIED: a QA-SYNTHETIC walk project is completed; the team move was not walked");
    }

    // Before the first write: this run's brigade has no row at all on A or B.
    // Only then is the cleanup armed with that bounded identity.
    const before = await teamRows(teamId, [from.id, to.id]);
    expect(before, "this run's brigade has no team assignment on A or B before the walk").toHaveLength(0);
    square.teamId = teamId;
    square.fromId = from.id;
    square.toId = to.id;
    square.armed = true;
    console.info(`[square] armed run ${square.run}: team ${teamId.slice(0, 8)}, A ${from.id.slice(0, 8)}, B ${to.id.slice(0, 8)}`);

    const sourceId = await assignBrigade(page, from, teamId);
    const { panel, confirm } = await previewMove(page, from, to, teamId, sourceId);
    await confirm.click();
    const done = page.getByTestId("project-square-outcome").locator(".text-state-success");
    const refused = panel.getByTestId("project-square-refusal");
    await expect(done.or(refused)).toBeVisible({ timeout: 30_000 });
    if (await refused.isVisible()) throw new Error(`the square refused the move: ${(await refused.innerText()).slice(0, 200)}`);

    // After a reload: the brigade is on B and no longer on A.
    await page.reload();
    await expect(squareTeamCard(page, to.id, teamId), "on B after a reload").toHaveCount(1, { timeout: 30_000 });
    await expect(squareTeamCard(page, from.id, teamId), "not on A after a reload").toHaveCount(0);

    // The history holds: A's row is ended as moved, linked to the B row and to one request.
    const [source] = await rowsById([sourceId]);
    expect(source?.team_org_id).toBe(teamId);
    expect(source?.ended_at, "A's row is kept, ended").not.toBeNull();
    expect(source?.end_reason).toBe("moved");
    expect(source?.replaced_by_id, "A's row points at the B row").toMatch(UUID_RE);
    expect(source?.move_request_id, "A's row carries the move's request").toMatch(UUID_RE);
    const [target] = await rowsById([source!.replaced_by_id!]);
    expect(target, "the B row A points at").toBeTruthy();
    expect(target!.team_org_id, "the B row is this brigade's").toBe(teamId);
    expect(target!.project_id, "the B row is on B").toBe(to.id);
    expect(target!.ended_at, "the B row is active").toBeNull();
    const rows = await teamRows(teamId, [from.id, to.id]);
    expect(rows.filter((r) => r.ended_at === null && r.project_id === from.id), "nothing of the brigade left active on A").toHaveLength(0);

    // Cleanup through the product: the B row this step made (by its id) is ended.
    await page.goto("/lt/dashboard/projects");
    await endMovedBrigade(page, to.id, target!.id);
    console.info("[square] brigade moved A → B, history kept, B row ended");
  } finally {
    await ctx.close();
  }
});

async function assignBrigade(page: Page, from: { id: string }, teamId: string) {
  // A: this run's brigade, by its id, is assigned to project A through the project's own team control.
  await page.goto("/lt/dashboard/projects");
  const blockA = projectBlock(page, from.id);
  await expect(blockA, "A's block, by its project id").toHaveCount(1, { timeout: 30_000 });
  await expect(blockA.getByTestId("project-team-select")).toBeVisible({ timeout: 30_000 });
  await blockA.getByTestId("project-team-select").selectOption({ value: teamId });
  await blockA.getByTestId("project-team-submit").click();
  await expect(blockA.locator(`[data-testid="project-team-row"][data-team-id="${teamId}"]`)).toHaveCount(1, { timeout: 30_000 });
  const onA = (await teamRows(teamId, [from.id])).filter((r) => r.ended_at === null);
  expect(onA, "one active row of this run's brigade on A").toHaveLength(1);
  const sourceId = onA[0]!.id;
  square.sources.add(sourceId);
  return sourceId;
}

async function previewMove(page: Page, from: { id: string }, to: { id: string }, teamId: string, sourceId: string) {
  // The square: the brigade's card on A (its team id and its row id) → Move → B (by id) → preview → Move.
  await page.goto("/lt/dashboard/projects");
  const card = squareTeamCard(page, from.id, teamId);
  await expect(card, "the brigade is a card in A's column").toHaveCount(1, { timeout: 30_000 });
  await expect(card).toHaveAttribute("data-assignment-id", sourceId);
  const menu = card.getByTestId("project-square-menu");
  await clickUntilVisible(card.getByTestId("project-square-move"), menu, { what: "the square Move menu" });
  await menu.locator(`[data-testid="project-square-target"][data-project-id="${to.id}"]`).click();
  const panel = squareColumn(page, to.id).getByTestId("project-square-what-if");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  const confirm = panel.getByTestId("project-square-confirm");
  await expect(confirm, "the preview of this brigade's move is ready").toBeEnabled({ timeout: 30_000 });
  return { panel, confirm };
}

/** Both members must be the two synthetic employees invited by this run. */
async function memberWorkerId(assignmentId: string): Promise<string> {
  const members = await qaApi("/rest/v1/rpc/list_team_assignment_members_v1", bearerOf("owner"), {
    method: "POST",
    body: { p_assignment_ids: [assignmentId] },
  });
  expect(members.ok, "the owner can see the assigned members").toBe(true);
  const rows = (await members.json()) as { assignment_id: string; profile_id: string; worker_id: string | null }[];
  const other = subOf(bearerOf("worker"));
  const retained = subOf(bearerOf("worker2"));
  expect(rows.length === 2 && other !== retained && rows.every((r) => r.assignment_id === assignmentId)).toBe(true);
  expect(rows.some((r) => r.profile_id === other)).toBe(true);
  const id = rows.find((r) => r.profile_id === retained)?.worker_id;
  if (!id || !UUID_RE.test(id)) throw new Error("the second synthetic member has no worker row");
  return id;
}

// Ending the last project placement can also close a placement-opened
// collaboration. Check the worker's own active contexts before both writes.
async function employeeContext(organizationId: string) {
  const token = bearerOf("worker2");
  const res = await qaApi(
    `/rest/v1/engagement_contexts?select=id,relationship_slug&profile_id=eq.${subOf(token)}&organization_id=eq.${organizationId}&status=eq.active`,
    token,
  );
  expect(res.ok, "the synthetic worker can check their employment").toBe(true);
  const rows = (await res.json()) as { id: string; relationship_slug: string }[];
  const employees = rows.filter((r) => r.relationship_slug === "employee");
  if (employees.length !== 1 || !UUID_RE.test(employees[0]!.id) || rows.some((r) => r.relationship_slug === "collaborator")) {
    throw new Error("the synthetic employee or a separate collaboration needs owner review, placement left untouched");
  }
  return employees[0]!.id;
}

async function directRow(projectId: string, workerId: string) {
  const res = await qaApi(
    `/rest/v1/project_worker_assignments?select=id,status,assigned_at,ended_at&project_id=eq.${projectId}&worker_id=eq.${workerId}`,
    bearerOf("owner"),
  );
  expect(res.ok, "the direct placement can be checked").toBe(true);
  const rows = (await res.json()) as { id: string; status: string; assigned_at: string; ended_at: string | null }[];
  expect(rows.length).toBeLessThanOrEqual(1);
  return rows.at(0);
}

async function endMovedBrigade(page: Page, toId: string, assignmentId: string) {
  const rowB = projectBlock(page, toId).locator(`[data-testid="project-team-row"][data-assignment-id="${assignmentId}"]`);
  await expect(rowB).toHaveCount(1, { timeout: 30_000 });
  await rowB.getByTestId("project-team-end").click();
  await expect(rowB, "the brigade's B row ended").toHaveCount(0, { timeout: 30_000 });
}

// Hold just the two confirmations for this source until both tabs have sent
// them. Forward each ONCE to the real server, then discard both answers.
// No response is fabricated. Only a retry from the winning preview may win.
async function loseFirstAnswers(tabs: Page[], sourceId: string, toId: string) {
  const held = new Map<Page, { route: Route; requestId: string }>();
  const retries = new Set<Page>();
  let phase: "capture" | "discard" | "retry" = "capture";
  let unexpected = false;
  const intercept = async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
    const body = req.postData() ?? "";
    // The preview also reads this assignment. Only a move has fromAssignmentId.
    if (!body.includes('"fromAssignmentId"')) return route.fallback();
    const tab = req.frame().page();
    const id = /"requestId"\s*:\s*"([0-9a-f-]+)"/.exec(body)?.[1];
    if (id && UUID_RE.test(id) && body.includes(sourceId) && body.includes(toId)) {
      if (phase === "capture" && !held.has(tab)) {
        held.set(tab, { route, requestId: id });
        return;
      }
      if (phase === "retry" && held.get(tab)?.requestId === id && !retries.has(tab)) {
        retries.add(tab);
        return route.continue();
      }
    }
    unexpected = true;
    await route.abort("failed");
  };
  for (const tab of tabs) await tab.route(tab.url(), intercept);
  try {
    await Promise.all(tabs.map((tab) => tab.getByTestId("project-square-confirm").click()));
    await expect.poll(() => held.size, { timeout: 15_000 }).toBe(2);
    const moves = [...held.values()];
    expect(new Set(moves.map((m) => m.requestId)).size, "each tab has its own request").toBe(2);
    expect(unexpected).toBe(false);
    const answers = await Promise.allSettled(moves.map(({ route }) => route.fetch({ maxRedirects: 0, maxRetries: 0 })));
    expect(answers.every((r) => r.status === "fulfilled" && r.value.ok()), "both server actions answered before the loss").toBe(true);
  } finally {
    // Removing the handler while the originals are paused can send them again.
    // Abort both even on a partial capture. The enclosing context owns the routes.
    phase = "discard";
    const aborted = await Promise.allSettled([...held.values()].map(({ route }) => route.abort("failed")));
    expect(aborted.every((r) => r.status === "fulfilled"), "every intercepted original was discarded").toBe(true);
  }
  for (const tab of tabs) {
    await expect(tab.getByTestId("project-square-refusal")).toHaveText("Dabar nepavyko perskaityti. Bandykite dar kartą.", { timeout: 30_000 });
    await expect(tab.getByTestId("project-square-confirm")).toBeEnabled();
  }
  phase = "retry";
  return (committedRequestId: string, results: readonly string[]) => {
    expect(unexpected, "no extra move was sent").toBe(false);
    const expected = tabs.map((tab) => held.get(tab)?.requestId === committedRequestId ? "replayed" : "stale");
    expect(results, "only the tab that committed the move may report success").toEqual(expected);
    expect(retries.size, "both tabs retried exactly once with the same request IDs").toBe(2);
  };
}

test("14c. racing tabs, a lost move answer and a member who also holds a direct placement", async ({ browser }) => {
  test.skip(!square.armed, "NOT VERIFIED: the preceding move was unavailable");
  const { teamId, fromId, toId } = square;
  const from = { id: fromId };
  const to = { id: toId };
  const token = bearerOf("owner");
  const alfa = await alfaOrganizationId(token);
  const history = await teamRows(teamId, [fromId, toId]);
  expect(history.length === 2 && history.every((r) => r.ended_at !== null), "the first move is closed").toBe(true);
  expect((await alfaProject(alfa, SQUARE_FROM))?.id === fromId && (await alfaProject(alfa, SQUARE_TO))?.id === toId).toBe(true);
  const { ctx, page } = await as(browser, "owner");
  try {
    await useWorkspaceId(page, alfa, "/lt/dashboard/projects");
    const sourceId = await assignBrigade(page, from, teamId);
    const workerId = await memberWorkerId(sourceId);
    const profileId = subOf(bearerOf("worker2"));
    const readDirect = () => directRow(fromId, workerId);
    const before = await readDirect();
    expect(!before || (before.status === "ended" && !!before.ended_at), "reserved QA placement already active: owner must verify it before retry, left untouched").toBe(true);
    await page.goto("/lt/dashboard/projects");
    const form = page.getByRole("main").getByTestId("project-assign");
    await form.getByTestId("assign-project-select").selectOption(fromId);
    await expect(form.getByTestId("assign-roster-group").locator(`option[value="${profileId}"]`)).toHaveCount(1);
    await form.getByTestId("assign-worker-select").selectOption(profileId);
    const employee = await employeeContext(alfa);
    // This reusable source and roster pair is exclusive to the serial walk.
    // Arm the bounded cleanup before the click, even if its answer is lost.
    let placed: Awaited<ReturnType<typeof directRow>>;
    try {
      await form.getByTestId("assign-worker-submit").click();
      await expect(form.getByTestId("assign-worker-done")).toBeVisible({ timeout: 30_000 });
      placed = await readDirect();
      expect(placed?.status === "active" && placed.ended_at === null).toBe(true);

      const tabs = [page, await ctx.newPage()];
      const previews = await Promise.all(tabs.map((tab) => previewMove(tab, from, to, teamId, sourceId)));
      for (const { panel } of previews) {
        await expect(panel.getByTestId("move-simulation-row")).toHaveCount(2);
        await expect(panel.getByTestId("move-simulation-from")).toContainText("Žmonių prieš: 2, po: 1");
        await expect(panel.getByTestId("move-simulation-to")).toContainText("Žmonių prieš: 0, po: 2");
        // The team-only member may have a separate "Dirba per komandą" link.
        await expect(panel.getByText(`Lieka projekte „${SQUARE_FROM}“ per komandą`, { exact: true })).toHaveCount(0);
      }
      const readTeam = () => teamRows(teamId, [fromId, toId]);
      const previewRows = await readTeam();
      expect(previewRows.length === 3 && previewRows.some((r) => r.id === sourceId && !r.ended_at)).toBe(true);
      const checkRetries = await loseFirstAnswers(tabs, sourceId, toId);
      const committed = await readTeam();
      const source = committed.find((r) => r.id === sourceId);
      const active = committed.filter((r) => r.ended_at === null);
      expect(committed.length === 4 && active.length === 1 && active[0]!.project_id === toId).toBe(true);
      expect(source?.end_reason === "moved" && source.replaced_by_id === active[0]!.id && UUID_RE.test(source.move_request_id ?? "")).toBe(true);
      expect(committed.slice(0, 2)).toEqual(history);
      expect((await memberWorkerId(active[0]!.id)) === workerId).toBe(true);

      const results = await Promise.all(tabs.map(async (tab, i) => {
        const { panel, confirm } = previews[i]!;
        await confirm.click();
        const done = tab.getByTestId("project-square-outcome").locator(".text-state-success");
        const changed = panel.getByTestId("project-square-notice");
        await expect(done.or(changed)).toBeVisible({ timeout: 30_000 });
        if (await done.isVisible()) return "replayed";
        await expect(changed).toHaveText("Projektas ar jo žmonės pasikeitė. Pasirinkite iš naujo.");
        await expect(confirm).toBeDisabled();
        return "stale";
      }));
      checkRetries(source!.move_request_id!, results);
      expect(results.sort()).toEqual(["replayed", "stale"]);
      expect(await readTeam(), "neither retry changes the rows or the move request").toEqual(committed);
      await page.reload();
      await expect(squareTeamCard(page, toId, teamId)).toHaveAttribute("data-assignment-id", active[0]!.id, { timeout: 30_000 });
      await expect(squareTeamCard(page, fromId, teamId)).toHaveCount(0);
      await expect(squareColumn(page, fromId).getByTestId("project-square-headcount")).toHaveText(/^1\s/);
      await expect(squareColumn(page, toId).getByTestId("project-square-headcount")).toHaveText(/^2\s/);
      await expect(squareColumn(page, fromId).locator(`[data-move-key="p:${fromId}:${profileId}"]`)).toBeVisible();
      expect(await readDirect(), "the very same direct placement stays active").toEqual(placed);
      await endMovedBrigade(page, toId, active[0]!.id);
      console.info("[square] concurrent confirmations, lost answers, safe retries and retained direct placement verified");
    } finally {
      const current = await readDirect();
      if (current?.status === "active") {
        if (placed && (current.id !== placed.id || current.assigned_at !== placed.assigned_at)) {
          throw new Error("the direct placement changed outside this walk, left untouched");
        }
        expect((await employeeContext(alfa)) === employee, "same employment, no collaboration at risk").toBe(true);
        const end = await qaApi("/rest/v1/rpc/end_worker_project_assignment", token, {
          method: "POST",
          body: { p_project_id: fromId, p_worker_profile_id: profileId },
        });
        expect(end.ok, "the owner ended only the walk's direct placement").toBe(true);
        const ended = await readDirect();
        expect(ended?.id === current.id && ended.status === "ended" && !!ended.ended_at).toBe(true);
        expect((await employeeContext(alfa)) === employee, "the original employment is still active").toBe(true);
      }
    }
  } finally {
    await ctx.close();
  }
});

/**
 * Whatever steps 14b and 14c reached, bounded by the identity it fixed before its first
 * write (this run's brigade, Alfa's A and B, none of its rows there before).
 * 1. End this brigade's still-active rows on A (known ids and whatever the
 *    bounded read finds, even when the UI never returned A's id).
 * 2. Re-read A: end(A) may have waited for a running move and answered
 *    already_ended, so B may exist. Trace B from A's own `replaced_by_id`
 *    and end it only if it is this brigade's row on B.
 * 3. Read both projects again: nothing of this brigade may stay active.
 * Nothing of any other team or project is read for writing or written; any
 * error fails the run.
 */
test.afterAll(async () => {
  if (!ENABLED || !square.armed) return;
  const token = bearerOf("owner");
  const { teamId, fromId, toId } = square;
  const failures: string[] = [];
  const end = async (row: SquareRow): Promise<void> => {
    if (row.team_org_id !== teamId || (row.project_id !== fromId && row.project_id !== toId)) {
      failures.push(`${row.id}: not this run's row, left untouched`);
      return;
    }
    const res = await qaApi("/rest/v1/rpc/end_team_assignment_v1", token, {
      method: "POST",
      body: { p_assignment_id: row.id, p_reason: `QA-SYNTHETIC ${square.run} square walk cleanup` },
    });
    const text = (await res.text()).slice(0, 120);
    console.info(`[square] cleanup ${row.id.slice(0, 8)}: ${res.status} ${text.slice(0, 40)}`);
    if (!res.ok || !/^"(ended|already_ended)"$/.test(text.trim())) failures.push(`${row.id}: ${res.status} ${text}`);
  };

  // 1. A: the known source ids plus every row of this brigade on A.
  const onA = (await teamRows(teamId, [fromId])).filter((r) => r.team_org_id === teamId && r.project_id === fromId);
  for (const r of onA) square.sources.add(r.id);
  const sourcesBefore = (await rowsById([...square.sources])).filter((r) => r.team_org_id === teamId && r.project_id === fromId);
  for (const row of sourcesBefore.filter((r) => r.ended_at === null)) await end(row);

  // 2. Re-read A after its end, then trace and end B.
  const sourcesAfter = (await rowsById([...square.sources])).filter((r) => r.team_org_id === teamId && r.project_id === fromId);
  const traced = sourcesAfter.map((r) => r.replaced_by_id).filter((id): id is string => typeof id === "string" && UUID_RE.test(id));
  const targets = await rowsById(traced);
  for (const row of targets) {
    if (row.team_org_id !== teamId || row.project_id !== toId) failures.push(`${row.id}: A points at a row that is not this brigade's on B, left untouched`);
    else if (row.ended_at === null) await end(row);
  }
  const onB = (await teamRows(teamId, [toId])).filter((r) => r.team_org_id === teamId && r.project_id === toId);
  for (const row of onB.filter((r) => r.ended_at === null && !traced.includes(r.id))) await end(row);

  // 3. Nothing of this brigade stays active on A or B.
  const still = (await teamRows(teamId, [fromId, toId])).filter((r) => r.ended_at === null);
  for (const r of still) failures.push(`${r.id}: still active after cleanup`);
  if (failures.length > 0) throw new Error(`square walk cleanup failed: ${failures.join("; ")}`);
  console.info(`[square] cleanup of run ${square.run}: no active row of the brigade on A or B`);
});

// ── §4 B2B: a buyer's need → the brigade offers → both talk → agreed in principle ──
//
// The buyer is QA-SYNTHETIC Gama (qa.manager, verified). Its need is labelled
// with the run id so the brigade picks exactly this need and never a real
// company's. "Accepted" is AGREED IN PRINCIPLE, not a contract.
const NEED_ROLE = `QA-SYNTHETIC murininkai ${RUN}`;
const GAMA = "QA-SYNTHETIC Gama";
let needId = "";
let offerId = "";

test("B2B-1. buyer (Gama) posts a need through the company demand intake", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  await selectWorkspace(page, GAMA, "/lt/dashboard/company/needs?audience=need#demand-intake");
  await page.getByTestId("demand-role").fill(NEED_ROLE);
  await page.getByTestId("demand-description").fill(`QA-SYNTHETIC ${RUN}: synthetic need for the production brigade walk, 2 people.`);
  await page.getByTestId("demand-next").click();
  const size = page.getByTestId("demand-team-size");
  if (await size.isVisible().catch(() => false)) await size.fill("2");
  await chooseDemandCountryIfEmpty(page);
  await page.getByTestId("demand-next").click();
  await page.getByTestId("demand-create").click();
  // Follow only THIS run's confirmed need. A plan limit is a valid product
  // refusal, but it cannot prove this end-to-end offer chain.
  await expect(page.getByTestId("demand-done"), "this run's need is created").toBeVisible({ timeout: 30_000 });
  needId = requestIdOf(await page.getByTestId("demand-done-scouting-link").getAttribute("href"));
  expect(needId, "the buyer's receipt links to this exact need").not.toBe("");
  console.info("[b2b] need: created; exact receipt retained");
  await ctx.close();
});

test("B2B-2. the brigade (2 members) offers itself against exactly that need", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  const teamId = teamTestId.replace("team-brigade-", "");
  // The offer form is folded; opening it loads the offerable needs.
  const select = page.getByTestId(`team-offer-demand-${teamId}`);
  await openTeamOffers(page, select);
  // The open-need surface deliberately hides the client (decision 0033).
  // Match the exact value from the buyer's own receipt, never a client name
  // or the first unrelated need on the market.
  expect(needId, "B2B-1 retained the newly created need").not.toBe("");
  const option = select.locator(`option[value="${needId}"]`);
  await expect(option, "this exact need is offerable").toHaveCount(1);
  await expect(option).toBeEnabled();
  await expect(option).not.toContainText(GAMA);
  await select.selectOption(needId);
  await page.getByTestId(`team-offer-note-${teamId}`).fill("QA-SYNTHETIC offer: 2 people, from next month.");
  await page.getByTestId(`team-offer-submit-${teamId}`).click();
  const sent = page.getByTestId(`team-offer-sent-${teamId}`);
  await expect(sent.locator(":scope > li"), "the new brigade has one persisted offer").toHaveCount(1, { timeout: 20_000 });
  await expect(sent).not.toContainText(GAMA);
  offerId = (await sent.locator('[data-testid^="team-offer-sent-message-"]').getAttribute("data-testid"))!
    .replace("team-offer-sent-message-", "");
  expect(offerId, "the sent offer has its own receipt").toMatch(/^[0-9a-f-]{36}$/);
  await ctx.close();
});

const MSG = `QA-SYNTHETIC ${RUN}: can you start on the 3rd?`;

async function terms(page: Page, id: string) {
  const box = page.getByTestId(`team-offer-terms-${id}`);
  // The versions load when the box is unfolded: the form or, once closed, the history.
  const read = box.locator(`[data-testid="team-offer-terms-form-${id}"], [data-testid="team-offer-terms-history-${id}"]`).first();
  await clickUntilVisible(box.locator("summary"), read, { attemptTimeout: 10_000, what: "the terms of the offer" });
  return box;
}

/** The brigade's folded offer section on the supplier's page; it loads when unfolded. */
async function openTeamOffers(page: Page, target: Locator): Promise<void> {
  const teamId = teamTestId.replace("team-brigade-", "");
  await clickUntilVisible(page.getByTestId(`team-demand-offer-section-${teamId}`).locator(":scope > summary"), target, {
    attemptTimeout: 10_000,
    what: "the brigade's offers",
  });
}

test("B2B-3. buyer sees the offer and writes in its thread", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  await selectWorkspace(page, GAMA, "/lt/dashboard/company/scouting?pendingOffers=teams");
  const pendingTeams = page.getByRole("main").getByTestId("scouting-pending-offers-teams");
  await expect(pendingTeams.getByTestId(`team-offer-received-${offerId}`)).toBeVisible({ timeout: 20_000 });
  await page.goto(`/lt/dashboard/company/scouting?offerNotice=team&offer=${offerId}&request=${needId}`);
  const exactTeam = page.getByRole("main").getByTestId("offer-notice-target");
  await expect(exactTeam.getByTestId(`team-offer-received-${offerId}`)).toBeVisible({ timeout: 20_000 });
  await expect(exactTeam.getByTestId(`team-offer-message-${offerId}`)).toBeEnabled();
  await page.goto(`/lt/dashboard/company/scouting?request=${needId}`);
  const received = page.getByTestId(`team-offer-received-${offerId}`);
  await expect(received).toBeVisible({ timeout: 20_000 });
  await expect(received).toContainText(TEAM);
  await page.getByTestId(`team-offer-message-${offerId}`).click();
  await page.waitForURL(/\/dashboard\/communication/, { timeout: 20_000 });
  // One thread per pair: opened from THIS offer, it names the need and the
  // offer's live status, so offers between the same two never blur together.
  await expect(page.getByTestId("thread-offer-context")).toBeVisible({ timeout: 20_000 });
  console.info(`[b2b] thread context: ${await page.getByTestId("thread-offer-context").innerText()}`);
  const input = page.getByTestId("communication-composer-input");
  await input.fill(MSG);
  await input.locator("xpath=ancestor::form").locator('button[type="submit"]').click();
  // Sent = the composer is cleared; anything else is the product's answer.
  const sent = await expect(input).toHaveValue("", { timeout: 20_000 }).then(() => true, () => false);
  if (!sent) {
    const why = await page.getByTestId("communication-composer-error").innerText().catch(() => "(no error shown)");
    throw new Error(`the buyer's message was not sent: ${why}`);
  }
  await expect(page.locator("main")).toContainText(MSG, { timeout: 20_000 });
  console.info(`[b2b] thread ${new URL(page.url()).pathname}`);
  await ctx.close();
});

// The words come from the catalog, never retyped: a new field in the form
// cannot shift which one is filled (run 51054485631).
const TERMS = JSON.parse(readFileSync(resolve(__dirname, "../../messages/lt.json"), "utf8")).teamDemandOffer.terms as Record<string, string>;
const PLACE = `QA-SYNTHETIC ${RUN} objektas`;
const dayFromNow = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
/** Each version stands alone, so every one is filled whole. */
async function fillTerms(form: Locator, rate: string): Promise<void> {
  await form.getByLabel(TERMS.capacity, { exact: true }).fill("2");
  await form.getByLabel(TERMS.rate, { exact: true }).fill(rate);
  await form.getByLabel(TERMS.start, { exact: true }).fill(dayFromNow(7));
  await form.getByLabel(TERMS.end, { exact: true }).fill(dayFromNow(45));
  await form.getByLabel(TERMS.scope, { exact: true }).fill("QA-SYNTHETIC: masonry, 2 people");
  await form.getByLabel(TERMS.place, { exact: true }).fill(PLACE);
}

test("B2B-4. supplier proposes terms v1 (people, rate, dates, scope, place)", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  await openTeamOffers(page, page.getByTestId(`team-offer-terms-${offerId}`));
  const box = await terms(page, offerId);
  const form = box.getByTestId(`team-offer-terms-form-${offerId}`);
  await fillTerms(form, "32 EUR/h");
  await box.getByTestId(`team-offer-terms-propose-${offerId}`).click();
  const history = box.getByTestId(`team-offer-terms-history-${offerId}`);
  await expect(history).toContainText("32 EUR/h", { timeout: 20_000 });
  await expect(history).toContainText(PLACE);
  await ctx.close();
});

test("B2B-5. buyer counters with v2; it cannot accept its own counter", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  await selectWorkspace(page, GAMA, `/lt/dashboard/company/scouting?request=${needId}`);
  const box = await terms(page, offerId);
  await expect(box.getByTestId(`team-offer-terms-history-${offerId}`)).toContainText("32 EUR/h", { timeout: 20_000 });
  const form = box.getByTestId(`team-offer-terms-form-${offerId}`);
  await fillTerms(form, "30 EUR/h");
  await box.getByTestId(`team-offer-terms-propose-${offerId}`).click();
  await expect(box.getByTestId(`team-offer-terms-history-${offerId}`)).toContainText("30 EUR/h", { timeout: 20_000 });
  await expect(box.getByTestId(`team-offer-terms-agree-${offerId}`)).toHaveCount(0);
  await ctx.close();
});

test("B2B-6. supplier agrees to v2: agreed in principle, history kept, message visible", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  const teamId = teamTestId.replace("team-brigade-", "");
  await openTeamOffers(page, page.getByTestId(`team-offer-terms-${offerId}`));
  const box = await terms(page, offerId);
  await box.getByTestId(`team-offer-terms-agree-${offerId}`).click();
  const history = box.getByTestId(`team-offer-terms-history-${offerId}`);
  await expect(history).toContainText("30 EUR/h", { timeout: 20_000 });
  await expect(history).toContainText("32 EUR/h");
  await expect(page.getByTestId(`team-offer-sent-${teamId}`)).toContainText(/iš esmės|in principle|priimt|sutart/i, { timeout: 20_000 });
  await page.getByTestId(`team-offer-sent-message-${offerId}`).click();
  await page.waitForURL(/\/dashboard\/communication/, { timeout: 20_000 });
  await expect(page.locator("body")).toContainText(MSG);
  await page.goto(`/lt/dashboard/company/people?offerNotice=team&offer=${offerId}`);
  await expect(page.getByTestId("supplier-offer-notice-row")).toHaveAttribute("data-status", "accepted", { timeout: 30_000 });
  await ctx.close();
});

test("B2B-6b. both sides confirm the version they are shown, and the agreement is stored", async ({ browser }) => {
  const said = (key: "confirmedByYou" | "agreedBoth") => TERMS[key].replace("{version}", "2");
  const supplier = await as(browser, "owner");
  await selectWorkspace(supplier.page, ALFA);
  await openTeamOffers(supplier.page, supplier.page.getByTestId(`team-offer-terms-${offerId}`));
  const own = await terms(supplier.page, offerId);
  await own.getByTestId(`team-offer-terms-confirm-submit-${offerId}`).click();
  await expect(own.getByTestId(`team-offer-terms-confirm-${offerId}`)).toContainText(said("confirmedByYou"), { timeout: 30_000 });
  await supplier.ctx.close();

  const { ctx, page } = await as(browser, "manager");
  const url = `/lt/dashboard/company/scouting?request=${needId}`;
  await selectWorkspace(page, GAMA, url);
  const box = await terms(page, offerId);
  await box.getByTestId(`team-offer-terms-confirm-submit-${offerId}`).click();
  await expect(box.getByTestId(`team-offer-terms-confirm-${offerId}`)).toContainText(said("agreedBoth"), { timeout: 30_000 });
  // Stored, not only the button's own answer.
  await page.goto(url);
  const again = await terms(page, offerId);
  await expect(again.getByTestId(`team-offer-terms-confirm-${offerId}`)).toContainText(said("agreedBoth"), { timeout: 30_000 });
  console.info("[b2b] both sides confirmed version 2 of the terms");
  await ctx.close();
});

// ONE reusable synthetic project for the buyer, created only when it is missing,
// so runs never pile projects up. The team assignment itself is per run.
const GAMA_PROJECT = "QA-SYNTHETIC Gama brigados projektas";
let gamaProjectId = "";
let journaledBefore = 0;

/** The project's journaled hours as the operations centre shows them (the
 *  buyer's own view of work done on its project). */
async function journaledHours(
  page: Page,
  projectId: string,
  opts: { readonly navigate?: boolean } = {},
): Promise<number> {
  if (opts.navigate !== false) await page.goto(`/lt/dashboard/projects/${projectId}/operations`);
  const chip = page.getByTestId("ops-centre-hours-journaled");
  await expect(chip).toBeVisible({ timeout: 30_000 });
  // The chip carries the hours as a number; its text may also name entries
  // without a duration ("5 įrašai be trukmės"), which are not hours.
  const stated = await chip.getAttribute("data-hours");
  if (stated !== null && stated !== "" && Number.isFinite(Number(stated))) return Number(stated);
  // "Žurnale: 1 002,5 val." — the value follows the label's colon; grouping
  // separators (space, no-break space, narrow no-break space) are dropped
  // before parsing, so totals past 1,000 read as one number.
  const text = await chip.innerText();
  const value = text.slice(text.lastIndexOf(":") + 1).replace(/[\s  ]/g, "");
  const match = value.match(/\d+(?:[.,]\d+)?/);
  return match ? Number(match[0].replace(",", ".")) : 0;
}

test("B2B-7. buyer hands the agreed brigade into its own project as ONE team assignment", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  await selectWorkspace(page, GAMA, "/lt/dashboard/projects");
  // Self-healing: an earlier run that stopped before B2B-10 left its brigade
  // assigned, and step 0 cannot disband a brigade with open work. End those
  // leftovers here (history is kept) so brigades never pile up to the cap.
  for (let i = 0; i < 6; i += 1) {
    const leftover = page
      .getByTestId("project-team-row")
      .filter({ hasText: "QA-SYNTHETIC Brigada" })
      .filter({ hasNotText: TEAM })
      .first();
    if ((await leftover.count()) === 0) break;
    await leftover.getByTestId("project-team-end").click();
    await page.waitForTimeout(2_000);
    await page.reload();
  }
  if ((await page.getByText(GAMA_PROJECT, { exact: false }).count()) === 0) {
    const form = page.getByTestId("project-create");
    await expect(form).toBeVisible({ timeout: 30_000 });
    await form.locator('input[name="title"]').fill(GAMA_PROJECT);
    await form.locator('button[type="submit"]').click();
    await expect(page.getByText(GAMA_PROJECT, { exact: false }).first()).toBeVisible({ timeout: 30_000 });
    console.info("[b2b] buyer project created");
  }
  await page.goto(`/lt/dashboard/company/scouting?request=${needId}`);
  const accept = page.getByTestId(`team-offer-accept-${offerId}`);
  if (await accept.isVisible().catch(() => false)) await accept.click();
  const assign = page.getByTestId(`team-offer-assign-${offerId}`);
  await expect(assign, "an accepted offer offers the hand-off into a project").toBeVisible({ timeout: 30_000 });
  const projectOption = assign.locator("select option", { hasText: GAMA_PROJECT }).first();
  gamaProjectId = (await projectOption.getAttribute("value")) ?? "";
  expect(gamaProjectId, "the buyer's project is offered for the hand-off").not.toBe("");
  journaledBefore = await journaledHours(page, gamaProjectId);
  await page.goto(`/lt/dashboard/company/scouting?request=${needId}`);
  await page.getByTestId(`team-offer-assign-${offerId}`).locator("select").selectOption(gamaProjectId);
  await page.getByTestId(`team-offer-assign-submit-${offerId}`).click();
  await expect(page.getByTestId(`team-offer-received-${offerId}`)).toContainText(/Priskirta|Assigned/i, { timeout: 30_000 });
  console.info("[b2b] hand-off: the brigade is one team assignment on the buyer's project");
  await ctx.close();
});

const WORK = `QA-SYNTHETIC ${RUN}: šiandien 6 valandas brigada mūrijo sieną užsakovo objekte`;

test("B2B-8. a brigade member sees the buyer's project through the team and records the day's work on it", async ({ browser }) => {
  const { ctx, page } = await as(browser, "worker");
  await page.goto("/lt/dashboard/projects");
  const card = page.getByTestId("worker-project-card").filter({ hasText: GAMA_PROJECT }).first();
  await expect(card, "the team assignment makes the project the member's work context").toBeVisible({ timeout: 30_000 });
  await expect(card.getByTestId("worker-project-via-team")).toBeVisible();
  await page.goto("/lt/dashboard/journal");
  // ONE fill, as a person types once. The button enables only when the
  // recorder's own state holds the sentence, so a sentence typed before the
  // page finished loading must be kept by the recorder itself (run
  // 39570461256 lost it; quick-record.tsx now takes the field's early text).
  const text = page.getByTestId("journal-quick-record-text");
  const understand = page.getByTestId("journal-quick-record-understand");
  await text.fill(WORK);
  await expect(understand, "the recorder kept the sentence typed once").toBeEnabled({ timeout: 30_000 });
  await understand.click();
  const flow = page.getByTestId("worklog-flow");
  try {
    await expect(flow).toBeVisible({ timeout: 30_000 });
  } catch (err) {
    // Name the stage the recorder stopped at, so the next failure is a fact.
    const seen: string[] = [];
    for (const id of ["worklog-loading", "worklog-blocked", "worklog-error", "journal-quick-record-text"]) {
      if (await page.getByTestId(id).isVisible().catch(() => false)) {
        seen.push(`${id}: ${(await page.getByTestId(id).innerText().catch(() => "")).slice(0, 160)}`);
      }
    }
    console.info(`[b2b-8] readback not shown; visible: ${seen.join(" | ") || "none"}; url ${page.url()}`);
    throw err;
  }
  // The buyer's project is reached THROUGH THE BRIGADE, so it is offered under
  // the brigade's own work context (addTeamProjects: team org + project org),
  // never under the member's employer Alfa — picking Alfa showed only Alfa's
  // own project (run 39301125551).
  await chooseWorkContextIfAsked(page, new RegExp(TEAM));
  const project = page.getByTestId("worklog-project");
  if (await project.isVisible().catch(() => false)) {
    await project.selectOption(gamaProjectId);
  } else {
    await expect(page.getByTestId("worklog-project-auto")).toContainText(GAMA_PROJECT, { timeout: 10_000 });
  }
  await page.getByTestId("worklog-save").click();
  await page.getByTestId("worklog-confirm").click();
  const done = page.getByTestId("worklog-done");
  const failed = page.getByTestId("worklog-error").or(page.getByTestId("worklog-blocked"));
  await expect(done.or(failed)).toBeVisible({ timeout: 30_000 });
  if (!(await done.isVisible())) throw new Error(`the member's work was not saved: ${await failed.innerText()}`);
  await ctx.close();
});

test("B2B-9. the buyer sees the brigade's work on its own project", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  const ops = `/lt/dashboard/projects/${gamaProjectId}/operations`;
  await selectWorkspace(page, GAMA, ops);
  // The first read is the page selectWorkspace already opened; each later read
  // reloads it after a BACKING-OFF wait (3, 6, 9, 15 s — the same ~33 s budget
  // as six reads 5 s apart, with fewer heavy renders while the hours land).
  let after = await journaledHours(page, gamaProjectId, { navigate: false });
  for (const waitMs of [3_000, 6_000, 9_000, 15_000]) {
    if (after >= journaledBefore + 6) break;
    await page.waitForTimeout(waitMs);
    after = await journaledHours(page, gamaProjectId);
  }
  console.info(`[b2b] journaled hours on the buyer's project: ${journaledBefore} → ${after}`);
  expect(after, "the member's 6 hours reach the buyer's project").toBeGreaterThanOrEqual(journaledBefore + 6);
  await ctx.close();
});

/** Hours the hours-only door returns to `token` for the buyer's project (counts only, never a field). */
async function teamDoor(token: string | null): Promise<{ status: number; rows: number; hours: number; textFields: number }> {
  const res = await qaApi("/rest/v1/rpc/project_team_journal_hour_rows_v1", token, {
    method: "POST",
    body: { p_project_id: gamaProjectId },
  });
  const data = res.ok ? ((await res.json()) as { metrics: { metric_slug: string; value_numeric: number | null; unit_slug: string | null; value_text: string | null }[] }[]) : [];
  let hours = 0;
  let textFields = 0;
  for (const r of data) {
    for (const m of r.metrics ?? []) {
      if (m.metric_slug === "fragment_time" && m.unit_slug === "hours") hours += Number(m.value_numeric ?? 0);
      if (m.value_text !== null && m.metric_slug !== "work_date" && m.metric_slug !== "fragment_time") textFields += 1;
    }
    for (const k of Object.keys(r)) if (!["entry_key", "correction_of_key", "created_at", "context_key", "metrics", "confirmations"].includes(k)) textFields += 1;
  }
  return { status: res.status, rows: data.length, hours, textFields };
}

test("B2B-9b. the same hours by API: the buyer reads them, a third organization and an anonymous caller read nothing", async () => {
  test.skip(!existsSync(state("agency")) || !process.env.PROD_QA_SUPABASE_URL, "needs the agency session and the API url");
  const buyer = await teamDoor(bearerOf("manager"));
  expect(buyer.status, "the buyer's API call answers").toBe(200);
  expect(buyer.hours, "the buyer reads the brigade's hours on its own project").toBeGreaterThanOrEqual(6);
  expect(buyer.textFields, "no free text and no extra field leaves the door").toBe(0);
  const third = await teamDoor(bearerOf("agency"));
  expect(third.status, "an unrelated organization is answered").toBe(200);
  expect(third.rows, "an unrelated organization gets no rows").toBe(0);
  const anon = await teamDoor(null);
  expect(anon.rows, "an anonymous caller gets no rows").toBe(0);
  expect(anon.status, "an anonymous caller is refused").not.toBe(200);
  console.info(`[b2b] API door: buyer ${buyer.rows} row(s) ${buyer.hours} h; third org ${third.rows}; anon ${anon.status}`);
});

test("B2B-9c (3.43). the buyer's project shows project → this run's brigade in its structure", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  await selectWorkspace(page, GAMA, `/lt/dashboard/projects/${gamaProjectId}`);
  const tree = page.getByRole("main").getByTestId("stadium-structure");
  await expect(tree, "the project page draws its structure").toBeVisible({ timeout: 30_000 });
  await expect(
    tree.getByTestId("stadium-team").filter({ hasText: TEAM }),
    "this run's brigade is one node of the project",
  ).toHaveCount(1, { timeout: 30_000 });
  await ctx.close();
});

/** The buyer's own control on its projects page: this run's brigade leaves the project, its history stays. */
async function endBrigadeWork(browser: Browser): Promise<void> {
  const { ctx, page } = await as(browser, "manager");
  await selectWorkspace(page, GAMA, "/lt/dashboard/projects");
  const row =page.getByTestId("project-team-row").filter({ hasText: TEAM }).first();
  await expect(row, "this run's brigade is assigned on the buyer's project").toBeVisible({ timeout: 30_000 });
  await row.getByTestId("project-team-end").click();
  await expect(page.getByTestId("project-team-row").filter({ hasText: TEAM })).toHaveCount(0, { timeout: 30_000 });
  await ctx.close();
}

test("B2B-10. the buyer ends this run's team assignment (history kept), so the next run can disband the brigade", async ({ browser }) => {
  await endBrigadeWork(browser);
});

// ── §5 A COMPANY OFFER (3.42): Alfa itself offers on the SAME synthetic need,
// names this run's brigade as its crew, and the buyer's project then says which
// company the crew came from. A brigade offer (B2B-2) records no company, so it
// cannot prove this. No new need, project or team is made; the offer on Alfa and
// the assignment on Gama's project are this run's own and are closed below.
let alfaOrgId = "";
let companyOfferId = "";

/** Alfa's own offers on this run's need, newest first (its own session). */
async function companyOffers(): Promise<{ offer_id: string; request_id: string; status: string }[]> {
  const res = await qaApi("/rest/v1/rpc/list_team_demand_offers_for_team_v1", bearerOf("owner"), {
    method: "POST",
    body: { p_team_org_id: alfaOrgId },
  });
  expect(res.status, "Alfa's own offers answered").toBe(200);
  const rows = (await res.json()) as { offer_id: string; request_id: string; status: string }[];
  return rows.filter((r) => r.request_id === needId);
}

/** The offer's own page on the supplier's side: its terms and its next step, and no other offer. */
const supplierOfferPath = () => `/lt/dashboard/company/people?offerNotice=team&offer=${companyOfferId}`;

test("B2B-11. the company (Alfa) offers itself on the same need", async ({ browser }) => {
  expect(needId, "B2B-1 retained the newly created need").not.toBe("");
  alfaOrgId = await alfaOrganizationId(bearerOf("owner"));
  const { ctx, page } = await as(browser, "owner");
  await useWorkspaceId(page, alfaOrgId, "/lt/dashboard/services");
  const select = page.getByTestId(`team-offer-demand-${alfaOrgId}`);
  await clickUntilVisible(page.getByTestId(`team-demand-offer-section-${alfaOrgId}`).locator(":scope > summary"), select, {
    attemptTimeout: 10_000,
    what: "the company's offer form",
  });
  await expect(select.locator(`option[value="${needId}"]`), "this exact need is offerable").toHaveCount(1);
  await select.selectOption(needId);
  await page.getByTestId(`team-offer-note-${alfaOrgId}`).fill("QA-SYNTHETIC company offer: our own crew.");
  await page.getByTestId(`team-offer-submit-${alfaOrgId}`).click();
  await expect.poll(async () => (await companyOffers()).filter((o) => o.status === "offered").length, { timeout: 60_000 }).toBe(1);
  companyOfferId = (await companyOffers()).find((o) => o.status === "offered")!.offer_id;
  expect(companyOfferId).toMatch(UUID_RE);
  await ctx.close();
});

test("B2B-12. the buyer agrees in principle to the company's offer", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  await selectWorkspace(page, GAMA, `/lt/dashboard/company/scouting?request=${needId}`);
  const received = page.getByTestId(`team-offer-received-${companyOfferId}`);
  await expect(received.getByTestId(`team-offer-kind-org-${companyOfferId}`)).toBeVisible({ timeout: 30_000 });
  await received.getByTestId(`team-offer-accept-${companyOfferId}`).click();
  await expect(received.getByTestId(`offer-progress-${companyOfferId}`)).toBeVisible({ timeout: 30_000 });
  await ctx.close();
});

test("B2B-13. the company names its crew, proposes the terms and confirms them", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await useWorkspaceId(page, alfaOrgId, supplierOfferPath());
  await page.getByTestId(`offer-progress-crew-select-${companyOfferId}`).selectOption(teamTestId.replace("team-brigade-", ""));
  await page.getByTestId(`offer-progress-crew-submit-${companyOfferId}`).click();
  await expect(page.getByTestId(`offer-progress-crew-${companyOfferId}`)).toContainText(TEAM, { timeout: 30_000 });
  const box = await terms(page, companyOfferId);
  await fillTerms(box.getByTestId(`team-offer-terms-form-${companyOfferId}`), "31 EUR/h");
  await box.getByTestId(`team-offer-terms-propose-${companyOfferId}`).click();
  await expect(box.getByTestId(`team-offer-terms-history-${companyOfferId}`)).toContainText("31 EUR/h", { timeout: 30_000 });
  await box.getByTestId(`team-offer-terms-confirm-submit-${companyOfferId}`).click();
  await expect(box.getByTestId(`team-offer-terms-confirm-${companyOfferId}`)).toContainText(TERMS.confirmedByYou.replace("{version}", "1"), { timeout: 30_000 });
  await ctx.close();
});

test("B2B-14. the buyer confirms and starts the work; its project names the crew and the company it came from", async ({ browser }) => {
  const { ctx, page } = await as(browser, "manager");
  const url = `/lt/dashboard/company/scouting?request=${needId}`;
  await selectWorkspace(page, GAMA, url);
  const box = await terms(page, companyOfferId);
  await box.getByTestId(`team-offer-terms-confirm-submit-${companyOfferId}`).click();
  await expect(box.getByTestId(`team-offer-terms-confirm-${companyOfferId}`)).toContainText(TERMS.agreedBoth.replace("{version}", "1"), { timeout: 30_000 });
  await page.goto(url);
  // The buyer's reusable synthetic project (B2B-7), never a new one.
  await page.getByTestId(`offer-progress-project-${companyOfferId}`).selectOption(gamaProjectId);
  await page.getByTestId(`offer-progress-start-submit-${companyOfferId}`).click();
  await page.waitForURL((u) => u.pathname.endsWith(`/dashboard/projects/${gamaProjectId}`), { timeout: 60_000 });
  const crew = page.getByTestId("stadium-structure").locator("summary").filter({ has: page.getByTestId("stadium-team").filter({ hasText: TEAM }) });
  await expect(crew, "this run's crew is on the buyer's project once").toHaveCount(1, { timeout: 30_000 });
  await expect(crew.getByTestId("stadium-team-company"), "the project names the direct supplier").toContainText(ALFA, { timeout: 30_000 });
  await expect(crew).toContainText(`Brigadą pasiūlė ${await crew.getByTestId("stadium-team-company").innerText()}`);
  console.info("[b2b] company offer: the buyer's project names the crew and its supplier");
  await ctx.close();
});

test("B2B-15. the buyer ends the crew's work on its project (history kept)", async ({ browser }) => {
  await endBrigadeWork(browser);
  expect((await teamRows(teamTestId.replace("team-brigade-", ""), [gamaProjectId], "manager")).filter((r) => r.ended_at === null)).toEqual([]);
});

/**
 * WHATEVER STEP §4–§5 REACHED: no open offer of Alfa stays on this run's need
 * (an open one counts towards Alfa's 20), and this run's brigade does not stay
 * on the buyer's project (the next run could not disband it). Each side undoes
 * only its own, through the RPC its own button calls; rows are kept.
 */
test.afterAll(async () => {
  if (!ENABLED) return;
  const failures: string[] = [];
  const undo = async (slot: "owner" | "manager", fn: string, body: Record<string, string>, done: RegExp): Promise<void> => {
    const res = await qaApi(`/rest/v1/rpc/${fn}`, bearerOf(slot), { method: "POST", body });
    const text = (await res.text()).trim().slice(0, 80);
    if (!res.ok || !done.test(text)) failures.push(`${fn}: ${res.status} ${text}`);
  };
  // Each half runs whatever happened to the other.
  try {
    if (teamTestId && gamaProjectId) {
      const rows = await teamRows(teamTestId.replace("team-brigade-", ""), [gamaProjectId], "manager");
      for (const r of rows.filter((x) => x.ended_at === null)) {
        await undo("manager", "end_team_assignment_v1", { p_assignment_id: r.id, p_reason: `QA-SYNTHETIC ${RUN} walk cleanup` }, /^"(already_)?ended"$/);
      }
    }
  } catch (e) {
    failures.push(`assignment cleanup: ${String(e).slice(0, 160)}`);
  }
  try {
    if (alfaOrgId && needId) {
      for (const o of (await companyOffers()).filter((r) => r.status === "offered" || r.status === "accepted")) {
        await undo("owner", "withdraw_team_demand_offer_v1", { p_offer_id: o.offer_id }, /^"(already_)?withdrawn"$/);
      }
    }
  } catch (e) {
    failures.push(`offer cleanup: ${String(e).slice(0, 160)}`);
  }
  if (failures.length > 0) throw new Error(`company offer cleanup failed: ${failures.join("; ")}`);
});

// ── Rows 3.43 and 3.39: the team structure and removing ONE member ─────────
//
// Last on purpose: the structure is read while the brigade still has both
// members, then the owner removes the member who recorded the brigade's work
// (B2B-8). Only this run's own synthetic brigade is touched. The removed
// member is not re-invited: that would spend one more invitation of the daily
// cap, and the next run's step 0 disbands the brigade as it is.
const VYTAS = /Vytas Darbininkas/;
const WORKER2 = /QA-SYNTHETIC Worker/;
const memberRows = (card: Locator): Locator => card.locator('li[data-testid^="team-member-"]');

test("B2B-16 (3.43). the owner sees company → this run's brigade → its two members in the structure view", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA, `${PEOPLE}?view=structure`);
  const view = page.getByRole("main").getByTestId("company-people-structure-view");
  await expect(view, "the people page opens its structure view").toBeVisible({ timeout: 30_000 });
  const tree = view.getByTestId("company-team-tree");
  await expect(tree).toBeVisible({ timeout: 30_000 });
  const team = tree.locator("details").filter({ hasText: TEAM }).last();
  await expect(team, "the brigade's node names it").toContainText(TEAM, { timeout: 30_000 });
  await expect(team, "the first member is under the brigade").toContainText(VYTAS);
  await expect(team, "the second member is under the brigade").toContainText(WORKER2);
  await ctx.close();
});

test("B2B-17 (3.39). the owner removes ONE member: the brigade stays with the other, after a reload", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await selectWorkspace(page, ALFA);
  const card = page.getByRole("main").getByTestId(teamTestId);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(memberRows(card), "the brigade has its two members before the removal").toHaveCount(2, { timeout: 30_000 });
  const rowId = (await memberRows(card).filter({ hasText: VYTAS }).getAttribute("data-testid")) ?? "";
  const membership = rowId.replace("team-member-", "");
  expect(membership, "the member's row names its membership").toMatch(/^[0-9a-f-]{36}$/);
  // Addressed by its id, never by its place in a list the panel re-renders.
  const row = card.getByTestId(rowId);
  const armed = row.getByTestId(`team-member-remove-${membership}-armed`);
  await clickUntilVisible(row.getByTestId(`team-member-remove-${membership}`), armed, { what: "the removal question" });
  await expect(armed, "the question names the person").toContainText(VYTAS);
  await expect(memberRows(card), "asking removes nobody").toHaveCount(2);
  await row.getByTestId(`team-member-remove-${membership}-yes`).click();
  await expect(page.getByTestId("team-brigades-msg"), "the product says the member was removed").toContainText("Pašalinta iš komandos", { timeout: 30_000 });
  // From the server, not the panel's memory: a fresh load.
  await page.reload();
  await expect(card, "the brigade itself stays").toContainText(TEAM, { timeout: 30_000 });
  await expect(memberRows(card), "exactly one member is left").toHaveCount(1, { timeout: 30_000 });
  await expect(memberRows(card), "and it is the other one").toContainText(WORKER2);
  await expect(card.getByTestId(rowId), "the removed member is no longer listed").toHaveCount(0);
  await ctx.close();
});

test("B2B-18 (3.39). the removed member's work stays: in their own journal and on the buyer's project", async ({ browser }) => {
  const worker = await as(browser, "worker");
  await worker.page.goto("/lt/dashboard/journal");
  await expect(
    worker.page.getByRole("main").locator('[data-testid^="journal-entry-card-"]', { hasText: RUN }).first(),
    "the work recorded through the brigade is still in the member's own journal",
  ).toBeVisible({ timeout: 30_000 });
  await worker.ctx.close();

  const buyer = await as(browser, "manager");
  await selectWorkspace(buyer.page, GAMA, `/lt/dashboard/projects/${gamaProjectId}/operations`);
  expect(
    await journaledHours(buyer.page, gamaProjectId, { navigate: false }),
    "the brigade's hours stay on the buyer's project",
  ).toBeGreaterThanOrEqual(journaledBefore + 6);
  await buyer.ctx.close();
});

/**
 * THE WALK CLOSES ITS OWN NEED. B2B-1 posts "QA-SYNTHETIC murininkai <run>"
 * for the synthetic buyer and nothing above ever closed it: it stayed
 * submitted until another walk's leftover sweep happened to reach it (run
 * 43369620376), and on the buyer's one-open-need plan it refused the next
 * walk's need in the meantime. Whatever step the walk reached, the buyer now
 * closes this run's need through the product's own control, and the walk
 * fails if the need is not closed afterwards. The brigade itself stays: the
 * next run's step 0 disbands it, as designed.
 */
test.afterAll(async ({ browser }) => {
  if (!ENABLED) return;
  test.setTimeout(180_000);
  const { ctx, page } = await as(browser, "manager");
  try {
    await selectWorkspace(page, GAMA, "/lt/dashboard/company/scouting");
    // B2B-2 learns the id; a walk that stopped before it looks the need up on
    // the buyer's own list by its run-unique title, then by the run id alone
    // (the list may show the normalised trade instead of the typed title).
    const id = needId || (await findOwnNeed(page, NEED_ROLE)) || (await findOwnNeed(page, RUN));
    if (!id) {
      console.info("[b2b] need cleanup: no need of this run is on the buyer's list (none posted or creation was refused)");
      return;
    }
    console.info(`[b2b] need cleanup: ${await closeOwnNeed(page, id)}`);
    // Read again from a fresh page load: the need really is closed, not only its button pressed.
    expect(await closeOwnNeed(page, id), "this run's need is closed").toBe("already-closed");
  } finally {
    await ctx.close();
  }
});

// Owner order 2026-11-22: no synthetic need this walk posted — or an earlier
// run left — stays open on the market, even when a step above failed
// (tests/e2e/prod-synthetic-needs.ts; the workflow sweeps again in always()).
test.afterAll(async () => {
  test.setTimeout(120_000);
  await closeOpenSyntheticNeedsOrFail("brigade-formation");
});
