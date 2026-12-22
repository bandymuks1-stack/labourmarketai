import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ role: "owner", documents: 1, acks: [] as unknown[] }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () =>
    Object.assign((key: string, values?: Record<string, string | number>) => (values ? `${key} ${Object.values(values).join("/")}` : key), {
      has: () => false,
    }),
}));
vi.mock("@/components/app/access-refusal-notice", () => ({ recordRecoveryNotice: async () => null }));
vi.mock("@/components/app/workspace/displayed-workspace-field", () => ({ DisplayedWorkspaceField: () => null }));
vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyContext: async () => ({ kind: "ok", organizationId: "org", organizationName: "Org", role: state.role }),
}));
vi.mock("@/lib/company/memberships", () => ({
  listOrganizationMembers: async () => ({
    kind: "ok",
    members: [
      { profileId: "p1", fullName: "Ona", email: null, status: "active" },
      { profileId: "p2", fullName: "Jonas", email: null, status: "ended" },
    ],
  }),
}));
vi.mock("@/lib/objects/objects", () => ({ getOrgWorkObjects: async () => ({ kind: "error" }) }));
vi.mock("@/lib/documents/document-file-actions", () => ({ uploadOrgDocumentFileAction: async () => {} }));
vi.mock("@/lib/documents/org-document-actions", () => ({
  archiveOrgDocumentAction: async () => {},
  assignDocumentAckAction: async () => {},
  createOrgDocumentAction: async () => {},
  revokeOrgDocumentAction: async () => {},
  setOrgDocumentRetentionAction: async () => {},
  submitOrgDocumentForApprovalAction: async () => {},
}));
vi.mock("@/lib/notifications/domain-emitters", () => ({
  emitOrgDocumentExpiringNotifications: () => {},
  emitWorkerDocumentExpiringNotifications: () => {},
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      const file = (id: string, version: number, superseded_at: string | null) => ({
        id, scope: "organization", worker_document_id: null, org_document_id: "d0", version,
        original_filename: `rules-${version}.pdf`, mime_type: "application/pdf", byte_size: 2048,
        uploaded_at: `2026-0${version}-01T10:00:00Z`, superseded_at,
      });
      const data =
        table === "org_documents"
          ? Array.from({ length: state.documents }, (_, i) => ({
              id: `d${i}`, organization_id: "org", document_type_slug: "org_policy", title: `Rules ${i}`,
              status: "active", classification: "standard", created_at: "2026-01-01T10:00:00Z",
            }))
          : table === "document_files"
            ? [file("f1", 1, "2026-02-01T10:00:00Z"), file("f2", 2, null)]
            : table === "document_acknowledgements"
              ? state.acks
              : [];
      const query: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "is", "or", "not", "gt", "lte", "order", "limit"]) query[m] = () => query;
      query.then = (done: (r: unknown) => unknown) => Promise.resolve({ data, error: null }).then(done);
      return query;
    },
  }),
}));

import { OrgDocumentsRegister } from "@/components/app/org-documents-register";
import { LinkedDocuments } from "@/components/app/linked-documents";
import { EMPTY_ORG_REGISTER_FILTERS } from "@/lib/documents/document-file-model";

/** Owner order 2026-12-22: a document count opens the documents it counts. */
const register = async () =>
  renderToStaticMarkup(
    createElement("div", null, await OrgDocumentsRegister({ locale: "en", filters: EMPTY_ORG_REGISTER_FILTERS } as never)),
  );
const block = (html: string, testId: string) =>
  new RegExp(`<details[^>]*data-testid="${testId}".*?</details>`).exec(html)?.[0] ?? "";

beforeEach(() => {
  state.role = "owner";
  state.documents = 1;
  state.acks = [
    { document_file_id: "f2", assignee_profile_id: "p1", required_by: "2026-03-01", acknowledged_at: null },
    { document_file_id: "f2", assignee_profile_id: "p2", required_by: null, acknowledged_at: "2026-02-10T08:00:00Z" },
  ];
});

describe("the register's own counts", () => {
  it("the versions open every version's file, newest first", async () => {
    const versions = block(await register(), "org-document-versions");
    expect(versions).toContain("<summary");
    expect([...versions.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "/api/documents/file/f2",
      "/api/documents/file/f1",
    ]);
  });

  it("the confirmations open who confirmed and who has not, former members too", async () => {
    const acks = block(await register(), "org-document-ack-progress");
    expect(acks).toContain("ackProgress 1/2");
    expect(acks).toMatch(/data-confirmed="false".*Ona.*requiredBy/);
    expect(acks).toMatch(/data-confirmed="true".*Jonas.*confirmedAt/);
  });

  it("a member who does not manage the register sees the figure and no names", async () => {
    state.role = "member";
    const html = await register();
    expect(html).toContain("ackProgress 1/2");
    expect(html).not.toMatch(/org-document-ack-person|Ona|Jonas/);
  });
});

it("the documents beyond the first twenty open where they are counted", async () => {
  state.documents = 23;
  const html = renderToStaticMarkup(await LinkedDocuments({ organizationId: "org", scope: { kind: "project", projectId: "p" } }));
  expect(html).toContain("<summary");
  expect(block(html, "linked-documents-rest").match(/data-testid="linked-document"/g)).toHaveLength(3);
});
