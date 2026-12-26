/** The screen behind each of today's figures: the records the figure counts. */
export const ORGANIZATION_TODAY_HREF = {
  roster: "/dashboard/company/people#company-team",
  journalToday: "/dashboard/reports?view=journal&journalWindow=today#journal",
  pendingDecisions: "/dashboard/absences#pending-absence-reviews",
  awaitingReview: "/dashboard/inbox/quick",
  clientReviewToDecide: "/dashboard/inbox/counterparty",
} as const;
