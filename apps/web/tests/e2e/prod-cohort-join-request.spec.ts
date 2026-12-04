import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { bearerOf, qaApi } from "./prod-qa-api";
import { test, expect, type Browser, type Page } from "./prod-walk";

/**
 * PRODUCTION J-12 LEARNER JOIN REQUEST — owner decision 2026-11-02 (decision
 * 0028, ARCH-3 for EDU-2): a learner asks to join a learning group on their
 * own; the institution's authorised person accepts; the learner is then a
 * member, and until then a request grants nothing.
 *
 * Needs migration 20261102160000 (PR #2959) applied. J-1 checks that first,
 * through the API, BEFORE it creates anything — a run before the apply fails
 * there and leaves no synthetic group behind.
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=cohort-join-request)
 * with the synthetic cast:
 *   owner    — manages QA-SYNTHETIC Alfa (a training provider, see learning-practice)
 *   worker2  — "QA-SYNTHETIC Worker", the learner
 * Each run makes its own group (the run id is in its name). afterAll ends the
 * learner's membership in it and archives the group, so runs do not pile up
 * synthetic groups; the archived rows stay as audit data.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
// Matched as a prefix: the production name is "QA-SYNTHETIC Alfa (testinis subjektas)".
const ALFA = "QA-SYNTHETIC Alfa";
const PROGRAM = "QA-SYNTHETIC praktikos programa";
const COHORT = `QA-SYNTHETIC prašymų grupė ${RUN}`;
const TYPED = `QA-SYNTHETIC besimokantis ${RUN}`;
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1" && ["owner", "worker2"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 180_000, retries: 0 });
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

async function education(page: Page): Promise<void> {
  await page.goto("/lt/dashboard");
  await workspace(page, ALFA);
  await page.goto("/lt/dashboard/company/education");
  await page.locator('a[href$="?view=programs"]').click();
  await expect(page.getByTestId("institution-programs")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("institution-programs-unavailable")).toHaveCount(0);
}

const subOf = (token: string): string =>
  JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")).sub as string;

const cohortRow = (page: Page) => page.locator('li[data-testid^="cohort-"]', { hasText: COHORT }).first();

let cohortId = "";
let learnerId = "";
let programId = "";

test.afterAll(async () => {
  if (!ENABLED || !cohortId) return;
  // No synthetic member stays in the group, and the group itself is archived
  // (archiving also closes it for requests and declines anything pending).
  const owner = bearerOf("owner");
  if (learnerId) {
    // Only an ACTIVE membership is ended through set_education_cohort_member_v1.
    // A request still pending is withdrawn by the learner (a request row is
    // never flipped by the member command); archive below declines anything left.
    const learner = bearerOf("worker2");
    const own = await qaApi(`/rest/v1/education_cohort_members?cohort_id=eq.${cohortId}&select=status`, learner);
    const status = own.ok ? ((await own.json()) as Array<{ status: string }>)[0]?.status : undefined;
    if (status === "requested") {
      const wd = await qaApi("/rest/v1/rpc/withdraw_education_cohort_join_v1", learner, { method: "POST", body: { p_cohort_id: cohortId } });
      console.info(`[join] clean-up: request withdrawn ${wd.status}`);
    } else if (status === "active") {
      const left = await qaApi("/rest/v1/rpc/set_education_cohort_member_v1", owner, {
        method: "POST",
        body: { p_cohort_id: cohortId, p_profile_id: learnerId, p_status: "left" },
      });
      console.info(`[join] clean-up: membership ended ${left.status}`);
    }
  }
  const archived = await qaApi("/rest/v1/rpc/archive_education_cohort_v1", owner, {
    method: "POST",
    body: { p_cohort_id: cohortId },
  });
  console.info(`[join] clean-up: group archived ${archived.status}`);
});

test("J-1. the institution makes a group and opens it for learners' requests", async ({ browser }) => {
  // Before creating anything: the join-request commands exist (migration applied).
  const probe = await qaApi("/rest/v1/rpc/list_open_education_cohorts_v1", bearerOf("owner"), { method: "POST", body: {} });
  expect(probe.ok, "migration 20261102160000 is applied (list_open_education_cohorts_v1 answers)").toBe(true);
  const { page, close } = await as(browser, "owner");
  await education(page);
  const program = page.locator('[data-testid^="program-"]', { hasText: PROGRAM }).first();
  await expect(program, "the learning-practice programme exists (walk learning-practice creates it)").toBeVisible({ timeout: 30_000 });
  const form = program.locator('[data-testid^="create-cohort-form-"]').first();
  programId = (await form.getAttribute("data-testid"))!.replace("create-cohort-form-", "");
  await page.getByTestId(`cohort-name-${programId}`).fill(COHORT);
  await page.getByTestId(`cohort-create-${programId}`).click();
  await expect(form.getByTestId("program-form-saved")).toBeVisible({ timeout: 15_000 }).catch(() => undefined);
  await page.reload();
  const toggle = cohortRow(page).locator('form[data-testid^="cohort-join-toggle-"]');
  await expect(toggle, "the open-for-requests switch is offered (migration 20261102160000 applied)").toBeVisible({ timeout: 30_000 });
  cohortId = (await toggle.getAttribute("data-testid"))!.replace("cohort-join-toggle-", "");
  await page.getByTestId(`cohort-join-toggle-submit-${cohortId}`).click();
  await page.reload();
  await expect(cohortRow(page).getByText(/gali rasti šią grupę/)).toBeVisible({ timeout: 30_000 });
  await close();
});

test("J-2. the learner finds the group and asks to join, keeping their own record declared", async ({ browser }) => {
  expect(cohortId).not.toBe("");
  const { page, close } = await as(browser, "worker2");
  await page.goto("/lt/dashboard/profile");
  const section = page.getByTestId("learner-cohort-join").filter({ visible: true });
  await expect(section).toBeVisible({ timeout: 30_000 });
  await expect(section.getByTestId("learner-cohort-join-declared")).toContainText("deklaruot");
  const summary = section.locator("details > summary").first();
  if ((await section.locator("details").first().getAttribute("open")) === null) await summary.click();
  const group = section.getByTestId(`learner-cohort-${cohortId}`);
  await expect(group).toContainText(COHORT, { timeout: 30_000 });
  await page.getByTestId(`cohort-join-name-${cohortId}`).fill(TYPED);
  await page.getByTestId(`cohort-join-note-${cohortId}`).fill(`QA-SYNTHETIC ${RUN}`);
  await page.getByTestId(`cohort-join-send-${cohortId}`).click();
  // On success the action revalidates the page: the group re-renders as
  // "requested" (status + withdraw) and the form, with its one-shot state line,
  // is gone — so wait for the status, not for the transient line.
  await expect(group.getByTestId(`learner-cohort-status-${cohortId}`)).toHaveAttribute("data-status", "requested", { timeout: 30_000 });
  await page.reload();
  await expect(page.getByTestId(`learner-cohort-status-${cohortId}`).filter({ visible: true })).toHaveAttribute("data-status", "requested", {
    timeout: 30_000,
  });
  await close();
});

test("J-2b. a request grants nothing, and the learner cannot accept it themselves", async () => {
  const token = bearerOf("worker2");
  learnerId = subOf(token);
  const read = await qaApi(`/rest/v1/education_cohorts?id=eq.${cohortId}&select=id`, token);
  expect(read.ok).toBe(true);
  expect(await read.json(), "a pending request reads no cohort").toEqual([]);
  const self = await qaApi("/rest/v1/rpc/decide_education_cohort_join_v1", token, {
    method: "POST",
    body: { p_cohort_id: cohortId, p_profile_id: learnerId, p_decision: "accept" },
  });
  expect(self.ok, "the learner accepted their own request").toBe(false);
});

test("J-2c. callers without authority over the group are refused and read no request text", async () => {
  // Synthetic identities available to this walk: `worker` (a plain worker —
  // wrong role) and `agency` (manages ANOTHER organisation). The cast has no
  // external_manager on QA-SYNTHETIC Alfa; that case is proven in the DB proofs.
  // Not signed in = anon (no bearer).
  const callers: Array<[string, string | null]> = [["anon", null]];
  for (const slot of ["worker", "agency"]) if (existsSync(state(slot))) callers.push([slot, bearerOf(slot)]);
  for (const [who, token] of callers) {
    const rows = await qaApi(`/rest/v1/education_cohort_members?cohort_id=eq.${cohortId}&select=status,request_label,request_note`, token);
    const body = rows.ok ? ((await rows.json()) as unknown[]) : [];
    expect(body, `${who} reads no membership or request text`).toEqual([]);
    const attempts: Array<[string, Record<string, unknown>]> = [
      ["decide_education_cohort_join_v1", { p_cohort_id: cohortId, p_profile_id: learnerId, p_decision: "accept" }],
      ["set_education_cohort_member_v1", { p_cohort_id: cohortId, p_profile_id: learnerId, p_status: "active" }],
      ["set_education_cohort_join_requests_v1", { p_cohort_id: cohortId, p_open: false }],
      ["archive_education_cohort_v1", { p_cohort_id: cohortId }],
    ];
    for (const [fn, args] of attempts) {
      const r = await qaApi(`/rest/v1/rpc/${fn}`, token, { method: "POST", body: args });
      expect(r.ok, `${who} was allowed ${fn}`).toBe(false);
    }
  }
  const still = await qaApi(`/rest/v1/education_cohort_members?cohort_id=eq.${cohortId}&select=status`, bearerOf("worker2"));
  expect(await still.json(), "the request is still pending after the refused attempts").toEqual([{ status: "requested" }]);
});

/**
 * The number the institution's brief must name: every `requested` row in the
 * institution's live groups of live programmes, read as the institution's
 * owner with the same order and limits as the product (lib/education/programs.ts
 * readActivePrograms + readCohorts), the one group holding them all (the
 * door's target; null when they span several groups and the door opens the
 * list), whether a read reached its bound (the product then stays silent:
 * unknown is not a count; the request read itself is capped at 1,000 rows by
 * the API), and whether THIS run's request is in the sample read.
 */
