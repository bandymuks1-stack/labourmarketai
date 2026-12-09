import { expect, test, type Browser, type BrowserContext, type Page, type Request, type Route } from "@playwright/test";
import { chooseDemandCountryIfEmpty } from "./demand-country";
import { onboardInvited } from "./isolated-web-a-helpers";

/**
 * CROSS-ROLE INTEGRATION JOURNEYS, end to end, on a THROWAWAY LOCAL Supabase
 * stack (.github/workflows/signup-isolated.yml — the same job and the same
 * contract as signup-isolated.spec.ts and agency-roles-isolated.spec.ts). Real
 * browsers, real forms, real server actions; every step is proven in the
 * local database (the page saying "done" is not the proof; the stored rows are):
 *
 *   J-EMP a company signs up, invites a worker by link, the worker registers
 *         through it and is connected; the company posts a need (QA-SYNTHETIC)
 *         and it is stored as submitted;
 *   J-AGY an agency (with a worker on its roster) is connected to the company,
 *         sees the need the company shares with it, proposes its worker; the
 *         company accepts, the worker accepts the booking, and the engagement
 *         row exists for the COMPANY;
 *   J-WRK the company puts the placed worker on its project; the worker records
 *         the day in the Work Journal for that project; the company confirms
 *         it; the confirmation is stored and the Living CV counts it;
 *   J-ISO an unrelated company sees none of it (browser + its own row-level
 *         security); the company ends its employee's membership and the
 *         employee's access goes with it;
 *   J-DUP a double-submitted need and a double-clicked confirmation each store
 *         ONE row.
 *
 * The agency reaches the need through the client's explicit SHARE (Model B,
 * owner decision 2026-09-14). The Model A open-demand board
 * (`list_open_demand_for_agencies` / `mark_agency_can_offer`) has no surface
 * by that decision and is not walked here.
 *
 * It refuses to run anywhere but the local stack: production synthetic
 * accounts are owner-dispatch only (owner decision 2026-10-28), so this spec
 * creates people ONLY in a database that dies with the CI job. A pass here is
 * PASS_CI_ONLY — never a production verification.
 */

const BASE = process.env.E2E_BASE_URL ?? "";
const SB_URL = process.env.E2E_SUPABASE_URL ?? "";
const SB_SERVICE = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY ?? "";
const SB_ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const LOCAL = /^http:\/\/127\.0\.0\.1:\d+$/;

test.skip(
  process.env.SIGNUP_ISOLATED !== "1" ||
    !LOCAL.test(BASE) ||
    SB_URL !== "http://127.0.0.1:54321" ||
    !SB_SERVICE ||
    !SB_ANON,
  "local stack only (SIGNUP_ISOLATED=1, app and Supabase on 127.0.0.1)",
);
test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

const RUN = Date.now().toString(36);
const PASSWORD = "Synthetic-Pass-2026!";
const email = (who: string) => `journeys.${who}.${RUN}@local.test`;

const CO = email("company"); // the company (client) owner
const EMP = email("employee"); // invited by the company's link
const AG = email("agency"); // the staffing agency owner
const PW = email("placed"); // the agency's roster worker, placed with the company
const OUT = email("outsider"); // an unrelated company owner

const CO_ORG = `QA-SYNTHETIC Journeys Client ${RUN}`;
const AG_ORG = `QA-SYNTHETIC Journeys Agency ${RUN}`;
const OUT_ORG = `QA-SYNTHETIC Journeys Outsider ${RUN}`;
const EMP_NAME = `Synthetic Journey Employee ${RUN}`;
const PW_NAME = `Synthetic Placed Worker ${RUN}`;
const NEED_ROLE = `QA-SYNTHETIC tilers ${RUN}`;
const DUP_ROLE = `QA-SYNTHETIC double submit ${RUN}`;
const OFFER_NOTE = `QA-SYNTHETIC offer ${RUN}: can start on Monday`;
const PROJECT = `QA-SYNTHETIC journey project ${RUN}`;
const ENTRY_MARK = `QA-SYNTHETIC entry ${RUN}`;
const ENTRY = `${ENTRY_MARK}: tiled 14 m2 of bathroom wall, 6 hours`;
const SITE = `QA-SYNTHETIC journey site ${RUN}`;
const ENTRY2_MARK = `QA-SYNTHETIC second entry ${RUN}`;
const ENTRY2 = `${ENTRY2_MARK}: grouted the bathroom floor, 4 hours`;

/** Filled in as the serial walk proves each step. */
const s = {
  coId: "",
  coOrgId: "",
  coCompanyId: "",
  empId: "",
  empEngagementId: "",
  needId: "",
  agOrgId: "",
  agCompanyId: "",
  pwId: "",
  pwWorkerId: "",
  connectionId: "",
  offerId: "",
  bookingId: "",
  projectId: "",
  collabEngagementId: "",
  entryId: "",
};

// ── local helpers (service key: READS the local database only) ─────────────

async function db<T>(path: string): Promise<T> {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    headers: { apikey: SB_SERVICE, Authorization: `Bearer ${SB_SERVICE}` },
  });
  if (!r.ok) throw new Error(`local db read ${path.split("?")[0]} → ${r.status}`);
  return (await r.json()) as T;
}

async function userId(address: string): Promise<string> {
  const r = await fetch(`${SB_URL}/auth/v1/admin/users?per_page=200`, {
    headers: { apikey: SB_SERVICE, Authorization: `Bearer ${SB_SERVICE}` },
  });
  const body = (await r.json()) as { users?: Array<{ id: string; email?: string }> };
  const u = (body.users ?? []).find((x) => x.email === address);
  if (!u) throw new Error(`no auth user for ${address}`);
  return u.id;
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

/** A REST read AS a signed-in person (anon key + their own token): what
 *  row-level security lets THEM see. A refusal (401/403) counts as "nothing". */
async function readAs<T>(address: string, path: string): Promise<T[]> {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    headers: { apikey: SB_ANON, Authorization: `Bearer ${await tokenOf(address)}` },
  });
  if (r.status === 401 || r.status === 403) return [];
  if (!r.ok) throw new Error(`rls read ${path.split("?")[0]} → ${r.status}`);
  return (await r.json()) as T[];
}

