import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { VIP_ORGANIZATIONS } from "@/lib/billing/vip-organizations";

/**
 * ops/vps/lm-stripe-arm.sh does the owner's whole server step in one run: the
 * customer portal in Stripe, the publishable key, the env and the repair cron.
 * The REAL scripts run here against a temporary root with stub curl, docker,
 * stty and sleep: no Stripe, no container, no /etc/cron.d. Every key is invented.
 */
const VPS = join(__dirname, "../../../../ops/vps");
const ORG = "11111111-2222-4333-8444-555555555555";
// Joined at run time: no live-key text may lie in the source (no-live-payments.test.ts).
const live = (kind: string, body: string) => [kind, "live", body].join("_");
const SK = live("sk", "S".repeat(24));
const PK = live("pk", "P".repeat(24));
const WH = `whsec_${"W".repeat(24)}`;
const LINE = "*/30 * * * * root sh /root/lm-prod/bin/lm-cron.sh billing-recovery";
/** The answers in the order the script asks; [organization, secret, publishable, webhook]. The prices are not asked for. */
const ANSWERS = [ORG, SK, PK, WH];
const BASE_ENV = ["PAYMENTS_ENABLED=false", "OTHER=keep"];

type Portal = Record<string, unknown> & { features: Record<string, Record<string, unknown>> };
function portal(over: Record<string, unknown> = {}, features: Record<string, Record<string, unknown>> = {}): Portal {
  return {
    id: "bpc_org", active: true, is_default: false, livemode: true, application: null,
    login_page: { enabled: false }, metadata: { labourmarket_portal: "organization_vat_v1" }, ...over,
    features: {
      customer_update: { enabled: true, allowed_updates: ["email", "name"] },
      invoice_history: { enabled: true }, payment_method_update: { enabled: true },
      subscription_update: { enabled: false },
      subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" }, ...features,
    },
  };
}
/** The active recurring prices Stripe lists; a key of `over` replaces the facts of that price, null takes it out. */
type Price = Record<string, unknown>;
const price = (id: string, cents: number, over: Price = {}): Price => ({
  id, object: "price", product: "prod_lm", active: true, livemode: true, currency: "eur", unit_amount: cents, tax_behavior: "exclusive",
  recurring: { interval: "month", interval_count: 1 }, ...over,
});
function prices(over: Record<string, Price | null> = {}, more: Price[] = [], hasMore = false) {
  const data = ([["price_start", 9500], ["price_business", 49500], ["price_premium", 99500]] as const)
    .filter(([id]) => over[id] !== null).map(([id, cents]) => price(id, cents, over[id] ?? {}));
  writeFileSync(join(dir, "prices.json"), JSON.stringify({ data: [...more, ...data], has_more: hasMore }));
}
const DEFAULT_PORTAL = portal({ id: "bpc_default", is_default: true, metadata: {} });

