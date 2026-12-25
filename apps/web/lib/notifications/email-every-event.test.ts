import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * EVERY NOTIFICATION EVENT TYPE -> ONE E-MAIL, IN THE RECIPIENT'S LANGUAGE,
 * LINKING TO THE RIGHT SCREEN (register 5.7, journey matrix N05).
 *
 * Until now the mail was proven for four types only (job_alert,
 * saved_search_match, weekly_digest, invitation_accepted - the isolated
 * notifications walk). This drives the REAL dispatcher
 * (`maybeDispatchNotificationEmail`), the REAL renderer and the REAL href map
 * for all 32 types, and captures the outbox payload at the transport seam.
 * Nothing is sent: the transport and the send ledger are the only fakes.
 *
 * Asserted for each type:
 *   - the mail goes to the recipient's own `profiles.email`, nobody else;
 *   - the subject is the bell's catalogue string in the recipient's stored
 *     `profiles.locale`, for EVERY routed locale; an unrouted stored language
 *     reads English (never Lithuanian), region tags fold to the language;
 *   - the deep link is absolute on the canonical origin, carries the same
 *     locale, opens the screen named below (never the activity fallback),
 *     names the entity it is about, and that route exists on disk;
 *   - the body carries the same link and the settings link (consent hygiene).
 *
 * The table is a Record over the event-type union: a new type without a row
 * here is a compile error, so the coverage cannot silently shrink again.
 */

const sent: Array<{ to: string; subject: string; text: string }> = [];

vi.mock("@/lib/email/transactional", () => ({
  isTransactionalEmailPathActive: () => true,
  sendTransactionalEmail: async (msg: { to: string; subject: string; text: string }) => {
    sent.push(msg);
    return { status: "sent" };
  },
}));
vi.mock("@/lib/email/send-ledger-store", () => ({
  reserveEmailSend: async () => ({ allowed: true }),
}));

import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import { activeLocales } from "@/lib/i18n/config";
import {
  NOTIFICATION_EMAIL_INCAPABLE_TYPES,
  maybeDispatchNotificationEmail,
} from "./email-dispatch";
import {
  NOTIFICATION_EVENT_TYPES,
  notificationRenderedType,
  type NotificationEntityType,
  type NotificationEventMetadata,
  type NotificationEventType,
} from "./events";
import type { NotificationPreferenceRow } from "./notification-preferences";

const APP_ROOT = join(__dirname, "..", "..");
const RECIPIENT = "11111111-1111-4111-8111-111111111111";
const ADDRESS = "recipient@mail.invalid";
const ENTITY = "f02b8d6b-4f8f-494b-99c3-284af789de6c";
const TARGET = "19d717bf-a45c-41af-b86d-7764a4bc796b";
const ORG = "2b0c3c1e-6c55-4b7e-9d1e-7f1d9a0c1a11";

type Row = {
  readonly entityType: NotificationEntityType;
  readonly metadata?: NotificationEventMetadata;
  /** The screen the e-mail must open (pathname, no locale). */
  readonly screen: string;
  /** The id the link must carry so the screen opens on THIS item; null when
   *  the screen is the item (an ended link has nothing left to open). */
  readonly carries: string | null;
};