/** A database function called AS a signed-in person (their own token): the same door the app calls. */
async function rpcAs<T>(address: string, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SB_ANON, Authorization: `Bearer ${await tokenOf(address)}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`rpc ${fn} as a person → ${r.status}`);
  const body = await r.text();
  return (body ? JSON.parse(body) : null) as T;
}

/** The entry ids a set-returning uuid function answered with, whichever row shape PostgREST used. */
function entryIds(rows: unknown): string[] {
  return ((rows as unknown[] | null) ?? []).map((r) =>
    typeof r === "string" ? r : String(Object.values(r as Record<string, unknown>)[0] ?? ""),
  );
}

const MAIL = "http://127.0.0.1:54324"; // the local stack's mail catcher (Mailpit)

/** The newest link in the newest local mail to `address` (nothing leaves the runner). */
async function lastMailLink(address: string): Promise<string> {
  for (let i = 0; i < 30; i += 1) {
    const r = await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
    const list = (await r.json()) as { messages?: Array<{ ID: string }> };
    const id = list.messages?.[0]?.ID;
    if (id) {
      const m = (await (await fetch(`${MAIL}/api/v1/message/${id}`)).json()) as { Text?: string; HTML?: string };
      const urls = `${m.Text ?? ""} ${m.HTML ?? ""}`.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
      const link = urls.find((u) => /verify|callback|token/.test(u));
      if (link) return link.replace(/&amp;/g, "&");
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error(`no mail for ${address} arrived in the local mail catcher`);
}

// ── people: one browser context per person for the whole walk ──────────────
// A context is created when the person signs up (the sign-up leaves them
// signed in) and reused by every later journey, so the walk never signs the
// same person in twice.

const people = new Map<string, { ctx: BrowserContext; page: Page }>();

async function fresh(browser: Browser, address: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  people.set(address, { ctx, page });
  return page;
}

function as(address: string): Page {
  const p = people.get(address);
  if (!p) throw new Error(`${address} has no session in this walk (an earlier journey failed)`);
  return p.page;
}

test.afterAll(async () => {
  for (const { ctx } of people.values()) await ctx.close().catch(() => {});
});

/** The public sign-up form → the onboarding wizard (Confirm email is OFF locally). */
async function signUp(page: Page, address: string): Promise<void> {
  await page.goto(`${BASE}/en/auth/signup`);
  await page.locator('input[type="email"]').fill(address);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('input[name="confirm_password"]').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(/\/en\/onboarding/, { timeout: 60_000 });
  await expect(page.getByTestId("onboarding-intents")).toBeVisible({ timeout: 30_000 });
}

/** Step 1: what they came for. Step 2: name, country, then submit. */
async function onboard(page: Page, intent: string, displayName: string): Promise<void> {
  await page.getByTestId(`onboarding-intent-${intent}`).click();
  await expect(page.getByTestId(`onboarding-intent-${intent}`)).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("onboarding-intents-continue").click();
  await page.getByTestId("onboarding-display-name").fill(displayName);
  await page.getByTestId("onboarding-country").click();
  await page.getByRole("option", { name: /Lithuania/ }).first().click();
  await page.getByTestId("onboarding-submit").click();
}

/** The company setup a fresh employer lands on: name, country, save. */
async function setUpCompany(page: Page, legalName: string): Promise<void> {
  await page.waitForURL(/\/en\/dashboard\/start\/company/, { timeout: 60_000 });
  await expect(page.getByTestId("company-setup-form")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("company-setup-legal-name").fill(legalName);
  await page.getByTestId("company-setup-country").selectOption("LT");
  await page.getByTestId("company-setup-save-draft").click();
  await expect(page.getByTestId("company-setup-result")).toBeVisible({ timeout: 30_000 });
}

/** The organization (and its company record) a person's setup created. */
async function ownOrg(ownerId: string): Promise<{ orgId: string; companyId: string }> {
  const orgs = await db<Array<{ id: string; legacy_company_id: string | null }>>(
    `organizations?owner_profile_id=eq.${ownerId}&select=id,legacy_company_id`,
  );
  expect(orgs.length, "exactly one organization is created by the setup").toBe(1);
  expect(orgs[0]!.legacy_company_id, "the organization is bound to its company record").toBeTruthy();
  return { orgId: orgs[0]!.id, companyId: orgs[0]!.legacy_company_id! };
}

/** The person proves their mailbox the product's own way (network prompt →
 *  local mail → callback). The database resolves addressed invitations only
 *  for a VERIFIED address (20261003151000_email_verified_boundary_v1). */
async function verifyEmail(page: Page, address: string): Promise<void> {
  await page.goto(`${BASE}/en/dashboard/network`);
  const prompt = page.getByTestId("network-email-unverified");
  await expect(prompt, "a new account is asked to confirm its address").toBeVisible({ timeout: 30_000 });
  await prompt.getByTestId("verify-email-send").click();
  await expect(prompt.getByTestId("verify-email-sent")).toBeVisible({ timeout: 30_000 });
  const proof = await lastMailLink(address);
  await page.goto(proof);
  await page.waitForURL((url) => url.host === new URL(BASE).host && !url.pathname.includes("/auth/callback"), {
    timeout: 60_000,
  });
  await page.goto(`${BASE}/en/dashboard/network`);
  await expect(page.getByTestId("network-email-unverified"), "the address is now proven").toHaveCount(0, {
    timeout: 30_000,
  });
}

/** The company's need intake (the same form S-8 and A-4 walk). */
async function postNeed(page: Page, role: string, opts: { doubleSubmit?: boolean } = {}): Promise<void> {
  await page.goto(`${BASE}/en/dashboard/company/needs?audience=need#demand-intake`);
  const main = page.getByRole("main");
  await main.getByTestId("demand-role").fill(role);
  await main.getByTestId("demand-description").fill(`${role}: two tilers for a 3-week bathroom renovation in Vilnius.`);
  await main.getByTestId("demand-next").click();
  const size = main.getByTestId("demand-team-size");
  if (await size.isVisible().catch(() => false)) await size.fill("2");
  await chooseDemandCountryIfEmpty(page);
  await main.getByTestId("demand-next").click();
  if (opts.doubleSubmit) await main.getByTestId("demand-create").dblclick();
  else await main.getByTestId("demand-create").click();
  await expect(main.getByTestId("demand-done"), "the need is accepted").toBeVisible({ timeout: 30_000 });
}

type NeedRow = {
  id: string;
  status: string;
  organization_id: string | null;
  title: string | null;
  role_or_work_type: string | null;
  payload: { role?: string } | null;
};
async function needsNamed(ownerId: string, role: string): Promise<NeedRow[]> {
  const rows = await db<NeedRow[]>(
    `customer_requests?profile_id=eq.${ownerId}&select=id,status,organization_id,title,role_or_work_type,payload`,
  );
  return rows.filter((r) => [r.payload?.role, r.role_or_work_type, r.title].some((v) => (v ?? "").includes(role)));
}

/** Everything the main region renders, read only once the page's own content
 *  has streamed in (an absence check on an empty shell would prove nothing). */
async function mainText(page: Page): Promise<string> {
  const main = page.getByRole("main");
  await expect(main).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  let text = "";
  await expect
    .poll(
      async () => {
        text = ((await main.textContent()) ?? "").replace(/Built together:.*$/s, "").trim();
        return text.length;
      },
      { message: "the page content rendered", timeout: 30_000 },
    )
    .toBeGreaterThan(40);
  return text;
}

/** Open the Projects tools disclosure if the sites hash has not opened it. */
async function openProjectsFold(page: Page): Promise<void> {
  const main = page.getByRole("main");
  const fold = main.getByTestId("projects-more").first();
  await expect(fold).toBeAttached({ timeout: 30_000 });
  if ((await fold.getAttribute("open")) === null) await fold.locator("summary").first().click();
  await expect(fold).toHaveAttribute("open", /.*/);
}

/** The worker records a day in the Work Journal against a chosen relationship
 *  and project; returns the stored entry id. */
async function recordWork(page: Page, text: string, mark: string): Promise<string> {
  await page.goto(`${BASE}/en/dashboard/journal`);
  const main = page.getByRole("main");
  await main.getByTestId("journal-quick-record-text").fill(text);
  await main.getByTestId("journal-quick-record-understand").click();
  await expect(main.getByTestId("worklog-flow")).toBeVisible({ timeout: 30_000 });
  const context = main.getByTestId("worklog-context");
  if (await context.count()) {
    // The placed worker holds two relationships (the agency and the client):
    // the form asks, and the honest answer is the client's collaboration.
    await context.selectOption(s.collabEngagementId);
  }
  const project = main.getByTestId("worklog-project").filter({ visible: true });
  if (await project.count()) await project.last().selectOption(s.projectId);
  await main.getByTestId("worklog-save").click();
  await main.getByTestId("worklog-confirm").click();
  const done = main.getByTestId("worklog-done");
  await expect(done.or(main.getByTestId("worklog-error")).or(main.getByTestId("worklog-blocked"))).toBeVisible({
    timeout: 30_000,
  });
  await expect(done, "the entry is saved").toBeVisible();
  let id = "";
  await expect
    .poll(
      async () => {
        const rows = await db<Array<{ id: string }>>(
          `journal_entries?original_text=ilike.*${encodeURIComponent(mark)}*&select=id`,
        );
        id = rows[0]?.id ?? "";
        return rows.length;
      },
      { message: "the journal entry is stored once", timeout: 30_000 },
    )
    .toBe(1);
  return id;
}

/** The company approves one entry from its review queue. */
async function approveEntry(page: Page, entryId: string, opts: { doubleClick?: boolean } = {}): Promise<void> {
  await page.goto(`${BASE}/en/dashboard/inbox`);
  const main = page.getByRole("main");
  await expect(main.getByTestId(`inbox-entry-${entryId}`), "the entry waits in the company's queue").toBeVisible({
    timeout: 30_000,
  });
  const approve = main.getByTestId(`journal-approve-entry-${entryId}`);
  if (opts.doubleClick) await approve.dblclick();
  else await approve.click();
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ confirmation_scope: { decision?: string } | null }>>(
            `journal_entry_confirmations?entry_id=eq.${entryId}&select=confirmation_scope`,
          )
        ).map((c) => c.confirmation_scope?.decision ?? "?"),
      { message: "the confirmation is stored", timeout: 30_000 },
    )
    .toContain("approved");
}

// ── J-EMP ───────────────────────────────────────────────────────────────────

