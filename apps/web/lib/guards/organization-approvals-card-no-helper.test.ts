import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE ORGANIZATION HOME'S APPROVALS CARD SAYS ONLY WHAT IS NEEDED (owner
 * decisions 0032 and 0034, 2026-11-24). The title carries the count
 * ("Waiting for approval: 0"); under it, no sentence repeats or explains it.
 * Kept: the people link, the review-off consequence, the own-entries line.
 */
const SRC = readFileSync(join(__dirname, "..", "..", "components/app/arena/confirm-pulse.tsx"), "utf8");

describe("organization approvals card: no explanatory text", () => {
  it("draws nothing when no entry waits — the title's count says it", () => {
    expect(SRC).toMatch(/<QuickConfirmQueue[\s\S]*?empty=\{false\}/);
    expect(SRC).not.toMatch(/t\("noEmployees"\)|t\("emptyNext"\)|t\("emptyTitle"\)/);
  });

  it("has no 'what this is' line above the waiting entries", () => {
    expect(SRC).not.toMatch(/t\("what"\)/);
  });

  it("keeps the real actions and the consequence line", () => {
    expect(SRC).toContain('data-testid="organization-approvals-people"');
    expect(SRC).toContain('data-testid="organization-approvals-review-off"');
    expect(SRC).toContain('data-testid="organization-approvals-all"');
  });

  it("makes the absence of approval rights actionable without any automatic write", () => {
    const page = readFileSync(join(__dirname, "../../app/[locale]/dashboard/communication/page.tsx"), "utf8");
    const launcher = readFileSync(join(__dirname, "../../components/app/support-conversation-launcher.tsx"), "utf8");
    expect(SRC).toContain("href: REVIEW_ACCESS_HELP");
    expect(page.indexOf('if (!user)')).toBeLessThan(page.indexOf('if (support === "work-review")'));
    expect(page).toMatch(/support === "work-review"[\s\S]*?return \([\s\S]*?<SupportConversationLauncher[^>]*initialSubject=/);
    expect(launcher).toContain("useState(initialSubject !== undefined)");
    expect(launcher).toMatch(/function onSubmit\([\s\S]*?await createConversation\(/);
    expect(launcher).not.toContain("useEffect(");
  });
});
