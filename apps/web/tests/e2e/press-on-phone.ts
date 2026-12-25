import { expect, type Locator, type Page } from "@playwright/test";

/**
 * PRESS A BUTTON ON THE PHONE, ALSO WHEN THE BROWSER HAS STOPPED DRAWING.
 *
 * `locator.tap()` first waits for the button to stay in place for two animation
 * frames, and Chromium delivers a touch together with a frame. On the CI runner
 * headless Chromium now and then stops drawing one page while that page's own
 * code goes on running: no frame ever comes, and the tap waits until the test's
 * whole time is gone. Shard 1 of run 50827613495 (M-10, 375 px) ended that way:
 * the button was found, "waiting for element to be visible, enabled and stable"
 * was the last line for 4.7 minutes, and the same page then answered the report's
 * snapshot at once. K-5 (run 49290764905) and TG-3 (run 49740198636) stopped on
 * the same line, on other pages and at a desktop width.
 *
 * So the page is asked first whether it draws. It does: a real touch. It does
 * not: the button is pressed from the keyboard, which needs no frame. The page
 * is the same, the press is one, and what follows is asserted as before.
 *
 * The page's OWN fault is never passed over: a page whose code is busy does not
 * answer the question, and a hidden, disabled or covered button is not pressed.
 */
const FRAME_WAIT = 5_000;
const ANSWER_WAIT = 20_000;

/** True when the page draws two frames in time; throws when its code does not answer at all. */
async function draws(page: Page, where: string): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const answer = await Promise.race([
    page.evaluate(
      (wait) =>
        new Promise<boolean>((resolve) => {
          setTimeout(() => resolve(false), wait);
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
        }),
      FRAME_WAIT,
    ),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ANSWER_WAIT);
    }),
  ]).finally(() => clearTimeout(timer));
  if (answer === null) throw new Error(`${where}: the page's code did not answer for ${ANSWER_WAIT / 1000} s (busy main thread or an open dialog)`);
  return answer;
}

/** Presses `target` once and says how: "touch", or "keyboard" on a page the browser no longer draws. */
export async function pressOnPhone(target: Locator, where: string): Promise<"touch" | "keyboard"> {
  await expect(target, `${where}: the button shows`).toBeVisible({ timeout: 30_000 });
  await expect(target, `${where}: the button can be pressed`).toBeEnabled({ timeout: 30_000 });
  if (await draws(target.page(), where)) {
    await target.tap({ timeout: 30_000 });
    return "touch";
  }
  console.warn(`[press-on-phone] ${where}: the browser drew no frame for ${FRAME_WAIT / 1000} s while the page's code answered; pressed from the keyboard`);
  // A touch lands on what is on top; the keyboard would not. So the same is asked first.
  const onTop = await target.evaluate((el) => {
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  expect(onTop, `${where}: nothing covers the button`).toBe(true);
  await target.press("Enter", { timeout: 30_000 });
  return "keyboard";
}
