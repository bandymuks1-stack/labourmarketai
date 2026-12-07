import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The initiator's professional profile in a conversation (owner request
 * 2026-12-03): it opens over the thread WITHOUT losing the conversation or an
 * unsent draft, and the client never receives anything the server read did
 * not already limit to professional facts.
 */
const WEB = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(WEB, p), "utf8");

const SHEET = read("components/app/counterpart-profile-sheet.tsx");
const ENTRY = read("components/app/counterpart-profile-entry.tsx");
const PAGE = read("app/[locale]/dashboard/communication/[conversationId]/page.tsx");

describe("counterpart profile sheet keeps the conversation and the draft", () => {
  it("is a portal dialog, never a navigation", () => {
    expect(SHEET).toMatch(/createPortal\(/);
    expect(SHEET).toMatch(/useDialogFocus\(open, close, panelRef\)/);
    expect(SHEET).toMatch(/aria-modal="true"/);
    expect(SHEET).not.toMatch(/useRouter|router\.(push|replace)|window\.location|from "@\/lib\/i18n\/navigation"/);
  });

  it("the only link out opens in a new tab, so the thread stays as it is", () => {
    const anchors = SHEET.match(/<a\b[\s\S]*?>/g) ?? [];
    expect(anchors.length).toBe(1);
    expect(anchors[0]).toMatch(/target="_blank"/);
  });

  it("the composer is not conditional on the sheet; the entry streams on its own", () => {
    expect(PAGE).toMatch(/<Suspense fallback=\{null\}>\s*<CounterpartProfileEntry conversationId=\{conversationId\} locale=\{locale\} \/>/);
    expect(PAGE).toMatch(/\n {6}<CommunicationComposer\n/);
  });

  it("the entry appears only for a thread a request opened", () => {
    expect(PAGE).toMatch(/\(card\.sourceKey \|\| offerContext \|\| offerLabels\.size > 0\) && \(/);
    expect(ENTRY).toMatch(/if \(read\.status === "none"\) return null;/);
  });
});

describe("the client receives only server-limited professional facts", () => {
  it("the entry reads through the one participant-scoped reader and no table", () => {
    expect(ENTRY).toMatch(/readCounterpartProfessionalView\(conversationId\)/);
    expect(ENTRY).not.toMatch(/\.from\(|\.rpc\(|createClient/);
  });

  it("no contact field name appears in the entry or the sheet", () => {
    for (const src of [ENTRY, SHEET]) {
      expect(src).not.toMatch(/\b(email|e_mail|phone|contactEmail|contactPhone|address|website|vat|bio)\b/i);
    }
  });

  it("missing, thin, unavailable and not-yet-available each say so", () => {
    expect(ENTRY).toMatch(/t\("notAvailable"\)/);
    expect(ENTRY).toMatch(/t\("unavailable"\)/);
    expect(ENTRY).toMatch(/t\("thin"\)/);
  });

  it("every active locale carries the namespace", () => {
    for (const loc of ["lt", "en", "ru", "nl", "de", "pl", "sv"]) {
      const m = JSON.parse(read(`messages/${loc}.json`)) as {
        counterpartProfile?: Record<string, unknown>;
      };
      expect(m.counterpartProfile?.open, loc).toBeTruthy();
      expect(Object.keys((m.counterpartProfile?.basis as object) ?? {}).sort(), loc).toEqual(
        ["booking", "demand_interest", "scouting", "service_request", "team_offer"],
      );
      expect(JSON.stringify(m.counterpartProfile), loc).not.toMatch(/demo/i);
    }
  });
});
