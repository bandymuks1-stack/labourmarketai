import { createHash } from "node:crypto";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { clickUntilVisible } from "./click-until-visible";
import {
  BASE,
  SB_ANON,
  SB_URL,
  accessToken,
  isolatedStack,
  lit,
  onboard,
  publishNeed,
  recordJournal,
  setUpCompany,
  signUp,
  sql,
  stackMailLink,
  userId,
  verifyCompanyAsLocalAdmin,
} from "./isolated-web-a-helpers";

/**
 * THE MCP WRITE DOOR, PAIR BY PAIR, on the THROWAWAY local stack
 * (.github/workflows/signup-isolated.yml). Journey matrix 2026-12-13, lane L4:
 * 51 of the 76 two-step (prepare -> confirm) writes had never been called
 * through `POST /api/mcp`. This walk calls every one of them that no other
 * lane owns, exactly as an external assistant does: the person's OWN bearer
 * token, JSON-RPC `tools/call`, no cookie. For each pair:
 *
 *   - STOLEN TOKEN: a token minted for the right person is refused when
 *     another person spends it;
 *   - WRONG ROLE: a person without the role prepares and confirms the same
 *     act on the same record, and is refused (at prepare or at confirm);
 *   - EFFECT: the right person prepares (nothing is written), confirms, and
 *     the stored row (or the canonical read) shows the act.
 *
 * Not here (owned elsewhere): organization_offer_*, company_respond-offer,
 * company_respond-team-offer, agency_propose-candidate (#4064, #4052, #4065,
 * chain lane).
 *
 * Also here, because they need the same cast:
 *   SR-8  people search: a company searches its need's candidates and finds
 *         the discoverable worker; an undiscoverable one with the same work
 *         stays absent (MCP candidate_search and the scouting page);
 *   SR-9  organization directory search on the Network page;
 *   O-5a  (3.35) a known overlap: the worker's accept shows the clash with
 *         its alternatives (calendar, ordinary decline) beside the override,
 *         and accepting anyway keeps one retained acknowledgement.
 *
 * Each pair is recorded, not thrown: one run reports every pair, and the last
 * test fails if any pair failed. SEEDING: none, apart from the existing local
 * admin identity (verifyCompanyAsLocalAdmin). Synthetic people only, in a
 * database that dies with the CI job. Result class: PASS_CI_ONLY.
 */

test.skip(!isolatedStack(), "isolated local stack only (SIGNUP_ISOLATED=1 against a local Supabase)");
test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);

const RUN = Date.now().toString(36);
const mail = (who: string) => `mcpw-${who}-${RUN}@example.test`;
const C = mail("co"); // employer, owner of need N1
const S = mail("st"); // a second employer: the stranger, and the SR-8 searcher
const W = mail("w"); // discoverable worker
const X = mail("x"); // undiscoverable worker, the roster invitee
const A = mail("ag"); // staffing agency
const I = mail("edu"); // education institution
const L = mail("learner");
const R = mail("rep"); // representative claiming a discovered company
const ADM = mail("adm"); // operator 1 (verifies C, sends the claim invitation)
const ADM2 = mail("adm2"); // operator 2 (verifies S, decides the claim)
const C_ORG = `Door Builders ${RUN}`;
const S_ORG = `Door Stranger Works ${RUN}`;
const A_ORG = `Door Staffing ${RUN}`;
const I_ORG = `Door Vocational School ${RUN}`;
const ROLE = `Bathroom tiler ${RUN}`;
const S_ROLE = `Shower tiler ${RUN}`;
const WORK_TEXT = "Tiled bathroom floors and walls, waterproofing in the shower, grouting, 8 hours";

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

type ToolResult = { ok: boolean; code?: string; data?: Record<string, unknown>; message?: string };
type Row = Record<string, unknown>;

// ── the door ────────────────────────────────────────────────────────────────

