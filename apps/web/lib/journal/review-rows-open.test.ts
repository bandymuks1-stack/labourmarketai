import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(__dirname, "../..", rel), "utf8");
const INBOX = read("app/[locale]/dashboard/inbox/page.tsx");
const ENTRY = read("components/app/journal-inbox-entry.tsx");
const REPORT = read("app/[locale]/dashboard/inbox/report/page.tsx");
const REPORT_READ = read("lib/journal/review-report.ts");
const NETWORK = read("app/[locale]/dashboard/network/page.tsx");

/** A person, a record or a count on the review and contact screens opens it (owner order 2026-12-22). */
describe("review screens", () => {
  it("a person's name opens their page only when the viewer could read that person", () => {
    expect(INBOX).toContain("personHref: r.worker_id && r.workers ? `/dashboard/people/${r.worker_id}` : null");
    expect(REPORT_READ).toContain("personHref: raw.worker_id && raw.workers ? `/dashboard/people/${raw.worker_id}` : null");
    expect(ENTRY).toMatch(/entry\.personHref \? \(\s*<Link\s*href=\{entry\.personHref/);
    expect(REPORT).toMatch(/w\.personHref \? \(\s*<Link\s*href=\{w\.personHref/);
  });

  it("a report row opens its record in the inbox of the same organization", () => {
    expect(REPORT).toContain("workspaceHref(`/dashboard/inbox${hash}`, organizationId)");
    expect(REPORT).toMatch(/href=\{inboxHref\(`#inbox-entry-\$\{e\.id\}`\)/);
    expect(ENTRY).toContain("id={`inbox-entry-${entry.id}`}");
  });

  it("the waiting count opens the waiting records; an unknown or empty one stays text", () => {
    expect(INBOX).toMatch(/!loadFailed && !pendingCapped && pending\.length > 0 \? \(\s*<a\s*href=\{`#\$\{PENDING_EVIDENCE_ANCHOR\}`\}/);
    expect(INBOX).toContain("id={PENDING_EVIDENCE_ANCHOR}");
  });
});

describe("contacts", () => {
  it("a found person opens their page and messaging stays its own press", () => {
    expect(NETWORK).toMatch(/href=\{`\/dashboard\/people\/\$\{p\.workerId\}` as "\/dashboard"\}\s*className=\{`[^`]*\$\{CARD_LINK_CLASS\}`\}/);
    expect(NETWORK).toContain('<span className="relative z-20 ml-auto">');
  });

  it("each organization opens its own workspace, and a relationship opens the viewer's own side of it", () => {
    expect(NETWORK).toContain('href={workspaceHref("/dashboard/company", o.id) as "/dashboard"}');
    expect(NETWORK).toMatch(
      /organizations\.some\(\(o\) => o\.id === e\.organizationId\)\s*\? workspaceHref\("\/dashboard\/company", e\.organizationId\)\s*: "\/cv\?tab=experience#cv-work-history"/,
    );
  });
});