let dir: string;
const root = (...p: string[]) => join(dir, "root", ...p);
const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const env = () => read(root("env"));
const stub = (name: string, body: string) => {
  writeFileSync(join(dir, "stub", name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, "stub", name), 0o755);
};
const release = (text: string) => writeFileSync(root("releases/abc123/apps/web/.next/server.js"), text);
const list = (data: unknown[], hasMore = false) => writeFileSync(join(dir, "list.json"), JSON.stringify({ data, has_more: hasMore }));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lm-arm-"));
  mkdirSync(root("bin"), { recursive: true });
  mkdirSync(root("releases/abc123/apps/web/.next"), { recursive: true });
  mkdirSync(join(dir, "stub"));
  symlinkSync("releases/abc123", root("current"));
  release("process.env.STRIPE_PUBLISHABLE_KEY;/^pk_live_/");
  for (const f of ["lm-stripe-arm.sh", "lm-env-set.sh", "lm-cron-install.sh", "labourmarket.cron"]) copyFileSync(join(VPS, f), root("bin", f));
  writeFileSync(root("bin/lm-prod-run.sh"), `prod_lock() { :; }\nprod_lock "$D"\necho "restart $1" >> "${dir}/calls"\n[ ! -f "${dir}/restart-fails" ]\n`);
  writeFileSync(root("bin/lm-cron.sh"), `echo "cron $1" >> "${dir}/calls"\necho run > "${root("cron.log")}"\n[ ! -f "${dir}/recovery-fails" ]\n`);
  // Stripe: argv and stdin are recorded apart; anything else is the local app.
  stub("curl", `case "$*" in
  *api.stripe.com/v1/prices*)
    printf '%s\\n' "$*" >> "${dir}/argv"; cat >> "${dir}/stdin"
    if [ -f "${dir}/price-code" ]; then printf '{"error":{"message":"%s"}}\\n%s' "${SK}" "$(cat "${dir}/price-code")"
    else cat "${dir}/prices.json"; printf '\\n200'; fi;;
  *api.stripe.com*)
    printf '%s\\n' "$*" >> "${dir}/argv"; cat >> "${dir}/stdin"
    [ ! -f "${dir}/code" ] || { printf '{"error":{"message":"%s"}}\\n%s' "${SK}" "$(cat "${dir}/code")"; exit 0; }
    case "$*" in
      *" -G "*) echo "stripe list" >> "${dir}/calls"; cat "${dir}/list.json";;
      *) echo "stripe create" >> "${dir}/calls"; cat "${dir}/created.json";;
    esac; printf '\\n200';;
  *api/health*) [ -f "${dir}/down" ] && printf 503 || printf 200;;
  *) printf 401;;
esac`);
  stub("docker", "echo healthy");
  stub("stty", ":");
  stub("sleep", ":");
  prices();
  list([DEFAULT_PORTAL]);
  writeFileSync(join(dir, "created.json"), JSON.stringify(portal()));
  setEnv(BASE_ENV);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function setEnv(lines: string[]) {
  writeFileSync(root("env"), [`CRON_SECRET=${"x".repeat(40)}`, ...lines, ""].join("\n"));
  chmodSync(root("env"), 0o600);
}
function run(mode: string, answers: string[] = [], ...args: string[]) {
  const r = spawnSync("sh", [root("bin/lm-stripe-arm.sh"), mode, ...args], {
    encoding: "utf8", input: answers.map((a) => `${a}\n`).join(""),
    env: { ...process.env, PATH: `${join(dir, "stub")}:${process.env.PATH}`, LM_ROOT: root(), CRON_DST: join(dir, "cron.d") },
  });
  const out = r.stdout + r.stderr;
  for (const key of [SK, PK, WH]) expect(out, "a key is never printed").not.toContain(key);
  return { code: r.status, out };
}
const calls = () => read(join(dir, "calls")).split("\n").filter(Boolean);
const cron = () => read(join(dir, "cron.d")).split("\n");
function expectUntouched(before: string) {
  expect(env()).toBe(before);
  expect(calls().filter((c) => !c.startsWith("stripe list"))).toEqual([]);
  expect(existsSync(join(dir, "cron.d"))).toBe(false);
}

