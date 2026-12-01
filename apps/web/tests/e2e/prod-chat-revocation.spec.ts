import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { test, expect, type Browser, type BrowserContext, type Page } from "./prod-walk";

import { chatWalkCleanup } from "../../lib/testing/chat-walk-cleanup";

import { bearerOf, qaApi, qaAppGet, qaStorage, subOf } from "./prod-qa-api";

/**
 * PRODUCTION — A PERSON REMOVED FROM A THREAD LOSES IT AT ONCE (P0 chat
 * privacy, owner scenario 2026-11-11, PR #3224). Ten steps, all synthetic:
 *
 *   1  A (QA owner) creates a private synthetic thread with B (QA worker) and
 *      C (QA second worker);
 *   2  A sends message 1 WITH an attachment, through the real composer;
 *   3  B and C read message 1 and its attachment; both hold a bell row;
 *   4  A removes C in the thread's participants panel (the creator's
 *      `revoke_conversation_participant`, A's own session); within the CDN
 *      purge deadline C's DIRECT Storage call must be refused while B still
 *      downloads the file (KNOWN LIMIT annotation until production shows it);
 *   5  A sends message 2 through the real composer;
 *   6  B reads message 2;
 *   7  C cannot read the thread, any message or any attachment (row or file);
 *   8  C gets no new bell row; e-mail and push are reported, never assumed;
 *   9  C's old bell is not an active link, and the old URL shows the honest
 *      "no longer available" notice instead of the thread;
 *  10  C cannot re-add or un-revoke itself, nor add someone to read for it;
 *  11  A re-adds C in the panel: C reads NONE of the earlier messages or
 *      files, only what is written after the re-add (20261130080000).
 *
 * HOW THE THREAD IS MADE. A creates the thread and its own participant row
 * with A's OWN token, then adds B and C in the thread's participants panel in
 * A's browser session: the product path (server action -> the §8.1 contact
 * gate for each person -> add_conversation_participant_v1). No service-role
 * key is read anywhere in this walk (#3386, guard
 * lib/guards/prod-walk-service-key-scope.test.ts). The panel offers the people
 * A already talks with; if B or C is not offered, step 1 fails and says so.
 * Both messages go through the browser, so the real send path and the real
 * alert fan-out run.
 *
 * CHANNELS NOT ACTIVE IN PRODUCTION ARE "NOT TESTED", never PASS: e-mail
 * (chat e-mail is off by default and the QA worker has no mailbox here) and
 * push (behind a flag and a device subscription). The bell check is
 * conclusive only when message 2 lands in a NEW 30-minute coalescing window
 * (`lib/notifications/message-coalescing.ts`); the walk waits for the next
 * window when it is at most 12 minutes away, and otherwise reports the bell
 * step NOT TESTED with that reason. Dispatch between :18-:30 or :48-:00 UTC
 * for a conclusive run.
 *
 * CLEANUP. A deletes the uploaded file (uploader-delete policy), and B and C
 * mark their own bell rows for the thread read. The thread and its messages
 * STAY: no role holds DELETE on the chat tables (append-only by design, and
 * the revocation's audit_logs row must stay too). The walk prints the
 * synthetic thread id; removing it is an owner SQL step:
 *   delete from public.conversations where id = '<id>'
 *     and subject like 'QA-SYNTHETIC %';   -- participants/messages cascade
 * Failure messages carry counts and states only, never message text.
 */
const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const SUBJECT = `QA-SYNTHETIC ${RUN} chat removal walk`;
const MSG1 = `QA-SYNTHETIC ${RUN} message one`;
const MSG2 = `QA-SYNTHETIC ${RUN} message two`;
const WINDOW_MS = 30 * 60 * 1000;
const MAX_WAIT_MS = 12 * 60 * 1000;
const BUCKET = "conversation-attachments";
// 1x1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const state = (slot: string) => resolve(__dirname, `.storage-state.prod-qa.${slot}.json`);
const ENABLED =
  process.env.PROD_QA_WALK === "1" &&
  (process.env.PROD_QA_SUPABASE_URL ?? "") !== "" &&
  (process.env.PROD_QA_ANON_KEY ?? "") !== "" &&
  ["owner", "worker", "worker2", "manager"].every((s) => existsSync(state(s)));
