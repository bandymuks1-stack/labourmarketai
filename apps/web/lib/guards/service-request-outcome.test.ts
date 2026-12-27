import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { locales } from "@/lib/i18n/config";
import { EXPORTED_RELATIONS } from "@/lib/privacy/personal-relations";
import {
  OUTCOME_ACTIONS,
  availableOutcomeActions,
  outcomeState,
  type RequestOutcome,
} from "@/lib/marketplace/service-requests-shared";

const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useLocale: () => "lt" }));
vi.mock("@/lib/i18n/navigation", () => ({ Link: ({ children }: { children: unknown }) => children }));
vi.mock("@/lib/marketplace/service-request-conversation", () => ({ openServiceRequestConversationAction: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "me" } } }) }, rpc, from }),
}));

import { MarketplaceLoopSection, type MarketplaceLabels } from "@/components/app/marketplace-loop-section";
import { listOutgoingRequests, recordRequestOutcome } from "@/lib/marketplace/service-requests";

/**
 * WHAT HAPPENS TO AN ACCEPTED SERVICE REQUEST (registry 6.23). The database
 * rules are proven on a real PostgreSQL by
 * scripts/db-proof/service-request-outcome-v1.sh; this pins the shape and what
 * the page shows.
 */
const REPO = resolve(__dirname, "..", "..", "..", "..");
const NAME = "20261224110000_service_request_outcome_v1";
const raw = readFileSync(resolve(REPO, `supabase/migrations/${NAME}.sql`), "utf8");
const sql = raw.replace(/--[^\n]*/g, "");
const down = readFileSync(resolve(REPO, `supabase/rollbacks/${NAME}.down.sql`), "utf8");

const none: RequestOutcome = {
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  completedAt: { buyer: null, provider: null },
  problemAt: { buyer: null, provider: null },
  problem: { buyer: null, provider: null },
};
const AT = "2026-12-24T10:00:00Z";

describe("the migration", () => {
  it("is RED, adds nullable columns and one function, and touches no policy, status or existing function", () => {
    expect(raw).toMatch(/^-- @human-gate-approved/);
    expect(raw).toMatch(/needs-human-gate/);
    expect(sql.match(/create function/g)).toHaveLength(1);
    expect(sql).not.toMatch(/create or replace|create table|\bpolicy\b|\btrigger\b/i);
    const columns = sql.match(/^\s+add column [^\n]*/gm) ?? [];
    expect(columns).toHaveLength(10);
    expect(columns.join("\n")).not.toMatch(/not null|default|references/i);
    expect(sql).not.toMatch(/set\s+status\s*=/);
  });

  it("the function is pinned, two-party, row locked, and closed to anon", () => {
    expect(sql).toMatch(/security definer\s+set search_path = ''/);
    expect(sql).toMatch(/where id = p_id for update/);
    expect(sql).toMatch(/if v_side is null then return 'not_found'/);
    for (const role of ["public", "anon"])
      expect(sql).toContain(`revoke all on function public.record_service_request_outcome_v1(uuid, text, text) from ${role};`);
    expect(sql.match(/\bgrant\b[^;]*;/g)).toEqual([
      "grant execute on function public.record_service_request_outcome_v1(uuid, text, text) to authenticated;",
    ]);
    for (const action of OUTCOME_ACTIONS) expect(sql).toContain(`p_action = '${action}'`);
  });

  it("each side's words are removed with that side, and only the other side's stay out of an export", () => {
    expect(sql).toContain("when 'buyer_id' then array['message', 'buyer_cancel_reason', 'buyer_problem']");
    expect(sql).toContain("else array['response_note', 'provider_cancel_reason', 'provider_problem']");
    expect(EXPORTED_RELATIONS.filter((r) => r.table === "service_offering_requests").map((r) => [r.column, r.omitColumns])).toEqual([
      ["buyer_id", ["provider_cancel_reason", "provider_problem"]],
      ["provider_id", ["buyer_cancel_reason", "buyer_problem"]],
    ]);
  });

  it("the rollback refuses while an outcome is recorded", () => {
    expect(down.indexOf("rollback refused")).toBeGreaterThan(-1);
    expect(down.indexOf("rollback refused")).toBeLessThan(down.indexOf("drop column"));
  });
});

describe("what a side can still do", () => {
  it("follows the function's rules", () => {
    expect(availableOutcomeActions(null, "buyer")).toEqual([]);
    expect(availableOutcomeActions(none, "buyer")).toEqual(["complete", "cancel", "report_problem"]);
    const done: RequestOutcome = { ...none, completedAt: { buyer: null, provider: AT } };
    expect(availableOutcomeActions(done, "provider")).toEqual(["report_problem"]);
    expect(availableOutcomeActions(done, "buyer")).toEqual(["complete", "cancel", "report_problem"]);
    const cancelled: RequestOutcome = { ...done, cancelledAt: AT, cancelledBy: "buyer", problemAt: { buyer: AT, provider: null } };
    expect(availableOutcomeActions(cancelled, "provider")).toEqual(["report_problem"]);
    expect(availableOutcomeActions(cancelled, "buyer")).toEqual([]);
  });

  it("one side's mark is not completion", () => {
    expect(outcomeState({ ...none, completedAt: { buyer: null, provider: AT } })).toBe("open");
    expect(outcomeState({ ...none, completedAt: { buyer: AT, provider: AT } })).toBe("completed");
    expect(outcomeState({ ...none, completedAt: { buyer: null, provider: AT }, cancelledAt: AT, cancelledBy: "buyer" })).toBe("cancelled");
  });
});

