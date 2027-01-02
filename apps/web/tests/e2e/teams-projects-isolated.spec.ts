import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { collectPageErrors, expectRenderedOnce } from "./render-once";
import { expectOrgBoundAddress, expectOrgBoundPage } from "./education-view-link";

import {
  BASE,
  PASSWORD,
  SB_ANON,
  SB_URL,
  accessToken,
  isolatedStack,
  lit,
  onboard,
  setUpCompany,
  signUp,
  sql,
  sqlExec,
  stackMailLink,
  userId,
  onboardInvited,
} from "./isolated-web-a-helpers";

/**
 * TEAMS AND PROJECT PEOPLE, end to end, on the THROWAWAY local stack
 * (.github/workflows/signup-isolated.yml; the same contract as
 * role-journeys-isolated.spec.ts). Real browsers, real forms, real server
 * actions; each step is proven in the local database, not by the page saying
 * "done". A "team" here is generic (a kitchen shift, a care team, a crew).
 *
 * Launch scenarios (owner list 2026-11-12) this walk covers:
 *   T-3  a user creates a team and invites members;
 *   T-4  one member accepts, one DECLINES (decline had no walk anywhere);
 *   T-5  the company sees its teams and its workers;
 *   T-6  the company assigns the team to a project (one stored assignment);
 *   T-7  the project page shows the people, each person's position line, and
 *        WHICH team works there, by name;
 *   T-5b / T-9  the team lead and a person's role on a project are stated,
 *        kept across a reload, and shown to the person;
 *   T-14 another organization sees none of it (browser + its own RLS reads);
 *   T-14b the project page, its operations and its CSV answer by the right to
 *        the project: every role and active workspace of a manager, an
 *        assigned worker and a stranger.
 *
 * A pass here is PASS_CI_ONLY, never a production verification. People are
 * created only in a database that dies with the CI job.
 */

test.skip(!isolatedStack(), "local stack only (SIGNUP_ISOLATED=1, app and Supabase on 127.0.0.1)");
test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

const RUN = Date.now().toString(36);
const mail = (who: string) => `teams.${who}.${RUN}@local.test`;

const CO = mail("company");
const W1 = mail("accepts");
const W2 = mail("declines");
const OUT = mail("outsider");

const CO_ORG = `QA-SYNTHETIC Teams Co ${RUN}`;
const OUT_ORG = `QA-SYNTHETIC Teams Outsider ${RUN}`;
const W1_NAME = `Synthetic Accepting Cook ${RUN}`;
const W2_NAME = `Synthetic Declining Cook ${RUN}`;
const TEAM = `QA-SYNTHETIC evening kitchen shift ${RUN}`;
const PROJECT = `QA-SYNTHETIC banquet week ${RUN}`;

const s = { coId: "", coOrgId: "", w1Id: "", w2Id: "", teamId: "", projectId: "", w1Link: "", w2Link: "" };

// ── people: one browser context per person for the whole walk ──────────────
const people = new Map<string, { ctx: BrowserContext; page: Page }>();
async function fresh(browser: Browser, address: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  people.set(address, { ctx, page });
  return page;
}
function as(address: string): Page {
  const p = people.get(address);
  if (!p) throw new Error("this person has no session in the walk (an earlier step failed)");
  return p.page;
}
test.afterAll(async () => {
  for (const { ctx } of people.values()) await ctx.close().catch(() => {});
});

/** Served locally, same path: the product may print its public origin. */
function local(link: string): string {
  const u = new URL(link);
  return `${BASE}${u.pathname}${u.search}`;
}

/** A REST read AS a signed-in person: what row-level security lets THEM see. */
async function readAs<T>(address: string, path: string): Promise<T[]> {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    headers: { apikey: SB_ANON, Authorization: `Bearer ${await accessToken(address)}` },
  });
  if (r.status === 401 || r.status === 403) return [];
  if (!r.ok) throw new Error(`rls read ${path.split("?")[0]} → ${r.status}`);
  return (await r.json()) as T[];
}

/** The person proves their mailbox the product's own way (an addressed
 *  invitation resolves only for a verified address). */
async function verifyEmail(page: Page, address: string): Promise<void> {
  await page.goto(`${BASE}/en/dashboard/network`);
  const prompt = page.getByTestId("network-email-unverified");
  await expect(prompt, "a new account is asked to confirm its address").toBeVisible({ timeout: 30_000 });
  await prompt.getByTestId("verify-email-send").click();
  await expect(prompt.getByTestId("verify-email-sent")).toBeVisible({ timeout: 30_000 });
  await page.goto(await stackMailLink(address));
  await page.waitForURL((url) => url.host === new URL(BASE).host && !url.pathname.includes("/auth/callback"), {
    timeout: 60_000,
  });
}

