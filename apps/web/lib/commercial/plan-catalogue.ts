/**
 * CANONICAL TYPED COMMERCIAL PLAN CATALOGUE (owner-ratified architecture,
 * 2026-10-03).
 *
 *   ONE catalogue (this file)
 *     -> entitlement resolver      lib/billing/entitlements-v1.ts (unchanged, shared)
 *     -> DB / display adapter      lib/commercial/plan-adapters.ts (DbDisplayAdapter)
 *     -> Stripe / payment adapter  lib/commercial/plan-adapters.ts (StripePaymentAdapter)
 *     -> future mobile payment     lib/commercial/plan-adapters.ts (MobilePaymentAdapter, seam only)
 *
 * SUPERSET of the former `PRE_PAYMENT_PLANS`. Every boundary field (slug,
 * audience, accessState, cta, labelKey, entitlements, launch) is carried with
 * IDENTICAL values; `lib/billing/plans.ts` now DERIVES its exports from here
 * and `lib/commercial/plan-catalogue.test.ts` proves they are byte-equal to a
 * snapshot taken before this change. Adding the `commercial` block changes no
 * behaviour: nothing reads it yet.
 *
 * Rules (owner constraints, pinned by guards):
 *   - NO money figure lives in this file (person add-on display prices live
 *     in lib/commercial/person-addon-prices.ts, see PERSON ADD-ONS below).
 *     The approved organization price stays in
 *     `public.plans.price_eur_monthly` until the owner moves it; the catalogue
 *     only REFERENCES it (`source: "db"`). Moving it is a RED price-source change.
 *   - A Stripe price is never inferred from the DB figure. The Stripe amount,
 *     currency, interval and tax behaviour of the live price are
 *     EXTERNAL_CONFIGURATION_NOT_VERIFIED.
 *   - Anything undecided is an explicit `open` marker with a decision id,
 *     never null-as-unlimited and never a guess.
 *   - Deferred plans stay deferred; retired DB rows are carried as retired,
 *     never active. The live organization limit stays as already enforced.
 *   - 1 LMC = EUR 1 is an invariant of the LMC ledger; LMC is NOT a plan
 *     field that grants entitlements. The `lmc` block records only the open
 *     commercial questions (plan-included LMC, top-up discount).
 *   - The rejected W1 launch offer is not represented here.
 *
 * Pure data + types. No IO, no env, no server-only.
 */

// ---------------------------------------------------------------------------
// Boundary types (moved verbatim from lib/billing/plans.ts; re-exported there)
// ---------------------------------------------------------------------------

export type PlanAudience = "worker" | "company" | "agency" | "admin";

/** How a user obtains the plan today (no checkout exists for deferred plans). */
export type PlanAccessState =
  | "free" // always available, no payment
  | "payment_not_enabled" // a future paid tier; today only manual pilot access
  | "internal"; // staff only

/** The CTA a premium surface should render today. */
export type PlanCta = "use" | "request_pilot_access" | "contact";

/** Feature entitlement: a boolean capability or a numeric limit (null = none). */
export type Entitlement = boolean | number;

export type FeatureKey =
  // worker
  | "worker_profile"
  | "worker_journal"
  | "worker_basic_skills"
  | "readiness_checklist_countries" // numeric: how many target countries
  | "document_expiry_reminders"
  | "expanded_cv"
  | "priority_visibility"
  /**
   * On-demand rendering of a foreign-language advertisement into the reader's
   * language (owner decision 2026-09-22). Declared `false` on every plan:
   * the model is approved, the quantities are NOT, so nothing is invented and
   * nothing is unlimited. Setting an allowance later is one edit per plan.
   * See lib/vacancy-store/vacancy-translation-entitlement.ts.
   */
  | "vacancy_translations"
  // company
  | "company_create_needs" // numeric: concurrent open needs
  | "candidate_readiness_summaries"
  | "booking_requests"
  | "communication"
  | "team_matching"
  // organization size caps (FN-7.15; the figures live on the plan entries below,
  // ./plan-caps-ladder.ts derives the ladder from them)
  | "organization_users" // numeric: governance members (active + invited)
  | "organization_people" // numeric: people managed (roster, crew, workers)
  | "organization_projects" // numeric: projects
  /**
   * File storage allowance in GB (1 GB = 1,000,000,000 bytes), paid-tiers
   * proposal §1 "File storage" row (OI-191). Enforced at the organization
   * upload doors by lib/billing/storage-allowance-gate.ts. `true` = no plan
   * figure: the existing fair-use cap (ORG_STORAGE_CAP_BYTES) applies.
   */
  | "organization_storage_gb"
  // agency
  /**
   * Agency tools (paid-tiers proposal §1: supply workers to clients, client
   * view). Included in EVERY organization plan with NO client limit (owner
   * decision 2026-12-09: no additional commercial restrictions without an
   * economic reason; organizations are to be attracted, not limited).
   */
  | "agency_multi_company"
  | "worker_pool"
  | "doc_readiness_tracking"
  | "booking_pipeline"
  // admin
  | "verify_documents"
  | "manage_country_rules"
  | "manage_pilots";

