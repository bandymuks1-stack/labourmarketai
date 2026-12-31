import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Learning page — who counts as a manager (PR #4027 review defect).
 *
 * A learning_policy_settings row exists only after someone set a policy, so
 * "has a policy row" is not manager authority. The page passes `isManager`
 * from the real authority read; this renders the REAL section with a manager
 * who has zero policy rows, a manager whose policy read failed, and a
 * non-manager, and checks the panel and the empty-state next step.
 */

vi.mock("next-intl", () => ({
  useTranslations: () => Object.assign((key: string) => key, { has: () => false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));
vi.mock("@/lib/learning/learning", () => ({
  applyAutoConfirmation: vi.fn(),
  setReviewItemStatus: vi.fn(),
}));

import {
  LearningReviewSection,
  type LearningLabels,
} from "@/components/app/learning-review-section";
import { reviewReply, type LearningPolicyRow, type ReviewItemRow } from "@/lib/learning/learning-shared";

const labels: LearningLabels = {
  notAvailable: "NOT_AVAILABLE",
  empty: "EMPTY",
  readFailed: "READ_FAILED",
  retry: "RETRY",
  retrying: "RETRYING",
  workerHeading: "WORKER_HEADING",
  workerIntro: "WORKER_INTRO",
  kind: { confirm_skill: "K_CONFIRM", review_skill: "K_REVIEW", dismiss: "K_DISMISS" },
  skillFallback: "SKILL",
  workerFallback: "WORKER",
  noteLabel: "NOTE",
  managerContextLink: "OPEN_INBOX",
  ownContextLink: "OPEN_JOURNAL",
  manager: {
    queueHeading: "QUEUE",
    approve: "APPROVE",
    reject: "REJECT",
    applyPolicy: "APPLY",
    policyHeading: "POLICY_HEADING",
    policyState: "POLICY_STATE",
    policyOff: "POLICY_OFF",
    policyOn: "POLICY_ON",
    note: "POLICY_NOTE",
    statusLabel: {
      pending: "S_PENDING",
      approved: "S_APPROVED",
      rejected: "S_REJECTED",
      superseded: "S_SUPERSEDED",
      auto_actioned: "S_AUTO",
    },
  },
  errorGeneric: "ERROR",
  checkStatus: "CHECK",
  policyDeclined: "DECLINED",
  staleEntry: "STALE",
};

const enabledPolicy: LearningPolicyRow = {
  id: "policy-1",
  organizationId: "org-1",
  policyKind: "auto_confirm_journal_skill",
  enabled: true,
  scope: {},
  rule: {},
  enabledBy: null,
  enabledAt: null,
  disabledBy: null,
  disabledAt: null,
};

const render = (props: {
  isManager: boolean;
  policies?: LearningPolicyRow[];
  policiesUnreadable?: boolean;
  queueUnreadable?: boolean;
  needsMigration?: boolean;
}) =>
  renderToStaticMarkup(
    createElement(LearningReviewSection, {
      initialItems: props.queueUnreadable ? null : [],
      policies: props.policies ?? [],
      policiesUnreadable: props.policiesUnreadable,
      isManager: props.isManager,
      needsMigration: props.needsMigration ?? false,
      labels,
      viewerWorkerId: null,
    }),
  );

it("only trusts the requested decision or the exact policy result", () => {
  const ok = (detail: string) => ({ kind: "ok" as const, detail });
  expect(reviewReply("approved", undefined)).toBe("unknown");
  expect(reviewReply("approved", ok("rejected"))).toBe("unknown");
  expect(reviewReply("rejected", ok("rejected"))).toBe("recorded");
  expect(reviewReply("policy", ok("auto_confirmed:0"))).toBe("recorded");
  expect(reviewReply("policy", ok("auto_confirmed:1"))).toBe("recorded");
  for (const reason of ["policy_disabled", "out_of_scope", "threshold_not_met"]) {
    expect(reviewReply("policy", ok(reason))).toBe("declined");
  }
  for (const reason of ["not_pending", "not_authorized", "auto_confirmed:", "auto_confirmed:1x", ""]) {
    expect(reviewReply("policy", ok(reason))).toBe("unknown");
  }
  expect(reviewReply("policy", { kind: "error", message: "policy_disabled" })).toBe("unknown");
});

const emptyAction = (html: string) =>
  html.match(/<a[^>]*data-testid="learning-empty-action"[^>]*>([^<]*)<\/a>/)?.[0] ?? "";

describe("learning section: manager authority, not policy rows", () => {
  it("returns a reviewer to the exact suggestion, even for two skills on the same entry", () => {
    const row: ReviewItemRow = {
      id: "first", subjectWorkerId: "other", subjectWorkerName: null,
      subjectSkillId: null, subjectSkillSlug: null, organizationId: "org-1",
      journalEntryId: "one-entry", suggestionKind: "confirm_skill",
      status: "pending", reviewedBy: null, reviewedAt: null, reviewNote: null,
      producedConfirmationId: null, policyId: null, createdAt: "2026-01-03T00:00:00Z",
      entryStale: false,
    };
    const html = renderToStaticMarkup(createElement(LearningReviewSection, {
      initialItems: [row, { ...row, id: "second", status: "approved" },
        { ...row, id: "mine", subjectWorkerId: "self" }],
      isManager: true, policies: [], needsMigration: false, labels, viewerWorkerId: "self",
    }));
    expect(html).toContain('id="learning-review-first"');
    expect(html).toContain('id="learning-review-second"');
    expect(html).not.toContain('id="learning-review-mine"');
    expect(html).toContain('data-testid="learning-item-actions-first"');
    expect(html).not.toContain("learning-item-actions-second");
    expect(html).not.toContain("learning-item-actions-mine");
  });

  it("a manager whose organization never set a policy sees the panel with the policy Off", () => {
    const html = render({ isManager: true, policies: [] });
    expect(html).toContain('data-testid="learning-policy-panel"');
    expect(html).toContain('data-testid="learning-policy-row-default"');
    expect(html).toContain("POLICY_OFF");
    expect(html).not.toContain("POLICY_ON");
  });

  it("that manager's empty queue sends them to the review inbox", () => {
    const action = emptyAction(render({ isManager: true, policies: [] }));
    expect(action).toContain('href="/dashboard/inbox"');
    expect(action).toContain("OPEN_INBOX");
  });

  it("a manager with a stored policy sees that policy's state, not the default", () => {
    const html = render({ isManager: true, policies: [enabledPolicy] });
    expect(html).toContain('data-testid="learning-policy-row"');
    expect(html).toContain("POLICY_ON");
    expect(html).not.toContain('data-testid="learning-policy-row-default"');
  });

  it("an unreadable policy shows the panel without claiming Off", () => {
    const html = render({ isManager: true, policies: [], policiesUnreadable: true });
    expect(html).toContain('data-testid="learning-policy-panel"');
    expect(html).not.toContain("POLICY_OFF");
    expect(html).not.toContain("POLICY_ON");
    expect(emptyAction(html)).toContain('href="/dashboard/inbox"');
  });

  it("an unreadable queue offers a retry and keeps the independently known policy", () => {
    const html = render({ isManager: true, policies: [enabledPolicy], queueUnreadable: true });
    expect(html).toContain("READ_FAILED");
    expect(html).toContain('data-testid="learning-queue-retry"');
    expect(html).toContain("POLICY_ON");
    expect(html).not.toContain('data-testid="learning-empty"');
    expect(html).not.toContain("learning-item-actions-");
  });

  it("an unapplied migration keeps the not-available state", () => {
    const html = render({ isManager: true, needsMigration: true, queueUnreadable: true });
    expect(html).toContain("NOT_AVAILABLE");
    expect(html).not.toContain("learning-queue-retry");
  });

  it("a non-manager sees no policy panel and is sent to their own journal", () => {
    const html = render({ isManager: false, policies: [] });
    expect(html).not.toContain('data-testid="learning-policy-panel"');
    expect(html).not.toContain("POLICY_OFF");
    const action = emptyAction(html);
    expect(action).toContain('href="/dashboard/journal"');
    expect(action).toContain("OPEN_JOURNAL");
  });
});