/** The company hands a join-organization LINK; the worker registers through it. */
async function joinCompanyByLink(browser: Browser, co: Page, address: string, name: string): Promise<string> {
  await co.goto(`${BASE}/en/dashboard/network?invite=1&type=join_organization&org=${s.coOrgId}#network-invite`);
  const panel = co.getByTestId("invite-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await panel.getByTestId("invite-mode-link").click();
  await panel.getByTestId("invite-name").fill(name);
  await panel.getByTestId("invite-submit").click();
  const copy = panel.getByTestId("invite-copy-link").first();
  await expect(copy, "the invitation link is handed to the company").toBeVisible({ timeout: 30_000 });
  const raw = await copy.getAttribute("data-invite-link");
  expect(raw, "an invitation link").toBeTruthy();

  const w = await fresh(browser, address);
  await w.goto(local(raw!));
  await w.getByTestId("invite-register").click();
  await w.waitForURL(/\/en\/auth\/signup/, { timeout: 30_000 });
  await w.locator('input[type="email"]').fill(address);
  await w.locator('input[name="password"]').fill(PASSWORD);
  const confirm = w.locator('input[name="confirm_password"]');
  if (await confirm.count()) await confirm.fill(PASSWORD);
  await w.locator('form button[type="submit"]').click();
  await w.waitForURL(/\/en\/(onboarding|invite|dashboard)/, { timeout: 60_000 });
  if (/\/onboarding/.test(w.url())) await onboardInvited(w, name);
  await w.waitForURL(/\/en\/(dashboard|invite)/, { timeout: 60_000 });
  if (/\/invite\//.test(w.url())) {
    const accept = w.getByTestId("invite-accept");
    if (await accept.isVisible().catch(() => false)) await accept.click();
  }
  const id = await userId(address);
  await expect
    .poll(
      () =>
        sql<{ n: number }>(
          `select count(*)::int as n from public.engagement_contexts
            where profile_id = ${lit(id)} and organization_id = ${lit(s.coOrgId)}
              and relationship_slug = 'employee' and status = 'active'`,
        )[0]?.n ?? 0,
      { message: "registering through the link makes the worker the company's employee", timeout: 30_000 },
    )
    .toBe(1);
  return id;
}

function teamMembers(): string[] {
  return sql<{ profile_id: string }>(
    `select profile_id from public.engagement_contexts
      where organization_id = ${lit(s.teamId)} and status = 'active' and relationship_slug = 'employee'`,
  ).map((r) => r.profile_id);
}

function teamInvites(): Array<{ invited_email: string; status: string; accepted_by_profile_id: string | null }> {
  return sql(
    `select invited_email, status, accepted_by_profile_id from public.invitations
      where invitation_type = 'join_team' and organization_id = ${lit(s.teamId)} order by created_at`,
  );
}

/** The owner picks a person on the team card and gets a link for them. */
async function inviteToTeam(co: Page, name: string, address: string, previousLink: string): Promise<string> {
  const pick = co.locator(`[id="team-add-${s.teamId}"]`);
  await expect(pick, "the team card offers people to add").toBeVisible({ timeout: 30_000 });
  const options = await pick.locator("option").allInnerTexts();
  const label = options.find((o) => o.includes(name));
  expect(label, `the picker offers the company's own person (${options.length} options)`).toBeTruthy();
  await pick.selectOption({ label: label! });
  const add = co.getByTestId(`team-invite-member-${s.teamId}`);
  await add.click();
  const code = co.getByTestId("team-invite-link").locator("code");
  const typed = co.getByTestId(`team-invite-email-${s.teamId}`);
  const fresher = async () => {
    // Never count() then innerText(): the previous link is still on screen for
    // a moment after "add", React removes it when the product asks for the
    // address, and innerText() then WAITS for a link that never comes back —
    // the poll hangs on that one call while the address field is visible
    // (CR-0a / T-3 flake, run 47275152452). allInnerTexts() reads what is
    // there now and never waits.
    const text = ((await code.allInnerTexts())[0] ?? "").trim();
    return text && text !== previousLink ? text : "";
  };
  // The owner may not be able to read the person's address; the product then
  // asks for it and the owner types it.
  const answered = await expect
    .poll(async () => (await fresher()) !== "" || (await typed.isVisible().catch(() => false)), { timeout: 30_000 })
    .toBe(true)
    .then(() => true)
    .catch(() => false);
  if (!answered) {
    // Say what the product said instead (synthetic names only), so a refusal
    // is read from the run and not guessed.
    const said = await co.getByTestId("team-brigades-msg").innerText().catch(() => "(no message)");
    const state = `picked=${await pick.inputValue()} add-disabled=${await add.isDisabled()}`;
    throw new Error(`no link and no address question after "add"; the product said: ${said} [${state}]`);
  }
  if ((await fresher()) === "") {
    await typed.fill(address);
    await add.click();
  }
  let link = "";
  await expect
    .poll(async () => (link = await fresher()), { message: "a fresh invitation link is shown", timeout: 30_000 })
    .not.toBe("");
  expect(link).toMatch(/\/[a-z]{2}\/invite\//);
  return link;
}

// ── T-3 ─────────────────────────────────────────────────────────────────────

test("T-3. a company owner creates a team and invites two of the company's people", async ({ browser }) => {
  const co = await fresh(browser, CO);
  await signUp(co, BASE, CO);
  await onboard(co, "hire", `Synthetic Teams Owner ${RUN}`);
  await setUpCompany(co, CO_ORG);
  s.coId = await userId(CO);
  const orgs = sql<{ id: string }>(
    `select id from public.organizations where owner_profile_id = ${lit(s.coId)} and organization_type <> 'team'`,
  );
  expect(orgs.length, "the setup created one organization").toBe(1);
  s.coOrgId = orgs[0]!.id;

  s.w1Id = await joinCompanyByLink(browser, co, W1, W1_NAME);
  s.w2Id = await joinCompanyByLink(browser, co, W2, W2_NAME);

  // The team is created on the company's people door.
  await co.goto(`${BASE}/en/dashboard/company/people`);
  await expect(co.getByTestId("team-brigades-panel")).toBeVisible({ timeout: 30_000 });
  await co.getByTestId("team-create-name").fill(TEAM);
  await co.getByTestId("team-create-submit").click();
  const card = co.locator('[data-testid^="team-brigade-"]', { hasText: TEAM });
  await expect(card, "the new team is listed without a reload").toBeVisible({ timeout: 30_000 });
  const teams = sql<{ id: string; organization_type: string }>(
    `select id, organization_type from public.organizations where display_name = ${lit(TEAM)}`,
  );
  expect(teams.length, "the team is stored once").toBe(1);
  expect(teams[0]!.organization_type).toBe("team");
  s.teamId = teams[0]!.id;
  expect(teamMembers(), "creating a team puts nobody in it").toEqual([]);

  // Two invitations, each a link the owner hands over. Nobody is a member yet.
  s.w1Link = await inviteToTeam(co, W1_NAME, W1, "");
  s.w2Link = await inviteToTeam(co, W2_NAME, W2, s.w1Link);
  expect(s.w2Link).not.toBe(s.w1Link);
  const invites = teamInvites();
  expect(invites.map((i) => i.invited_email).sort(), "one invitation per person").toEqual([W1, W2].sort());
  expect(invites.map((i) => i.status), "both wait for the person's own answer").toEqual(["pending", "pending"]);
  expect(teamMembers(), "an invitation is not a membership").toEqual([]);
});

// ── T-4 ─────────────────────────────────────────────────────────────────────

test("T-4. one invited person accepts and is in the team; the other declines and is not", async () => {
  expect(s.w2Link, "T-3 produced both links").toBeTruthy();
  const w1 = as(W1);
  const w2 = as(W2);
  await verifyEmail(w1, W1);
  await verifyEmail(w2, W2);

  await w1.goto(local(s.w1Link));
  await expect(w1.getByTestId("invite-page")).toBeVisible({ timeout: 30_000 });
  await expect(w1.getByTestId("invite-org"), "the invitation names the team").toContainText(TEAM);
  await w1.getByTestId("invite-accept").click();
  await w1.waitForURL((u) => !u.pathname.includes("/invite/"), { timeout: 30_000 });
  await expect.poll(() => teamMembers(), { message: "accepting makes the person a member", timeout: 30_000 }).toEqual([s.w1Id]);

  await w2.goto(local(s.w2Link));
  await expect(w2.getByTestId("invite-page")).toBeVisible({ timeout: 30_000 });
  await w2.getByTestId("invite-decline").click();
  await expect
    .poll(() => teamInvites().find((i) => i.invited_email === W2)?.status, {
      message: "the refusal is stored",
      timeout: 30_000,
    })
    .toBe("declined");

  const invites = teamInvites();
  const accepted = invites.find((i) => i.invited_email === W1);
  expect(accepted?.status).toBe("accepted");
  expect(accepted?.accepted_by_profile_id, "accepted by that person, nobody else").toBe(s.w1Id);
  expect(teamMembers(), "declining creates no membership").toEqual([s.w1Id]);

  // Both links are spent: neither can be used a second time.
  await w1.goto(local(s.w1Link));
  await expect(w1.getByTestId("invite-accepted-by-you").or(w1.getByTestId("invite-closed"))).toBeVisible({
    timeout: 30_000,
  });
  await w2.goto(local(s.w2Link));
  await expect(w2.getByTestId("invite-closed"), "a declined invitation is closed").toBeVisible({ timeout: 30_000 });
  await expect(w2.getByTestId("invite-accept")).toHaveCount(0);
  expect(teamMembers()).toEqual([s.w1Id]);
});

// ── T-5 ─────────────────────────────────────────────────────────────────────

test("T-5. the company sees its team with the member who accepted, and both of its workers", async () => {
  expect(s.teamId, "T-3 created the team").toBeTruthy();
  const co = as(CO);
  const errors = collectPageErrors(co);
  await co.goto(`${BASE}/en/dashboard/company/people`);
  // Exactly once, with evidence on a duplicate (the intermittent fault seen here).
  await expectRenderedOnce(co, `team-brigade-${s.teamId}`, errors, "T-5");
  const card = co.getByTestId(`team-brigade-${s.teamId}`);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card, "the member who accepted is on the team").toContainText(W1_NAME);
  const main = co.getByRole("main");
  await expect(main, "the worker who accepted is one of the company's people").toContainText(W1_NAME);
  await expect(main, "the worker who declined the TEAM is still the company's person").toContainText(W2_NAME);

  // The company's team structure, its own block on the people page (decision
  // 0034): company → team → member, and the person who declined listed outside
  // the teams (never dropped, never put in the team).
  await co.goto(`${BASE}/en/dashboard/company/people?view=menu`);
  // The structure card keeps the workspace it was made in (PR #4014): its
  // href and the page it opens name exactly this company, nothing else.
  const structureCard = co.getByTestId("company-people-structure-card");
  expectOrgBoundAddress(
    String(await structureCard.getAttribute("href")),
    /^\/en\/dashboard\/company\/people$/, "structure", s.coOrgId, "the structure card",
  );
  await structureCard.click();
  await expectOrgBoundPage(co, /^\/en\/dashboard\/company\/people$/, "structure", s.coOrgId, "the structure view");
  const tree = co.getByTestId("company-team-tree");
  await expect(tree).toBeVisible({ timeout: 30_000 });
  await expect(tree).toContainText(CO_ORG);
  await expect(tree).toContainText(TEAM);
  const teamNode = tree.locator("details").filter({ hasText: TEAM }).last();
  await expect(teamNode, "the member is under the team").toContainText(W1_NAME);
  await expect(teamNode, "a person who declined is not under the team").not.toContainText(W2_NAME);
  const outside = tree.locator("details").filter({ hasText: "Not in a team" }).last();
  await expect(outside, "the person who declined is listed outside the teams").toContainText(W2_NAME);
  await expect(outside).not.toContainText(W1_NAME);
  for (const width of [375, 768]) {
    await co.setViewportSize({ width, height: 900 });
    await expect(tree).toBeVisible();
    const overflow = await co.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `no sideways scroll on the people door at ${width}px`).toBeLessThanOrEqual(1);
  }
  await co.setViewportSize({ width: 1280, height: 800 });
});

