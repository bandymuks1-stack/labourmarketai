import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";

import {
  BASE,
  PASSWORD,
  SB_ANON,
  SB_SERVICE,
  SB_URL,
  accessToken,
  isolatedStack,
  lit,
  setUpCompany,
  signIn,
  signUp,
  sql,
  sqlExec,
  stackMailLink,
  userId,
} from "./isolated-web-a-helpers";

/**
 * ONE PERSON, ONE CONTINUOUS PROFESSIONAL HISTORY — across surfaces and
 * organizations (issue #3354, decision 0025), on the THROWAWAY local stack of
 * .github/workflows/signup-isolated.yml. Synthetic people only, created in a
 * database that dies with the CI job; a pass here is PASS_CI_ONLY.
 *
 *   O  owns organization A (real sign-up + company setup) and is a MANAGER of
 *      organization B (a governance seat P offers and O accepts);
 *   P  owns organization B;
 *   W1 is an employee of A only; W2 is an employee of BOTH A and B (each joins
 *      through the organization's own invitation link).
 *   Journal: W1 8 h in A; W2 6 h in A and 5 h in B; O 3 h of own work in A.
 *   Imported history in A: roster person R1 (3 day records, 7 + 6 + 5 h) that
 *   O offers to W1 and W1 confirms on their own profile (worker_confirmed);
 *   roster person R2 (2 records, 4 + 4 h) that stays unlinked.
 *
 * The questions (EX-1..EX-5): leadership is a role WITHOUT hours, workers'
 * hours never land on the owner/manager, the personal CV and Living CV
 * (Work in Numbers) say the same totals, confirmed imported history joins the
 * person's own total, the company's own surfaces show roster people with a
 * person-page link only once confirmed (a place's detail opens from its tile,
 * and each person there opens the company's own card), and another
 * organization sees none of it. Screenshots at 375 / 1440 px (the place detail
 * in light and dark) go to test-results/experience-integration/ and are
 * uploaded by the job as the `experience-integration` artifact.
 *
 * Seeding: everything is done through the product's own forms, except the
 * IMPORTED history rows (organization_people + evidence_import_sessions +
 * organization_evidence_records), which are written with the local service
 * key exactly as integrated-product-chain.spec.ts 6d does — the CSV import UI
 * is not what this walk is about. The LINK is still offered and confirmed
 * through the real UI.
 */

test.skip(!isolatedStack() || !SB_ANON, "local stack only (SIGNUP_ISOLATED=1, app and Supabase on 127.0.0.1)");
test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

const RUN = Date.now().toString(36);
const mail = (who: string) => `experience.${who}.${RUN}@local.test`;
const OUT = join(process.cwd(), "test-results", "experience-integration");

const O = mail("owner-a");
const P = mail("owner-b");
const W1 = mail("worker-one");
const W2 = mail("worker-two");
// W3 has no account when EX-8 starts: invited by e-mail from the roster.
const W3 = mail("worker-three");

const ORG_A = `QA-SYNTHETIC Alpha Works ${RUN}`;
const ORG_B = `QA-SYNTHETIC Beta Services ${RUN}`;
const O_NAME = `Synthetic Owner Manager ${RUN}`;
const P_NAME = `Synthetic Owner Beta ${RUN}`;
const W1_NAME = `Synthetic Worker One ${RUN}`;
const W2_NAME = `Synthetic Worker Two ${RUN}`;
const W3_NAME = `Synthetic Worker Three ${RUN}`;
const R1_NAME = `Synthetic Roster Linked ${RUN}`;
const R2_NAME = `Synthetic Roster Unlinked ${RUN}`;
const R3_NAME = `Synthetic Roster Invited ${RUN}`;

/** Journal texts: plain sentences with one stated duration, no "including". */
// The marks go into journal TEXT, which the work-log reader parses for
// hours: a base-36 run tag such as "…5std3…" reads as "5 hours" before the
// stated hours. The marks therefore carry the run tag in letters only.
const TAG = RUN.replace(/\d/g, (d) => "qrstuvwxyz"[Number(d)]!);
const MARK = {
  w1a: `QA-SYNTHETIC w1a ${TAG}`,
  w2a: `QA-SYNTHETIC w2a ${TAG}`,
  w2b: `QA-SYNTHETIC w2b ${TAG}`,
  oa: `QA-SYNTHETIC oa ${TAG}`,
};
const TEXT = {
  w1a: `${MARK.w1a}: plastered the hallway walls, 8 hours`,
  w2a: `${MARK.w2a}: painted the stairwell, 6 hours`,
  w2b: `${MARK.w2b}: serviced the boiler room pumps, 5 hours`,
  oa: `${MARK.oa}: priced the next renovation and ordered materials, 3 hours`,
};
const R1_RECORDS = [
  { date: "2025-03-10", hours: 7 },
  { date: "2025-03-11", hours: 6 },
  { date: "2025-03-12", hours: 5 },
] as const;
const R2_RECORDS = [
  { date: "2025-04-07", hours: 4 },
  { date: "2025-04-08", hours: 4 },
] as const;
const R1_HOURS = R1_RECORDS.reduce((s, r) => s + r.hours, 0); // 18
const R3_RECORDS = [
  { date: "2025-05-05", hours: 8 },
  { date: "2025-05-06", hours: 3 },
] as const;
const R3_HOURS = R3_RECORDS.reduce((s, r) => s + r.hours, 0); // 11

const s = {
  oId: "",
  pId: "",
  w1Id: "",
  w2Id: "",
  w1WorkerId: "",
  orgA: "",
  orgB: "",
  r1: "",
  r2: "",
  membershipId: "",
  r3: "",
  w3Id: "",
  w3WorkerId: "",
};

