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
let shareableLinks = 0;

const supabase = {
  auth: { getUser: async () => ({ data: { user: { id: "owner-1" } } }) },
  rpc: async (name: string, args: unknown) => {
    rpcCalls.push({ name, args });
    return answers[name] ?? { data: null, error: { code: "PGRST202" } };
  },
  from(table: string) {
    const ask = {
      id: "ask-1", worker_id: "worker-1", request_id: "need-1", organization_id: "org-1",
      status: "accepted", expires_at: null, requested_fields: ["full_name", "phone", "email"],
    };
    const filters: Record<string, unknown> = {};
    const chain: Record<string, unknown> = {};
    chain.eq = (column: string, value: unknown) => ((filters[column] = value), chain);
    for (const m of ["is", "order"]) chain[m] = () => chain;
    chain.select = (columns: string) => (selects.push(columns), chain);
    chain.maybeSingle = async () => ({ data: table === "workers" ? { id: "worker-1" } : ask, error: null });
    chain.then = (resolve: (v: unknown) => unknown) =>
      resolve(
        table === "worker_external_profiles"
          ? { count: filters.visibility === "employers" ? shareableLinks : 9, error: null }
          : { data: [ask], error: null },
      );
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
import { ContactDisclosureRequests, type ContactRequestCard } from "@/components/app/contact-disclosure-requests";
import {
  getScoutingContactRequestStates,
  grantContactDisclosureAction,
  type SharedDetails,
} from "./contact-disclosure-actions";

const CONTACT = "get_disclosed_contact_details_v1";
const LINKS = "list_disclosed_external_profiles_v1";
const HANDS = "demand_interest_counterparty_states_v1";
const state = async () => (await getScoutingContactRequestStates("need-1")).byWorker["worker-1"];

beforeEach(() => {
  rpcCalls = [];
  selects.length = 0;
  answers = {
    employer_disclosure_granted_v1: { data: true, error: null },
    [HANDS]: { data: [], error: null },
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

  it.each([
    ["withdrew from the need", { data: [{ worker_id: "worker-1", status: "unavailable" }], error: null }],
    ["has a raised hand that could not be read", { data: null, error: { code: "57014" } }],
  ])("a worker who %s: no value is read", async (_case, hands) => {
    answers[HANDS] = hands;
    expect((await state())?.shared).toBeNull();
    expect(rpcCalls.map((c) => c.name)).not.toContain(CONTACT);
    expect(rpcCalls.map((c) => c.name)).not.toContain(LINKS);
  });

  it("a hand that is still raised keeps the values", async () => {
    answers[HANDS] = { data: [{ worker_id: "worker-1", status: "interested" }], error: null };
    expect((await state())?.shared?.email).toBe("person@example.test");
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

describe("the worker's own choice about the links", () => {
  const REQUESTED = ["full_name", "phone", "email"];
  const grantedFields = async (includeExternalProfiles: boolean | undefined, links: number) => {
    shareableLinks = links;
    answers.grant_employer_data_disclosure = { data: { ok: true }, error: null };
    const result = await grantContactDisclosureAction({ locale: "en", id: "ask-1", includeExternalProfiles });
    expect(result).toEqual({ kind: "ok" });
    const call = rpcCalls.find((c) => c.name === "grant_employer_data_disclosure");
    return (call?.args as { p_selected_fields: string[] }).p_selected_fields;
  };

  it("not ticked: only the fields the company asked for", async () => {
    expect(await grantedFields(false, 1)).toEqual(REQUESTED);
    rpcCalls = [];
    expect(await grantedFields(undefined, 1)).toEqual(REQUESTED);
  });

  it("ticked, with a shareable link: the links are added", async () => {
    expect(await grantedFields(true, 1)).toEqual([...REQUESTED, "external_profiles"]);
  });

  it("ticked, with no shareable link: nothing is added", async () => {
    expect(await grantedFields(true, 0)).toEqual(REQUESTED);
  });

  it("the box is offered unticked, and only when there is a link to share", () => {
    const request: ContactRequestCard = {
      id: "ask-1", status: "accepted", organizationName: "Example Company", needTitle: "Example need",
      createdAtDate: "2026-12-23", fieldLabels: ["Name"], requestsExternalProfiles: false, disclosureGranted: false,
      legal: {
        title: "", summary: "", visibleData: "", invisibleData: "", freedom: "", withdrawal: "", controller: "",
      },
    };
    const labels = new Proxy({}, { get: (_t, k) => String(k) }) as Parameters<typeof ContactDisclosureRequests>[0]["labels"];
    const out = (shareableLinkCount: number) =>
      renderToStaticMarkup(
        createElement(ContactDisclosureRequests, { locale: "en", requests: [request], shareableLinkCount, labels }),
      );
    const box = out(1).match(/<input[^>]*type="checkbox"[^>]*>/)?.[0];
    expect(box).toBeDefined();
    expect(box).not.toMatch(/checked/);
    expect(out(0)).not.toMatch(/type="checkbox"/);
  });
});
