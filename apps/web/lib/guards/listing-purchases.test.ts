import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { locales } from "@/lib/i18n/config";
import { EXPORTED_RELATIONS } from "@/lib/privacy/personal-relations";
import { LAST_DATE } from "@/lib/time/last-date";
import {
  PURCHASE_STATUSES,
  RENTAL_PERSON_RESULTS,
  RENTAL_REFUSALS,
  REQUEST_REFUSALS,
  TRANSITION_RESULTS,
  purchaseMessageKey,
} from "@/lib/marketplace/listing-purchase-model";

/**
 * GOODS PURCHASE REQUESTS (registry 6.13, delivery fields 6.14).
 *
 *   1. ONE table: two-party and organization-aware RLS, function-only writes,
 *      nothing for anon, a pinned search_path, a guarded rollback, an erasure
 *      decision per person column, refusals PostgREST does not repeat.
 *   2. NO payment anywhere, and every catalogue says so.
 *   3. The buy button and the tab show only while the purchases can be read;
 *      a failed read is never shown as "no purchases"; the conversation opens
 *      through the ONE conversation system with its own grant.
 *   4. A deleted listing never erases a purchase, and an erasure never fails
 *      on this table's own rules.
 */

const APP = resolve(__dirname, "..", "..");
const REPO = resolve(APP, "..", "..");
const read = (rel: string) => readFileSync(resolve(APP, rel), "utf8");
const readRepo = (rel: string) => readFileSync(resolve(REPO, rel), "utf8");
const strip = (s: string) => s.replace(/--[^\n]*/g, "");

const MIGRATION = "supabase/migrations/20261223173000_listing_purchases_v1.sql";
const ROLLBACK = "supabase/rollbacks/20261223173000_listing_purchases_v1.down.sql";
const sql = strip(readRepo(MIGRATION));
const down = readRepo(ROLLBACK);