let rpcId = 0;
async function tool(address: string, name: string, args: Row = {}): Promise<ToolResult> {
  const res = await fetch(`${BASE}/api/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${await accessToken(address)}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  let body: { result?: { structuredContent?: ToolResult }; error?: { message?: string } } | null = null;
  try {
    body = JSON.parse(text);
  } catch {
    // An SSE frame: the JSON is on the data line.
    const line = text.split("\n").find((l) => l.startsWith("data:"));
    if (line) body = JSON.parse(line.slice(5));
  }
  const out = body?.result?.structuredContent;
  if (!out) throw new Error(`${name}: no structured result (HTTP ${res.status}) ${text.slice(0, 300)}`);
  return out;
}

const brief = (r: ToolResult) => JSON.stringify({ ok: r.ok, code: r.code, message: r.message?.slice(0, 160) });

/** The first object anywhere in `value` for which `pred` holds. */
function deepFind(value: unknown, pred: (o: Row) => boolean): Row | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const hit = deepFind(v, pred);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === "object") {
    const o = value as Row;
    if (pred(o)) return o;
    for (const v of Object.values(o)) {
      const hit = deepFind(v, pred);
      if (hit) return hit;
    }
  }
  return null;
}

/** The first string anywhere in `value` that matches. */
function deepString(value: unknown, re: RegExp): string | null {
  if (typeof value === "string") return re.test(value) ? value : null;
  if (Array.isArray(value)) {
    for (const v of value) {
      const hit = deepString(v, re);
      if (hit) return hit;
    }
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value as Row)) {
      const hit = deepString(v, re);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * One two-step write.
 *  - `bridge`: the web chat's action bridged (`<id>_prepare` / `<id>_confirm`),
 *    confirmed with `{ input, confirmationToken }`;
 *  - `flat`:   a capability pair (`_draft` / `_confirm`, `_preview` / `_confirm`),
 *    confirmed with the same arguments plus `confirmationToken`.
 */
type Mode = "bridge" | "flat";
type Pair = { prepare: string; confirm: string; mode: Mode };
const bridge = (base: string): Pair => ({ prepare: `${base}_prepare`, confirm: `${base}_confirm`, mode: "bridge" });
const flat = (base: string, draft = "draft"): Pair => ({ prepare: `${base}_${draft}`, confirm: `${base}_confirm`, mode: "flat" });

async function prepare(address: string, p: Pair, args: Row): Promise<ToolResult> {
  return tool(address, p.prepare, args);
}
function confirmArgs(p: Pair, args: Row, prepared: ToolResult): Row {
  const token = String(prepared.data?.confirmationToken ?? "");
  return p.mode === "bridge" ? { input: prepared.data?.input ?? args, confirmationToken: token } : { ...args, confirmationToken: token };
}

/** Prepare then confirm as `address`; throws unless both succeed. */
async function act(address: string, p: Pair, args: Row): Promise<ToolResult> {
  const prepared = await prepare(address, p, args);
  expect(prepared.ok, `${p.prepare}: ${brief(prepared)}`).toBe(true);
  expect(String(prepared.data?.confirmationToken ?? ""), `${p.prepare} returns a token`).not.toBe("");
  const done = await tool(address, p.confirm, confirmArgs(p, args, prepared));
  expect(done.ok, `${p.confirm}: ${brief(done)}`).toBe(true);
  return done;
}

/** The person without the role is refused, at prepare or at confirm. */
async function refused(address: string, p: Pair, args: Row, what: string): Promise<string> {
  const prepared = await prepare(address, p, args);
  if (!prepared.ok) return `${what}: refused at prepare (${prepared.code})`;
  const done = await tool(address, p.confirm, confirmArgs(p, args, prepared));
  expect(done.ok, `${what}: the wrong person's confirm was accepted ${brief(done)}`).toBe(false);
  return `${what}: refused at confirm (${done.code})`;
}

/** A token minted for `owner` is refused when `thief` spends it. */
async function stolen(owner: string, thief: string, p: Pair, args: Row): Promise<void> {
  const prepared = await prepare(owner, p, args);
  expect(prepared.ok, `${p.prepare} (owner): ${brief(prepared)}`).toBe(true);
  const done = await tool(thief, p.confirm, confirmArgs(p, args, prepared));
  expect(done.ok, `${p.confirm}: another person spent the owner's token ${brief(done)}`).toBe(false);
}

// ── the record of every pair ────────────────────────────────────────────────

type Outcome = { pair: string; status: "PASS" | "FAIL"; detail: string };
const outcomes: Outcome[] = [];
async function pair(name: string, fn: () => Promise<string | void>): Promise<void> {
  try {
    const detail = (await fn()) ?? "";
    outcomes.push({ pair: name, status: "PASS", detail });
    console.info(`[mcp-door] PASS ${name} ${detail}`);
  } catch (e) {
    const detail = (e instanceof Error ? e.message : String(e)).split("\n").slice(0, 4).join(" ").slice(0, 600);
    outcomes.push({ pair: name, status: "FAIL", detail });
    console.info(`[mcp-door] FAIL ${name} ${detail}`);
  }
}

// ── the cast ───────────────────────────────────────────────────────────────

const s: Record<string, string> = {};
const one = <T>(q: string): T | undefined => sql<T>(q)[0];
const n = (q: string): number => sql<{ n: number }>(`select count(*)::int as n from (${q}) q`)[0]!.n;
const orgOf = (owner: string) =>
  one<{ id: string; company: string | null }>(
    `select id, legacy_company_id as company from public.organizations where owner_profile_id = ${lit(owner)} order by created_at limit 1`,
  )!;
const workerOf = (profile: string) => one<{ id: string }>(`select id from public.workers where profile_id = ${lit(profile)}`)?.id ?? "";

async function fresh(browser: Browser): Promise<Page> {
  return (await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "UTC" })).newPage();
}
async function verifyEmail(page: Page, address: string): Promise<void> {
  await page.goto(`${BASE}/en/dashboard/network`);
  const prompt = page.getByTestId("network-email-unverified");
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  await prompt.getByTestId("verify-email-send").click();
  await expect(prompt.getByTestId("verify-email-sent")).toBeVisible({ timeout: 30_000 });
  await page.goto(await stackMailLink(address));
  await page.waitForURL((u) => !u.pathname.includes("/auth/callback"), { timeout: 60_000 });
}
async function company(browser: Browser, address: string, intent: "hire" | "agency", org: string): Promise<Page> {
  const p = await fresh(browser);
  await signUp(p, BASE, address);
  await onboard(p, intent, `Door Owner ${org}`);
  await setUpCompany(p, org);
  await verifyEmail(p, address);
  return p;
}
async function person(browser: Browser, address: string, intent: "work" | "student", name: string): Promise<Page> {
  const p = await fresh(browser);
  await signUp(p, BASE, address);
  if (intent === "student") {
    // A student must name the school (onboarding-wizard refuses
    // institution_missing), so the shared onboard() would never leave the form.
    await p.getByTestId("onboarding-intent-student").click();
    await expect(p.getByTestId("onboarding-intent-student")).toHaveAttribute("aria-pressed", "true");
    await p.getByTestId("onboarding-intents-continue").click();
    await p.getByTestId("onboarding-display-name").fill(name);
    await p.getByTestId("onboarding-country").click();
    await p.getByRole("option", { name: /Lithuania/ }).first().click();
    await expect(p.getByTestId("onboarding-student-fields")).toBeVisible();
    await p.getByTestId("onboarding-institution").fill(`Door School ${name}`);
    await p.getByTestId("onboarding-program").fill("Hospitality and catering");
    await p.getByTestId("onboarding-submit").click();
  } else {
    await onboard(p, intent, name);
  }
  // Wait for the profile to exist: only the dashboard proves the submit
  // finished (an /en/onboarding match is the page we were already on, and a
  // goto before the redirect can abort the profile creation).
  await p.waitForURL(/\/en\/dashboard/, { timeout: 60_000 });
  await verifyEmail(p, address);
  return p;
}
async function grantDiscoverability(p: Page): Promise<void> {
  await p.goto(`${BASE}/en/dashboard/privacy#visibility`);
  const vis = p.getByRole("main").getByTestId("privacy-visibility");
  await expect(vis).toBeVisible({ timeout: 60_000 });
  await clickUntilVisible(vis.getByTestId("discoverability-open"), vis.getByTestId("discoverability-grant"));
  await vis.getByTestId("discoverability-grant").click();
  await expect(vis.getByTestId("discoverability-granted")).toBeVisible({ timeout: 30_000 });
}

const pages: Record<string, Page> = {};