export interface PrePaymentPlan {
  readonly slug: string;
  readonly audience: PlanAudience;
  readonly accessState: PlanAccessState;
  readonly cta: PlanCta;
  /** i18n key suffix under namespace `plans.<slug>`. */
  readonly labelKey: string;
  readonly entitlements: Readonly<Partial<Record<FeatureKey, Entitlement>>>;
  /** Launch status of a PAID plan: only `sellable` plans reach checkout;
   *  `deferred` plans stay in the registry for historical rows / admin
   *  grants and are never offered or priced. Free/internal plans omit it. */
  readonly launch?: "sellable" | "deferred";
}

// ---------------------------------------------------------------------------
// Commercial block types
// ---------------------------------------------------------------------------

/** An undecided commercial value. Never a guess, never "unlimited". */
export interface OpenMarker {
  readonly status: "open";
  /** Stable owner-decision id (or a short reason when the plan is free/deferred). */
  readonly decision: string;
}

/** A value the owner has decided; `provenance` names the decision artefact. */
export interface DecidedValue<T extends string> {
  readonly status: "decided";
  readonly value: T;
  readonly provenance: string;
}

/** The plan is free or internal; the field does not apply. */
export interface NotApplicable {
  readonly status: "not_applicable";
  readonly reason: "free" | "internal";
}

/**
 * Where the monthly figure lives. `db` is a REFERENCE to the one home of the
 * figure (`public.plans.<column>` row `dbSlug`); the number is deliberately not
 * copied into code.
 */
export type PriceSource =
  | { readonly source: "db"; readonly dbSlug: string; readonly column: "price_eur_monthly" }
  | NotApplicable
  | OpenMarker;

export type PlanCurrency = DecidedValue<"EUR"> | NotApplicable | OpenMarker;
export type PlanInterval = DecidedValue<"month"> | NotApplicable | OpenMarker;
export type PlanTaxBasis = DecidedValue<"exclusive"> | NotApplicable | OpenMarker;

export interface PlanCommercial {
  readonly price: PriceSource;
  readonly currency: PlanCurrency;
  readonly interval: PlanInterval;
  readonly taxBasis: PlanTaxBasis;
  /** Annual billing is DEFERRED for every plan. */
  readonly annual: OpenMarker;
  /** `public.plans.slug` this plan renders as; null = no DB row. */
  readonly dbSlug: string | null;
  /** Payment slot id (the plan key whose provider price id prices.ts resolves from env; the env var NAME stays in prices.ts only, guard-pinned); null = no slot. */
  readonly stripeSlot: string | null;
  /** Open commercial questions about LMC; NOT entitlements. */
  readonly lmc: { readonly includedPerPeriod: OpenMarker; readonly topupDiscount: OpenMarker };
}

export type PlanCatalogueEntry = PrePaymentPlan & { readonly commercial: PlanCommercial };

/** A DB row that is carried as retired/deferred; must never be active or priced. */
export interface RetiredDbRow {
  readonly dbSlug: string;
  readonly state: "retired";
  readonly mustBeActive: false;
  readonly mustBePriced: false;
  /** Historical capability text from the seed, kept as provenance only. */
  readonly historicalCapabilities: string;
}