// ── T-5b ────────────────────────────────────────────────────────────────────

test("T-5b. the owner names the member team lead; the choice survives a reload and the member sees it", async () => {
  const [membership] = sql<{ id: string }>(
    `select id from public.engagement_contexts
      where organization_id = ${lit(s.teamId)} and profile_id = ${lit(s.w1Id)} and status = 'active'`,
  );
  expect(membership?.id, "T-4 made the person a member").toBeTruthy();
  const stored = () =>
    sql<{ team_role: string | null }>(
      `select team_role from public.engagement_contexts where id = ${lit(membership!.id)}`,
    )[0]?.team_role ?? null;
  expect(stored(), "joining states no role").toBeNull();

  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/company/people`);
  const role = co.getByRole("main").getByTestId(`team-member-role-${membership!.id}`);
  // The page reveals streamed content after the load event: wait for the
  // control itself before touching it.
  await expect(role).toBeVisible({ timeout: 30_000 });
  await expect(role, "nobody is named yet").toHaveValue("member");
  await role.selectOption("lead");
  await expect.poll(stored, { message: "the lead is stored", timeout: 30_000 }).toBe("lead");
  await co.reload();
  await expect(role).toBeVisible({ timeout: 30_000 });
  await expect(role, "the choice is read back").toHaveValue("lead");

  // The member finds the label beside their own membership of the team, and
  // not beside their employment.
  const w1 = as(W1);
  await w1.goto(`${BASE}/en/dashboard/network`);
  const own = w1.getByRole("main").getByTestId(`network-engagement-${membership!.id}`);
  await expect(own).toBeVisible({ timeout: 30_000 });
  await expect(own).toContainText(TEAM);
  await expect(own.getByTestId("network-engagement-team-lead")).toHaveText("Team lead");
  await expect(w1.getByRole("main").getByTestId("network-engagement-team-lead")).toHaveCount(1);
});

// ── T-6 / T-7 ───────────────────────────────────────────────────────────────

test("T-6/T-7. the company assigns the team to a project; the project page names the team and its people", async () => {
  expect(teamMembers(), "T-4 left one member").toEqual([s.w1Id]);
  const co = as(CO);

  await co.goto(`${BASE}/en/dashboard/company/projects/new`);
  const form = co.getByRole("main");
  await form.getByTestId("project-name-input").fill(PROJECT);
  await form.getByTestId("project-create-submit").click();
  const ok = form.getByTestId("project-context-created");
  const err = form.getByTestId("project-create-error");
  await expect(ok.or(err)).toBeVisible({ timeout: 30_000 });
  if (await err.isVisible()) throw new Error(`project not created: ${await err.getAttribute("data-code")}`);
  const projects = sql<{ id: string }>(`select id from public.projects where title = ${lit(PROJECT)}`);
  expect(projects.length, "the project is stored once").toBe(1);
  s.projectId = projects[0]!.id;

  // The whole team, as ONE assignment, from the team's own card.
  await co.goto(`${BASE}/en/dashboard/company/people`);
  const card = co.getByTestId(`team-brigade-${s.teamId}`);
  await expect(card).toBeVisible({ timeout: 30_000 });
  const section = card.getByTestId("team-assign-section");
  if ((await section.getAttribute("open")) === null) await section.locator("summary").first().click();
  await section.getByTestId("team-assign-project").selectOption(s.projectId);
  await section.getByTestId("team-assign-submit").click();
  await expect(section.getByTestId("team-assign-ok"), "the assignment is accepted").toBeVisible({ timeout: 30_000 });
  const assignments = sql<{ id: string; ended_at: string | null }>(
    `select id, ended_at from public.team_assignments
      where team_org_id = ${lit(s.teamId)} and project_id = ${lit(s.projectId)}`,
  );
  expect(assignments.length, "ONE stored team assignment").toBe(1);
  expect(assignments[0]!.ended_at).toBeNull();
  expect(
    sql<{ n: number }>(
      `select count(*)::int as n from public.project_worker_assignments where project_id = ${lit(s.projectId)}`,
    )[0]?.n,
    "no per-person row is invented for a team member",
  ).toBe(0);

  // The project page: the person, their position line, and the structure
  // project → team → people — at five widths, in both themes.
  for (const theme of ["dark", "light"] as const) {
    await co.goto(`${BASE}/en/dashboard/projects/${s.projectId}`);
    await co.evaluate((t) => localStorage.setItem("theme", t), theme);
    for (const [width, height] of [
      [1440, 900],
      [768, 1024],
      [390, 844],
      [375, 667],
      [320, 640],
    ] as const) {
      const at = `${theme} ${width}px`;
      await co.setViewportSize({ width, height });
      await co.goto(`${BASE}/en/dashboard/projects/${s.projectId}`);
      const field = co.getByTestId("stadium-field");
      await expect(field, "the manager's project page").toBeVisible({ timeout: 30_000 });
      expect(await co.evaluate(() => document.documentElement.dataset.theme), `theme applied (${at})`).toBe(theme);
      const player = field.getByTestId("stadium-player").filter({ hasText: W1_NAME });
      await expect(player, "the team's member is on the project").toHaveCount(1);
      await expect(field, "a person who is not in the team is not on the project").not.toContainText(W2_NAME);
      await expect(player.getByTestId("stadium-player-teams"), "the person's card names the team").toContainText(TEAM);
      await expect(
        // The position line is the shared identity card's own profession line.
        player.getByTestId("identity-card-professions"),
        "the card carries a position line (the person's profession, or that none is set)",
      ).not.toBeEmpty();
      const tree = co.getByTestId("stadium-structure");
      await expect(tree, `the structure is shown (${at})`).toBeVisible();
      await expect(tree.getByTestId("stadium-team"), "one team on this project").toHaveCount(1);
      await expect(tree.getByTestId("stadium-team")).toContainText(TEAM);
      await expect(tree.getByTestId("stadium-team-member"), "the team's one member").toHaveCount(1);
      await expect(tree.getByTestId("stadium-team-member")).toBeVisible();
      await expect(tree.getByTestId("stadium-team-member")).toContainText(W1_NAME);
      await expect(tree.getByTestId("stadium-individual"), "nobody is assigned one by one").toHaveCount(0);
      await expect(co.getByTestId("stadium-teams-unavailable")).toHaveCount(0);
      // The text is readable against its background in this theme: the team
      // name's colour is not the colour behind it.
      const colours = await tree.getByTestId("stadium-team").evaluate((el) => {
        let bg = "rgba(0, 0, 0, 0)";
        for (let n: Element | null = el; n; n = n.parentElement) {
          const c = getComputedStyle(n).backgroundColor;
          if (c !== "rgba(0, 0, 0, 0)" && c !== "transparent") {
            bg = c;
            break;
          }
        }
        return { fg: getComputedStyle(el).color, bg };
      });
      expect(colours.fg, `text differs from its background (${at})`).not.toBe(colours.bg);
      const overflow = await co.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `no sideways scroll (${at})`).toBeLessThanOrEqual(1);
    }
  }

  // Keyboard: the team node closes and opens from its summary with Enter.
  await co.setViewportSize({ width: 1280, height: 800 });
  await co.goto(`${BASE}/en/dashboard/projects/${s.projectId}`);
  const teamSummary = co
    .getByTestId("stadium-structure")
    .locator("summary")
    .filter({ has: co.getByTestId("stadium-team") })
    .last();
  // The page streams: its content is shown up to 300 ms after the load event, and focus() on a node
  // that is not shown yet does nothing, so the key would be lost.
  await expect(teamSummary).toBeVisible({ timeout: 30_000 });
  await teamSummary.focus();
  await expect(teamSummary).toBeFocused();
  await co.keyboard.press("Enter");
  await expect(co.getByTestId("stadium-team-member"), "Enter closes the team").toBeHidden();
  await co.keyboard.press("Enter");
  await expect(co.getByTestId("stadium-team-member"), "Enter opens it again").toBeVisible();
  await co.setViewportSize({ width: 1280, height: 800 });

  // The link under the section opens the place where teams are changed.
  await co.getByTestId("stadium-teams-manage").click();
  await co.waitForURL(/\/en\/dashboard\/projects(#.*)?$/, { timeout: 30_000 });
  await expect(co.locator("#project-teams")).toBeAttached({ timeout: 30_000 });
});

test("T-7b. the project opens from the map, and coming back keeps the projects layer", async () => {
  expect(s.projectId, "T-6 created the project").toBeTruthy();
  const co = as(CO);
  // The project form asks no place; a placed project is this walk's own fixture.
  sqlExec(`update public.projects set country = 'NL', city = 'Utrecht' where id = ${lit(s.projectId)}`);

  for (const width of [375, 1280]) {
    await co.setViewportSize({ width, height: 812 });
    await co.goto(`${BASE}/en/dashboard/market-map`);
    const world = co.getByTestId("market-map-world");
    await world.getByTestId("world-layer-projects").click();
    const link = world.getByTestId("world-project-link").filter({ hasText: PROJECT });
    await expect(link, "the project is listed at its place, without touching a marker").toBeVisible({ timeout: 30_000 });
    expect((await link.boundingBox())!.height, "a finger can hit it").toBeGreaterThanOrEqual(44);
    await expect(link, "the link names the project's own organization").toHaveAttribute("href", new RegExp(`[?&]org=${s.coOrgId}(?:&|$)`));
    await link.click();
    await co.waitForURL((url) => url.pathname === `/en/dashboard/projects/${s.projectId}`, { timeout: 30_000 });
    await expect(co.getByTestId("project-stadium")).toBeVisible({ timeout: 30_000 });
    await co.goBack();
    await expect(co.getByTestId("world-layer-projects"), "the same layer is open again").toHaveAttribute("aria-pressed", "true", {
      timeout: 30_000,
    });
    await expect(co.getByTestId("world-project-link").filter({ hasText: PROJECT })).toBeVisible({ timeout: 30_000 });
  }
});

// ── T-8 ─────────────────────────────────────────────────────────────────────

test("T-8. the organization's CV lists its project, and the project leads back to the organization", async () => {
  expect(s.projectId, "T-6 created the project").toBeTruthy();
  const co = as(CO);

  // The project page names its organization, one door away.
  await co.goto(`${BASE}/en/dashboard/projects/${s.projectId}`);
  const back = co.getByTestId("project-organization-link");
  await expect(back).toBeVisible({ timeout: 30_000 });
  await back.click();
  await co.waitForURL(/\/en\/dashboard\/company\/history/, { timeout: 30_000 });

  // The organization's history carries its projects even with no imported
  // history at all — a company's track record is what it ran.
  const projects = co.getByTestId("company-work-history-projects");
  await expect(projects).toBeVisible({ timeout: 30_000 });
  const row = projects.locator(`[data-testid="company-work-history-project"][data-project="${s.projectId}"]`);
  await expect(row).toContainText(PROJECT);
  // No person and no hours ride on the organization's project list.
  for (const name of [W1_NAME, W2_NAME]) await expect(projects).not.toContainText(name);
  await row.click();
  await co.waitForURL(new RegExp(`/en/dashboard/projects/${s.projectId}`), { timeout: 30_000 });
});

test("T-8b. the organization's CV carries its people's journal work as one figure, with no name", async () => {
  expect(s.coOrgId && s.w1Id, "the company and its worker exist").toBeTruthy();
  // The worker's engagement with THE COMPANY (they are also in its team, a
  // second organization): the contract files an entry under an organization
  // only through its engagement.
  const engagement = sql<{ id: string }>(
    `select id from public.engagement_contexts
      where profile_id = ${lit(s.w1Id)} and organization_id = ${lit(s.coOrgId)}
        and relationship_slug = 'employee' and status = 'active'`,
  )[0]?.id;
  expect(engagement, "the worker is the company's employee").toBeTruthy();

  // A synthetic worker records one day of work. With two organizations the
  // form does not guess (Rule C): the person chooses the company.
  const w = as(W1);
  await w.goto(`${BASE}/en/dashboard/journal`);
  const main = w.getByRole("main");
  await main.getByTestId("journal-quick-record-text").fill(`Prepared the banquet cold kitchen, 6 hours (${RUN})`);
  await main.getByTestId("journal-quick-record-understand").click();
  await expect(main.getByTestId("worklog-flow")).toBeVisible({ timeout: 30_000 });
  const context = main.getByTestId("worklog-context");
  await expect(context, "two organizations: the form asks which one").toBeVisible({ timeout: 30_000 });
  await context.selectOption(engagement!);
  // The company's project, if the form asks (one project is filed on its own).
  const project = main.getByTestId("worklog-project");
  if (await project.isVisible()) {
    const values = await project.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    await project.selectOption(values.includes(s.projectId) ? s.projectId : "none");
  }
  await main.getByTestId("worklog-save").click();
  await main.getByTestId("worklog-confirm").click({ timeout: 30_000 });
  const done = main.getByTestId("worklog-done");
  await expect(done.or(main.getByTestId("worklog-error")).or(main.getByTestId("worklog-blocked"))).toBeVisible({
    timeout: 30_000,
  });
  await expect(done, "the journal entry is saved").toBeVisible();

  // The entry is the company's through the worker's engagement, and nobody
  // has approved it yet.
  const held =
    sql<{ n: number }>(
      `select count(*)::int as n from public.journal_entries j
         join public.engagement_contexts e on e.id = j.engagement_context_id
        where e.organization_id = ${lit(s.coOrgId)}
          and j.deleted_at is null and j.superseded_by is null`,
    )[0]?.n ?? 0;
  expect(held, "the entry is filed under the company").toBeGreaterThanOrEqual(1);

  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/company/history`);
  await expect(co.getByTestId("company-work-history")).toBeVisible({ timeout: 30_000 });
  // The read works under the company's own session: never "could not be read".
  await expect(co.getByTestId("company-work-history-journal-unavailable")).toHaveCount(0);
  const journal = co.getByTestId("company-work-history-journal");
  await expect(journal).toBeVisible();
  await expect(journal).toHaveAttribute("data-people", "1");
  // Recorded, not confirmed: the organization has not approved it.
  await expect(journal).toHaveAttribute("data-confirmed-hours", "0");
  expect(Number(await journal.getAttribute("data-hours")), "the recorded hours reach the figure").toBeGreaterThan(0);
  await expect(co.getByTestId("company-work-history-journal-basis")).toContainText(String(held));
  // One aggregate: no person is named on the organization's figure.
  for (const name of [W1_NAME, W2_NAME]) await expect(journal).not.toContainText(name);
});

