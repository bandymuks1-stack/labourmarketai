import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  BASE,
  PASSWORD,
  isolatedStack,
  lit,
  mailsTo,
  onboard,
  signIn,
  signUp,
  sql,
  sqlExec,
  userId,
} from "./isolated-web-a-helpers";

/**
 * ACCOUNT, PRIVACY AND RESILIENCE (journey matrix 2026-12-13, lane L2) on the
 * THROWAWAY local stack of signup-isolated.yml. Synthetic people only; every
 * step goes through the door a person (or the scheduler) really uses.
 *
 *   L2-1 (S02) the message language is stored, survives a reload, and clears.
 *   L2-2 (S05, X09) Security: "Change password" opens the existing mailed
 *        reset flow; Connected apps states its list, "none" or "unavailable".
 *   L2-3 (R02) offline while signed in: the connection notice appears, a save
 *        is reverted and said to have failed, the page stays.
 *   L2-4 (R01, R06) a failed read: the dashboard error boundary keeps the
 *        shell; a consent history that cannot be read is not "empty".
 *   L2-5 (R03) the session is gone mid-task: sign-in returns to the task.
 *   L2-6 (S08, S09, K06) deletion request -> fresh-sign-in confirmation ->
 *        admin privacy queue -> the waiting period passes -> the scheduled
 *        erasure sweep erases the account and mails the completion notice.
 *
 * L2-4 withholds ONE grant on the throwaway database for the length of one
 * check and restores it in `finally` (this job runs one worker; the spec is
 * serial).
 */

test.skip(!isolatedStack(), "local stack only (SIGNUP_ISOLATED=1, app and Supabase on 127.0.0.1)");
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const APP_MAIL_BASE = process.env.MAIL_APP_BASE ?? "";
const APP_MAIL = process.env.APP_MAIL_API ?? "";
const CRON = process.env.CRON_SECRET ?? "";

const RUN = Date.now().toString(36);
const PERSON = `l2-person-${RUN}@example.test`;
const LEAVER = `l2-leaver-${RUN}@example.test`;
const ADMIN = `l2-admin-${RUN}@example.test`;

async function signedUp(browser: Browser, address: string, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signUp(page, BASE, address);
  await onboard(page, "work", name);
  await page.waitForURL(/\/en\/dashboard/, { timeout: 60_000 });
  return page;
}

async function signedIn(browser: Browser, address: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, BASE, address);
  return page;
}

/** An ACL as a sorted list of entries: GRANT may append an entry in another order. */
function aclSet(acl: string | null): string[] {
  return (acl ?? "").replace(/^\{|\}$/g, "").split(",").filter(Boolean).sort();
}

const state: { person?: Page } = {};

test("L2-1. the message language is stored, survives a reload and clears", async ({ browser }) => {
  const page = await signedUp(browser, PERSON, "Synthetic Account Person");
  state.person = page;
  const id = await userId(PERSON);
  await page.goto(`${BASE}/en/dashboard/account`);
  const section = page.getByTestId("account-communication-locale");
  const select = page.getByTestId("account-communication-locale-select");
  await expect(select).toBeEnabled({ timeout: 30_000 });
  await expect(select).toHaveValue("");

  await select.selectOption("lt");
  await expect(section).toHaveAttribute("data-state", "saved", { timeout: 30_000 });
  expect(sql<{ v: string | null }>(`select communication_locale as v from public.profiles where id = ${lit(id)}`)[0]?.v).toBe("lt");

  await page.reload();
  await expect(page.getByTestId("account-communication-locale-select")).toHaveValue("lt", { timeout: 30_000 });

  await page.getByTestId("account-communication-locale-select").selectOption("");
  await expect(page.getByTestId("account-communication-locale")).toHaveAttribute("data-state", "saved", { timeout: 30_000 });
  expect(sql<{ v: string | null }>(`select communication_locale as v from public.profiles where id = ${lit(id)}`)[0]?.v).toBeNull();
});

test("L2-2. Security opens the existing password reset; Connected apps states what it knows", async () => {
  const page = state.person!;
  await page.goto(`${BASE}/en/dashboard/account`);
  const apps = page.getByTestId("account-connected-apps");
  await expect(apps).toBeVisible({ timeout: 30_000 });
  // The grant list, "nothing connected" or "could not be read": never a blank section.
  await expect(
    apps.getByTestId("connected-apps-list").or(apps.getByTestId("connected-apps-empty")).or(apps.getByTestId("connected-apps-unavailable")),
  ).toHaveCount(1);

  await expect(page.getByTestId("account-signin-methods")).toBeVisible();
  await page.getByTestId("account-change-password").click();
  await page.waitForURL(/\/en\/auth\/forgot-password/, { timeout: 30_000 });
  await expect(page.locator('input[type="email"]')).toBeVisible({ timeout: 30_000 });
});

