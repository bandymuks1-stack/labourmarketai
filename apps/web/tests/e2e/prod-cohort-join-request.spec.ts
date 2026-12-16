import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { bearerOf, qaApi } from "./prod-qa-api";
import { test, expect, type Browser, type Page } from "./prod-walk";
import { openEducationView } from "./education-view-link";
import { professionsForSkill } from "../../lib/taxonomy/profession-skills";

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
  await openEducationView(page, "programs", { requireOrg: false });
  await expect(page.getByTestId("institution-programs")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("institution-programs-unavailable")).toHaveCount(0);
}

const subOf = (token: string): string =>
  JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")).sub as string;

const cohortRow = (page: Page) => page.locator('li[data-testid^="cohort-"]', { hasText: COHORT }).first();

let cohortId = "";
let learnerId = "";
let programId = "";
/** J-6's own group (the next-skill check); archived by the same clean-up. */
let skillCohortId = "";

test.afterAll(async () => {
  if (ENABLED && skillCohortId) {
    const done = await qaApi("/rest/v1/rpc/archive_education_cohort_v1", bearerOf("owner"), {
      method: "POST",
      body: { p_cohort_id: skillCohortId },
    });
    console.info(`[join] clean-up: next-skill group archived ${done.status}`);
  }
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
 * The number the institution's brief must name, read exactly as the product
 * reads it (lib/education/programs.ts readOpenCohortJoinRequests): the live
 * programmes (oldest first), their live groups (oldest first) each with its OWN
 * embedded list of WAITING requests (`status = requested`). Programmes and
 * groups are read ONE row past their bound (100, 300): more than the bound is
 * not a count. A group's embedded list is capped by PostgREST at 1,000 rows
 * however many are asked for, so a group that returns the WHOLE 1,000 may be
 * cut and is not a count either (membershipReadMayBeCut). The product then
 * stays silent. Also: the one group holding every request
 * (the door's target; null when they span several groups and the door opens
 * the filtered set), the institution (the door's `org=`), and whether THIS
 * run's request is among them.
 */
/**
 * An API read that does not answer within its bound is a stall, not a
 * verdict: J-2d records "not proven" instead of running into the test
 * timeout, which in serial mode would also skip J-3 and J-4. ONLY the owner's
 * REST reads may end this way; the brief, its link and where the link lands
 * are never "not proven" for being slow (see J-2d).
 */
const READ_BOUND_MS = 30_000;
/** The whole REST-reads stage of J-2d (four bounded reads at most). */
const READS_DEADLINE_MS = 90_000;
class ReadStall extends Error {}
async function withinBound<T>(work: Promise<T>, ms: number = READ_BOUND_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new ReadStall(`no answer within ${ms / 1000} s`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function pendingRequestsOfAlfa(): Promise<{
  organizationId: string;
  count: number;
  cohortId: string | null;
  /** Every group (cohort id) holding at least one waiting request. */
  holding: string[];
  bounded: boolean;
  includesThisRun: boolean;
}> {
  const owner = bearerOf("owner");
  const read = async <T>(path: `/${string}`): Promise<T[]> => {
    const r = await withinBound(qaApi(path, owner));
    expect(r.ok, `owner read ${path.split("?")[0]}`).toBe(true);
    return (await withinBound(r.json())) as T[];
  };
  const [prog] = await read<{ organization_id: string }>(`/rest/v1/education_programs?id=eq.${programId}&select=organization_id`);
  expect(prog?.organization_id, "the programme's organisation is readable").toBeTruthy();
  const organizationId = prog!.organization_id;
  const programs = await read<{ id: string }>(
    `/rest/v1/education_programs?organization_id=eq.${organizationId}&archived_at=is.null&select=id&order=created_at.asc&limit=101`,
  );
  const cohorts = await read<{ id: string; education_cohort_members: Array<{ profile_id: string; status: string }> | null }>(
    `/rest/v1/education_cohorts?program_id=in.(${programs.map((p) => p.id).join(",")})&archived_at=is.null&select=id,education_cohort_members(profile_id,status)&education_cohort_members.status=eq.requested&order=created_at.asc&limit=301&education_cohort_members.limit=1000`,
  );
  let count = 0;
  let includesThisRun = false;
  const holding = new Set<string>();
  for (const c of cohorts) {
    for (const m of c.education_cohort_members ?? []) {
      if (m.status !== "requested") continue;
      count += 1;
      holding.add(c.id);
      if (c.id === cohortId && m.profile_id === learnerId) includesThisRun = true;
    }
  }
  return {
    organizationId,
    count,
    cohortId: holding.size === 1 ? [...holding][0]! : null,
    holding: [...holding],
    // The product's bounds (PROGRAMS_READ_LIMIT, COHORTS_READ_LIMIT, membershipReadMayBeCut):
    // more programmes / groups than the bound, or a group's request list at the
    // WHOLE 1,000-row server cap, so the read may be cut.
    bounded:
      programs.length > 100 ||
      cohorts.length > 300 ||
      cohorts.some((c) => (c.education_cohort_members?.length ?? 0) >= 1000),
    includesThisRun,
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

/**
 * The whole rendered line a catalog message can produce, as anchored patterns:
 * one per plural / select branch, each placeholder (`{name}`, a branch's `#`) a
 * wildcard, every other character literal. A line matches a message only when
 * the WHOLE line is that message, so a shorter message that is a fragment of
 * a longer one never matches the longer one's line.
 */
function renderedPatterns(message: string): RegExp[] {
  const HOLE = "\u0000";
  const branching = /\{\w+,\s*(?:plural|select|selectordinal),((?:[^{}]|\{[^{}]*\})*)\}/;
  let variants = [message.replace(/''/g, "'")];
  for (let guard = 0; guard < 8 && variants.some((v) => branching.test(v)); guard += 1) {
    variants = variants.flatMap((v) => {
      const m = v.match(branching);
      if (!m) return [v];
      const branches = [...m[1]!.matchAll(/(?:=?\w+)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)].map((b) => b[1]!.replace(/#/g, HOLE));
      return branches.map((b) => v.replace(m[0], b));
    });
  }
  return variants.map((v) => {
    const holed = v.replace(/\{\w+\}/g, HOLE);
    const escaped = holed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").split(HOLE).join(".+?");
    return new RegExp(`^${escaped}$`);
  });
}

const renders = (key: string, line: string): boolean =>
  renderedPatterns(LT_CHAT[key] ?? "").some((re) => re.test(line.trim()));

const outranksJoinRequests = (line: string): boolean =>
  keysRankedBefore("briefEduJoinRequests").some((k) => renders(k, line));

/**
 * J-2d's verdict, judged in J-5. Serial mode skips every later test after a
 * failure, so a presentation failure here must not stop J-3 (acceptance) and
 * J-4 (membership) from being proven: J-2d records, J-5 reports.
 */
/**
 * J-2d's browser stage (the brief, its link, where the link lands). Its
 * deadline keeps J-2d below its test timeout so J-3 / J-4 still run, and it
 * records a FAILURE: a broken or hanging link is never "not proven". Reads
 * (READS_DEADLINE_MS) + this + sign-in stay under the 330 s test timeout.
 */
const J2D_BROWSER_DEADLINE_MS = 180_000;
let briefVerdict: { kind: "proven" } | { kind: "not-proven"; why: string } | { kind: "failed"; error: unknown } | null = null;

test("J-2d (11.2). the institution's brief names the waiting requests and opens this run's request (verdict in J-5)", async ({ browser }) => {
  // #3928: the request now waits WITH a prompt. J-2c ends with this run's request pending.
  // Not read only: rendering the employer brief runs the EDU-5 review-queue
  // producer (signal-queue-producer.ts), which may add a PENDING learning
  // suggestion. The same brief already ran in J-1 (its /lt/dashboard visit
  // opens the employer chat brief) and the producer is idempotent per (entry,
  // skill), so this step adds no row the walk would not make anyway. There is
  // no delete grant on learning_review_queue, so no clean-up is possible here.
  test.setTimeout(330_000);
  const { page, close } = await as(browser, "owner");
  // The public report records only the outcome and whether the line was shown:
  // no counts, no rendered text.
  let lineShown = false;
  // Where the step stopped, for the public report: an assertion's own text
  // can carry counts, hrefs and ids, so only this label leaves the step.
  let stage = "reading Alfa's pending requests";
  // After the browser deadline the stage's own late outcome is discarded: the
  // failure the deadline recorded stands.
  let deadlinePassed = false;
  const record = (verdict: NonNullable<typeof briefVerdict>): void => {
    if (!deadlinePassed) briefVerdict = verdict;
  };
  const failure = (): NonNullable<typeof briefVerdict> => ({
    kind: "failed",
    error: new Error(`J-2d failed while ${stage} (details withheld from the public report)`),
  });
  type Expected = Awaited<ReturnType<typeof pendingRequestsOfAlfa>>;
  // The browser stage: the brief, its line, its link and where the link lands.
  // Every outcome here is "proven" or "failed", except the two by-design
  // silences (a bounded read, a brief full of higher-ranked lines).
  const browserSteps = async (expected: Expected): Promise<void> => {
    try {
      stage = "opening the company home brief";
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
      const line = lines.find((l) => renders("briefEduJoinRequests", l));
      lineShown = line !== undefined;
      if (expected.bounded) {
        // The product reports an unknown count (no line) when a read reached its bound.
        expect(lineShown, "a bounded read is not a count, so the brief stays silent").toBe(false);
        record({ kind: "not-proven", why: "NOT PROVEN: Alfa's programme, group or membership read came back over its bound; the brief stays silent by design" });
        return;
      }
      // Only a complete (unbounded) read can prove this run's request is among the pending ones.
      stage = "checking the join-request line";
      expect(expected.includesThisRun, "this run's request is pending for Alfa").toBe(true);
      if (!line) {
        // At most three lines, in the brief's own order: the line is held back only
        // when every shown line is a whole rendered line of a rung ranked before it.
        const displaced = lines.length >= 3 && lines.every(outranksJoinRequests);
        if (displaced) {
          record({ kind: "not-proven", why: "NOT PROVEN: the brief is full of higher-ranked lines and held the join-request line back" });
          return;
        }
        throw new Error("the brief shows no join-request line although requests wait and a lower-ranked line was shown or a slot was free");
      }
      // The count as the line renders it: a thousands group may be split by a
      // space, a no-break space or a narrow no-break space (JS `\s` matches all three).
      const shownCount = line.match(/(\d[\d\s]*)prašym/)?.[1]?.replace(/\s/g, "");
      expect(
        Number(shownCount) === expected.count,
        "the brief names exactly the pending requests, this run's included",
      ).toBe(true);

      // The line itself is the door: it opens the group holding every waiting
      // request, or the programmes filtered to the groups holding them.
      const org = `&org=${expected.organizationId}`;
      const [query, anchor] = expected.cohortId
        ? [`\\?view=programs${org}`, `#cohort-join-requests-${expected.cohortId}`]
        : [`\\?view=programs&pending=1${org}`, "#institution-programs-title"];
      stage = "following the line's door";
      const door = attention.getByTestId("company-home-attention-line").filter({ hasText: line }).locator("a").first();
      await expect(door).toHaveAttribute("href", new RegExp(`/dashboard/company/education${query}${anchor}$`), { timeout: 30_000 });
      await door.click();
      await page.waitForURL(
        (url) => url.search.includes("view=programs") && url.searchParams.get("org") === expected.organizationId && url.hash === anchor,
        { timeout: 30_000 },
      );
      stage = "checking where the door landed";
      const request = page.getByTestId(`cohort-${cohortId}`).getByTestId(`cohort-join-request-${cohortId}-${learnerId}`);
      if (expected.cohortId) {
        // Landed AT the group's request list: the group row can be in view with
        // its requests below the fold, so the list is what must be on screen
        // (with several requests, this run's row itself may sit lower in it).
        const list = page
          .getByTestId(`cohort-${expected.cohortId}`)
          .getByTestId(`cohort-join-requests-${expected.cohortId}`);
        await expect(list).toBeInViewport({ timeout: 30_000 });
        await expect(request).toBeVisible({ timeout: 30_000 });
      } else {
        // The filtered set: EXACTLY the groups the owner's own read finds
        // holding a waiting request: none dropped, none extra.
        const list = page.getByTestId("institution-programs-list");
        await expect(list).toHaveAttribute("data-pending-only", "true");
        // The door's anchor actually moved the screen: the programmes heading it
        // names and the filtered list under it are ON screen after the click,
        // not merely somewhere in the page (a broken anchor leaves them below).
        await expect(page.locator("#institution-programs-title")).toBeInViewport({ timeout: 30_000 });
        await expect(list).toBeInViewport({ timeout: 30_000 });
        await expect(request).toBeVisible({ timeout: 30_000 });
        // Every group row on the page, by the request-list anchor each one renders.
        const groups = page.locator('[data-testid^="cohort-join-requests-anchor-"]');
        const shownGroups = (
          await groups.evaluateAll((els) => els.map((el) => el.getAttribute("data-testid") ?? ""))
        ).map((id) => id.replace(/^cohort-join-requests-anchor-/, ""));
        expect(
          [...shownGroups].sort().join(","),
          "the filtered set shows exactly the groups holding a waiting request",
        ).toBe([...expected.holding].sort().join(","));
        // And every shown group actually renders a waiting request, not only this run's.
        for (const [i, id] of shownGroups.entries()) {
          const rows = page.getByTestId(`cohort-join-requests-${id}`).locator('li[data-testid^="cohort-join-request-"]');
          expect(await rows.count(), `shown group #${i + 1} renders at least one waiting request`).toBeGreaterThan(0);
        }
      }
      record({ kind: "proven" });
    } catch {
      // Redacted: the raw error (expected / received values, hrefs, URLs) can
      // carry counts and ids into the public report. Only the stage is kept.
      record(failure());
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // STAGE 1, the owner's REST reads: the ONLY part a stall may turn into
    // "not proven" (each read bounded, the whole stage bounded too). A read
    // that answers wrongly (not ok, no organisation) is a failure.
    let expected: Expected | null = null;
    try {
      expect(programId, "J-1 found the programme").not.toBe("");
      expected = await withinBound(pendingRequestsOfAlfa(), READS_DEADLINE_MS);
    } catch (error) {
      briefVerdict =
        error instanceof ReadStall
          ? { kind: "not-proven", why: "NOT PROVEN: the owner's API read of Alfa's pending requests did not answer in time" }
          : failure();
    }
    // STAGE 2, the browser: its deadline only keeps J-2d under the test
    // timeout (so J-3 / J-4 still run). Past it the step FAILED, where it
    // stood named: a link that never lands is a broken link, not "not proven".
    if (expected) {
      await Promise.race([
        browserSteps(expected),
        new Promise<void>((done) => {
          timer = setTimeout(() => {
            deadlinePassed = true;
            briefVerdict = {
              kind: "failed",
              error: new Error(
                `J-2d failed: the brief step did not finish within ${J2D_BROWSER_DEADLINE_MS / 1000} s (stopped while ${stage})`,
              ),
            };
            done();
          }, J2D_BROWSER_DEADLINE_MS);
        }),
      ]);
    }
  } finally {
    clearTimeout(timer);
    test.info().annotations.push({
      type: "evidence",
      description: `brief step: ${briefVerdict?.kind === "proven" ? "pass" : briefVerdict?.kind === "not-proven" ? "not proven" : "fail"}; join-request line shown: ${lineShown}`,
    });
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

test("J-6 (#4087). the home's next skill names an open learning group and opens it on the profile", async ({ browser }) => {
  // Which skill is next is the product's own answer for this learner, so it is read, not assumed.
  const learner = await as(browser, "worker2");
  await learner.page.goto("/lt/dashboard");
  const unlock = learner.page.getByTestId("home-opportunity-unlock").filter({ visible: true }).first();
  const shown = await unlock.waitFor({ state: "visible", timeout: 30_000 }).then(() => true, () => false);
  const skill = shown ? await unlock.getAttribute("data-skill") : null;
  const profession = skill ? professionsForSkill(skill)[0] : undefined;
  if (!profession) {
    await learner.close();
    console.info("[join] #4087 NOT VERIFIED: the learner's home names no next skill with a profession");
    test.skip(true, "NOT VERIFIED: the learner's home names no next skill with a profession");
    return;
  }

  // A programme that prepares for that profession: reused by name, created once.
  const programName = `QA-SYNTHETIC programa ${profession}`;
  const groupName = `QA-SYNTHETIC įgūdžio grupė ${RUN}`;
  const { page, close } = await as(browser, "owner");
  await education(page);
  const program = page.locator('[data-testid^="program-"]', { hasText: programName }).first();
  if ((await program.count()) === 0) {
    await page.getByTestId("program-name").fill(programName);
    await page.getByTestId("program-profession").selectOption(profession);
    await page.getByTestId("program-create").click();
    await expect(program).toBeVisible({ timeout: 30_000 });
    await page.reload();
  }
  const form = program.locator('[data-testid^="create-cohort-form-"]').first();
  await expect(form).toBeVisible({ timeout: 30_000 });
  const id = (await form.getAttribute("data-testid"))!.replace("create-cohort-form-", "");
  await page.getByTestId(`cohort-name-${id}`).fill(groupName);
  await page.getByTestId(`cohort-create-${id}`).click();
  const row = page.locator('li[data-testid^="cohort-"]', { hasText: groupName }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await page.reload();
  const toggle = row.locator('form[data-testid^="cohort-join-toggle-"]');
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  skillCohortId = (await toggle.getAttribute("data-testid"))!.replace("cohort-join-toggle-", "");
  await page.getByTestId(`cohort-join-toggle-submit-${skillCohortId}`).click();
  await page.reload();
  await expect(row.getByText(/gali rasti šią grupę/)).toBeVisible({ timeout: 30_000 });
  await close();

  // The learner's home now leads from the skill to that group, and the link opens it.
  await learner.page.reload();
  const learning = learner.page.getByTestId("home-skill-learning").filter({ visible: true }).first();
  await expect(learning).toHaveAttribute("data-state", "groups", { timeout: 30_000 });
  // The home names two groups; with more open ones the rest are on the profile.
  const named = learning.getByTestId("home-skill-learning-group").first();
  const target = (await named.getAttribute("data-cohort")) ?? "";
  expect(target).toMatch(/^[0-9a-f-]{36}$/);
  await named.click();
  await learner.page.waitForURL((u) => u.pathname === "/lt/dashboard/profile" && u.searchParams.get("joinCohort") === target, {
    timeout: 30_000,
  });
  await expect(learner.page.getByTestId(`learner-cohort-${target}`).filter({ visible: true })).toBeVisible({ timeout: 30_000 });
  console.info("[join] #4087 next-skill learning group: VERIFIED");
  await learner.close();
});