// ---------------------------------------------------------------------------
// Keys (plans.ts holds guard-pinned literal copies; a test proves equality)
// ---------------------------------------------------------------------------

export const CATALOGUE_FREE_ORGANIZATION_KEY = "free_organization" as const;
export const CATALOGUE_ORGANIZATION_KEY = "company_pilot" as const;
export const CATALOGUE_DEFERRED_KEYS = ["worker_plus", "agency_pilot"] as const;
/** BUSINESS and PREMIUM (paid-tiers proposal 2026-11-23, approved #3752; owner
 *  directive 2026-12-08: every paid plan must work). */
export const CATALOGUE_BUSINESS_KEY = "company_business" as const;
export const CATALOGUE_PREMIUM_KEY = "company_premium" as const;
/** The paid organization plans, lowest first: START, BUSINESS, PREMIUM. The
 *  order is the upgrade direction (plan change) and the cap ladder order. */
export const CATALOGUE_PAID_ORGANIZATION_KEYS = [
  CATALOGUE_ORGANIZATION_KEY,
  CATALOGUE_BUSINESS_KEY,
  CATALOGUE_PREMIUM_KEY,
] as const;

const GATE = "docs/human-gates/payments-price-table-gate.md (owner launch pricing 2026-09-05)";
const TIERS = "docs/commercial/paid-tiers-proposal-2026-11-23.md (approved #3752; owner directive 2026-12-08)";
const free: NotApplicable = { status: "not_applicable", reason: "free" };
const internal: NotApplicable = { status: "not_applicable", reason: "internal" };
const deferred = (what: string): OpenMarker => ({ status: "open", decision: `deferred: ${what}` });
const lmcOpen = {
  includedPerPeriod: { status: "open", decision: "MDD: plan-included LMC undecided (none today)" },
  topupDiscount: { status: "open", decision: "MDD: per-plan top-up discount undecided" },
} as const;
const annualDeferred: OpenMarker = deferred("annual pricing");

// ---------------------------------------------------------------------------
// The catalogue
// ---------------------------------------------------------------------------

