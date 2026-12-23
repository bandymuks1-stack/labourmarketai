/**
 * Guard — PLAN CATALOGUE CONSISTENCY (LMC canonicalization, 2026-10-03).
 *
 * Three plan catalogues exist and none may silently drift from the others:
 *   1. CODE   lib/billing/plans.ts            PRE_PAYMENT_PLANS  (entitlement boundary, no figures)
 *   2. DB     public.plans                    (display names + the ONE EUR figure; data-applied)
 *   3. STRIPE STRIPE_PRICE_* env slots        (provider price ids; amount lives in Stripe)
 *
 * This guard is DETECTION ONLY. It changes no behaviour and decides no price.
 * It pins the explicit mapping below, so a new plan, a renamed slot or a
 * changed approved figure fails CI until the mapping (and the owner decision
 * behind it) is updated deliberately. See docs/consolidation/LMC_CANONICALIZATION.md.
 *
 * Pure source reads. No network, no database, no Stripe.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PERSON_ADDON_DISPLAY_PRICES } from "@/lib/commercial/person-addon-prices";
import { BUSINESS_PLAN_KEY, DEFERRED_PLAN_KEYS, FREE_ORGANIZATION_PLAN_KEY, ORGANIZATION_PLAN_KEY, PREMIUM_PLAN_KEY, PRE_PAYMENT_PLANS, isSellablePlan } from "@/lib/billing/plans";

const WEB = join(__dirname, "..", "..");
const REPO = join(WEB, "..", "..");
const read = (p: string) => readFileSync(p, "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

/**
 * code plan key -> { DB plans.slug, Stripe env slot }.
 * Only the keys that have a counterpart are listed; null = deliberately none.
 * Owner-approved launch pricing 2026-09-05 (0/0/99): the figure below is the
 * approved MONTHLY price in EUR, tax-EXCLUSIVE (Stripe Tax adds VAT).
 */
const MAPPING = {
  [FREE_ORGANIZATION_PLAN_KEY]: { dbSlug: "free", stripeEnv: null, approvedEurMonthly: 0 },
  // START €95 (owner decision 2026-11-29, docs/commercial/paid-tiers-proposal-2026-11-23.md); formerly 99.
  [ORGANIZATION_PLAN_KEY]: { dbSlug: "business", stripeEnv: "STRIPE_PRICE_COMPANY_PILOT", approvedEurMonthly: 95 },
  // BUSINESS €495 / PREMIUM €995 (paid-tiers proposal 2026-11-23 §1, approved #3752; owner directive
  // 2026-12-08; OI-189). Rows added by the RED migration in ROW_MIGRATIONS below.
  [BUSINESS_PLAN_KEY]: { dbSlug: "org_business", stripeEnv: "STRIPE_PRICE_COMPANY_BUSINESS", approvedEurMonthly: 495 },
  [PREMIUM_PLAN_KEY]: { dbSlug: "org_premium", stripeEnv: "STRIPE_PRICE_COMPANY_PREMIUM", approvedEurMonthly: 995 },
} as const;

/**
 * The ONE kind of migration allowed to set a plan figure: an owner-approved, one-row,
 * guarded data UPDATE listed here with the figure it replaces and the figure it sets.
 * Until it is applied and recorded in docs/APPLIED_LEDGER.md, the ledger still shows `from`.
 */
const PRICE_MIGRATIONS = {
  "20261129124056_plans_start_95_v1.sql": { dbSlug: "business", from: 99, to: 95 },
} as const;

/**
 * The ONE kind of migration allowed to ADD a priced plan row: an owner-approved, guarded,
 * idempotent insert-or-activate listed here with the rows and figures it sets. Until it is
 * applied and recorded in docs/APPLIED_LEDGER.md, the ledger carries no row for those slugs.
 */
const ROW_MIGRATIONS = {
  "20261209090000_plans_business_premium_v1.sql": { org_business: 495, org_premium: 995 },
} as const;
const pendingRow = (dbSlug: string) =>
  Object.values(ROW_MIGRATIONS).some((m) => dbSlug in m);