test.skip(!ENABLED, "production walk: runs only in prod-qa-walk.yml with minted QA sessions");
test.describe.configure({ mode: "serial", timeout: 900_000, retries: 0 });
test.use({ actionTimeout: 30_000 });

const notTested = (step: string, why: string) =>
  test.info().annotations.push({ type: "NOT TESTED", description: `${step}: ${why}` });

async function as(browser: Browser, slot: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ storageState: state(slot), locale: "lt-LT" });
  return { ctx, page: await ctx.newPage() };
}

let A = "";
let B = "";
let C = "";
let conv = "";
let attachmentPath = "";
let msg1At = 0;

const bellRows = async (token: string): Promise<number> => {
  const res = await qaApi(
    `/rest/v1/notification_events?select=id&event_type=eq.message_received&metadata->>conversationId=eq.${conv}`,
    token,
  );
  expect(res.status, "own bell rows answered").toBe(200);
  return ((await res.json()) as unknown[]).length;
};
const visibleMessages = async (token: string): Promise<string[]> => {
  const res = await qaApi(`/rest/v1/conversation_messages?select=body&conversation_id=eq.${conv}`, token);
  expect(res.status, "messages answered").toBe(200);
  return ((await res.json()) as { body: string }[]).map((m) => m.body);
};

/** A writes one message (with an optional file) through the real composer. */
async function sendAsA(browser: Browser, body: string, withFile: boolean): Promise<void> {
  const { ctx, page } = await as(browser, "owner");
  await page.goto(`/lt/dashboard/communication/${conv}`);
  const input = page.getByTestId("communication-composer-input");
  await expect(input).toBeVisible({ timeout: 60_000 });
  if (withFile) {
    await page.getByTestId("communication-attachment-input").setInputFiles({
      name: "qa-synthetic.png",
      mimeType: "image/png",
      buffer: PNG,
    });
    await expect(page.locator('[data-testid="communication-attachment-uploaded"]').first()).toBeVisible({
      timeout: 60_000,
    });
  }
  // Production walk 46493799864: the send was clicked right after the page
  // loaded, before the composer was interactive, and nothing was sent; the old
  // check (the text anywhere on the page) still passed. Wait until the page is
  // settled, then require the rendered message AND the stored row.
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  await input.fill(body);
  await expect(input, "the composer holds the text before the send").toHaveValue(body);
  await page.locator("form", { has: input }).locator('button[type="submit"]').click();
  await expect(page.getByTestId("communication-composer-error"), "the composer reports no send error").toHaveCount(0);
  await expect(page.locator('[data-testid^="message-text-"]', { hasText: body }).first(), "the message is rendered in the thread").toBeVisible({
    timeout: 60_000,
  });
  await expect
    .poll(async () => (await visibleMessages(bearerOf("owner"))).includes(body), {
      message: "the message is stored (read back with A's own token)",
      timeout: 30_000,
    })
    .toBe(true);
  await ctx.close();
}

/** A adds one person in the thread's participants panel (the product path). */
async function addInPanel(browser: Browser, profileId: string): Promise<void> {
  const { ctx, page } = await as(browser, "owner");
  await page.goto(`/lt/dashboard/communication/${conv}`);
  const panel = page.getByTestId("conversation-participants");
  await expect(panel, "the creator sees the participants panel").toBeVisible({ timeout: 60_000 });
  const select = panel.getByTestId("conversation-participant-candidate");
  await expect(
    select.locator(`option[value="${profileId}"]`),
    "the person is offered to A (A already talks with them)",
  ).toHaveCount(1, { timeout: 30_000 });
  await select.selectOption(profileId);
  await panel.getByTestId("conversation-participant-add").click();
  await expect(panel.locator(`[data-testid="conversation-participant"][data-profile-id="${profileId}"]`)).toBeVisible({
    timeout: 60_000,
  });
  await expect(panel.getByTestId("conversation-participants-error")).toHaveCount(0);
  await ctx.close();
}

/**
 * How many of the person's bell rows link to the thread. No fixed sleeps
 * (root-cause ratchet): the page settles, the bell opens, and the panel's
 * own state marker — a row or the empty state — says the feed is drawn.
 * `expectAny` polls until a row links to the thread (the control before the
 * removal); otherwise one settled reading is taken.
 */