export const PLAN_CATALOGUE: readonly PlanCatalogueEntry[] = [
  {
    slug: "free_worker",
    audience: "worker",
    accessState: "free",
    cta: "use",
    labelKey: "free_worker",
    entitlements: {
      worker_profile: true,
      worker_journal: true,
      worker_basic_skills: true,
      readiness_checklist_countries: 1,
      vacancy_translations: false, // quantities NOT set by the owner yet
    },
    commercial: {
      price: free,
      currency: free,
      interval: free,
      taxBasis: free,
      annual: annualDeferred,
      dbSlug: null,
      stripeSlot: null,
      lmc: lmcOpen,
    },
  },
  {
    // DEFERRED (owner 2026-09-05): PERSON stays free; nothing a person can buy
    // at launch. Kept only so historical rows / admin grants keep resolving.
    slug: "worker_plus",
    audience: "worker",
    accessState: "payment_not_enabled",
    cta: "contact",
    labelKey: "worker_plus",
    launch: "deferred",
    entitlements: {
      worker_profile: true,
      worker_journal: true,
      worker_basic_skills: true,
      expanded_cv: true,
      readiness_checklist_countries: 10,
      document_expiry_reminders: true,
      vacancy_translations: false, // quantities NOT set by the owner yet
      priority_visibility: false, // later - never claimed active now
    },
    commercial: {
      price: deferred("worker plan not sold at launch"),
      currency: deferred("worker plan not sold at launch"),
      interval: deferred("worker plan not sold at launch"),
      taxBasis: deferred("worker plan not sold at launch"),
      annual: annualDeferred,
      dbSlug: null,
      stripeSlot: "worker_plus",
      lmc: lmcOpen,
    },
  },
  {
    // ORGANIZATION FREE: every organization capability at the scale of ONE
    // concurrent active position / open workforce need, whatever the
    // organization's role (capability-based, never a role tunnel).
    slug: CATALOGUE_FREE_ORGANIZATION_KEY,
    audience: "company",
    accessState: "free",
    cta: "use",
    labelKey: "free_organization",
    entitlements: {
      company_create_needs: 1,
      vacancy_translations: false, // quantities NOT set by the owner yet
      candidate_readiness_summaries: true,
      booking_requests: true,
      communication: true,
      team_matching: true,
      // Agency tools with no client limit (owner decision 2026-12-09).
      agency_multi_company: true,
      worker_pool: true,
      doc_readiness_tracking: true,
      booking_pipeline: true,
      // FREE gets NO new limit on users, people or projects (paid-tiers
      // proposal §1): included, unmetered — exactly what it can do today.
      organization_users: true,
      organization_people: true,
      organization_projects: true,
      // No plan figure: the existing fair-use cap applies (the proposal's
      // "1 GB for new organizations" waits for the owner's cut-off date).
      organization_storage_gb: true,
    },
    commercial: {
      price: { source: "db", dbSlug: "free", column: "price_eur_monthly" },
      currency: free,
      interval: free,
      taxBasis: free,
      annual: annualDeferred,
      dbSlug: "free",
      stripeSlot: null,
      lmc: lmcOpen,
    },
  },
  {
    // ORGANIZATION (the ONE paid organization plan): NO fixed limit on
    // concurrent active positions (owner decision 2026-10-06 - the former
    // ten-position ceiling is removed and replaced by no other commercial
    // cap). `company_create_needs: true` is the plan boundary only (the
    // feature is included); there is deliberately no numeric ceiling. Abuse and
    // security protections (request rate limits, intake throttles) are separate
    // from the entitlement and are never presented as one. The monthly figure is referenced from the
    // DB (`plans.business`), never copied; the live Stripe price is
    // EXTERNAL_CONFIGURATION_NOT_VERIFIED and is never inferred from the DB.
    slug: CATALOGUE_ORGANIZATION_KEY,
    audience: "company",
    accessState: "payment_not_enabled",
    cta: "request_pilot_access",
    labelKey: "company_pilot",
    launch: "sellable",
    entitlements: {
      company_create_needs: true, // included, NO numeric ceiling (owner 2026-10-06)
      vacancy_translations: false, // quantities NOT set by the owner yet
      candidate_readiness_summaries: true,
      booking_requests: true,
      communication: true,
      team_matching: true,
      agency_multi_company: true, // no client limit (owner decision 2026-12-09)
      worker_pool: true,
      doc_readiness_tracking: true,
      booking_pipeline: true,
      // START caps (paid-tiers proposal §1/§2/§4.2 build item 1). THE figures:
      // ./plan-caps-ladder.ts reads them from here.
      organization_users: 5,
      organization_people: 50,
      organization_projects: 10,
      organization_storage_gb: 5, // proposal §1 "File storage" (OI-191)
    },
    commercial: {
      price: { source: "db", dbSlug: "business", column: "price_eur_monthly" },
      currency: { status: "decided", value: "EUR", provenance: GATE },
      interval: { status: "decided", value: "month", provenance: GATE },
      // Re-confirmed 2026-10-23 and 2026-11-30 (owner decision 4: B2B prices
      // excluding VAT; Stripe Tax per the accountant's model, switch OFF until
      // confirmed). Until the seller's registration is in Stripe, 0 VAT is
      // computed and no tax statement is shown to customers.
      taxBasis: { status: "decided", value: "exclusive", provenance: `${GATE}; Stripe Tax adds VAT once the seller registration is in Stripe (owner decision 2026-10-23)` },
      annual: annualDeferred,
      dbSlug: "business",
      stripeSlot: "company_pilot",
      lmc: lmcOpen,
    },
  },
  {
    // BUSINESS (paid-tiers proposal 2026-11-23 §1/§2, approved #3752; owner
    // directive 2026-12-08). Everything START includes, at a larger size. The
    // monthly figure lives ONLY in `public.plans` row `org_business`
    // (migration 20261209090000_plans_business_premium_v1); the Stripe price is
    // the env slot `company_business` (lib/billing/prices.ts). Orderable only
    // when that slot is set AND the row is active (lib/billing/plan-change-core.ts
    // isPlanOrderable): deny by default.
    slug: CATALOGUE_BUSINESS_KEY,
    audience: "company",
    accessState: "payment_not_enabled",
    cta: "request_pilot_access",
    labelKey: "company_business",
    launch: "sellable",
    entitlements: {
      company_create_needs: true,
      vacancy_translations: false, // quantities NOT set by the owner yet
      candidate_readiness_summaries: true,
      booking_requests: true,
      communication: true,
      team_matching: true,
      agency_multi_company: true,
      worker_pool: true,
      doc_readiness_tracking: true,
      booking_pipeline: true,
      // BUSINESS caps (proposal §1 users / people / projects rows).
      organization_users: 25,
      organization_people: 500,
      organization_projects: 100,
      organization_storage_gb: 50, // proposal §1 "File storage" (OI-191)
    },
    commercial: {
      price: { source: "db", dbSlug: "org_business", column: "price_eur_monthly" },
      currency: { status: "decided", value: "EUR", provenance: TIERS },
      interval: { status: "decided", value: "month", provenance: TIERS },
      taxBasis: { status: "decided", value: "exclusive", provenance: `${TIERS}; same tax basis as START (owner decision 2026-10-23)` },
      annual: annualDeferred,
      dbSlug: "org_business",
      stripeSlot: CATALOGUE_BUSINESS_KEY,
      lmc: lmcOpen,
    },
  },
  {
    // PREMIUM (paid-tiers proposal 2026-11-23 §1/§2, approved #3752; owner
    // directive 2026-12-08). Everything BUSINESS includes, at the largest
    // size. Figure in `public.plans` row `org_premium`; Stripe slot
    // `company_premium`. Same deny-by-default rule as BUSINESS.
    slug: CATALOGUE_PREMIUM_KEY,
    audience: "company",
    accessState: "payment_not_enabled",
    cta: "request_pilot_access",
    labelKey: "company_premium",
    launch: "sellable",
    entitlements: {
      company_create_needs: true,
      vacancy_translations: false, // quantities NOT set by the owner yet
      candidate_readiness_summaries: true,
      booking_requests: true,
      communication: true,
      team_matching: true,
      agency_multi_company: true,
      worker_pool: true,
      doc_readiness_tracking: true,
      booking_pipeline: true,
      // PREMIUM caps (proposal §1 users / people / projects rows).
      organization_users: 100,
      organization_people: 2000,
      organization_projects: 1000,
      organization_storage_gb: 150, // proposal §1/§2 "150 GB of files" (OI-191)
    },
    commercial: {
      price: { source: "db", dbSlug: "org_premium", column: "price_eur_monthly" },
      currency: { status: "decided", value: "EUR", provenance: TIERS },
      interval: { status: "decided", value: "month", provenance: TIERS },
      taxBasis: { status: "decided", value: "exclusive", provenance: `${TIERS}; same tax basis as START (owner decision 2026-10-23)` },
      annual: annualDeferred,
      dbSlug: "org_premium",
      stripeSlot: CATALOGUE_PREMIUM_KEY,
      lmc: lmcOpen,
    },
  },
  {
    // DEFERRED (owner 2026-09-05): agency-specific tiers are not sold at
    // launch; a workforce provider subscribes to the same ORGANIZATION plan.
    // Kept only so historical rows / admin grants keep resolving.
    slug: "agency_pilot",
    audience: "agency",
    accessState: "payment_not_enabled",
    cta: "contact",
    labelKey: "agency_pilot",
    launch: "deferred",
    entitlements: {
      agency_multi_company: true,
      worker_pool: true,
      doc_readiness_tracking: true,
      booking_pipeline: true,
      company_create_needs: 25,
      vacancy_translations: false, // quantities NOT set by the owner yet
      candidate_readiness_summaries: true,
      booking_requests: true,
      communication: true,
      // Deferred, never sold: historical rows keep what they can do today.
      organization_users: true,
      organization_people: true,
      organization_projects: true,
    },
    commercial: {
      price: deferred("agency tiers not sold at launch"),
      currency: deferred("agency tiers not sold at launch"),
      interval: deferred("agency tiers not sold at launch"),
      taxBasis: deferred("agency tiers not sold at launch"),
      annual: annualDeferred,
      dbSlug: null, // DB `agency` / `enterprise` are RETIRED rows, not this plan
      stripeSlot: "agency_pilot",
      lmc: lmcOpen,
    },
  },
  {
    slug: "admin_internal",
    audience: "admin",
    accessState: "internal",
    cta: "use",
    labelKey: "admin_internal",
    entitlements: {
      verify_documents: true,
      vacancy_translations: false, // quantities NOT set by the owner yet
      manage_country_rules: true,
      manage_pilots: true,
    },
    commercial: {
      price: internal,
      currency: internal,
      interval: internal,
      taxBasis: internal,
      annual: annualDeferred,
      dbSlug: null,
      stripeSlot: null,
      lmc: lmcOpen,
    },
  },
] as const;