test("J-EMP. a company signs up, invites a worker by link, the worker joins; the company posts a need", async ({
  browser,
}) => {
  // The company signs up and sets up its organization.
  const co = await fresh(browser, CO);
  await signUp(co, CO);
  await onboard(co, "hire", `Synthetic Journey Owner ${RUN}`);
  await setUpCompany(co, CO_ORG);
  s.coId = await userId(CO);
  ({ orgId: s.coOrgId, companyId: s.coCompanyId } = await ownOrg(s.coId));
  const [company] = await db<Array<{ company_type: string | null; legal_name: string }>>(
    `companies?id=eq.${s.coCompanyId}&select=company_type,legal_name`,
  );
  expect(company?.legal_name).toBe(CO_ORG);
  expect(company?.company_type, "a hiring company, not an agency").not.toBe("staffing_agency");

  // It creates a single-use "join my organization" LINK.
  await co.goto(`${BASE}/en/dashboard/network?invite=1&type=join_organization&org=${s.coOrgId}#network-invite`);
  const panel = co.getByTestId("invite-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId("invite-type")).toHaveValue("join_organization");
  await panel.getByTestId("invite-mode-link").click();
  await panel.getByTestId("invite-name").fill(EMP_NAME);
  await panel.getByTestId("invite-submit").click();
  const copy = panel.getByTestId("invite-copy-link").first();
  await expect(copy, "the invitation link is handed to the company").toBeVisible({ timeout: 30_000 });
  const raw = await copy.getAttribute("data-invite-link");
  expect(raw, "an invitation link").toBeTruthy();
  const u = new URL(raw!);
  const link = `${BASE}${u.pathname}${u.search}`; // served locally, same path

  // The worker: a fresh browser, no session, registers through the link.
  const emp = await fresh(browser, EMP);
  await emp.goto(link);
  await emp.getByTestId("invite-register").click();
  await emp.waitForURL(/\/en\/auth\/signup/, { timeout: 30_000 });
  await emp.locator('input[type="email"]').fill(EMP);
  await emp.locator('input[name="password"]').fill(PASSWORD);
  const confirm = emp.locator('input[name="confirm_password"]');
  if (await confirm.count()) await confirm.fill(PASSWORD);
  await emp.locator('form button[type="submit"]').click();
  await emp.waitForURL(/\/en\/(onboarding|invite|dashboard)/, { timeout: 60_000 });
  if (/\/onboarding/.test(emp.url())) await onboardInvited(emp, EMP_NAME);
  await emp.waitForURL(/\/en\/(dashboard|invite)/, { timeout: 60_000 });
  if (/\/invite\//.test(emp.url())) {
    const accept = emp.getByTestId("invite-accept");
    if (await accept.isVisible().catch(() => false)) await accept.click();
  }
  s.empId = await userId(EMP);
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ relationship_slug: string; status: string }>>(
            `engagement_contexts?profile_id=eq.${s.empId}&organization_id=eq.${s.coOrgId}&select=relationship_slug,status`,
          )
        ).map((e) => `${e.relationship_slug}:${e.status}`),
      { message: "registering through the link connects the worker to the company", timeout: 30_000 },
    )
    .toContain("employee:active");
  const [eng] = await db<Array<{ id: string }>>(
    `engagement_contexts?profile_id=eq.${s.empId}&organization_id=eq.${s.coOrgId}&relationship_slug=eq.employee&status=eq.active&select=id`,
  );
  s.empEngagementId = eng!.id;
  const invites = await db<Array<{ status: string; accepted_by_profile_id: string | null }>>(
    `invitations?organization_id=eq.${s.coOrgId}&invitation_type=eq.join_organization&select=status,accepted_by_profile_id`,
  );
  expect(
    invites.filter((i) => i.status === "accepted").map((i) => i.accepted_by_profile_id),
    "the link is accepted, by that worker",
  ).toEqual([s.empId]);

  // The company sees its new person on its people door.
  await co.goto(`${BASE}/en/dashboard/company/people`);
  await mainText(co);
  await expect(co.getByRole("main"), "the joined worker is on the company's people door").toContainText(EMP_NAME, {
    timeout: 30_000,
  });

  // The company posts a need — stored as SUBMITTED, for its organization.
  await postNeed(co, NEED_ROLE);
  const needs = await needsNamed(s.coId, NEED_ROLE);
  expect(needs.length, "exactly one need row").toBe(1);
  expect(needs[0]!.status, "the need is stored as submitted").toBe("submitted");
  expect(needs[0]!.organization_id, "for the company's own organization").toBe(s.coOrgId);
  s.needId = needs[0]!.id;
  await co.goto(`${BASE}/en/dashboard/company/needs`);
  await mainText(co);
  await expect(co.getByRole("main"), "the company sees its need").toContainText(NEED_ROLE, { timeout: 30_000 });
});

// ── J-AGY ───────────────────────────────────────────────────────────────────