describe.skipIf(process.platform === "win32")("live: one command does the whole server step", () => {
  it("creates the portal, stores the keys, restarts once and schedules the repair", () => {
    const { code, out } = run("live", ANSWERS);
    expect(out).toContain("billing live: done");
    expect(code).toBe(0);
    expect(calls()).toEqual(["stripe list", "stripe create", "restart abc123", "cron billing-recovery"]);
    for (const line of [
      `BILLING_PILOT_ORGANIZATION_IDS=${ORG}`, `STRIPE_SECRET_KEY=${SK}`, `STRIPE_PUBLISHABLE_KEY=${PK}`, `STRIPE_WEBHOOK_SECRET=${WH}`,
      "STRIPE_PRICE_COMPANY_PILOT=price_start", "STRIPE_PRICE_COMPANY_BUSINESS=price_business", "STRIPE_PRICE_COMPANY_PREMIUM=price_premium",
      "STRIPE_MODE=live", "STRIPE_LIVE_ACTIVATION=approved-by-owner", "BILLING_RECOVERY_ENABLED=true", "PAYMENTS_ENABLED=true", "OTHER=keep",
    ]) expect(env().split("\n")).toContain(line);
    expect(cron().filter((l) => l === LINE)).toHaveLength(1);
    expect(out).toContain("billing-recovery: scheduled (payments are on)");
    expect(out).toContain("customer portal: created");
  });

  it("the secret key reaches Stripe on stdin only and lies in no file but the env copies (600)", () => {
    run("live", ANSWERS);
    expect(read(join(dir, "argv"))).not.toMatch(/sk_live|pk_live|whsec/);
    expect(read(join(dir, "stdin"))).toContain(`user = "${SK}:"`);
    const files = readdirSync(root()).filter((f) => statSync(root(f)).isFile() && read(root(f)).includes(SK));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(f).toMatch(/^env(\.bak-|\.prearm-|$)/);
      expect(statSync(root(f)).mode & 0o777, f).toBe(0o600);
    }
  });

  it("run again with Enter everywhere: same env, no second portal configuration, one cron line", () => {
    run("live", ANSWERS);
    const first = env();
    list([DEFAULT_PORTAL, portal()]);
    const again = run("live", ANSWERS.map(() => ""));
    expect(again.code).toBe(0);
    expect(again.out).toContain("customer portal: found, kept");
    expect(calls().filter((c) => c === "stripe create")).toHaveLength(1);
    expect(env()).toBe(first);
    expect(cron().filter((l) => l === LINE)).toHaveLength(1);
  });

  it("two marked configurations, an open login link or more than a page: stops, nothing changed", () => {
    const before = env();
    const open = { ...DEFAULT_PORTAL, login_page: { enabled: true } };
    for (const [data, more, message] of [
      [[portal(), portal({ id: "bpc_2" })], false, "2 customer portal configurations"],
      [[open], false, "login link is on"],
      [[portal()], true, "more than 100"],
    ] as const) {
      list([...data], more);
      const res = run("live", ANSWERS);
      expect(res.code, message).toBe(1);
      expect(res.out).toContain(message);
      expectUntouched(before);
    }
  });

  it("a marked configuration the app would refuse stops the run (same cases as the adapter test)", () => {
    const before = env();
    for (const bad of [
      portal({ is_default: true }), portal({ application: "ca_other" }), portal({ livemode: false }), portal({ active: false }),
      ...["invoice_history", "payment_method_update", "subscription_cancel", "customer_update"].map((k) => portal({}, { [k]: { enabled: false } })),
      ...["subscription_pause", "subscription_update"].map((k) => portal({}, { [k]: { enabled: true } })),
      portal({}, { subscription_cancel: { enabled: true, mode: "immediately", proration_behavior: "none" } }),
      portal({}, { subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "create_prorations" } }),
      ...[["email"], ["email", "name", "tax_id"], ["email", "name", "address"]].map((u) =>
        portal({}, { customer_update: { enabled: true, allowed_updates: u } })),
    ]) {
      list([bad]);
      const res = run("live", ANSWERS);
      expect(res.code, JSON.stringify(bad)).toBe(1);
      expect(res.out).toContain("has other settings than the app accepts");
      expectUntouched(before);
    }
    list([portal({}, { customer_update: { enabled: true, allowed_updates: ["name", "phone", "email"] } })]);
    expect(run("live", ANSWERS).code).toBe(0);
  });

  it("Stripe refusing the key stops the run and its answer is never printed", () => {
    const before = env();
    for (const [code, message] of [["401", "does not accept this secret key"], ["403", "Customer portal: Write"], ["500", "HTTP 500"]] as const) {
      writeFileSync(join(dir, "code"), code);
      const res = run("live", ANSWERS);
      expect(res.code).toBe(1);
      expect(res.out).toContain(message);
      expectUntouched(before);
    }
  });

  it("a missing or wrong publishable key, a malformed secret key and an old release are refused before Stripe is called", () => {
    const before = env();
    const at = (i: number, v: string) => ANSWERS.map((a, n) => (n === i ? v : a));
    for (const [answers, message] of [
      [at(2, ""), "STOP: no LIVE publishable key"],
      [at(2, "pk_test_FIXTURE"), "not a live publishable key"],
      [at(2, live("sk", "FIXTURE")), "not a live publishable key"],
      [at(1, live("sk", 'FIX"TURE')), "does not belong to a key"],
      [at(0, "all_organizations"), "must be full ids"],
      [at(0, `${ORG},ALL_ORGANIZATIONS`), "must be full ids"],
      [at(0, "11111111-2222"), "must be full ids"],
      [at(0, `${ORG} ${ORG}`), "must be full ids"],
      [at(0, `${ORG};${ORG}`), "must be full ids"],
      [at(3, `${WH} x`), "the webhook signing secret contains a space"],
    ] as const) {
      const res = run("live", [...answers]);
      expect(res.code, message).toBe(1);
      expect(res.out).toContain(message);
    }
    release("process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;/^pk_live_/");
    const old = run("live", ANSWERS);
    expect(old.code).toBe(1);
    expect(old.out).toContain("cannot read the publishable key");
    expect(calls()).toEqual([]);
    expect(read(join(dir, "argv")), "Stripe was not asked").toBe("");
    expectUntouched(before);
    release(`"${PK}"`); // the old way: built into the release
    expect(run("live", at(2, "")).code).toBe(0);
    expect(env()).not.toContain("STRIPE_PUBLISHABLE_KEY=");
  });

  it("an older companion script on the server stops arming before anything is asked", () => {
    writeFileSync(root("bin/lm-cron-install.sh"), "echo old\n");
    const res = run("live", ANSWERS);
    expect(res.code).toBe(1);
    expect(res.out).toContain("lm-cron-install.sh is missing or older");
  });

  it("says so and fails when payments are on but the repair could not be scheduled", () => {
    writeFileSync(join(dir, "down"), "");
    const res = run("live", ANSWERS);
    expect(res.code).toBe(1);
    expect(res.out).toContain("the schedule of billing-recovery was not updated");
    expect(res.out).toContain("Billing live is ON. NOT working yet: the repair of missed payment events.");
    expect(res.out).not.toContain("billing live: done");
  });

  it("is not done while the first run of the repair fails", () => {
    writeFileSync(join(dir, "recovery-fails"), "");
    const res = run("live", ANSWERS);
    expect(res.code).toBe(1);
    expect(cron()).toContain(LINE);
    expect(res.out).toContain("scheduled every 30 minutes, but its first run failed");
    expect(res.out).toContain("Billing live is ON. NOT working yet: the repair of missed payment events.");
    expect(res.out).not.toContain("billing live: done");
  });

  it("a failed restart names the state left behind; running again with Enter finishes", () => {
    writeFileSync(join(dir, "restart-fails"), "");
    const res = run("live", ANSWERS);
    expect(res.code).toBe(1);
    expect(res.out).toContain("the settings are saved in");
    expect(res.out).toContain("the app was not restarted");
    expect(res.out).toMatch(/Run this again .*or undo: sh .* restore .*env\.prearm-/);
    expect(res.out).not.toContain("done");
    expect(env()).toContain("PAYMENTS_ENABLED=true");
    expect(existsSync(join(dir, "cron.d"))).toBe(false);
    rmSync(join(dir, "restart-fails"));
    list([DEFAULT_PORTAL, portal()]);
    expect(run("live", ANSWERS.map(() => "")).code).toBe(0);
    expect(cron()).toContain(LINE);
  });

  it("an answer of Stripe that cannot be read stops truthfully, never as an open login link", () => {
    const before = env();
    const raw = (file: string, text: string) => writeFileSync(join(dir, file), text);
    const refuse = (label: string) => {
      const res = run("live", ANSWERS);
      expect(res.code, label).toBe(1);
      expect(res.out, label).toContain("the answer of Stripe about the customer portal could not be read");
      expect(res.out, label).not.toMatch(/login link is on|more than 100|other settings/);
      expect(env()).toBe(before);
      expect(calls().filter((c) => !c.startsWith("stripe"))).toEqual([]);
    };
    for (const text of ["", "null", "<html>", "{}", '{"data":[]}', '{"data":[],"has_more":null}', '{"data":null,"has_more":false}', '{"data":[{"id":"bpc_1"}],"has_more":false}']) {
      raw("list.json", text);
      refuse(`list ${text}`);
    }
    expect(calls()).not.toContain("stripe create");
    list([DEFAULT_PORTAL]);
    for (const text of ["", "null", "{}"]) {
      raw("created.json", text);
      refuse(`create ${text}`);
    }
  });
});

