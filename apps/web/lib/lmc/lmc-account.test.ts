import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { LmcBalanceSection } from "@/components/app/lmc-balance-section";
import lt from "@/messages/lt.json";

/**
 * A BALANCE NOBODY COULD READ IS NOT A BALANCE OF ZERO.
 *
 * The LMC ledger was proven correct on production and had no reader at all, so
 * the first reader is also the first chance to get its honesty wrong. There are
 * three outcomes here and they must never collapse into one number:
 *
 *   ready        — a real balance from the canonical view;
 *   no_account   — nothing has ever happened (the ordinary state);
 *   unavailable  — the read FAILED.
 *
 * Rendering the third as "0 LMC" is the same defect class as rendering a failed
 * `profile_roles` read as "you do not hold this role" (#1314): a missing answer
 * dressed as a factual one. On money it is worse, because a user who is told
 * they have nothing stops looking for what they had.
 */

type Answer = { data: unknown; error: unknown };

const USER = { id: "11111111-1111-4111-8111-111111111111" };

let userAnswer: { data: { user: unknown }; error: unknown };
let balanceAnswer: Answer;
let movementsAnswer: Answer;
let anchorAnswer: Answer;
let pageAnswer: Answer;
const queries: { table: string; calls: unknown[][] }[] = [];

/** Minimal PostgREST-shaped chain: every builder call returns itself, and the
 *  terminal (`maybeSingle` / awaiting the chain) yields the staged answer. */
function chainFor(table: string) {
  const calls: unknown[][] = [];
  queries.push({ table, calls });
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "or", "order", "limit"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  chain.maybeSingle = async () => table === "lmc_account_balances" ? balanceAnswer : anchorAnswer;
  chain.then = (resolve: (v: Answer) => unknown) =>
    Promise.resolve(calls.some(([method]) => method === "or") ? pageAnswer : movementsAnswer).then(resolve);
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => userAnswer },
    from: (table: string) => chainFor(table),
  }),
}));

// Routing localizes the pathname in Next. Use its Link renderer here to exercise
// the account page's actual query and fragment without a running locale router.
vi.mock("@/lib/i18n/navigation", async () => ({ Link: (await import("next/link")).default }));
const messages = { lmc: lt.lmc, projects: { archiveToggle: lt.projects.archiveToggle } };
vi.mock("next-intl/server", () => ({
  getTranslations: (namespace: "lmc" | "projects.archiveToggle") =>
    createTranslator({ locale: "lt", messages, namespace }),
}));

async function renderHistory(history?: string) {
  return renderToStaticMarkup(await LmcBalanceSection({ locale: "lt", history }));
}

const { readOwnLmcAccount, lmcDirectionOf } = await import("./lmc-account");

const READ_FAILED = {
  data: null,
  error: { code: "57P01", message: "server closed the connection unexpectedly" },
};

const ACCOUNT_ROW = {
  account_id: "acc-1",
  available_cents: 1250,
  purchased_available_cents: 1000,
  promotional_available_cents: 250,
  expired_remainder_cents: 300,
};