test("L2-3. offline while signed in: the notice shows, a save is reverted and said to have failed", async () => {
  const page = state.person!;
  await page.goto(`${BASE}/en/dashboard/account`);
  const select = page.getByTestId("account-communication-locale-select");
  await expect(select).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByTestId("connection-notice")).toHaveCount(0);

  await page.context().setOffline(true);
  try {
    await expect(page.getByTestId("connection-notice")).toBeVisible({ timeout: 10_000 });
    await select.selectOption("de");
    const section = page.getByTestId("account-communication-locale");
    await expect(section).toHaveAttribute("data-state", "error", { timeout: 30_000 });
    await expect(select, "the refused choice is reverted").toHaveValue("");
    await expect(page.getByTestId("error-boundary-message"), "the page stays; no error screen").toHaveCount(0);
  } finally {
    await page.context().setOffline(false);
  }
  await expect(page.getByTestId("connection-notice")).toHaveCount(0, { timeout: 10_000 });
  const id = await userId(PERSON);
  expect(sql<{ v: string | null }>(`select communication_locale as v from public.profiles where id = ${lit(id)}`)[0]?.v).toBeNull();
});

test("L2-4. a failed read: the error keeps the shell, and an unread history is not an empty one", async () => {
  const page = state.person!;
  const tableAcl = sql<{ acl: string | null }>(
    `select relacl::text as acl from pg_class where oid = 'public.profile_roles'::regclass`,
  )[0]?.acl ?? null;
  const columns = sql<{ c: string }>(
    `select column_name as c from information_schema.columns
      where table_schema = 'public' and table_name = 'profile_roles' and column_name <> 'added_at'`,
  ).map((r) => `"${r.c}"`);
  expect(columns.length).toBeGreaterThan(0);
  // The account page reads `added_at`; the dashboard shell reads `role` only. Withholding
  // that one column fails the page's read alone.
  sqlExec(
    `revoke select on public.profile_roles from authenticated;
     grant select (${columns.join(", ")}) on public.profile_roles to authenticated;`,
  );
  try {
    await page.goto(`${BASE}/en/dashboard/account`);
    await expect(page.getByTestId("error-boundary-message")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("error-boundary-retry")).toBeVisible();
    await expect(page.getByTestId("account-security"), "no page body from a failed read").toHaveCount(0);
    await expect(page.locator("header").first(), "the dashboard shell stays").toBeVisible();
  } finally {
    sqlExec(
      `revoke select (${columns.join(", ")}) on public.profile_roles from authenticated;
       grant select on public.profile_roles to authenticated;`,
    );
    const after = sql<{ acl: string | null }>(
      `select relacl::text as acl from pg_class where oid = 'public.profile_roles'::regclass`,
    )[0]?.acl ?? null;
    // The local `postgres` role cannot write the catalog: the grant is restored by GRANT and checked.
    expect(aclSet(after), "the profile_roles grant is restored exactly").toEqual(aclSet(tableAcl));
  }
  await page.goto(`${BASE}/en/dashboard/account`);
  await expect(page.getByTestId("account-security")).toBeVisible({ timeout: 60_000 });

  const fnAcl = sql<{ acl: string | null }>(
    `select proacl::text as acl from pg_proc where oid = 'public.my_privacy_consent_history()'::regprocedure`,
  )[0]?.acl ?? null;
  sqlExec(`revoke execute on function public.my_privacy_consent_history() from authenticated;`);
  try {
    await page.goto(`${BASE}/en/dashboard/privacy#history`);
    const history = page.getByTestId("privacy-history");
    await expect(history).toBeVisible({ timeout: 60_000 });
    await expect(history.getByTestId("history-unavailable")).toBeVisible({ timeout: 30_000 });
    await expect(history.getByTestId("history-empty"), "a failed read never reads as empty").toHaveCount(0);
  } finally {
    sqlExec(`grant execute on function public.my_privacy_consent_history() to authenticated;`);
    const restored = sql<{ acl: string | null }>(
      `select proacl::text as acl from pg_proc where oid = 'public.my_privacy_consent_history()'::regprocedure`,
    )[0]?.acl ?? null;
    expect(aclSet(restored), "the history function grant is restored exactly").toEqual(aclSet(fnAcl));
  }
  await page.reload();
  await expect(page.getByTestId("privacy-history").getByTestId("history-unavailable")).toHaveCount(0, { timeout: 30_000 });
});

test("L2-5. the session is gone mid-task: signing in returns to the task", async () => {
  const page = state.person!;
  await page.goto(`${BASE}/en/dashboard/privacy`);
  await expect(page.getByTestId("privacy-page")).toBeVisible({ timeout: 30_000 });
  await page.context().clearCookies();

  await page.goto(`${BASE}/en/dashboard/privacy`);
  await page.waitForURL(/\/en\/auth\/login\?/, { timeout: 30_000 });
  expect(decodeURIComponent(new URL(page.url()).searchParams.get("next") ?? "")).toContain("/dashboard/privacy");
  await page.locator('input[name="email"]').fill(PERSON);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('form button[type="submit"]').first().click();
  await page.waitForURL(/\/en\/dashboard\/privacy/, { timeout: 60_000 });
  await expect(page.getByTestId("privacy-page")).toBeVisible({ timeout: 30_000 });
  await page.context().close();
});

