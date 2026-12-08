import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { bearerOf, qaApi } from "./prod-qa-api";
import { test, expect, type Browser, type Page } from "./prod-walk";

import { answerNoProjectIfAsked, chooseWorkContextIfAsked } from "./worklog-context";

/**
 * PRODUCTION WORK → CONFIRMATION → LIVING CV — owner programme 2026-10-12:
 * a worker records real work, the employer confirms it, and the worker sees
 * the confirmation and their Living CV reflect it.
 *
 * EVID-2 (owner clarification 2026-11-02): the worker's own record is a lawful
 * declaration and reads as declared, not employer-confirmed; the worker can
 * never write themselves in as the confirmer; a different authorised manager
 * confirms; and the confirmation raises trust without adding hours (one
 * ledger, every hour once).
 *
 * Runs only in `.github/workflows/prod-qa-walk.yml` (spec=journal-confirm)
 * with the synthetic cast: the worker is QA-SYNTHETIC Vytas (employee of
 * QA-SYNTHETIC Alfa, journal review on), the employer is Alfa's owner.
 * The entry text carries the run id, so the walk finds exactly its own entry.
 *
 * 2b (11.9, human-in-loop learning review, owner decision #28: contextual
 * navigation only). NO DECISION IS WRITTEN. The owner's opening brief in Alfa
 * offers the door to /dashboard/learning ONLY while a pending suggestion
 * exists; the walk follows that door and reads the queue. It never approves or
 * rejects (that would consume the suggestion). Not strictly read-only:
 * as on every owner visit, the product's own housekeeping runs under the
 * owner's rights. The dashboard visit runs the suggestion producer, and the
 * learning page closes PENDING suggestions whose journal entry was already
 * superseded or deleted (close_stale_learning_review_items, limited to
 * organizations the caller manages: the synthetic cast's QA-SYNTHETIC
 * organizations). With no pending suggestion the step is unproven; a pending
 * suggestion without a door FAILS when the brief has room (fewer than three
 * lines) or shows any line ranked below the learning line, and is unproven
 * only when a full brief of three lines, ALL ranked above it, held it back.
 * Reaching the seeded row is PROVEN only when its context link targets the
 * suggestion's own journal entry (`/dashboard/inbox#inbox-entry-<entry>`) and
 * following it shows that entry in the review inbox; a plain inbox link is
 * reported as not provable, a link to another entry FAILS. 2b only records its
 * verdict; 3b reports it after step 3, so a brief failure never skips the
 * Living CV confirmation.
 *
 * ── 0 (11.9 SEED) — done BY THIS WALK, idempotent, through the product's doors
 *
 * One pending suggestion in Alfa, made as a person makes it:
 *   1. The walk first reads, with the owner's own token, whether a PENDING
 *      `confirm_skill` suggestion about the QA worker already waits. If one
 *      does, nothing is written (the seed is in place from an earlier run).
 *   2. Otherwise the QA worker (Vytas) records ONE short QA-SYNTHETIC entry in
 *      Alfa (journal review is on there) and accepts ONE recognised skill the
 *      recogniser offers on it (worklog-candidate-confirm). That acceptance is
 *      the worker's signal; it counts in the worker's own Living CV only.
 *   3. The owner's next /lt/dashboard visit (step 2 and 2b) runs the one
 *      producer, which turns the signal into a PENDING `confirm_skill`
 *      suggestion under the owner's own rights
 *      (lib/learning/signal-queue-producer.ts).
 * When the recogniser offers no skill to accept (for example the worker already
 * holds it), the seed step is SKIPPED with that reason and 2b reports whatever
 * the queue holds; it never passes on an unseeded queue. The seed runs BEFORE
 * step 1, so step 3's "hours unchanged" compares figures read after it.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
// AB5h is a reference code, never five extra hours. Keep the real journal/CV path.
const ENTRY = `QA-SYNTHETIC ${RUN} AB5h: šiandien 6 valandas mūrijau blokelių sieną objekte`;
const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED = process.env.PROD_QA_WALK === "1" && ["worker", "owner"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 180_000, retries: 0 });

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

/** The worker's own figures: Living CV confirmed entries, and the journal's hours/entries in work-in-numbers. */
async function figures(page: Page): Promise<{ confirmedEntries: number; journalHours: number; journalEntries: number }> {
  await page.goto("/lt/cv");
  await expect(page.getByTestId("cv-skills").filter({ visible: true })).toBeVisible({ timeout: 30_000 });
  // Shown only when it exists - absent means no confirmed entry, never an unknown.
  const confirmed = page.getByTestId("cv-confirmed-work").filter({ visible: true });
  const confirmedEntries = (await confirmed.count()) ? Number(await confirmed.getAttribute("data-entries")) : 0;
  await page.goto("/lt/dashboard/work-in-numbers");
  const journal = page.getByTestId("wi-experience-journal").filter({ visible: true });
  await expect(journal).toBeVisible({ timeout: 30_000 });
  return {
    confirmedEntries,
    journalHours: Number(await journal.getAttribute("data-hours")),
    journalEntries: Number(await journal.getAttribute("data-entries")),
  };
}