/**
 * DB rows retired as public tiers (applied 2026-09-05). Carried here so the
 * capability record is not lost; they must stay inactive and unpriced.
 */
export const RETIRED_DB_ROWS: readonly RetiredDbRow[] = [
  {
    dbSlug: "agency",
    state: "retired",
    mustBeActive: false,
    mustBePriced: false,
    historicalCapabilities: "managed_workers unlimited, broker_tools, worker_search, priority support",
  },
  {
    dbSlug: "enterprise",
    state: "retired",
    mustBeActive: false,
    mustBePriced: false,
    historicalCapabilities: "projects unlimited, sso, sla, dedicated support",
  },
] as const;

/** Derive the boundary view (exactly the former PRE_PAYMENT_PLANS shape). */
export function toBoundary(entry: PlanCatalogueEntry): PrePaymentPlan {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { commercial: _commercial, ...boundary } = entry;
  return boundary;
}

export function getCatalogueEntry(slug: string): PlanCatalogueEntry | null {
  return PLAN_CATALOGUE.find((p) => p.slug === slug) ?? null;
}

// ---------------------------------------------------------------------------
// PERSON ADD-ONS (OI-197, owner directive 2026-12-09) — foundation only
// ---------------------------------------------------------------------------
//
// Organizations and natural persons buy through ONE payment and entitlement
// mechanism (the same provider, checkout route, webhook, `billing_subscriptions`
// ledger and entitlement resolver). A person's purchase binds to their single
// identity (`profiles.id`), never to the active role, the active workspace or an
// organization, and it survives leaving an organization.
//
// An ADD-ON is a separate product kind next to the plans above:
//   - audience `person`: bought by a person for themself, never by or for an
//     organization; `PlanAudience` (the organization / worker / admin plan
//     audiences) is deliberately NOT widened, so no organization plan path can
//     receive an add-on by accident;
//   - it STACKS on the person's free base and never replaces it: the free base
//     stays free, and an add-on never restricts professional history,
//     competences, journal, evidence, export or Living CV
//     (lib/guards/person-addons-never-gate-history.test.ts);
//   - it follows the person into organization workspaces but never extends the
//     organization's plan (lib/billing/person-addons-core.ts);
//   - consumer terms (B2C): prices are shown WITH VAT, a full refund ends the
//     add-on, the chargeback hold applies (coordinator decisions 2026-12-09).
//
// NOTHING IS SOLD. The list below carries the first set from the person
// add-on catalogue report (2026-12-09), every entry `deferred`: it may not
// reach checkout and the resolver grants nothing for it. An entry turns
// `sellable` only when the B2C terms are published and every `blockedBy` item
// is done (pinned by lib/billing/person-addons-core.test.ts).
//
// PRICES (owner approval 2026-12-09, OI-197): each add-on's price is DECIDED.
// The approved consumer figures (VAT included, B2C) are DISPLAY data in
// lib/commercial/person-addon-prices.ts, referenced here by the marker below,
// so this file stays figure-free. A display figure is never a charge
// instruction: the amount charged is the Stripe price, whose id stays
// env-configured (never inferred from the figure, never invented).
// A test may inject a fixture; production code reads only this list.