test("D-0. the cast: two verified employers with a need each, an agency, an institution, workers, a learner, a representative", async ({ browser }) => {
  pages.C = await company(browser, C, "hire", C_ORG);
  await publishNeed(pages.C, BASE, ROLE, "LT");
  await verifyCompanyAsLocalAdmin(C, ADM);
  pages.S = await company(browser, S, "hire", S_ORG);
  await publishNeed(pages.S, BASE, S_ROLE, "LT");
  await verifyCompanyAsLocalAdmin(S, ADM2);
  pages.A = await company(browser, A, "agency", A_ORG);

  // The institution signs up through its own door (recognition-chain-isolated I-1).
  const school = await fresh(browser);
  await school.goto(`${BASE}/en/auth/signup?next=${encodeURIComponent("/dashboard/start/company?capability=training_provider")}`);
  await school.locator('input[type="email"]').fill(I);
  await school.locator('input[name="password"]').fill("Synthetic-Pass-2026!");
  await school.locator('input[name="confirm_password"]').fill("Synthetic-Pass-2026!");
  await school.locator('form button[type="submit"]').click();
  await school.waitForURL(/\/en\/onboarding/, { timeout: 60_000 });
  // The door hands "education" to onboarding already selected (landing-handoff.ts), so a tap
  // would switch it off: choose it only if the hand-off has not (acceptance-matrix-isolated).
  const card = school.getByTestId("onboarding-intent-education");
  await expect(card).toBeVisible({ timeout: 30_000 });
  await school.waitForLoadState("networkidle").catch(() => {});
  if ((await card.getAttribute("aria-pressed")) !== "true") await card.click();
  await expect(card, "the institution door selects education").toHaveAttribute("aria-pressed", "true");
  await school.getByTestId("onboarding-intents-continue").click();
  await school.getByTestId("onboarding-display-name").fill(`Door Lecturer ${RUN}`);
  await school.getByTestId("onboarding-country").click();
  await school.getByRole("option", { name: /Lithuania/ }).first().click();
  await school.getByTestId("onboarding-submit").click();
  await setUpCompany(school, I_ORG);
  pages.I = school;

  pages.W = await person(browser, W, "work", `Door Worker ${RUN}`);
  pages.X = await person(browser, X, "work", `Door Hidden Worker ${RUN}`);
  pages.L = await person(browser, L, "student", `Door Learner ${RUN}`);
  pages.R = await person(browser, R, "work", `Door Representative ${RUN}`);

  for (const [k, addr] of [["c", C], ["s", S], ["a", A], ["i", I], ["w", W], ["x", X], ["l", L], ["r", R], ["adm", ADM], ["adm2", ADM2]] as const) {
    s[`${k}Id`] = await userId(addr);
  }
  for (const k of ["c", "s", "a", "i"] as const) {
    const o = orgOf(s[`${k}Id`]!);
    expect(o?.id, `${k}: one organization`).toBeTruthy();
    s[`${k}Org`] = o.id;
    s[`${k}Company`] = o.company ?? "";
  }
  s.n1 = one<{ id: string }>(`select id from public.customer_requests where (title = ${lit(ROLE)} or role_or_work_type = ${lit(ROLE)}) and profile_id = ${lit(s.cId!)}`)!.id;
  s.nS = one<{ id: string }>(`select id from public.customer_requests where (title = ${lit(S_ROLE)} or role_or_work_type = ${lit(S_ROLE)}) and profile_id = ${lit(s.sId!)}`)!.id;
  s.wWorker = workerOf(s.wId!);
  s.xWorker = workerOf(s.xId!);
  expect(s.wWorker && s.xWorker, "both workers have a worker record").toBeTruthy();
});

// ── worker: work card, visibility, work evidence ────────────────────────────

test("D-1. work_card.save (worker) and the work both workers record", async () => {
  await pair("work_card.save", async () => {
    const p = flat("work_card_save");
    const args = { availabilityStatus: "available", locationCountry: "LT", preferredCountries: ["LT"] };
    await stolen(W, X, p, args);
    await act(W, p, args);
    const row = one<{ a: string | null }>(`select availability_status as a from public.workers where id = ${lit(s.wWorker!)}`);
    expect(row?.a, "availability stored").toBe("available");
    return "stolen token refused; availability stored";
  });
  // W may be found; X may not. Both record the same day of tiling work.
  await grantDiscoverability(pages.W!);
  await recordJournal(pages.W!, BASE, WORK_TEXT);
  await recordJournal(pages.X!, BASE, WORK_TEXT);
});

test("D-2. SR-8: the stranger company searches its need's candidates by profession and place", async () => {
  await pair("SR-8 people search (MCP candidate_search + scouting page)", async () => {
    const r = await tool(S, "candidate_search", { requestId: s.nS!, limit: 50 });
    expect(r.ok, `candidate_search: ${brief(r)}`).toBe(true);
    const ids = ((r.data?.candidates as { workerId: string }[] | undefined) ?? []).map((c) => c.workerId);
    expect(ids, "the discoverable worker with matching work is found").toContain(s.wWorker);
    expect(ids, "the undiscoverable worker with the same work stays absent").not.toContain(s.xWorker);
    const p = pages.S!;
    await p.goto(`${BASE}/en/dashboard/company/scouting?request=${s.nS}`);
    const main = p.getByRole("main");
    await expect(main.getByTestId(`scout-candidate-${s.wWorker}`), "the scouting page shows the same person").toBeVisible({ timeout: 60_000 });
    await expect(main.getByTestId(`scout-candidate-${s.xWorker}`)).toHaveCount(0);
    await p.goto(`${BASE}/en/dashboard/company/scouting?request=${s.nS}&country=LT`);
    await expect(main.getByTestId(`scout-candidate-${s.wWorker}`), "the place filter keeps them").toBeVisible({ timeout: 60_000 });
    return `${ids.length} candidate(s); place filter LT keeps the worker`;
  });
  // Both workers raise a hand on N1 (setup, through the covered interest pair);
  // W also on the stranger's need, for the overlap step.
  for (const [who, need] of [[W, s.n1], [X, s.n1], [W, s.nS]] as const) {
    const prepared = await tool(who, "interest_express_draft", { requestId: need });
    expect(prepared.ok, `interest draft: ${brief(prepared)}`).toBe(true);
    const done = await tool(who, "interest_express_confirm", { requestId: need, confirmationToken: String(prepared.data?.confirmationToken ?? "") });
    expect(done.ok, `interest confirm: ${brief(done)}`).toBe(true);
  }
});

// ── employer on its need ────────────────────────────────────────────────────

test("D-3. shortlist, confirm-need, contact-worker (employer on its own need)", async () => {
  await pair("shortlist.add", async () => {
    const p = flat("shortlist_add");
    const args = { requestId: s.n1!, workerId: s.wWorker!, status: "interested", note: `door ${RUN}` };
    const wrong = await refused(S, p, args, "another company");
    await stolen(C, S, p, args);
    await act(C, p, args);
    expect(n(`select 1 from public.demand_shortlist where request_id = ${lit(s.n1!)} and worker_id = ${lit(s.wWorker!)} and status = 'interested'`)).toBe(1);
    return wrong;
  });
  await pair("shortlist.remove", async () => {
    const p = flat("shortlist_remove");
    const args = { requestId: s.n1!, workerId: s.wWorker!, reason: "Not the right dates for this need" };
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    expect(n(`select 1 from public.demand_shortlist where request_id = ${lit(s.n1!)} and worker_id = ${lit(s.wWorker!)} and status = 'not_fit'`)).toBe(1);
    return wrong;
  });
  await pair("company.confirm-need", async () => {
    const p = bridge("company_confirm-need");
    const args = { requestId: s.n1! };
    const wrong = await refused(S, p, args, "another company");
    await stolen(C, S, p, args);
    const done = await act(C, p, args);
    const payload = one<{ j: string }>(`select coalesce(payload->'structured_need'->>'skill_slugs', '') as j from public.customer_requests where id = ${lit(s.n1!)}`)?.j ?? "";
    expect(payload, `the confirmed skills are stored (${brief(done)})`).not.toBe("");
    return wrong;
  });
  await pair("company.contact-worker", async () => {
    const p = bridge("company_contact-worker");
    const args = { requestId: s.n1!, workerId: s.wWorker! };
    // shortlist.remove above marked W not_fit, and a company contacts only a
    // person on its need's shortlist (communication-eligibility): put W back.
    await act(C, flat("shortlist_add"), { requestId: s.n1!, workerId: s.wWorker!, status: "interested", note: `door again ${RUN}` });
    const before = n(`select 1 from public.conversations where created_by = ${lit(s.cId!)}`);
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    expect(n(`select 1 from public.conversations where created_by = ${lit(s.cId!)}`), "a conversation is opened").toBeGreaterThan(before);
    return wrong;
  });
});

// ── bookings ────────────────────────────────────────────────────────────────