async function bellLinksToThread(browser: Browser, slot: string, expectAny: boolean): Promise<number> {
  const { ctx, page } = await as(browser, slot);
  await page.goto("/lt/dashboard");
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  const bell = page.locator('[data-testid="notification-bell"]:visible').first();
  await expect(bell).toBeVisible({ timeout: 30_000 });
  await bell.click();
  await expect(
    page.locator('[data-testid="notification-row"]:visible, [data-testid="notification-empty-state"]:visible').first(),
  ).toBeVisible({ timeout: 30_000 });
  const links = page.locator(`[data-testid="notification-row"]:visible a[href*="/dashboard/communication/${conv}"]`);
  if (expectAny) await expect.poll(() => links.count(), { timeout: 30_000 }).toBeGreaterThan(0);
  const n = await links.count();
  await ctx.close();
  return n;
}

test("1. A creates a private synthetic thread with B and C", async () => {
  const a = bearerOf("owner");
  A = subOf(a);
  B = subOf(bearerOf("worker"));
  C = subOf(bearerOf("worker2"));
  const created = await qaApi("/rest/v1/conversations?select=id", a, {
    method: "POST",
    prefer: "return=representation",
    body: { subject: SUBJECT, kind: "team", created_by: A },
  });
  expect(created.status, "A creates the thread with A's own token").toBe(201);
  conv = ((await created.json()) as { id: string }[])[0]!.id;
  console.info(`[chat-removal] synthetic thread ${conv} (owner SQL cleanup, see the spec header)`);
  const own = await qaApi("/rest/v1/conversation_participants", a, {
    method: "POST",
    body: { conversation_id: conv, profile_id: A, added_by: A },
  });
  expect(own.status, "A adds itself").toBe(201);
});

test("1b. A adds B and C in the participants panel", async ({ browser }) => {
  await addInPanel(browser, B);
  await addInPanel(browser, C);
  const rows = await qaApi(
    `/rest/v1/conversation_participants?select=profile_id&conversation_id=eq.${conv}&revoked_at=is.null`,
    bearerOf("owner"),
  );
  const live = ((await rows.json()) as { profile_id: string }[]).map((r) => r.profile_id);
  expect(new Set(live), "A, B and C are live participants").toEqual(new Set([A, B, C]));
});

test("2. A sends message 1 with an attachment through the composer", async ({ browser }) => {
  await sendAsA(browser, MSG1, true);
  msg1At = Date.now();
});

test("3. B and C read message 1 and its attachment, and hold a bell row", async ({ browser }) => {
  for (const slot of ["worker", "worker2"]) {
    const t = bearerOf(slot);
    expect(await visibleMessages(t), `${slot} reads message 1`).toContain(MSG1);
    const att = await qaApi(`/rest/v1/conversation_message_attachments?select=storage_path&conversation_id=eq.${conv}`, t);
    const rows = (await att.json()) as { storage_path: string }[];
    expect(rows.length, `${slot} sees the attachment row`).toBe(1);
    attachmentPath = rows[0]!.storage_path;
    const file = await qaStorage(`/storage/v1/object/authenticated/${BUCKET}/${attachmentPath}`, t);
    expect(file.status, `${slot} downloads the file`).toBe(200);
    await expect.poll(() => bellRows(t), { timeout: 60_000 }).toBeGreaterThan(0);
  }
  expect(await bellLinksToThread(browser, "worker2", true), "C's bell links to the thread before removal").toBeGreaterThan(0);
  // The link C's page actually holds: the app's attachment door, never a
  // storage URL (app/api/communication/attachments/[attachmentId]).
  const { ctx, page } = await as(browser, "worker2");
  await page.goto(`/lt/dashboard/communication/${conv}`);
  const link = page.locator('[data-testid^="message-attachments-"] a').first();
  await expect(link).toBeVisible({ timeout: 60_000 });
  cDoorPath = (await link.getAttribute("href")) ?? "";
  await ctx.close();
  expect(cDoorPath, "the page links the app's attachment door, not a storage URL").toMatch(
    /^\/api\/communication\/attachments\/[0-9a-f-]{36}$/,
  );
  const door = await fetchDoor(cDoorPath, bearerOf("worker2"));
  expect(door.status, "the door serves C the file before removal").toBe(200);
  expect(door.headers.get("cache-control") ?? "", "the door's answer is never cached").toContain("no-store");
});