/** What each emitter writes (lib/notifications/event-emitters.ts). */
const EVERY_EVENT: Record<NotificationEventType, Row> = {
  booking_proposed: { entityType: "booking_request", screen: "/dashboard/bookings", carries: ENTITY },
  booking_accepted: { entityType: "booking_request", screen: "/dashboard/bookings", carries: ENTITY },
  booking_declined: { entityType: "booking_request", screen: "/dashboard/bookings", carries: ENTITY },
  booking_withdrawn: { entityType: "booking_request", screen: "/dashboard/bookings", carries: ENTITY },
  absence_requested: { entityType: "worker_absence", screen: "/dashboard/absences", carries: ENTITY },
  absence_approved: { entityType: "worker_absence", screen: "/dashboard/absences", carries: ENTITY },
  absence_rejected: { entityType: "worker_absence", screen: "/dashboard/absences", carries: ENTITY },
  engagement_created: { entityType: "engagement", screen: "/dashboard/bookings", carries: ENTITY },
  engagement_ended: { entityType: "engagement", screen: "/dashboard/network", carries: ENTITY },
  workflow_step_pending: { entityType: "workflow_instance", screen: "/dashboard/network", carries: ENTITY },
  workflow_decided: { entityType: "workflow_instance", screen: "/dashboard/network", carries: ENTITY },
  workflow_delegated: { entityType: "workflow_instance", screen: "/dashboard/network", carries: ENTITY },
  workflow_escalated: { entityType: "workflow_instance", screen: "/dashboard/network", carries: ENTITY },
  document_ack_assigned: { entityType: "document_acknowledgement", screen: "/dashboard/documents", carries: ENTITY },
  document_ack_completed: { entityType: "document_acknowledgement", screen: "/dashboard/documents", carries: ENTITY },
  document_expiring: {
    entityType: "org_document",
    metadata: { organizationId: ORG },
    screen: "/dashboard/documents",
    carries: ENTITY,
  },
  work_task_assigned: { entityType: "work_task", screen: "/dashboard/tasks", carries: ENTITY },
  demand_interest_expressed: {
    entityType: "demand_interest_signal",
    metadata: { requestId: TARGET },
    screen: "/dashboard/company/scouting",
    carries: ENTITY,
  },
  demand_interest_reviewed: {
    entityType: "demand_interest_response",
    screen: "/dashboard/opportunities",
    carries: ENTITY,
  },
  weekly_digest: {
    entityType: "weekly_digest",
    metadata: { focus: "profile_completion" },
    screen: "/dashboard/profile",
    carries: null,
  },
  saved_search_match: {
    entityType: "saved_search",
    metadata: { savedSearchId: TARGET },
    screen: "/dashboard/opportunities",
    carries: TARGET,
  },
  invitation_accepted: { entityType: "invitation", screen: "/dashboard/network", carries: ENTITY },
  job_alert: {
    entityType: "public_vacancy",
    metadata: { vacancyId: TARGET, title: "Tiler" },
    screen: `/jobs/${TARGET}`,
    carries: TARGET,
  },
  message_received: {
    entityType: "conversation",
    metadata: { conversationId: TARGET },
    screen: `/dashboard/communication/${TARGET}`,
    carries: TARGET,
  },
  journal_review_decided: {
    entityType: "journal_entry",
    metadata: { decision: "approved", journalEntryId: TARGET },
    screen: "/dashboard/journal",
    carries: TARGET,
  },
  history_link_offered: { entityType: "organization_person", screen: "/dashboard/profile", carries: ENTITY },
  history_link_ended: { entityType: "organization_person", screen: "/dashboard/profile", carries: null },
  history_link_withdrawn: {
    entityType: "organization_person",
    metadata: { organizationId: ORG },
    screen: "/dashboard/company/people",
    carries: ORG,
  },
  team_offer_received: {
    entityType: "team_demand_offer",
    metadata: { requestId: TARGET },
    screen: "/dashboard/company/scouting",
    carries: ENTITY,
  },
  team_offer_answered: {
    entityType: "team_demand_offer_response",
    metadata: { decision: "accepted" },
    screen: "/dashboard/company/people",
    carries: ENTITY,
  },
  candidate_offer_received: {
    entityType: "agency_candidate_offer",
    metadata: { requestId: TARGET },
    screen: "/dashboard/company/scouting",
    carries: ENTITY,
  },
  candidate_offer_answered: {
    entityType: "agency_candidate_offer_response",
    metadata: { decision: "declined" },
    screen: "/dashboard/company/partners",
    carries: ENTITY,
  },
};

type Tree = Record<string, unknown>;
const catalogues = new Map<string, Tree>();
function catalogue(locale: string): Tree {
  let tree = catalogues.get(locale);
  if (!tree) {
    tree = JSON.parse(readFileSync(join(APP_ROOT, "messages", `${locale}.json`), "utf8")) as Tree;
    catalogues.set(locale, tree);
  }
  return tree;
}
function typeCopy(locale: string, key: string): string | undefined {
  const types = ((catalogue(locale).auth as Tree | undefined)?.notifications as Tree | undefined)?.types as
    | Record<string, unknown>
    | undefined;
  const value = types?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** A page exists for `pathname` under app/[locale]: literal segments, dynamic
 *  `[param]` folders and transparent `(group)` folders, like the router. */
function routeExists(pathname: string): boolean {
  const walk = (dir: string, rest: readonly string[]): boolean => {
    if (!existsSync(dir)) return false;
    const entries = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
    if (rest.length === 0) {
      if (existsSync(join(dir, "page.tsx")) || existsSync(join(dir, "page.ts"))) return true;
    } else {
      const [head, ...tail] = rest;
      if (entries.some((e) => e.name === head) && walk(join(dir, head!), tail)) return true;
      for (const e of entries) {
        if (/^\[[^.\]]+\]$/.test(e.name) && walk(join(dir, e.name), tail)) return true;
      }
    }
    return entries.some((e) => /^\(.+\)$/.test(e.name) && walk(join(dir, e.name), rest));
  };
  return walk(join(APP_ROOT, "app", "[locale]"), pathname.split("/").filter(Boolean));
}

function fakeAdmin(profile: { email: string | null; locale: string | null }) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: profile, error: null }),
  };
  return { from: () => chain } as never;
}

function optedIn(type: string): readonly NotificationPreferenceRow[] {
  return [{ notificationType: type, channel: "email", enabled: true }];
}