/** Who buys a product. `PlanAudience` plus the person buying for themself. */
export type ProductAudience = PlanAudience | "person";

/** What a product is: a subject's plan, or a person's stackable add-on. */
export type ProductKind = "plan" | "addon";

/**
 * A capability an add-on GRANTS on top of the base. Its own namespace
 * (`person_addon.*`), never a `FeatureKey`: an add-on can only add, it can
 * never own (and so never take away) a base or organization feature.
 */
export type PersonAddOnGrant = `person_addon.${string}`;

export interface PersonAddOnProduct {
  readonly slug: string;
  readonly audience: "person";
  readonly kind: "addon";
  /** Only `sellable` add-ons may reach checkout; deferred ones are never offered. */
  readonly launch: "sellable" | "deferred";
  /** i18n key suffix under namespace `addons.<slug>`. */
  readonly labelKey: string;
  /** What the add-on adds. Never a FeatureKey (see PersonAddOnGrant). */
  readonly grants: readonly PersonAddOnGrant[];
  /** Consumer products: the price shown to the buyer includes VAT (B2C). */
  readonly priceDisplay: "vat_inclusive";
  /**
   * How it is paid (OI-197 step 9, lib/billing/purchase-kind-core.ts):
   * "subscription" = recurring Checkout (ends at period end when cancelled);
   * "one_time" = one paid Checkout in payment mode (a full refund ends it).
   * A one-time add-on needs RED step 8 (20261209210000) applied before it may
   * become sellable.
   */
  readonly billing: "subscription" | "one_time";
  /** Decided: the display figure lives in person-addon-prices.ts. `open` while undecided. */
  readonly price: PersonAddOnPrice;
  /** What must exist before the add-on may become `sellable`. Empty = nothing left. */
  readonly blockedBy: readonly PersonAddOnBlocker[];
}

