import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { clickUntilVisible } from "./click-until-visible";
import { inviteCapGate } from "./invite-cap";
import { archiveSyntheticCohorts, SYNTHETIC_PROGRAM } from "./prod-synthetic-cohorts";
import { test, expect, type Browser, type Page } from "./prod-walk";
import { openEducationView } from "./education-view-link";

/**
 * PRODUCTION LEARNING & PRACTICE — owner programme 2026-10-12 §3C: an
 * institution runs a programme, invites a learner by link, the learner joins,
 * is placed in a cohort, sees it on their own learning compass, and the
 * institution's view shows only what it may (no learner journal).
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=learning-practice)
 * with the synthetic cast:
 *   owner    qa.owner+multiw  — QA-SYNTHETIC Alfa, declares itself a training provider
 *   worker2  qa.worker+goal3  — "QA-SYNTHETIC Worker", the learner
 * Idempotent: the programme is reused; an already-joined learner continues.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const ALFA = "QA-SYNTHETIC Alfa";
const PROGRAM = SYNTHETIC_PROGRAM;
const COHORT = `QA-SYNTHETIC grupė ${RUN}`;
// The institution sees the learner by the name IT typed on the invitation
// (learner privacy), or by the profile name where membership shows it.
const LEARNER = /QA-SYNTHETIC (Worker|mokinys)/;
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1" && ["owner", "worker2"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 180_000, retries: 0 });
const cap = inviteCapGate();
test.use({ actionTimeout: 30_000 });

async function as(browser: Browser, slot: string): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ storageState: state(slot), locale: "lt-LT" });
  return { page: await ctx.newPage(), close: () => ctx.close() };
}

async function workspace(page: Page, orgName: string): Promise<void> {
  const chip = page.getByTestId("workspace-chip").first();
  await expect(chip).toBeVisible({ timeout: 30_000 });
  if ((await chip.innerText()).includes(orgName)) return;
  await chip.getByRole("button").first().click();
  await page.getByTestId("workspace-chip-menu").locator('[data-testid^="workspace-option-"]', { hasText: orgName }).first().click();
  await expect(chip).toContainText(orgName, { timeout: 30_000 });
}

// Independent of earlier walks (owner order 2026-11-23): before the walk, the
// groups earlier runs left live are archived; after it (Playwright runs
// afterAll when a test fails too), this run's group as well. Archiving keeps
// the membership rows as history; it only takes the group off the compass.
test.beforeAll(async () => {
  if (!ENABLED) return;
  await archiveSyntheticCohorts("before");
});
test.afterAll(async () => {
  if (!ENABLED) return;
  await archiveSyntheticCohorts("after");
});

let link = "";


test("L-1. the organization declares it trains people, and runs a programme", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/company/education");
  if (!/\/company\/education/.test(page.url())) {
    console.info("[learning] declaring the training_provider capability");
    await page.goto("/lt/dashboard/company/settings");
    // The capability card lives in the folded "more tools" section.
    const more = page.getByTestId("settings-more");
    if ((await more.getAttribute("open")) === null) await more.locator("summary").first().click();
    const box = page.getByTestId("org-capability-checkbox-training_provider");
    await expect(box).toBeVisible({ timeout: 30_000 });
    if (!(await box.isChecked())) await box.check();
    await page.getByTestId("org-capabilities-save").click();
    await expect(page.getByTestId("org-capabilities-saved")).toBeVisible({ timeout: 30_000 });
    await page.goto("/lt/dashboard/company/education");
  }
  await expect(page.getByTestId("company-education")).toBeVisible({ timeout: 30_000 });
  await openEducationView(page, "learners", { requireOrg: false });
  await expect(page.getByTestId("institution-learners")).toBeVisible();
  await expect(page.getByTestId("institution-learners-unavailable")).toHaveCount(0);
  await page.getByTestId("education-back").click();
  await openEducationView(page, "programs", { requireOrg: false });
  await expect(page.getByTestId("institution-programs")).toBeVisible();
  await expect(page.getByTestId("institution-programs-unavailable")).toHaveCount(0);
  if ((await page.locator('[data-testid^="program-"]', { hasText: PROGRAM }).count()) === 0) {
    await page.getByTestId("program-name").fill(PROGRAM);
    const prof = page.getByTestId("program-profession");
    const value = await prof.locator("option").evaluateAll((os) => (os as HTMLOptionElement[]).map((o) => o.value).find((v) => v));
    if (value) await prof.selectOption(value);
    await page.getByTestId("program-create").click();
    const saved = page.getByTestId("program-form-saved").first();
    const alert = page.getByTestId("create-program-form").getByRole("alert");
    await expect(saved.or(alert).or(page.locator('[data-testid^="program-"]', { hasText: PROGRAM }).first())).toBeVisible({ timeout: 30_000 }).catch(() => undefined);
    if (await alert.isVisible().catch(() => false)) throw new Error(`programme not created: ${await alert.innerText()}`);
    await page.reload();
  }
  await expect(page.getByText(PROGRAM).first()).toBeVisible({ timeout: 30_000 });
  await close();
});

test("L-2. the institution invites a learner with a link (no e-mail needed)", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/company/education");
  await page.getByTestId("institution-learners-invite").click();
  await page.waitForURL(/\/dashboard\/network/, { timeout: 30_000 });
  // UX_GAPS I-4: the door preset type, organisation and relationship — one read-only line, link mode by default.
  const preset = page.getByTestId("invite-preset");
  await expect(preset).toHaveAttribute("data-relationship", "student", { timeout: 30_000 });
  await expect(page.getByTestId("invite-mode-link")).toHaveAttribute("aria-checked", "true");
  const name = page.getByTestId("invite-name");
  if (await name.isVisible().catch(() => false)) await name.fill(`QA-SYNTHETIC mokinys ${RUN}`);
  await page.getByTestId("invite-submit").click();
  const copy = page.getByTestId("invite-copy-link").first();
  const refused = page.getByTestId("invite-result-limit_reached");
  await expect(copy.or(refused).first()).toBeVisible({ timeout: 30_000 });
  if (!(await copy.isVisible())) {
    const answer = await page.getByTestId("invite-link-result").or(page.getByTestId("invite-result")).first().innerText().catch(() => "limit_reached");
    await close();
    cap.check(`limit_reached ${answer}`);
  }
  link = (await copy.getAttribute("data-invite-link")) ?? "";
  expect(link).toMatch(/\/invite\//);
  await close();
});

test("L-3. the learner opens the link and joins as a learner", async ({ browser }) => {
  const { page, close } = await as(browser, "worker2");
  await page.goto(new URL(link).pathname);
  await expect(page.getByTestId("invite-page")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("invite-relationship")).toBeVisible();
  const accept = page.getByTestId("invite-accept");
  if (await accept.isVisible().catch(() => false)) {
    await accept.click();
    await page.waitForURL((u) => !u.pathname.includes("/invite/"), { timeout: 30_000 });
    console.info(`[learning] learner landed on ${new URL(page.url()).pathname}`);
  } else {
    console.info(`[learning] invite page answer: ${(await page.getByTestId("invite-page").innerText()).slice(0, 300)}`);
  }
  await page.goto(new URL(link).pathname);
  await expect(page.getByTestId("invite-accepted-by-you").or(page.getByTestId("invite-closed"))).toBeVisible({ timeout: 30_000 });
  await close();
});

test("L-4. the institution sees the joined learner and places them in a cohort", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/company/education");
  await openEducationView(page, "learners", { requireOrg: false });
  await expect(page.getByTestId("institution-learner-accepted").first()).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("education-back").click();
  await openEducationView(page, "programs", { requireOrg: false });
  const program = page.locator('[data-testid^="program-"]', { hasText: PROGRAM }).first();
  const form = program.locator('[data-testid^="create-cohort-form-"]').first();
  const programId = (await form.getAttribute("data-testid"))!.replace("create-cohort-form-", "");
  await page.getByTestId(`cohort-name-${programId}`).fill(COHORT);
  await page.getByTestId(`cohort-create-${programId}`).click();
  await expect(form.getByTestId("program-form-saved")).toBeVisible({ timeout: 15_000 }).catch(() => undefined);
  await page.reload();
  const cohort = page.locator('[data-testid^="cohort-"]', { hasText: COHORT }).first();
  await expect(cohort).toBeVisible({ timeout: 30_000 });
  const select = cohort.locator('[data-testid^="assign-learner-select-"]');
  const cohortId = (await select.getAttribute("data-testid"))!.replace("assign-learner-select-", "");
  const pick = await select.locator("option", { hasText: LEARNER }).first().getAttribute("value");
  expect(pick, "the joined learner can be placed").toBeTruthy();
  await select.selectOption(pick!);
  await page.getByTestId(`assign-learner-submit-${cohortId}`).click();
  await expect(cohort.getByTestId("program-form-saved")).toBeVisible({ timeout: 15_000 }).catch(() => undefined);
  await page.reload();
  await expect(page.locator('[data-testid^="cohort-"]', { hasText: COHORT }).first()).toContainText(LEARNER, { timeout: 30_000 });
  await close();
});

test("L-5. the learner sees the cohort on their own learning compass", async ({ browser }) => {
  const { page, close } = await as(browser, "worker2");
  await page.goto("/lt/dashboard/profile");
  const compass = page.getByTestId("learning-compass");
  await expect(compass).toBeVisible({ timeout: 30_000 });
  await expect(compass).toContainText(COHORT, { timeout: 30_000 });
  await close();
});

test("L-6. the practice relationship is reviewable by the institution (journal review offered)", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/company/people#org-members");
  const row = page.locator('[data-testid^="org-member-"][data-role="student"]', { hasText: LEARNER }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  const toggle = row.locator('[data-testid^="toggle-review-"]');
  console.info(`[learning] student review: ${await row.getAttribute("data-review")}; toggle offered: ${await toggle.count()}`);
  if ((await row.getAttribute("data-review")) === "off" && (await toggle.count()) > 0) {
    await toggle.click();
    await expect(row).toHaveAttribute("data-review", "on", { timeout: 30_000 });
  }
  await close();
});

test("L-7. the assessor picks the learner's signed-off practice from a list, never by typing ids (#2316)", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/company/education");
  await openEducationView(page, "recognition", { requireOrg: false });
  const form = page.getByTestId("record-recognition");
  await expect(form).toBeVisible({ timeout: 30_000 });
  const subject = form.locator('select[name="subjectProfileId"]');
  const pick = await subject.locator("option", { hasText: LEARNER }).first().getAttribute("value");
  expect(pick, "the joined learner is offered as the subject").toBeTruthy();
  await subject.selectOption(pick!);
  const evidence = form.getByTestId("recognition-evidence");
  // Read-only: an honest list or an honest "nothing signed off yet" — never the
  // "could not read" alert, and never a uuid text box. Nothing is submitted.
  await expect(evidence.getByTestId("recognition-evidence-option").first().or(evidence.getByTestId("recognition-evidence-none"))).toBeVisible({ timeout: 30_000 });
  await expect(evidence.getByRole("alert")).toHaveCount(0);
  await expect(form.locator('input[name="evidenceEntryIds"][type="hidden"]')).toHaveCount(1);
  console.info(`[learning] signed-off practice offered: ${await evidence.getByTestId("recognition-evidence-option").count()}`);
  await close();
});

test("L-8. a company can offer practice without being a school: the intern capacity is offered (#2318)", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/network");
  const type = page.getByTestId("invite-type");
  await clickUntilVisible(page.getByTestId("invite-panel-open"), type, { timeout: 30_000, what: "the invite panel" });
  await type.selectOption("join_organization").catch(() => undefined);
  const capacity = page.getByTestId("invite-capacity");
  await expect(capacity).toBeVisible({ timeout: 30_000 });
  const values = await capacity.locator("option").evaluateAll((os) => (os as HTMLOptionElement[]).map((o) => o.value));
  console.info(`[learning] capacities offered: ${values.join(",")}`);
  expect(values, "the practice-in-company relationship is offered").toContain("intern");
  // Nothing is submitted.
  await close();
});

test("L-9 (11.5). the institution sees its learner outcomes, counted and never naming one person", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/company/education");
  await openEducationView(page, "learners", { requireOrg: false });
  const outcomes = page.getByTestId("institution-learner-outcomes");
  await expect(outcomes, "the outcomes report renders for the institution").toBeVisible({ timeout: 30_000 });
  // Below the k-anonymity floor the counts are withheld; above it they are counts.
  // Either is the honest answer — a missing block is not.
  await expect(
    outcomes.getByTestId("institution-learner-outcomes-suppressed").or(outcomes.getByTestId("institution-learner-outcomes-counts")),
  ).toBeVisible();
  await expect(outcomes, "no learner is named inside the outcomes block").not.toContainText(LEARNER);
  await close();
});

test("L-10 (11.6). the institution downloads its programme report as a CSV", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/company/education");
  await openEducationView(page, "programs", { requireOrg: false });
  const link = page.getByTestId("institution-report-export");
  await expect(link).toBeVisible({ timeout: 30_000 });
  const href = await link.getAttribute("href");
  expect(href, "the export link carries the organization claim").toMatch(/institution-report\/export\?org=/);
  // The same signed-in session that sees the button fetches the file.
  const res = await page.request.get(href!);
  expect(res.status(), "the export answers").toBe(200);
  expect(res.headers()["content-type"] ?? "").toMatch(/text\/csv/);
  const csv = await res.text();
  expect(csv, "the report lists the programme").toContain(PROGRAM);
  expect(csv, "no learner is named in the file").not.toMatch(LEARNER);
  await close();
});

/**
 * THE SAME TWO PEOPLE ON A PHONE (owner instruction 2026-11-14: every user
 * group needs a signed-in scenario on a phone and on a computer). READ-ONLY:
 * the steps above already created everything these read. Both phone widths
 * the acceptance names (375 and 390 px).
 */
