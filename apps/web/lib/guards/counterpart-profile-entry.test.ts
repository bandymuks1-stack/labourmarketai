import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The initiator's professional identity in a conversation (owner request
 * 2026-12-03; owner decision 2026-12-07: #3991 + #3992 are ONE feature, built
 * with existing components, no architecture waiver). It opens from the thread
 * WITHOUT losing the conversation or an unsent draft; it is the SAME
 * PersonIdentityCard the candidate and team lists use; on phones it lives in
 * the existing MobileSheet; and the client never receives anything the server
 * read did not already limit to professional facts.
 */
const WEB = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(WEB, p), "utf8");

const ENTRY = read("components/app/counterpart-profile-entry.tsx");
const TOGGLE = read("components/app/counterpart-profile-toggle.tsx");
const PAGE = read("app/[locale]/dashboard/communication/[conversationId]/page.tsx");
const REGISTRY = read("lib/product-gate/surface-registry.ts");

describe("one feature on the existing identity layer — no new popup surface", () => {
  it("the bespoke sheet and its registry exception are gone", () => {
    expect(existsSync(resolve(WEB, "components/app/counterpart-profile-sheet.tsx"))).toBe(false);
    expect(REGISTRY).not.toContain("counterpart-profile-sheet");
  });

  it("no file of the feature declares a dialog of its own", () => {
    for (const src of [ENTRY, TOGGLE]) {
      expect(src).not.toMatch(/role=["']dialog["']|<Dialog\b|<Modal\b|showModal\(|createPortal\(/);
    }
  });

  it("renders the shared PersonIdentityCard (variant counterpart) with disclosure layers", () => {
    expect(ENTRY).toMatch(/<PersonIdentityCard\b[\s\S]*?variant="counterpart"/);
    expect(ENTRY).toContain("<IdentityDisclosure");
    expect(ENTRY).toContain("playerInitials(");
  });

  it("desktop inline, phones in the existing MobileSheet", () => {
    expect(TOGGLE).toMatch(/from "@\/components\/ui\/MobileSheet"/);
    expect(TOGGLE).toMatch(/<MobileSheet open=\{open && narrow\}/);
    expect(TOGGLE).toMatch(/open && !narrow \?/);
    expect(TOGGLE).toContain("(max-width: 767px)");
  });
});

describe("the conversation and the draft stay", () => {
  it("nothing navigates", () => {
    for (const src of [ENTRY, TOGGLE]) {
      expect(src).not.toMatch(/useRouter|router\.(push|replace)|window\.location|from "@\/lib\/i18n\/navigation"/);
    }
  });

  it("the only link out opens in a new tab, so the thread stays as it is", () => {
    const anchors = ENTRY.match(/<a\b[\s\S]*?>/g) ?? [];
    expect(anchors.length).toBe(1);
    expect(anchors[0]).toMatch(/target="_blank"/);
    expect(TOGGLE).not.toMatch(/<a\b|href=/);
  });

  it("the composer is not conditional on the entry; the entry streams on its own", () => {
    expect(PAGE).toMatch(/<Suspense fallback=\{null\}>\s*<CounterpartProfileEntry\s+conversationId=\{conversationId\}\s+locale=\{locale\}/);
    expect(PAGE).toMatch(/\n {6}<CommunicationComposer\n/);
  });

  it("the entry appears only for a thread a request opened; a restricted name never falls back", () => {
    expect(PAGE).toMatch(/\(card\.sourceKey \|\| offerContext \|\| offerLabels\.size > 0\) && \(/);
    expect(PAGE).toMatch(/fallbackName=\{card\.counterpartyRestricted \? null : /);
    expect(ENTRY).toMatch(/if \(read\.status === "none"\) return null;/);
  });
});

describe("the client receives only server-limited professional facts", () => {
  it("the entry reads through the one participant-scoped reader and no table", () => {
    expect(ENTRY).toMatch(/readCounterpartProfessionalView\(conversationId\)/);
    expect(ENTRY).not.toMatch(/\.from\(|\.rpc\(|createClient/);
    expect(TOGGLE).not.toMatch(/\.from\(|\.rpc\(|createClient|fetch\(/);
  });

  it("no contact field name appears in the entry or the toggle", () => {
    for (const src of [ENTRY, TOGGLE]) {
      expect(src).not.toMatch(/\b(email|e_mail|phone|contactEmail|contactPhone|address|website|vat|bio)\b/i);
    }
  });

  it("'confirmed' only for a STANDING skill confirmation, never the raw flag", () => {
    expect(ENTRY).toMatch(/s\.confirmation === "standing" \? `\$\{label\} · \$\{t\("confirmed"\)\}` : label/);
    expect(ENTRY).not.toMatch(/s\.verified\b/);
  });

  it("calendar DATE columns keep their day, in UTC; history keeps month precision", () => {
    expect(ENTRY).toMatch(/\{ year: "numeric", month: "short", day: "numeric", timeZone: "UTC" \}/);
    expect(ENTRY).toMatch(/const from = day\(p\.availableFrom\)/);
    expect(ENTRY).toMatch(/const until = day\(d\.validUntil\)/);
    expect(ENTRY).toMatch(/month\(a\.achievedAt\)/);
    expect(ENTRY).toMatch(/const a = month\(from\)/);
  });

  it("missing, thin, unavailable and not-yet-available each say so", () => {
    expect(ENTRY).toMatch(/"notAvailable"/);
    expect(ENTRY).toMatch(/"unavailable"/);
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
      expect(m.counterpartProfile, loc).not.toHaveProperty("completedProjects");
    }
  });
});
