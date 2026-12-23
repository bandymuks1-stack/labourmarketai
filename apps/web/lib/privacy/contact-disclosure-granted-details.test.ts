import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * After a worker's grant the company sees the granted values under the same
 * "granted" status, and only while the grant is live: every read goes through
 * the two ledger-checked functions of 20261223090000, never a contact column.
 */
type Rpc = { data: unknown; error: { code?: string } | null };
let answers: Record<string, Rpc> = {};
let rpcCalls: { name: string; args: unknown }[] = [];
const selects: string[] = [];

const supabase = {
  auth: { getUser: async () => ({ data: { user: { id: "owner-1" } } }) },
  rpc: async (name: string, args: unknown) => {
    rpcCalls.push({ name, args });
    return answers[name] ?? { data: null, error: { code: "PGRST202" } };
  },
  from() {
    const chain: Record<string, unknown> = {};
    for (const m of ["eq", "order"]) chain[m] = () => chain;
    chain.select = (columns: string) => (selects.push(columns), chain);
    chain.then = (resolve: (v: unknown) => unknown) =>
      resolve({
        data: [{ id: "ask-1", worker_id: "worker-1", status: "accepted", expires_at: null, organization_id: "org-1" }],
        error: null,
      });
    return chain;
  },
};

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase }));
vi.mock("@/lib/company/stale-workspace", () => ({ refuseStaleWorkspace: async () => undefined }));
vi.mock("@/lib/company/employer-company-context", () => ({ requireEmployerCompany: async () => ({ ok: false }) }));
vi.mock("@/components/app/workspace/displayed-workspace-field", () => ({ useDisplayedWorkspaceId: () => "ws-1" }));

import { RequestContactDetailsButton } from "@/components/app/request-contact-details-button";
import { getScoutingContactRequestStates, type SharedDetails } from "./contact-disclosure-actions";

const CONTACT = "get_disclosed_contact_details_v1";
const LINKS = "list_disclosed_external_profiles_v1";
const state = async () => (await getScoutingContactRequestStates("need-1")).byWorker["worker-1"];

beforeEach(() => {
  rpcCalls = [];
  selects.length = 0;
  answers = {
    employer_disclosure_granted_v1: { data: true, error: null },
    [CONTACT]: { data: [{ full_name: " Example Person ", phone: null, email: "person@example.test" }], error: null },
    [LINKS]: {
      data: [
        { id: "l-1", platform: "github", url: "https://github.com/example" },
        { id: "l-2", platform: "github", url: "javascript:alert(1)" },
        { id: "l-3", platform: "unknown", url: "https://example.test/x" },
      ],
      error: null,
    },
  };
});

describe("what a company reads after the worker's grant", () => {
  it("the granted values, for that worker, organization and need", async () => {
    const s = await state();
    expect(s?.disclosureGranted).toBe(true);
    expect(s?.shared).toEqual({
      fullName: "Example Person",
      phone: null,
      email: "person@example.test",
      links: [{ id: "l-1", platform: "github", url: "https://github.com/example" }],
    });
    for (const name of [CONTACT, LINKS]) {
      expect(rpcCalls.find((c) => c.name === name)?.args).toEqual({
        p_worker_id: "worker-1",
        p_organization_id: "org-1",
        p_request_id: "need-1",
      });
    }
    expect(selects.join()).not.toMatch(/phone|email|full_name/);
  });

  it("without a live grant nothing is read and nothing is returned", async () => {
    answers.employer_disclosure_granted_v1 = { data: false, error: null };
    const s = await state();
    expect(s?.disclosureGranted).toBe(false);
    expect(s?.shared).toBeNull();
    expect(rpcCalls.map((c) => c.name)).toEqual(["employer_disclosure_granted_v1"]);
  });

  it("before the migration the granted status stands and no value is shown", async () => {
    delete answers[CONTACT];
    delete answers[LINKS];
    const s = await state();
    expect(s?.disclosureGranted).toBe(true);
    expect(s?.shared).toEqual({ fullName: null, phone: null, email: null, links: [] });
  });
});

describe("the candidate card", () => {
  const labels = new Proxy({}, { get: (_t, k) => String(k) }) as Parameters<typeof RequestContactDetailsButton>[0]["labels"];
  const shared: SharedDetails = {
    fullName: "Example Person",
    phone: "+000 11 22",
    email: "person@example.test",
    links: [{ id: "l-1", platform: "github", url: "https://github.com/example" }],
  };
  const html = (disclosureGranted: boolean) =>
    renderToStaticMarkup(
      createElement(RequestContactDetailsButton, {
        locale: "en", requestId: "need-1", workerId: "worker-1", requestRowId: "ask-1",
        currentStatus: "accepted", disclosureGranted, shared, modelApplied: true, labels,
      }),
    );

  it("shows the values under the granted status", () => {
    const out = html(true);
    expect(out).toContain('data-disclosure-granted="true"');
    expect(out).toContain("Example Person");
    expect(out).toContain('href="tel:+0001122"');
    expect(out).toContain('href="mailto:person@example.test"');
    expect(out).toContain('href="https://github.com/example" target="_blank" rel="noopener noreferrer nofollow"');
  });

  it("an accepted ask without the grant shows none of them", () => {
    const out = html(false);
    expect(out).toContain('data-disclosure-granted="false"');
    expect(out).not.toMatch(/Example Person|tel:|mailto:|github/);
  });
});
