import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";
import Stripe from "stripe";

import {
  BASE,
  isolatedStack,
  lit,
  mailsTo,
  onboard,
  publishNeed,
  setUpCompany,
  signUp,
  sql,
  sqlExec,
  submitNeed,
  userId,
} from "./isolated-web-a-helpers";

/**
 * PLAN ACCESS ON THE ISOLATED STACK — FREE, trial, paid, after the end
 * (owner scenarios 10–13, 2026-11-12), in .github/workflows/billing-isolated.yml.
 *
 * Production is never involved: the app and Supabase run on 127.0.0.1 on a
 * throwaway runner, production hosts resolve to nowhere, and the job holds NO
 * Stripe credential. Billing is armed in TEST state with placeholder,
 * test-shaped values that open nothing at Stripe.
 *
 * WHAT IS REAL: the browser, the app, its server actions and the one need
 * gate, the local database, and the webhook route with its real signature
 * verification (the events below are signed with the job's own webhook
 * secret, exactly as Stripe signs a delivery).
 * WHAT IS NOT WALKED HERE: Stripe's hosted Checkout and Customer Portal pages
 * and Stripe's own delivery of the events. Those need a Stripe TEST account
 * and stay BLOCKED BY PRECONDITION until the owner provides one; this walk
 * does not claim them.
 *
 * The proof of every step is the stored row or the server's refusal, read
 * after the fact — never the page saying "done".
 */
const WHSEC = process.env.STRIPE_WEBHOOK_SECRET ?? "";
const ENABLED = isolatedStack() && process.env.BILLING_ISOLATED === "1" && /^whsec_/.test(WHSEC);
test.skip(!ENABLED, "isolated billing stack only (BILLING_ISOLATED=1, app and Supabase on 127.0.0.1)");
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const RUN = Date.now().toString(36);
const OWNER = `billing.owner.${RUN}@local.test`;
const PLAN_KEY = "company_pilot";
const SUBSCRIPTION = `sub_test_isolated_${RUN}`;
const ACTIVE = "('submitted','in_review','needs_followup','approved')";
/** Signing only — the SDK never opens a connection in this file. */
const signer = new Stripe("sk_test_isolated_signing_only");

const ids = { owner: "", org: "" };
let clock = Math.floor(Date.now() / 1000);
let page: Page;

function activeNeeds(): number {
  return sql<{ n: number }>(
    `select count(*)::int as n from public.customer_requests
      where status in ${ACTIVE} and (organization_id = ${lit(ids.org)} or (organization_id is null and profile_id = ${lit(ids.owner)}))`,
  )[0].n;
}

function subscriptionRow(): { status: string; test_mode: boolean; plan_key: string } | undefined {
  return sql<{ status: string; test_mode: boolean; plan_key: string }>(
    `select status, test_mode, plan_key from public.billing_subscriptions where organization_id = ${lit(ids.org)}`,
  )[0];
}