// ── T-14 ────────────────────────────────────────────────────────────────────

test("T-14. another organization sees neither the team, its people nor the project", async ({ browser }) => {
  expect(s.projectId, "T-6 created the project").toBeTruthy();
  const out = await fresh(browser, OUT);
  await signUp(out, BASE, OUT);
  await onboard(out, "hire", `Synthetic Teams Outsider ${RUN}`);
  await setUpCompany(out, OUT_ORG);

  await out.goto(`${BASE}/en/dashboard/company/people`);
  // Scoped to <main>: while a section streams in, React can briefly hold a
  // second, hidden copy outside it (CI 2026-11-16, strict-mode match of two).
  await expect(out.getByRole("main").getByTestId("team-brigades-panel")).toBeVisible({ timeout: 30_000 });
  const people = (await out.getByRole("main").textContent()) ?? "";
  for (const secret of [TEAM, W1_NAME, W2_NAME, CO_ORG]) expect(people).not.toContain(secret);

  await out.goto(`${BASE}/en/dashboard/projects/${s.projectId}`);
  await expect(out.getByTestId("stadium-not-authorized"), "the project page refuses a stranger").toBeVisible({
    timeout: 30_000,
  });
  const page = (await out.getByRole("main").textContent()) ?? "";
  for (const secret of [TEAM, W1_NAME, PROJECT]) expect(page).not.toContain(secret);

  // The outsider's OWN project at the same place proves the layer was really read.
  const ownProject = `QA-SYNTHETIC Outsider site ${RUN}`;
  sqlExec(`insert into public.projects (organization_id, title, country, city)
    select id, ${lit(ownProject)}, 'NL', 'Utrecht' from public.organizations where owner_profile_id = ${lit(await userId(OUT))} and organization_type <> 'team'`);
  await out.goto(`${BASE}/en/dashboard/market-map?layer=projects`);
  await expect(out.getByTestId("world-layer-projects")).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(out.getByTestId("world-project-link").filter({ hasText: ownProject }), "their own project is there").toBeVisible({ timeout: 30_000 });
  await expect(out.getByTestId("world-project-link").filter({ hasText: PROJECT }), "a stranger's map has no such project").toHaveCount(0);

  // The same answer from the database itself, as the outsider's own session.
  expect(await readAs(OUT, `organizations?id=eq.${s.teamId}&select=id`), "team row").toEqual([]);
  expect(await readAs(OUT, `team_assignments?project_id=eq.${s.projectId}&select=id`), "team assignment").toEqual([]);
  expect(await readAs(OUT, `projects?id=eq.${s.projectId}&select=id`), "project").toEqual([]);
  expect(
    await readAs(OUT, `engagement_contexts?organization_id=eq.${s.teamId}&select=id`),
    "team memberships",
  ).toEqual([]);
  expect(
    await readAs(OUT, `invitations?organization_id=eq.${s.teamId}&select=id`),
    "team invitations",
  ).toEqual([]);
});

