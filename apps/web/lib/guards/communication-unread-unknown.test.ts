import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Decision 0022 (unknown ≠ none): when the unread read fails, the full inbox
 * still lists every thread, but it says that new messages could not be checked
 * instead of showing every thread as read with no "New" mark.
 */
const webRoot = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(webRoot, rel), "utf8");
const LIST_PAGE = read("app/[locale]/dashboard/communication/page.tsx");
const ACTIVE = ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"] as const;

describe("inbox: a failed unread read is unknown, never 'nothing new'", () => {
  it("derives the unknown state from the result reader", () => {
    expect(LIST_PAGE).toContain('const unreadUnknown = !unreadOnly && unread.status !== "ok";');
  });

  it("renders one status line above the list when unread is unknown", () => {
    expect(LIST_PAGE).toMatch(
      /\{unreadUnknown && \([\s\S]{0,200}role="status"[\s\S]{0,200}data-testid="communication-unread-unknown"[\s\S]{0,80}t\("sections\.unreadUnknown"\)/,
    );
    // It sits inside the list branch, after the load-error and empty states.
    expect(LIST_PAGE.indexOf("communication-unread-unknown")).toBeGreaterThan(
      LIST_PAGE.indexOf('data-testid="communication-empty"'),
    );
  });

  it.each(ACTIVE)("%s has the line", (loc) => {
    const m = JSON.parse(read(`messages/${loc}.json`)) as {
      communication: { sections: Record<string, string> };
    };
    expect(m.communication.sections.unreadUnknown?.length).toBeGreaterThan(10);
    expect(m.communication.sections.unreadUnknown.toLowerCase()).not.toContain("demo");
  });
});
