import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { WORKSPACE_READ_CAPABILITIES } from "@/lib/capabilities/workspace-read-capabilities";
import { NATIVE_APP_PATHS } from "@/lib/mobile/app-association";

/**
 * THE CALENDAR ON THE PHONE (owner decision 2026-11-30 #22). One read, the
 * existing `calendar.agenda.get`: the web chat's own agenda from the ONE
 * calendar. No second calendar model on the phone, no write, and the full
 * calendar stays one tap away on the website.
 */
const REPO = resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(resolve(REPO, p), "utf8");
const SCREEN = read("apps/mobile/app/(shell)/calendar.tsx");

describe("mobile calendar", () => {
  it("reads the existing calendar.agenda.get capability, which only reads", () => {
    const cap = WORKSPACE_READ_CAPABILITIES.find((c) => c.id === "calendar.agenda.get");
    expect(cap?.kind).toBe("read");
    expect(SCREEN).toContain('useCapability<CalendarAgendaData>("calendar.agenda.get")');
  });

  it("writes nothing: no capability call other than the read", () => {
    expect(SCREEN).not.toMatch(/\bcapability\(/);
    expect(SCREEN).not.toMatch(/_confirm|\.confirm|\.prepare|_draft/);
  });

  it("opens the full calendar on the website", () => {
    expect(SCREEN).toContain("/dashboard/planning");
  });

  it("is reachable from Today and claimed as an app path", () => {
    expect(read("apps/mobile/app/(shell)/today.tsx")).toContain('href="/(shell)/calendar"');
    expect(NATIVE_APP_PATHS).toContain("/calendar");
  });

  it("every mobile locale names it", () => {
    const messages = read("apps/mobile/src/i18n/messages.ts");
    for (const key of ["today.openCalendar", "calendar.title", "calendar.openOnWeb"]) {
      expect(messages.match(new RegExp(`"${key.replace(".", "\\.")}":`, "g"))?.length, key).toBe(7);
    }
  });
});