test("J-AGY. an agency sees the shared need, proposes its worker; the company accepts; the engagement is the company's", async ({
  browser,
}) => {
  expect(s.needId, "J-EMP stored the need").toBeTruthy();

  // The agency signs up and is recorded as a staffing agency.
  const ag = await fresh(browser, AG);
  await signUp(ag, AG);
  await onboard(ag, "agency", `Synthetic Journey Agency Owner ${RUN}`);
  await setUpCompany(ag, AG_ORG);
  const agId = await userId(AG);
  ({ orgId: s.agOrgId, companyId: s.agCompanyId } = await ownOrg(agId));
  const [agCompany] = await db<Array<{ company_type: string }>>(`companies?id=eq.${s.agCompanyId}&select=company_type`);
  expect(agCompany?.company_type).toBe("staffing_agency");

  // The agency's worker signs up and proves their address.
  const pw = await fresh(browser, PW);
  await signUp(pw, PW);
  await onboard(pw, "work", PW_NAME);
  await pw.waitForURL(/\/en\/dashboard/, { timeout: 60_000 });
  s.pwId = await userId(PW);
  const [worker] = await db<Array<{ id: string }>>(`workers?profile_id=eq.${s.pwId}&select=id`);
  expect(worker?.id, "the worker has a worker record").toBeTruthy();
  s.pwWorkerId = worker!.id;
  await verifyEmail(pw, PW);

  // The agency puts that worker on its roster; the worker accepts.
  await ag.goto(`${BASE}/en/dashboard/company/people#company-team`);
  await ag.getByTestId("company-workers-invite-email").fill(PW);
  await ag.getByTestId("company-workers-invite-submit").click();
  await expect(ag.getByTestId("company-workers-invite-result")).toBeVisible({ timeout: 30_000 });
  // A pending invitation leads the worker's home context panel (W3 row 6).
  await pw.goto(`${BASE}/en/dashboard`);
  const accept = pw.locator(`[data-testid^="worker-invitation-accept-company-"]`).filter({ visible: true }).first();
  await expect(accept, "the worker sees the agency's invitation").toBeVisible({ timeout: 30_000 });
  await accept.click();
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ status: string }>>(
            `company_workers?company_id=eq.${s.agCompanyId}&worker_id=eq.${s.pwWorkerId}&select=status`,
          )
        ).map((r) => r.status),
      { message: "the worker is on the agency's roster", timeout: 30_000 },
    )
    .toEqual(["active"]);

  // The company proves its address (an agency connection is accepted only by
  // a verified owner), then the agency connects it as a client.
  const co = as(CO);
  await verifyEmail(co, CO);
  await ag.goto(`${BASE}/en/dashboard/company/partners`);
  await expect(ag.getByTestId("agency-bridge-section")).toBeVisible({ timeout: 30_000 });
  await expect(ag.getByTestId("agency-bridge-gated")).toHaveCount(0);
  await ag.getByTestId("agency-bridge-invite-form").locator('input[name="email"]').fill(CO);
  await ag.getByTestId("agency-bridge-invite-submit").click();
  await expect(ag.getByTestId("agency-bridge-delivery")).toBeVisible({ timeout: 30_000 });
  const conns = await db<Array<{ id: string; status: string }>>(
    `agency_client_connections?agency_company_id=eq.${s.agCompanyId}&select=id,status`,
  );
  expect(conns.length, "one connection is recorded").toBe(1);
  s.connectionId = conns[0]!.id;

  // The company accepts the connection and shares THIS need with the agency.
  await co.goto(`${BASE}/en/dashboard/company/partners`);
  const invite = co.getByTestId("client-bridge-invite-row").filter({ hasText: AG_ORG }).first();
  await expect(invite, "the company sees the agency's invitation").toBeVisible({ timeout: 30_000 });
  await co.getByTestId(`client-bridge-accept-${s.connectionId}`).click();
  const active = co.getByTestId("client-bridge-active-row").filter({ hasText: AG_ORG }).first();
  await expect(active).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ status: string; client_company_id: string | null }>>(
            `agency_client_connections?id=eq.${s.connectionId}&select=status,client_company_id`,
          )
        ).map((c) => `${c.status}:${c.client_company_id}`),
      { message: "the connection is active, for the company", timeout: 30_000 },
    )
    .toEqual([`active:${s.coCompanyId}`]);
  const share = active.getByTestId("client-bridge-share-form");
  await share.locator('select[name="requestId"]').selectOption(s.needId);
  await share.getByTestId("client-bridge-share-submit").click();
  await expect(active.getByTestId("client-bridge-shared-row").first()).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ status: string }>>(
            `agency_client_request_shares?connection_id=eq.${s.connectionId}&request_id=eq.${s.needId}&select=status`,
          )
        ).map((r) => r.status),
      { message: "the need is shared with the agency", timeout: 30_000 },
    )
    .toEqual(["active"]);

  // The agency sees the shared need on its board and proposes its worker.
  await ag.goto(`${BASE}/en/dashboard/company/partners`);
  const row = ag.getByTestId("agency-bridge-shared-row").first();
  await expect(row, "the shared need is on the agency's board").toBeVisible({ timeout: 30_000 });
  const form = row.getByTestId("agency-bridge-offer-form");
  await expect(form, "the roster worker can be proposed").toBeVisible({ timeout: 30_000 });
  await form.locator('select[name="workerId"]').selectOption(s.pwWorkerId);
  await form.locator('input[name="note"]').fill(OFFER_NOTE);
  await form.getByTestId("agency-bridge-offer-submit").click();
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ id: string; status: string; client_company_id: string }>>(
            `agency_candidate_offers?request_id=eq.${s.needId}&worker_id=eq.${s.pwWorkerId}&select=id,status,client_company_id`,
          )
        ).map((o) => `${o.status}:${o.client_company_id}`),
      { message: "the proposal is stored, addressed to the company", timeout: 30_000 },
    )
    .toEqual([`offered:${s.coCompanyId}`]);
  const [offer] = await db<Array<{ id: string }>>(
    `agency_candidate_offers?request_id=eq.${s.needId}&worker_id=eq.${s.pwWorkerId}&select=id`,
  );
  s.offerId = offer!.id;

  // N-1 (Swedish employer audit 2026-11-11): the proposal REACHES the company.
  // Exactly one notification, for the need's owner and nobody else, keyed on
  // the offer and carrying only ids: the need's and the recipient's
  // organization (PR #4014: a notification sent for an organization names it),
  // no name, contact or CV field.
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ recipient_profile_id: string; metadata: Record<string, unknown> }>>(
            `notification_events?event_type=eq.candidate_offer_received&entity_id=eq.${s.offerId}&select=recipient_profile_id,metadata`,
          )
        ).map((r) => `${r.recipient_profile_id}:${JSON.stringify(r.metadata)}`),
      { message: "one notification, to the need's owner, ids only", timeout: 30_000 },
    )
    .toEqual([`${s.coId}:${JSON.stringify({ requestId: s.needId, organizationId: s.coOrgId })}`]);

  // The aggregate notice's destination shows the same actionable offer
  // without selecting a default need or opening the unrelated scouting list.
  await co.goto(`${BASE}/en/dashboard/company/scouting?pendingOffers=candidates`);
  const pendingCandidates = co.getByRole("main").getByTestId("scouting-pending-offers-candidates");
  await expect(pendingCandidates.getByTestId(`offer-accept-${s.offerId}`)).toBeVisible({ timeout: 30_000 });
  await expect(co.getByRole("main").getByTestId("scouting-agency-offers")).toHaveCount(0);

  // The company opens it from the bell and lands on THAT need's scouting page.
  await co.goto(`${BASE}/en/dashboard`);
  await co.getByTestId("notification-bell").first().click();
  const bellRow = co
    .locator('[data-testid="notification-row"][data-notification-type="event_candidate_offer_received"]:visible')
    .first();
  await expect(bellRow, "the bell shows the agency's proposal").toBeVisible({ timeout: 30_000 });
  await bellRow.locator('[data-testid^="notification-signal-"]').click();
  // The link names the need's organization (`org`, PR #4014).
  await co.waitForURL(`${BASE}/en/dashboard/company/scouting?offerNotice=candidate&offer=${s.offerId}&request=${s.needId}&org=${s.coOrgId}`, { timeout: 30_000 });
  await expect(co.getByRole("main").getByTestId("offer-notice-target")).toBeVisible();

  // The company sees the proposal on the need's scouting page and accepts it.
  // Scoped to <main>: while a section streams in, React can briefly hold a
  // second, hidden copy outside it (CI 2026-11-16, strict-mode match of two).
  const offers = co.getByRole("main").getByTestId("scouting-agency-offers");
  await expect(offers, "the company sees the agency's proposal").toBeVisible({ timeout: 30_000 });
  await expect(offers.getByTestId("scout-offer-status-offered")).toBeVisible();
  await offers.getByTestId(`offer-accept-${s.offerId}`).click();
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ status: string; booking_id: string | null }>>(
            `agency_candidate_offers?id=eq.${s.offerId}&select=status,booking_id`,
          )
        ).map((o) => `${o.status}:${o.booking_id ? "booking" : "none"}`),
      { message: "the acceptance is stored and proposes a booking to the worker", timeout: 30_000 },
    )
    .toEqual(["accepted:booking"]);
  const [decided] = await db<Array<{ booking_id: string }>>(`agency_candidate_offers?id=eq.${s.offerId}&select=booking_id`);
  s.bookingId = decided!.booking_id;
  const [booking] = await db<Array<{ status: string; worker_id: string; request_id: string }>>(
    `booking_requests?id=eq.${s.bookingId}&select=status,worker_id,request_id`,
  );
  expect(booking, "the booking addresses the proposed worker for this need").toEqual({
    status: "proposed",
    worker_id: s.pwWorkerId,
    request_id: s.needId,
  });

  // The worker accepts the booking on their own bookings page.
  await pw.goto(`${BASE}/en/dashboard/bookings`);
  const card = pw.getByTestId(`booking-${s.bookingId}`).filter({ visible: true }).first();
  await expect(card, "the worker sees the booking").toBeVisible({ timeout: 30_000 });
  await card.getByTestId("booking-accept-open").click();
  await card.getByTestId("booking-accept-confirm").click();
  await expect
    .poll(
      async () =>
        (await db<Array<{ status: string }>>(`booking_requests?id=eq.${s.bookingId}&select=status`)).map((b) => b.status),
      { message: "the worker's acceptance is stored", timeout: 30_000 },
    )
    .toEqual(["accepted"]);
  const engagements = await db<Array<{ company_id: string; status: string }>>(
    `company_worker_engagements?source_booking_id=eq.${s.bookingId}&select=company_id,status`,
  );
  expect(engagements, "one engagement, for the COMPANY that accepted (not the agency)").toEqual([
    { company_id: s.coCompanyId, status: "active" },
  ]);

  // The agency sees the outcome of its proposal.
  await ag.goto(`${BASE}/en/dashboard/company/partners`);
  await expect(ag.getByTestId("agency-bridge-decision-accepted").first()).toBeVisible({ timeout: 30_000 });

  // N-2: the answer reaches the agency: one row, to the person who proposed,
  // naming only the decision.
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ recipient_profile_id: string; metadata: Record<string, unknown> }>>(
            `notification_events?event_type=eq.candidate_offer_answered&entity_id=eq.${s.offerId}&select=recipient_profile_id,metadata`,
          )
        ).map((r) => `${r.recipient_profile_id}:${JSON.stringify(r.metadata)}`),
      { message: "one answer notification, to the agency's proposer", timeout: 30_000 },
    )
    .toEqual([`${agId}:${JSON.stringify({ decision: "accepted" })}`]);

  // And the company can talk to the partner about it: the connection's thread
  // opens from the partners page and a message is sent.
  await co.goto(`${BASE}/en/dashboard/company/partners`);
  await co.getByTestId(`client-bridge-message-${s.connectionId}`).click();
  await co.waitForURL(/\/dashboard\/communication\//, { timeout: 30_000 });
  const input = co.getByTestId("communication-composer-input");
  await input.fill(`Synthetic journey ${RUN}: thank you, the worker starts Monday.`);
  await input.locator("xpath=ancestor::form").locator('button[type="submit"]').click();
  await expect(input, "the company's message is sent").toHaveValue("", { timeout: 30_000 });
});