describe.skipIf(process.platform === "win32")("live: the prices are found in Stripe before the first write", () => {
  it("a price the app would refuse stops the run and names the reason; the portal is not touched", () => {
    const before = env();
    const year = { interval: "year", interval_count: 1 };
    for (const [id, over, reason] of [
      ["price_start", { active: false }, "the START price in Stripe cannot be used: price_start it is not active"],
      ["price_start", { livemode: false }, "it is not a live price"],
      ["price_business", { currency: "usd" }, "the BUSINESS price in Stripe cannot be used: price_business its currency is not EUR"],
      ["price_premium", { recurring: year }, "it is not charged once a month"],
      ["price_premium", { recurring: { interval: "month", interval_count: 3 } }, "it is not charged once a month"],
      ["price_start", { recurring: null }, "it is not charged once a month"],
      ["price_start", { tax_behavior: "inclusive" }, "its tax behaviour is inclusive, not exclusive"],
      ["price_start", { tax_behavior: "unspecified" }, "its tax behaviour is unspecified, not exclusive"],
      ["price_start", { unit_amount: 9900 }, "without the START price nothing can be sold"],
    ] as const) {
      prices({ [id]: over });
      const res = run("live", ANSWERS);
      expect(res.code, reason).toBe(1);
      expect(res.out).toMatch(/^STOP: /m);
      expect(res.out).toContain(reason);
      expect(calls(), "no portal call, no restart").toEqual([]);
      expectUntouched(before);
    }
  });

  it("an old price saved on the server gives way to the approved one; other prices do not matter", () => {
    setEnv([...BASE_ENV, "STRIPE_MODE=live", "STRIPE_PRICE_COMPANY_PILOT=price_old"]);
    prices({}, [price("price_old", 9900), price("price_year", 9500, { recurring: { interval: "year", interval_count: 1 } }), price("price_tiers", 0, { unit_amount: null }), price("plan_old", 9500)]);
    const res = run("live", ANSWERS);
    expect(res.code, res.out).toBe(0);
    expect(res.out).toContain("START price: price_start (EUR 95 a month, VAT excluded)");
    expect(env()).toContain("STRIPE_PRICE_COMPANY_PILOT=price_start\n");
  });

  it("two prices of one plan: the saved one stays, without a saved one the run stops", () => {
    const before = env();
    prices({}, [price("price_start_2", 9500)]);
    const res = run("live", ANSWERS);
    expect(res.code).toBe(1);
    expect(res.out).toContain("several active START prices of EUR 95 a month: price_start_2 price_start");
    expectUntouched(before);
    setEnv([...BASE_ENV, "STRIPE_PRICE_COMPANY_PILOT=price_start"]);
    expect(run("live", ANSWERS).code).toBe(0);
    expect(env()).toContain("STRIPE_PRICE_COMPANY_PILOT=price_start\n");
  });

  it("a plan without a price in Stripe is not sold, also when an old id was saved", () => {
    setEnv([...BASE_ENV, "STRIPE_PRICE_COMPANY_PREMIUM=price_gone"]);
    // The same figure on another product of the account is not this plan.
    prices({ price_business: null, price_premium: null }, [price("price_other", 49500, { product: "prod_other" })]);
    const res = run("live", ANSWERS);
    expect(res.code, res.out).toBe(0);
    expect(res.out).toContain("PREMIUM: the product in Stripe has no active price of EUR 995 a month; the plan is not sold");
    expect(env()).not.toMatch(/STRIPE_PRICE_COMPANY_(BUSINESS|PREMIUM)/);
  });

  it("a key that may not read prices and an unreadable or cut answer stop here", () => {
    const before = env();
    for (const [code, message] of [
      ["403", "Prices: Read"], ["401", "does not accept this secret key"], ["500", "HTTP 500 for the prices"],
    ] as const) {
      writeFileSync(join(dir, "price-code"), code);
      const res = run("live", ANSWERS);
      expect(res.code).toBe(1);
      expect(res.out).toContain(message);
      expectUntouched(before);
    }
    rmSync(join(dir, "price-code"));
    for (const text of ["", "null", "{}", "<html>", '{"data":[]}', '{"data":[{"id":"price_start"}],"has_more":false}']) {
      writeFileSync(join(dir, "prices.json"), text);
      const res = run("live", ANSWERS);
      expect(res.code).toBe(1);
      expect(res.out).toContain("the answer of Stripe about the prices could not be read");
      expectUntouched(before);
    }
    prices({}, [], true);
    expect(run("live", ANSWERS).out).toContain("more than 100 active recurring prices");
    expectUntouched(before);
  });
});

