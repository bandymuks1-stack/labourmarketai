import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { readWithheldOffers, withheldCounts } from "@/lib/agency/withheld-offers";

/**
 * GUARD — agency-to-agency cooperation and commissions (register 4.30, owner
 * decision 2026-11-18; migration 20261210121000, RED, owner-gated).
 *
 * The chain stays the existing one. A partner's candidate is an ordinary
 * offer on the CLIENT's own share and connection, from the partner's own
 * roster; the client's agreement is the LEAD's placement term; a commission is
 * a read — due only on an actual placement, split by the share fixed on the
 * partnership, never charged here. The PostgreSQL proof
 * (scripts/db-proof/agency-partnerships-v1.sh) runs the behaviour; this guard
 * pins the rules in the text so a later edit cannot quietly drop one.
 */
const WEB = resolve(__dirname, "../..");
const REPO = resolve(WEB, "../..");
const read = (p: string) => readFileSync(resolve(REPO, p), "utf8");
const MIG = "supabase/migrations/20261210121000_agency_partnerships_commissions_v1.sql";
const DOWN = "supabase/rollbacks/20261210121000_agency_partnerships_commissions_v1.down.sql";
const MIG_TERMS = "supabase/migrations/20261210120000_agency_placement_terms_v1.sql";
const sql = read(MIG);
const fn = (name: string): string => {
  const at = sql.indexOf(`create or replace function public.${name}(`);
  expect(at, name).toBeGreaterThan(-1);
  return sql.slice(at, sql.indexOf("\n$$;", at));
};

const FUNCTIONS = [
  "invite_agency_partner_v1",
  "accept_agency_partnership_v1",
  "decline_agency_partnership_v1",
  "end_agency_partnership_v1",
  "share_request_with_partner_v1",
  "unshare_request_with_partner_v1",
  "propose_partner_candidate_v1",
  "forward_partner_candidate_v1",
  "return_partner_candidate_v1",
  "withdraw_partner_candidate_v1",
  "respond_agency_candidate_offer_v2",
  "list_agency_partnerships_v1",
  "list_partner_shared_requests_v1",
  "list_partner_candidate_proposals_v1",
  "list_agency_commissions_v1",
  "agency_commission_ledger_v1",
];