/** One signed `customer.subscription.*` delivery to the LOCAL webhook route. */
async function deliver(type: string, status: string, periodDays: number): Promise<void> {
  clock += 10;
  const metadata = {
    plan_key: PLAN_KEY, canonical_plan_key: PLAN_KEY, owner_id: ids.owner, client_reference_id: ids.owner,
    organization_id: ids.org, environment: "test", test_mode: "true",
  };
  const body = JSON.stringify({
    id: `evt_test_isolated_${RUN}_${clock}`, object: "event", type, created: clock, livemode: false,
    data: {
      object: {
        id: SUBSCRIPTION, object: "subscription", livemode: false, customer: `cus_test_isolated_${RUN}`,
        status, cancel_at_period_end: false, metadata,
        items: { data: [{ id: "si_test_isolated", price: { id: "price_test_isolated", unit_amount: 9900, currency: "eur" }, current_period_start: clock, current_period_end: clock + periodDays * 86_400 }] },
      },
    },
  });
  const res = await fetch(`${BASE}/api/billing/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": signer.webhooks.generateTestHeaderString({ payload: body, secret: WHSEC }) },
    body,
  });
  expect(res.status, `${type} is accepted by the webhook route`).toBe(200);
  expect(await res.json(), `${type} is processed`).toMatchObject({ ok: true, processed: true });
}

async function billingView(): Promise<{ state: string | null; status: string | null }> {
  await page.goto(`${BASE}/en/dashboard/account`);
  const fold = page.getByTestId("account-plan-fold");
  await expect(fold).toBeVisible({ timeout: 30_000 });
  if ((await fold.getAttribute("open")) === null) await fold.locator("summary").first().click();
  const section = page.getByTestId("account-billing-status");
  await expect(section).toBeVisible({ timeout: 30_000 });
  return { state: await section.getAttribute("data-billing-state"), status: await section.getAttribute("data-subscription-status") };
}

async function expectRefused(role: string): Promise<void> {
  const before = activeNeeds();
  // The intake's address ends in a #fragment: going to it from the same page
  // is a same-document navigation that keeps the form's "sent" state. Leave
  // the page first, so the person meets a fresh form.
  await page.goto(`${BASE}/en/dashboard/account`);
  await submitNeed(page, BASE, role, "LT");
  await expect(page.getByRole("main").getByTestId("demand-open-need-limit"), "the server refuses the need").toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("main").getByTestId("demand-done")).toHaveCount(0);
  expect(activeNeeds(), "nothing was stored by the refused attempt").toBe(before);
}

test("B-0. a new organization owner signs up; billing is armed in TEST state on this stack only", async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await signUp(page, BASE, OWNER);
  await onboard(page, "hire", `Synthetic Billing Owner ${RUN}`);
  await setUpCompany(page, `Synthetic Billing Co ${RUN}`);
  ids.owner = await userId(OWNER);
  const orgs = sql<{ id: string }>(`select id from public.organizations where owner_profile_id = ${lit(ids.owner)}`);
  expect(orgs.length, "the owner has exactly one organization").toBe(1);
  ids.org = orgs[0].id;
  const view = await billingView();
  expect(view.state, "this stack is in Stripe TEST state — never live").toBe("stripe_test");
  expect(subscriptionRow(), "a new organization holds no subscription").toBeUndefined();
});

test("S10. FREE: one need is accepted, the next is refused by the server", async () => {
  await publishNeed(page, BASE, `Billing need one ${RUN}`, "LT");
  expect(activeNeeds()).toBe(1);
  await expectRefused(`Billing need refused ${RUN}`);
  // A direct webhook without a valid signature changes nothing either.
  const forged = await fetch(`${BASE}/api/billing/webhook`, {
    method: "POST", headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=forged" }, body: "{}",
  });
  expect(forged.status, "an unsigned delivery is refused").toBe(400);
  expect(subscriptionRow()).toBeUndefined();
});

test("S12. TRIAL: a trialing subscription gives the paid plan for the set time — to this organization only", async () => {
  await deliver("customer.subscription.created", "trialing", 14);
  expect(subscriptionRow()).toMatchObject({ status: "trialing", test_mode: true, plan_key: PLAN_KEY });
  expect((await billingView()).status).toBe("trialing");
  await publishNeed(page, BASE, `Billing need two ${RUN}`, "LT");
  expect(activeNeeds(), "the FREE ceiling is lifted during the trial").toBe(2);
  // The trial belongs to one organization: no other organization got a row.
  const others = sql<{ n: number }>(
    `select count(*)::int as n from public.billing_subscriptions where organization_id is distinct from ${lit(ids.org)}`,
  )[0].n;
  expect(others, "no other organization received a subscription").toBe(0);
});

test("S11. PREMIUM: an active subscription keeps the plan with no need ceiling", async () => {
  await deliver("customer.subscription.updated", "active", 30);
  expect(subscriptionRow()).toMatchObject({ status: "active", test_mode: true });
  expect((await billingView()).status).toBe("active");
  await publishNeed(page, BASE, `Billing need three ${RUN}`, "LT");
  expect(activeNeeds()).toBe(3);
});

test("S13. AFTER THE END: the data stays, the subscription is history, and new needs are refused", async () => {
  await deliver("customer.subscription.deleted", "canceled", 30);
  expect(subscriptionRow(), "the row is kept as history, not deleted").toMatchObject({ status: "cancelled" });
  expect(activeNeeds(), "every need created under the plan is still there and still active").toBe(3);
  await expectRefused(`Billing need after end ${RUN}`);
  // A late 'active' event for the same subscription cannot revive it.
  clock += 10;
  await fetchLate();
  expect(subscriptionRow()).toMatchObject({ status: "cancelled" });
  await page.context().close();
});

/** A newer `active` event for the cancelled subscription: acknowledged, never applied. */
async function fetchLate(): Promise<void> {
  const body = JSON.stringify({
    id: `evt_test_isolated_${RUN}_late`, object: "event", type: "customer.subscription.updated", created: clock, livemode: false,
    data: { object: { id: SUBSCRIPTION, object: "subscription", livemode: false, customer: `cus_test_isolated_${RUN}`, status: "active", cancel_at_period_end: false,
      metadata: { plan_key: PLAN_KEY, canonical_plan_key: PLAN_KEY, owner_id: ids.owner, client_reference_id: ids.owner, organization_id: ids.org }, items: { data: [] } } },
  });
  const res = await fetch(`${BASE}/api/billing/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": signer.webhooks.generateTestHeaderString({ payload: body, secret: WHSEC }) },
    body,
  });
  expect(res.status).toBe(200);
}