const bookingOf = (owner: string, worker: string, request: string) =>
  one<{ id: string; status: string; start_date: string | null }>(
    `select id, status, start_date::text from public.booking_requests where owner_id = ${lit(owner)} and worker_id = ${lit(worker)} and request_id = ${lit(request)} order by created_at desc limit 1`,
  );

test("D-4. propose-booking, worker respond-booking, reschedule, withdraw", async () => {
  await pair("company.propose-booking", async () => {
    const p = bridge("company_propose-booking");
    const args = { requestId: s.n1!, workerId: s.wWorker!, startDate: day(60), expectedEndDate: day(70), locationCountry: "LT", role: "Tiler", note: `QA-SYNTHETIC door ${RUN}` };
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    const b = bookingOf(s.cId!, s.wWorker!, s.n1!);
    expect(b?.status, "the proposal is stored").toBe("proposed");
    s.b1 = b!.id;
    return wrong;
  });
  await pair("worker.respond-booking", async () => {
    const p = bridge("worker_respond-booking");
    const args = { bookingId: s.b1!, decision: "accepted" };
    const wrong = await refused(X, p, args, "another worker");
    await stolen(W, X, p, args);
    await act(W, p, args);
    expect(bookingOf(s.cId!, s.wWorker!, s.n1!)?.status, "accepted").toBe("accepted");
    return wrong;
  });
  // A proposal to X on the same need, moved and then withdrawn by the company.
  await pair("booking.reschedule", async () => {
    // A proposal reaches only a worker the company may contact
    // (propose_booking_request: can_view_worker, else worker_not_reachable).
    // X stayed hidden for SR-8 (D-2); X now lets companies find them.
    await grantDiscoverability(pages.X!);
    await act(C, bridge("company_propose-booking"), { requestId: s.n1!, workerId: s.xWorker!, startDate: day(90), expectedEndDate: day(95), note: `QA-SYNTHETIC door ${RUN}` });
    s.b3 = bookingOf(s.cId!, s.xWorker!, s.n1!)!.id;
    const p = flat("booking_reschedule");
    const args = { bookingId: s.b3!, startDate: day(100), endDate: day(105), note: "Moved by a week" };
    const wrong = await refused(S, p, args, "another company");
    await stolen(C, S, p, args);
    await act(C, p, args);
    const moved = bookingOf(s.cId!, s.xWorker!, s.n1!);
    expect(moved?.start_date, "the new start is stored").toBe(day(100));
    // A reschedule may supersede the proposal with a new one: withdraw what is current.
    s.b3 = moved!.id;
    return wrong;
  });
  await pair("booking.withdraw", async () => {
    const p = flat("booking_withdraw");
    const args = { bookingId: s.b3!, reasonNote: "Plans changed" };
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    expect(bookingOf(s.cId!, s.xWorker!, s.n1!)?.status, "withdrawn").toBe("withdrawn");
    return wrong;
  });
});

test("D-5. O-5a (3.35): a known overlap shows its alternatives beside the override", async () => {
  await pair("O-5a booking overlap (3.35)", async () => {
    // The stranger company proposes dates that overlap W's accepted booking.
    await act(S, bridge("company_propose-booking"), { requestId: s.nS!, workerId: s.wWorker!, startDate: day(65), expectedEndDate: day(75), note: `QA-SYNTHETIC overlap ${RUN}` });
    const b2 = bookingOf(s.sId!, s.wWorker!, s.nS!)!.id;
    // At the MCP door an unacknowledged overlap is refused, and nothing is accepted.
    const plain = await tool(W, "worker_respond-booking_prepare", { bookingId: b2, decision: "accepted" });
    if (plain.ok) {
      const tried = await tool(W, "worker_respond-booking_confirm", { input: plain.data?.input, confirmationToken: String(plain.data?.confirmationToken ?? "") });
      expect(tried.ok, `an unacknowledged overlap was accepted at the door ${brief(tried)}`).toBe(false);
    }
    expect(bookingOf(s.sId!, s.wWorker!, s.nS!)?.status).toBe("proposed");
    // The person, on the web: the clash, its alternatives, then the override.
    const p = pages.W!;
    await p.goto(`${BASE}/en/dashboard/bookings`);
    const row = p.getByRole("main").getByTestId(`booking-${b2}`);
    await expect(row).toBeVisible({ timeout: 60_000 });
    await row.getByTestId("booking-accept-open").click();
    await expect(row.getByTestId("booking-accept-disclosure")).toBeVisible();
    await row.getByTestId("booking-accept-confirm").click();
    const conflict = row.getByTestId("booking-conflict");
    await expect(conflict, "ordinary acceptance reports the known clash").toBeVisible({ timeout: 30_000 });
    await expect(row.getByTestId("booking-responded")).toHaveCount(0);
    const calendar = row.getByTestId("booking-conflict-calendar");
    await expect(calendar, "the calendar alternative is offered").toBeVisible();
    const destination = new URL((await calendar.getAttribute("href")) ?? "", p.url());
    expect(destination.pathname).toMatch(/\/dashboard\/planning$/);
    expect(destination.searchParams.get("view")).toBe("day");
    await row.getByTestId("booking-conflict-decline-open").click();
    const form = row.getByTestId("booking-decline-form");
    await expect(form, "the decline alternative opens the ordinary decline step").toBeVisible({ timeout: 30_000 });
    await form.getByRole("button", { name: /Cancel/ }).click();
    await expect(form).toHaveCount(0);
    await expect(conflict, "cancelling returns to the clash").toBeVisible();
    expect(bookingOf(s.sId!, s.wWorker!, s.nS!)?.status, "opening and cancelling the decline wrote nothing").toBe("proposed");
    await row.getByTestId("booking-accept-anyway").click();
    await expect(row.getByTestId("booking-responded")).toBeVisible({ timeout: 30_000 });
    await expect(row.getByTestId("booking-clash-acknowledged")).toBeVisible();
    expect(
      sql<{ status: string; ack: boolean }>(`select status, clash_acknowledged as ack from public.booking_requests where id = ${lit(b2)}`),
    ).toEqual([{ status: "accepted", ack: true }]);
    expect(bookingOf(s.cId!, s.wWorker!, s.n1!)?.status, "the earlier booking stays accepted").toBe("accepted");
    expect(
      n(`select 1 from public.booking_request_events where booking_request_id = ${lit(b2)} and event_type = 'clash_acknowledged' and related_booking_request_id = ${lit(s.b1!)}`),
      "one retained acknowledgement naming the known overlap",
    ).toBe(1);
    return "clash + calendar + decline alternative shown; override stored with one receipt";
  });
});

// ── roster, rename, company data, public page ───────────────────────────────

