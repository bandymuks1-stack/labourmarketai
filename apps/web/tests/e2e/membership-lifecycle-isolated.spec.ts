import { expect, test, type Browser, type Page } from "@playwright/test";

import { BASE, isolatedStack, lit, onboard, setUpCompany, signUp, sql, stackMailLink, userId } from "./isolated-web-a-helpers";

/**
 * MEMBERSHIP LIFECYCLE in the real UI (journey matrix 2026-12-13, lane L1:
 * rows I05, I06, O01, O02, O05, O07), on the THROWAWAY local stack of
 * signup-isolated.yml. Synthetic people only; every step goes through the
 * door the person reaches with their OWN session, and the stored row is read
 * back from the local database.
 *
 * Ported from the seeded-fixture proofs that no workflow ran
 * (m-p0-4-membership-commands, m-p0-5-durable-workspace,
 * w9-membership-revocation): the same journeys, on accounts this walk creates.
 *
 *   ML-1 the owner invites a registered person from Settings (role-specific
 *        form); the directory lists the pending seat;
 *   ML-2 the owner CANCELS the pending invitation: the row is closed, the
 *        person sees no invitation, nothing is granted;
 *   ML-3 the person DECLINES a new invitation: history kept, nothing granted,
 *        the switcher offers no organization;
 *   ML-4 the person accepts a third invitation: the organization appears in
 *        the switcher, a switch survives a reload, and a plain member sees
 *        the directory without administration controls;
 *   ML-5 the owner RENAMES the organization through the company form: the
 *        member's switcher reads the new name;
 *   ML-6 a FORGED workspace cookie naming a foreign organization selects
 *        nothing (fails closed);
 *   ML-7 the member LEAVES the organization: the row is closed with history,
 *        the stale workspace fails closed and the switcher drops it.
 */

test.skip(!isolatedStack(), "local stack only (SIGNUP_ISOLATED=1, app and Supabase on 127.0.0.1)");
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const RUN = Date.now().toString(36);
const OWNER = `ml-owner-${RUN}@example.test`;
const PERSON = `ml-person-${RUN}@example.test`;
const STRANGER = `ml-stranger-${RUN}@example.test`;
const ORG = `Synthetic Membership Co ${RUN}`;
const ORG_RENAMED = `Synthetic Renamed Co ${RUN}`;
const FOREIGN = `Synthetic Foreign Co ${RUN}`;
const SETTINGS = "/en/dashboard/company/settings";
const START = "/en/dashboard/start";
const COOKIE = "lm_active_workspace";

const state = { orgId: "", foreignOrgId: "", personId: "" };
const pages: { owner?: Page; person?: Page } = {};

async function fresh(browser: Browser): Promise<Page> {
  return (await browser.newContext({ timezoneId: "UTC", viewport: { width: 1280, height: 900 } })).newPage();
}

/**
 * The mailbox proof a membership invitation needs: membership_invite_v1 finds
 * the person only by a VERIFIED address (email_verified_boundary_v1), so the
 * person confirms it through the local stack's own mail catcher.
 */
async function verifyEmail(page: Page, address: string): Promise<void> {
  await page.goto(`${BASE}/en/dashboard/network`);
  const prompt = page.getByTestId("network-email-unverified");
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  await prompt.getByTestId("verify-email-send").click();
  await expect(prompt.getByTestId("verify-email-sent")).toBeVisible({ timeout: 30_000 });
  await page.goto(await stackMailLink(address));
  await page.waitForURL((u) => !u.pathname.includes("/auth/callback"), { timeout: 60_000 });
}

type Row = { id: string; status: string; role: string };
function rowsOf(profileId: string): Row[] {
  return sql<Row>(
    `select id, status, role from public.company_memberships
      where organization_id = ${lit(state.orgId)} and profile_id = ${lit(profileId)}
      order by created_at`,
  );
}