test("L2-6. deletion: request, confirm, admin queue, waiting period, scheduled erasure, notice", async ({ browser }) => {
  test.skip(
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(APP_MAIL_BASE) || APP_MAIL !== "http://127.0.0.1:54334" || !CRON,
    "the scheduled sweep runs on the mail-enabled local instance (MAIL_APP_BASE, APP_MAIL_API, CRON_SECRET)",
  );
  const page = await signedUp(browser, LEAVER, "Synthetic Leaving Person");
  const leaverId = await userId(LEAVER);
  await page.goto(`${BASE}/en/dashboard/privacy#privacy-deletion`);
  await page.getByTestId("privacy-deletion-confirm").check();
  await page.getByTestId("privacy-deletion-submit").click();
  const step = page.getByTestId("privacy-deletion-confirm-step");
  await expect(page.getByTestId("privacy-deletion-submitted").or(step).first()).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(step).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("privacy-deletion-confirm-final").click();
  // The status box is already there BEFORE this click (the request is filed), so it proves nothing:
  // reloading on it cut off the confirmation still being sent. Only these two exist after it is stored.
  await expect(page.getByTestId("privacy-deletion-confirmed").or(page.getByTestId("privacy-deletion-scheduled")).first()).toBeVisible({
    timeout: 30_000,
  });
  await page.reload();
  await expect(page.getByTestId("privacy-deletion-scheduled")).toBeVisible({ timeout: 30_000 });

  const [request] = sql<{ id: string }>(
    `select cr.id from public.customer_requests cr
       join public.privacy_erasure_confirmations_v1 c on c.request_id = cr.id
      where cr.profile_id = ${lit(leaverId)} and cr.payload->>'privacy_request_type' = 'account_deletion'`,
  );
  expect(request?.id, "one confirmed deletion request").toBeTruthy();
  await page.context().close();

  // The operator sees it in the privacy queue.
  const admin = await signedUp(browser, ADMIN, "Synthetic Privacy Admin");
  sqlExec(`insert into public.profile_roles (profile_id, role) values (${lit(await userId(ADMIN))}, 'admin')`);
  await admin.context().close();
  const adminPage = await signedIn(browser, ADMIN);
  await adminPage.goto(`${BASE}/en/dashboard/admin?view=privacy`);
  await expect(adminPage.getByTestId("admin-privacy-requests")).toBeVisible({ timeout: 60_000 });
  await expect(adminPage.getByTestId("admin-privacy-requests-empty"), "the queue is not empty").toHaveCount(0);
  await expect(adminPage.getByTestId(`admin-privacy-request-${request!.id}`)).toBeVisible({ timeout: 30_000 });
  await adminPage.context().close();

  // The waiting period passes (throwaway stack: the two stored times move back 45 days).
  sqlExec(
    `set session_replication_role = replica;
     update public.customer_requests set created_at = created_at - interval '45 days' where id = ${lit(request!.id)};
     update public.privacy_erasure_confirmations_v1 set confirmed_at = confirmed_at - interval '45 days',
            fresh_sign_in_at = fresh_sign_in_at - interval '45 days' where request_id = ${lit(request!.id)};`,
  );

  // The scheduler's own door: the cron route with the machine secret.
  const refused = await fetch(`${APP_MAIL_BASE}/api/cron/privacy-erasure`);
  expect(refused.status, "the sweep refuses a call without the secret").toBe(401);
  const res = await fetch(`${APP_MAIL_BASE}/api/cron/privacy-erasure`, { headers: { Authorization: `Bearer ${CRON}` } });
  const body = (await res.json()) as { ok?: boolean; due?: number; erased?: number; review?: number; errors?: number; noticesSent?: number };
  expect(res.status, JSON.stringify(body)).toBe(200);
  expect(body, "the confirmed request was due and erased").toMatchObject({ ok: true, erased: 1, review: 0, errors: 0 });
  expect(body.noticesSent ?? 0, "the completion notice was sent").toBeGreaterThanOrEqual(1);

  expect(sql<{ n: number }>(`select count(*)::int as n from auth.users where id = ${lit(leaverId)}`)[0]?.n, "the sign-in identity is gone").toBe(0);
  expect(sql<{ n: number }>(`select count(*)::int as n from public.profiles where id = ${lit(leaverId)}`)[0]?.n, "the profile is gone").toBe(0);

  let notices: string[] = [];
  for (let i = 0; i < 30 && notices.length === 0; i += 1) {
    notices = (await mailsTo(APP_MAIL, LEAVER)).map((m) => m.subject);
    if (notices.length === 0) await new Promise((r) => setTimeout(r, 1000));
  }
  expect(notices.length, "the completion notice reached the person's address").toBeGreaterThanOrEqual(1);

  // A second sweep finds nothing left to do for this person.
  const again = (await (await fetch(`${APP_MAIL_BASE}/api/cron/privacy-erasure`, { headers: { Authorization: `Bearer ${CRON}` } })).json()) as {
    erased?: number;
  };
  expect(again.erased ?? 0).toBe(0);
});
