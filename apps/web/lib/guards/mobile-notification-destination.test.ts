import { describe, expect, it } from "vitest";

import { notificationEventHref, notificationRenderedType } from "@/lib/notifications/events";

import { notificationDestination } from "../../../mobile/src/notification-destination";

/**
 * Where a notification opens on the phone (apps/mobile/src/notification-destination.ts),
 * fed by the SAME href the server attaches (`notificationEventHref`): a path
 * whose screen the app has opens it natively, every other path opens on the
 * website, and nothing is invented when the event carried no path.
 */
const ID = "3f2c1a4e-9b7d-4c21-8e0f-5a6b7c8d9e01";
const NOTICE_ID = "f02b8d6b-4f8f-494b-99c3-284af789de6c";

describe("mobile notification destination", () => {
  it("keeps exact task and workflow routes on the website", () => {
    expect(notificationDestination(notificationEventHref("work_task", {}, ID), "event_work_task_assigned"))
      .toEqual({ kind: "web", path: `/dashboard/tasks?task=${ID}#task-${ID}` });
    expect(notificationDestination(notificationEventHref("workflow_instance", {}, ID), "event_workflow_decided"))
      .toEqual({ kind: "web", path: `/dashboard/network?area=approvals&instance=${ID}#approvals` });
  });

  it("a message notification opens THE thread in the app", () => {
    const href = notificationEventHref("conversation", { conversationId: ID });
    expect(notificationDestination(href)).toEqual({
      kind: "native",
      pathname: "/(shell)/conversation",
      params: { id: ID },
    });
  });

  it("a job alert opens the job in the app", () => {
    const href = notificationEventHref("public_vacancy", { vacancyId: ID });
    expect(notificationDestination(href)).toEqual({
      kind: "native",
      pathname: "/(shell)/jobs",
      params: { id: ID },
    });
  });

  it("opens the historical journal summary on the website without losing the stored week", () => {
    const meta = { focus: "journal" } as const;
    expect(
      notificationDestination(notificationEventHref("weekly_digest", meta, ID), notificationRenderedType("weekly_digest", meta)),
    ).toEqual({ kind: "web", path: `/dashboard/opportunities?weeklyJournal=${ID}` });
  });

  it("a review decision opens on the website, where the reviewer's note is shown", () => {
    // The phone's journal cannot show the decision or its note.
    for (const decision of ["approved", "changes_requested", "rejected"] as const) {
      const meta = { decision };
      expect(
        notificationDestination(notificationEventHref("journal_entry", meta), notificationRenderedType("journal_review_decided", meta)),
      ).toEqual({ kind: "web", path: `/dashboard/journal?reviewNotice=unavailable&decision=${decision}#journal-focused-records` });
      expect(
        notificationDestination(notificationEventHref("journal_entry", meta, ID), notificationRenderedType("journal_review_decided", meta)),
      ).toEqual({ kind: "web", path: `/dashboard/journal?reviewNotice=${ID}&decision=${decision}#journal-focused-records` });
      const entry = { ...meta, journalEntryId: ID };
      expect(notificationDestination(notificationEventHref("journal_entry", entry), notificationRenderedType("journal_review_decided", entry)))
        .toEqual({ kind: "web", path: `/dashboard/journal?entry=${ID}#journal-focused-records` });
    }
  });

  it("profile notifications stay on the website, where their decisions live", () => {
    // A roster-link offer (accept / refuse) and profile completion are
    // decided on the web profile; the phone's profile only reads.
    expect(notificationDestination(notificationEventHref("organization_person", {}, ID))).toEqual({
      kind: "web",
      path: `/dashboard/profile?historyOffer=${ID}`,
    });
    expect(notificationDestination(notificationEventHref("weekly_digest", { focus: "profile_completion" }))).toEqual({
      kind: "web",
      path: "/dashboard/profile?tab=edit#profile-edit",
    });
  });

  it("a surface the app does not have opens on the website", () => {
    for (const [entity, path] of [
      ["worker_absence", `/dashboard/absences?absence=${ID}`],
      ["booking_request", `/dashboard/bookings?booking=${ID}`],
    ] as const) {
      expect(notificationDestination(notificationEventHref(entity, {}, ID))).toEqual({ kind: "web", path });
    }
    expect(notificationDestination(notificationEventHref("booking_request"))).toEqual({
      kind: "web",
      path: "/dashboard/bookings",
    });
    expect(notificationDestination(notificationEventHref("demand_interest_signal", { requestId: ID }, NOTICE_ID)))
      .toEqual({ kind: "web", path: `/dashboard/company/scouting?interestNotice=${NOTICE_ID}&request=${ID}#scouting-interest-notice` });
    expect(notificationDestination(notificationEventHref("demand_interest_response", {}, NOTICE_ID)))
      .toEqual({ kind: "web", path: `/dashboard/opportunities?interestNotice=${NOTICE_ID}#worker-interest-notice` });
  });

  it("no path, or a path that is not one, goes nowhere", () => {
    expect(notificationDestination(undefined)).toEqual({ kind: "none" });
    expect(notificationDestination("https://example.com/x")).toEqual({ kind: "none" });
  });

  it("preserves the focused saved-search address when the phone opens the website", () => {
    expect(notificationDestination(notificationEventHref("saved_search", { savedSearchId: ID }, NOTICE_ID)))
      .toEqual({ kind: "web", path: `/dashboard/opportunities?savedSearch=${ID}#saved-search-results` });
    expect(notificationDestination(notificationEventHref("saved_search", {}, NOTICE_ID)))
      .toEqual({ kind: "web", path: `/dashboard/opportunities?savedSearchNotice=${NOTICE_ID}#saved-search-results` });
  });
});