/** Make `orgId` the active workspace through the chip, when it is not already. */
async function ensureWorkspace(page: Page, orgId: string, name: string): Promise<void> {
  const chip = page.getByTestId("workspace-chip");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  if ((await chip.innerText()).includes(name)) return;
  await page.waitForLoadState("networkidle").catch(() => {});
  const option = page.getByTestId(`workspace-option-${orgId}`);
  // A click that lands before hydration opens nothing: retried until the menu shows.
  await expect(async () => {
    if (!(await option.isVisible().catch(() => false))) await chip.getByRole("button").first().click();
    await expect(option).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
  await option.click();
  await expect(chip).toContainText(name, { timeout: 30_000 });
}

/** Submit one form button and wait for its status line; retried while the page hydrates. */
async function submitUntil(page: Page, button: string, result: string, text: string | RegExp): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => {});
  const status = page.getByTestId(result);
  await expect(async () => {
    if (!(await status.isVisible().catch(() => false))) await page.getByTestId(button).click({ timeout: 5_000 });
    await expect(status).toContainText(text, { timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
}

/** The owner invites PERSON as a plain member from the organization's Settings. */
async function invite(owner: Page): Promise<string> {
  await owner.goto(`${BASE}${START}`);
  await ensureWorkspace(owner, state.orgId, ORG);
  await owner.goto(`${BASE}${SETTINGS}`);
  await expect(owner.getByTestId("org-members-invite-form")).toBeVisible({ timeout: 30_000 });
  await owner.waitForLoadState("networkidle").catch(() => {});
  await owner.getByTestId("org-members-invite-email").fill(PERSON);
  await owner.getByTestId("org-members-invite-role").selectOption("member");
  await submitUntil(owner, "org-members-invite-submit", "org-members-invite-result", "Invitation created");
  const pending = rowsOf(state.personId).filter((r) => r.status === "invited");
  expect(pending, "exactly one pending seat for the person").toHaveLength(1);
  expect(pending[0]!.role).toBe("member");
  return pending[0]!.id;
}

test("ML-1. the owner invites a registered person; the directory lists the pending seat", async ({ browser }) => {
  // A foreign organization the person never joins (ML-6).
  const stranger = await fresh(browser);
  await signUp(stranger, BASE, STRANGER);
  await onboard(stranger, "hire", "Synthetic Foreign Owner");
  await setUpCompany(stranger, FOREIGN);
  const [foreign] = sql<{ id: string }>(
    `select id from public.organizations where owner_profile_id = ${lit(await userId(STRANGER))} and organization_type = 'company'`,
  );
  expect(foreign?.id, "the foreign organization").toBeTruthy();
  state.foreignOrgId = foreign!.id;
  await stranger.context().close();

  const person = await fresh(browser);
  await signUp(person, BASE, PERSON);
  await onboard(person, "work", "Synthetic Member Person");
  await person.waitForURL(/\/en\/dashboard/, { timeout: 60_000 });
  await verifyEmail(person, PERSON);
  state.personId = await userId(PERSON);
  pages.person = person;

  const owner = await fresh(browser);
  await signUp(owner, BASE, OWNER);
  await onboard(owner, "hire", "Synthetic Membership Owner");
  await setUpCompany(owner, ORG);
  const [org] = sql<{ id: string }>(
    `select id from public.organizations where owner_profile_id = ${lit(await userId(OWNER))} and organization_type = 'company'`,
  );
  expect(org?.id, "the owner's organization").toBeTruthy();
  state.orgId = org!.id;
  pages.owner = owner;

  const membershipId = await invite(owner);
  await owner.reload();
  await expect(owner.getByTestId(`org-member-invited-${membershipId}`)).toBeVisible({ timeout: 30_000 });
});

test("ML-2. the owner cancels the pending invitation; nothing reaches the person", async () => {
  const owner = pages.owner!;
  const [pending] = rowsOf(state.personId).filter((r) => r.status === "invited");
  expect(pending, "the pending seat from ML-1").toBeTruthy();
  await submitUntil(owner, `org-member-cancel-${pending!.id}`, "org-members-row-result", "Invitation cancelled");
  const rows = rowsOf(state.personId);
  expect(rows.filter((r) => r.status === "invited" || r.status === "active"), "no live seat is left").toHaveLength(0);
  expect(rows.find((r) => r.id === pending!.id)?.status, "the cancelled row stays as history").toBe("revoked");

  const person = pages.person!;
  await person.goto(`${BASE}${START}`);
  await expect(person.getByTestId("activity-setup-hub")).toBeVisible({ timeout: 60_000 });
  await expect(person.getByTestId("membership-invitations-panel")).toHaveCount(0);
  await expect(person.getByTestId("workspace-chip")).not.toContainText(ORG);
});

test("ML-3. the person declines an invitation; history is kept and nothing is granted", async () => {
  const membershipId = await invite(pages.owner!);
  const person = pages.person!;
  await person.goto(`${BASE}${START}`);
  const panel = person.getByTestId("membership-invitations-panel");
  await expect(panel).toBeVisible({ timeout: 60_000 });
  await expect(panel).toContainText(ORG);
  await submitUntil(person, `membership-decline-${membershipId}`, "membership-invitations-result", "Invitation declined");

  const rows = rowsOf(state.personId);
  expect(rows.find((r) => r.id === membershipId)?.status, "the declined row stays as history").toBe("revoked");
  expect(rows.filter((r) => r.status === "active"), "no seat was granted").toHaveLength(0);
  await person.goto(`${BASE}${START}`);
  const chip = person.getByTestId("workspace-chip");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await expect(chip).not.toContainText(ORG);
  await expect(chip.getByRole("button"), "the switcher offers no organization").toHaveCount(0);
});

test("ML-4. the person accepts; the organization joins the switcher and a switch survives a reload", async () => {
  const membershipId = await invite(pages.owner!);
  const person = pages.person!;
  await person.goto(`${BASE}${START}`);
  await expect(person.getByTestId("membership-invitations-panel")).toContainText(ORG, { timeout: 60_000 });
  await submitUntil(person, `membership-accept-${membershipId}`, "membership-invitations-result", "Invitation accepted");
  expect(rowsOf(state.personId).find((r) => r.id === membershipId)?.status).toBe("active");

  await person.goto(`${BASE}${START}`);
  await ensureWorkspace(person, state.orgId, ORG);
  await person.reload();
  await expect(person.getByTestId("workspace-chip")).toContainText(ORG, { timeout: 60_000 });

  // A plain member: the directory, no administration control, a way to leave.
  await person.goto(`${BASE}${SETTINGS}`);
  await expect(person.getByTestId("org-members-section")).toBeVisible({ timeout: 60_000 });
  await expect(person.getByTestId("org-members-invite-form")).toHaveCount(0);
  await expect(person.getByTestId(/^org-member-revoke-/)).toHaveCount(0);
  await expect(person.getByTestId(/^org-member-cancel-/)).toHaveCount(0);
  await expect(person.getByTestId("org-member-leave")).toBeVisible();
});

test("ML-5. the owner renames the organization; the member's switcher reads the new name", async () => {
  const owner = pages.owner!;
  await owner.goto(`${BASE}/en/dashboard/start/company`);
  await expect(owner.getByTestId("company-setup-form")).toBeVisible({ timeout: 60_000 });
  await owner.waitForLoadState("networkidle").catch(() => {});
  const result = owner.getByTestId("company-setup-result");
  await expect(async () => {
    if (!(await result.isVisible().catch(() => false))) {
      await owner.getByTestId("company-setup-legal-name").fill(ORG_RENAMED);
      await owner.getByTestId("company-setup-save-draft").click({ timeout: 5_000 });
    }
    await expect(result).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 60_000 });

  await expect
    .poll(() => sql<{ name: string }>(`select display_name as name from public.organizations where id = ${lit(state.orgId)}`)[0]?.name, {
      timeout: 30_000,
    })
    .toBe(ORG_RENAMED);

  const person = pages.person!;
  await person.goto(`${BASE}${START}`);
  await expect(person.getByTestId("workspace-chip")).toContainText(ORG_RENAMED, { timeout: 60_000 });
});

test("ML-6. a forged workspace cookie naming a foreign organization selects nothing", async () => {
  const person = pages.person!;
  await person.context().addCookies([
    { name: COOKIE, value: `${state.personId}:${state.foreignOrgId}`, url: BASE },
  ]);
  await person.goto(`${BASE}${START}`);
  const chip = person.getByTestId("workspace-chip");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await expect(chip).not.toContainText(FOREIGN);
  await expect(person.locator("body")).not.toContainText(FOREIGN);
  await person.goto(`${BASE}${SETTINGS}`);
  await expect(person.locator("body")).not.toContainText(FOREIGN);
  // Back to the organization the person belongs to, for ML-7.
  await person.goto(`${BASE}${START}`);
  await ensureWorkspace(person, state.orgId, ORG_RENAMED);
});

test("ML-7. the member leaves; history is kept and the stale workspace fails closed", async () => {
  const person = pages.person!;
  await person.goto(`${BASE}${SETTINGS}`);
  await expect(person.getByTestId("org-member-leave")).toBeVisible({ timeout: 60_000 });
  await person.waitForLoadState("networkidle").catch(() => {});
  // The section may unmount with the membership it shows, so the stored row is the proof.
  await expect(async () => {
    if (rowsOf(state.personId).some((r) => r.status === "active")) {
      await person.getByTestId("org-member-leave").click({ timeout: 5_000 });
    }
    expect(rowsOf(state.personId).filter((r) => r.status === "active")).toHaveLength(0);
  }).toPass({ timeout: 60_000 });
  const audit = sql<{ n: number }>(
    `select count(*)::int as n from public.audit_logs
      where actor_id = ${lit(state.personId)} and action = 'membership_leave'`,
  );
  expect(audit[0]?.n, "leaving is written to the audit log").toBeGreaterThanOrEqual(1);

  // The workspace cookie still names the organization: it must fail closed.
  await person.goto(`${BASE}${START}`);
  const chip = person.getByTestId("workspace-chip");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await expect(chip).not.toContainText(ORG_RENAMED);
  await expect(chip.getByRole("button"), "the switcher no longer offers the organization").toHaveCount(0);
  await person.goto(`${BASE}${SETTINGS}`);
  await expect(person.getByTestId("org-members-section")).toHaveCount(0);

  // The owner's directory no longer lists the person as active.
  const owner = pages.owner!;
  await owner.goto(`${BASE}${SETTINGS}`);
  await expect(owner.getByTestId("org-members-section")).toBeVisible({ timeout: 60_000 });
  await expect(owner.getByTestId("org-members-list")).not.toContainText("Synthetic Member Person");
});

test.afterAll(async () => {
  await pages.owner?.context().close();
  await pages.person?.context().close();
});