/**
 * ORDER AND PAYMENT BY INVOICE — the whole chain, on the same throwaway stack.
 *
 * An invoice plan is written in LIVE mode (set_organization_invoice_plan_v1), so the app armed in
 * TEST state above can never read it. This walk therefore starts two more instances of the SAME
 * build, both on 127.0.0.1 and both refusing a non-local database (LM_ACCEPTANCE_MODE):
 *   LIVE_APP  live-SHAPED placeholders and the owner's order switch off: plan limits are enforced,
 *             no card order is offered, and the order by invoice is the way to a paid plan;
 *   OFF_APP   online payment off entirely: the plan holds there too.
 * The placeholders open nothing: the walk first proves that no Stripe host resolves here. App mail
 * goes to a local catcher that relays nothing.
 *
 * Set in the throwaway database, because no screen can do it: the START price row, the operator's
 * admin role, files past the free storage allowance, and the passing of the end date.
 */
test.describe("order and payment by invoice", () => {
  const LIVE_APP = "http://127.0.0.1:3002";
  const OFF_APP = "http://127.0.0.1:3003";
  const APP_MAIL = "http://127.0.0.1:54335";
  const CATCHER = "billing_walk_mailpit";
  // Named like a real customer: a marked test name is kept out of the operator's pipeline.
  const COMPANY = `Invoice Walk Co ${RUN}`;
  const BUYER = `invoice.buyer.${RUN}@invoice-walk.example`;
  const ADMIN = `invoice.admin.${RUN}@local.test`;
  const INVOICES = [`LM-${RUN}-1`, `LM-${RUN}-2`] as const;
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const shown = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(iso));

  const buyer = { id: "", org: "", document: "" };
  const apps: ChildProcess[] = [];
  let signUpDoor = "";
  let visitor: Page;
  let operator: Page;

  async function startApp(origin: string, env: Record<string, string>): Promise<void> {
    const child = spawn(
      "pnpm",
      ["exec", "next", "start", "-H", "127.0.0.1", "-p", new URL(origin).port],
      { env: { ...process.env, ...env }, stdio: "ignore", detached: true },
    );
    apps.push(child);
    await expect
      .poll(async () => (await fetch(`${origin}/en`).catch(() => null))?.status ?? 0, { message: `${origin} answers`, timeout: 90_000 })
      .toBe(200);
  }

  let mailDir = "";
  /** The local mail catcher of signup-isolated.yml: implicit TLS on 465, any login, relays nothing. */
  async function startMailCatcher(): Promise<string> {
    const dir = (mailDir = mkdtempSync(path.join(tmpdir(), "billing-mail-")));
    chmodSync(dir, 0o755);
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${dir}/key.pem`, "-out", `${dir}/cert.pem`,
      "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"], { stdio: "ignore" });
    chmodSync(`${dir}/key.pem`, 0o644);
    // The stack's own mail catcher gives the image and the network.
    const [image, network] = execFileSync("docker", ["inspect", "supabase_inbucket_labourmarketai", "--format", "{{.Config.Image}} {{.HostConfig.NetworkMode}}"], { encoding: "utf8" }).trim().split(" ");
    execFileSync("docker", ["run", "-d", "--rm", "--name", CATCHER, "--network", network, "-p", "127.0.0.1:465:1025", "-p", "127.0.0.1:54335:8025", "-v", `${dir}:/certs:ro`,
      "-e", "MP_SMTP_TLS_CERT=/certs/cert.pem", "-e", "MP_SMTP_TLS_KEY=/certs/key.pem", "-e", "MP_SMTP_REQUIRE_TLS=true",
      "-e", "MP_SMTP_AUTH_ACCEPT_ANY=true", image], { stdio: "ignore" });
    await expect
      .poll(async () => (await fetch(`${APP_MAIL}/api/v1/info`).catch(() => null))?.status ?? 0, { message: "the mail catcher answers", timeout: 60_000 })
      .toBe(200);
    return `${dir}/cert.pem`;
  }

  const needs = () =>
    sql<{ n: number }>(`select count(*)::int as n from public.customer_requests where status in ${ACTIVE} and organization_id = ${lit(buyer.org)}`)[0].n;

  const plan = () =>
    sql<{ id: string; plan_key: string; status: string; test_mode: boolean; current_period_end: string; provider_subscription_id: string }>(
      `select id, plan_key, status, test_mode, current_period_end, provider_subscription_id
         from public.billing_subscriptions where organization_id = ${lit(buyer.org)}`,
    );

  const files = () =>
    sql<{ n: number }>(`select count(*)::int as n from public.document_files where org_document_id = ${lit(buyer.document)}`)[0].n;

  async function openPlan(origin: string): Promise<ReturnType<Page["getByTestId"]>> {
    await visitor.goto(`${origin}/en/dashboard/account`);
    const fold = visitor.getByTestId("account-plan-fold");
    await expect(fold).toBeVisible({ timeout: 30_000 });
    if ((await fold.getAttribute("open")) === null) await fold.locator("summary").first().click();
    await expect(visitor.getByTestId("account-billing-status")).toBeVisible({ timeout: 30_000 });
    return fold;
  }

  async function needRefused(role: string): Promise<void> {
    const before = needs();
    await visitor.goto(`${LIVE_APP}/en/dashboard/account`);
    await submitNeed(visitor, LIVE_APP, role, "LT");
    await expect(visitor.getByRole("main").getByTestId("demand-open-need-limit"), "the server refuses the need").toBeVisible({ timeout: 30_000 });
    expect(needs(), "the refused need is not stored").toBe(before);
  }

  async function needAccepted(role: string): Promise<void> {
    const before = needs();
    await visitor.goto(`${LIVE_APP}/en/dashboard/account`);
    await publishNeed(visitor, LIVE_APP, role, "LT");
    expect(needs(), "the need is stored").toBe(before + 1);
  }

  /** One file through the organization's own document register; the server's answer. */
  async function uploadFile(expected: "uploaded" | "storage_quota_exceeded"): Promise<void> {
    const before = files();
    await visitor.goto(`${LIVE_APP}/en/dashboard/documents`);
    const form = visitor.getByRole("main").locator(`form:has(input[name="orgDocumentId"][value="${buyer.document}"]):has(input[type="file"])`);
    await form.locator('input[type="file"]').setInputFiles({
      name: "price-list.pdf", mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4\n% synthetic ${before}\n%%EOF\n`),
    });
    await form.getByTestId("org-document-upload-submit").click();
    await visitor.waitForURL(new RegExp(`docNotice=${expected}`), { timeout: 30_000 });
    expect(files(), `the file is ${expected}`).toBe(before + (expected === "uploaded" ? 1 : 0));
  }

  /** The organization the operator knows by its name; the option is chosen by that name. */
  async function pickOrganization(form: ReturnType<Page["getByTestId"]>): Promise<void> {
    const option = form.locator("select").first().locator("option", { hasText: COMPANY });
    await expect(option, "one organization of that name").toHaveCount(1);
    await form.locator("select").first().selectOption((await option.getAttribute("value")) ?? "");
  }

  /** The operator's own form: the organization by its name, the plan, the last paid day, the invoice. */
  async function givePlan(until: string, invoice: string): Promise<void> {
    await operator.goto(`${LIVE_APP}/en/dashboard/admin/billing`);
    const form = operator.getByTestId("admin-invoice-plan");
    await pickOrganization(form);
    await form.locator("select").nth(1).selectOption(PLAN_KEY);
    await form.locator('input[type="date"]').fill(until);
    await form.locator('input:not([type="date"])').fill(invoice);
    await form.locator('button[type="submit"]').click();
    await expect(form.getByRole("status"), "the plan is saved").toHaveClass(/state-success/, { timeout: 30_000 });
    await expect(form.getByTestId("admin-invoice-plan-current"), "the plan and its end date are shown").toContainText(until, { timeout: 30_000 });
    await expect(form.locator("select").first().locator("option", { hasText: COMPANY }), "the list names what to renew").toHaveText(`${COMPANY} · START · ${until}`);
  }

  /** The plan by name with its end date, and nothing beside it that says otherwise. */
  async function accountShowsPlan(until: string): Promise<void> {
    for (const [origin, state] of [[LIVE_APP, "stripe_live"], [OFF_APP, "disabled"]] as const) {
      const fold = await openPlan(origin);
      await expect(visitor.getByTestId("account-billing-status")).toHaveAttribute("data-billing-state", state);
      await expect(visitor.getByTestId("account-billing-invoice-plan"), `${state}: the plan is named`).toContainText("START");
      await expect(fold, `${state}: the end date`).toContainText(`Valid until ${shown(until)}`);
      await expect(fold, `${state}: nothing contradicts the plan`).not.toContainText(
        /not active yet|free plan|No subscription|not open|payments are off|No payment account|order request|Activate the/i,
      );
      await expect(fold.getByTestId("account-billing-order")).toHaveCount(0);
      await visitor.screenshot({ path: test.info().outputPath(`account-${state}.png`), fullPage: true });
    }
  }

  async function newPage(browser: Browser): Promise<Page> {
    return (await browser.newContext({ timezoneId: "UTC" })).newPage();
  }

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    for (const host of ["api.stripe.com", "checkout.stripe.com", "billing.stripe.com"]) {
      const found = await lookup(host, { all: true }).catch(() => []);
      expect(found.filter((a) => a.address !== "0.0.0.0" && a.address !== "::"), `${host} resolves to nowhere here`).toEqual([]);
    }
    // START as the production catalogue holds it: its price was set there as data, not by a migration.
    sqlExec("update public.plans set name_en = 'START', name_lt = 'START', price_eur_monthly = 95, active = true where slug = 'business'");
    const cert = await startMailCatcher();
    const mail = {
      LM_SMTP_HOST: "localhost", LM_SMTP_PORT: "465", LM_SMTP_USER: "ci-catcher", LM_SMTP_PASS: "ci-catcher-accepts-any-login",
      LM_SMTP_FROM: "LabourMarket.ai CI <noreply@ci.labourmarket.test>", NODE_EXTRA_CA_CERTS: cert,
    };
    // Assembled here so that no file of the repository holds a live-shaped literal.
    const placeholder = (kind: string) => [kind, "live", "isolated_placeholder_opens_nothing"].join("_");
    await startApp(LIVE_APP, {
      ...mail, STRIPE_MODE: "live", STRIPE_LIVE_ACTIVATION: "approved-by-owner",
      STRIPE_SECRET_KEY: placeholder("sk"), STRIPE_PUBLISHABLE_KEY: placeholder("pk"),
    });
    await startApp(OFF_APP, { PAYMENTS_ENABLED: "false" });
    visitor = await newPage(browser);
    operator = await newPage(browser);
  });

  test.afterAll(async () => {
    await visitor?.context().close();
    await operator?.context().close();
    for (const child of apps) {
      try {
        if (child.pid) process.kill(-child.pid);
      } catch {
        // The app has already ended.
      }
    }
    execFileSync("docker", ["rm", "-f", CATCHER], { stdio: "ignore" });
    if (mailDir) rmSync(mailDir, { recursive: true, force: true });
  });

  test("I-1. a visitor orders START by invoice on /pricing; the request is stored and the team is told", async () => {
    await visitor.goto(`${LIVE_APP}/en/pricing`);
    const card = visitor.getByTestId("pricing-plan-business");
    await expect(card.getByTestId("pricing-price-business")).toHaveText("€95/month");
    await expect(async () => {
      await card.getByTestId("plan-request-open-business").click({ timeout: 5_000 });
      await expect(card.getByTestId("plan-request-form")).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    const form = card.getByTestId("plan-request-form");
    await form.locator('input[name="name"]').fill(COMPANY);
    await form.locator('input[name="email"]').fill(BUYER);
    await form.locator('select[name="country"]').selectOption("LT");
    // The spam guard refuses a send inside its minimum fill time.
    await visitor.waitForTimeout(3_500);
    await form.getByTestId("plan-request-send").click();
    const received = card.getByTestId("plan-request-received");
    await expect(received, "the order is received").toBeVisible({ timeout: 60_000 });
    signUpDoor = (await received.getByTestId("plan-request-signup").getAttribute("href")) ?? "";

    expect(
      sql(`select company_name, source_path, sector, status from public.company_need_public_intakes where contact_email = ${lit(BUYER)}`),
      "one stored order, with its plan",
    ).toEqual([{ company_name: COMPANY, source_path: "/en/request/plan-start", sector: "Planas START", status: "new" }]);
    const mails = await mailsTo(APP_MAIL, "info@labourmarket.ai");
    expect(mails.map((m) => m.subject), "one mail to the team mailbox").toEqual(["Nauja užklausa: Plano START užsakymas"]);
    expect(mails[0].text, "the mail names no company and no contact").not.toMatch(new RegExp(`${COMPANY}|${BUYER}`));

    // Once the card can be ordered online, the invoice stays as its second action.
    await visitor.goto(`${BASE}/en/pricing`);
    await expect(card).toHaveAttribute("data-open", "true");
    await expect(card.getByTestId("plan-request-open-business")).toHaveText("Pay by invoice");
  });

  test("I-2. the administrator sees the order in the request queue and in the pipeline", async () => {
    await signUp(operator, LIVE_APP, ADMIN);
    await onboard(operator, "work", `Synthetic Operator ${RUN}`);
    await operator.waitForURL(/\/en\/dashboard/, { timeout: 60_000 });
    sqlExec(`insert into public.profile_roles (profile_id, role) values (${lit(await userId(ADMIN))}, 'admin')`);
    await operator.goto(`${LIVE_APP}/en/dashboard/admin/company-need-intakes`);
    const row = operator.getByTestId("admin-company-need-intakes-list").locator("li", { hasText: COMPANY });
    await expect(row).toContainText("Planas START", { timeout: 30_000 });
    await expect(row).toContainText(BUYER);
    await operator.goto(`${LIVE_APP}/en/dashboard/admin/pipeline`);
    await expect(operator.getByRole("main")).toContainText(COMPANY, { timeout: 30_000 });
  });

  test("I-3. the customer signs up from the order and registers the organization on FREE", async () => {
    await signUp(visitor, LIVE_APP, BUYER, signUpDoor);
    await onboard(visitor, "hire", `Synthetic Invoice Buyer ${RUN}`);
    await setUpCompany(visitor, COMPANY);
    buyer.id = await userId(BUYER);
    const orgs = sql<{ id: string }>(`select id from public.organizations where owner_profile_id = ${lit(buyer.id)} and organization_type <> 'team'`);
    expect(orgs.length, "one organization").toBe(1);
    buyer.org = orgs[0].id;
    expect(plan(), "no plan yet").toEqual([]);

    await needAccepted(`Invoice need one ${RUN}`);
    await needRefused(`Invoice need refused ${RUN}`);

    // A register entry through the page; then stored files past the free allowance, set in the database.
    await visitor.goto(`${LIVE_APP}/en/dashboard/documents`);
    const create = visitor.getByRole("main").getByTestId("org-documents-create");
    await create.locator("summary").first().click();
    await create.locator('input[name="title"]').fill(`Price list ${RUN}`);
    await create.getByTestId("org-documents-create-submit").click();
    await visitor.waitForURL(/docNotice=created/, { timeout: 30_000 });
    buyer.document = sql<{ id: string }>(`select id from public.org_documents where organization_id = ${lit(buyer.org)}`)[0].id;
    sqlExec(
      `with d as (insert into public.org_documents (organization_id, document_type_slug, title, status, created_by)
                  select ${lit(buyer.org)}, document_type_slug, 'Archive ' || n, 'archived', ${lit(buyer.id)}
                    from public.org_documents, generate_series(1, 9) n where id = ${lit(buyer.document)} returning id)
       insert into public.document_files (scope, org_document_id, version, storage_path, original_filename, mime_type, byte_size, content_sha256, uploaded_by, superseded_at)
       select 'organization', d.id, v, 'walk/' || d.id || '/' || v, 'archive.pdf', 'application/pdf', 5242880, repeat('0', 64), ${lit(buyer.id)}, now()
         from d, generate_series(1, 50) v`,
    );
    await uploadFile("storage_quota_exceeded");
  });

  test("I-4. the administrator gives START with an end date; the account page shows it and nothing contradicts it", async () => {
    await givePlan(day(30), INVOICES[0]);
    expect(plan()).toMatchObject([{ plan_key: PLAN_KEY, status: "active", test_mode: false }]);
    expect(plan()[0].provider_subscription_id).toMatch(/^manual_/);
    await accountShowsPlan(day(30));
  });

  test("I-5. needs and file storage follow the plan", async () => {
    await needAccepted(`Invoice need two ${RUN}`);
    await needAccepted(`Invoice need three ${RUN}`);
    await uploadFile("uploaded");
  });

  test("I-6. the end date passes: the plan ends, nothing is lost, and the free limits are back", async () => {
    sqlExec(`update public.billing_subscriptions set current_period_end = now() - interval '1 minute' where organization_id = ${lit(buyer.org)}`);
    for (const origin of [LIVE_APP, OFF_APP]) {
      const fold = await openPlan(origin);
      await expect(fold.getByTestId("account-billing-invoice-plan"), "no plan is claimed").toHaveCount(0);
      await expect(fold).not.toContainText(/Valid until|START/);
      await expect(fold, "and the way to order again is named").toContainText("send an order request");
      await visitor.screenshot({ path: test.info().outputPath(`ended-${new URL(origin).port}.png`), fullPage: true });
    }
    expect(needs(), "every need is still there").toBe(3);
    await visitor.goto(`${LIVE_APP}/en/dashboard/company/needs`);
    for (const n of ["one", "two", "three"]) {
      await expect(visitor.getByRole("main")).toContainText(`Invoice need ${n} ${RUN}`, { timeout: 30_000 });
    }
    await needRefused(`Invoice need after the end ${RUN}`);
    await uploadFile("storage_quota_exceeded");
    expect(files(), "the stored file is still there").toBe(1);
    await operator.goto(`${LIVE_APP}/en/dashboard/admin/billing`);
    const form = operator.getByTestId("admin-invoice-plan");
    await pickOrganization(form);
    await expect(form.getByTestId("admin-invoice-plan-current"), "the operator sees no plan in force").toHaveCount(0);
    await expect(operator.getByTestId("admin-billing"), "and the subscription list says it ended").toContainText(/company_pilotmanual overrideexpired/);
  });

  test("I-7. renewal: a new end date and invoice give the plan back, on the same record, with both invoices kept", async () => {
    const before = plan()[0].id;
    await givePlan(day(60), INVOICES[1]);
    expect(plan(), "still one plan record").toHaveLength(1);
    expect(plan()[0]).toMatchObject({ id: before, status: "active" });
    await accountShowsPlan(day(60));
    await needAccepted(`Invoice need four ${RUN}`);
    await uploadFile("uploaded");
    expect(
      sql<{ invoice: string; until: string }>(
        `select payload->>'invoice_reference' as invoice, left(payload->>'valid_until', 10) as until from public.audit_logs
          where action = 'organization_invoice_plan_granted' and entity_id = ${lit(buyer.org)} order by created_at`,
      ),
      "each invoice is in the audit trail",
    ).toEqual([{ invoice: INVOICES[0], until: day(30) }, { invoice: INVOICES[1], until: day(60) }]);
  });
});