describe.skipIf(process.platform === "win32")("live: who may pay", () => {
  const OTHER = "22222222-3333-4444-8555-666666666666";
  const withOrganizations = (answer: string) => run("live", [answer, ...ANSWERS.slice(1)]);

  it("refuses exactly the permanent VIP organizations, typed, in a list, in capitals or kept", () => {
    const before = env();
    const vip = VIP_ORGANIZATIONS.map((o) => o.organizationId.toLowerCase());
    const listed = /^VIP_IDS="([^"]+)"$/m.exec(read(join(VPS, "lm-stripe-arm.sh")))?.[1]?.split(" ");
    expect(listed?.sort()).toEqual([...vip].sort());
    for (const id of vip) {
      for (const answer of [id, id.toUpperCase(), `${ORG},${id}`]) {
        const res = withOrganizations(answer);
        expect(res.code, answer).toBe(1);
        expect(res.out).toContain(`STOP: ${id} is a permanent VIP organization`);
        expect(res.out).toContain("never pays");
        expectUntouched(before);
      }
      setEnv([...BASE_ENV, `BILLING_PILOT_ORGANIZATION_IDS=${id}`]);
      expect(withOrganizations("").out).toContain("permanent VIP organization");
      setEnv(BASE_ENV);
    }
  });

  it("spaces and tabs in the answer do not matter, and the final list is shown before it is saved", () => {
    const res = withOrganizations(` ${ORG} ,\t${OTHER} `);
    expect(res.code, res.out).toBe(0);
    expect(env()).toContain(`BILLING_PILOT_ORGANIZATION_IDS=${ORG},${OTHER}\n`);
    const shown = res.out.indexOf(`organizations that may pay: ${ORG},${OTHER}`);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(res.out.indexOf("BILLING_PILOT_ORGANIZATION_IDS: set"));
  });

  it("ALL_ORGANIZATIONS opens the sale to every organization from this moment", () => {
    const opened = () => /^BILLING_SALES_OPENED_AT=(.*)$/m.exec(env())?.[1] ?? "";
    // A leftover of a sale that never opened is not the moment of this one.
    setEnv([...BASE_ENV, `BILLING_PILOT_ORGANIZATION_IDS=${ORG}`, "BILLING_SALES_OPENED_AT=2026-01-01T00:00:00Z"]);
    const before = Math.floor(Date.now() / 1000) * 1000;
    const res = withOrganizations("ALL_ORGANIZATIONS");
    expect(res.code, res.out).toBe(0);
    expect(res.out).toContain("organizations that may pay: ALL_ORGANIZATIONS");
    expect(env()).toContain("BILLING_PILOT_ORGANIZATION_IDS=ALL_ORGANIZATIONS\n");
    expect(Date.parse(opened())).toBeGreaterThanOrEqual(before);
    expect(Date.parse(opened())).toBeLessThanOrEqual(Date.now());
    const saved = ["BILLING_PILOT_ORGANIZATION_IDS=ALL_ORGANIZATIONS", "BILLING_SALES_OPENED_AT=2026-12-23T12:00:00Z"];
    setEnv(["PAYMENTS_ENABLED=false", ...saved]);
    expect(withOrganizations("").code).toBe(0);
    expect(Date.parse(opened()), "an interrupted run or `off`: the sale opens now, not then").toBeGreaterThanOrEqual(before);
    setEnv(["PAYMENTS_ENABLED=true", ...saved]);
    for (const answer of ["", "ALL_ORGANIZATIONS"]) {
      expect(withOrganizations(answer).code).toBe(0);
      expect(opened(), "a second run never moves the moment").toBe("2026-12-23T12:00:00Z");
    }
  });

  it("named organizations do not open the sale, and an empty answer without a saved one names nobody", () => {
    expect(withOrganizations("").out).toContain("STOP: say who may pay");
    expect(withOrganizations(ORG).code).toBe(0);
    expect(env()).not.toContain("BILLING_SALES_OPENED_AT");
  });

  it("prints no restart reminder per setting; lm-env-set.sh alone still does", () => {
    expect(run("live", ANSWERS).out).not.toContain("not restarted");
    const alone = spawnSync("sh", [root("bin/lm-env-set.sh"), "OTHER"], { encoding: "utf8", input: "x", env: { ...process.env, LM_ROOT: root() } });
    expect(alone.stdout).toContain("not restarted: run lm-prod-run.sh");
    expect(alone.status).toBe(0);
  });

  it.each(["INT", "HUP"])("%s at a hidden question turns the terminal echo back on and changes nothing", (signal) => {
    const before = env();
    stub("stty", `echo "$1" >> "${dir}/stty"; [ "$1" != -echo ] || kill -s ${signal} 0`);
    // Its own process group, so the signal reaches nothing else.
    const r = spawnSync("setsid", ["-w", "sh", root("bin/lm-stripe-arm.sh"), "live"], {
      encoding: "utf8", input: `${ORG}\n`,
      env: { ...process.env, PATH: `${join(dir, "stub")}:${process.env.PATH}`, LM_ROOT: root(), CRON_DST: join(dir, "cron.d") },
    });
    expect(r.status).not.toBe(0);
    expect(read(join(dir, "stty")).trim().split("\n")).toEqual(["-echo", "echo"]);
    expect(r.stdout + r.stderr).toContain("STOP: interrupted. Nothing was changed on this server.");
    expectUntouched(before);
  });

  it("an lm-prod-run.sh without the shared lock stops arming before anything is asked", () => {
    writeFileSync(root("bin/lm-prod-run.sh"), "echo old\n");
    const res = run("live", ANSWERS);
    expect(res.code).toBe(1);
    expect(res.out).toContain("lm-prod-run.sh is missing or older");
    expect(res.out).not.toContain("Pilot organization id(s)");
  });
});

