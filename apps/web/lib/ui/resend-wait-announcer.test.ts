import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ResendWaitAnnouncer, announcedWaitSeconds } from "@/components/app/resend-wait-announcer";

/** A screen reader hears the resend wait twice: when it starts and when
 *  another link can be requested, never once a second. */
describe("ResendWaitAnnouncer — the live text changes only twice", () => {
  it("keeps the starting wait while the countdown runs, and resets once it is over", () => {
    let start = announcedWaitSeconds(0, 60);
    expect(start).toBe(60);
    for (const left of [59, 42, 1]) {
      start = announcedWaitSeconds(start, left);
      expect(start).toBe(60);
    }
    start = announcedWaitSeconds(start, 0);
    expect(start).toBe(0);
    // A new wait (a later resend) is announced from its own start.
    expect(announcedWaitSeconds(start, 30)).toBe(30);
  });

  it("renders a polite live region with the wait, or the ready text", () => {
    const waiting = renderToStaticMarkup(
      createElement(ResendWaitAnnouncer, { cooldown: 45, waitText: (s: number) => `wait ${s}`, readyText: "ready" }),
    );
    expect(waiting).toContain('aria-live="polite"');
    expect(waiting).toContain("wait 45");
    const ready = renderToStaticMarkup(
      createElement(ResendWaitAnnouncer, { cooldown: 0, waitText: (s: number) => `wait ${s}`, readyText: "ready" }),
    );
    expect(ready).toContain(">ready<");
  });

  it.each(["components/app/forgot-password-form.tsx", "components/app/signup-form.tsx"])(
    "%s hides the per-second countdown from assistive technology",
    (rel) => {
      const src = readFileSync(resolve(__dirname, "../..", rel), "utf8");
      expect(src).toMatch(/<ResendWaitAnnouncer[\s\S]{0,300}\{cooldown > 0 \? \(\s*<p[^>]*aria-hidden="true"/);
      expect(src).not.toMatch(/aria-live="polite">\s*\{tSignup\("resend_wait"/);
    },
  );
});