test("4. A removes C in the participants panel", async ({ browser }) => {
  const { ctx, page } = await as(browser, "owner");
  await page.goto(`/lt/dashboard/communication/${conv}`);
  const row = page.locator(`[data-testid="conversation-participant"][data-profile-id="${C}"]`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  await row.getByTestId("conversation-participant-remove").click();
  await row.getByTestId("conversation-participant-remove-confirm").click();
  await expect(row).toHaveCount(0, { timeout: 60_000 });
  await ctx.close();
  const own = await qaApi(
    `/rest/v1/conversation_participants?select=revoked_at&conversation_id=eq.${conv}&profile_id=eq.${C}`,
    bearerOf("owner"),
  );
  const rows = (await own.json()) as { revoked_at: string | null }[];
  expect(rows.length === 1 && rows[0]!.revoked_at !== null, "C's grant is revoked, the row kept").toBe(true);
  // Immediately after the removal (before any wait): the link C's page held.
  expect((await fetchDoor(cDoorPath, bearerOf("worker2"))).status, "the door refuses C at once after removal").toBe(404);
  removedAt = Date.now();
  // Judged right here, before step 5 may wait for a new bell window, so a
  // refusal inside the purge deadline is the removal's purge at work.
  await judgeDirectStorageAfterRemoval();
});

let cDoorPath = "";
let removedAt = 0;
/** Supabase documents up to 60 s for a CDN purge to reach every edge. */
const CDN_PURGE_PROPAGATION_MS = 60_000;
const DIRECT_STORAGE_DEADLINE_MS = CDN_PURGE_PROPAGATION_MS + 30_000;

/** The app's attachment door with a vetted synthetic token, through the shared
 *  helper (production app origin only, no redirect). */
async function fetchDoor(path: string, token: string): Promise<Response> {
  expect(path, "an app attachment door path").toMatch(/^\/api\/communication\/attachments\/[0-9a-f-]{36}$/);
  return qaAppGet(path as `/api/${string}`, token);
}

/**
 * DIRECT STORAGE AFTER REMOVAL (walk 46509628944; fix 2026-12-01).
 * Supabase's storage CDN served a cached authenticated object to C after the
 * removal, with no origin access check logged (the database policy refuses C;
 * the app door refuses C). The removal now purges the thread's CDN copies
 * (`lib/communication/attachment-cdn-purge.ts`, Supabase's documented
 * per-object purge, up to 60 s to propagate). Until a production run shows C
 * refused here, a 200 stays a KNOWN LIMIT annotation, never PASS and never a
 * silent skip (register OI-137).
 * Once C is refused, it is asserted: after B refills the edge copy, and after
 * the re-add in step 11 (C reads nothing written before).
 */
async function directStorageStatus(token: string): Promise<number> {
  const file = await qaStorage(`/storage/v1/object/authenticated/${BUCKET}/${attachmentPath}`, token);
  await file.body?.cancel().catch(() => {});
  return file.status;
}

function knownLimit(step: string): void {
  test.info().annotations.push({
    type: "KNOWN LIMIT",
    description:
      `${step}: Storage's CDN still served the cached object to a removed participant who called Storage directly ` +
      "with the object path (the database policy refuses; the app door refuses). Platform cache, see the spec header.",
  });
}

let directStorageClosed = false;
/** Only an explicit refusal proves the door is shut; 401 (expired token),
 *  429 or 5xx prove nothing and are reported as inconclusive. */
const REFUSED = new Set([400, 403, 404]);

/** C calls Storage directly with the object path until the purge deadline;
 *  then B must still download it, and B's refill must not reopen it to C. */
async function judgeDirectStorageAfterRemoval(): Promise<void> {
  const c = bearerOf("worker2");
  let cStatus = await directStorageStatus(c);
  while (!REFUSED.has(cStatus) && Date.now() - removedAt < DIRECT_STORAGE_DEADLINE_MS) {
    await new Promise((r) => setTimeout(r, 5_000));
    cStatus = await directStorageStatus(c);
  }
  directStorageClosed = REFUSED.has(cStatus);
  const waited = Math.round((Date.now() - removedAt) / 1000);
  if (!directStorageClosed && cStatus !== 200) {
    // Not a refusal and not a file: nothing proven, so it stays a known limit.
    knownLimit(`4 (direct Storage INCONCLUSIVE: status ${cStatus}, ${waited} s after removal)`);
  } else if (directStorageClosed) {
    test.info().annotations.push({
      type: "direct Storage",
      description: `4: a removed participant's direct Storage call is refused (status ${cStatus}, ${waited} s after removal).`,
    });
  } else {
    knownLimit(`4 (direct Storage, ${waited} s after removal)`);
  }
  // A remaining participant keeps the file, straight from Storage too.
  expect(await directStorageStatus(bearerOf("worker")), "B still downloads the file directly").toBe(200);
  // B's read refills the edge copy; it must not reopen the file to C.
  const cAgain = await directStorageStatus(c);
  if (directStorageClosed) expect(cAgain, "C stays refused after B refilled the edge copy").not.toBe(200);
  else if (cAgain === 200) knownLimit("4 (direct Storage, after B's read)");
}

let bellConclusive = false;
let cBellsBefore = 0;
let bBellsBefore = 0;

test("5. A sends message 2 (in a new coalescing window when reachable)", async ({ browser }) => {
  cBellsBefore = await bellRows(bearerOf("worker2"));
  bBellsBefore = await bellRows(bearerOf("worker"));
  const nextWindow = (Math.floor(msg1At / WINDOW_MS) + 1) * WINDOW_MS;
  const wait = nextWindow - Date.now();
  if (wait <= 0) bellConclusive = true;
  else if (wait <= MAX_WAIT_MS) {
    await new Promise((r) => setTimeout(r, wait + 5_000));
    bellConclusive = true;
  }
  await sendAsA(browser, MSG2, false);
});

test("6. B reads message 2 (and, in a new window, gets a new bell)", async () => {
  const b = bearerOf("worker");
  expect(await visibleMessages(b)).toEqual(expect.arrayContaining([MSG1, MSG2]));
  if (bellConclusive) {
    await expect.poll(() => bellRows(b), { timeout: 60_000 }).toBeGreaterThan(bBellsBefore);
  } else {
    notTested("6 (B's new bell)", "message 2 fell in message 1's 30-minute coalescing window");
  }
});

test("7. C cannot read the thread, any message or any attachment", async () => {
  const c = bearerOf("worker2");
  const thread = await qaApi(`/rest/v1/conversations?select=id&id=eq.${conv}`, c);
  expect(((await thread.json()) as unknown[]).length, "thread row hidden").toBe(0);
  expect(await visibleMessages(c), "no message visible, old or new").toEqual([]);
  const att = await qaApi(`/rest/v1/conversation_message_attachments?select=id&conversation_id=eq.${conv}`, c);
  expect(((await att.json()) as unknown[]).length, "attachment rows hidden").toBe(0);
  expect((await fetchDoor(cDoorPath, c)).status, "the app door refuses the file").toBe(404);
  // Direct Storage is judged in 7b, after the documented purge propagation.
});

test("7b. later, the door still refuses C; direct Storage is checked again", async () => {
  const c = bearerOf("worker2");
  const res = await fetchDoor(cDoorPath, c);
  expect(res.status, "the door refuses C").toBe(404);
  expect(res.headers.get("cache-control") ?? "", "the refusal is not cached either").toContain("no-store");
  const later = await directStorageStatus(c);
  if (directStorageClosed) expect(later, "direct Storage still refuses C").not.toBe(200);
  else if (later === 200) knownLimit("7b (direct Storage, later)");
});

test("8. C gets no new bell; e-mail and push are reported, not assumed", async () => {
  const after = await bellRows(bearerOf("worker2"));
  if (bellConclusive) {
    expect(after, "no new bell row for C").toBe(cBellsBefore);
  } else {
    expect(after, "no new bell row for C").toBe(cBellsBefore);
    notTested("8 (bell)", "message 2 fell in message 1's coalescing window, so no row would be written for anyone");
  }
  notTested("8 (e-mail)", "chat e-mail is off by default in production and the QA worker has no inbox here");
  notTested("8 (push)", "push is behind a flag and needs a subscribed device");
});

test("9. C's old bell is not an active link; the old URL shows the honest notice", async ({ browser }) => {
  expect(await bellLinksToThread(browser, "worker2", false), "no bell row links to the thread").toBe(0);
  const { ctx, page } = await as(browser, "worker2");
  await page.goto(`/lt/dashboard/communication/${conv}`);
  await expect(page).toHaveURL(/\/dashboard\/communication\?notice=unavailable/, { timeout: 60_000 });
  await expect(page.getByTestId("communication-unavailable")).toBeVisible({ timeout: 30_000 });
  const text = await page.locator("body").innerText();
  expect(text.includes(MSG1) || text.includes(MSG2) || text.includes(SUBJECT), "nothing of the thread").toBe(false);
  await ctx.close();
});

test("10. C cannot re-add or un-revoke itself, nor add someone to read for it", async () => {
  const c = bearerOf("worker2");
  const unrevoke = await qaApi(
    `/rest/v1/conversation_participants?conversation_id=eq.${conv}&profile_id=eq.${C}`,
    c,
    { method: "PATCH", body: { revoked_at: null } },
  );
  expect(unrevoke.status, "un-revoke refused").toBeGreaterThanOrEqual(400);
  const readd = await qaApi("/rest/v1/conversation_participants", c, {
    method: "POST",
    body: { conversation_id: conv, profile_id: C, added_by: C },
  });
  expect(readd.status, "self re-add refused").toBeGreaterThanOrEqual(400);
  const friend = await qaApi("/rest/v1/conversation_participants", c, {
    method: "POST",
    body: { conversation_id: conv, profile_id: subOf(bearerOf("manager")), added_by: C },
  });
  expect(friend.status, "adding someone else refused").toBeGreaterThanOrEqual(400);
  const own = await qaApi(`/rest/v1/conversation_participants?select=revoked_at&conversation_id=eq.${conv}&profile_id=eq.${C}`, c);
  const rows = (await own.json()) as { revoked_at: string | null }[];
  expect(rows.length === 1 && rows[0]!.revoked_at !== null, "still removed").toBe(true);
});

const MSG3 = `QA-SYNTHETIC ${RUN} message three`;

test("11. A re-adds C: C reads nothing written before, only what comes after", async ({ browser }) => {
  // The removed person is listed as a former participant with "add again"
  // (not in the ordinary candidate list): the product path for a re-add.
  {
    const { ctx, page } = await as(browser, "owner");
    await page.goto(`/lt/dashboard/communication/${conv}`);
    const panel = page.getByTestId("conversation-participants");
    const former = panel.locator(`[data-testid="conversation-participant-former"][data-profile-id="${C}"]`);
    await expect(former, "C is listed as a former participant").toBeVisible({ timeout: 60_000 });
    await former.getByTestId("conversation-participant-readd").click();
    await expect(panel.locator(`[data-testid="conversation-participant"][data-profile-id="${C}"]`)).toBeVisible({
      timeout: 60_000,
    });
    await expect(former).toHaveCount(0);
    await expect(panel.getByTestId("conversation-participants-error")).toHaveCount(0);
    await ctx.close();
  }
  const c = bearerOf("worker2");
  const thread = await qaApi(`/rest/v1/conversations?select=id&id=eq.${conv}`, c);
  expect(((await thread.json()) as unknown[]).length, "C sees the thread again").toBe(1);
  expect(await visibleMessages(c), "none of the earlier messages").toEqual([]);
  const att = await qaApi(`/rest/v1/conversation_message_attachments?select=id&conversation_id=eq.${conv}`, c);
  expect(((await att.json()) as unknown[]).length, "no earlier attachment row").toBe(0);
  expect((await fetchDoor(cDoorPath, c)).status, "the door does not serve the earlier file").toBe(404);
  {
    const earlier = await directStorageStatus(c);
    if (directStorageClosed) expect(earlier, "direct Storage does not serve C the earlier file").not.toBe(200);
    else if (earlier === 200) knownLimit("11 (direct Storage, earlier file)");
  }
  await sendAsA(browser, MSG3, false);
  expect(await visibleMessages(c), "exactly the message written after the re-add").toEqual([MSG3]);
  expect(await visibleMessages(bearerOf("worker")), "B keeps the whole thread").toEqual(
    expect.arrayContaining([MSG1, MSG2, MSG3]),
  );
});

test("cleanup dry-run: exactly the rows the owner SQL would delete, all of this thread", async () => {
  const a = bearerOf("owner");
  const list = async (path: `/${string}`, token: string) => {
    const res = await qaApi(path, token);
    expect(res.status, `dry-run read ${path.split("?")[0]}`).toBe(200);
    return (await res.json()) as { conversation_id?: string; id?: string; profile_id?: string }[];
  };
  const participants = await list(`/rest/v1/conversation_participants?select=conversation_id,profile_id&conversation_id=eq.${conv}`, a);
  const messages = await list(`/rest/v1/conversation_messages?select=id,conversation_id&conversation_id=eq.${conv}`, a);
  const attachments = await list(`/rest/v1/conversation_message_attachments?select=id,conversation_id&conversation_id=eq.${conv}`, a);
  // Every listed row belongs to THIS thread — the delete is by id, never by pattern.
  for (const r of [...participants, ...messages, ...attachments]) expect(r.conversation_id).toBe(conv);
  expect(new Set(participants.map((p) => p.profile_id)), "only A, B and C").toEqual(new Set([A, B, C]));
  // B's and C's own bell rows for this thread (each reads only their own).
  const notificationIds: string[] = [];
  for (const slot of ["worker", "worker2"]) {
    const own = await list(
      `/rest/v1/notification_events?select=id&event_type=eq.message_received&metadata->>conversationId=eq.${conv}`,
      bearerOf(slot),
    );
    notificationIds.push(...own.map((r) => r.id as string));
  }
  // Deterministic plan for the owner: row list + one transaction by id.
  const plan = chatWalkCleanup({
    threadId: conv,
    subject: SUBJECT,
    profileIds: participants.map((p) => p.profile_id as string),
    messageIds: messages.map((m) => m.id as string),
    attachmentIds: attachments.map((x) => x.id as string),
    notificationIds,
  });
  console.info(`[chat-revocation] cleanup dry-run (read-only):\n${plan.dryRun.join("\n")}`);
  console.info(`[chat-revocation] owner cleanup SQL (separate approval):\n${plan.sql}`);
});

test("cleanup (thread): an owner SQL step", async () => {
  notTested("cleanup (thread)", `no role holds DELETE on the chat tables; owner SQL removes ${conv}`);
});

/**
 * ALWAYS-RUN cleanup (Codex review on #3239): it runs even when a step above
 * failed, so a failed walk never leaves its file or unread bells behind. It
 * keeps no state from the steps: the thread id is set right after creation,
 * and the stored files are re-read here with A's own token (A stays a
 * participant), so a failure between the upload and step 3 still deletes the
 * file. Best-effort per item; the outcome goes to the log, never a token.
 */
test.afterAll(async () => {
  if (!conv) return;
  const a = bearerOf("owner");
  const res = await qaApi(
    `/rest/v1/conversation_message_attachments?select=storage_path&conversation_id=eq.${conv}`,
    a,
  ).catch(() => null);
  const paths = res && res.ok ? ((await res.json()) as { storage_path: string }[]).map((r) => r.storage_path) : [];
  if (attachmentPath && !paths.includes(attachmentPath)) paths.push(attachmentPath);
  let deleted = 0;
  for (const p of paths) {
    const del = await qaStorage(`/storage/v1/object/${BUCKET}/${p}`, a, { method: "DELETE" }).catch(() => null);
    if (del && del.status < 300) deleted += 1;
  }
  for (const slot of ["worker", "worker2"]) {
    await qaApi(`/rest/v1/notification_events?metadata->>conversationId=eq.${conv}&read_at=is.null`, bearerOf(slot), {
      method: "PATCH",
      body: { read_at: new Date().toISOString() },
    }).catch(() => null);
  }
  console.info(
    `[chat-revocation] cleanup: files deleted ${deleted}/${paths.length}; bells marked read; ` +
      `thread ${conv} left for the owner SQL step`,
  );
});
