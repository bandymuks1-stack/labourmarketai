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
import type { LearningPolicyRow } from "@/lib/learning/learning-shared";

const labels: LearningLabels = {
  notAvailable: "NOT_AVAILABLE",
  empty: "EMPTY",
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
}) =>
  renderToStaticMarkup(
    createElement(LearningReviewSection, {
      initialItems: [],
      policies: props.policies ?? [],
      policiesUnreadable: props.policiesUnreadable,
      isManager: props.isManager,
      needsMigration: false,
      labels,
      viewerWorkerId: null,
    }),
  );

const emptyAction = (html: string) =>
  html.match(/<a[^>]*data-testid="learning-empty-action"[^>]*>([^<]*)<\/a>/)?.[0] ?? "";

describe("learning section: manager authority, not policy rows", () => {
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

  it("a non-manager sees no policy panel and is sent to their own journal", () => {
    const html = render({ isManager: false, policies: [] });
    expect(html).not.toContain('data-testid="learning-policy-panel"');
    expect(html).not.toContain("POLICY_OFF");
    const action = emptyAction(html);
    expect(action).toContain('href="/dashboard/journal"');
    expect(action).toContain("OPEN_JOURNAL");
  });
});