test("D-6. roster invitation and its answer; rename; company data; capabilities; public page", async () => {
  await pair("company.invite-worker", async () => {
    const p = bridge("company_invite-worker");
    const args = { email: X, note: `Join our tiling team ${RUN}` };
    const wrong = await refused(W, p, args, "a worker");
    await act(C, p, args);
    expect(n(`select 1 from public.company_worker_invitations where lower(invited_email) = lower(${lit(X)}) and status = 'pending'`)).toBe(1);
    return wrong;
  });
  await pair("worker.respond-invitation (company roster)", async () => {
    const list = await tool(X, "invitations_list");
    expect(list.ok, `invitations_list: ${brief(list)}`).toBe(true);
    const item = deepFind(list.data, (o) => (o.ref as Row | undefined)?.source === "company_roster");
    expect(item, "the roster invitation is listed for the invitee").toBeTruthy();
    const ref = item!.ref as Row;
    const p = bridge("worker_respond-invitation");
    const args = { input: { ...ref, decision: "accepted" } };
    const wrong = await refused(W, p, args, "another worker");
    await act(X, p, args);
    expect(
      n(`select 1 from public.company_workers cw where cw.worker_id = ${lit(s.xWorker!)} and cw.status = 'active'`),
      "the invitee is on the roster",
    ).toBeGreaterThanOrEqual(1);
    return wrong;
  });
  await pair("company.rename-organization", async () => {
    const p = bridge("company_rename-organization");
    const name = `${A_ORG} Group`;
    const args = { name, expectedOrganizationId: s.aOrg! };
    const wrong = await refused(W, p, args, "a worker");
    await stolen(A, W, p, args);
    await act(A, p, args);
    expect(one<{ d: string }>(`select display_name as d from public.organizations where id = ${lit(s.aOrg!)}`)?.d).toBe(name);
    return wrong;
  });
  await pair("organization.setup", async () => {
    const p = flat("organization_setup");
    const site = `https://door-${RUN}.example.test`;
    const args = { companyId: s.aCompany!, legalName: A_ORG, country: "LT", website: site };
    const wrong = await refused(X, p, args, "a worker");
    await act(A, p, args);
    const hit = one<{ hit: boolean }>(`select (to_jsonb(c)::text like ${lit(`%door-${RUN}.example.test%`)}) as hit from public.companies c where c.id = ${lit(s.aCompany!)}`)?.hit;
    expect(hit, "the website is stored on the company").toBe(true);
    return wrong;
  });
  await pair("organization.capabilities.declare", async () => {
    const p = flat("organization_capabilities_declare");
    const args = { organizationId: s.aOrg!, capabilities: ["client"] };
    const wrong = await refused(X, p, args, "a worker");
    await act(A, p, args);
    const read = await tool(A, "organization_capabilities_get", { organizationId: s.aOrg! });
    expect(JSON.stringify(read.data ?? {}), `capabilities readback ${brief(read)}`).toContain("client");
    return wrong;
  });
  await pair("organization.public_profile.set", async () => {
    const p = flat("organization_public_profile_set");
    const slug = `door-${RUN}`;
    const args = { organizationId: s.aOrg!, enabled: true, slug, tagline: "Synthetic staffing walk" };
    const wrong = await refused(X, p, args, "a worker");
    await act(A, p, args);
    const read = await tool(A, "organization_public_profile_get", { organizationId: s.aOrg! });
    expect(JSON.stringify(read.data ?? {}), `public profile readback ${brief(read)}`).toContain(slug);
    return wrong;
  });
});

// ── commercial records, listings, leave ──────────────────────────────────────

test("D-7. proposal and contract status, contract delete, listing status and delete, absence cancel", async () => {
  await pair("proposal.status_set", async () => {
    const created = await tool(C, "proposal_create", { title: `Door proposal ${RUN}`, amountCents: 125000, customerRequestId: s.n1! });
    expect(created.ok, `proposal_create: ${brief(created)}`).toBe(true);
    const id = one<{ id: string }>(`select id from public.proposals where title = ${lit(`Door proposal ${RUN}`)}`)!.id;
    const p = flat("proposal_status_set");
    const args = { proposalId: id, status: "sent" };
    const wrong = await refused(S, p, args, "another company");
    await stolen(C, S, p, args);
    await act(C, p, args);
    expect(one<{ st: string }>(`select status as st from public.proposals where id = ${lit(id)}`)?.st).toBe("sent");
    return wrong;
  });
  await pair("contract.status_set", async () => {
    const created = await tool(C, "contract_create", { title: `Door contract ${RUN}`, valueCents: 250000 });
    expect(created.ok, `contract_create: ${brief(created)}`).toBe(true);
    s.contract = one<{ id: string }>(`select id from public.contracts where title = ${lit(`Door contract ${RUN}`)}`)!.id;
    const p = flat("contract_status_set");
    const args = { contractId: s.contract!, status: "active" };
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    expect(one<{ st: string }>(`select status as st from public.contracts where id = ${lit(s.contract!)}`)?.st).toBe("active");
    return wrong;
  });
  await pair("contract.delete", async () => {
    const p = flat("contract_delete");
    const args = { contractId: s.contract! };
    const wrong = await refused(S, p, args, "another company");
    expect(n(`select 1 from public.contracts where id = ${lit(s.contract!)}`), "the wrong person deleted nothing").toBe(1);
    await act(C, p, args);
    expect(n(`select 1 from public.contracts where id = ${lit(s.contract!)}`)).toBe(0);
    return wrong;
  });
  await pair("marketplace_listing.status_set", async () => {
    const title = `Door scaffolding for rent ${RUN}`;
    const created = await tool(C, "marketplace_listing_create", { listingKind: "rental", category: "equipment", title, locationCountry: "LT" });
    expect(created.ok, `marketplace_listing_create: ${brief(created)}`).toBe(true);
    s.listing = one<{ id: string }>(`select id from public.marketplace_listings where title = ${lit(title)}`)!.id;
    const p = flat("marketplace_listing_status_set");
    const args = { listingId: s.listing!, status: "paused" };
    const wrong = await refused(S, p, args, "another company");
    // A new listing is a draft, and only a published listing can be paused
    // (listingAdapter: draft -> active -> paused): publish it first.
    await act(C, p, { listingId: s.listing!, status: "active" });
    expect(one<{ st: string }>(`select status as st from public.marketplace_listings where id = ${lit(s.listing!)}`)?.st).toBe("active");
    await act(C, p, args);
    expect(one<{ st: string }>(`select status as st from public.marketplace_listings where id = ${lit(s.listing!)}`)?.st).toBe("paused");
    return wrong;
  });
  await pair("marketplace_listing.delete", async () => {
    const p = flat("marketplace_listing_delete");
    const args = { listingId: s.listing! };
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    expect(n(`select 1 from public.marketplace_listings where id = ${lit(s.listing!)} and coalesce(status, '') <> 'deleted'`)).toBe(0);
    return wrong;
  });
  await pair("absence.cancel", async () => {
    const req = flat("absence_request");
    await act(W, req, { workerId: s.wWorker!, absenceType: "annual_leave", startDate: day(120), endDate: day(122), note: `door ${RUN}` });
    const ab = one<{ id: string }>(`select id from public.worker_absences where worker_id = ${lit(s.wWorker!)} and start_date = ${lit(day(120))}::date`)!;
    const p = flat("absence_cancel");
    const args = { absenceId: ab.id };
    const wrong = await refused(X, p, args, "another worker");
    await stolen(W, X, p, args);
    await act(W, p, args);
    expect(one<{ st: string }>(`select status as st from public.worker_absences where id = ${lit(ab.id)}`)?.st).toBe("cancelled");
    return wrong;
  });
});