// ── people: one browser context per person for the whole walk ──────────────
const people = new Map<string, { ctx: BrowserContext; page: Page }>();
async function fresh(browser: Browser, address: string): Promise<Page> {
  const ctx = await browser.newContext({ timezoneId: "UTC" });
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

const sha = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");

/** Service-role write on the LOCAL stack — imported history rows only. */
async function seed<T>(table: string, body: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${SB_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: {
      apikey: SB_SERVICE,
      Authorization: `Bearer ${SB_SERVICE}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`local seed ${table} → ${r.status} ${await r.text()}`);
  return ((await r.json()) as T[])[0]!;
}

/** A REST read AS a signed-in person: what row-level security lets THEM see. */
async function readAs<T>(address: string, path: string): Promise<T[]> {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    headers: { apikey: SB_ANON, Authorization: `Bearer ${await accessToken(address)}` },
  });
  // Both tables grant SELECT to authenticated, so row-level security answers a
  // hidden row with an empty 200. A 401 / 403 means the token itself failed, and
  // must fail the check instead of passing it as "nothing visible".
  if (!r.ok) throw new Error(`rls read ${path.split("?")[0]} → ${r.status}`);
  return (await r.json()) as T[];
}

function ownedOrg(profileId: string): string {
  const orgs = sql<{ id: string }>(
    `select id from public.organizations where owner_profile_id = ${lit(profileId)} and organization_type <> 'team'`,
  );
  if (orgs.length !== 1) throw new Error(`expected one owned organization, found ${orgs.length}`);
  return orgs[0]!.id;
}

function engagementId(profileId: string, orgId: string, relationship: string): string {
  const rows = sql<{ id: string }>(
    `select id from public.engagement_contexts
      where profile_id = ${lit(profileId)} and organization_id = ${lit(orgId)}
        and relationship_slug = ${lit(relationship)} and status = 'active'`,
  );
  if (rows.length !== 1) throw new Error(`expected one active ${relationship} engagement, found ${rows.length}`);
  return rows[0]!.id;
}

/** Sign up and onboard through the real wizard; `intents` may be several. */
async function signUpAndOnboard(page: Page, address: string, name: string, intents: readonly string[]): Promise<void> {
  await signUp(page, BASE, address);
  for (const intent of intents) {
    await page.getByTestId(`onboarding-intent-${intent}`).click();
    await expect(page.getByTestId(`onboarding-intent-${intent}`)).toHaveAttribute("aria-pressed", "true");
  }
  await page.getByTestId("onboarding-intents-continue").click();
  await page.getByTestId("onboarding-display-name").fill(name);
  await page.getByTestId("onboarding-country").click();
  await page.getByRole("option", { name: /Lithuania/ }).first().click();
  await page.getByTestId("onboarding-submit").click();
}

/** The person proves their mailbox the product's own way (a governance seat is
 *  addressed by e-mail and resolves only for a verified address). */
async function verifyEmail(page: Page, address: string): Promise<void> {
  await page.goto(`${BASE}/en/dashboard/network`);
  const prompt = page.getByRole("main").getByTestId("network-email-unverified");
  await expect(prompt, "a new account is asked to confirm its address").toBeVisible({ timeout: 30_000 });
  await prompt.getByTestId("verify-email-send").click();
  await expect(prompt.getByTestId("verify-email-sent")).toBeVisible({ timeout: 30_000 });
  await page.goto(await stackMailLink(address));
  await page.waitForURL((url) => url.host === new URL(BASE).host && !url.pathname.includes("/auth/callback"), {
    timeout: 60_000,
  });
}

/** The organization's owner mints a single-use "join my organization" link. */
async function joinLink(owner: Page, orgId: string, name: string): Promise<string> {
  await owner.goto(`${BASE}/en/dashboard/network?invite=1&type=join_organization&org=${orgId}#network-invite`);
  const panel = owner.getByRole("main").getByTestId("invite-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId("invite-organization")).toHaveValue(orgId);
  await panel.getByTestId("invite-mode-link").click();
  await panel.getByTestId("invite-name").fill(name);
  await panel.getByTestId("invite-submit").click();
  const copy = panel.getByTestId("invite-copy-link").first();
  await expect(copy, "the invitation link is handed to the owner").toBeVisible({ timeout: 30_000 });
  const raw = await copy.getAttribute("data-invite-link");
  expect(raw, "an invitation link").toBeTruthy();
  return local(raw!);
}

async function expectEmployee(profileId: string, orgId: string, message: string): Promise<void> {
  await expect
    .poll(
      () =>
        sql<{ n: number }>(
          `select count(*)::int as n from public.engagement_contexts
            where profile_id = ${lit(profileId)} and organization_id = ${lit(orgId)}
              and relationship_slug = 'employee' and status = 'active'`,
        )[0]?.n ?? 0,
      { message, timeout: 30_000 },
    )
    .toBe(1);
}

/** A new person registers through the link and becomes the organization's employee. */
async function registerThroughLink(browser: Browser, link: string, address: string, name: string, orgId: string): Promise<string> {
  const w = await fresh(browser, address);
  await w.goto(link);
  await w.getByTestId("invite-register").click();
  await w.waitForURL(/\/en\/auth\/signup/, { timeout: 30_000 });
  // A join link asks for the address; an invitation ADDRESSED to one person
  // shows it masked and read-only, and must not be typed over.
  const invited = w.locator('input[name="invited-address"]');
  const open = w.locator('input[type="email"]');
  await expect(invited.or(open).first(), "the sign-up form shows its address field").toBeVisible({ timeout: 30_000 });
  if (await invited.count()) {
    await expect(invited, "the addressed invitation keeps its address read-only").toHaveAttribute("readonly", "");
  } else {
    await open.fill(address);
  }
  await w.locator('input[name="password"]').fill(PASSWORD);
  const confirm = w.locator('input[name="confirm_password"]');
  if (await confirm.count()) await confirm.fill(PASSWORD);
  await w.locator('form button[type="submit"]').click();
  await w.waitForURL(/\/en\/(onboarding|invite|dashboard)/, { timeout: 60_000 });
  if (/\/onboarding/.test(w.url())) {
    // An invitation into an existing organization asks no "what did you
    // come for" question (owner P0 2026-11-22); older links still may.
    const intent = w.getByTestId("onboarding-intent-work");
    if (await intent.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false)) {
      await intent.click();
      await w.getByTestId("onboarding-intents-continue").click();
    }
    await w.getByTestId("onboarding-display-name").fill(name);
    await w.getByTestId("onboarding-country").click();
    await w.getByRole("option", { name: /Lithuania/ }).first().click();
    await w.getByTestId("onboarding-submit").click();
  }
  await w.waitForURL(/\/en\/(dashboard|invite)/, { timeout: 60_000 });
  if (/\/invite\//.test(w.url())) {
    const accept = w.getByTestId("invite-accept");
    if (await accept.isVisible().catch(() => false)) await accept.click();
  }
  const id = await userId(address);
  await expectEmployee(id, orgId, "registering through the link makes the person the organization's employee");
  return id;
}

/** One day of work through the journal's own flow, filed under a CHOSEN
 *  relationship; the stored row is checked, not the page's "done". */
async function recordWork(page: Page, profileId: string, text: string, mark: string, engagement: string): Promise<void> {
  await page.goto(`${BASE}/en/dashboard/journal`);
  const main = page.getByRole("main");
  const box = main.getByTestId("journal-quick-record-text");
  await expect(box).toBeVisible({ timeout: 60_000 });
  await box.fill(text);
  await expect(async () => {
    if (!(await main.getByTestId("worklog-flow").isVisible().catch(() => false))) {
      await main.getByTestId("journal-quick-record-understand").click({ timeout: 5_000 });
    }
    await expect(main.getByTestId("worklog-flow")).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const context = main.getByTestId("worklog-context");
  // Every worker also holds the personal (organization-less) context, so the
  // form asks; the honest answer is the organization the work was done for.
  if (await context.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false)) {
    await context.selectOption(engagement);
  }
  await main.getByTestId("worklog-save").click();
  await main.getByTestId("worklog-confirm").click();
  const done = main.getByTestId("worklog-done");
  await expect(done.or(main.getByTestId("worklog-error")).or(main.getByTestId("worklog-blocked"))).toBeVisible({
    timeout: 60_000,
  });
  await expect(done, "the journal entry is saved").toBeVisible();
  await expect
    .poll(
      () =>
        sql<{ engagement_context_id: string }>(
          `select engagement_context_id from public.journal_entries
            where worker_id in (select id from public.workers where profile_id = ${lit(profileId)})
              and original_text like ${lit(`%${mark}%`)} and deleted_at is null`,
        ).map((r) => r.engagement_context_id),
      { message: "the entry is stored once, under the chosen relationship", timeout: 30_000 },
    )
    .toEqual([engagement]);
}

/** Imported history: one roster person, one session, chained day records. */
async function seedRosterPerson(
  ownerId: string,
  name: string,
  ref: string,
  records: readonly { date: string; hours: number }[],
): Promise<string> {
  const person = await seed<{ id: string }>("organization_people", {
    organization_id: s.orgA,
    display_name: name,
    normalized_name: name.toLowerCase(),
    external_ref: `qa-${ref}-${RUN}`,
    relationship_kind: "employee",
    source_note: `experience integration ${RUN}`,
    created_by: ownerId,
  });
  const file = `experience-${ref}-${RUN}.csv`;
  const session = await seed<{ id: string }>("evidence_import_sessions", {
    organization_id: s.orgA,
    source_kind: "manual",
    source_filename: file,
    source_fingerprint: sha(`experience-session:${ref}:${RUN}`),
    source_language: "en",
    supplied_by_organization_id: s.orgA,
    supplier_role: "employer",
    actor_kind: "human",
    created_by: ownerId,
    notes: `experience integration ${RUN}`,
  });
  const importedAt = new Date().toISOString();
  let prev: string | null = null;
  for (const r of records) {
    const fingerprint = sha(`experience-record:${s.orgA}:${person.id}:${r.date}:${r.hours}:${RUN}`);
    const self = sha(`work-history-chain:v1:${prev ?? ""}:${fingerprint}:${importedAt}`);
    await seed("organization_evidence_records", {
      organization_id: s.orgA,
      organization_person_id: person.id,
      activity_kind: "work",
      outcome_kind: "hours_worked",
      context_label: `QA-SYNTHETIC history ${ref} ${RUN}`,
      activity_date: r.date,
      hours: r.hours,
      original_text: `Recorded work ${r.date}`,
      original_language: "en",
      evidence_state: "LEGACY_IMPORTED",
      supplied_by_organization_id: s.orgA,
      supplier_role: "employer",
      supplied_by_profile_id: ownerId,
      imported_by_profile_id: ownerId,
      imported_at: importedAt,
      session_id: session.id,
      source_kind: "manual",
      source_filename: file,
      source_fact: { row: r.date },
      derived: {},
      record_fingerprint: fingerprint,
      hash_prev: prev,
      hash_self: self,
    });
    prev = self;
  }
  return person.id;
}

// ── surface readers ─────────────────────────────────────────────────────────

/** The Living CV's numbers page (all time), ready to read. */
async function openWorkInNumbers(page: Page): Promise<Locator> {
  await page.goto(`${BASE}/en/dashboard/work-in-numbers?period=all`);
  const exp = page.getByRole("main").getByTestId("wi-experience");
  await expect(exp, "the professional-experience block").toBeAttached({ timeout: 60_000 });
  return exp;
}

function wiOrgRow(exp: Locator, orgId: string): Locator {
  return exp.locator(`[data-testid="wi-experience-org-row"][data-kind="organization"][data-organization="${orgId}"]`);
}

async function openCv(page: Page): Promise<Locator> {
  await page.goto(`${BASE}/en/cv?tab=experience`);
  const main = page.getByRole("main").first();
  await expect(main.getByTestId("cv-skills"), "the CV renders").toBeAttached({ timeout: 60_000 });
  return main;
}

/** The CV's own employment line for one organization (its journal figure). */
function cvHistoryNode(main: Locator, orgName: string): Locator {
  return main.getByTestId("cv-history-node").filter({ hasText: orgName });
}

// ── SETUP ───────────────────────────────────────────────────────────────────

test("EX-0. two organizations, two owners, two workers, the journal, and A's imported history — through the product's own doors", async ({ browser }) => {
  // O: a worker AND a company (one person, both identities), owner of A.
  const o = await fresh(browser, O);
  await signUpAndOnboard(o, O, O_NAME, ["work", "hire"]);
  await setUpCompany(o, ORG_A);
  s.oId = await userId(O);
  s.orgA = ownedOrg(s.oId);
  expect(
    sql<{ n: number }>(`select count(*)::int as n from public.workers where profile_id = ${lit(s.oId)}`)[0]?.n,
    "the owner is also a worker (keeps their own journal)",
  ).toBe(1);

  // P: owner of B.
  const p = await fresh(browser, P);
  await signUpAndOnboard(p, P, P_NAME, ["hire"]);
  await setUpCompany(p, ORG_B);
  s.pId = await userId(P);
  s.orgB = ownedOrg(s.pId);

  // W1 joins A; W2 joins A, then B (already signed in).
  s.w1Id = await registerThroughLink(browser, await joinLink(o, s.orgA, W1_NAME), W1, W1_NAME, s.orgA);
  s.w2Id = await registerThroughLink(browser, await joinLink(o, s.orgA, W2_NAME), W2, W2_NAME, s.orgA);
  const w2 = as(W2);
  await w2.goto(await joinLink(p, s.orgB, W2_NAME));
  await expect(w2.getByTestId("invite-page")).toBeVisible({ timeout: 30_000 });
  await expect(w2.getByTestId("invite-org"), "the invitation names B").toContainText(ORG_B);
  await w2.getByTestId("invite-accept").click();
  await expectEmployee(s.w2Id, s.orgB, "accepting B's link makes W2 B's employee too");
  await expect
    .poll(
      () =>
        sql<{ n: number }>(
          `select count(*)::int as n from public.engagement_contexts
            where profile_id = ${lit(s.w1Id)} and organization_id = ${lit(s.orgB)}`,
        )[0]?.n,
      { message: "W1 has nothing to do with B" },
    )
    .toBe(0);
  s.w1WorkerId = sql<{ id: string }>(`select id from public.workers where profile_id = ${lit(s.w1Id)}`)[0]!.id;

  // The journal.
  await recordWork(as(W1), s.w1Id, TEXT.w1a, MARK.w1a, engagementId(s.w1Id, s.orgA, "employee"));
  await recordWork(w2, s.w2Id, TEXT.w2a, MARK.w2a, engagementId(s.w2Id, s.orgA, "employee"));
  await recordWork(w2, s.w2Id, TEXT.w2b, MARK.w2b, engagementId(s.w2Id, s.orgB, "employee"));
  await recordWork(o, s.oId, TEXT.oa, MARK.oa, engagementId(s.oId, s.orgA, "owner"));

  // A's imported history: R1 (to be linked to W1) and R2 (stays unlinked).
  s.r1 = await seedRosterPerson(s.oId, R1_NAME, "r1", R1_RECORDS);
  s.r2 = await seedRosterPerson(s.oId, R2_NAME, "r2", R2_RECORDS);

  // O OFFERS R1 to W1 on the roster (the people page's import fold).
  await o.goto(`${BASE}/en/dashboard/company/people#people-import-section`);
  const pick = o.getByRole("main").getByTestId(`roster-link-worker-${s.r1}`);
  await expect(pick, "the roster row offers the link").toBeAttached({ timeout: 60_000 });
  await pick.selectOption({ value: `${s.w1WorkerId}:${s.w1Id}` });
  await o.getByRole("main").getByTestId(`roster-link-offer-${s.r1}`).locator('button[type="submit"]').click();
  await expect(o.getByRole("main").getByTestId(`organization-roster-person-${s.r1}`).locator('[data-link-state="link_proposed"]')).toBeAttached({
    timeout: 60_000,
  });

  // The offer is announced to the person it names, and to nobody else.
  await expect
    .poll(
      () =>
        sql<{ recipient_profile_id: string }>(
          `select recipient_profile_id from public.notification_events
            where event_type = 'history_link_offered' and entity_id = ${lit(s.r1)}`,
        ).map((r) => r.recipient_profile_id),
      { message: "W1 is told about the offer, once", timeout: 30_000 },
    )
    .toEqual([s.w1Id]);

  // W1 CONFIRMS it on their own profile.
  const w1 = as(W1);
  await w1.goto(`${BASE}/en/dashboard/profile`);
  const offer = w1.getByRole("main").locator(`[data-testid="roster-link-offer"][data-person-id="${s.r1}"]`);
  await expect(offer, "the offer waits on W1's own profile").toBeVisible({ timeout: 60_000 });
  await offer.locator('button[name="decision"][value="accept"]').click();
  await expect
    .poll(
      () =>
        sql<{ link_state: string; link_method: string | null; linked_profile_id: string | null }>(
          `select link_state, link_method, linked_profile_id from public.organization_people where id = ${lit(s.r1)}`,
        )[0],
      { message: "R1 is linked to W1 by W1's own confirmation", timeout: 60_000 },
    )
    .toEqual({ link_state: "linked", link_method: "worker_confirmed", linked_profile_id: s.w1Id });
  expect(
    sql<{ link_state: string }>(`select link_state from public.organization_people where id = ${lit(s.r2)}`)[0]?.link_state,
  ).toBe("unlinked");

  // P gives O a MANAGER seat in B; O proves the address and accepts it.
  await verifyEmail(o, O);
  await p.goto(`${BASE}/en/dashboard/company/settings#organization-members`);
  const form = p.getByRole("main").getByTestId("org-members-invite-form");
  await expect(form, "B's owner administers members").toBeVisible({ timeout: 30_000 });
  await form.getByTestId("org-members-invite-email").fill(O);
  await form.getByTestId("org-members-invite-role").selectOption("manager");
  await form.getByTestId("org-members-invite-submit").click();
  await expect(p.getByRole("main").getByTestId("org-members-invite-result")).toBeVisible({ timeout: 30_000 });
  await expect(p.getByRole("main").getByTestId("org-members-invite-no-account")).toHaveCount(0);
  const seat = sql<{ id: string; role: string; status: string }>(
    `select id, role, status from public.company_memberships
      where organization_id = ${lit(s.orgB)} and profile_id = ${lit(s.oId)}`,
  );
  expect(seat.map((m) => `${m.role}:${m.status}`), "the seat waits for O's own acceptance").toEqual(["manager:invited"]);
  s.membershipId = seat[0]!.id;
  // The start hub lists seats addressed to the caller in any workspace. A
  // locator check does not wait, so the page is reloaded until it shows.
  const accept = o.getByRole("main").getByTestId(`membership-accept-${s.membershipId}`);
  await expect(async () => {
    await o.goto(`${BASE}/en/dashboard/start`);
    await expect(accept).toBeVisible({ timeout: 10_000 });
  }, "O meets the seat on their own start page").toPass({ timeout: 90_000 });
  await o.getByRole("main").getByTestId(`membership-accept-${s.membershipId}`).click();
  await expect(o.getByRole("main").getByTestId("membership-invitations-result")).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      () =>
        sql<{ role: string; status: string }>(
          `select role, status from public.company_memberships where id = ${lit(s.membershipId)}`,
        ).map((m) => `${m.role}:${m.status}`),
      { message: "O is an active manager of B", timeout: 30_000 },
    )
    .toEqual(["manager:active"]);
  expect(
    sql<{ n: number }>(
      `select count(*)::int as n from public.engagement_contexts
        where profile_id = ${lit(s.oId)} and organization_id = ${lit(s.orgB)}
          and relationship_slug in ('employee','freelancer','consultant','collaborator','owner')`,
    )[0]?.n,
    "a manager seat is not a working relationship in B",
  ).toBe(0);
});

// ── EX-1 ────────────────────────────────────────────────────────────────────

test("EX-1. O's CV: A as owner, B as manager (no hours), only O's own 3 h — never W1's or W2's", async () => {
  expect(s.membershipId, "EX-0 set the walk up").toBeTruthy();
  const o = as(O);
  const main = await openCv(o);

  // Leadership: one row per organization, the relationship as a fact.
  const lead = main.getByTestId("organizations-leadership-row");
  await expect(lead.filter({ hasText: ORG_A }), "A is led as owner").toHaveAttribute("data-relationship", "owner");
  await expect(lead.filter({ hasText: ORG_B }), "B is led as manager").toHaveAttribute("data-relationship", "manager");

  // The CV's organizations/roles list: B is a stop with NO hours figure.
  const bStop = main.getByTestId("cv-organization-role").filter({ hasText: ORG_B });
  await expect(bStop, "B is on O's CV as a role").toHaveCount(1);
  const bStopText = ((await bStop.textContent()) ?? "").replace(ORG_B, "");
  expect(bStopText, "a leadership role carries no hours").not.toMatch(/\d\s*h\b/);

  // Hours: O's own journal only.
  await expect(main.getByTestId("cv-recorded-hours")).toContainText(/Recorded work: 3 h from the work journal/);
  await expect(cvHistoryNode(main, ORG_A).getByTestId("cv-history-recorded"), "A's line holds O's own 3 h").toContainText(
    /Work journal: 3 h, 1 entry/,
  );
  await expect(cvHistoryNode(main, ORG_B), "no employment line for B").toHaveCount(0);
  const personal = main.getByTestId("cv-professional-experience-total");
  await expect(personal).toBeVisible();
  await expect(personal).toHaveAttribute("data-total-hours", "3");
  await expect(personal).toHaveAttribute("data-journal-hours", "3");
  await expect(personal).toHaveAttribute("data-organization-hours", "0");
  const text = (await main.textContent()) ?? "";
  for (const mark of [MARK.w1a, MARK.w2a, MARK.w2b, R1_NAME, R2_NAME, W1_NAME, W2_NAME]) {
    expect(text, "nothing of the workers' records on O's CV").not.toContain(mark);
  }

  // The Living CV numbers agree: 3 h in total, 3 h in A, 0 h in B.
  const exp = await openWorkInNumbers(o);
  await expect(exp.getByTestId("wi-experience-total")).toHaveAttribute("data-hours", "3");
  await expect(exp.getByTestId("wi-experience-total")).toHaveAttribute("data-organization-hours", "0");
  await expect(exp.getByTestId("wi-experience-journal")).toHaveAttribute("data-hours", "3");
  await expect(exp.getByTestId("wi-experience-org"), "no organization ledger figure for O").toHaveCount(0);
  await expect(wiOrgRow(exp, s.orgA)).toHaveAttribute("data-hours", "3");
  await expect(wiOrgRow(exp, s.orgB), "B is a role of O's — with zero hours").toHaveAttribute("data-hours", "0");
});

// ── EX-1b ───────────────────────────────────────────────────────────────────

test("EX-1b. O's profile card names A and B — the same organizations as Work in Numbers (CV-15 / G-7)", async () => {
  expect(s.membershipId, "EX-0 set the walk up").toBeTruthy();
  const o = as(O);
  // Work in Numbers (the decision-0025 reading) holds both of O's roles.
  const exp = await openWorkInNumbers(o);
  await expect(wiOrgRow(exp, s.orgA)).toHaveCount(1);
  await expect(wiOrgRow(exp, s.orgB), "B is a role of O's in Work in Numbers").toHaveCount(1);
  // The profile card's history reads the same relationships: the manager
  // role in B used to be missing from it (its own query left `manager` out).
  await o.goto(`${BASE}/en/dashboard/profile`);
  const history = o.getByRole("main").getByTestId("live-profile-history");
  await expect(history, "the card's work history renders").toBeVisible({ timeout: 60_000 });
  await expect(history).toContainText(ORG_A);
  await expect(history, "the manager role in B is on the card too").toContainText(ORG_B);
  await expect(o.getByRole("main").getByTestId("identity-stage-current-work").filter({ hasText: ORG_B }),
    "membership-only management is a role, not current work").toHaveCount(0);
});

// ── EX-2 ────────────────────────────────────────────────────────────────────

test("EX-2. W2's CV lists A (6 h) and B (5 h), 11 h in total, the same on the CV and the Living CV numbers", async () => {
  const w2 = as(W2);
  const main = await openCv(w2);
  await expect(cvHistoryNode(main, ORG_A).getByTestId("cv-history-recorded")).toContainText(/Work journal: 6 h, 1 entry/);
  await expect(cvHistoryNode(main, ORG_B).getByTestId("cv-history-recorded")).toContainText(/Work journal: 5 h, 1 entry/);
  await expect(main.getByTestId("cv-recorded-hours")).toContainText(/Recorded work: 11 h from the work journal/);
  const personal = main.getByTestId("cv-professional-experience-total");
  await expect(personal).toBeVisible();
  await expect(personal).toHaveAttribute("data-total-hours", "11");
  await expect(personal).toHaveAttribute("data-journal-hours", "11");
  await expect(personal).toHaveAttribute("data-organization-hours", "0");
  await expect(main.getByTestId("organizations-leadership-row"), "W2 leads nothing").toHaveCount(0);

  const exp = await openWorkInNumbers(w2);
  await expect(exp.getByTestId("wi-experience-total")).toHaveAttribute("data-hours", "11");
  await expect(exp.getByTestId("wi-experience-journal")).toHaveAttribute("data-hours", "11");
  await expect(wiOrgRow(exp, s.orgA)).toHaveAttribute("data-hours", "6");
  await expect(wiOrgRow(exp, s.orgB)).toHaveAttribute("data-hours", "5");
});

// ── EX-3 ────────────────────────────────────────────────────────────────────

test("EX-3. W1's CV joins the confirmed imported history to the journal: 8 + 18 = 26 h on both surfaces; R2's hours nowhere", async () => {
  const w1 = as(W1);
  const total = 8 + R1_HOURS;
  const main = await openCv(w1);
  const line = main.getByTestId("cv-professional-experience-total");
  await expect(line).toHaveAttribute("data-total-hours", String(total));
  await expect(line).toHaveAttribute("data-journal-hours", "8");
  await expect(line).toHaveAttribute("data-organization-hours", String(R1_HOURS));
  await expect(cvHistoryNode(main, ORG_A).getByTestId("cv-history-recorded")).toContainText(/Work journal: 8 h, 1 entry/);
  await expect(main.getByTestId("cv-recorded-hours")).toContainText(/Recorded work: 8 h from the work journal/);

  const exp = await openWorkInNumbers(w1);
  await expect(exp.getByTestId("wi-experience-total")).toHaveAttribute("data-hours", String(total));
  await expect(exp.getByTestId("wi-experience-total")).toHaveAttribute("data-organization-hours", String(R1_HOURS));
  await expect(exp.getByTestId("wi-experience-journal")).toHaveAttribute("data-hours", "8");
  await expect(exp.getByTestId("wi-experience-org")).toHaveAttribute("data-hours", String(R1_HOURS));
  await expect(wiOrgRow(exp, s.orgA)).toHaveAttribute("data-hours", String(total));
  await expect(wiOrgRow(exp, s.orgB), "W1 has nothing in B").toHaveCount(0);

  // The unlinked person's records reach no worker: not W1 (who confirmed a
  // DIFFERENT roster row), not W2. They stay in A's books only.
  for (const who of [W1, W2]) {
    expect(
      await readAs<{ id: string }>(who, `organization_evidence_records?organization_person_id=eq.${s.r2}&select=id`),
      "R2's records under a worker's own session",
    ).toEqual([]);
  }
  expect(
    await readAs<{ id: string }>(W1, `organization_evidence_records?organization_person_id=eq.${s.r1}&select=id`),
    "W1 reads exactly the records they confirmed",
  ).toHaveLength(R1_RECORDS.length);
  expect(
    sql<{ n: number }>(
      `select count(*)::int as n from public.organization_evidence_records where organization_person_id = ${lit(s.r2)}`,
    )[0]?.n,
    "R2's records are in A's books",
  ).toBe(R2_RECORDS.length);
});

// ── EX-4 ────────────────────────────────────────────────────────────────────

test("EX-4. A's company surfaces: R1 opens W1's own page (confirmed), R2 stays a name without one, W2 is A's person; B sees none of A's records", async () => {
  const o = as(O);
  // Inside <main> only: a dashboard page streams through a hidden copy of its
  // content beside the rendered one, so a bare test id can match twice.

  // The history door, read for A by name.
  await o.goto(`${BASE}/en/dashboard/company/history?org=${s.orgA}`);
  const history = o.getByRole("main").getByTestId("company-work-history");
  await expect(history).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  await expect(history, "every imported record of A, linked or not").toHaveAttribute(
    "data-records",
    String(R1_RECORDS.length + R2_RECORDS.length),
  );

  // These two places come from import labels. Photos can target their records.
  const photos = o.getByRole("main").getByTestId("historical-photo-import");
  await expect(photos.getByTestId("historical-photo-kind-place")).toBeChecked();
  await expect(photos.getByTestId("historical-photo-no-choices")).toHaveText("No saved places are available for this photo.");
  await photos.getByText("An evidence record", { exact: true }).click();
  const recordChoices = photos.getByTestId("historical-photo-anchor");
  for (const ref of ["r1", "r2"]) {
    await expect(recordChoices).toContainText(`QA-SYNTHETIC history ${ref} ${RUN}`);
  }

  // One place's detail, from its tile: the person who worked there opens A's
  // own card for that roster row (R1's says the person confirmed the link,
  // R2's does not), and the card opens. Never a chip that leads nowhere.
  for (const [ref, personId, linked] of [
    ["r1", s.r1, "confirmed"],
    ["r2", s.r2, "no"],
  ] as const) {
    const label = `QA-SYNTHETIC history ${ref} ${RUN}`;
    await o.goto(`${BASE}/en/dashboard/company/history?org=${s.orgA}`);
    const tile = o.getByRole("main").getByTestId("company-work-history-place").filter({ hasText: label });
    await expect(tile, `${ref}: one tile for the place`).toHaveCount(1, { timeout: 60_000 });
    await tile.click();
    const place = o.getByRole("main").locator("#company-place-detail").getByTestId("company-place");
    await expect(place, `${ref}: the tile opens the place's detail`).toBeVisible({ timeout: 60_000 });
    await expect(place.getByRole("heading", { level: 2 })).toContainText(label);
    const chip = place.getByTestId("company-place-person-history-link");
    await expect(chip, `${ref}: one person, a door to A's own card`).toHaveCount(1);
    // The card keeps the organization the history was opened for (`?org=`, #3754).
    await expect(chip).toHaveAttribute("href", new RegExp(`/dashboard/company/people/${personId}\\?org=${s.orgA}$`));
    await expect(chip).toHaveAttribute("data-linked", linked);
    await expect(place.getByTestId("company-place-person-other-workspace")).toHaveCount(0);
    await expect(place.getByTestId("company-place-person-other-roster")).toHaveCount(0);
    await chip.click();
    await o.waitForURL(new RegExp(`/dashboard/company/people/${personId}\\?org=${s.orgA}$`), { timeout: 60_000 });
    await expect(o.getByRole("main").getByTestId("company-person"), `${ref}: the card opens`).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 60_000 },
    );
  }

  // The roster read back: R1 linked, R2 unlinked, each with A's own card.
  await o.goto(`${BASE}/en/dashboard/company/people#people-import-section`);
  await expect(o.getByRole("main").getByTestId(`organization-roster-person-${s.r1}`).locator('[data-link-state="linked"]')).toBeAttached({
    timeout: 60_000,
  });
  await expect(o.getByRole("main").getByTestId(`organization-roster-person-${s.r2}`).locator('[data-link-state="unlinked"]')).toBeAttached();
  await expect(o.getByRole("main").getByTestId(`organization-roster-person-${s.r2}`)).toContainText(R2_NAME);
  await o.getByRole("main").getByTestId("company-people-back").click();
  await o.getByRole("main").getByTestId("company-people-team-card").click();
  await expect(o.getByRole("main").getByTestId("company-workers-section")).toBeVisible({ timeout: 60_000 });
  const roster = o.getByRole("main");
  await expect(roster, "W1 is A's person").toContainText(W1_NAME);
  await expect(roster, "W2 is A's person").toContainText(W2_NAME);

  // R1's card: confirmed → a door to W1's own page.
  await o.goto(`${BASE}/en/dashboard/company/people/${s.r1}`);
  const r1 = o.getByRole("main").getByTestId("company-person");
  await expect(r1).toHaveAttribute("data-link-state", "linked", { timeout: 60_000 });
  await expect(r1.getByTestId("company-person-name")).toContainText(R1_NAME);
  await expect(r1.getByTestId("company-person-open-profile")).toHaveAttribute(
    "href",
    new RegExp(`/dashboard/people/${s.w1WorkerId}$`),
  );

  // R2's card: the name, the history, and NO person-page link.
  await o.goto(`${BASE}/en/dashboard/company/people/${s.r2}`);
  const r2 = o.getByRole("main").getByTestId("company-person");
  await expect(r2).toHaveAttribute("data-link-state", "unlinked", { timeout: 60_000 });
  await expect(r2.getByTestId("company-person-name")).toContainText(R2_NAME);
  await expect(r2.getByTestId("company-person-open-profile"), "an unconfirmed name links to nobody").toHaveCount(0);

  // B: its own history holds none of A's records, and A's cards refuse P.
  const p = as(P);
  await p.goto(`${BASE}/en/dashboard/company/history`);
  const bHistory = p.getByRole("main").getByTestId("company-work-history");
  await expect(bHistory, "B has no imported history of its own").toHaveAttribute("data-state", "empty", { timeout: 60_000 });
  const bText = (await p.getByRole("main").textContent()) ?? "";
  for (const secret of [ORG_A, R1_NAME, R2_NAME, W1_NAME]) expect(bText).not.toContain(secret);
  await p.goto(`${BASE}/en/dashboard/company/people/${s.r2}`);
  await expect(p.getByRole("main")).not.toContainText(R2_NAME, { timeout: 30_000 });
  expect(
    await readAs(P, `organization_evidence_records?organization_id=eq.${s.orgA}&select=id`),
    "B's owner reads none of A's records",
  ).toEqual([]);
  expect(await readAs(P, `organization_people?organization_id=eq.${s.orgA}&select=id`), "nor A's roster").toEqual([]);
});

// ── EX-5 ────────────────────────────────────────────────────────────────────

test("EX-5. screenshots at 375 and 1440: O's CV, W2's CV, company A's history and one place's detail", async ({ browser }) => {
  // P0 2026-11-24 (Living CV run 45401396990): a long project title widened the
  // company history's single-column grid past a 375 px screen. One synthetic
  // project with a long unbroken title and city keeps that case in the
  // no-sideways-scrolling check below; nothing above counts projects.
  sqlExec(`insert into public.projects (organization_id, title, city)
           values (${lit(s.orgA)}, ${lit(`QA-SYNTHETIC-${"a-very-long-unbroken-project-title-".repeat(4)}${RUN}`)},
                   ${lit(`QA-SYNTHETIC-${"long-city-name-".repeat(6)}`)})`);
  mkdirSync(OUT, { recursive: true });
  const place = encodeURIComponent(`l:QA-SYNTHETIC history r1 ${RUN}`);
  const shots: { who: string; key: string; path: string; themes: readonly ("light" | "dark")[] }[] = [
    { who: O, key: "cv-owner-manager", path: "/en/cv", themes: ["light"] },
    { who: W2, key: "cv-worker-two-orgs", path: "/en/cv", themes: ["light"] },
    { who: O, key: "company-a-history", path: `/en/dashboard/company/history?org=${s.orgA}`, themes: ["light"] },
    {
      who: O,
      key: "company-a-place-detail",
      path: `/en/dashboard/company/history?place=${place}&org=${s.orgA}#company-place-detail`,
      themes: ["light", "dark"],
    },
  ];
  for (const shot of shots) {
    for (const size of [
      { label: "375", viewport: { width: 375, height: 812 } },
      { label: "1440", viewport: { width: 1440, height: 900 } },
    ]) {
      for (const theme of shot.themes) {
        const ctx = await browser.newContext({ viewport: size.viewport, timezoneId: "UTC" });
        await ctx.addInitScript((t) => {
          try {
            window.localStorage.setItem("theme", t);
          } catch {
            /* storage blocked: the page's default theme is captured instead */
          }
        }, theme);
        const page = await ctx.newPage();
        try {
          await signIn(page, BASE, shot.who);
          await page.goto(`${BASE}${shot.path}`);
          await expect(page.getByRole("main").first()).toBeVisible({ timeout: 60_000 });
          await page.waitForLoadState("networkidle").catch(() => {});
          const over = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(over, `${shot.key} ${size.label}: no sideways scrolling`).toBeLessThanOrEqual(1);
          if (shot.key === "cv-worker-two-orgs" && size.label === "375") {
            // Give translated labels a full row beside the number, not a third of a phone.
            const rows = page.getByTestId("cv-summary").locator("dt");
            await expect(rows).toHaveCount(3);
            const readable = await rows.evaluateAll((labels) =>
              labels.every((label) => {
                const name = label.getBoundingClientRect();
                const value = label.nextElementSibling?.getBoundingClientRect();
                return value && name.right <= value.left && name.top < value.bottom && value.top < name.bottom;
              }),
            );
            expect(readable, "each label and its value have a row to themselves").toBe(true);
          }
          await page.screenshot({ path: join(OUT, `${shot.key}-${size.label}-${theme}.png`), fullPage: true });
        } finally {
          await ctx.close();
        }
      }
    }
  }
});

// ── EX-6: register 2.37, the linked subject contests an imported record ─────
//
// ARCH-5 / decision 0030: a LINKED person may contest a record an organization
// imported about them (`subject_contest_and_clash_receipt`); the record is
// never edited, the contest is an event, and the person may take it back
// (`withdraw_organization_evidence_dispute_v1`). Who has no account is still
// the owner's open question and is not walked. Placed after the totals above
// so no figure they assert can move.
test("EX-6. W1 contests one of R1's imported records on their own profile, the record stays as it was, and W1 takes the contest back; O cannot contest it", async () => {
  const w1 = as(W1);
  await w1.goto(`${BASE}/en/dashboard/profile#organization-history`);
  const list = w1.getByRole("main").getByTestId("organization-evidence-records");
  await expect(list, "W1's imported history is on their profile").toBeVisible({ timeout: 60_000 });
  const before = sql<{ id: string; hours: string | null; activity_date: string | null; original_text: string; evidence_state: string }>(
    `select id, hours::text as hours, activity_date::text as activity_date, original_text, evidence_state
         from public.organization_evidence_records where organization_person_id = ${lit(s.r1)} order by id`,
  );
  expect(before.length).toBe(R1_RECORDS.length);

  // Pin the record by its place in the list: once its dispute button is pressed
  // the button becomes a form, so a filter on the button would move to the next record.
  const items = list.locator(":scope > li");
  const hasOpen = await items.evaluateAll((els) =>
    els.map((el) => el.querySelector('[data-testid="evidence-dispute-open"]') !== null),
  );
  const at = hasOpen.indexOf(true);
  expect(at, "one of R1's records offers a contest").toBeGreaterThanOrEqual(0);
  const record = items.nth(at);
  await record.getByTestId("evidence-dispute-open").click();
  // Exercise an action-level rejection without saving anything. The user
  // must be able to edit the same note and retry.
  const note = record.getByTestId("evidence-dispute-note");
  const tooLong = "x".repeat(1001);
  await note.evaluate((el) => el.setAttribute("maxlength", "1001"));
  await note.fill(tooLong);
  await record.getByTestId("evidence-dispute-submit").click();
  await expect(record.getByTestId("evidence-dispute-error")).toBeVisible();
  await expect(note).toHaveValue(tooLong);
  await note.evaluate((el) => el.setAttribute("maxlength", "1000"));
  await record.getByTestId("evidence-dispute-note").fill(`QA-SYNTHETIC contest ${RUN}: I was not on site that day`);
  // A lookup moves focus, never the record or its in-progress dispute.
  const finder = w1.getByRole("main").getByTestId("evidence-find");
  const other = items.nth(at === 0 ? 1 : 0);
  const date = (await other.getByTestId("organization-evidence-record-when").innerText()).trim();
  expect(R1_RECORDS.map((row) => row.date)).toContain(date);
  await finder.fill(date);
  await finder.press("Enter");
  await expect(other).toBeFocused();
  await other.getByTestId("evidence-find-return").click();
  await expect(finder).toBeFocused();
  await expect(items).toHaveCount(R1_RECORDS.length);
  await expect(record.getByTestId("evidence-dispute-note")).toHaveValue(`QA-SYNTHETIC contest ${RUN}: I was not on site that day`);
  // Open the same record in a second tab before either request commits.
  const second = await w1.context().newPage();
  await second.goto(w1.url());
  const stale = second.getByRole("main").getByTestId("organization-evidence-records").locator(":scope > li").nth(at);
  await stale.getByTestId("evidence-dispute-open").click();
  const recordInput = 'input[name="record_id"]';
  await expect(stale.locator(recordInput)).toHaveValue(await record.locator(recordInput).inputValue());

  await record.getByTestId("evidence-dispute-submit").click();
  // The action revalidates the profile: on success the record re-renders as
  // "disputed by you" and the form (with its confirmation) is gone, so the
  // stored event below is the proof; a refusal would stay on screen.
  await expect(record.getByTestId("evidence-dispute-error")).toHaveCount(0);

  const events = () =>
    sql<{ record_id: string; event_type: string; actor_profile_id: string; actor_role: string | null }>(
      `select record_id, event_type, actor_profile_id, actor_role from public.organization_evidence_events
        where actor_profile_id = ${lit(s.w1Id)} and event_type in ('disputed', 'dispute_withdrawn') order by created_at`,
    );
  await expect.poll(() => events().length, { timeout: 30_000 }).toBe(1);
  const [contest] = events();
  expect(contest).toMatchObject({ event_type: "disputed", actor_profile_id: s.w1Id, actor_role: null });
  expect(before.map((r) => r.id), "the contest is about one of R1's records").toContain(contest!.record_id);

  // A stale tab must offer withdrawal immediately, without a second event.
  await stale.getByTestId("evidence-dispute-submit").click();
  await expect(stale.getByTestId("evidence-dispute-withdraw")).toBeVisible({ timeout: 30_000 });
  expect(events()).toHaveLength(1);
  await second.close();

  await w1.reload();
  const marked = w1.getByRole("main").getByTestId("organization-evidence-records").locator("li").filter({
    has: w1.getByTestId("evidence-record-disputed"),
  });
  await expect(marked, "the record shows the person's contest").toHaveCount(1, { timeout: 60_000 });
  const after = sql<{ id: string; hours: string | null; activity_date: string | null; original_text: string; evidence_state: string }>(
    `select id, hours::text as hours, activity_date::text as activity_date, original_text, evidence_state
         from public.organization_evidence_records where organization_person_id = ${lit(s.r1)} order by id`,
  );
  expect(after, "the record itself is never edited").toEqual(before);

  // O manages A: the contest is the subject's act, not the organization's.
  const asOwner = await fetch(`${SB_URL}/rest/v1/organization_evidence_events`, {
    method: "POST",
    headers: {
      apikey: SB_ANON,
      Authorization: `Bearer ${await accessToken(O)}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      record_id: contest!.record_id,
      organization_id: s.orgA,
      event_type: "disputed",
      actor_profile_id: s.oId,
    }),
  });
  expect(asOwner.ok, `the owner's write is refused (${asOwner.status})`).toBe(false);

  await marked.getByTestId("evidence-dispute-withdraw").click();
  // Revalidated the same way: the stored event is the proof.
  await expect.poll(() => events().map((e) => e.event_type), { timeout: 30_000 }).toEqual(["disputed", "dispute_withdrawn"]);
  await w1.reload();
  const list2 = w1.getByRole("main").getByTestId("organization-evidence-records");
  await expect(list2.getByTestId("evidence-record-disputed"), "no standing contest after it is taken back").toHaveCount(0, {
    timeout: 60_000,
  });
  await expect(list2.getByTestId("evidence-dispute-withdrawn-history"), "the contest is not erased, only withdrawn").toHaveCount(1);
});

// ── EX-7 ────────────────────────────────────────────────────────────────────

test("EX-7. a record with project_id NULL reaches its project through its work object: A's history, R1's card and W1's CV all name it", async () => {
  // The production shape (aggregate, owner addendum 2026-11-23): every record
  // of an organization carries project_id NULL, the records carry a
  // work_object_id, and the work object carries the project. Nothing is
  // back-filled: the readers resolve record.project_id ?? work_object.project_id.
  //
  // Seeding: the project, the work object and the one imported record are
  // written with the LOCAL service key (the same pattern as the imported rows
  // above and integrated-fixes.spec.ts) — the import UI places records on a
  // work object it creates itself, but there is no product door that leaves
  // record.project_id empty while the object has a project. W1 is ASSIGNED to
  // the project (service seed too) because a historical project's title is
  // readable by a worker only through an assignment (projects_select RLS:
  // owner / manager / is_assigned_to_project) — the walk does not widen that.
  const PROJECT = `QA-SYNTHETIC Canal Renovation ${RUN}`;
  const PLACE = `QA-SYNTHETIC Canal Site ${RUN}`;
  const DAY = "2025-05-05";
  const [{ legacy_company_id: companyId }] = sql<{ legacy_company_id: string | null }>(
    `select legacy_company_id from public.organizations where id = ${lit(s.orgA)}`,
  ) as [{ legacy_company_id: string | null }];
  const project = await seed<{ id: string }>("projects", {
    title: PROJECT,
    organization_id: s.orgA,
    company_id: companyId,
    status: "live",
  });
  const object = await seed<{ id: string }>("work_objects", {
    organization_id: s.orgA,
    project_id: project.id,
    name: PLACE,
    status: "active",
    created_by: s.oId,
  });
  const file = `experience-project-${RUN}.csv`;
  const session = await seed<{ id: string }>("evidence_import_sessions", {
    organization_id: s.orgA,
    source_kind: "manual",
    source_filename: file,
    source_fingerprint: sha(`experience-session:project:${RUN}`),
    source_language: "en",
    supplied_by_organization_id: s.orgA,
    supplier_role: "employer",
    actor_kind: "human",
    created_by: s.oId,
    notes: `experience integration ${RUN}`,
  });
  const importedAt = new Date().toISOString();
  const fingerprint = sha(`experience-record:${s.orgA}:${s.r1}:${DAY}:4:project:${RUN}`);
  await seed("organization_evidence_records", {
    organization_id: s.orgA,
    organization_person_id: s.r1,
    activity_kind: "work",
    outcome_kind: "hours_worked",
    work_object_id: object.id,
    project_id: null,
    activity_date: DAY,
    hours: 4,
    original_text: `Recorded work ${DAY}`,
    original_language: "en",
    evidence_state: "LEGACY_IMPORTED",
    supplied_by_organization_id: s.orgA,
    supplier_role: "employer",
    supplied_by_profile_id: s.oId,
    imported_by_profile_id: s.oId,
    imported_at: importedAt,
    session_id: session.id,
    source_kind: "manual",
    source_filename: file,
    source_fact: { row: DAY },
    derived: {},
    record_fingerprint: fingerprint,
    hash_prev: null,
    hash_self: sha(`work-history-chain:v1::${fingerprint}:${importedAt}`),
  });
  await seed("project_worker_assignments", { project_id: project.id, worker_id: s.w1WorkerId, status: "active" });
  // The fact shape this walk is about, read back.
  expect(
    sql<{ project_id: string | null; object_project: string | null }>(
      `select r.project_id, o.project_id as object_project
         from public.organization_evidence_records r join public.work_objects o on o.id = r.work_object_id
        where r.work_object_id = ${lit(object.id)}`,
    ),
  ).toEqual([{ project_id: null, object_project: project.id }]);

  // A's company history: the place's detail opens its project.
  const o = as(O);
  await o.goto(`${BASE}/en/dashboard/company/history?org=${s.orgA}`);
  const tile = o.getByRole("main").getByTestId("company-work-history-place").filter({ hasText: PLACE });
  await expect(tile, "one tile for the work object").toHaveCount(1, { timeout: 60_000 });
  await tile.click();
  const place = o.getByRole("main").locator("#company-place-detail").getByTestId("company-place");
  await expect(place).toBeVisible({ timeout: 60_000 });
  await expect(place.getByTestId("company-place-project-link"), "the place opens its project").toHaveAttribute(
    "href",
    new RegExp(`/dashboard/projects/${project.id}\\?org=${s.orgA}$`),
  );

  // R1's card in A: the place line links the project, and the organization
  // history in the card names it.
  await o.goto(`${BASE}/en/dashboard/company/people/${s.r1}`);
  const card = o.getByRole("main").getByTestId("company-person");
  await expect(card).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  await expect(
    card.locator(`[data-testid="company-person-place-project"][data-project="${project.id}"]`),
    "the person card's place links the project",
  ).toHaveCount(1);
  await expect(
    card.getByTestId("cv-organization-history-entry").filter({ hasText: PROJECT }),
    "the card's organization history names the project",
  ).toHaveCount(1);

  // W1's own CV: the confirmed imported work is listed under its project.
  const cv = await openCv(as(W1));
  await expect(
    cv.getByTestId("cv-organization-history-entry").filter({ hasText: PROJECT }),
    "W1's CV names the project the record reached through its work object",
  ).toHaveCount(1, { timeout: 60_000 });
});

/** The roster is the people page's import block (`?view=import`, decision
 *  0034), which its old deep link reaches; a control that never shows fails
 *  fast and by name instead of at the test timeout. */
async function rosterControlOnScreen(control: Locator, what: string): Promise<void> {
  await expect(control, `${what} is on screen`).toBeVisible({ timeout: 60_000 });
}

// ── EX-8 ────────────────────────────────────────────────────────────────────

test("EX-8. a roster name with NO account reaches a Living CV: invited by e-mail, offered, told, confirmed — the organization's records once, as organization-reported", async ({ browser }) => {
  expect(s.membershipId, "EX-0 set the walk up").toBeTruthy();
  const o = as(O);
  s.r3 = await seedRosterPerson(s.oId, R3_NAME, "r3", R3_RECORDS);

  // 1. THE ORGANIZATION INVITES THE NAME BY E-MAIL (the roster's claim door).
  //    It links nothing: the row stays `unlinked`.
  await o.goto(`${BASE}/en/dashboard/company/people#people-import-section`);
  const claim = o.getByRole("main").getByTestId(`roster-claim-invite-${s.r3}`);
  await expect(claim, "an unlinked roster name offers the e-mail invitation").toBeAttached({ timeout: 60_000 });
  const email = claim.getByTestId(`roster-claim-email-${s.r3}`);
  await rosterControlOnScreen(email, "the invitation form");
  await email.fill(W3, { timeout: 30_000 });
  await claim.locator('button[type="submit"]').click();
  const invited = o.getByRole("main").getByTestId(`roster-claim-invited-${s.r3}`);
  await expect(invited, "the invitation is created").toBeVisible({ timeout: 30_000 });
  const raw = await o.getByRole("main").getByTestId(`roster-claim-link-${s.r3}`).inputValue();
  expect(raw, "the invitation link is handed to the organization").toMatch(/\/invite\//);
  expect(
    sql<{ link_state: string }>(`select link_state from public.organization_people where id = ${lit(s.r3)}`)[0]?.link_state,
    "an invitation links nobody",
  ).toBe("unlinked");

  // The person registers through it and becomes A's employee.
  s.w3Id = await registerThroughLink(browser, local(raw), W3, W3_NAME, s.orgA);
  s.w3WorkerId =
    sql<{ id: string }>(`select id from public.workers where profile_id = ${lit(s.w3Id)}`)[0]?.id ?? "";
  expect(s.w3WorkerId, "the new person has a worker record").toBeTruthy();

  // 2. THE ORGANIZATION OFFERS THE LINK to the person who now works for it.
  await o.goto(`${BASE}/en/dashboard/company/people#people-import-section`);
  const pick = o.getByRole("main").getByTestId(`roster-link-worker-${s.r3}`);
  await expect(pick, "the new employee can be offered the roster name").toBeAttached({ timeout: 60_000 });
  await rosterControlOnScreen(pick, "the link offer");
  // The new employee must be among the offer's candidates. If not, the
  // message names what the database holds, so the failure says why.
  const candidate = `${s.w3WorkerId}:${s.w3Id}`;
  const w3Relations = JSON.stringify(
    sql<{ relationship_slug: string; status: string }>(
      `select relationship_slug, status from public.engagement_contexts
        where profile_id = ${lit(s.w3Id)} and organization_id = ${lit(s.orgA)}`,
    ),
  );
  await expect
    .poll(async () => await pick.locator(`option[value="${candidate}"]`).count(), {
      message: `W3 is offered as a link candidate (W3's relations with A: ${w3Relations}; options: ${await pick.locator("option").evaluateAll((os) => os.map((x) => (x as HTMLOptionElement).value).join(","))})`,
      timeout: 30_000,
    })
    .toBe(1);
  await pick.selectOption({ value: candidate }, { timeout: 30_000 });
  await o.getByRole("main").getByTestId(`roster-link-offer-${s.r3}`).locator('button[type="submit"]').click();
  await expect(
    o.getByRole("main").getByTestId(`organization-roster-person-${s.r3}`).locator('[data-link-state="link_proposed"]'),
  ).toBeAttached({ timeout: 60_000 });

  // 3. THE OFFER REACHES THE PERSON: a stored notification for them alone,
  //    which opens their own profile, where the offer waits.
  await expect
    .poll(
      () =>
        sql<{ recipient_profile_id: string }>(
          `select recipient_profile_id from public.notification_events
            where event_type = 'history_link_offered' and entity_id = ${lit(s.r3)}`,
        ).map((r) => r.recipient_profile_id),
      { message: "the offer is announced to the person it names, once", timeout: 30_000 },
    )
    .toEqual([s.w3Id]);
  const w3 = as(W3);
  await w3.goto(`${BASE}/en/dashboard/activity`);
  const event = w3.getByRole("main").locator('[data-testid^="activity-stored-event-"][data-event-type$="history_link_offered"]');
  await expect(event, "the person sees the offer in their own feed").toHaveCount(1, { timeout: 60_000 });
  await event.click();
  await w3.waitForURL(/\/en\/dashboard\/profile/, { timeout: 60_000 });
  const offer = w3.getByRole("main").locator(`[data-testid="roster-link-offer"][data-person-id="${s.r3}"]`);
  await expect(offer, "the notification lands on the offer").toBeVisible({ timeout: 60_000 });

  // 4. THE PERSON CONFIRMS.
  await offer.locator('button[name="decision"][value="accept"]').click();
  await expect
    .poll(
      () =>
        sql<{ link_state: string; link_method: string | null; linked_profile_id: string | null }>(
          `select link_state, link_method, linked_profile_id from public.organization_people where id = ${lit(s.r3)}`,
        )[0],
      { message: "R3 is linked to W3 by W3's own confirmation", timeout: 60_000 },
    )
    .toEqual({ link_state: "linked", link_method: "worker_confirmed", linked_profile_id: s.w3Id });

  // 5. THE ORGANIZATION'S RECORDS ARE IN THE PERSON'S ONE HISTORY, ONCE, AS
  //    ORGANIZATION-REPORTED: Work in Numbers and the CV say the same hours.
  const exp = await openWorkInNumbers(w3);
  await expect(exp.getByTestId("wi-experience-total")).toHaveAttribute("data-hours", String(R3_HOURS));
  await expect(exp.getByTestId("wi-experience-total")).toHaveAttribute("data-organization-hours", String(R3_HOURS));
  await expect(exp.getByTestId("wi-experience-org")).toHaveAttribute("data-hours", String(R3_HOURS));
  await expect(wiOrgRow(exp, s.orgA)).toHaveAttribute("data-hours", String(R3_HOURS));
  // Organization-reported, never the person's own journal: the hours sit in
  // the organization's figure, the journal figure stays empty.
  await expect(exp.getByTestId("wi-experience-journal")).toHaveAttribute("data-hours", "0");
  const main = await openCv(w3);
  const line = main.getByTestId("cv-professional-experience-total");
  await expect(line).toHaveAttribute("data-total-hours", String(R3_HOURS));
  await expect(line).toHaveAttribute("data-organization-hours", String(R3_HOURS));
  expect(
    await readAs<{ id: string }>(W3, `organization_evidence_records?organization_person_id=eq.${s.r3}&select=id`),
    "W3 reads exactly the records they confirmed",
  ).toHaveLength(R3_RECORDS.length);
});