// ── J-WRK ───────────────────────────────────────────────────────────────────

test("J-WRK. the placed worker records work on the company's project; the company confirms; the Living CV counts it", async () => {
  expect(s.bookingId, "J-AGY placed the worker").toBeTruthy();
  const co = as(CO);
  const pw = as(PW);

  // The company creates its project…
  await co.goto(`${BASE}/en/dashboard/company/projects/new`);
  const main = co.getByRole("main");
  await main.getByTestId("project-name-input").fill(PROJECT);
  await main.getByTestId("project-create-submit").click();
  const ok = main.getByTestId("project-context-created");
  const err = main.getByTestId("project-create-error");
  await expect(ok.or(err)).toBeVisible({ timeout: 30_000 });
  if (await err.isVisible()) throw new Error(`project not created: ${await err.getAttribute("data-code")}`);
  const projects = await db<Array<{ id: string }>>(`projects?title=eq.${encodeURIComponent(PROJECT)}&select=id`);
  expect(projects.length, "the project is stored once").toBe(1);
  s.projectId = projects[0]!.id;

  // …and puts the placed worker on it (the accepted booking offers them).
  await co.goto(`${BASE}/en/dashboard/projects`);
  const assign = co.getByRole("main").getByTestId("project-assign");
  await expect(assign, "the company's assign form").toBeVisible({ timeout: 30_000 });
  await assign.locator('select[name="project_id"]').selectOption(s.projectId);
  await assign.getByTestId("assign-worker-select").selectOption(s.pwId);
  await assign.locator("#assign-worker-submit").click();
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ status: string }>>(
            `project_worker_assignments?project_id=eq.${s.projectId}&worker_id=eq.${s.pwWorkerId}&select=status`,
          )
        ).length,
      { message: "the worker is assigned to the project", timeout: 30_000 },
    )
    .toBe(1);
  // The placement opens the worker's operational relationship with the CLIENT
  // (20260928220000_placement_opens_client_collaboration_v1).
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ id: string }>>(
            `engagement_contexts?profile_id=eq.${s.pwId}&organization_id=eq.${s.coOrgId}&status=eq.active&select=id`,
          )
        ).length,
      { message: "the worker now works with the company (collaborator relationship)", timeout: 30_000 },
    )
    .toBe(1);
  const [collab] = await db<Array<{ id: string; relationship_slug: string }>>(
    `engagement_contexts?profile_id=eq.${s.pwId}&organization_id=eq.${s.coOrgId}&status=eq.active&select=id,relationship_slug`,
  );
  expect(collab?.relationship_slug).toBe("collaborator");
  s.collabEngagementId = collab!.id;

  // The company opens that relationship's journal for review.
  await co.goto(`${BASE}/en/dashboard/company/people#org-members`);
  const toggle = co.getByRole("main").getByTestId(`toggle-review-${s.collabEngagementId}`);
  await expect(toggle, "journal review is offered for the placed worker").toBeVisible({ timeout: 30_000 });
  await toggle.click();
  await expect
    .poll(
      async () =>
        (
          await db<Array<{ journal_review_enabled: boolean | null }>>(
            `engagement_contexts?id=eq.${s.collabEngagementId}&select=journal_review_enabled`,
          )
        )[0]?.journal_review_enabled ?? null,
      { message: "review is on for that relationship", timeout: 30_000 },
    )
    .toBe(true);

  // The worker records the day — for the company, on its project.
  s.entryId = await recordWork(pw, ENTRY, ENTRY_MARK);
  const [entry] = await db<Array<{ engagement_context_id: string; project_id: string | null; worker_id: string }>>(
    `journal_entries?id=eq.${s.entryId}&select=engagement_context_id,project_id,worker_id`,
  );
  expect(entry, "the entry belongs to the worker, the company relationship and the project").toEqual({
    engagement_context_id: s.collabEngagementId,
    project_id: s.projectId,
    worker_id: s.pwWorkerId,
  });

  // An active work relationship outside the education category keeps the
  // employer review basis (20261115120000 narrows only learning links): the
  // entry is in the company's review queue and readable through the definer
  // mirror, called with the company's own token.
  expect(
    entryIds(await rpcAs<unknown>(CO, "reviewable_journal_entry_ids", {})),
    "active work relationship: the entry is in the employer's review queue",
  ).toContain(s.entryId);
  expect(await rpcAs<boolean>(CO, "can_read_journal_entry_v1", { p_entry_id: s.entryId }), "and can_read_journal_entry_v1 is true").toBe(true);

  // The company confirms it from its review queue.
  await approveEntry(co, s.entryId);
  const confirmations = await db<Array<{ confirmer_id: string }>>(
    `journal_entry_confirmations?entry_id=eq.${s.entryId}&select=confirmer_id`,
  );
  expect(confirmations.map((c) => c.confirmer_id), "confirmed once, by the company owner").toEqual([s.coId]);
  // Under the company's OWN row-level security, while the relationship is
  // active: the employer still reads the entry it confirmed and its
  // confirmation (20261115120000 narrows only learning relationships).
  expect(
    (await readAs(CO, `journal_entries?id=eq.${s.entryId}&select=id`)).length,
    "the employer still reads the entry it confirmed",
  ).toBe(1);
  expect(
    (await readAs(CO, `journal_entry_confirmations?entry_id=eq.${s.entryId}&select=id`)).length,
    "and its confirmation",
  ).toBe(1);

  // The worker sees it confirmed; the Living CV door counts confirmed work.
  await pw.goto(`${BASE}/en/dashboard/journal`);
  await expect(
    pw.getByRole("main").getByTestId(`journal-entry-status-${s.entryId}`).locator('li[data-step="approved"]'),
  ).toHaveCount(1, { timeout: 30_000 });
  await pw.goto(`${BASE}/en/cv?tab=experience`);
  const confirmed = pw.getByTestId("cv-confirmed-work").filter({ visible: true });
  await expect(confirmed, "the Living CV shows confirmed work").toBeVisible({ timeout: 30_000 });
  expect(Number(await confirmed.getAttribute("data-entries"))).toBeGreaterThan(0);
});

// ── J-DEC ───────────────────────────────────────────────────────────────────