const PHONES = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
] as const;

async function onPhone(browser: Browser, slot: string, vp: { width: number; height: number }): Promise<{ page: Page; close: () => Promise<void> }> {
  const ctx = await browser.newContext({ storageState: state(slot), locale: "lt-LT", viewport: vp, isMobile: true, hasTouch: true });
  return { page: await ctx.newPage(), close: () => ctx.close() };
}

/** The page is never wider than the phone (no sideways scroll). */
async function fitsPhone(page: Page, label: string): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth }));
  expect(m.doc, `${label}: the page is wider than the phone (${m.doc} > ${m.vw})`).toBeLessThanOrEqual(m.vw + 1);
}

test("L-11. the learner on a phone: the compass with the group, and the board narrowed to internships", async ({ browser }) => {
  for (const vp of PHONES) {
    const { page, close } = await onPhone(browser, "worker2", vp);
    await page.goto("/lt/dashboard/profile");
    const compass = page.getByTestId("learning-compass");
    await expect(compass, `compass @${vp.width}`).toBeVisible({ timeout: 30_000 });
    await expect(compass).toContainText(COHORT, { timeout: 30_000 });
    await fitsPhone(page, `/dashboard/profile @${vp.width}`);

    // "Where can I do an internship?" — the board narrowed by the stated type.
    await page.goto("/lt/dashboard/opportunities?opportunityType=internship");
    await fitsPhone(page, `/dashboard/opportunities @${vp.width}`);
    const chip = page.locator('[data-testid="opportunities-filter-opportunityType"][data-active="true"]');
    await expect(chip, `the internship filter is a visible, switch-off-able control @${vp.width}`).toBeVisible({ timeout: 30_000 });
    const box = await chip.boundingBox();
    expect(box && box.x + box.width, "the control is inside the phone").toBeLessThanOrEqual(vp.width);
    const body = await page.evaluate(() => document.body.innerText);
    expect(body, "no untranslated key is shown").not.toMatch(/discovery\.filters\./);
    const rows = await page.locator('[data-testid^="opportunity-rank-"]').count();
    const empty = await page.getByTestId("opportunities-filtered-empty").count();
    console.info(`[learning] phone ${vp.width}: internship board rows=${rows} filtered-empty=${empty}`);
    await close();
  }
});