// ── the agency bridge ──────────────────────────────────────────────────────

test("D-8. agency invites clients; one accepts and shares its need, the other declines", async () => {
  const connection = (email: string) =>
    one<{ id: string; status: string }>(
      `select id, status from public.agency_client_connections where agency_company_id = ${lit(s.aCompany!)} and lower(invited_email) = lower(${lit(email)}) order by created_at desc limit 1`,
    );
  await pair("agency.invite-client", async () => {
    const p = bridge("agency_invite-client");
    const wrong = await refused(W, p, { email: C }, "a worker");
    await act(A, p, { email: C });
    await act(A, p, { email: S });
    expect(connection(C)?.status).toBe("pending");
    expect(connection(S)?.status).toBe("pending");
    return wrong;
  });
  await pair("company.accept-connection", async () => {
    const id = connection(C)!.id;
    const p = bridge("company_accept-connection");
    const wrong = await refused(S, p, { connectionId: id }, "a company the invitation is not for");
    await act(C, p, { connectionId: id });
    expect(connection(C)?.status).toBe("active");
    return wrong;
  });
  await pair("company.decline-connection", async () => {
    const id = connection(S)!.id;
    const p = bridge("company_decline-connection");
    const wrong = await refused(W, p, { connectionId: id }, "a worker");
    await act(S, p, { connectionId: id });
    expect(connection(S)?.status).toBe("declined");
    return wrong;
  });
  await pair("company.share-request", async () => {
    const id = connection(C)!.id;
    const p = bridge("company_share-request");
    const args = { connectionId: id, requestId: s.n1! };
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    expect(n(`select 1 from public.agency_client_request_shares where connection_id = ${lit(id)} and request_id = ${lit(s.n1!)} and status = 'active'`)).toBe(1);
    return wrong;
  });
});

// ── projects: readiness, moving a worker, confirming work, forecast cadence ─

test("D-9. request-readiness, move-worker, confirm-work, forecast cadence", async () => {
  const project = (title: string) => one<{ id: string }>(`select id from public.projects where title = ${lit(title)} order by created_at desc limit 1`)?.id ?? "";
  for (const t of [`Door site A ${RUN}`, `Door site B ${RUN}`]) {
    await act(C, flat("project_create"), { title: t, city: "Vilnius", country: "LT" });
  }
  s.p1 = project(`Door site A ${RUN}`);
  s.p2 = project(`Door site B ${RUN}`);
  await act(C, flat("assignment_create"), { projectId: s.p1!, workerProfileId: s.wId! });

  await pair("company.request-readiness", async () => {
    const body = `Please bring your safety boots and ID ${RUN}`;
    const p = bridge("company_request-readiness");
    const args = { projectId: s.p1!, workerProfileId: s.wId!, body };
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    expect(n(`select 1 from public.conversation_messages where body = ${lit(body)}`), "the instruction is in the project's thread").toBe(1);
    return wrong;
  });
  await pair("company.move-worker", async () => {
    const p = bridge("company_move-worker");
    const args = { workerProfileId: s.wId!, fromProjectId: s.p1!, toProjectId: s.p2! };
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    const rows = sql<{ project_id: string; ended: boolean }>(
      `select project_id, (ended_at is not null or status <> 'active') as ended from public.project_worker_assignments where project_id in (${lit(s.p1!)}, ${lit(s.p2!)})`,
    );
    expect(rows.find((r) => r.project_id === s.p2 && !r.ended), "assigned to the new project").toBeTruthy();
    expect(rows.find((r) => r.project_id === s.p1 && !r.ended), "no longer active on the old one").toBeFalsy();
    return wrong;
  });
  await pair("company.confirm-work", async () => {
    // W's accepted booking with C (D-4) opened their work relationship
    // (booking_hire_open_relationship_v1): the context an entry on C's
    // project belongs to.
    await expect
      .poll(
        () =>
          (s.cContext =
            one<{ id: string }>(
              `select ec.id from public.engagement_contexts ec join public.relationship_types rt on rt.slug = ec.relationship_slug and rt.journal_reviewable where ec.profile_id = ${lit(s.wId!)} and ec.organization_id = ${lit(s.cOrg!)} and ec.status = 'active' order by (ec.relationship_slug = 'collaborator') desc, ec.created_at limit 1`,
            )?.id ?? ""),
        { message: "W has an active, reviewable work relationship with C", timeout: 30_000 },
      )
      .not.toBe("");
    // The company reviews W's work (the inbox toggle's write, through the door);
    // W records a day on the company's project in that relationship (W also
    // works with S since D-5, so the form asks which); the company confirms it.
    const review = await tool(C, "company_enable-journal-review", { engagementId: s.cContext! });
    expect(review.ok, `company_enable-journal-review: ${brief(review)}`).toBe(true);
    await recordJournal(pages.W!, BASE, `Tiled the shower walls on site B ${RUN}, 7 hours`, { contextId: s.cContext!, projectId: s.p2! });
    const entry = one<{ id: string; c: string | null; p: string | null }>(
      `select id, engagement_context_id::text as c, project_id::text as p from public.journal_entries where worker_id in (${lit(s.wId!)}, ${lit(s.wWorker!)}) and original_text like ${lit(`%site B ${RUN}%`)} order by created_at desc limit 1`,
    );
    expect(entry?.id, "the entry is stored").toBeTruthy();
    expect({ c: entry!.c, p: entry!.p }, "the entry belongs to the relationship with C and to project B").toEqual({ c: s.cContext, p: s.p2 });
    const p = bridge("company_confirm-work");
    const args = { entryId: entry!.id, skillIds: [] as string[] };
    const wrong = await refused(S, p, args, "another company");
    await act(C, p, args);
    expect(
      n(`select 1 from public.journal_entry_confirmations where entry_id = ${lit(entry!.id)}`),
      "the company's confirmation is stored",
    ).toBeGreaterThanOrEqual(1);
    return wrong;
  });
  await pair("forecast.mode.set", async () => {
    const p = flat("forecast_mode_set");
    const args = { mode: "daily", organizationId: s.cOrg! };
    const wrong = await refused(C, p, args, "the organization's own owner (cadence follows the plan)");
    await act(ADM, p, args);
    expect(one<{ m: string }>(`select mode as m from public.organization_forecast_settings where organization_id = ${lit(s.cOrg!)}`)?.m).toBe("daily");
    return wrong;
  });
});

// ── education ───────────────────────────────────────────────────────────────