/** Preconditions an add-on can wait on (person add-on catalogue report 2026-12-09). */
export type PersonAddOnBlocker =
  /** Owner approval of the add-on itself and of its price. */
  | "owner_approval"
  /** Lawyer-approved B2C terms with withdrawal handling (architecture §3). */
  | "b2c_terms"
  /** The order box a consumer sees: gross price, seller, withdrawal right and
   *  an "order with obligation to pay" button. Built
   *  (components/app/person-addon-order-box.tsx); it stays closed until the
   *  approved statements exist (CONSUMER_ORDER_TEXTS). Left: those texts and a
   *  walk of a real order in Stripe test mode. */
  | "consumer_order_ui"
  /** An add-on sits on the person's OWN Stripe customer. The billing portal
   *  opens it (/api/billing/portal?subject=profile) for the card and the
   *  account page lists its invoices. Left: a walk in Stripe test mode. */
  | "addon_card_and_invoices_access"
  /** The online withdrawal function (Directive (EU) 2023/2673) and the refund
   *  it triggers. Built (/api/billing/withdraw): always the full amount. Left:
   *  the owner's and the lawyer's confirmation of that refund rule, "Refunds"
   *  and "Invoices" *Write* on the live key, the `refund.failed` event on the
   *  webhook, no second order of the add-on while its withdrawal is open, the
   *  reconciliation reading open withdrawals whatever their age, and a walk in
   *  Stripe test mode. */
  | "consumer_withdrawal_function"
  /** `AI_PROVIDER_MODE=live` with an owner-approved provider (AI is off today). */
  | "ai_runtime_live"
  /** A per-person monthly euro meter over `usage_cost_events.profile_id`. The
   *  meter exists (lib/billing/person-ai-allowance-core.ts); its figures are
   *  OPEN on purpose: a base allowance would be a new limit on a free function,
   *  so none is set. Left: the owner's figure for what AI Plus adds, and the
   *  person's profileId at the metered AI calls. */
  | "per_person_ai_meter"
  /** Owner egress grant for the person's own CV text to the translation provider. */
  | "cv_translation_egress_grant"
  /** A translated rendering of the Living CV next to the original (never
   *  replacing it). The view path exists (lib/person-addons/cv-translation-core.ts);
   *  what remains is the opt-in record and a provider under an egress grant. */
  | "cv_translation_rendering";

/** A decided add-on price: the VAT-inclusive display figure lives in person-addon-prices.ts. */
export interface DecidedPersonAddOnPrice {
  readonly status: "decided";
  readonly source: "person_addon_display_prices";
  readonly vat: "included";
  readonly provenance: string;
}

export type PersonAddOnPrice = DecidedPersonAddOnPrice | OpenMarker;