test("J-DEC. the company sees the need's history, closes it as filled, and the hire decision shows (4.30)", async () => {
  expect(s.needId && s.pwWorkerId && s.bookingId, "J-AGY placed the worker on this need").toBeTruthy();
  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/company/scouting?request=${s.needId}`);
  // Scoped to <main>, like `after` below: while the page streams in, React holds a
  // hidden second copy outside it (div#S:n[hidden]); a whole-page strict locator
  // then resolves to 2 elements (signup-isolated job 134697905062).
  const history = co.getByRole("main").getByTestId("demand-history");
  await expect(history, "the need's history is on its page").toBeVisible({ timeout: 30_000 });
  await expect(history.getByTestId("demand-history-created")).toHaveCount(1);
  // The company proposed the booking (by accepting the agency's offer); the worker answered it.
  await expect(history.getByTestId(`demand-history-proposed-${s.pwWorkerId}`)).toHaveAttribute("data-actor", "you");
  await expect(history.getByTestId(`demand-history-accepted-${s.pwWorkerId}`)).toHaveAttribute("data-actor", "candidate");
  await expect(history.getByTestId(`demand-history-accepted-${s.pwWorkerId}`).locator("time")).toHaveAttribute(
    "datetime",
    /^\d{4}-\d{2}-\d{2}T/,
  );
  await expect(history).toHaveAttribute("data-decided", "false");
  // Once the page has hydrated, no streamed segment is left behind: a hidden copy
  // that stays means a context update forced the boundary into client rendering
  // (components/app/spine-hydrator.tsx applies the spine as a transition).
  await expect(co.locator('div[hidden][id^="S:"]'), "no leftover hidden copy of the page").toHaveCount(0, {
    timeout: 15_000,
  });

  // The decision: the company closes the need as filled.
  await co.getByRole("main").getByTestId("demand-close").click();
  await expect
    .poll(
      async () =>
        (await db<Array<{ status: string; closed_outcome: string | null }>>(
          `customer_requests?id=eq.${s.needId}&select=status,closed_outcome`,
        )).map((r) => `${r.status}:${r.closed_outcome}`),
      { message: "the need is closed as filled", timeout: 30_000 },
    )
    .toEqual(["closed:completed"]);

  await co.goto(`${BASE}/en/dashboard/company/scouting?request=${s.needId}`);
  // Scoped to <main>: while the page streams in, React can briefly hold a second copy outside it.
  const after = co.getByRole("main").getByTestId("demand-history");
  await expect(after).toHaveAttribute("data-decided", "true", { timeout: 30_000 });
  await expect(after.getByTestId("demand-history-closed")).toHaveAttribute("data-outcome", "completed");
  await expect(after.getByTestId("demand-history-decision"), "the hire decision names the accepted candidate").toBeVisible();
});

// ── J-ISO ───────────────────────────────────────────────────────────────────

test("J-ISO. an unrelated company sees nothing of it; ending the employee's membership ends their access", async ({
  browser,
}) => {
  expect(s.coOrgId && s.needId).toBeTruthy();

  // An unrelated company signs up through the form.
  const out = await fresh(browser, OUT);
  await signUp(out, OUT);
  await onboard(out, "hire", `Synthetic Journey Outsider Owner ${RUN}`);
  await setUpCompany(out, OUT_ORG);

  const secrets = [EMP_NAME, EMP, PW_NAME, PW, NEED_ROLE, OFFER_NOTE, PROJECT, ENTRY_MARK, CO_ORG, AG_ORG];
  for (const path of [
    "/en/dashboard/company/people",
    `/en/dashboard/company/people?org=${s.coOrgId}`,
    "/en/dashboard/company/needs",
    "/en/dashboard/company/partners",
    `/en/dashboard/company/scouting?request=${s.needId}`,
    "/en/dashboard/projects",
    "/en/dashboard/inbox",
  ]) {
    await out.goto(`${BASE}${path}`);
    const text = await mainText(out);
    for (const secret of secrets) expect(text, `${path}: shows nothing of the other company`).not.toContain(secret);
  }

  // Under the outsider's OWN row-level security: zero rows of the company.
  const counts = {
    need: (await readAs(OUT, `customer_requests?id=eq.${s.needId}&select=id`)).length,
    offers: (await readAs(OUT, `agency_candidate_offers?request_id=eq.${s.needId}&select=id`)).length,
    booking: (await readAs(OUT, `booking_requests?id=eq.${s.bookingId}&select=id`)).length,
    engagements: (await readAs(OUT, `company_worker_engagements?company_id=eq.${s.coCompanyId}&select=id`)).length,
    people: (await readAs(OUT, `engagement_contexts?organization_id=eq.${s.coOrgId}&select=id`)).length,
    project: (await readAs(OUT, `projects?id=eq.${s.projectId}&select=id`)).length,
    journal: (await readAs(OUT, `journal_entries?id=eq.${s.entryId}&select=id`)).length,
    confirmations: (await readAs(OUT, `journal_entry_confirmations?entry_id=eq.${s.entryId}&select=id`)).length,
  };
  expect(counts, "the outsider reads none of the company's rows").toEqual({
    need: 0,
    offers: 0,
    booking: 0,
    engagements: 0,
    people: 0,
    project: 0,
    journal: 0,
    confirmations: 0,
  });
  // The control: the company itself, under the same rules, does read them.
  expect((await readAs(CO, `customer_requests?id=eq.${s.needId}&select=id`)).length, "control: own need").toBe(1);
  expect(
    (await readAs(CO, `engagement_contexts?organization_id=eq.${s.coOrgId}&select=id`)).length,
    "control: own people",
  ).toBeGreaterThanOrEqual(2);

  // Revocation. The protected read: a work site of the company, which RLS
  // shows only to its active members and engaged people
  // (work_objects_select → is_org_member_or_engaged_v1). The company adds one.
  const coPage = as(CO);
  await coPage.goto(`${BASE}/en/dashboard/projects#company-locations`);
  await openProjectsFold(coPage);
  const add = coPage.getByRole("main").getByTestId("work-object-add-form");
  await expect(add, "the company's site form").toBeVisible({ timeout: 30_000 });
  await add.locator('input[name="name"]').fill(SITE);
  await add.getByTestId("work-object-add-submit").click();
  let siteId = "";
  await expect
    .poll(
      async () => {
        const rows = await db<Array<{ id: string; organization_id: string }>>(
          `work_objects?name=eq.${encodeURIComponent(SITE)}&select=id,organization_id`,
        );
        siteId = rows[0]?.id ?? "";
        return rows.map((r) => r.organization_id);
      },
      { message: "the site is stored for the company", timeout: 30_000 },
    )
    .toEqual([s.coOrgId]);
  // Before: the employee, with their OWN token, reads it; the outsider does not.
  expect(
    (await readAs(EMP, `work_objects?id=eq.${siteId}&select=id`)).length,
    "before: the employee reads the company's site",
  ).toBe(1);
  expect((await readAs(OUT, `work_objects?id=eq.${siteId}&select=id`)).length, "the outsider never does").toBe(0);

  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/company/people#org-members`);
  const main = co.getByRole("main");
  await main.getByTestId(`remove-member-${s.empEngagementId}`).click();
  await main.getByTestId(`remove-reason-${s.empEngagementId}`).fill(`QA-SYNTHETIC ${RUN}: contract ended`);
  await main.getByTestId(`confirm-remove-${s.empEngagementId}`).click();
  await expect
    .poll(
      async () =>
        (await db<Array<{ status: string }>>(`engagement_contexts?id=eq.${s.empEngagementId}&select=status`))[0]?.status,
      { message: "the membership is ended (an update, the row stays)", timeout: 30_000 },
    )
    .toBe("ended");
  // After: the SAME token's next request is refused by RLS — access went with
  // the membership, not just the row's status.
  expect(
    await readAs(EMP, `work_objects?id=eq.${siteId}&select=id`),
    "after: the employee no longer reads the company's site",
  ).toEqual([]);
  // The control: the company still reads it.
  expect((await readAs(CO, `work_objects?id=eq.${siteId}&select=id`)).length, "control: the company reads its site").toBe(1);
  // And the journal no longer offers the ended relationship for new work.
  const emp = as(EMP);
  await emp.goto(`${BASE}/en/dashboard/journal`);
  const em = emp.getByRole("main");
  await em.getByTestId("journal-quick-record-text").fill(`QA-SYNTHETIC ${RUN}: after the end, 2 hours`);
  await em.getByTestId("journal-quick-record-understand").click();
  await expect(em.getByTestId("worklog-flow")).toBeVisible({ timeout: 30_000 });
  const ctxSelect = em.getByTestId("worklog-context");
  if (await ctxSelect.count()) {
    const values = await ctxSelect.locator("option").evaluateAll((os) => (os as HTMLOptionElement[]).map((o) => o.value));
    expect(values, "the ended relationship is not offered for new work").not.toContain(s.empEngagementId);
  }
});

// ── J-DUP ───────────────────────────────────────────────────────────────────

test("J-DUP. a double-submitted need and a double-clicked confirmation each store one row", async () => {
  expect(s.collabEngagementId, "J-WRK set up the reviewed relationship").toBeTruthy();
  const co = as(CO);

  await postNeed(co, DUP_ROLE, { doubleSubmit: true });
  await co.waitForTimeout(3_000); // let a second submission, if any, land
  const needs = await needsNamed(s.coId, DUP_ROLE);
  expect(needs.length, "a double-submitted need is stored once").toBe(1);

  const pw = as(PW);
  const second = await recordWork(pw, ENTRY2, ENTRY2_MARK);
  await approveEntry(co, second, { doubleClick: true });
  await co.waitForTimeout(3_000); // let a second decision, if any, land
  const confirmations = await db<Array<{ id: string }>>(`journal_entry_confirmations?entry_id=eq.${second}&select=id`);
  expect(confirmations.length, "a double-clicked confirmation is stored once").toBe(1);
});

// ── J-RPT ───────────────────────────────────────────────────────────────────