test("D-10. programme, cohort, learner invitation and its answer, placement", async () => {
  await pair("company.create-programme", async () => {
    const p = bridge("company_create-programme");
    const args = { name: `Door tiling programme ${RUN}` };
    const wrong = await refused(W, p, args, "a worker");
    await act(I, p, args);
    s.program = one<{ id: string }>(`select id from public.education_programs where name = ${lit(args.name)}`)!.id;
    return wrong;
  });
  await pair("company.create-cohort", async () => {
    const p = bridge("company_create-cohort");
    const args = { programId: s.program!, name: `Door cohort ${RUN}`, startsOn: day(14) };
    const wrong = await refused(C, p, args, "an employer that does not train");
    await act(I, p, args);
    s.cohort = one<{ id: string }>(`select id from public.education_cohorts where name = ${lit(args.name)}`)!.id;
    return wrong;
  });
  await pair("company.invite-learner", async () => {
    const p = bridge("company_invite-learner");
    const args = { email: L, name: `Door Learner ${RUN}` };
    const wrong = await refused(C, p, args, "an employer that does not train");
    await act(I, p, args);
    expect(n(`select 1 from public.invitations i where i.organization_id = ${lit(s.iOrg!)}`), "the learning invitation is stored").toBeGreaterThanOrEqual(1);
    return wrong;
  });
  await pair("worker.respond-invitation (learning invitation)", async () => {
    const list = await tool(L, "invitations_list");
    expect(list.ok, `invitations_list: ${brief(list)}`).toBe(true);
    const item = deepFind(list.data, (o) => (o.ref as Row | undefined)?.source === "invitation");
    expect(item, "the learning invitation is listed").toBeTruthy();
    const p = bridge("worker_respond-invitation");
    const args = { input: { ...(item!.ref as Row), decision: "accepted" } };
    const wrong = await refused(X, p, args, "another person");
    await act(L, p, args);
    expect(
      n(`select 1 from public.engagement_contexts where profile_id = ${lit(s.lId!)} and organization_id = ${lit(s.iOrg!)} and relationship_slug = 'student'`),
      "the learning relationship is stored",
    ).toBe(1);
    return wrong;
  });
  await pair("company.assign-learner", async () => {
    const p = bridge("company_assign-learner");
    const args = { cohortId: s.cohort!, profileId: s.lId! };
    const wrong = await refused(C, p, args, "an employer that does not train");
    await act(I, p, args);
    expect(n(`select 1 from public.education_cohort_members where cohort_id = ${lit(s.cohort!)} and profile_id = ${lit(s.lId!)} and status = 'active'`)).toBe(1);
    return wrong;
  });
});

// ── marketplace operator: ingest, claim invitation, claim decision ──────────