async function mail(type: NotificationEventType, storedLocale: string | null) {
  const row = EVERY_EVENT[type];
  sent.length = 0;
  const outcome = await maybeDispatchNotificationEmail(
    fakeAdmin({ email: ADDRESS, locale: storedLocale }),
    {
      recipientProfileId: RECIPIENT,
      eventType: type,
      entityType: row.entityType,
      entityId: ENTITY,
      metadata: row.metadata,
    },
    optedIn(type),
  );
  return { outcome, out: [...sent] };
}

beforeEach(() => {
  sent.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("every notification event type produces its e-mail", () => {
  it("the table covers all 32 types the product can emit", () => {
    expect(Object.keys(EVERY_EVENT).sort()).toEqual([...NOTIFICATION_EVENT_TYPES].sort());
    expect(NOTIFICATION_EVENT_TYPES).toHaveLength(32);
  });

  for (const type of NOTIFICATION_EVENT_TYPES) {
    const row = EVERY_EVENT[type];

    it(`${type}: one mail to the recipient, linked to ${row.screen}, in every routed locale`, async () => {
      expect(routeExists(row.screen), `${row.screen} is a real page`).toBe(true);
      for (const locale of activeLocales) {
        const { outcome, out } = await mail(type, locale);
        expect(outcome, `${type}/${locale}`).toEqual({ kind: "sent" });
        expect(out, `${type}/${locale}: exactly one mail`).toHaveLength(1);
        const m = out[0]!;
        expect(m.to).toBe(ADDRESS);

        const key = notificationRenderedType(type, row.metadata);
        const expected = typeCopy(locale, key) ?? typeCopy(locale, `event_${type}`);
        expect(expected, `${locale} has copy for ${key}`).toBeTruthy();
        expect(m.subject, `${type}/${locale}: the bell's own words`).toBe(expected);

        const link = m.text.match(new RegExp(`${CANONICAL_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[^\\s]+`))?.[0];
        expect(link, `${type}/${locale}: the body carries an absolute link`).toBeTruthy();
        const url = new URL(link!);
        expect(url.origin).toBe(CANONICAL_ORIGIN);
        expect(url.pathname, `${type}/${locale}: opens the right screen`).toBe(`/${locale}${row.screen}`);
        expect(url.pathname).not.toContain("/dashboard/activity");
        if (row.carries) {
          expect(link, `${type}/${locale}: names the item it is about`).toContain(row.carries);
        }
        expect(m.text, "settings link (consent hygiene)").toContain(`${CANONICAL_ORIGIN}/${locale}/dashboard/account`);
      }
    });
  }

  it("an unrouted stored language reads English; a region tag folds to its language; no stored locale is the default", async () => {
    for (const type of ["booking_proposed", "message_received", "invitation_accepted"] as const) {
      for (const [stored, locale] of [["no", "en"], ["uk", "en"], ["lt-LT", "lt"], ["pl_PL", "pl"], [null, "lt"]] as const) {
        const { out } = await mail(type, stored);
        expect(out).toHaveLength(1);
        expect(out[0]!.subject).toBe(typeCopy(locale, notificationRenderedType(type, EVERY_EVENT[type].metadata)));
        expect(out[0]!.text).toContain(`${CANONICAL_ORIGIN}/${locale}${EVERY_EVENT[type].screen}`);
      }
    }
  });

  it("every one of the 12 catalogues names every event type (no English or raw-enum fallback when a locale is routed)", () => {
    const files = readdirSync(join(APP_ROOT, "messages")).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(12);
    const missing: string[] = [];
    for (const f of files) {
      const locale = f.replace(/\.json$/, "");
      for (const type of NOTIFICATION_EVENT_TYPES) {
        if (!typeCopy(locale, `event_${type}`)) missing.push(`${locale}:${type}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("no consent, no mail - for every type (e-mail stays opt-in)", async () => {
    for (const type of NOTIFICATION_EVENT_TYPES) {
      const row = EVERY_EVENT[type];
      const outcome = await maybeDispatchNotificationEmail(
        fakeAdmin({ email: ADDRESS, locale: "en" }),
        { recipientProfileId: RECIPIENT, eventType: type, entityType: row.entityType, entityId: ENTITY, metadata: row.metadata },
        [],
      );
      expect(outcome, type).toEqual({ kind: "channel_disabled" });
    }
    expect(sent).toEqual([]);
  });

  it("document_expiring is the one type with no e-mail hop, and says so (its e-mail toggle is hidden)", () => {
    // Its only emitters are the read-time document paths, which insert
    // directly and never call the dispatcher; its copy and link above are
    // what the bell shows. Any other type added here would hide a promised mail.
    expect([...NOTIFICATION_EMAIL_INCAPABLE_TYPES]).toEqual(["document_expiring"]);
  });
});