test("J-RPT. the employer's report counts the work it confirmed; its hours sheet opens", async () => {
  expect(s.entryId, "J-WRK recorded and confirmed work").toBeTruthy();
  const co = as(CO);
  await co.goto(`${BASE}/en/dashboard/reports`);
  await expect(co.getByTestId("reports-org-journal")).toHaveCount(0);
  await co.getByRole("main").locator('a[href$="?view=journal"]').click();
  const journal = co.getByTestId("reports-org-journal");
  await expect(co.getByTestId("reports-org-finance")).toHaveCount(0);
  await expect(journal, "the organization's journal report is on the reports page").toBeVisible({ timeout: 30_000 });
  const tile = (label: string) =>
    journal.locator("div").filter({ has: co.locator("dt", { hasText: label }) }).locator("dd").first();
  // J-WRK's work was recorded today and confirmed by this company: inside the seven-day window.
  await expect
    .poll(async () => Number((await tile("Entries recorded").textContent())?.trim()), {
      message: "the recorded work is counted",
      timeout: 30_000,
    })
    .toBeGreaterThanOrEqual(1);
  expect(Number((await tile("Confirmed").textContent())?.trim()), "the confirmed work is counted").toBeGreaterThanOrEqual(1);

  // The employer's hours sheet opens in its working state, not a setup or error panel.
  await co.goto(`${BASE}/en/dashboard/hours`);
  await expect(co.getByRole("main")).toBeVisible({ timeout: 30_000 });
  await expect(co.locator('[data-testid^="hours-state-"]'), "the hours sheet is usable for the company").toHaveCount(0);
});

test("J-NAV native. the company can return from organization areas without JavaScript", async ({ browser }) => {
  // Reuse the company already signed in by the serial local journey. Keep its
  // cookies in memory and leave its original browser context alone.
  const native = await browser.newContext({
    baseURL: BASE,
    storageState: await as(CO).context().storageState(),
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
    javaScriptEnabled: false,
  });
  try {
    const page = await native.newPage();
    const response = await page.goto("/lt/dashboard?category=organization");
    const back = page.getByTestId("organization-door-directory").getByTestId("navigation-back");
    await expect(back).toHaveAttribute("href", "/lt/dashboard?category=menu#organization-areas-link");
    const backOutsideHidden = await back.evaluate(link => link.closest("[hidden]") === null);
    if (!backOutsideHidden) {
      // Only fixed booleans. A diagnostic failure must not change the original result.
      try {
        const stalled = await back.evaluate(link => {
          const hidden = link.closest("[hidden]");
          if (!hidden) return null;
          const visible = (selector: string) => Array.from(document.querySelectorAll(selector))
            .some(node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible");
          return {
            exactDirectory: location.pathname === "/lt/dashboard" && location.search === "?category=organization",
            streamedSegment: hidden.id.startsWith("S:"),
            containsPanel: !!hidden.querySelector('[data-surface="panel"]'),
            containsMain: !!hidden.querySelector("main"),
            containsDirectory: !!hidden.querySelector('[data-testid="organization-door-directory"]'),
            headerVisible: visible('[data-testid="app-header"]'),
            mainVisible: visible("main"),
            loadingVisible: visible('[data-testid="dashboard-section-loading"]'),
            loadingInMain: visible('main [data-testid="dashboard-section-loading"]'),
          };
        }, undefined, { timeout: 1_000 });
        const request = response?.request();
        const dest = await request?.headerValue("sec-fetch-dest");
        console.log("J-NAV native render", JSON.stringify({
          ...stalled,
          documentGet: request?.method() === "GET" && request.resourceType() === "document",
          documentDest: dest === "document",
          destMissing: !dest,
          acceptsHtml: !!(await request?.headerValue("accept"))?.includes("text/html"),
          rscPresent: (await request?.headerValue("rsc")) != null,
        }));
      } catch {
        // The page or request may already be gone. Assert the captured result below.
      }
    }
    expect(backOutsideHidden,
      "the native Back link must not be stranded in hidden streamed HTML").toBe(true);
    await expect(back).toBeVisible();
    await back.click();
    await expect(page).toHaveURL(`${BASE}/lt/dashboard?category=menu#organization-areas-link`);
    const opener = page.getByTestId("organization-areas-link");
    await expect(opener).toHaveAttribute("id", "organization-areas-link");
    expect(await opener.evaluate(link => !link.closest("[hidden]")),
      "the native hash target must also be part of the visible menu").toBe(true);
    await expect(opener).toBeVisible();
    await expect(opener).toBeInViewport({ ratio: 1 });
    await expect(opener).toBeFocused();
  } finally {
    await native.close();
  }
});

test("J-NAV. one category from a projection shows only the worker's or employer's admitted functions", async () => {
  for (const [address, width, trigger, cardId, destination] of [
    [EMP, 375, "header-nav-sheet-trigger", "companyNeed", "/company-need"],
    [CO, 1440, "header-nav-more", "area-people", "/dashboard/company/people"],
  ] as const) {
    const page = as(address);
    await page.setViewportSize({ width, height: width === 375 ? 667 : 900 });
    await page.goto(`${BASE}/lt/dashboard/journal`);
    await page.getByTestId(trigger).click();
    await expect(page).toHaveURL(`${BASE}/lt/dashboard?category=menu`);
    await expect(page.getByTestId("conversation-chat")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const menu = page.getByTestId("header-goal-choices");
    await expect(menu.getByRole("heading", { name: "Ką norite padaryti?" })).toBeVisible();
    const categories = menu.locator("a[data-card-id]");
    await expect(categories).toHaveCount(6);
    const shortcuts = menu.locator("a[data-goal-group]");
    if (width === 375) {
      await expect(shortcuts).toHaveCount(1);
      await expect(menu.locator('a[data-goal-id="work"][data-goal-group="2"]')).toHaveAttribute("href", "/lt/dashboard?category=work&group=2");
      for (const link of await categories.or(shortcuts).all()) await expect(link).toBeInViewport({ ratio: 1 });
    } else {
      const workersGroup = menu.locator('a[data-goal-id="workers"][data-goal-group="2"]');
      await expect(workersGroup).toHaveCount(1);
      await expect(workersGroup).toBeHidden();
      await expect(shortcuts.filter({ visible: true })).toHaveCount(0);
    }
    const places = page.getByTestId("header-shared-places");
    if (width === 375) {
      const trigger = page.locator('a[data-menu-group="places"]');
      await expect(trigger).toBeInViewport({ ratio: 1 });
      await trigger.click();
      await expect(page).toHaveURL(`${BASE}/lt/dashboard?category=menu&group=places`);
      await expect(menu).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Kitos vietos", exact: true })).toBeVisible();
    } else {
      await expect(places.getByRole("heading", { name: "Kitos vietos", exact: true })).toBeVisible();
    }
    for (const id of ["tasks", "documents"]) {
      const link = places.locator(`[data-card-id="${id}"]`);
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", `/lt/dashboard/${id}`);
    }
    if (width === 375) {
      await page.reload();
      await expect(places).toBeVisible();
      await page.getByTestId("navigation-back").click();
      await expect(page).toHaveURL(`${BASE}/lt/dashboard?category=menu`);
      await expect(page.locator('a[data-menu-group="places"]')).toBeFocused();
    }
    await menu.locator('[data-card-id="workers"]').click();
    const categoryUrl = `${BASE}/lt/dashboard?category=workers`;
    await expect(page).toHaveURL(categoryUrl);
    const panel = page.getByTestId("goal-panel");
    await expect(panel).toHaveAttribute("data-goal", "workers");
    await expect(page.getByTestId("goal-rail")).toHaveCount(0);
    await expect(page.getByTestId("conversation-chat")).toHaveCount(0);
    await expect(page.getByTestId("app-header")).toHaveCount(1);
    await expect(panel.locator('[data-card-id="area-people"]')).toHaveCount(address === CO ? 1 : 0);
    const target = panel.locator(`[data-card-id="${cardId}"]`);
    await expect(target).toHaveAttribute("href", `/lt${destination}`);
    await target.click();
    await expect(page).toHaveURL(`${BASE}/lt${destination}`);
    await page.goBack();
    await expect(page).toHaveURL(categoryUrl);
    await expect(panel).toHaveAttribute("data-goal", "workers");
    const actor = address === CO ? "employer" : "worker";
    // (a) Back after a reload, once the page has HYDRATED. The marker is
    // React's own: the panel's DOM node carries its fiber only after hydration.
    await page.reload();
    await expect(panel).toHaveAttribute("data-goal", "workers");
    await page.waitForFunction(() => {
      const node = document.querySelector('[data-testid="goal-panel"]');
      return !!node && Object.keys(node).some((key) => key.startsWith("__reactFiber"));
    });
    await page.goBack();
    await expect(page).toHaveURL(`${BASE}/lt/dashboard?category=menu`);
    await expect(menu, `${actor} at ${width}px sees the restored menu after Back and a hydrated reload`).toBeVisible({ timeout: 10_000 });
    // (b) Back IMMEDIATELY after a reload, before hydration (#3850's case):
    // the previous screen must still come back, not only its address.
    await menu.locator('[data-card-id="workers"]').click();
    await expect(page).toHaveURL(categoryUrl);
    await expect(panel).toHaveAttribute("data-goal", "workers");
    // Deterministic pre-hydration window: hold every app chunk until the
    // restored menu is visible, so no document on this tab can hydrate and
    // the menu can only come from server markup. Released afterwards.
    let releaseChunks!: () => void;
    const chunksHeld = new Promise<void>((resolve) => { releaseChunks = resolve; });
    const holdChunks = async (route: Route) => {
      await chunksHeld;
      // The guard's document load cancels the old document's held requests.
      await route.continue().catch((error: Error) => {
        if (!/already handled|has been closed/.test(error.message)) throw error;
      });
    };
    const previousDocument = await page.evaluate(() => performance.timeOrigin);
    await page.route("**/_next/static/chunks/**", holdChunks);
    try {
      await page.reload({ waitUntil: "commit" });
      // "commit" can resolve before Chromium has switched the tab to the new
      // document; a history command sent then is lost ("restored menu" never
      // shows) or the page is detached ("Not attached to an active page").
      // Back only once the NEW, still unhydrated document has parsed its
      // server markup, the head guard included.
      await page.waitForFunction((previous) => performance.timeOrigin !== previous &&
        !!document.querySelector('[data-testid="goal-panel"][data-goal="workers"]'), previousDocument);
      await page.goBack({ waitUntil: "commit" });
      await expect(page).toHaveURL(`${BASE}/lt/dashboard?category=menu`);
      await expect(menu, `${actor} at ${width}px sees the restored menu after Back before hydration`).toBeVisible({ timeout: 10_000 });
      expect(await menu.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactFiber"))),
        `${actor} at ${width}px: the menu came back before hydration`).toBe(false);
    } finally {
      releaseChunks();
      await page.unroute("**/_next/static/chunks/**", holdChunks);
    }
    const back = page.getByTestId("navigation-back");
    await expect(back, `${actor} at ${width}px can return to the journal`).toHaveAccessibleName("Atgal");
    // Without JavaScript Back is the plain up-a-level link to the assistant.
    await expect(back).toHaveAttribute("href", "/lt/dashboard");
    // The menu above came from server markup while every chunk was held, and
    // its chunks were only released afterwards. Returning to the journal is
    // Back's client handler, so press it once THIS link has hydrated (React
    // attaches its props to the node then); a press before that follows the
    // plain link above instead.
    await page.waitForFunction(() => {
      const node = document.querySelector('[data-testid="navigation-back"]');
      return !!node && Object.keys(node).some((key) => key.startsWith("__reactProps"));
    });
    await back.click({ timeout: 10_000 });
    await expect(page).toHaveURL(`${BASE}/lt/dashboard/journal`);
    await expect(page.getByRole("main").getByRole("heading", { name: "Darbo žurnalas", exact: true })).toBeVisible();
    await expect(menu).toHaveCount(0);
  }

  const worker = as(EMP);
  await worker.goto(`${BASE}/lt/dashboard#goal=orders`);
  await expect(worker).toHaveURL(`${BASE}/lt/dashboard?category=services`);
  await expect(worker.getByTestId("goal-panel")).toHaveAttribute("data-goal", "services");
});

test("J-NAV phone groups. a group-2 card opens in the app and Back returns focus to it", async () => {
  const page = as(EMP);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(`${BASE}/lt/dashboard?category=work&group=2`);
  const rail = page.getByTestId("function-rail");
  const secondGroup = rail.locator('[data-rail-part="groups"] a').nth(1);
  await expect(secondGroup).toHaveAttribute("aria-current", "page");
  // Station cards carry `area-<station>` ids (signed-in-goals.ts `fromArea`).
  // "Work in numbers" is the 9th or 10th Work card, so it is in group 2
  // whether or not the worker-only opportunities card is admitted.
  const opener = rail.locator('a[data-card-id="area-numbers"]');
  await expect(opener).toHaveAttribute("href", "/lt/dashboard/work-in-numbers");
  await expect(opener).toBeInViewport({ ratio: 1 });
  // The card's client handler (it remembers the opener in this history entry)
  // and its router link exist only once THIS node has hydrated: React attaches
  // its props to the node then. A tap before that follows the plain link.
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-testid="function-rail"] a[data-card-id="area-numbers"]');
    return !!node && Object.keys(node).some((key) => key.startsWith("__reactProps"));
  });
  const documentLoads: string[] = [];
  const onRequest = (request: Request) => {
    if (request.resourceType() === "document") documentLoads.push(new URL(request.url()).pathname);
  };
  page.on("request", onRequest);
  try {
    await opener.click();
    await expect(page).toHaveURL(`${BASE}/lt/dashboard/work-in-numbers`);
    await expect(rail).toHaveCount(0);
  } finally {
    page.off("request", onRequest);
  }
  expect(documentLoads, "the card tap is a client navigation, not a document load").toEqual([]);
  await page.goBack({ waitUntil: "commit" });
  await expect(page).toHaveURL(url => url.pathname === "/lt/dashboard" &&
    url.searchParams.get("category") === "work" && url.searchParams.get("group") === "2");
  await expect(secondGroup).toHaveAttribute("aria-current", "page");
  await expect(opener).toBeInViewport({ ratio: 1 });
  await expect(opener, "Back returns focus to the card that opened the page").toBeFocused();
});

