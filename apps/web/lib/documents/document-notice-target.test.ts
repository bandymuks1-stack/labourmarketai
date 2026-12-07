import { describe, expect, it, beforeEach, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { notificationDestination } from "../../../mobile/src/notification-destination";
import { DocumentAckInbox } from "@/components/app/document-ack-inbox";
import { renderNotificationEmail } from "@/lib/email/notification-email";
import { notificationEventHref } from "@/lib/notifications/events";
import { getOrgDocumentRegister } from "./document-files";
import { listMyDocuments } from "./readiness";
import {
  documentNoticeHref,
  parseDocumentNoticeOrganization,
  parseDocumentNoticeTarget,
} from "./document-notice-target";

const fixture = vi.hoisted(() => ({
  client: vi.fn(),
  workerExpiry: vi.fn(),
  orgExpiry: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: fixture.client }));
vi.mock("@/lib/notifications/event-emitters", () => ({
  emitOrgDocumentExpiringNotifications: fixture.orgExpiry,
  emitWorkerDocumentExpiringNotifications: fixture.workerExpiry,
}));
vi.mock("@/lib/documents/document-file-actions", () => ({ acknowledgeDocumentAction: vi.fn() }));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

const ID = "14f719e8-e571-4fa4-8509-748e5aa3927e";
const USER = "48a397e8-4841-4a50-9ca7-c92531c433c9";
const ORG = "efc1756a-f2a4-4859-9489-43a79ac8d190";

function source(rows: unknown[]) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: rows, error: null }),
    maybeSingle: vi.fn().mockResolvedValue({ data: rows[0] ?? null, error: null }),
  };
  return query;
}

function session(tables: Record<string, ReturnType<typeof source>>) {
  const client = {
    from: vi.fn((name: string) => {
      const table = tables[name];
      if (!table) throw new Error(`Unexpected read of ${name}`);
      return table;
    }),
    rpc: vi.fn(),
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
  };
  fixture.client.mockResolvedValue(client);
  return client;
}

describe("exact Documents destinations from the stored entity", () => {
  it.each([
    ["document_ack_assigned", "document_acknowledgement", "ack"],
    ["document_ack_completed", "document_acknowledgement", "ack"],
    ["document_expiring", "worker_document", "workerDocument"],
    ["document_expiring", "org_document", "orgDocument"],
  ] as const)("opens %s / %s consistently on web and mobile", async (eventType, kind, query) => {
    const href = `/dashboard/documents?${query}=${ID}`;
    expect(notificationEventHref(kind, {}, ID.toUpperCase())).toBe(href);
    expect(notificationDestination(href, `event_${eventType}`)).toEqual({ kind: "web", path: href });
    expect(parseDocumentNoticeTarget({ [query]: ID })).toEqual({ kind, id: ID });
    const rendered = await renderNotificationEmail({ locale: "en", eventType, entityType: kind, entityId: ID });
    expect(rendered?.deepLink).toBe(`https://labourmarket.ai/en${href}`);
  });

  it("an org register notice names its organization's workspace (?org=) on web and mobile", async () => {
    const href = `/dashboard/documents?orgDocument=${ID}&org=${ORG}`;
    expect(notificationEventHref("org_document", { organizationId: ORG.toUpperCase() }, ID)).toBe(href);
    expect(notificationDestination(href, "event_document_expiring")).toEqual({ kind: "web", path: href });
    expect(parseDocumentNoticeOrganization({ orgDocument: ID, org: ORG })).toBe(ORG);
    const rendered = await renderNotificationEmail({
      locale: "en", eventType: "document_expiring", entityType: "org_document", entityId: ID,
      metadata: { organizationId: ORG },
    });
    expect(rendered?.deepLink).toBe(`https://labourmarket.ai/en${href}`);
    // Not a uuid, or not an org register entry: no `?org=`.
    expect(notificationEventHref("org_document", { organizationId: "x&ack=1" }, ID)).toBe(`/dashboard/documents?orgDocument=${ID}`);
    expect(documentNoticeHref("worker_document", ID, ORG)).toBe(`/dashboard/documents?workerDocument=${ID}`);
    expect(parseDocumentNoticeOrganization({ org: "nope" })).toBeNull();
  });

  it("keeps older links reachable and rejects conflicting or injected selectors", () => {
    expect(notificationEventHref("org_document", {}, "fake&ack=other")).toBe("/dashboard/documents");
    expect(notificationEventHref("document_acknowledgement")).toBe("/dashboard/documents");
    expect(parseDocumentNoticeTarget({ ack: [ID, ID] })?.id).toBeNull();
    expect(parseDocumentNoticeTarget({ workerDocument: ID, orgDocument: ID })?.id).toBeNull();
  });
});