describe("1. the migration: one table, closed by default", () => {
  it("is RED-annotated and names the human gate", () => {
    expect(readRepo(MIGRATION)).toMatch(/^-- @human-gate-approved/);
    expect(readRepo(MIGRATION)).toMatch(/needs-human-gate/);
  });

  it("creates exactly one table and alters no existing one", () => {
    expect(sql.match(/create table/gi)?.length).toBe(1);
    expect(sql).toMatch(/create table public\.listing_purchases/);
    expect(sql).not.toMatch(/alter table public\.(?!listing_purchases)/i);
    expect(sql).not.toMatch(/\bdrop\s+(table|column)\b/i);
    expect(sql).not.toMatch(/drop policy/i);
  });

  it("the status CHECK is the model's status set", () => {
    const check = /status\s+text not null default 'requested'\s+check \(status in \(([^)]*)\)\)/.exec(sql);
    expect(check).not.toBeNull();
    const values = check![1].split(",").map((v) => v.trim().replace(/'/g, ""));
    expect(values).toEqual([...PURCHASE_STATUSES]);
  });

  it("RLS on, select only for the buyer, a selling person, the organizations' present managers and admin", () => {
    expect(sql).toMatch(/alter table public\.listing_purchases enable row level security/);
    expect(sql).toMatch(/alter table public\.listing_purchases force row level security/);
    expect(sql).toMatch(/buyer_id = \(select auth\.uid\(\)\)/);
    // Whoever published for an organization reads nothing by that alone.
    expect(sql).toMatch(/\(seller_organization_id is null and seller_id = \(select auth\.uid\(\)\)\)/);
    expect(sql.match(/seller_id = \(select auth\.uid\(\)\)/g)).toHaveLength(1);
    for (const role of ["public", "anon", "authenticated"]) {
      expect(sql).toContain(`revoke all on public.listing_purchases from ${role};`);
    }
    expect(sql).toMatch(/public\.manages_organization\(seller_organization_id\)/);
    expect(sql).toMatch(/public\.manages_organization\(buyer_organization_id\)/);
    expect(sql).not.toMatch(/using\s*\(\s*true\s*\)/i);
    expect(sql).not.toMatch(/create policy[^;]*for (insert|update|delete|all)/i);
    expect(sql).toMatch(/grant select on public\.listing_purchases to authenticated;/);
    expect(sql).not.toMatch(/grant (insert|update|delete|all)[^;]*listing_purchases/i);
    expect(sql).not.toMatch(/to anon\b/i);
  });

  it("every definer function pins search_path and is revoked from public and anon", () => {
    for (const fn of ["request_listing_purchase_v1", "transition_listing_purchase_v1", "listing_purchase_counterpart_v1"]) {
      expect(sql).toMatch(new RegExp(`function public\\.${fn}\\([\\s\\S]*?security definer\\s+set search_path = ''`));
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public;`));
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from anon;`));
      expect(sql).toMatch(new RegExp(`grant\\s+execute on function public\\.${fn}\\([^)]*\\) to authenticated;`));
    }
  });

  it("seller and seller organization are bound from the listing, never from the caller", () => {
    expect(sql).toMatch(/v_listing\.id, v_listing\.owner_id, v_listing\.organization_id, v_uid, p_buyer_organization_id/);
    expect(sql).toMatch(/not public\.manages_organization\(p_buyer_organization_id\)/);
    expect(sql).toMatch(/raise exception 'cannot_purchase_own_listing'/);
  });

  it("a request locks the listing and a transition locks the purchase", () => {
    expect(sql).toMatch(/from public\.marketplace_listings where id = p_listing_id for share/);
    expect(sql).toMatch(/from public\.listing_purchases where id = p_id for update/);
  });

  it("a side that is an organization is acted for only by who manages it now", () => {
    expect(sql).toMatch(
      /when v_row\.seller_id = v_uid and \(v_row\.seller_organization_id is null or v_sells\) then 'seller'/,
    );
    expect(sql).toMatch(
      /when v_row\.buyer_id = v_uid and \(v_row\.buyer_organization_id is null or v_buys\) then 'buyer'/,
    );
    // Deleting the organization must not turn its purchase into a person's.
    expect(sql.match(/references public\.organizations\(id\) on delete restrict/g)).toHaveLength(2);
  });

  it("a request is bounded: repeats a day, a real country, a real day", () => {
    expect(sql).toMatch(/p\.created_at > now\(\) - interval '1 day'\) >= 5/);
    expect(sql).toMatch(/from public\.countries c where c\.code = v_country/);
    expect(sql).toContain(`p_requested_date > date '${LAST_DATE}'`);
  });

  it("fulfilled means both sides marked the handover", () => {
    expect(sql).toMatch(
      /\(status = 'fulfilled'\) = \(seller_handed_over_at is not null and buyer_handed_over_at is not null\)/,
    );
  });

  it("refuses with codes PostgREST answers once, never a serialization failure", () => {
    const codes = [...sql.matchAll(/errcode = '([^']+)'/g)].map((m) => m[1]);
    expect(new Set(codes)).toEqual(new Set(["42501", "22023", "P0002", "23505"]));
  });

  it("every raised refusal and every answered word is known to the model", () => {
    const raised = [...sql.matchAll(/raise exception '([a-z_]+)' using/g)].map((m) => m[1]);
    expect(new Set(raised)).toEqual(new Set([...REQUEST_REFUSALS, "not_authenticated"]));
    const answers = [...sql.matchAll(/return '([a-z_]+)';/g)].map((m) => m[1]);
    // `period_not_available` came with the rentals (block 1b).
    expect(new Set([...answers, "period_not_available"])).toEqual(new Set(TRANSITION_RESULTS));
  });

  it("a deleted listing never erases a purchase", () => {
    expect(sql).toMatch(/listing_id\s+uuid references public\.marketplace_listings\(id\) on delete set null/);
  });

  it("every person FK has an erasure decision in the same file", () => {
    expect(sql).toMatch(/insert into public\.privacy_erasure_registry_v3/);
    expect(sql).toMatch(/'listing_purchases', 'buyer_id', 'profiles'/);
    expect(sql).toMatch(/'listing_purchases', 'seller_id', 'profiles'/);
    expect(sql).toMatch(/'listing_purchases', 'carrier_note_by', 'profiles'/);
  });

  it("the handover note goes with whoever wrote it, not with whoever accepted", () => {
    expect(sql).toMatch(/'seller_id'[^\n]*array\['seller_note'\]/);
    expect(sql).toMatch(/'carrier_note_by'[^\n]*array\['carrier_note'\]/);
    // Both writes of the words write their author too.
    expect(sql.match(/carrier_note = /g)).toHaveLength(2);
    expect(sql.match(/carrier_note_by = /g)).toHaveLength(2);
  });

  it("a person's data export names neither the other side nor the buyer's address", () => {
    const [asked, received, handover] = EXPORTED_RELATIONS.filter((r) => r.table === "listing_purchases");
    expect(asked).toMatchObject({ column: "buyer_id", redactActors: ["seller_id", "carrier_note_by"] });
    expect(received).toMatchObject({
      column: "seller_id",
      redactActors: ["buyer_id", "carrier_note_by"],
      omitColumns: ["buyer_note", "delivery_location_label", "delivery_country", "project_id"],
    });
    // The author of a handover note gets their own note, and nobody else's words.
    expect(handover).toMatchObject({
      column: "carrier_note_by",
      redactActors: ["buyer_id", "seller_id"],
      omitColumns: ["buyer_note", "seller_note", "delivery_location_label", "delivery_country", "project_id"],
    });
  });

  it("an erased account can always be severed: no table rule needs what the erasure removes", () => {
    const table = /create table public\.listing_purchases \(([\s\S]*?)\n\);/.exec(sql)![1];
    const scrubbed = [...sql.matchAll(/array\[([^\]]+)\]/g)].flatMap((m) =>
      m[1].split(",").map((c) => c.trim().replace(/'/g, "")),
    );
    expect(scrubbed).toEqual([
      "buyer_note",
      "delivery_location_label",
      "delivery_country",
      "seller_note",
      "carrier_note",
    ]);
    for (const column of scrubbed) {
      const uses = table.split("\n").filter((l) => new RegExp(`\\b${column}\\b`).test(l) && !l.trim().startsWith("--"));
      expect(uses, column).toHaveLength(1);
      expect(uses[0], column).not.toMatch(/not null/);
    }
    expect(sql).toMatch(/where status = 'requested' and buyer_id <> public\.privacy_erasure_sentinel_profile_id\(\)/);
  });

  it("the rollback refuses while rows exist and removes what the migration made", () => {
    expect(down).toMatch(/rollback refused: listing_purchases holds rows/);
    expect(down).toMatch(/drop function if exists public\.request_listing_purchase_v1/);
    expect(down).toMatch(/drop function if exists public\.transition_listing_purchase_v1/);
    expect(down).toMatch(/drop table if exists public\.listing_purchases/);
    expect(down).toMatch(/delete from public\.privacy_erasure_registry_v3/);
  });
});