describe("readOwnLmcAccount — the three outcomes stay three", () => {
  beforeEach(() => {
    userAnswer = { data: { user: USER }, error: null };
    balanceAnswer = { data: ACCOUNT_ROW, error: null };
    movementsAnswer = { data: [], error: null };
    anchorAnswer = { data: null, error: null };
    pageAnswer = { data: [], error: null };
    queries.length = 0;
  });

  it("reports a real balance from the canonical view", async () => {
    movementsAnswer = {
      data: [
        {
          id: "t1",
          kind: "spend",
          amount_cents: 250,
          currency: "LMC",
          reason: "ai_run",
          created_at: "2026-08-27T10:00:00Z",
          original_transaction_id: null,
        },
      ],
      error: null,
    };
    const res = await readOwnLmcAccount();
    expect(res.state).toBe("ready");
    if (res.state !== "ready") return;
    expect(res.availableCents).toBe(1250);
    expect(res.purchasedCents).toBe(1000);
    expect(res.promotionalCents).toBe(250);
    expect(res.expiredRemainderCents).toBe(300);
    expect(res.movements).toHaveLength(1);
    expect(res.movements[0].direction).toBe("debit");
    // The ledger's own reason, carried through untouched.
    expect(res.movements[0].reason).toBe("ai_run");
  });

  it("pages both ways across a shared timestamp, keeping the balance and latest movement", async () => {
    const at = "2026-12-01T10:00:00.123456+00:00";
    const rows = Array.from({ length: 21 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(21 - i).padStart(12, "0")}`,
      created_at: at, kind: "spend", amount_cents: 21 - i, currency: "LMC", reason: "usage",
      original_transaction_id: null,
    }));
    movementsAnswer = { data: rows, error: null };
    const first = await readOwnLmcAccount();
    expect(first.state).toBe("ready");
    if (first.state !== "ready") return;
    expect(first.movements.map((m) => m.id)).toEqual(rows.slice(0, 20).map((r) => r.id));
    expect(first.newerCursor).toBeNull();
    expect(first.olderCursor).toBe(`older.${rows[19].id}`);
    const scope = ["eq", "account_id", ACCOUNT_ROW.account_id];
    const orders = (ascending: boolean) => [
      ["order", "created_at", { ascending }], ["order", "id", { ascending }], ["limit", 21],
    ];
    expect(queries[1].calls.slice(1)).toEqual([scope, ...orders(false)]);
    const firstHtml = await renderHistory();
    expect(firstHtml).toContain(`href="/dashboard/account?lmcHistory=${first.olderCursor}#lmc-history"`);
    expect(firstHtml).toContain(lt.projects.archiveToggle.next);

    const visit = async (cursor: string, anchorId: string, ascending: boolean, data: typeof rows) => {
      queries.length = 0;
      anchorAnswer = { data: { created_at: at }, error: null };
      pageAnswer = { data, error: null };
      const result = await readOwnLmcAccount(cursor);
      const op = ascending ? "gt" : "lt";
      expect(queries[2].calls).toEqual([["select", "created_at"], scope, ["eq", "id", anchorId]]);
      expect(queries[3].calls.slice(1)).toEqual([
        scope, ["or", `created_at.${op}."${at}",and(created_at.eq."${at}",id.${op}.${anchorId})`], ...orders(ascending),
      ]);
      expect(result).toMatchObject({ state: "ready", availableCents: 1250, latestMovement: { id: rows[0].id } });
      if (result.state !== "ready") throw new Error("expected a readable page");
      return result;
    };
    const last = await visit(first.olderCursor!, rows[19].id, false, [rows[20]]);
    expect([...first.movements, ...last.movements].map((m) => m.id)).toEqual(rows.map((r) => r.id));
    expect(last.olderCursor).toBeNull();
    expect(last.newerCursor).toBe(`newer.${rows[20].id}`);
    const lastHtml = await renderHistory(first.olderCursor!);
    expect(lastHtml).toMatch(/<details[^>]*\bopen=""/);
    expect(lastHtml).toContain(`href="/dashboard/account?lmcHistory=${last.newerCursor}#lmc-history"`);
    expect(lastHtml).toContain(lt.projects.archiveToggle.prev);
    expect(lastHtml).not.toContain("lmcHistory=older.");
    expect(lastHtml.match(/data-testid="lmc-latest"[^>]*>([^<]*)/)?.[1]).toContain("0,21 LMC");
    const back = await visit(last.newerCursor!, rows[20].id, true, rows.slice(0, 20).reverse());
    expect(back).toEqual(first);
  });

  it("ignores malformed cursors and accepts an anchor only from the caller's account", async () => {
    const foreignId = "22222222-2222-4222-8222-222222222222";
    for (const invalid of ["older.(id.gt.0)", [`older.${foreignId}`, `newer.${foreignId}`]]) {
      queries.length = 0;
      expect((await readOwnLmcAccount(invalid)).state).toBe("ready");
      expect(queries).toHaveLength(2);
    }
    queries.length = 0;
    expect((await readOwnLmcAccount(`older.${foreignId}`)).state).toBe("ready");
    expect(queries).toHaveLength(3);
    expect(queries[0].calls).toContainEqual(["eq", "profile_id", USER.id]);
    expect(queries[2].calls).toEqual([
      ["select", "created_at"], ["eq", "account_id", ACCOUNT_ROW.account_id], ["eq", "id", foreignId],
    ]);
    anchorAnswer = READ_FAILED;
    expect(await readOwnLmcAccount(`older.${foreignId}`)).toEqual({ state: "unavailable", reason: "movements_read_failed" });
  });

  it("a FAILED balance read is `unavailable`, never a zero balance", async () => {
    balanceAnswer = READ_FAILED;
    const res = await readOwnLmcAccount();
    expect(res.state).toBe("unavailable");
    // The decisive assertion: no numeric field exists to be rendered as 0.
    expect(res).not.toHaveProperty("availableCents");
  });

  it("a FAILED movement read is `unavailable`, never an empty history", async () => {
    movementsAnswer = READ_FAILED;
    const res = await readOwnLmcAccount();
    expect(res.state).toBe("unavailable");
    // Crucially NOT "ready with an empty list": a balance shown beside a
    // history that silently failed invites the reader to conclude nothing ever
    // happened to it.
    expect(res).not.toHaveProperty("movements");
  });

  it("no account row is `no_account`, which is not a failure either", async () => {
    balanceAnswer = { data: null, error: null };
    const res = await readOwnLmcAccount();
    expect(res).toEqual({ state: "no_account" });
  });

  it("a real balance of zero is still `ready` — a fact, not an absence", async () => {
    balanceAnswer = {
      data: {
        ...ACCOUNT_ROW,
        available_cents: 0,
        purchased_available_cents: 0,
        promotional_available_cents: 0,
      },
      error: null,
    };
    const res = await readOwnLmcAccount();
    expect(res.state).toBe("ready");
    if (res.state !== "ready") return;
    expect(res.availableCents).toBe(0);
  });

  it("a failed session read never becomes an anonymous zero", async () => {
    userAnswer = { data: { user: null }, error: { message: "jwt expired" } };
    const res = await readOwnLmcAccount();
    expect(res).toEqual({
      state: "unavailable",
      reason: "session_read_failed",
    });
  });
});

/**
 * Direction is read from the KIND, never from the sign of the amount — the
 * ledger stores magnitudes. And the vocabulary does not split on the word:
 * three `*reversal` kinds CONSUME a credit lot while `spend_compensation`
 * CREATES one, so any rule based on the substring "revers" has the sign
 * backwards on exactly the rows people ask about.
 */
describe("direction comes from the kind", () => {
  it("credits add", () => {
    for (const kind of [
      "purchased",
      "promotional_signup",
      "promotional_activity",
      "admin_grant",
      "referral_reward",
      "spend_compensation",
    ]) {
      expect(lmcDirectionOf(kind), kind).toBe("credit");
    }
  });

  it("debits remove — including all three reversal kinds", () => {
    for (const kind of [
      "spend",
      "expiry",
      "reversal",
      "refund_reversal",
      "chargeback_reversal",
    ]) {
      expect(lmcDirectionOf(kind), kind).toBe("debit");
    }
  });

  it("an unknown future kind is treated as a debit, never as free credit", () => {
    // Fail-closed: inventing a credit for a kind this build has never seen
    // would overstate what somebody holds.
    expect(lmcDirectionOf("kind_that_does_not_exist_yet")).toBe("debit");
  });
});