/** Slots that exist in env but are deliberately unset (deferred plans). */
const DEFERRED_STRIPE_SLOTS = { worker_plus: "STRIPE_PRICE_WORKER_PLUS", agency_pilot: "STRIPE_PRICE_AGENCY_PILOT" } as const;
/** DB rows retired as public tiers (applied 2026-09-05): must stay unpriced. */
const RETIRED_DB_SLUGS = ["agency", "enterprise"] as const;

describe("code catalogue <-> mapping", () => {
  it("every sellable code plan is in the mapping with a Stripe slot and a DB slug; nothing else is sellable", () => {
    const sellable = PRE_PAYMENT_PLANS.filter(isSellablePlan).map((p) => p.slug);
    expect(sellable).toEqual([ORGANIZATION_PLAN_KEY, BUSINESS_PLAN_KEY, PREMIUM_PLAN_KEY]);
    for (const slug of sellable) {
      const m = MAPPING[slug as keyof typeof MAPPING];
      expect(m, slug).toBeDefined();
      expect(m.stripeEnv, slug).toBeTruthy();
      expect(m.dbSlug, slug).toBeTruthy();
    }
  });

  it("every mapped code plan exists, and every non-sellable priced-looking plan is a known free/deferred/internal one", () => {
    for (const k of Object.keys(MAPPING)) expect(PRE_PAYMENT_PLANS.some((p) => p.slug === k), k).toBe(true);
    const known = new Set<string>([...Object.keys(MAPPING), ...DEFERRED_PLAN_KEYS, "free_worker", "admin_internal"]);
    for (const p of PRE_PAYMENT_PLANS) expect(known.has(p.slug), `unmapped code plan ${p.slug}`).toBe(true);
  });

  it("the code registry carries no EUR figure (the figure lives only in plans.price_eur_monthly)", () => {
    expect(/\b\d{2,}\s*(€|EUR)|(€|EUR)\s*\d{2,}|price_eur|cents/i.test(stripComments(read(join(WEB, "lib/billing/plans.ts"))))).toBe(false);
  });
});

describe("Stripe price slots <-> code plans", () => {
  const prices = read(join(WEB, "lib/billing/prices.ts"));
  const envTs = read(join(WEB, "lib/env.ts"));
  const envExample = read(join(REPO, ".env.example"));

  it("prices.ts resolves exactly the mapped + deferred plan keys, each to its declared env slot", () => {
    const cases = [...prices.matchAll(/case "([a-z_]+)":\s*return env\.(STRIPE_PRICE_[A-Z_]+)/g)].map((m) => [m[1], m[2]]);
    const expected = [
      ...Object.entries(MAPPING).filter(([, v]) => v.stripeEnv).map(([k, v]) => [k, v.stripeEnv]),
      ...Object.entries(DEFERRED_STRIPE_SLOTS),
    ];
    expect(cases.sort()).toEqual(expected.sort());
    for (const k of DEFERRED_PLAN_KEYS) expect(Object.keys(DEFERRED_STRIPE_SLOTS)).toContain(k);
  });

  // OI-197: one slot per approved add-on price, named after its slug.
  const addOnSlots = Object.entries(PERSON_ADDON_DISPLAY_PRICES).flatMap(([slug, p]) =>
    (p.yearlyCents === null ? ["month"] : ["month", "year"]).map(
      (i) => [`${slug}:${i}`, `STRIPE_PRICE_${slug.toUpperCase()}_${i.toUpperCase()}LY`] as const,
    ),
  );

  it("every person add-on price resolves to its own slot, and no other does", () => {
    const cases = [...prices.matchAll(/case "([a-z_]+:(?:month|year))":\s*return env\.(STRIPE_PRICE_[A-Z_]+)/g)].map((m) => [m[1], m[2]]);
    expect(cases.sort()).toEqual(addOnSlots.map((a) => [...a]).sort());
  });

  it("every STRIPE_PRICE_* slot is declared in env.ts (schema + process.env) and documented in .env.example", () => {
    const slots = [...addOnSlots.map(([, s]) => s), ...Object.values(DEFERRED_STRIPE_SLOTS), ...Object.values(MAPPING).map((m) => m.stripeEnv).filter(Boolean)] as string[];
    for (const s of slots) {
      expect(envTs.split(s).length - 1, `${s} in env.ts`).toBeGreaterThanOrEqual(2);
      expect(envExample, `${s} in .env.example`).toContain(s);
    }
    const all = new Set([...envTs.matchAll(/STRIPE_PRICE_[A-Z_]+/g)].map((m) => m[0]));
    expect([...all].sort()).toEqual([...new Set(slots)].sort());
  });
});