let entryId = "";
let declared: Awaited<ReturnType<typeof figures>> | null = null;

/** The QA worker's own `workers.id`, read with the worker's own token. */
async function ownWorkerId(): Promise<string> {
  const token = bearerOf("worker");
  const sub = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8")).sub as string;
  const res = await qaApi(`/rest/v1/workers?select=id&profile_id=eq.${encodeURIComponent(sub)}`, token);
  expect(res.status, "the worker's own row answered").toBe(200);
  const rows = (await res.json()) as { id: string }[];
  expect(rows.length, "exactly one own worker row").toBe(1);
  return rows[0]!.id;
}

/** PENDING `confirm_skill` suggestions about the QA worker, as the owner may read them. */
async function pendingSuggestionsAbout(workerId: string): Promise<{ id: string; journal_entry_id: string | null }[]> {
  const res = await qaApi(
    `/rest/v1/learning_review_queue?select=id,journal_entry_id&status=eq.pending&suggestion_kind=eq.confirm_skill&subject_worker_id=eq.${workerId}&limit=50`,
    bearerOf("owner"),
  );
  expect(res.status, "the owner's learning queue answered").toBe(200);
  return (await res.json()) as { id: string; journal_entry_id: string | null }[];
}

// The seed's own marker: the run id spelled in letters, so step 1's lookup by
// the run id (digits) can never pick the seed entry instead of its own.
const RUN_WORD = RUN.replace(/\d/g, (d) => "abcdefghij"[Number(d)]!);
const SEED = `QA-SYNTHETIC mokymosi sėkla ${RUN_WORD}: testavau aplikaciją, radau klaidas, 2 val.`;

