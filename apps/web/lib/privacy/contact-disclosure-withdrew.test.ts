import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * An ask for a worker's contact details is scoped to one need. A worker who
 * withdrew from that need is not asked: the action re-reads the hand (an
 * unread hand fails closed), and the database refuses the same
 * (20261210091000, `{ ok: false, error: "worker_unavailable" }`), so a stale page
 * or a race between the read and the call gets the same answer.
 */
type Answer = { data: unknown; error: unknown; count?: number };
let interest: Answer = { data: null, error: null };
let rpcAnswer: { data: unknown; error: { code?: string } | null } = { data: { ok: true }, error: null };
const rpcCalls: string[] = [];

const supabase = {
  auth: { getUser: async () => ({ data: { user: { id: "owner-1" } } }) },
  rpc: async (name: string) => {
    // The counterparty read answers what the database would for `interest`:
    // a withdrawn hand only as the neutral 'unavailable'. It is a read, not
    // the ask, so it is not counted in `rpcCalls`.
    if (name === "demand_interest_counterparty_states_v1") {
      if (interest.error) return { data: null, error: interest.error as { code?: string } };
      const status = (interest.data as { status?: string } | null)?.status;
      return {
        data: status ? [{ worker_id: "worker-1", status: status === "withdrawn" ? "unavailable" : status }] : [],
        error: null,
      };
    }
    rpcCalls.push(name);
    return rpcAnswer;
  },
  from(table: string) {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "gt", "or", "not", "order", "limit"]) chain[m] = () => chain;
    const answer = (): Answer =>
      table === "demand_interest_signals" ? interest : { data: null, error: null, count: 0 };
    chain.maybeSingle = async () => answer();
    chain.then = (resolve: (v: unknown) => unknown) => resolve(answer());
    return chain;
  },
};

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase }));
vi.mock("@/lib/company/stale-workspace", () => ({ refuseStaleWorkspace: async () => undefined }));
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: async () => ({ ok: true, organizationId: "org-1", companyId: "company-1" }),
}));

import { requestContactDisclosureAction } from "./contact-disclosure-actions";

const ask = () => requestContactDisclosureAction({ locale: "en", requestId: "need-1", workerId: "worker-1" });

beforeEach(() => {
  interest = { data: null, error: null };
  rpcAnswer = { data: { ok: true }, error: null };
  rpcCalls.length = 0;
});

describe("a contact-details ask for a worker who withdrew from the need", () => {
  it("a withdrawn hand is refused before the database is asked", async () => {
    interest = { data: { status: "withdrawn" }, error: null };
    expect(await ask()).toEqual({ kind: "worker-unavailable" });
    expect(rpcCalls).toEqual([]);
  });

  it("an unread hand fails closed", async () => {
    interest = { data: null, error: { code: "57014" } };
    expect(await ask()).toEqual({ kind: "interest-unreadable" });
    expect(rpcCalls).toEqual([]);
  });

  it("the database's own refusal reads as the same answer", async () => {
    rpcAnswer = { data: { ok: false, error: "worker_unavailable" }, error: null };
    expect(await ask()).toEqual({ kind: "worker-unavailable" });
    expect(rpcCalls).toEqual(["propose_contact_disclosure_request_v1"]);
  });

  it("no row, or a standing hand, keeps today's answer", async () => {
    expect(await ask()).toEqual({ kind: "ok", status: "created" });
    interest = { data: { status: "interested" }, error: null };
    expect(await ask()).toEqual({ kind: "ok", status: "created" });
  });

  it("the button says so with the shared sentence", () => {
    const button = readFileSync(
      join(__dirname, "..", "..", "components", "app", "request-contact-details-button.tsx"),
      "utf8",
    );
    expect(button).toContain('res.kind === "worker-unavailable"');
    expect(button).toContain('tRecheck(state === "worker_unavailable" ? "notAvailable" : "interestUnread")');
  });
});