describe("DB plans <-> approved figures (read from the repo, never from prod)", () => {
  const ledger = read(join(REPO, "docs/APPLIED_LEDGER.md"));
  const section = ledger.slice(ledger.indexOf("launch pricing DATA update on `public.plans`"));
  const rows = [...section.slice(0, 2500).matchAll(/^\| `([a-z_]+)` \| (NULL|\d+) \| \*{0,2}(true|false)\*{0,2} \|/gm)].map((m) => ({
    slug: m[1],
    price: m[2] === "NULL" ? null : Number(m[2]),
    active: m[3] === "true",
  }));

  it("the applied-ledger plans update records exactly the mapped DB slugs at the approved figures", () => {
    for (const m of Object.values(MAPPING)) {
      const row = rows.find((r) => r.slug === m.dbSlug);
      // A row added by a listed, not-yet-applied row migration is not in the 2026-09-05 table.
      if (!row && pendingRow(m.dbSlug)) continue;
      expect(row, m.dbSlug).toBeDefined();
      // applied figure, or the figure a listed (not yet applied) price migration replaces
      const pending = Object.values(PRICE_MIGRATIONS).find((x) => x.dbSlug === m.dbSlug && x.to === m.approvedEurMonthly);
      expect([m.approvedEurMonthly, ...(pending ? [pending.from] : [])], m.dbSlug).toContain(row!.price);
      expect(row!.active, m.dbSlug).toBe(true);
    }
    for (const s of RETIRED_DB_SLUGS) {
      const row = rows.find((r) => r.slug === s);
      expect(row, s).toBeDefined();
      expect(row!.price).toBeNull();
      expect(row!.active).toBe(false);
    }
  });

  it("the seed migration seeds the same DB slugs (mapped + retired) and no migration sets a different figure", () => {
    const seed = read(join(REPO, "supabase/migrations/0002_reference_data.sql"));
    const block = seed.slice(seed.indexOf("insert into public.plans"));
    const seeded = [...block.slice(0, 1500).matchAll(/^\s*\('([a-z]+)',/gm)].map((m) => m[1]).sort();
    expect(seeded).toEqual(
      [...Object.values(MAPPING).map((m) => m.dbSlug).filter((d) => !pendingRow(d)), ...RETIRED_DB_SLUGS].sort(),
    );
    // the seed is price-free (figures are data-applied, ledger-recorded)
    expect(block.slice(0, 1500)).not.toMatch(/,\s*\d+(\.\d+)?,\s*'\{/);
    const dir = join(REPO, "supabase/migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql"))) {
      const t = read(join(dir, f));
      const sets = /update\s+(public\.)?plans\s+set[^;]*price_eur_monthly/i.test(t);
      const inserts = /insert\s+into\s+(public\.)?plans\b/i.test(t);
      const rowMig = ROW_MIGRATIONS[f as keyof typeof ROW_MIGRATIONS];
      if (rowMig) {
        // guarded insert-or-activate: exactly its rows at exactly the mapped figures, a drift
        // check, row-count assertions and a read-back; a paired rollback that deactivates.
        for (const [slug, eur] of Object.entries(rowMig)) {
          expect(t).toMatch(new RegExp(`\\('${slug}'::text,\\s+'[A-Z]+'::text,\\s+'[A-Z]+'::text,\\s+${eur}\\)`));
          const mapped = Object.values(MAPPING).find((m) => m.dbSlug === slug);
          expect(mapped?.approvedEurMonthly, `${f} ${slug}`).toBe(eur);
        }
        expect(t).toMatch(/raise exception 'plans_business_premium_v1: drift/);
        expect(t.match(/get diagnostics n = row_count;\s*if n <> 1 then/g)?.length).toBe(2);
        expect(t).toMatch(/read-back expected 2 active rows/);
        const down = read(join(REPO, "supabase/rollbacks", f.replace(/\.sql$/, ".down.sql")));
        expect(down).toMatch(/set active = false,\s*price_eur_monthly = null/);
        expect(down).not.toMatch(/delete\s+from/i);
        continue;
      }
      if (f !== "0002_reference_data.sql") expect(inserts, `${f} inserts a plan row outside ROW_MIGRATIONS`).toBe(false);
      const allowed = PRICE_MIGRATIONS[f as keyof typeof PRICE_MIGRATIONS];
      if (!allowed) {
        expect(sets, `${f} sets a plan price outside the ledger`).toBe(false);
        continue;
      }
      // the listed migration sets exactly its figure on exactly its row, guarded by the old figure
      expect(t).toMatch(new RegExp(`set price_eur_monthly = ${allowed.to},`));
      expect(t).toMatch(new RegExp(`where slug = '${allowed.dbSlug}'\\s+and price_eur_monthly = ${allowed.from}\\b`));
      expect(t).toMatch(/get diagnostics n = row_count;\s*if n <> 1 then/);
      const mapped = Object.values(MAPPING).find((m) => m.dbSlug === allowed.dbSlug);
      expect(mapped?.approvedEurMonthly, f).toBe(allowed.to);
    }
  });

  it("the server script that switches live payments on asks for and checks exactly the approved figures", () => {
    const arm = read(join(REPO, "ops/vps/lm-stripe-arm.sh"));
    const approved = { START: MAPPING[ORGANIZATION_PLAN_KEY], BUSINESS: MAPPING[BUSINESS_PLAN_KEY], PREMIUM: MAPPING[PREMIUM_PLAN_KEY] };
    const figures = (re: RegExp) => Object.fromEntries([...arm.matchAll(re)].map((m) => [m[1], Number(m[2])]));
    const expected = Object.fromEntries(Object.entries(approved).map(([name, m]) => [name, m.approvedEurMonthly]));
    expect(figures(/^\s*check_price ([A-Z]+) (\d+) "/gm)).toEqual(expected);
    expect({ ...figures(/price id of (START) EUR (\d+)\/month/g), ...figures(/optional_price ([A-Z]+) (\d+) /g) }).toEqual(expected);
  });

  it("the public pricing registry lists only mapped, priced DB slugs", () => {
    const m = read(join(WEB, "lib/marketing/plans.ts")).match(/PLAN_SLUGS = \[([^\]]+)\] as const/);
    const slugs = [...(m?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((x) => x[1]);
    expect(slugs).toEqual(Object.values(MAPPING).map((x) => x.dbSlug));
  });
});

describe("canonical typed catalogue (lib/commercial/plan-catalogue.ts) <-> pinned mapping", () => {
  it("catalogue dbSlug / stripeSlot (plan-key slot id; env names live only in prices.ts) agree with MAPPING and the deferred slots, key for key", async () => {
    const { PLAN_CATALOGUE, RETIRED_DB_ROWS } = await import("@/lib/commercial/plan-catalogue");
    for (const [k, m] of Object.entries(MAPPING)) {
      const e = PLAN_CATALOGUE.find((p) => p.slug === k)!;
      expect(e.commercial.dbSlug, k).toBe(m.dbSlug);
      expect(e.commercial.stripeSlot, k).toBe(m.stripeEnv ? k : null);
    }
    for (const [k, slot] of Object.entries(DEFERRED_STRIPE_SLOTS)) {
      const e = PLAN_CATALOGUE.find((p) => p.slug === k)!;
      expect(e.commercial.stripeSlot, `${k} (${slot})`).toBe(k);
      expect(e.commercial.dbSlug, k).toBeNull();
    }
    expect(RETIRED_DB_ROWS.map((r) => r.dbSlug).sort()).toEqual([...RETIRED_DB_SLUGS].sort());
  });

  it("the catalogue carries no EUR figure either (it references the DB row, it never copies the number)", () => {
    expect(/\b\d{2,}\s*(€|EUR)|(€|EUR)\s*\d{2,}|price_eur_monthly:\s*\d|cents/i.test(stripComments(read(join(WEB, "lib/commercial/plan-catalogue.ts"))))).toBe(false);
  });
});