async function pendingRequestsOfAlfa(): Promise<{
  count: number;
  cohortId: string | null;
  bounded: boolean;
  includesThisRun: boolean;
}> {
  const owner = bearerOf("owner");
  const read = async <T>(path: `/${string}`): Promise<T[]> => {
    const r = await qaApi(path, owner);
    expect(r.ok, `owner read ${path.split("?")[0]}`).toBe(true);
    return (await r.json()) as T[];
  };
  const [prog] = await read<{ organization_id: string }>(`/rest/v1/education_programs?id=eq.${programId}&select=organization_id`);
  expect(prog?.organization_id, "the programme's organisation is readable").toBeTruthy();
  const programs = await read<{ id: string }>(
    `/rest/v1/education_programs?organization_id=eq.${prog!.organization_id}&archived_at=is.null&select=id&order=created_at.asc&limit=100`,
  );
  const cohorts = await read<{ id: string }>(
    `/rest/v1/education_cohorts?program_id=in.(${programs.map((p) => p.id).join(",")})&archived_at=is.null&select=id&order=created_at.asc&limit=300`,
  );
  const requests = await read<{ cohort_id: string; profile_id: string }>(
    `/rest/v1/education_cohort_members?cohort_id=in.(${cohorts.map((c) => c.id).join(",")})&status=eq.requested&select=cohort_id,profile_id`,
  );
  const holding = new Set(requests.map((r) => r.cohort_id));
  return {
    count: requests.length,
    cohortId: holding.size === 1 ? [...holding][0]! : null,
    // PostgREST returns at most 1,000 rows: a full page may be cut short.
    bounded: programs.length >= 100 || cohorts.length >= 300 || requests.length >= 1000,
    includesThisRun: requests.some((r) => r.cohort_id === cohortId && r.profile_id === learnerId),
  };
}