describe("the actions module", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends the action, and never shows a refusal as done", async () => {
    rpc.mockResolvedValueOnce({ data: "ok", error: null });
    await expect(recordRequestOutcome("r", "report_problem", "  wet wall ")).resolves.toEqual({ kind: "ok" });
    expect(rpc).toHaveBeenCalledWith("record_service_request_outcome_v1", {
      p_id: "r",
      p_action: "report_problem",
      p_reason: "wet wall",
    });
    for (const [answer, kind] of [
      ["already_cancelled", "changed"],
      ["already_completed", "changed"],
      ["already_reported", "changed"],
      ["not_accepted", "changed"],
      ["not_found", "error"],
      ["reason_required", "error"],
    ]) {
      rpc.mockResolvedValueOnce({ data: answer, error: null });
      await expect(recordRequestOutcome("r", "cancel")).resolves.toEqual({ kind });
    }
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
    await expect(recordRequestOutcome("r", "cancel")).resolves.toEqual({ kind: "error" });
    expect(await recordRequestOutcome("r", "nonsense" as never)).toEqual({ kind: "error" });
  });

  const answers = (...results: unknown[]) => {
    const order = vi.fn();
    for (const r of results) order.mockResolvedValueOnce(r);
    const select = vi.fn((fields: string) => ({ eq: () => ({ order }), fields }));
    from.mockReturnValue({ select });
    return select;
  };
  const row = { id: "r", offering_id: "o", status: "accepted", created_at: AT };

  it("before the migration the list is read without outcomes", async () => {
    const select = answers({ data: null, error: { code: "42703" } }, { data: [row], error: null });
    const res = await listOutgoingRequests();
    expect(res).toMatchObject({ kind: "ok", rows: [{ id: "r", status: "accepted", outcome: null }] });
    expect(select.mock.calls[0][0]).toContain("cancelled_at");
    expect(select.mock.calls[1][0]).not.toContain("cancelled_at");
  });

  it("after it each side's statements arrive, and any other failure is still a failure", async () => {
    const cols = { cancelled_at: null, buyer_problem_at: AT, buyer_problem: "wet wall" };
    answers({ data: [{ ...row, ...cols }], error: null });
    expect(await listOutgoingRequests()).toMatchObject({
      rows: [{ outcome: { cancelledAt: null, problemAt: { buyer: AT, provider: null }, problem: { buyer: "wet wall" } } }],
    });
    answers({ data: null, error: { code: "57014" } });
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    expect(await listOutgoingRequests()).toEqual({ kind: "error" });
  });
});

describe("the page", () => {
  const catalog = (l: string) => JSON.parse(readFileSync(resolve(REPO, `apps/web/messages/${l}.json`), "utf8")).marketplace;
  const labels = { ...catalog("en"), proposalCta: "Proposals", incomingEmptyWhy: "", incomingEmptyCta: null } as MarketplaceLabels;
  const base = {
    id: "r", offeringId: "o", offeringTitle: "Painting", status: "accepted" as const,
    message: null, responseNote: null, respondedAt: null, createdAt: AT, requesterDisplayName: null,
  };
  const render = (view: "incoming" | "outgoing", outcome: RequestOutcome | null) =>
    renderToStaticMarkup(createElement(MarketplaceLoopSection, {
      discoverable: [], needsMigration: false, labels, view,
      incoming: [{ ...base, outcome }], outgoing: [{ ...base, outcome }],
    }));

  it("offers nothing the database cannot record yet", () => {
    for (const view of ["incoming", "outgoing"] as const) {
      const html = render(view, null);
      expect(html).toContain("Accepted");
      expect(html).not.toContain("service-request-outcome-");
      expect(html).toContain("-message-cta");
    }
  });

  it("offers each side the three steps on an accepted request", () => {
    for (const [view, side] of [["incoming", "provider"], ["outgoing", "buyer"]] as const) {
      const html = render(view, none);
      expect(html).toContain(`service-request-outcome-${side}`);
      for (const id of ["complete", "cancel", "report_problem"]) expect(html).toContain(`"service-request-${id}"`);
      expect(html).toContain("-next-not-yet");
    }
  });

  it("shows both sides a problem with its reason beside the conversation", () => {
    const outcome = { ...none, problemAt: { buyer: AT, provider: null }, problem: { buyer: "The wall is wet", provider: null } };
    for (const view of ["incoming", "outgoing"] as const) {
      const html = render(view, outcome);
      expect(html).toContain("Problem reported by: buyer, ");
      expect(html).toContain("The wall is wet");
      expect(html).toContain("-message-cta");
    }
    expect(render("outgoing", outcome)).not.toContain('"service-request-report_problem"');
    expect(render("incoming", outcome)).toContain('"service-request-report_problem"');
  });

  it("a cancelled order says who cancelled and why, keeps its conversation, and offers no proposal", () => {
    const html = render("incoming", { ...none, cancelledAt: AT, cancelledBy: "buyer", cancelReason: "Plans changed" });
    expect(html).toContain("Cancelled by: buyer, ");
    expect(html).toContain("Plans changed");
    expect(html).toContain("marketplace-incoming-message-cta");
    expect(html).not.toMatch(/incoming-proposal-cta|next-not-yet|"service-request-(complete|cancel)"/);
  });

  it("every catalogue has every text", () => {
    const keys = Object.keys(catalog("en").outcome).sort();
    for (const l of locales) {
      const texts = catalog(l).outcome as Record<string, string>;
      expect(Object.keys(texts).sort(), l).toEqual(keys);
      for (const [k, v] of Object.entries(texts)) expect(v, `${l}.${k}`).toMatch(/^(?!\[EN\]).+/);
    }
  });
});