describe.skipIf(process.platform === "win32")("the schedule follows the switch and touches no other job", () => {
  const OTHER = "0 7 * * 1 root sh /root/lm-prod/bin/lm-cron.sh weekly-digest";

  it("off restarts first, then takes the line out, even while the app does not answer; the other jobs stay and none is run", () => {
    writeFileSync(join(dir, "cron.d"), `SHELL=/bin/sh\n${OTHER}\n`);
    run("live", ANSWERS);
    expect(cron()).toEqual(["SHELL=/bin/sh", OTHER, LINE, ""]);
    writeFileSync(join(dir, "down"), "");
    const off = run("off");
    expect(off.code).toBe(0);
    expect(cron()).toEqual(["SHELL=/bin/sh", OTHER, ""]);
    expect(env()).toContain("PAYMENTS_ENABLED=false");
    expect(env()).toContain(`STRIPE_SECRET_KEY=${SK}`);
    expect(calls().filter((c) => c.startsWith("cron "))).toEqual(["cron billing-recovery"]);
    expect(run("off").code).toBe(0);
  });

  it("off with a failed restart keeps the repair: the app may still be taking payments", () => {
    run("live", ANSWERS);
    writeFileSync(join(dir, "restart-fails"), "");
    const off = run("off");
    expect(off.code).toBe(1);
    expect(off.out).toContain("the app was not restarted");
    expect(cron()).toContain(LINE);
  });

  it("off works with a missing or older cron script, never calls it and never advises the flag it does not know", () => {
    for (const older of [true, false]) {
      setEnv(["PAYMENTS_ENABLED=true"]);
      if (older) writeFileSync(root("bin/lm-cron-install.sh"), `echo "full install" >> "${dir}/calls"\n`);
      else rmSync(root("bin/lm-cron-install.sh"));
      const off = run("off");
      expect(off.code).toBe(0);
      expect(off.out).toContain("Update the script first");
      expect(off.out).not.toContain("--billing");
      expect(env()).toContain("PAYMENTS_ENABLED=false");
    }
    expect(calls()).toEqual(["restart abc123", "restart abc123"]);
  });

  it("restore puts back the env and the schedule that belongs to it", () => {
    const before = env();
    run("live", ANSWERS);
    expect(cron()).toContain(LINE);
    expect(run("restore", ["RESTORE"]).code).toBe(0);
    expect(env()).toBe(before);
    expect(cron()).not.toContain(LINE);
  });

});