/**
 * The brief's own priority order (lib/conversation/opening-brief.ts,
 * loadEmployerOpeningBrief): the message keys pushed BEFORE the join-request
 * line. Only lines of these keys may hold it back from a full brief.
 */
const BRIEF_SOURCE = readFileSync(resolve(__dirname, "..", "..", "lib", "conversation", "opening-brief.ts"), "utf8");
const LT_CHAT = (JSON.parse(readFileSync(resolve(__dirname, "..", "..", "messages", "lt.json"), "utf8")) as {
  conversation: { chat: Record<string, string> };
}).conversation.chat;

function keysRankedBefore(key: string): string[] {
  const body = BRIEF_SOURCE.slice(BRIEF_SOURCE.indexOf("export async function loadEmployerOpeningBrief"));
  const keys = [...body.matchAll(/lines\.push\(\s*t\("(\w+)"/g)].map((m) => m[1]!);
  const at = keys.indexOf(key);
  expect(at, `${key} is a line of the employer brief`).toBeGreaterThan(-1);
  return keys.slice(0, at);
}

/** The fixed words of a message (each plural branch and the text around it), placeholders removed. */
function fixedFragments(message: string): string[] {
  const branches = [...message.matchAll(/(?:zero|one|two|few|many|other|=\d+)\s*\{([^{}]*)\}/g)].map((m) => m[1]!);
  const outer = message.replace(/\{\w+,\s*plural,(?:[^{}]|\{[^{}]*\})*\}/g, "#");
  return [...branches, outer]
    .map((text) => text.split(/#|\{[^{}]*\}/).map((f) => f.trim()).sort((a, b) => b.length - a.length)[0] ?? "")
    .filter((f) => f.length >= 8);
}

const outranksJoinRequests = (line: string): boolean =>
  keysRankedBefore("briefEduJoinRequests").some((k) => fixedFragments(LT_CHAT[k] ?? "").some((f) => line.includes(f)));

/**
 * J-2d's verdict, judged in J-5. Serial mode skips every later test after a
 * failure, so a presentation failure here must not stop J-3 (acceptance) and
 * J-4 (membership) from being proven: J-2d records, J-5 reports.
 */
let briefVerdict: { kind: "proven" } | { kind: "not-proven"; why: string } | { kind: "failed"; error: unknown } | null = null;

test("J-2d (11.2). the institution's brief names the waiting requests and opens this run's request (verdict in J-5)", async ({ browser }) => {
  // #3928: the request now waits WITH a prompt. J-2c ends with this run's request pending.
  // Not read only: rendering the employer brief runs the EDU-5 review-queue
  // producer (signal-queue-producer.ts), which may add a PENDING learning
  // suggestion. The same brief already ran in J-1 (its /lt/dashboard visit
  // opens the employer chat brief) and the producer is idempotent per (entry,
  // skill), so this step adds no row the walk would not make anyway. There is
  // no delete grant on learning_review_queue, so no clean-up is possible here.
  test.setTimeout(300_000);
  const { page, close } = await as(browser, "owner");
  try {
    expect(programId, "J-1 found the programme").not.toBe("");
    const expected = await pendingRequestsOfAlfa();

    await page.goto("/lt/dashboard");
    await workspace(page, ALFA);
    // The company home renders the SAME employer brief (loadEmployerOpeningBrief)
    // as deterministic lines, so whether the brief is full is observable here.
    await page.goto("/lt/dashboard/company");
    // The visible copy: while the brief streams in, React can briefly hold a second one
    // (recognition-chain-isolated I-7 met the same).
    const attention = page.locator('[data-testid="company-home-attention"]:visible').first();
    await expect(attention).toBeVisible({ timeout: 60_000 });
    // Wait until the brief has decided: lines, all clear, or unavailable.
    await expect(
      attention.locator('[data-testid="company-home-attention-line"], [data-testid="company-home-attention-none"], [data-testid="company-home-attention-unavailable"]').first(),
    ).toBeVisible({ timeout: 45_000 });
    await expect(attention.getByTestId("company-home-attention-unavailable"), "the brief read failed").toHaveCount(0);
    const lines = await attention.getByTestId("company-home-attention-line").allInnerTexts();
    const line = lines.find((l) => /prašym\S* prisijungti prie grupės laukia/.test(l));
    test.info().annotations.push({
      type: "evidence",
      description: `brief lines: ${lines.length}; join-request line: ${line ?? "absent"}; expected count ${expected.count}; bounded read ${expected.bounded}`,
    });
    if (expected.bounded) {
      // The product reports an unknown count (no line) when a read reached its bound.
      expect(line, "a bounded read is not a count, so the brief stays silent").toBeUndefined();
      briefVerdict = { kind: "not-proven", why: "NOT PROVEN: Alfa's programme, group or request read reached its bound; the brief stays silent by design" };
      return;
    }
    // Only a complete (unbounded) read can prove this run's request is among the pending ones.
    expect(expected.includesThisRun, "this run's request is pending for Alfa").toBe(true);
    if (!line) {
      // At most three lines, in the brief's own order: the line is held back only
      // when every shown line comes from a rung ranked before it.
      const displacedBy = lines.filter(outranksJoinRequests);
      if (lines.length >= 3 && displacedBy.length === lines.length) {
        briefVerdict = { kind: "not-proven", why: `NOT PROVEN: the brief is full of ${lines.length} higher-ranked lines and held the join-request line back` };
        return;
      }
      throw new Error(
        `the brief has ${lines.length} line(s), ${lines.length - displacedBy.length} of them ranked after the join-request line, and no join-request line although ${expected.count} request(s) wait`,
      );
    }
    expect(Number(line.match(/(\d+)\s*prašym/)?.[1]), "the brief names exactly the pending requests, this run's included").toBe(expected.count);

    // The line itself is the door: it opens the group holding every waiting
    // request, or the programmes list when they wait in several groups.
    const anchor = expected.cohortId ? `#cohort-join-requests-${expected.cohortId}` : "#institution-programs-title";
    const door = attention.getByTestId("company-home-attention-line").filter({ hasText: line }).locator("a").first();
    await expect(door).toHaveAttribute("href", new RegExp(`/dashboard/company/education\\?view=programs${anchor}$`), { timeout: 30_000 });
    await door.click();
    await page.waitForURL((url) => url.search.includes("view=programs") && url.hash === anchor, { timeout: 30_000 });
    // Landed AT the target: visible is not enough (an element below the fold is visible too).
    await expect(page.locator(anchor)).toBeInViewport({ timeout: 30_000 });
    // This run's request, inside this run's group.
    await expect(
      page.getByTestId(`cohort-${cohortId}`).getByTestId(`cohort-join-request-${cohortId}-${learnerId}`),
    ).toBeVisible({ timeout: 30_000 });
    briefVerdict = { kind: "proven" };
  } catch (error) {
    briefVerdict = { kind: "failed", error };
  } finally {
    await close();
  }
});

test("J-3. the institution's authorised person sees the request by the typed name and accepts it", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await education(page);
  const request = page.getByTestId(`cohort-join-request-${cohortId}-${learnerId}`);
  await expect(request).toBeVisible({ timeout: 30_000 });
  await expect(request).toContainText(TYPED);
  await expect(page.getByTestId(`cohort-join-request-unverified-${cohortId}-${learnerId}`)).toContainText("nepatikrinta");
  // Accept takes a second, explicit click.
  await page.getByTestId(`cohort-join-accept-${cohortId}-${learnerId}`).click();
  await page.getByTestId(`cohort-join-accept-confirm-${cohortId}-${learnerId}`).click();
  await expect
    .poll(
      async () => {
        await page.reload({ timeout: 20_000 }).catch(() => undefined);
        return page.getByTestId(`cohort-join-request-${cohortId}-${learnerId}`).count();
      },
      { timeout: 60_000, intervals: [3_000] },
    )
    .toBe(0);
  // The member chip names the learner by the institution's own invitation (an
  // earlier learning-practice run), else by the name typed on this request
  // (kept once the access-closure migration stops clearing it), else by the id
  // prefix (the 20261102160000 accept cleared it).
  await expect(cohortRow(page)).toContainText(new RegExp(`QA-SYNTHETIC (Worker|mokinys|besimokantis)|${learnerId.slice(0, 8)}`), {
    timeout: 30_000,
  });
  await close();
});

test("J-4. the learner is a member: the group is on their compass and no longer in the finder", async ({ browser }) => {
  const { page, close } = await as(browser, "worker2");
  await page.goto("/lt/dashboard/profile");
  await expect(page.getByTestId("learning-compass").filter({ visible: true })).toContainText(COHORT, { timeout: 30_000 });
  await expect(page.getByTestId(`learner-cohort-${cohortId}`)).toHaveCount(0);
  const read = await qaApi(`/rest/v1/education_cohorts?id=eq.${cohortId}&select=id`, bearerOf("worker2"));
  expect(await read.json(), "a member reads the cohort").toEqual([{ id: cohortId }]);
  await close();
});

test("J-5 (11.2 verdict). the brief step's result, reported after acceptance and membership were proven", async () => {
  expect(briefVerdict, "J-2d ran").not.toBeNull();
  if (briefVerdict?.kind === "failed") throw briefVerdict.error;
  test.skip(briefVerdict?.kind === "not-proven", briefVerdict?.kind === "not-proven" ? briefVerdict.why : "");
});
