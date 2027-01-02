import { test, expect, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * W5 slice 2 — voice hand-off lands in the CHAT (the one intake).
 *
 * Before this slice the voice recorder pushed its reviewed transcript to the
 * journal page's composer anchor — but since chat-first intake that composer
 * mounts only in edit mode, so the transcript silently died in
 * sessionStorage. The repair: the conversation chat consumes the read-once
 * key, shows the transcript as the worker's own visible turn, and runs the
 * SAME deterministic work-log flow (preview + explicit confirm +
 * createJournalEntry).
 *
 * Honest outcomes accepted: the flow preview (engagement present) OR the
 * honest no-engagement blocker OR the one clarify question — all three prove
 * the chat consumed the draft. A silently-empty thread is the failure.
 */
const STORAGE_STATE = join(__dirname, ".storage-state.json");
const HAS_SESSION = existsSync(STORAGE_STATE);

// A sentence the deterministic extractor finds signal in ("šiandien" date
// signal + "6 valandas" duration).
const TRANSCRIPT = "Šiandien dažiau sienas objekte 6 valandas";
const DRAFT_KEY = "lmai:voice-transcript-draft";

test.skip(
  !HAS_SESSION,
  `Storage state ${STORAGE_STATE} missing — run scripts/e2e-mint-session.ts first (needs the local stack).`,
);

test.use({ storageState: HAS_SESSION ? STORAGE_STATE : undefined });

// First dev-server compile of /dashboard or /journal/voice can exceed the
// default 30s budget (known local-stack trap) — widen, don't flake.
test.setTimeout(120_000);

async function assertDraftConsumed(page: Page): Promise<void> {
  // The transcript appears as the worker's own visible turn.
  await expect(
    page.getByTestId("msg-user").filter({ hasText: "dažiau sienas" }).last(),
  ).toBeVisible({ timeout: 60_000 });
  // …and the work-log machinery responded (flow, honest blocker, or the one
  // clarify question rendered as an assistant turn).
  const flow = page.getByTestId("worklog-flow");
  const blocked = page.getByTestId("worklog-blocked");
  const loading = page.getByTestId("worklog-loading");
  await expect(flow.or(blocked).or(loading).last()).toBeVisible({
    timeout: 20_000,
  });
  // Read-once: the key is gone after consumption.
  const residue = await page.evaluate(
    (k: string) => window.sessionStorage.getItem(k),
    DRAFT_KEY,
  );
  expect(residue).toBeNull();
}

for (const [label, raw] of [
  ["legacy", TRANSCRIPT],
  ["other account", JSON.stringify({ v: 2, ownerProfileId: "another-profile", workspaceId: "personal", origin: "voice", text: TRANSCRIPT })],
] as const) {
  test(`never display a ${label} draft`, async ({ page }) => {
    await page.addInitScript(
      ([key, value]) => {
        const draft = value.startsWith("{")
          ? JSON.stringify({ ...JSON.parse(value), at: Date.now() })
          : value;
        window.sessionStorage.setItem(key, draft);
      },
      [DRAFT_KEY, raw] as [string, string],
    );
    await page.goto("/lt/dashboard");
    await expect.poll(() => page.evaluate((k) => sessionStorage.getItem(k), DRAFT_KEY), {
      timeout: 60_000,
    }).toBeNull();
    await expect(page.getByTestId("msg-user").filter({ hasText: TRANSCRIPT })).toHaveCount(0);
  });
}

async function dictateAndReview(page: Page) {
  // Only the vendor recogniser supplies the sentence. This journey never needs
  // device access, including in browsers that also offer on-device dictation.
  await page.addInitScript((heard: string) => {
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        configurable: true,
        value: () => Promise.reject(new Error("Device access is outside this vendor dictation test")),
      });
    }
    class Recognition {
      onstart: (() => void) | null = null;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        setTimeout(() => {
          this.onstart?.();
          this.onresult?.({ results: [[{ transcript: heard }]] });
        }, 0);
      }
      stop() {
        setTimeout(() => this.onend?.(), 0);
      }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: Recognition });
  }, TRANSCRIPT);
  await page.goto("/lt/dashboard/journal/voice");
  await expect(page.getByTestId("voice-recorder")).toBeVisible({ timeout: 60_000 });
  const chooseBrowser = page.getByTestId("voice-mode-browser");
  const browserDisclosure = page.getByTestId("voice-disclosure-browser");
  await expect(chooseBrowser.or(browserDisclosure)).toBeVisible();
  // A browser with only the vendor recogniser starts on its disclosure. In
  // every other configuration select the vendor before acknowledging its terms.
  if (await chooseBrowser.isVisible()) await chooseBrowser.click();
  await expect(browserDisclosure).toBeVisible();
  await expect(page.getByTestId("voice-disclosure-local")).toHaveCount(0);
  await expect(page.getByTestId("voice-disclosure-ack")).not.toBeChecked();
  await expect(page.getByTestId("voice-start")).toBeDisabled();
  await page.getByTestId("voice-disclosure-ack").check();
  await page.getByTestId("voice-start").click();
  await page.getByTestId("voice-stop").click();
  await expect(page.getByTestId("voice-transcript")).toHaveValue(TRANSCRIPT);
  await page.getByTestId("voice-use-in-journal").click();
  await assertDraftConsumed(page);
}

test("desktop: consent, listen, review and open the same work-log turn", async ({ page }) => {
  await dictateAndReview(page);
});

test("mobile 375px: the same hand-off works and nothing overflows", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await dictateAndReview(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("the journal page opens the voice surface only when it can record", async ({ page }) => {
  // The voice page itself says which it is: the recorder when a speech server
  // is configured or the browser can dictate, the unavailable notice otherwise.
  await page.goto("/lt/dashboard/journal/voice");
  const recorder = page.getByTestId("voice-recorder");
  const unavailable = page.getByTestId("voice-unavailable");
  await expect(recorder.or(unavailable).last()).toBeVisible({ timeout: 60_000 });
  const canRecord = (await unavailable.count()) === 0;

  await page.goto("/lt/dashboard/journal");
  await expect(page.getByTestId("journal-compose-full-link")).toBeVisible({ timeout: 40_000 });
  const door = page.getByTestId("journal-log-via-voice-cta");
  if (!canRecord) {
    await expect(door).toHaveCount(0);
    return;
  }
  await expect(door).toHaveAttribute("href", /\/dashboard\/journal\/voice$/);
  await door.click();
  await expect(page).toHaveURL(/\/lt\/dashboard\/journal\/voice$/, { timeout: 60_000 });
});