// ── T-14b ───────────────────────────────────────────────────────────────────

/** What ONE person gets on the project's three manager doors. */
type Answer = "manager" | "worker" | "none";

/** Stand as a person does after a role and workspace switch: the acting role
 *  they hold and the workspace they chose (null = personal). The browser's own
 *  pointer is dropped, so the stored choice alone decides. */
async function standAs(address: string, role: "worker" | "company", orgId: string | null): Promise<void> {
  const id = lit(await userId(address));
  sqlExec(`insert into public.profile_roles (profile_id, role) values (${id}, ${lit(role)}) on conflict do nothing;
    update public.profiles set active_role = ${lit(role)}, active_organization_id = ${orgId ? lit(orgId) : "null"} where id = ${id};`);
  await people.get(address)!.ctx.clearCookies({ name: "lm_active_workspace" });
}

async function expectProjectDoors(address: string, answer: Answer, at: string, org?: string): Promise<void> {
  const page = as(address);
  const main = page.getByRole("main");
  const query = org ? `?org=${encodeURIComponent(org)}` : "";
  const project = `${BASE}/en/dashboard/projects/${s.projectId}`;
  const csv = await page.request.get(`${project}/operations/report${query}`);

  if (answer === "manager") {
    await page.goto(`${project}${query}`);
    await expect(main.getByTestId("project-stadium"), `${at}: the manager's project page`).toBeVisible({ timeout: 30_000 });
    await page.goto(`${project}/operations${query}`);
    await expect(main.getByTestId("ops-centre-header"), `${at}: the operations board`).toBeVisible({ timeout: 30_000 });
    expect(csv.status(), `${at}: the CSV export`).toBe(200);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    expect((await csv.text()).trim().split("\r\n").length, `${at}: the header and the one person on the project`).toBe(2);
    return;
  }

  const shown = answer === "worker" ? "worker-project-view" : "stadium-not-authorized";
  await page.goto(`${project}${query}`);
  await expect(main.getByTestId(shown), `${at}: the project page`).toBeVisible({ timeout: 30_000 });
  await expect(main.getByTestId("project-stadium"), `${at}: no manager's page`).toHaveCount(0);
  await page.goto(`${project}/operations${query}`);
  // An assigned worker is led from the board to their own view of the project.
  await expect(main.getByTestId(answer === "worker" ? shown : "ops-not-authorized"), `${at}: operations`).toBeVisible({
    timeout: 30_000,
  });
  await expect(main.getByTestId("ops-centre-header"), `${at}: no operations board`).toHaveCount(0);
  if (answer === "none") await expect(main, `${at}: the project is not named`).not.toContainText(PROJECT);
  expect(csv.status(), `${at}: the CSV export`).toBe(403);
  expect(await csv.text(), `${at}: no data in the refusal`).toBe('{"error":"forbidden"}');
}

