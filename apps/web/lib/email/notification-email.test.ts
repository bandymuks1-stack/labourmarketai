import { describe, expect, it } from "vitest";

import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import { defaultLocale } from "@/lib/i18n/config";
import { notificationEmailLocale, renderNotificationEmail } from "./notification-email";

/**
 * Notification email renderer — the load-bearing claims:
 *   1. the subject is the SAME localized copy the bell renders
 *      (auth.notifications.types.event_*), never a raw enum;
 *   2. the deep link is ABSOLUTE on the canonical origin and points at the
 *      entity's canonical surface (the bell's href map);
 *   3. unknown entity types fall back to the activity centre — a link to
 *      nowhere never ships;
 *   4. the body always carries the settings link (consent hygiene: every
 *      notification email says where to stop them).
 */

describe("renderNotificationEmail", () => {
  it.each([
    ["work_task_assigned", "work_task", "/dashboard/tasks?task=ID#task-ID"],
    ["workflow_decided", "workflow_instance", "/dashboard/network?area=approvals&instance=ID#approvals"],
  ])("retains the exact entity address for %s", async (eventType, entityType, path) => {
    const entityId = "f02b8d6b-4f8f-494b-99c3-284af789de6c";
    const rendered = await renderNotificationEmail({ eventType, entityType, entityId, locale: "lt" });
    const expected = `${CANONICAL_ORIGIN}/lt${path.replaceAll("ID", entityId)}`;
    expect(rendered?.deepLink).toBe(expected);
    expect(rendered?.text).toContain(expected);
  });

  it("uses the verified target metadata for demand interests and journal decisions", async () => {
    const id = "f02b8d6b-4f8f-494b-99c3-284af789de6c";
    const signal = "19d717bf-a45c-41af-b86d-7764a4bc796b";
    const demand = await renderNotificationEmail({
      eventType: "demand_interest_expressed", entityType: "demand_interest_signal",
      entityId: signal, metadata: { requestId: id }, locale: "en",
    });
    const response = await renderNotificationEmail({
      eventType: "demand_interest_reviewed", entityType: "demand_interest_response",
      entityId: signal, locale: "en",
    });
    const journal = await renderNotificationEmail({
      eventType: "journal_review_decided", entityType: "journal_entry",
      metadata: { decision: "approved", journalEntryId: id }, locale: "en",
    });
    expect(demand?.deepLink).toBe(`${CANONICAL_ORIGIN}/en/dashboard/company/scouting?interestNotice=${signal}&request=${id}#scouting-interest-notice`);
    expect(response?.deepLink).toBe(`${CANONICAL_ORIGIN}/en/dashboard/opportunities?interestNotice=${signal}#worker-interest-notice`);
    expect(journal?.deepLink).toBe(`${CANONICAL_ORIGIN}/en/dashboard/journal?entry=${id}#journal-focused-records`);
  });

  it("renders the bell's own copy with an absolute canonical deep link (en)", async () => {
    const rendered = await renderNotificationEmail({
      eventType: "absence_approved",
      entityType: "worker_absence",
      locale: "en",
    });
    expect(rendered).not.toBeNull();
    expect(rendered!.subject).toBe("Your absence was approved");
    expect(rendered!.deepLink).toBe(
      `${CANONICAL_ORIGIN}/en/dashboard/absences`,
    );
    expect(rendered!.text).toContain(rendered!.deepLink);
    // Consent hygiene: the settings surface is always referenced.
    expect(rendered!.text).toContain(
      `${CANONICAL_ORIGIN}/en/dashboard/account`,
    );
  });

  it("gives new and older saved-search emails the same focused destination as the bell", async () => {
    const entityId = "f02b8d6b-4f8f-494b-99c3-284af789de6c";
    const savedSearchId = "19d717bf-a45c-41af-b86d-7764a4bc796b";
    const input = { eventType: "saved_search_match", entityType: "saved_search", entityId, locale: "lt" };
    const current = await renderNotificationEmail({ ...input, metadata: { savedSearchId } });
    const historical = await renderNotificationEmail(input);
    expect(current?.deepLink).toBe(`${CANONICAL_ORIGIN}/lt/dashboard/opportunities?savedSearch=${savedSearchId}#saved-search-results`);
    expect(historical?.deepLink).toBe(`${CANONICAL_ORIGIN}/lt/dashboard/opportunities?savedSearchNotice=${entityId}#saved-search-results`);
  });

  it("defaults to the platform default locale when none is given, and to English for an unrouted one", async () => {
    const rendered = await renderNotificationEmail({
      eventType: "booking_proposed",
      entityType: "booking_request",
    });
    expect(rendered).not.toBeNull();
    // defaultLocale is lt — the deep link carries it.
    expect(rendered!.deepLink).toBe(
      `${CANONICAL_ORIGIN}/lt/dashboard/bookings`,
    );
    const inactive = await renderNotificationEmail({
      eventType: "booking_proposed",
      entityType: "booking_request",
      locale: "xx",
    });
    // A stored but unrouted language reads English, like the pages
    // (lib/i18n/entry-locale.ts) — never Lithuanian (chat audit 2026-11-11).
    expect(inactive!.deepLink).toBe(
      `${CANONICAL_ORIGIN}/en/dashboard/bookings`,
    );
  });

  it("an unknown event type renders the neutral generic label, never the enum", async () => {
    const rendered = await renderNotificationEmail({
      eventType: "something_new_the_catalogue_does_not_know",
      entityType: "booking_request",
      locale: "en",
    });
    expect(rendered).not.toBeNull();
    expect(rendered!.subject).toBe("Notification");
    expect(rendered!.subject).not.toContain("something_new");
  });

  it("an unknown entity type deep-links the activity centre (never a dead link)", async () => {
    const rendered = await renderNotificationEmail({
      eventType: "weekly_digest",
      entityType: "not_a_known_entity",
      locale: "en",
    });
    expect(rendered!.deepLink).toBe(
      `${CANONICAL_ORIGIN}/en/dashboard/activity`,
    );
  });
});

describe("notificationEmailLocale (chat audit 2026-11-11, defect 5)", () => {
  it("keeps a routed locale, region tags resolve to their base", () => {
    expect(notificationEmailLocale("lt")).toBe("lt");
    expect(notificationEmailLocale("en-GB")).toBe("en");
    expect(notificationEmailLocale("PL")).toBe("pl");
  });

  it("a stored but unrouted language reads English, never Lithuanian", () => {
    expect(notificationEmailLocale("da")).toBe("en");
    expect(notificationEmailLocale("fi")).toBe("en");
  });

  it("no stored locale keeps the platform default", () => {
    expect(notificationEmailLocale(null)).toBe(defaultLocale);
    expect(notificationEmailLocale(undefined)).toBe(defaultLocale);
    expect(notificationEmailLocale("  ")).toBe(defaultLocale);
  });
});