describe.skipIf(process.platform === "win32")("test never runs on a live server (owner decision)", () => {
  const TEST_ANSWERS = [ORG, "sk_test_FIXTURE", WH];
  function expectRefused() {
    const [before, files, done] = [env(), readdirSync(root()).length, calls().length];
    const res = run("test", TEST_ANSWERS);
    expect(res.code).toBe(1);
    expect(res.out).toContain("production is never switched to Stripe TEST mode");
    expect(res.out).not.toContain("Pilot organization id(s)");
    expect(env()).toBe(before);
    expect(readdirSync(root()).length, "not even a snapshot").toBe(files);
    expect(calls().length).toBe(done);
  }

  it("armed live, then test: STOP, env unchanged; the same after off", () => {
    expect(run("live", ANSWERS).code).toBe(0);
    expectRefused();
    expect(run("off").code).toBe(0);
    expectRefused();
  });

  it("any single sign of live is enough", () => {
    for (const sign of ["STRIPE_MODE=live", `STRIPE_PUBLISHABLE_KEY=${PK}`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=${PK}`, `STRIPE_SECRET_KEY=${SK}`, `STRIPE_SECRET_KEY=${live("rk", "FIXTURE")}`]) {
      setEnv([...BASE_ENV, sign]);
      expectRefused();
    }
    setEnv(BASE_ENV);
    release(`"${PK}"`);
    expectRefused();
  });

  it("restore refuses a snapshot with payments on in test mode; payments off or live restores as before", () => {
    const snapshot = (name: string, lines: string[]) => {
      const file = root(`env.prearm-${name}`);
      writeFileSync(file, [`CRON_SECRET=${"x".repeat(40)}`, ...lines, ""].join("\n"));
      chmodSync(file, 0o600);
      return file;
    };
    expect(run("live", ANSWERS).code).toBe(0);
    const [before, done] = [env(), calls()];
    for (const mode of [["STRIPE_MODE=test"], []]) { // unset = test in the app
      const file = snapshot("test-on", ["PAYMENTS_ENABLED=true", ...mode]);
      const files = readdirSync(root()).length;
      const res = run("restore", ["RESTORE"], file);
      expect(res.code).toBe(1);
      expect(res.out).toContain(`STOP: ${file} has payments on in Stripe TEST mode`);
      expect(res.out).not.toContain("Type RESTORE");
      expect(env()).toBe(before);
      expect(calls()).toEqual(done);
      expect(readdirSync(root()).length).toBe(files);
      expect(cron()).toContain(LINE);
    }
    for (const lines of [["PAYMENTS_ENABLED=false", "STRIPE_MODE=test"], ["STRIPE_MODE=test"], ["PAYMENTS_ENABLED=true", "STRIPE_MODE=live"]]) {
      const file = snapshot("allowed", lines);
      expect(run("restore", ["RESTORE"], file).code, lines.join()).toBe(0);
      expect(env()).toBe(read(file));
    }
  });

  it("a server without any sign of live can still be armed in test mode", () => {
    list([portal({ livemode: false })]);
    prices({ price_start: { livemode: false }, price_business: null, price_premium: null });
    expect(run("test", TEST_ANSWERS).code).toBe(0);
    expect(env()).toContain("STRIPE_MODE=test");
    expect(env()).not.toContain("STRIPE_PUBLISHABLE_KEY=");
  });
});

it("the owner's command fetches every file the script needs", () => {
  const gate = readFileSync(join(VPS, "../../docs/human-gates/payments-price-table-gate.md"), "utf8");
  const files = /F="([^"]+)"/.exec(gate)?.[1]?.split(" ") ?? [];
  expect(files).toEqual(["labourmarket.cron", "lm-cron-install.sh", "lm-deploy-receive.sh", "lm-env-set.sh", "lm-prod-run.sh", "lm-stripe-arm.sh"]);
  expect(gate).toContain("&& sh /root/lm-prod/bin/lm-stripe-arm.sh live");
});