describe("1b. rentals (6.25): the same table, plus a period", () => {
  const RENTALS = "20261225080000_listing_rentals_v1";
  const up = strip(readRepo(`supabase/migrations/${RENTALS}.sql`));
  const undo = readRepo(`supabase/rollbacks/${RENTALS}.down.sql`);
  const body = (text: string, name: string) =>
    new RegExp(`function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`).exec(text)?.[0] ?? "";

  it("one table, for who stays in the place, with one policy; removes nothing, opens nothing", () => {
    expect(readRepo(`supabase/migrations/${RENTALS}.sql`)).toMatch(/^-- @human-gate-approved/);
    expect(up.match(/create table [a-z._]+/gi)).toEqual(["create table public.listing_rental_people"]);
    expect(up.match(/create policy/gi)).toHaveLength(1);
    expect(up).toMatch(/alter table public\.listing_rental_people force row level security;/);
    expect(up).toMatch(/revoke all on public\.listing_rental_people from authenticated;/);
    expect(up).not.toMatch(/drop (table|column|policy|function)|to anon\b/i);
    expect(up.match(/^grant .*$/gim)).toEqual([
      "grant select on public.listing_rental_people to authenticated;",
      expect.stringMatching(/^grant execute on function public\.request_listing_rental_v1/),
      expect.stringMatching(/^grant execute on function public\.set_listing_rental_person_v1/),
    ]);
    expect(up).toMatch(/grant execute on function public\.request_listing_rental_v1\([^)]*\) to authenticated;/);
    for (const role of ["public", "anon", "authenticated"]) {
      expect(up).toMatch(new RegExp(`revoke all on function public\\.listing_rental_peak_v1\\([^)]*\\) from ${role};`));
    }
  });

  it("counts what is rented out when asked and again on accept, under a lock of the listing", () => {
    expect(body(up, "request_listing_rental_v1")).toMatch(/listing_rental_peak_v1\(/);
    const step = body(up, "transition_listing_purchase_v1");
    const lock = step.indexOf("for no key update");
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(step.indexOf("for update;"));
    expect(step).toMatch(/listing_rental_peak_v1\(/);
  });

  it("every raised refusal and every answered word is known to the model", () => {
    const raised = [...up.matchAll(/raise exception '([a-z_]+)' using/g)].map((m) => m[1]);
    const known: string[] = [...REQUEST_REFUSALS, ...RENTAL_REFUSALS, "not_authenticated"];
    expect(raised.filter((r) => !known.includes(r))).toEqual([]);
    expect(RENTAL_REFUSALS.filter((r) => !raised.includes(r))).toEqual([]);
    const answers = [...body(up, "transition_listing_purchase_v1").matchAll(/return '([a-z_]+)';/g)].map((m) => m[1]);
    expect(new Set(answers)).toEqual(new Set(TRANSITION_RESULTS));
  });

  it("naming a person: the renting organization, its own people, words the model knows; no terms are copied", () => {
    const name = body(up, "set_listing_rental_person_v1");
    expect(name).toMatch(/manages_organization\(v_row\.buyer_organization_id\)/);
    expect(name).toMatch(/work_plan_worker_in_scope_v1\(v_row\.buyer_organization_id, p_worker_id\)/);
    const answers = [...name.matchAll(/return '([a-z_]+)';/g)].map((m) => m[1]);
    expect(new Set(answers)).toEqual(new Set(RENTAL_PERSON_RESULTS));
    const table = /create table public\.listing_rental_people \([\s\S]*?\n\);/.exec(up)?.[0] ?? "";
    expect(table).toContain("worker_id");
    expect(table).not.toMatch(/price|amount|currency|seller|note/);
    // A person column needs its erasure decision and its place in the export.
    expect(up).toMatch(/'listing_rental_people', 'worker_id', 'workers', 'cascade', 'allow_cascade'/);
    expect(EXPORTED_RELATIONS.some((r) => r.table === "listing_rental_people" && r.key === "worker_id")).toBe(true);
  });

  it("the rollback refuses while a rental exists and restores the earlier function word for word", () => {
    expect(undo).toMatch(/rollback refused: listing_purchases holds rentals/);
    const before = body(readRepo(MIGRATION), "transition_listing_purchase_v1");
    expect(before.length).toBeGreaterThan(500);
    expect(body(undo, "transition_listing_purchase_v1")).toBe(before);
  });

  it("who the renter's project is stays out of the owner's data export", () => {
    const [, received, handover] = EXPORTED_RELATIONS.filter((r) => r.table === "listing_purchases");
    for (const r of [received, handover]) expect(r.omitColumns).toContain("project_id");
  });
});

describe("2. no payment anywhere in the slice", () => {
  const files = [
    "lib/marketplace/listing-purchase-model.ts",
    "lib/marketplace/listing-purchases.ts",
    "lib/marketplace/listing-purchases-read.ts",
    "lib/marketplace/listing-purchase-conversation.ts",
    "components/app/listing-purchase-form.tsx",
    "components/app/listing-purchases-section.tsx",
  ];

  it("the table holds no payment column", () => {
    expect(sql).not.toMatch(/\b(paid|payment|charge|invoice|escrow)[a-z_]*\s+(text|numeric|boolean|timestamptz|uuid)/i);
  });

  it("no billing, Stripe, checkout or LMC import", () => {
    for (const f of files) {
      // Code only: the doc comments name the future checkout as an extension point.
      const src = read(f)
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
      expect(src, f).not.toMatch(/from "@\/lib\/(billing|lmc)/);
      expect(src, f).not.toMatch(/stripe|checkout|lmc_/i);
    }
  });

  it("every catalogue says payment is arranged directly, never 'paid' or 'secure payment'", () => {
    for (const loc of locales) {
      const catalog = JSON.parse(read(`messages/${loc}.json`)) as {
        listingPurchases?: { paymentHonest?: string; rental?: { paymentHonest?: string } };
      };
      const line = catalog.listingPurchases?.paymentHonest ?? "";
      expect(line.length, loc).toBeGreaterThan(20);
      expect(line, loc).toMatch(/LabourMarket\.ai/);
      expect(catalog.listingPurchases?.rental?.paymentHonest, loc).toMatch(/LabourMarket\.ai/);
    }
    expect(JSON.parse(read("messages/en.json")).listingPurchases.paymentHonest).toMatch(
      /arranged directly between buyer and seller/,
    );
  });
});

describe("3. writes, doors and the conversation", () => {
  const server = read("lib/marketplace/listing-purchases.ts");
  const reads = read("lib/marketplace/listing-purchases-read.ts");

  it("the server module writes ONLY through the RPCs", () => {
    expect(server).toMatch(/\.rpc\("set_listing_rental_person_v1"/);
    expect(server).toMatch(/\.rpc\("request_listing_purchase_v1"/);
    expect(server).toMatch(/\.rpc\("request_listing_rental_v1"/);
    expect(server).toMatch(/\.rpc\("transition_listing_purchase_v1"/);
    for (const src of [server, reads]) expect(src).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });

  it("a failed read is unavailable, whatever the reason, and never empty", () => {
    expect(reads).toMatch(/if \(error\) \{\s*console\.error\([^;]*;\s*return \{ kind: "unavailable" \};/);
    const section = read("components/app/listing-purchases-section.tsx");
    expect(section.indexOf('result.kind !== "ok"')).toBeGreaterThan(-1);
    expect(section.indexOf('result.kind !== "ok"')).toBeLessThan(section.indexOf('t("empty")'));
  });

  it("the tab and the buy button show only while the purchases can be read", () => {
    const page = read("app/[locale]/dashboard/listings/page.tsx");
    expect(page).toMatch(/const purchasesAvailable = purchases\.kind === "ok";/);
    expect(page).toMatch(/if \(purchasesAvailable \|\| tab === "purchases"\)/);
    expect(read("components/app/marketplace-listings-section.tsx")).toMatch(
      /purchasesAvailable && row\.purchasable && !row\.isMine && \(/,
    );
    expect(read("components/app/marketplace-listings-section.tsx")).toMatch(
      /purchasesAvailable && row\.rentable && !row\.isMine && \(/,
    );
  });

  it("purchases have one screen: the listings page's own tab", () => {
    const users = ["app/[locale]/dashboard/listings/page.tsx", "app/[locale]/dashboard/buyer/page.tsx"].filter((f) =>
      read(f).includes("<ListingPurchasesSection"),
    );
    expect(users).toEqual(["app/[locale]/dashboard/listings/page.tsx"]);
  });

  it("every refusal has words in every catalogue", () => {
    const keys = [
      ...[...REQUEST_REFUSALS, ...RENTAL_REFUSALS].map((reason) => purchaseMessageKey({ kind: "refused", reason })),
      ...TRANSITION_RESULTS.flatMap((reason) =>
        reason === "ok" ? [] : [purchaseMessageKey({ kind: "refused", reason })],
      ),
    ];
    for (const loc of locales) {
      const words = JSON.parse(read(`messages/${loc}.json`)).listingPurchases;
      for (const key of keys) {
        const text = key.split(".").reduce((node: Record<string, unknown>, k) => node?.[k] as never, words);
        expect(typeof text, `${loc}.${key}`).toBe("string");
      }
    }
  });

  it("the thread opens through the ONE conversation system after a server-side RLS read", () => {
    const conv = read("lib/marketplace/listing-purchase-conversation.ts");
    const readAt = conv.indexOf('.from("listing_purchases")');
    const openAt = conv.indexOf("getOrCreateDirectConversation(\n");
    expect(readAt).toBeGreaterThan(-1);
    expect(openAt).toBeGreaterThan(readAt);
    expect(conv).toMatch(/"allowed_listing_purchase"/);
    expect(conv).toMatch(/canOpenPurchaseConversation\(status\)/);
    // Whom it opens with is asked of the database: an organization's present
    // manager, never the person id recorded on the row.
    expect(conv).toMatch(/\.rpc\("listing_purchase_counterpart_v1"/);
    expect(conv.indexOf(".rpc(")).toBeLessThan(openAt);
  });

  it("closed purchases cannot crowd out an open one or a running rental: they are read apart", () => {
    expect(reads).toMatch(/read\(OPEN_PURCHASE_STATUSES\)\.limit\(\d+\)/);
    expect(reads).toMatch(/read\(\["fulfilled"\]\)\.gt\("ends_on", utcTodayKey\(\)\)\.is\("ended_on", null\)\.limit\(\d+\)/);
    expect(reads).toMatch(/buying: orderPurchases\(buying\), selling: orderPurchases\(selling\)/);
  });

  it("a mark stays readable after the other side cancelled", () => {
    const section = read("components/app/listing-purchases-section.tsx");
    expect(section).toMatch(/row\.handedOverByOther && \(row\.status === "cancelled"/);
    expect(section).toMatch(/row\.handedOverByMe && \(row\.status === "cancelled"/);
  });
});