describe("agency partnerships — the database keeps every rule", () => {
  it("is RED and acknowledged, not approved, and ships its rollback and proof", () => {
    expect(sql.split("\n")[0]).toMatch(/^-- @human-gate-approved\s+\(acknowledgement only/);
    expect(sql).toMatch(/NO OWNER APPROVAL OF THIS SQL\s*\n-- EXISTS YET/);
    expect(existsSync(resolve(REPO, DOWN))).toBe(true);
    expect(existsSync(resolve(REPO, "scripts/db-proof/agency-partnerships-v1.sh"))).toBe(true);
  });

  it("every function is SECURITY DEFINER with an empty search_path, and signed-in only", () => {
    for (const name of FUNCTIONS) {
      expect(fn(name), name).toMatch(/security definer\s+set search_path = ''/);
      expect(sql, name).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from anon;`));
      expect(sql, name).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`));
    }
    expect(sql).not.toMatch(/to anon\b(?!;)|grant [^;]* to anon/i);
  });

  it("the three new tables force RLS and are written by no role", () => {
    for (const t of ["agency_partnerships", "agency_partner_request_shares", "agency_partner_candidate_proposals"]) {
      expect(sql).toContain(`alter table public.${t} force row level security;`);
      expect(sql).toContain(`revoke all on public.${t} from authenticated;`);
      // The proposals table hides who the worker is: columns, not the whole row.
      if (t === "agency_partner_candidate_proposals") expect(sql).not.toContain(`grant select on public.${t} to authenticated;`);
      else expect(sql).toContain(`grant select on public.${t} to authenticated;`);
      expect(sql).not.toMatch(new RegExp(`grant (insert|update|delete)[^;]*on public\\.${t}`, "i"));
    }
  });

  it("the share is fixed on the partnership: above 0, below 100, never edited", () => {
    expect(sql).toMatch(/partner_share_percent numeric\(5, 2\) not null check \(partner_share_percent > 0 and partner_share_percent < 100\)/);
    expect(sql).not.toMatch(/set[^;]*partner_share_percent\s*=/i);
  });

  it("only the addressee of a live invitation accepts it, for an agency they govern", () => {
    const accept = fn("accept_agency_partnership_v1");
    expect(accept).toMatch(/lower\(v_row\.invited_email\) <> v_email/);
    expect(accept).toMatch(/v_row\.expires_at <= now\(\)/);
    expect(accept).toMatch(/public\.owns_company\(p_partner_company_id\)/);
    expect(accept).toMatch(/public\.company_acts_as_agency\(p_partner_company_id\)/);
  });

  it("the lead passes only a need its OWN client shared with it, live", () => {
    expect(fn("share_request_with_partner_v1")).toMatch(
      /s\.status = 'active'\s+and c\.status = 'active' and c\.agency_company_id = v_lead/,
    );
  });

  it("the partner only PROPOSES its own active roster; nothing reaches the client before the lead forwards", () => {
    const propose = fn("propose_partner_candidate_v1");
    expect(propose).toMatch(/cw\.company_id = v_partner and cw\.worker_id = p_worker_id and cw\.status = 'active'/);
    expect(propose).toMatch(/ps\.status = 'active'\s+and p\.status = 'active' and s\.status = 'active' and c\.status = 'active'/);
    expect(propose).toMatch(/insert into public\.agency_partner_candidate_proposals/);
    expect(propose).not.toMatch(/agency_candidate_offers/);
    // The proposals table has no client read arm.
    const policy = /create policy agency_partner_candidate_proposals_select[\s\S]*?;\n/.exec(sql)?.[0] ?? "";
    expect(policy).toMatch(/owns_company\(p\.lead_company_id\)/);
    expect(policy).not.toMatch(/client/);
  });

  it("only the LEAD forwards (owner decision 2026-11-20): the offer is the lead's, with the lead's note, audited", () => {
    const fwd = fn("forward_partner_candidate_v1");
    expect(fwd).toMatch(/if not public\.owns_company\(v_lead\) then raise exception 'not_owner'/);
    expect(fwd).toMatch(/values\s+\(v_conn, v_share, v_lead, v_client, v_request, v_worker, 'offered', v_note, v_uid, v_pshare, v_pct\)/);
    expect(fwd).toMatch(/on conflict \(partner_share_id, worker_id\) where \(status = 'offered' and partner_share_percent is not null\) do nothing/);
    expect(fwd).toMatch(/if v_id is null then raise exception 'worker_unavailable'/);
    // The partner's note is never copied into the offer: only p_note (the lead's) is.
    expect(fwd).not.toMatch(/pr\.note/);
    // Decision 0033: presenter_to_client is a real act of the lead, with the whole chain.
    expect(fwd).toMatch(/'agency_partner_candidate_forwarded'/);
    for (const role of ["'source'", "'submitter'", "'reviewer'", "'presenter_to_client'"]) expect(fwd).toContain(role);
    expect(fwd).toMatch(/'agency_verification', 'not_recorded'/);
    expect(fn("return_partner_candidate_v1")).toMatch(/if not public\.owns_company\(v_lead\)/);
    expect(fn("withdraw_partner_candidate_v1")).toMatch(/if not public\.owns_company\(v_partner\)/);
  });

  it("decision 0033: passing a need, taking it back and ending are audited (R2 P3-b)", () => {
    expect(fn("share_request_with_partner_v1")).toMatch(/'agency_partner_need_passed'/);
    expect(fn("unshare_request_with_partner_v1")).toMatch(/'agency_partner_need_revoked'/);
    expect(fn("end_agency_partnership_v1")).toMatch(/'revoked_partner_share_ids'/);
  });

  it("names the real order, and 120000 alone leaves no way round the term", () => {
    expect(sql).not.toMatch(/Deploy the app that calls v2 only,\s*-- then apply/);
    expect(sql).toMatch(/ORDER: deploy the app, then apply\n-- 20261210120000, then this file\./);
    const REVOKE = "revoke all on function public.respond_agency_candidate_offer_v1(uuid, text, text) from public, anon, authenticated;";
    expect(read(MIG_TERMS)).toContain(REVOKE);
    expect(read("supabase/rollbacks/20261210120000_agency_placement_terms_v1.down.sql")).toContain(
      "grant execute on function public.respond_agency_candidate_offer_v1(uuid, text, text) to authenticated;",
    );
    // The app falls back to v1 only while v2 does not exist.
    expect(read("apps/web/lib/agency/bridge-actions.ts")).toMatch(
      /error\.code === "PGRST202" \|\| error\.code === "42883"\)\) \{\s*\(\{ data: decided, error \} = await rpc\(supabase\)\.rpc\("respond_agency_candidate_offer_v1"/,
    );
  });

  it("one lock order: who adds below a parent holds it first, who closes it closes it before its children", () => {
    const lock = fn("lock_partner_chain_v1");
    const at = ["agency_client_connections c", "agency_client_request_shares s where", "agency_partnerships p", "agency_partner_request_shares ps"].map((s) => lock.indexOf(s));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(sql).toMatch(/revoke all on function public\.lock_partner_chain_v1\(uuid, uuid, uuid\) from public, anon, authenticated/);
    for (const name of ["share_request_with_partner_v1", "propose_partner_candidate_v1", "forward_partner_candidate_v1"]) {
      const body = fn(name);
      const held = body.indexOf("perform public.lock_partner_chain_v1(");
      expect(held, name).toBeGreaterThan(0);
      // The state that decides is read after the locks, never before only.
      expect(body.indexOf("status = 'active'", held), name).toBeGreaterThan(held);
    }
    const un = fn("unshare_request_with_partner_v1");
    expect(un.indexOf("update public.agency_partner_request_shares")).toBeLessThan(un.indexOf("update public.agency_candidate_offers"));
  });

  it("the offer row does not say who the worker is; the term compares null-safe", () => {
    const grant = sql.slice(sql.indexOf("grant select (id, connection_id"), sql.indexOf("on public.agency_candidate_offers to authenticated"));
    expect(grant).not.toMatch(/worker_id|created_by|withdrawn_by|partner_share/);
    for (const text of [sql, read(MIG_TERMS)]) {
      expect(text).toMatch(/if p_accepted_term_id is distinct from v_term then/);
      expect(text).not.toMatch(/v_term is not null and p_accepted_term_id/);
    }
    expect(fn("agency_offers_of_workers_v1")).toMatch(/owns_company\(o\.agency_company_id\) and not public\.offer_identity_withheld_v1\(o\.id\)/);
    expect(fn("list_my_agency_offers_v1")).toMatch(/w\.profile_id = \(select auth\.uid\(\)\)/);
  });

  it("every function taken over from main is replaced only at its reviewed revision", () => {
    expect(read(MIG_TERMS)).toMatch(/md5\(pg_get_functiondef\('public\.select_offer_candidate_v1\(uuid,text\)'/);
    expect(sql).toMatch(/md5\(pg_get_functiondef\('public\.list_agency_offer_progress_v1\(\)'/);
    expect(sql).toMatch(/md5\(pg_get_functiondef\('public\.list_agency_placements_v1\(\)'/);
  });

  it("a company with accepted terms can still be deleted", () => {
    expect(read(MIG_TERMS)).not.toMatch(/on delete restrict/i);
  });

  it("before the worker's yes the lead reads nothing that says who a partner's candidate is", () => {
    expect(sql).toMatch(/owns_company\(agency_company_id\) and not public\.offer_identity_withheld_v1\(id\)/);
    // The client's arm stands as it was.
    expect(sql).toMatch(/or \(public\.owns_company\(client_company_id\)\s+and exists/);
    const withheld = fn("offer_identity_withheld_v1");
    expect(withheld).toMatch(/owns_company\(o\.agency_company_id\)/);
    expect(withheld).toMatch(/o\.partner_share_percent is not null/);
    expect(withheld).toMatch(/cb\.id = o\.booking_id and cb\.status = 'accepted'/);
    for (const name of ["list_agency_offer_progress_v1", "list_agency_placements_v1"]) {
      const at = sql.indexOf(`function public.${name}()\nreturns`);
      expect(at, name).toBeGreaterThan(-1);
      const body = sql.slice(at, sql.indexOf("\n$", sql.indexOf("as $", at)));
      expect(body, name).toMatch(/case when o\.partner_share_percent is null[\s\S]*then o\.worker_id end/);
      expect(body, name).not.toMatch(/select o\.id, o\.request_id, o\.worker_id/);
    }
    // The rollback gives main's policy and lists back.
    const down = read(DOWN);
    expect(down).not.toContain("not public.offer_identity_withheld_v1");
    expect(down).toMatch(/select o\.id, o\.request_id, o\.worker_id, o\.status,/);
    expect(down).toContain("drop function if exists public.offer_identity_withheld_v1(uuid);");
  });

  it("an own offer of a worker who is a hidden candidate is made as any other, so it names nobody", () => {
    expect(sql).not.toMatch(/raise exception 'already_offered'/);
    const cut = (s: string) => {
      const at = s.indexOf("create or replace function public.submit_agency_candidate_offer_v1(");
      expect(at).toBeGreaterThan(-1);
      return s.slice(at, s.indexOf("$function$;", at));
    };
    const submit = cut(sql);
    // Two sources, two keys: a refusal exactly when the hidden candidate is this worker would name them.
    expect(submit).not.toContain("partner_share_percent is not null");
    expect(submit).toMatch(/on conflict \(agency_company_id, request_id, worker_id\) where \(status = 'offered' and partner_share_percent is null\)/);
    expect(sql).toMatch(/create unique index uq_offer_active_partner on public\.agency_candidate_offers \(partner_share_id, worker_id\)/);
    // What the reviewed function refuses, it still refuses; the rollback gives it back.
    for (const rule of ["'share_not_active'", "'not_owner'", "'not_agency'", "'worker_not_on_roster'", "worker_forbids_agency_v1(v_agency, p_worker_id)"]) expect(submit).toContain(rule);
    expect(cut(read(DOWN))).not.toContain("partner_share_percent");
    expect(sql).toMatch(/md5\(pg_get_functiondef\('public\.submit_agency_candidate_offer_v1\(uuid,uuid,text\)'/);
  });

  it("the caps still count the candidates the lead cannot read", async () => {
    const rows = [
      { offerId: "a", requestId: "r", status: "offered", createdAt: "2026-12-10T10:00:00Z" },
      { offerId: "b", requestId: "r", status: "declined", createdAt: "2026-12-10T10:00:00Z" },
      { offerId: "c", requestId: "x", status: "offered", createdAt: "2026-12-01T10:00:00Z" },
    ];
    expect(withheldCounts(rows, "r", "2026-12-10T00:00:00.000Z")).toEqual({ openOnNeed: 1, last24h: 2 });
    const client = { rpc: async () => ({ data: [{ offer_id: "a", request_id: "r", worker_id: null, offer_status: "offered", created_at: "t" }, { offer_id: "z", worker_id: "w" }], error: null }) };
    expect((await readWithheldOffers(client))?.map((r) => r.offerId)).toEqual(["a"]);
    expect(await readWithheldOffers({ rpc: async () => ({ data: null, error: { code: "x" } }) })).toBeNull();
    for (const f of ["bridge-actions", "partnerships-actions"]) {
      expect(read(`apps/web/lib/agency/${f}.ts`), f).toContain("withheldCounts(");
    }
  });

  it("a deleted partner never turns its candidate into the lead's own, and cannot be accepted", () => {
    expect(sql).toMatch(/check \(partner_share_id is null or partner_share_percent is not null\)/);
    expect(fn("agency_commission_rows_v1")).toMatch(/'direct'::text as role[\s\S]{0,160}where b\.pct is null/);
    expect(fn("respond_agency_candidate_offer_v2")).toMatch(
      /partner_share_percent is not null and \(v_offer\.partner_share_id is not null or p_decision = 'accepted'\)/,
    );
  });

  it("the worker is told before accepting that another organization leads the placement", () => {
    expect(fn("list_my_partner_proposals_v1")).toMatch(/select o\.booking_id[\s\S]*o\.id = pr\.offer_id/);
    expect(fn("list_my_partner_proposals_v1")).not.toMatch(/lead_company_id/);
    const rows = read("apps/web/lib/booking/booking-actions.ts");
    expect(rows).toContain('rpc("list_my_partner_proposals_v1")');
    expect(rows).toMatch(/if \(!ledMissing\) row\.ledByOther = "unknown"/);
    expect(read("apps/web/app/[locale]/dashboard/bookings/page.tsx")).toContain('data-testid="booking-led-by-other"');
    const card = read("apps/web/components/app/conversation/worker-booking-action.tsx");
    expect(card.indexOf("{leadLine}")).toBeGreaterThan(-1);
    expect(card.indexOf("{leadLine}")).toBeLessThan(card.indexOf('phase.kind === "confirm" ? ('));
    expect(read("apps/web/lib/capabilities/team-offer-answer.ts")).toContain('"worker.respond-booking"');
    for (const loc of ["en", "lt", "ru", "uk", "nl", "de", "pl", "sv", "da", "et", "lv", "no"]) {
      const b = JSON.parse(read(`apps/web/messages/${loc}.json`)).bookings as Record<string, string>;
      expect(b.ledByOther, loc).toContain("{agency}");
      expect(b.ledByOtherUnknown, loc).toBeTruthy();
    }
  });

  it("the client sees only its own (lead) agency: no partner column is readable by signed-in callers", () => {
    expect(sql).toMatch(/revoke select on public\.agency_candidate_offers from authenticated;/);
    const grant = sql.match(/grant select \(([^)]*)\)\s+on public\.agency_candidate_offers to authenticated;/);
    expect(grant, "a column-level read grant").not.toBeNull();
    const cols = grant![1].split(",").map((c) => c.trim());
    for (const hidden of ["created_by", "withdrawn_by", "partner_share_id", "partner_share_percent"]) expect(cols).not.toContain(hidden);
    // The lead presents a forwarded candidate as its own: main's acting functions stay exactly main's.
    for (const name of ["withdraw_agency_candidate_offer_v1"]) {
      expect(sql).not.toContain(`create or replace function public.${name}(`);
    }
  });

  it("a partner's candidate carries the LEAD's term, and needs a live partnership to be accepted", () => {
    const v2 = fn("respond_agency_candidate_offer_v2");
    expect(v2).toMatch(/select p\.lead_company_id into v_term_from/);
    expect(v2).toMatch(/where t\.company_id = v_term_from and t\.retired_at is null/);
    // Never told to the client that a partner stood behind the offer.
    expect(v2).toMatch(/if v_term_from is null then raise exception 'offer_not_open'/);
    expect(v2).not.toMatch(/raise exception 'partnership/);
    // The decision and the booking are still v1's.
    expect(v2).toMatch(/public\.respond_agency_candidate_offer_v1\(p_offer_id, p_decision, p_note\)/);
  });

  it("ending the partnership or taking a need back withdraws open offers, never accepted ones", () => {
    for (const name of ["end_agency_partnership_v1", "unshare_request_with_partner_v1"]) {
      expect(fn(name), name).toMatch(/set status = 'withdrawn'[\s\S]*status = 'offered'/);
      expect(fn(name), name).not.toMatch(/status = 'accepted'/);
    }
  });

  it("a commission is due only on a placement and is split by the fixed share", () => {
    const c = fn("agency_commission_rows_v1");
    expect(c).toMatch(/case when g\.started_at is not null then r\.due end/);
    // Rounded ONCE, for the partner; the lead gets the rest, so the parts are the fee exactly.
    expect(c.match(/round\(/g)).toHaveLength(1);
    expect(c).toMatch(/round\(t\.fee_amount \* o\.partner_share_percent \/ 100, 2\) as partner_amount/);
    expect(c).toMatch(/'lead', b\.partner, 100 - b\.pct, b\.fee_amount - b\.partner_amount/);
    expect(c).toMatch(/'partner', b\.agency, b\.pct, b\.partner_amount/);
    expect(c).toMatch(/where public\.owns_company\(r\.me\)/);
    expect(c).not.toMatch(/\b(insert|update|delete)\b/i);
  });

  it("the partner never reads the client's identity, in any read", () => {
    const shape = (name: string) => /returns table \(([\s\S]*?)\)\s*language/.exec(fn(name))?.[1] ?? "";
    // The need's title is the client's own free text: it may name the client.
    expect(shape("list_partner_shared_requests_v1")).not.toMatch(/client|title/);
    expect(shape("list_partner_candidate_proposals_v1")).not.toMatch(/client/);
  });

  it("the lead learns who the worker is only once the worker accepted (owner decision 2026-12-08)", () => {
    const list = fn("list_partner_candidate_proposals_v1");
    expect(list).toMatch(/case when k\.shown then pr\.worker_id end/);
    expect(list).toMatch(/b\.id = o\.booking_id and b\.status = 'accepted'/);
    const grant = /grant select \(([^)]*)\)\s+on public\.agency_partner_candidate_proposals/.exec(sql)?.[1] ?? "";
    expect(grant).toContain("partner_share_id");
    expect(grant).not.toMatch(/worker_id|note|return_reason|_by/);
  });

  it("the worker's own choices stand on both agencies: withdrawn interest, discoverability, OI-198", () => {
    for (const name of ["propose_partner_candidate_v1", "forward_partner_candidate_v1"]) {
      const f = fn(name);
      const first = f.indexOf("insert into");
      // The ban itself is never named: the refusal is the neutral one.
      expect(f).not.toContain("'worker_forbids_agency'");
      for (const code of ["worker_unavailable", "worker_not_discoverable"]) {
        expect(f.indexOf(`'${code}'`), `${name} ${code}`).toBeGreaterThan(-1);
        expect(f.indexOf(`'${code}'`), `${name} ${code}`).toBeLessThan(first);
      }
      expect(f).toMatch(/worker_forbids_agency_v1\(v_partner,[\s\S]*worker_forbids_agency_v1\(v_lead,/);
    }
  });

  it("an agency's fee is read by its clients, never by a worker, and no choice on an open need skips it", () => {
    const terms = read("supabase/migrations/20261210120000_agency_placement_terms_v1.sql");
    for (const s of [terms, sql]) expect(s).toMatch(/retired_at is null and public\.caller_is_agency_client_v1\(company_id\)/);
    expect(terms).toMatch(/respond_agency_candidate_offer_v2\(v_aco, 'accepted', v_note, p_accepted_term_id\)/);
    expect(terms).toMatch(/return public\.select_offer_candidate_v2\(p_candidate_id, p_note, null\)/);
  });

  it("no money moves: no billing, invoice or payment object is touched", () => {
    expect(sql.replace(/--[^\n]*/g, "")).not.toMatch(/\b(invoice|payment|billing|charge)s?\b/i);
  });

  it("the rollback refuses while any partnership, pass or partner offer exists, and restores v2", () => {
    const down = read(DOWN);
    expect(down).toMatch(/ROLLBACK REFUSED/);
    expect(down).toMatch(/where partner_share_id is not null/);
    expect(down).toMatch(/create or replace function public\.respond_agency_candidate_offer_v2/);
    expect(down).not.toMatch(/partner_share_id is not null then|v_term_from/);
    expect(down.split("\n")[0]).not.toMatch(/@human-gate-approved/);
  });
});

describe("agency partnerships — the app holds no rule and no service role", () => {
  const actions = read("apps/web/lib/agency/partnerships-actions.ts");
  const reads = read("apps/web/lib/agency/partnerships.ts");

  it("each action is one database function under the caller's session", () => {
    for (const rpc of [
      "invite_agency_partner_v1",
      "accept_agency_partnership_v1",
      "decline_agency_partnership_v1",
      "end_agency_partnership_v1",
      "share_request_with_partner_v1",
      "unshare_request_with_partner_v1",
      "propose_partner_candidate_v1",
      "forward_partner_candidate_v1",
      "return_partner_candidate_v1",
      "withdraw_partner_candidate_v1",
    ]) {
      expect(actions).toContain(`"${rpc}"`);
    }
    for (const src of [actions, reads]) {
      expect(src).not.toMatch(/supabase\/admin|createAdminClient|SERVICE_ROLE|serviceRole/);
      expect(src).toContain('from "@/lib/supabase/server"');
    }
  });

  it("the employer's fee line follows the client's connection, so a partner's candidate shows the lead's term", () => {
    const terms = read("apps/web/lib/agency/placement-terms.ts");
    expect(terms).toContain("connection:agency_client_connections(agency_company_id)");
    expect(read("apps/web/lib/agency/placement-term-view.ts")).toMatch(
      /terms\.agencyNameByOffer\.get\(offerId\) \?\? listed\.get\(offerId\)/,
    );
    // Every place an agency's candidate is accepted shows the term first.
    for (const f of ["scouting/page", "scouting/pending-received-offers", "offer-notice-panel"]) {
      const src = read(`apps/web/app/[locale]/dashboard/company/${f}.tsx`);
      expect(src, f).toContain("loadOfferTermViews(");
      expect(src, f).toMatch(/<OfferDecisionButtons[\s\S]{0,200}placementTerm=/);
    }
  });

  it("the section lives on the agency's partners page only", () => {
    const page = read("apps/web/app/[locale]/dashboard/company/partners/page.tsx");
    expect(page).toContain("<AgencyPartnershipsSection");
    expect(page).toContain("readAgencyCooperation(ownCompany.id)");
  });
});

describe("agency partnerships — copy in every catalog", () => {
  const LOCALES = ["en", "lt", "ru", "nl", "de", "pl", "sv", "da", "et", "lv", "no"];
  const keys = (o: Record<string, unknown>, p = ""): string[] =>
    Object.entries(o).flatMap(([k, v]) =>
      v && typeof v === "object" ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`],
    );
  const ns = (loc: string) =>
    JSON.parse(read(`apps/web/messages/${loc}.json`)).agencyPartnerships as Record<string, unknown>;
  const en = keys(ns("en")).sort();

  it("all 11 catalogs carry exactly the English keys, with real text", () => {
    for (const loc of LOCALES) {
      expect(keys(ns(loc)).sort(), loc).toEqual(en);
      expect(JSON.stringify(ns(loc)), loc).not.toMatch(/\[EN\]/);
    }
  });

  it("every database refusal has its line", () => {
    const errors = Object.keys((ns("en").errors ?? {}) as Record<string, string>);
    const model = read("apps/web/lib/agency/partnerships-model.ts");
    const codes = /PARTNERSHIP_ERROR_CODES = \[([\s\S]*?)\] as const/.exec(model)?.[1].match(/"(\w+)"/g) ?? [];
    expect(errors.sort()).toEqual(codes.map((c) => c.replaceAll('"', "")).sort());
  });

  it("the invitation is 'created', never 'sent': no e-mail is wired", () => {
    expect((ns("en").invite as Record<string, string>).sent).toMatch(/^Invitation created\./);
  });
});

describe("CI runs the placement-terms walk", () => {
  it("from the agency spec the workflow already lists, with every step registered", () => {
    expect(read(".github/workflows/signup-isolated.yml")).toContain("tests/e2e/agency-roles-isolated.spec.ts");
    expect(read("apps/web/tests/e2e/agency-roles-isolated.spec.ts")).toMatch(/^agencyPlacementTermsJourney\(\);$/m);
    const walk = read("apps/web/tests/e2e/agency-placement-terms-journey.ts");
    for (const step of ["P-1", "P-2", "P-3", "P-4", "P-5", "P-5b", "P-6", "P-7", "P-8"]) {
      expect(walk, step).toContain(`test("${step}. `);
    }
  });
});