const OWNER_APPROVED_PRICE: DecidedPersonAddOnPrice = {
  status: "decided",
  source: "person_addon_display_prices",
  vat: "included",
  provenance: "OI-197 owner price approval 2026-12-09 (VAT included)",
};

/** Blockers every consumer add-on shares while person billing is not launched.
 *  `owner_approval` is done: the owner approved the set and its prices 2026-12-09.
 *  VAT registration and OSS are settled the same day and are never a blocker
 *  (docs/billing/SELLER_AND_VAT_2026-12-09.md). */
const CONSUMER_LAUNCH_BLOCKERS: readonly PersonAddOnBlocker[] = [
  "b2c_terms",
  "consumer_order_ui",
  "addon_card_and_invoices_access",
  "consumer_withdrawal_function",
];

/**
 * The person add-ons (OI-197). The RECOMMENDED first set, all `deferred`:
 * nothing is sold, the resolver grants nothing and checkout refuses
 * `addon_deferred`. Each one ADDS optional capacity next to the free base and
 * never owns a base feature: CV import, message translation, journal, Living
 * CV, documents, evidence, verification requests and export stay free and
 * never read the add-on layer (lib/guards/person-addons-never-gate-history.test.ts).
 */
export const PERSON_ADDON_CATALOGUE: readonly PersonAddOnProduct[] = [
  {
    // AI Plus: a larger personal AI allowance for OPTIONAL generative help
    // (application and follow-up drafts, match and market explanations). The
    // free allowance stays; tasks that build or protect the person's own
    // record (CV import / structuring, translation of messages from an
    // employer) are never counted against any personal allowance.
    slug: "person_ai_plus",
    audience: "person",
    kind: "addon",
    launch: "deferred",
    labelKey: "person_ai_plus",
    grants: ["person_addon.ai_allowance_plus"],
    priceDisplay: "vat_inclusive",
    billing: "subscription",
    price: OWNER_APPROVED_PRICE,
    blockedBy: [...CONSUMER_LAUNCH_BLOCKERS, "ai_runtime_live", "per_person_ai_meter"],
  },
  {
    // CV in more languages: a translated RENDERING of the person's own Living
    // CV free text for employers abroad. The original CV, its structured
    // skills and occupations and every export stay free and unchanged; the
    // translation is an extra view next to the original, never a record.
    slug: "person_cv_languages",
    audience: "person",
    kind: "addon",
    launch: "deferred",
    labelKey: "person_cv_languages",
    grants: ["person_addon.cv_translations"],
    priceDisplay: "vat_inclusive",
    billing: "subscription",
    price: OWNER_APPROVED_PRICE,
    blockedBy: [
      ...CONSUMER_LAUNCH_BLOCKERS,
      "ai_runtime_live",
      "per_person_ai_meter",
      "cv_translation_egress_grant",
      "cv_translation_rendering",
    ],
  },
  {
    // The two together: AI Plus + CV in more languages, one subscription.
    slug: "person_ai_cv_bundle",
    audience: "person",
    kind: "addon",
    launch: "deferred",
    labelKey: "person_ai_cv_bundle",
    grants: ["person_addon.ai_allowance_plus", "person_addon.cv_translations"],
    priceDisplay: "vat_inclusive",
    billing: "subscription",
    price: OWNER_APPROVED_PRICE,
    blockedBy: [
      ...CONSUMER_LAUNCH_BLOCKERS,
      "ai_runtime_live",
      "per_person_ai_meter",
      "cv_translation_egress_grant",
      "cv_translation_rendering",
    ],
  },
];

/** The add-on with this slug in `catalogue` (default: the real list; deferred entries included). */
export function getPersonAddOn(
  slug: string,
  catalogue: readonly PersonAddOnProduct[] = PERSON_ADDON_CATALOGUE,
): PersonAddOnProduct | null {
  return catalogue.find((a) => a.slug === slug) ?? null;
}

/** The product kind of a slug: a person add-on, an organization/worker plan, or unknown. */
export function productKindOf(
  slug: string,
  catalogue: readonly PersonAddOnProduct[] = PERSON_ADDON_CATALOGUE,
): ProductKind | null {
  if (getPersonAddOn(slug, catalogue)) return "addon";
  if (getCatalogueEntry(slug)) return "plan";
  return null;
}
