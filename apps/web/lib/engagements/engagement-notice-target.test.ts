import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";

import { EndedEngagementNotice } from "@/app/[locale]/dashboard/network/ended-engagement-notice";
import { renderNotificationEmail } from "@/lib/email/notification-email";
import { notificationEventHref } from "@/lib/notifications/events";
import { notificationDestination } from "../../../mobile/src/notification-destination";
import { loadEndedEngagementForNotice } from "./engagements-result";

const fixture = vi.hoisted(() => ({
  client: vi.fn(),
  context: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: fixture.client }));
vi.mock("@/lib/company/employer-company-context", () => ({ resolveEmployerCompanyContext: fixture.context }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

const ID = "14f719e8-e571-4fa4-8509-748e5aa3927e";
const USER = "48a397e8-4841-4a50-9ca7-c92531c433c9";
const COMPANY = "efc1756a-f2a4-4859-9489-43a79ac8d190";
const OTHER = "143964e3-8e9f-4102-99bb-776c28442b48";
const row = {
  id: ID, status: "ended", company_id: COMPANY, worker_id: OTHER,
  started_at: "2026-04-01T00:00:00Z", ended_at: "2026-10-02T00:00:00Z",
  companies: { display_name: "Company label" },
  workers: { profile_id: USER, display_name: "Worker label" },
};

function session(record: object | null, permitCompany?: boolean) {
  const table = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: record, error: null }),
  };
  const client = {
    from: vi.fn().mockReturnValue(table),
    rpc: vi.fn().mockResolvedValue({ data: permitCompany, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
  };
  fixture.client.mockResolvedValue(client);
  return { client, table };
}

describe("engagement event IDs differ by the stored event type", () => {
  it.each([
    ["engagement_created", `/dashboard/bookings?booking=${ID}`],
    ["engagement_ended", `/dashboard/network?engagement=${ID}`],
  ] as const)("%s opens the actual stored target on web, email and native handoff", async (eventType, path) => {
    expect(notificationEventHref("engagement", {}, ID.toUpperCase(), eventType)).toBe(path);
    expect(notificationDestination(path, `event_${eventType}`)).toEqual({ kind: "web", path });
    expect((await renderNotificationEmail({ eventType, entityType: "engagement", entityId: ID, locale: "en" }))?.deepLink)
      .toBe(`https://labourmarket.ai/en${path}`);
  });

  it("preserves the fallback when the event type is unknown or id is malformed", () => {
    expect(notificationEventHref("engagement", {}, ID)).toBe("/dashboard/bookings");
    expect(notificationEventHref("engagement", {}, ID, "booking_declined")).toBe("/dashboard/bookings");
    expect(notificationEventHref("engagement", {}, "bad?record=other", "engagement_ended")).toBe("/dashboard/bookings");
  });

  it("passes the persisted event type through the activity, consequence and bell readers", () => {
    for (const path of ["lib/home/home-state.ts", "lib/home/consequence-trace.ts", "lib/notifications/spine.ts"]) {
      expect(readFileSync(path, "utf8")).toContain("notificationEventHref(e.entityType, e.metadata, e.entityId, e.eventType)");
    }
  });
});

describe("ended engagement access and readback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixture.context.mockResolvedValue({ kind: "unavailable", reason: "personal-workspace" });
  });

  it("shows only the exact ended engagement and stored date to its own worker", async () => {
    const { client, table } = session(row);
    const html = renderToStaticMarkup(await EndedEngagementNotice({ engagementId: ID, backLabel: "Network" }));
    expect(html).toContain("Company label");
    expect(html).toContain("2026-10-02");
    expect(html).toContain('data-status="ended"');
    expect(html).toContain('href="/dashboard/network"');
    expect(html).not.toContain("engagement-end-confirm");
    expect(html).not.toContain("Worker label");
    expect(table.eq.mock.calls).toEqual([["id", ID], ["status", "ended"]]);
    expect(fixture.context).not.toHaveBeenCalled();
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("requires both the active employer company and its own authority for the company readback", async () => {
    const { client } = session({ ...row, workers: { ...row.workers, profile_id: OTHER } }, true);
    fixture.context.mockResolvedValue({ kind: "ok", companyId: COMPANY, role: "owner" });
    expect(await loadEndedEngagementForNotice(ID))
      .toMatchObject({ kind: "engagements", rows: [{ viewerSide: "company", counterpartyName: "Worker label" }] });
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith("owns_company", { c: COMPANY });
  });

  it("rejects an incidental RLS read from other contexts and a same-context actor without owning authority", async () => {
    const readByOtherParty = { ...row, workers: { ...row.workers, profile_id: OTHER } };
    const { client } = session(readByOtherParty, true);
    fixture.context.mockResolvedValue({ kind: "ok", companyId: OTHER, role: "owner" });
    expect(await loadEndedEngagementForNotice(ID)).toEqual({ kind: "empty" });
    expect(client.rpc).not.toHaveBeenCalled();
    fixture.context.mockResolvedValue({ kind: "ok", companyId: COMPANY, role: "manager" });
    expect(await loadEndedEngagementForNotice(ID)).toEqual({ kind: "empty" });
    expect(client.rpc).not.toHaveBeenCalled();
    session(readByOtherParty, false);
    fixture.context.mockResolvedValue({ kind: "ok", companyId: COMPANY, role: "owner" });
    expect(await loadEndedEngagementForNotice(ID)).toEqual({ kind: "empty" });
  });

  it("denies active, foreign-id and detached-worker records indistinguishably from missing", async () => {
    for (const record of [{ ...row, status: "active" }, { ...row, id: OTHER }, { ...row, worker_id: null }, null]) {
      session(record);
      expect(await loadEndedEngagementForNotice(ID)).toEqual({ kind: "empty" });
    }
    expect(await loadEndedEngagementForNotice("bad?company=other")).toEqual({ kind: "empty" });
  });

  it("shows retry alongside a read failure while revealing no row", async () => {
    const { table } = session(null);
    table.maybeSingle.mockResolvedValue({ data: null, error: { code: "connection_error" } });
    const html = renderToStaticMarkup(await EndedEngagementNotice({ engagementId: ID, backLabel: "Network" }));
    expect(html).toContain("engagementsBlocked");
    expect(html).toContain('data-testid="record-notice-retry"');
    expect(html).not.toContain('data-status="ended"');
  });

  it("offers the same access-help form for a missing record and an inaccessible record", async () => {
    for (const record of [null, { ...row, status: "active" }]) {
      session(record);
      const html = renderToStaticMarkup(await EndedEngagementNotice({ engagementId: ID, backLabel: "Network" }));
      expect(html).toContain("recordUnavailable");
      expect(html).toContain('href="/dashboard/communication?support=access"');
      expect(html).not.toContain(ID);
      expect(html).not.toContain("Company label");
    }
  });
});