test("0 (11.9 seed). one pending learning suggestion in Alfa: kept when present, else the worker accepts one recognised skill", async ({ browser }) => {
  const workerId = await ownWorkerId();
  const present = await pendingSuggestionsAbout(workerId);
  if (present.length > 0) {
    test.info().annotations.push({ type: "evidence", description: `11.9 seed already present: ${present.length} pending suggestion(s); nothing written` });
    return;
  }
  const { page, close } = await as(browser, "worker");
  try {
    await page.goto("/lt/dashboard/journal");
    const main = page.getByRole("main"); // hidden streaming holder, see step 1
    await main.getByTestId("journal-quick-record-text").fill(SEED);
    await main.getByTestId("journal-quick-record-understand").click();
    await expect(main.getByTestId("worklog-flow")).toBeVisible({ timeout: 30_000 });
    await chooseWorkContextIfAsked(page, /QA-SYNTHETIC Alfa/);
    await answerNoProjectIfAsked(page);
    await main.getByTestId("worklog-save").click();
    await main.getByTestId("worklog-confirm").click();
    const done = main.getByTestId("worklog-done");
    const failed = main.getByTestId("worklog-error").or(main.getByTestId("worklog-blocked"));
    await expect(done.or(failed)).toBeVisible({ timeout: 30_000 });
    if (!(await done.isVisible())) throw new Error(`the seed entry was not saved: ${await failed.innerText()}`);
    // The recogniser's offers on THIS entry; only a decidable one has a confirm control.
    const offers = main
      .getByTestId("worklog-pending-candidate")
      .filter({ has: page.getByTestId("worklog-candidate-confirm") });
    const offered = await offers
      .first()
      .waitFor({ state: "visible", timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    if (!offered) {
      test.skip(true, "11.9 seed NOT MADE: the recogniser offered no skill to accept on the seed entry (2b reports what the queue holds)");
      return;
    }
    const preferred = main.locator('[data-testid="worklog-pending-candidate"][data-candidate-slug="qa-testing"]');
    const offer = (await preferred.count()) > 0 ? preferred.first() : offers.first();
    const slug = (await offer.getAttribute("data-candidate-slug")) ?? "?";
    await offer.getByTestId("worklog-candidate-confirm").click();
    await expect(offer.getByTestId("worklog-candidate-confirmed"), "the worker's acceptance is stored").toBeVisible({ timeout: 30_000 });
    test.info().annotations.push({ type: "evidence", description: `11.9 seed made: the worker accepted the recognised skill ${slug}` });
  } finally {
    await close();
  }
});

test("1. the worker records the day's work in the journal", async ({ browser }) => {
  const { page, close } = await as(browser, "worker");
  await page.goto("/lt/dashboard/journal");
  // Scoped to <main>: dashboard pages stream through a hidden `<div id="S:n">`
  // holder outside <main>; in a never-painting headless tab it can sit beside
  // the rendered copy, and a bare testid then fails strict mode or counts twice
  // (journal-confirm 40080278940 step 3; calendar-journal-history.spec.ts).
  const main = page.getByRole("main");
  await main.getByTestId("journal-quick-record-text").fill(ENTRY);
  await main.getByTestId("journal-quick-record-understand").click();
  await expect(main.getByTestId("worklog-flow")).toBeVisible({ timeout: 30_000 });
  await chooseWorkContextIfAsked(page, /QA-SYNTHETIC Alfa/);
  await answerNoProjectIfAsked(page);
  // The first press opens the review and writes nothing, so it says "Toliau";
  // "Išsaugoti" is said once, on the confirm press (activation audit fix #5).
  await expect(main.getByTestId("worklog-save")).toHaveText(/Toliau/);
  await main.getByTestId("worklog-save").click();
  await expect(main.getByTestId("worklog-confirm")).toHaveText(/Išsaugoti/);
  await main.getByTestId("worklog-confirm").click();
  const done = main.getByTestId("worklog-done");
  const failed = main.getByTestId("worklog-error").or(main.getByTestId("worklog-blocked"));
  await expect(done.or(failed)).toBeVisible({ timeout: 30_000 });
  if (!(await done.isVisible())) throw new Error(`the entry was not saved: ${await failed.innerText()}`);
  // The confirmation says where the entry now counts — the Living CV, as
  // recorded (not confirmed) work — links there, and asks back calmly.
  await expect(done.getByTestId("worklog-living-cv-note")).toContainText("nepatvirtint");
  await expect(done.getByTestId("worklog-living-cv-link")).toHaveAttribute("href", /\/lt\/cv$/);
  await expect(done.getByTestId("worklog-come-back")).toBeVisible();
  await page.goto("/lt/dashboard/journal");
  const card = main.locator('[data-testid^="journal-entry-card-"]', { hasText: RUN }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  entryId = (await card.getAttribute("data-testid"))!.replace("journal-entry-card-", "");
  await expect(main.getByTestId(`journal-entry-duration-${entryId}`), "the saved duration excludes the reference code").toHaveText(/^6\s+val\.$/);
  // The worker's own declaration is recorded, and nobody has confirmed it.
  await expect(main.getByTestId(`journal-entry-status-${entryId}`).locator('li[data-step="approved"]')).toHaveCount(0);
  declared = await figures(page);
  expect(declared.journalEntries).toBeGreaterThan(0);
  await close();
});

/** A refusal: a non-2xx answer, or one of the review doors' own refusal statuses. */
async function refused(res: Response): Promise<string> {
  const body = (await res.text()).trim();
  if (!res.ok) return `http ${res.status}`;
  const status = body.replace(/^"|"$/g, "");
  expect(status, "the worker was accepted as the confirmer of their own entry").toMatch(
    /^(not_authorized|self_review_not_allowed|review_authority_not_established|no_reviewer_engagement)$/,
  );
  return status;
}

test("1b. the worker cannot write themselves in as the confirmer (EVID-2)", async () => {
  // Declaring one's own work is lawful (step 1); presenting oneself as the
  // independent confirmer is not. Step 2 then shows nothing was written: the
  // entry is still waiting in the employer's queue.
  expect(entryId).not.toBe("");
  const token = bearerOf("worker");
  await refused(
    await qaApi("/rest/v1/rpc/review_journal_entry", token, {
      method: "POST",
      body: { p_entry_id: entryId, p_decision: "approved", p_note: null },
    }),
  );
  await refused(
    await qaApi("/rest/v1/rpc/confirm_entry_and_verify_skills", token, {
      method: "POST",
      body: { p_entry_id: entryId, p_skill_ids: [randomUUID()], p_note: null },
    }),
  );
  const direct = await qaApi("/rest/v1/journal_entry_confirmations", token, {
    method: "POST",
    body: {
      entry_id: entryId,
      confirmer_id: JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")).sub,
      confirmation_scope: { action: "confirm", decision: "approved" },
    },
  });
  expect(direct.ok, "the worker was accepted as the confirmer of their own entry").toBe(false);
});

test("1c. voice is offered in the journal and the chat alike, or in neither (COM-8, read-only)", async ({ browser }) => {
  // Voice is an input door, never a feature of its own: when the
  // transcription service is configured, the journal's voice page offers the
  // recorder AND the chat composer shows the microphone; when it is not, both
  // say so honestly (the journal names the state, the chat shows no
  // microphone). One door must never claim what the other denies. Nothing is
  // recorded or written here.
  const { page, close } = await as(browser, "worker");
  await page.goto("/lt/dashboard/journal/voice");
  expect(new URL(page.url()).pathname, "the worker was sent away from the voice journal").toBe("/lt/dashboard/journal/voice");
  const recorder = page.getByTestId("voice-recorder").filter({ visible: true });
  const unavailable = page.getByTestId("voice-unavailable").filter({ visible: true });
  await expect(recorder.or(unavailable).first()).toBeVisible({ timeout: 30_000 });
  const journalOffers = await recorder.isVisible();

  await page.goto("/lt/dashboard");
  await expect(page.getByTestId("composer-input").filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
  // The composer asks the server once after mount; give it time to answer.
  const mic = page.getByTestId("composer-voice").filter({ visible: true }).first();
  const chatOffers = await mic.waitFor({ state: "visible", timeout: 15_000 }).then(() => true).catch(() => false);

  test.info().annotations.push({ type: "evidence", description: `voice offered: journal=${journalOffers} chat=${chatOffers}` });
  expect(chatOffers, "the journal and the chat disagree on whether voice is available").toBe(journalOffers);
  await close();
});

test("2. the employer finds it in the review queue and approves it", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  await page.goto("/lt/dashboard");
  await workspace(page, "QA-SYNTHETIC Alfa");
  await page.goto("/lt/dashboard/inbox");
  const main = page.getByRole("main"); // hidden streaming holder, see step 1
  const item = main.getByTestId(`inbox-entry-${entryId}`);
  await expect(item).toBeVisible({ timeout: 30_000 });
  await expect(item).toContainText(RUN);
  await main.getByTestId(`journal-approve-entry-${entryId}`).click();
  // A decided entry leaves the queue (the page refreshes after the stored
  // decision); poll with reloads until it is gone. Each reload is bounded and
  // a reload that does not finish reads as "not loaded", never as "still
  // listed": run 41467005959 stored the decision at once, but the host froze
  // the server ~41 s (ops_runtime_samples eld_max 40950 ms, swap exhausted),
  // so the first unbounded reload alone outlived the whole 45 s window.
  let lastReading = "no reload finished";
  const leftQueue = expect
    .poll(
      async () => {
        try {
          await page.goto("/lt/dashboard/inbox", { timeout: 20_000 });
        } catch {
          lastReading = "a reload did not finish within 20 s (server stall, not a stale queue)";
          return -1;
        }
        const listed = await main.getByTestId(`inbox-entry-${entryId}`).count();
        lastReading = listed ? "the decided entry is still listed" : "gone";
        return listed;
      },
      { timeout: 90_000, intervals: [3_000] },
    )
    .toBe(0);
  await leftQueue.catch((e: unknown) => {
    throw new Error(`the approved entry did not leave the inbox; last reading: ${lastReading}\n${String(e)}`);
  });
  await close();
});

/**
 * The brief's own priority order (lib/conversation/opening-brief.ts,
 * loadEmployerOpeningBrief): the message keys pushed BEFORE the learning
 * review line. At most three lines are shown, so only lines of these keys
 * may hold it back from a full brief (the #3929 J-2d rule).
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
    .map((text) => text.split(/#|\{[^{}]*\}/).map((f) => f.trim()).sort((x, y) => y.length - x.length)[0] ?? "")
    .filter((f) => f.length >= 8);
}

const outranksLearningReview = (line: string): boolean =>
  keysRankedBefore("briefEmployerLearningReview").some((k) => fixedFragments(LT_CHAT[k] ?? "").some((f) => line.includes(f)));

/**
 * 2b's verdict, judged in 3b. Serial mode skips every later test after a
 * failure, so a brief-presentation failure here must not stop step 3 (the
 * worker's confirmation on the Living CV) from being proven: 2b records,
 * 3b reports.
 */
let learningVerdict: { kind: "proven" } | { kind: "not-proven"; why: string } | { kind: "failed"; error: unknown } | null =
  null;

test("2b (11.9). a pending learning suggestion is reached from the owner's brief and read, not decided (verdict in 3b)", async ({ browser }) => {
  const { page, close } = await as(browser, "owner");
  try {
    await page.goto("/lt/dashboard");
    await workspace(page, "QA-SYNTHETIC Alfa");
    await page.goto("/lt/dashboard");
    const door = page.getByTestId("chat-chip-link:/dashboard/learning").filter({ visible: true }).first();
    const offered = await door
      .waitFor({ state: "visible", timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    test.info().annotations.push({ type: "evidence", description: `learning review door offered: ${offered}` });
    if (!offered) {
      // Absence or timeout? The brief offers the door when the owner can see a
      // pending suggestion (the same RLS read, no organization filter). Read
      // that with the owner's own token.
      const res = await qaApi("/rest/v1/learning_review_queue?select=id&status=eq.pending&limit=1", bearerOf("owner"));
      expect(res.status, "learning queue answered").toBe(200);
      const pendingSeen = ((await res.json()) as unknown[]).length;
      if (pendingSeen === 0) {
        learningVerdict = {
          kind: "not-proven",
          why: "11.9 NOT PROVEN by this run: no pending learning suggestion in Alfa (see 2b SEEDING in the header)",
        };
        return;
      }
      // A suggestion waits and no door: the brief shows at most three lines in
      // its own order, so the line may be held back by a FULL brief. The company
      // home renders the same employer brief as deterministic lines.
      await page.goto("/lt/dashboard/company");
      const attention = page.locator('[data-testid="company-home-attention"]:visible').first();
      await expect(attention).toBeVisible({ timeout: 60_000 });
      await expect(
        attention
          .locator(
            '[data-testid="company-home-attention-line"], [data-testid="company-home-attention-none"], [data-testid="company-home-attention-unavailable"]',
          )
          .first(),
      ).toBeVisible({ timeout: 45_000 });
      await expect(attention.getByTestId("company-home-attention-unavailable"), "the brief read failed").toHaveCount(0);
      const lines = await attention.getByTestId("company-home-attention-line").allInnerTexts();
      const above = lines.filter(outranksLearningReview);
      test.info().annotations.push({
        type: "evidence",
        description: `brief lines: ${lines.length}, ranked before the learning line: ${above.length}`,
      });
      // The #3929 rule: held back only by a FULL brief (three lines) whose
      // lines ALL outrank the learning line. Any line ranked below it would
      // have been displaced by the learning line, so that is a failure.
      if (lines.length < 3) {
        throw new Error(`a pending learning suggestion exists, the brief has room (${lines.length} line(s)) and offered no door`);
      }
      if (above.length < lines.length) {
        throw new Error(
          `a pending learning suggestion exists and ${lines.length - above.length} of the ${lines.length} brief lines rank below it, yet no door`,
        );
      }
      learningVerdict = {
        kind: "not-proven",
        why: `11.9 NOT PROVEN by this run: the brief is full (${lines.length} lines, ${above.length} ranked before the learning line) and held the door back`,
      };
      return;
    }
    // Read BEFORE the door is followed. The SEEDED suggestion, not whichever
    // row comes first: the pending `confirm_skill` items about the QA worker
    // (Vytas), by id, read with the owner's own token; the row is the one
    // whose decision controls carry that id (`learning-item-actions-<id>`).
    const seeded = await pendingSuggestionsAbout(await ownWorkerId());
    const seededIds = seeded.map((r) => r.id);
    await door.click();
    await expect(page).toHaveURL(/\/lt\/dashboard\/learning(?:[?#].*)?$/, { timeout: 30_000 });
    const main = page.getByRole("main"); // hidden streaming holder, see step 1
    await expect(main.getByTestId("learning-page")).toBeVisible({ timeout: 30_000 });
    // Only a PENDING row counts: the queue also lists decided history. A
    // pending, actionable row is the one carrying its decision controls.
    const rows = main
      .getByTestId("learning-review-row")
      .filter({ has: page.locator('[data-testid^="learning-item-actions-"]') });
    // The page closes PENDING suggestions whose entry was superseded or
    // deleted on arrival (close_stale_learning_review_items), so the door's
    // suggestion may be gone by the time the queue renders: not proven,
    // never a failure of the door.
    const reached = await rows
      .first()
      .waitFor({ state: "visible", timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    if (!reached) {
      // Closed on arrival, or a regression that removed every decision
      // control? The seeded suggestions' status, by the owner's own read: one
      // still PENDING with no actionable row on the queue is a FAILURE; only
      // when every one was closed (stale) is the step not proven.
      if (seededIds.length > 0) {
        const after = await qaApi(
          `/rest/v1/learning_review_queue?select=id&status=eq.pending&id=in.(${seededIds.join(",")})`,
          bearerOf("owner"),
        );
        expect(after.status, "the seeded suggestions' status answered").toBe(200);
        const stillPending = ((await after.json()) as unknown[]).length;
        if (stillPending > 0) {
          throw new Error("the seeded learning suggestion is still pending, yet the queue shows no row with its decision controls");
        }
      }
      learningVerdict = {
        kind: "not-proven",
        why: "11.9 NOT PROVEN by this run: the door led to the queue, but no pending row was left (a stale suggestion is closed on arrival)",
      };
      return;
    }
    const n = await rows.count();
    test.info().annotations.push({ type: "evidence", description: `pending learning review rows: ${n}` });
    if (seededIds.length === 0) {
      learningVerdict = {
        kind: "not-proven",
        why: "11.9 NOT PROVEN by this run: the door led to pending rows, but none is the seeded confirm_skill suggestion about the QA worker (see step 0, 11.9 SEED)",
      };
      return;
    }
    const seededRow = rows.filter({
      has: page.locator(seededIds.map((id) => `[data-testid="learning-item-actions-${id}"]`).join(", ")),
    });
    await expect(seededRow.first(), "the seeded pending suggestion is listed with its decision controls").toBeVisible({
      timeout: 30_000,
    });
    // The row says WHAT is suggested and ABOUT WHAT, and links the journal
    // context before any decision (never a blind approve).
    const first = seededRow.first();
    await expect(first.getByTestId("learning-item-kind")).not.toHaveText("");
    await expect(first.getByTestId("learning-item-subject")).not.toHaveText("");
    // The context link must lead to the review context. The row's own
    // suggestion (by the id its decision controls carry) names its journal
    // entry; an entry-specific link must target exactly that entry, and the
    // review inbox it opens must show it. A plain inbox link cannot be matched
    // to an entry: reported as not provable, never as proven.
    const context = first.getByTestId("learning-review-context-link");
    await expect(context).toHaveAttribute("href", /\/dashboard\/inbox(?:[/?#].*)?$/);
    const href = (await context.getAttribute("href")) ?? "";
    if (/\/dashboard\/inbox$/.test(href)) {
      learningVerdict = {
        kind: "not-proven",
        why: "11.9 entry targeting not provable: door, pending row and its kind/subject reached, but the row links the plain /dashboard/inbox (no entry id)",
      };
      return;
    }
    const itemId = ((await first.locator('[data-testid^="learning-item-actions-"]').first().getAttribute("data-testid")) ?? "").replace(
      "learning-item-actions-",
      "",
    );
    const suggestionEntry = seeded.find((r) => r.id === itemId)?.journal_entry_id ?? "";
    expect(suggestionEntry, "the seeded suggestion names its journal entry").toMatch(/^[0-9a-f-]{36}$/);
    expect(href, "the context link targets the suggestion's own journal entry").toMatch(
      new RegExp(`/dashboard/inbox#inbox-entry-${suggestionEntry}$`),
    );
    await context.click();
    await expect(page).toHaveURL(new RegExp(`/lt/dashboard/inbox#inbox-entry-${suggestionEntry}$`), { timeout: 30_000 });
    await expect(
      page.getByRole("main").getByTestId(`inbox-entry-${suggestionEntry}`),
      "the review inbox shows the suggestion's own journal entry",
    ).toBeVisible({ timeout: 30_000 });
    test.info().annotations.push({ type: "evidence", description: "11.9: door → pending seeded row (kind, subject) → its own journal entry in the review inbox" });
    learningVerdict = { kind: "proven" };
  } catch (error) {
    learningVerdict = { kind: "failed", error };
  } finally {
    await close();
  }
});

test("3. the worker sees it confirmed; trust rises, the hours do not", async ({ browser }) => {
  const { page, close } = await as(browser, "worker");
  await page.goto("/lt/dashboard/journal");
  const main = page.getByRole("main"); // hidden streaming holder, see step 1
  // The decision timeline lives in the folded details of the entry card.
  await expect(main.getByTestId(`journal-entry-status-${entryId}`).locator('li[data-step="approved"]')).toHaveCount(1, {
    timeout: 20_000,
  });
  // Strict over the VISIBLE nodes (#2721): the hidden holder is never visible.
  // One more confirmed entry on the Living CV; the journal's hours and entries
  // are exactly what the declaration already counted - a confirmation never
  // adds or duplicates hours.
  expect(declared, "step 1 did not record the declared figures").not.toBeNull();
  const after = await figures(page);
  expect(after.confirmedEntries).toBe(declared!.confirmedEntries + 1);
  expect(after.journalHours).toBe(declared!.journalHours);
  expect(after.journalEntries).toBe(declared!.journalEntries);
  await expect(main.getByTestId("work-in-numbers")).toBeVisible({ timeout: 30_000 });
  await close();
});

test("3b (11.9 verdict). the learning-review step's result, reported after the Living CV confirmation was proven", async () => {
  expect(learningVerdict, "2b ran").not.toBeNull();
  if (learningVerdict?.kind === "failed") throw learningVerdict.error;
  test.skip(learningVerdict?.kind === "not-proven", learningVerdict?.kind === "not-proven" ? learningVerdict.why : "");
});