test("J-NAV home rail. a home category is a document load and its functions show within 5 s", async ({ browser }) => {
  // Production walk M-6 (runs 47941337318 and 47944883782, 375/390 px): as a
  // client navigation, home → `/dashboard?category=<goal>` finished its RSC
  // request but the section loading state stayed and the function rail never
  // rendered. The home goal rail is a document load again (NativeDocumentLink);
  // menu → category (J-NAV above) stays a client navigation.
  for (const [address, category] of [[EMP, "work"], [CO, "workers"]] as const) {
    const actor = address === CO ? "owner" : "worker";
    const storageState = await as(address).context().storageState();
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      const touch = viewport.width < 768;
      const ctx = await browser.newContext({ baseURL: BASE, storageState, viewport, isMobile: touch, hasTouch: touch });
      try {
        const page = await ctx.newPage();
        const where = `${actor} at ${viewport.width}px`;
        await page.goto("/lt/dashboard");
        const entry = page.getByTestId("goal-rail").locator(`a[data-card-id="${category}"]`);
        await expect(entry, `${where}: the home goal rail offers ${category}`).toHaveAttribute("href", `/lt/dashboard?category=${category}`);
        // Tap only once THIS card has hydrated (React attaches its props then),
        // so its click handler (the opener memory) runs, as in production.
        await page.waitForFunction((id) => {
          const node = document.querySelector(`[data-testid="goal-rail"] a[data-card-id="${id}"]`);
          return !!node && Object.keys(node).some((key) => key.startsWith("__reactProps"));
        }, category);
        let documentLoads = 0;
        const onRequest = (request: Request) => {
          const url = new URL(request.url());
          if (request.resourceType() === "document" && url.pathname === "/lt/dashboard" &&
            url.searchParams.get("category") === category) documentLoads += 1;
        };
        page.on("request", onRequest);
        try {
          if (touch) await entry.tap();
          else await entry.click();
          await expect(page).toHaveURL(`${BASE}/lt/dashboard?category=${category}`);
          const functions = page.getByTestId("function-rail").locator("a[data-rail-card]");
          await expect(functions.nth(1), `${where}: the category's functions show within 5 s`).toBeVisible({ timeout: 5_000 });
          await expect(page.getByTestId("dashboard-section-loading")).toHaveCount(0);
          await expect(functions.first(), `${where}: focus starts on the first function`).toBeFocused();
        } finally {
          page.off("request", onRequest);
        }
        expect(documentLoads, `${where}: the home category tap is a document load`).toBe(1);
        // Close returns to the home and to the card that opened the category.
        const close = page.getByTestId("goal-panel-close");
        await expect.poll(() => close.evaluate(el => Object.keys(el).some(key => key.startsWith("__reactProps")))).toBe(true);
        await close.click();
        await page.waitForURL(url => url.pathname === "/lt/dashboard" && !url.search, { waitUntil: "commit", timeout: 15_000 });
        await expect(entry, `${where}: focus returns to the home card`).toBeFocused();
      } finally {
        await ctx.close();
      }
    }
  }
});