test("D-11. company ingest, claim invitation and the claim decision (two operators)", async () => {
  const discovered = `Door Discovered Tiling ${RUN}`;
  await pair("company.ingest", async () => {
    const p = flat("company_ingest", "preview");
    const args = {
      rows: [{ ref: "r1", name: discovered, country: "LT", city: "Kaunas", registrationCode: `30${String(Date.now()).slice(-7)}`, source: { kind: "public_register", ref: "synthetic", observedAt: day(0) } }],
    };
    const wrong = await refused(C, p, args, "an ordinary employer");
    await act(ADM, p, args);
    const o = one<{ id: string; cs: string }>(`select id, claim_state as cs from public.organizations where display_name = ${lit(discovered)} and owner_profile_id is null`);
    expect(o?.cs, "stored as a discovered company without owner").toBe("discovered");
    s.discovered = o!.id;
    return wrong;
  });
  await pair("company.claim.invite", async () => {
    const p = flat("company_claim_invite", "preview");
    const args = { organizationId: s.discovered!, email: R };
    const wrong = await refused(C, p, args, "an ordinary employer");
    const done = await act(ADM, p, args);
    expect(one<{ cs: string }>(`select claim_state as cs from public.organizations where id = ${lit(s.discovered!)}`)?.cs).toBe("invited");
    s.claimLink = deepString(done.data, /\/invite\/[^/?#\s]+/) ?? "";
    return wrong;
  });
  await pair("company.claim.decide", async () => {
    expect(s.claimLink, "the operator got the one-time link (no e-mail on this app instance)").toBeTruthy();
    const token = decodeURIComponent(s.claimLink!.match(/\/invite\/([^/?#\s]+)/)![1]!);
    // The representative accepts through the same RPC the invitation page's form calls, under their own session.
    const accepted = await fetch(`${SB_URL}/rest/v1/rpc/accept_claim_invitation_v1`, {
      method: "POST",
      headers: { apikey: SB_ANON, Authorization: `Bearer ${await accessToken(R)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_token: token, p_role: "Director", p_authority_confirmed: true }),
    });
    expect(accepted.ok, `claim accepted by the representative (${accepted.status})`).toBe(true);
    const claim = one<{ id: string }>(`select id from public.organization_claims where organization_id = ${lit(s.discovered!)} and state = 'requested'`);
    expect(claim?.id, "the claim waits for an operator").toBeTruthy();
    const p = flat("company_claim_decide", "preview");
    const args = { claimId: claim!.id, decision: "verify", evidence: "Register extract checked (synthetic)" };
    const inviter = await refused(ADM, p, args, "the operator who sent the invitation");
    const employer = await refused(C, p, args, "an ordinary employer");
    await act(ADM2, p, args);
    expect(one<{ o: string | null }>(`select owner_profile_id as o from public.organizations where id = ${lit(s.discovered!)}`)?.o, "the claimant owns the company").toBe(s.rId);
    return `${inviter}; ${employer}`;
  });
});

// ── historical evidence import (J-IMPORT-HISTORY) ──────────────────────────

test("D-12. evidence import: attest, correct, reclassify dates, withdraw", async () => {
  const rows = [
    // An OLD record: its own source line says the date was reconstructed, but
    // it was imported before that rule, so it carries the date as a FACT and
    // no derived.workDate - exactly what the date-provenance sweep corrects
    // (reconstructedDatePatch, record-correction.ts).
    { personLabel: "Door Worker One", projectLabel: `Door site A ${RUN}`, workDate: day(-30), hours: 8, workText: "Tiled the bathroom floor", raw: { Name: "Door Worker One", Date: day(-30), Hours: 8, "Date provenance": "reconstructed from ISO week and weekday" }, factFields: ["personLabel", "projectLabel", "workDate", "hours", "workText"], derived: {} },
    // A date the source stated: it stays a fact and is never a candidate.
    { personLabel: "Door Worker Two", projectLabel: `Door site A ${RUN}`, workDate: day(-29), hours: 7, workText: "Waterproofed the shower", raw: { Name: "Door Worker Two", Date: day(-29), Hours: 7 }, factFields: ["personLabel", "projectLabel", "workDate", "hours", "workText"], derived: {} },
  ];
  let sessionId = "";
  let oldRecord = ""; // row 1, the reconstructed date
  let statedRecord = ""; // row 2, the stated date
  let imported = false; // set only once submit AND commit succeeded
  let employerDeclared = false;
  const recordOn = (date: string) =>
    one<{ id: string }>(
      `select id from public.organization_evidence_records where session_id = ${lit(sessionId)} and activity_date = ${lit(date)}::date and correction_of is null`,
    )?.id ?? "";
  const setup = async () => {
    if (imported) return;
    const sessionArgs = {
      organization: s.cOrg!,
      sourceKind: "csv",
      supplierRole: "employer",
      sourceLanguage: "en",
      sourceFilename: `door-${RUN}.csv`,
      sourceFingerprint: createHash("sha256").update(JSON.stringify(rows) + RUN).digest("hex"),
    };
    // The supplier speaks as an EMPLOYER only with that capability declared
    // (M1 P2, hist_p2_sessions_insert); company setup declares none. Until
    // then the door refuses by name, not as an outage.
    if (!employerDeclared) {
      const undeclared = await tool(C, "evidence_import_create_session", sessionArgs);
      expect(brief(undeclared), "without the employer capability the envelope is refused by name").toBe(
        brief({ ok: false, code: "not_authorized", message: undeclared.message }),
      );
      await act(C, flat("organization_capabilities_declare"), { organizationId: s.cOrg!, capabilities: ["employer"] });
      employerDeclared = true;
    }
    const created = await tool(C, "evidence_import_create_session", sessionArgs);
    expect(created.ok, `create_session: ${brief(created)}`).toBe(true);
    sessionId = String((created.data?.session as Row | undefined)?.id ?? (created.data?.session as Row | undefined)?.sessionId ?? "");
    expect(sessionId, `session id in ${JSON.stringify(created.data).slice(0, 200)}`).toMatch(/^[0-9a-f-]{36}$/);
    const staged = await tool(C, "evidence_import_submit_rows", { sessionId, startIndex: 0, rows });
    expect(staged.ok, `submit_rows: ${brief(staged)}`).toBe(true);
    const preview = await tool(C, "evidence_import_preview", { sessionId });
    expect(preview.ok, `preview: ${brief(preview)}`).toBe(true);
    const commit = await tool(C, "evidence_import_commit", { sessionId, confirmationToken: String(preview.data?.confirmationToken ?? "") });
    expect(commit.ok, `commit: ${brief(commit)}`).toBe(true);
    const recordIds = ((commit.data?.recordIds as string[] | undefined) ?? []).filter(Boolean);
    expect(recordIds.length, "the import wrote both records").toBe(2);
    oldRecord = recordOn(day(-30));
    statedRecord = recordOn(day(-29));
    expect([oldRecord, statedRecord].sort(), "the two committed records are the two rows").toEqual([...recordIds].sort());
    imported = true;
  };
  await pair("evidence.record.attest", async () => {
    await setup();
    const p = flat("evidence_record_attest");
    const args = { recordId: statedRecord, note: "We stand behind this day" };
    const wrong = await refused(W, p, args, "a worker");
    await stolen(C, S, p, args);
    await act(C, p, args);
    const read = await tool(C, "evidence_records_list", { sessionId });
    expect(JSON.stringify(read.data ?? {}).toLowerCase(), `readback ${brief(read)}`).toContain("attest");
    return wrong;
  });
  await pair("evidence.record.correct", async () => {
    await setup();
    const p = flat("evidence_record_correct");
    const args = { recordId: statedRecord, reason: "The source sheet rounded the hours", overrides: { hours: 6.5 } };
    const wrong = await refused(W, p, args, "a worker");
    await act(C, p, args);
    const read = await tool(C, "evidence_records_list", { sessionId });
    expect(JSON.stringify(read.data ?? {}), `readback ${brief(read)}`).toContain("6.5");
    return wrong;
  });
  await pair("evidence.session.correct_date_provenance", async () => {
    await setup();
    const p = flat("evidence_session_correct_date_provenance");
    const args = { sessionId, reason: "The sheet reconstructed dates from week numbers" };
    const wrong = await refused(W, p, args, "a worker");
    const drafted = await prepare(C, p, args);
    expect(drafted.ok, `${p.prepare}: ${brief(drafted)}`).toBe(true);
    expect(drafted.data?.preview, "exactly the old record is a candidate").toMatchObject({ candidates: 1, alreadyClassified: 0 });
    const done = await tool(C, p.confirm, confirmArgs(p, args, drafted));
    expect(done.ok, `${p.confirm}: ${brief(done)}`).toBe(true);
    expect(done.data, "one correction applied, none failed").toMatchObject({ applied: true, candidates: 1, corrected: 1, failed: [] });
    const replacement = one<{ m: string | null; d: string | null }>(
      `select derived->'workDate'->>'method' as m, activity_date::text as d from public.organization_evidence_records where correction_of = ${lit(oldRecord)}`,
    );
    expect(replacement, "the replacement records the date as DERIVED, same day").toEqual({ m: "iso_week_weekday_reconstruction", d: day(-30) });
    expect(
      n(`select 1 from public.organization_evidence_records where correction_of = ${lit(statedRecord)} and derived ? 'workDate'`),
      "the stated date is not reclassified",
    ).toBe(0);
    const again = await prepare(C, p, args);
    expect(again.data?.preview, "a second sweep finds nothing left").toMatchObject({ candidates: 0 });
    return `${wrong}; 1 previewed, 1 corrected`;
  });
  await pair("evidence.import.withdraw", async () => {
    await setup();
    const p = flat("evidence_import_withdraw");
    const args = { sessionId, note: "Imported the wrong sheet" };
    const wrong = await refused(W, p, args, "a worker");
    const done = await act(C, p, args);
    expect(Number(done.data?.withdrawn ?? 0), `withdrawn ${JSON.stringify(done.data)}`).toBeGreaterThan(0);
    expect(Number(done.data?.deleted ?? -1), "nothing deleted").toBe(0);
    return wrong;
  });
});

// ── need lifecycle; organization search ────────────────────────────────────

test("D-13. demand.reopen; SR-9 organization directory search", async () => {
  await pair("demand.reopen", async () => {
    await act(C, flat("demand_close"), { requestId: s.n1! });
    expect(one<{ st: string }>(`select status as st from public.customer_requests where id = ${lit(s.n1!)}`)?.st).toBe("closed");
    const p = flat("demand_reopen");
    const args = { requestId: s.n1! };
    const wrong = await refused(S, p, args, "another company");
    await stolen(C, S, p, args);
    await act(C, p, args);
    expect(one<{ st: string }>(`select status as st from public.customer_requests where id = ${lit(s.n1!)}`)?.st).not.toBe("closed");
    return wrong;
  });
  await pair("SR-9 organization directory search (Network page)", async () => {
    const p = pages.X!;
    await p.goto(`${BASE}/en/dashboard/network?q=${encodeURIComponent(C_ORG)}`);
    const results = p.getByTestId("network-search-results");
    await expect(results).toBeVisible({ timeout: 60_000 });
    await expect(results.getByTestId(`network-company-${s.cOrg}`), "the company is found by its name").toBeVisible({ timeout: 30_000 });
    await p.goto(`${BASE}/en/dashboard/network?q=${encodeURIComponent(`Nobody-${RUN}`)}`);
    await expect(p.getByTestId("network-search-results").getByTestId(`network-company-${s.cOrg}`)).toHaveCount(0);
    return "found by name; absent for an unrelated term";
  });
});

test("D-14. every pair passed", async () => {
  const table = outcomes.map((o) => `${o.status} ${o.pair}${o.detail ? ` — ${o.detail}` : ""}`).join("\n");
  console.info(`[mcp-door] ${outcomes.filter((o) => o.status === "PASS").length}/${outcomes.length} passed\n${table}`);
  expect(outcomes.filter((o) => o.status === "FAIL"), table).toEqual([]);
});