describe("focused Documents reads and affordances", () => {
  beforeEach(() => vi.clearAllMocks());

  const file = { version: 3, original_filename: "original.pdf", org_documents: { title: "Exact document" } };

  it("gives the assignee only the matching version and its existing acknowledgement action", async () => {
    const table = source([{
      id: ID, assignee_profile_id: USER, document_file_id: ID,
      document_files: file, acknowledged_at: null,
    }]);
    session({ document_acknowledgements: table });
    const html = renderToStaticMarkup(await DocumentAckInbox({ locale: "en", ackId: ID }));
    expect(html).toContain("Exact document");
    expect(html).toContain("doc-ack-confirm");
    expect(html).toContain("stayOnAck");
    expect(table.eq).toHaveBeenCalledWith("id", ID);
    expect(table.or).toHaveBeenCalledWith(
      `assignee_profile_id.eq.${USER},and(assigned_by.eq.${USER},acknowledged_at.not.is.null)`,
    );
    expect(table.limit).toHaveBeenCalledWith(1);
  });

  it("renders an assigned-by receipt without showing an assignee action", async () => {
    session({ document_acknowledgements: source([{
      id: ID, assignee_profile_id: ORG, document_file_id: ID,
      document_files: file, acknowledged_at: "2026-11-04T11:30:00Z",
    }]) });
    const html = renderToStaticMarkup(await DocumentAckInbox({ locale: "en", ackId: ID }));
    expect(html).toContain("Exact document");
    expect(html).toContain("doc-ack-completed");
    expect(html).not.toContain("doc-ack-confirm");
    expect(html).not.toContain("/api/documents/file/");
  });

  it("gives identical denial for a missing assignment or an unreadable file", async () => {
    session({ document_acknowledgements: source([]) });
    const missing = renderToStaticMarkup(await DocumentAckInbox({ locale: "en", ackId: ID }));
    session({ document_acknowledgements: source([{
      id: ID, assignee_profile_id: ORG, document_file_id: ID,
      document_files: null, acknowledged_at: "2026-11-04T11:30:00Z",
    }]) });
    const unreadable = renderToStaticMarkup(await DocumentAckInbox({ locale: "en", ackId: ID }));
    expect(missing).toBe(unreadable);
    expect(unreadable).toContain("recordUnavailable");
    expect(unreadable).toContain('href="/dashboard/communication?support=access"');
    expect(unreadable).not.toContain(ID);
  });

  it("reports an unavailable acknowledgement read independently of missing or denied", async () => {
    const table = source([]);
    table.limit.mockRejectedValue(new Error("transient"));
    session({ document_acknowledgements: table });
    const html = renderToStaticMarkup(await DocumentAckInbox({ locale: "en", ackId: ID }));
    expect(html).toContain(">error<");
    expect(html).toContain('data-testid="record-notice-retry"');
    expect(html).not.toContain("notice.not_found");
  });

  it("selects the exact worker document under the caller's own worker without the country matrix", async () => {
    const documents = source([{ id: ID, document_type_slug: "a1", status: "ready", valid_until: "2026-12-01" }]);
    const client = session({ workers: source([{ id: USER }]), worker_documents: documents });
    expect(await listMyDocuments(ID)).toMatchObject({ kind: "ok", documents: [{ id: ID }], requirements: [] });
    expect(documents.eq.mock.calls).toEqual([["worker_id", USER], ["id", ID]]);
    expect(client.from.mock.calls).toEqual([["workers"], ["worker_documents"]]);
  });

  it("reads the exact current-organization document without read repair or new notification emission", async () => {
    const documents = source([{ id: ID, organization_id: ORG, title: "Current register document", approval_state: "submitted" }]);
    const files = source([]);
    Object.assign(files, { in: vi.fn().mockReturnThis() });
    const client = session({ org_documents: documents, document_files: files });
    expect(await getOrgDocumentRegister(ORG, undefined, ID)).toMatchObject({
      kind: "ok", entries: [{ document: { id: ID, title: "Current register document", approvalState: "submitted" } }],
    });
    expect(documents.eq.mock.calls).toEqual([["organization_id", ORG], ["id", ID]]);
    expect(documents.limit).toHaveBeenCalledWith(1);
    expect(client.rpc).not.toHaveBeenCalled();
    expect(fixture.orgExpiry).not.toHaveBeenCalled();
  });
});