test("L-12. the institution on a phone: its education home, programme and learner invitation are usable", async ({ browser }) => {
  for (const vp of PHONES) {
    const { page, close } = await onPhone(browser, "owner", vp);
    await page.goto("/lt/dashboard");
    await workspace(page, ALFA);
    await page.goto("/lt/dashboard/company/education");
    await expect(page.getByTestId("company-education"), `education home @${vp.width}`).toBeVisible({ timeout: 30_000 });
    const invite = page.getByTestId("institution-learners-invite");
    await expect(invite).toBeVisible();
    const box = await invite.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= vp.width && box.height >= 44).toBe(true);
    await fitsPhone(page, `/dashboard/company/education @${vp.width}`);
    await openEducationView(page, "programs", { requireOrg: false });
    await expect(page.getByText(PROGRAM).first()).toBeVisible({ timeout: 30_000 });
    // The "add programme" form sits in a disclosure that is open only while
    // the institution has no programme yet (by design, phone and desktop
    // alike). This institution already has one, so open it the way a person
    // does — by its summary — before checking the form fits the phone.
    const form = page.getByTestId("create-program-form").first();
    const disclosure = page.locator("details").filter({ has: form }).first();
    if ((await disclosure.getAttribute("open")) === null) await disclosure.locator("summary").first().click();
    await expect(form, `add-programme form opens @${vp.width}`).toBeVisible({ timeout: 30_000 });
    for (const id of ["program-name", "program-profession", "program-create"]) {
      const el = page.getByTestId(id).first();
      await el.scrollIntoViewIfNeeded();
      await expect(el, `${id} @${vp.width}`).toBeVisible();
      const box = await el.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= vp.width, `${id} is inside the phone @${vp.width}`).toBe(true);
    }
    // With the form open the page is still never wider than the phone.
    await fitsPhone(page, `/dashboard/company/education, add-programme form open @${vp.width}`);
    await close();
  }
});