/** A link naming a workspace the person does not stand in: both pages answer
 *  with the workspace notice INSTEAD of the project. */
async function expectWorkspaceNotice(address: string, org: string, notice: string, at: string): Promise<void> {
  const page = as(address);
  const main = page.getByRole("main");
  for (const path of ["", "/operations"]) {
    await page.goto(`${BASE}/en/dashboard/projects/${s.projectId}${path}?org=${org}`);
    await expect(main.getByTestId(notice), `${at}${path}`).toBeVisible({ timeout: 30_000 });
    for (const door of ["project-stadium", "ops-centre-header", "worker-project-view"]) {
      await expect(main.getByTestId(door), `${at}${path}: ${door}`).toHaveCount(0);
    }
    await expect(main, `${at}${path}: the project is not named`).not.toContainText(PROJECT);
  }
}

test("T-14b. the project page, operations and the CSV follow the right to THIS project, not the role or workspace in use", async () => {
  test.setTimeout(600_000);
  expect(s.projectId, "T-6 created the project").toBeTruthy();
  const outId = await userId(OUT);
  const [outOrg] = sql<{ id: string }>(
    `select id from public.organizations where owner_profile_id = ${lit(outId)} and organization_type <> 'team'`,
  );
  expect(outOrg?.id, "T-14 created the outsider's company").toBeTruthy();

  await test.step("a real manager acting as a worker keeps the manager's doors", async () => {
    // An ordinary employee who is not on the project has none of them.
    await standAs(W2, "worker", s.coOrgId);
    await expectProjectDoors(W2, "none", "an employee who is not on the project");

    sqlExec(`insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
      values (${lit(s.coOrgId)}, ${lit(s.w2Id)}, 'manager', 'active', now(), 'test:teams-projects')`);
    await expectProjectDoors(W2, "manager", "manager, worker role, the company's workspace", s.coOrgId);
    await standAs(W2, "worker", null);
    await expectProjectDoors(W2, "manager", "manager, worker role, personal workspace");
    await expectWorkspaceNotice(W2, s.coOrgId, "workspace-link-changed", "a link to their company from the personal workspace");
    await expectWorkspaceNotice(W2, outOrg!.id, "workspace-link-unavailable", "a link naming someone else's company");

    // The right ends with the membership, whatever role they act in.
    sqlExec(`update public.company_memberships set status = 'revoked', revoked_at = now()
      where organization_id = ${lit(s.coOrgId)} and profile_id = ${lit(s.w2Id)} and source = 'test:teams-projects'`);
    for (const role of ["worker", "company"] as const) {
      await standAs(W2, role, s.coOrgId);
      await expectProjectDoors(W2, "none", `a former manager acting as ${role}`);
    }
    await standAs(W2, "worker", null);
  });

  await test.step("an assigned worker acting as a company gets only their own view", async () => {
    // They also run a company of their own.
    const ownOrg = sql<{ id: string }>(`select gen_random_uuid() as id`)[0]!.id;
    sqlExec(`insert into public.organizations (id, owner_profile_id, organization_type, display_name)
      values (${lit(ownOrg)}, ${lit(s.w1Id)}, 'company', ${lit(`QA-SYNTHETIC Cook's own company ${RUN}`)})`);
    await standAs(W1, "company", s.coOrgId);
    await expectProjectDoors(W1, "worker", "worker, company role, the project's company", s.coOrgId);
    await standAs(W1, "company", ownOrg);
    await expectProjectDoors(W1, "worker", "worker, company role, their own company", ownOrg);
    await expectWorkspaceNotice(W1, s.coOrgId, "workspace-link-changed", "a link to the project's company from their own");
    await standAs(W1, "worker", null);
    await expectProjectDoors(W1, "worker", "worker, worker role, personal workspace");
  });

  await test.step("a stranger gets nothing in any role, and naming the company in the link changes nothing", async () => {
    for (const [role, org] of [["company", outOrg!.id], ["worker", null]] as const) {
      await standAs(OUT, role, org);
      await expectProjectDoors(OUT, "none", `a stranger acting as ${role}`);
      await expectWorkspaceNotice(OUT, s.coOrgId, "workspace-link-unavailable", `a stranger acting as ${role} names the company`);
      const csv = await as(OUT).request.get(
        `${BASE}/en/dashboard/projects/${s.projectId}/operations/report?org=${s.coOrgId}`,
      );
      expect(csv.status(), `a stranger acting as ${role}: the CSV with the company's id`).toBe(403);
    }
  });

  await test.step("the owner keeps every door in both roles", async () => {
    await standAs(CO, "worker", null);
    await expectProjectDoors(CO, "manager", "owner, worker role, personal workspace");
    await standAs(CO, "company", s.coOrgId);
    await expectProjectDoors(CO, "manager", "owner, company role", s.coOrgId);
  });
});

// ── T-R ─────────────────────────────────────────────────────────────────────

test("T-R. the owner removes ONE member: the team stays, the history stays, the person leaves the project", async () => {
  expect(teamMembers(), "T-4 left one member").toEqual([s.w1Id]);
  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/company/people`);
  const card = co.getByTestId(`team-brigade-${s.teamId}`);
  await expect(card).toBeVisible({ timeout: 30_000 });
  const [membership] = sql<{ id: string }>(
    `select id from public.engagement_contexts
      where organization_id = ${lit(s.teamId)} and profile_id = ${lit(s.w1Id)} and status = 'active'`,
  );
  expect(membership?.id, "the member's team membership").toBeTruthy();
  const row = card.getByTestId(`team-member-${membership!.id}`);
  await expect(row).toContainText(W1_NAME);

  // The repeated removal controls also identify the person to screen readers.
  const removal = row.getByTestId(`team-member-remove-${membership!.id}`);
  expect(await removal.getAttribute("aria-label")).toContain(W1_NAME);
  // Two steps: the first press only asks; cancelling changes nothing.
  await row.getByTestId(`team-member-remove-${membership!.id}`).click();
  await expect(row, "the question names the person and what happens").toContainText(W1_NAME);
  await row.getByRole("button", { name: "Cancel" }).click();
  expect(teamMembers(), "cancel removes nobody").toEqual([s.w1Id]);

  await row.getByTestId(`team-member-remove-${membership!.id}`).click();
  await row.getByRole("button", { name: "Yes, remove" }).click();
  await expect.poll(() => teamMembers(), { message: "the membership is ended", timeout: 30_000 }).toEqual([]);

  // Ended, not deleted: the row and the accepted invitation are history.
  const after = sql<{ status: string; ended_at: string | null }>(
    `select status, ended_at from public.engagement_contexts where id = ${lit(membership!.id)}`,
  );
  expect(after.length, "the membership row still exists").toBe(1);
  expect(after[0]!.status).toBe("ended");
  expect(after[0]!.ended_at).toBeTruthy();
  expect(teamInvites().find((i) => i.invited_email === W1)?.status, "the invitation history is untouched").toBe(
    "accepted",
  );
  // The team itself and the person's place in the COMPANY are untouched.
  expect(
    sql<{ n: number }>(`select count(*)::int as n from public.organizations where id = ${lit(s.teamId)}`)[0]?.n,
  ).toBe(1);
  expect(
    sql<{ n: number }>(
      `select count(*)::int as n from public.engagement_contexts
        where profile_id = ${lit(s.w1Id)} and organization_id = ${lit(s.coOrgId)} and status = 'active'`,
    )[0]?.n,
    "still the company's employee",
  ).toBe(1);

  await co.goto(`${BASE}/en/dashboard/company/people`);
  await expect(co.getByTestId(`team-brigade-${s.teamId}`), "the team is still listed").toBeVisible({ timeout: 30_000 });
  await expect(co.getByTestId(`team-member-${membership!.id}`)).toHaveCount(0);

  // The team is still on the project; the removed person is no longer there through it.
  await co.goto(`${BASE}/en/dashboard/projects/${s.projectId}`);
  const tree = co.getByTestId("stadium-structure");
  await expect(tree).toBeVisible({ timeout: 30_000 });
  await expect(tree.getByTestId("stadium-team")).toContainText(TEAM);
  await expect(tree.getByTestId("stadium-team-member")).toHaveCount(0);
  await expect(co.getByTestId("stadium-field")).not.toContainText(W1_NAME);
});

// ── T-9 ─────────────────────────────────────────────────────────────────────

test("T-9. the owner states a directly assigned person's role on the project; a reload keeps it and the person sees it", async () => {
  expect(s.projectId, "T-6 created the project").toBeTruthy();
  const ROLE = `Pastry station ${RUN}`;
  const co = as(CO);

  // The assign form offers the company's worker roster. Joining by the link in
  // T-3 made the person an employee only, so the roster row is this walk's own
  // fixture; the assignment itself goes through the product's form.
  sqlExec(`insert into public.company_workers (company_id, worker_id, status)
    select o.legacy_company_id, w.id, 'active' from public.organizations o, public.workers w
     where o.id = ${lit(s.coOrgId)} and w.profile_id = ${lit(s.w2Id)}
    on conflict (company_id, worker_id) do update set status = 'active'`);

  // The person is put on the project one by one, not through a team.
  await co.goto(`${BASE}/en/dashboard/projects`);
  const assign = co.getByRole("main").getByTestId("project-assign");
  await expect(assign).toBeVisible({ timeout: 60_000 });
  await assign.getByTestId("assign-project-select").selectOption(s.projectId);
  await assign.getByTestId("assign-worker-select").selectOption(s.w2Id);
  await assign.getByTestId("assign-worker-submit").click();
  const assignment = () =>
    sql<{ worker_id: string; project_role: string | null }>(
      `select a.worker_id, a.project_role from public.project_worker_assignments a
         join public.workers w on w.id = a.worker_id
        where a.project_id = ${lit(s.projectId)} and w.profile_id = ${lit(s.w2Id)} and a.status = 'active'`,
    );
  await expect
    .poll(() => assignment().map((a) => a.project_role), { message: "assigned, with no role stated", timeout: 30_000 })
    .toEqual([null]);
  const workerId = assignment()[0]!.worker_id;

  // The role is typed in the panel that opens under the person's card.
  const field = co.getByRole("main").getByTestId("stadium-field");
  const role = field.getByTestId("team-person-role");
  const openPerson = async () => {
    const card = field.getByTestId(`stadium-player-open-${workerId}`);
    await expect(card).toBeVisible({ timeout: 30_000 });
    // Pressed again only while the card is still closed (a press that came
    // before the page was ready).
    await expect(async () => {
      if ((await card.getAttribute("aria-expanded")) !== "true") await card.click();
      await expect(role).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
  };
  await co.goto(`${BASE}/en/dashboard/projects/${s.projectId}`);
  await openPerson();
  await expect(role.getByLabel("Role on this project")).toHaveValue("");
  await role.getByLabel("Role on this project").fill(ROLE);
  await role.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() => assignment().map((a) => a.project_role), { message: "the role is stored", timeout: 30_000 })
    .toEqual([ROLE]);

  await co.reload();
  await expect(field.getByTestId("stadium-player").filter({ hasText: W2_NAME }), "the card names the role").toContainText(
    ROLE,
    { timeout: 30_000 },
  );
  await openPerson();
  await expect(role.getByLabel("Role on this project"), "the role is read back").toHaveValue(ROLE);

  // The person reads it on their own view of the project.
  const w2 = as(W2);
  await w2.goto(`${BASE}/en/dashboard/projects/${s.projectId}`);
  await expect(w2.getByRole("main").getByTestId("worker-project-view")).toBeVisible({ timeout: 30_000 });
  await expect(w2.getByRole("main").getByTestId("worker-project-role")).toHaveText(`Your role: ${ROLE}`);
});
