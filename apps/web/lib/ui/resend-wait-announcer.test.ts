import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  ResendWaitAnnouncer,
  announcedWaitSeconds,
  announcerText,
} from "@/components/app/resend-wait-announcer";

/** A screen reader hears the resend wait once, as it starts, never once a
 *  second, and never the "send again" label a second time. */
describe("ResendWaitAnnouncer — the live text is the wait as it started", () => {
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

  it("mounts an empty polite live region; its text arrives after it is in the page", () => {
    const first = renderToStaticMarkup(
      createElement(ResendWaitAnnouncer, { cooldown: 45, waitText: (s: number) => `wait ${s}` }),
    );
    expect(first).toContain('aria-live="polite"');
    expect(first).not.toContain("wait 45");
    expect(announcerText(false, 45, (s) => `wait ${s}`)).toBe("");
    expect(announcerText(true, 45, (s) => `wait ${s}`)).toBe("wait 45");
  });

  it("with no wait the region is empty, never the button label again", () => {
    expect(announcerText(true, 0, (s) => `wait ${s}`)).toBe("");
    for (const rel of ["components/app/forgot-password-form.tsx", "components/app/signup-form.tsx"]) {
      const src = readFileSync(resolve(__dirname, "../..", rel), "utf8");
      expect(src).not.toMatch(/readyText=/);
    }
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
