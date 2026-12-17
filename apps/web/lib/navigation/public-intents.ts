/**
 * THE PUBLIC INTENTS — the one list behind the public header's mega-menu
 * (desktop) and its mobile menu (owner P0 2026-11-12, premium navigation).
 * PURE: no React, no IO, so the header, the guards and the e2e walk read ONE
 * list.
 *
 * Six top-level INTENTS — what a visitor came to do — never six kinds of
 * person. Owner window 11 §16 took `Workers · Companies · Agencies` out of the
 * bar because, as identities, they told every visitor which box they were in.
 * An intent is a verb ("looking for work"), and one person may hold several at
 * once (SEP-5 IDENTITY ≠ ROLE): a contractor looks for orders AND for workers.
 *
 * Every href is an EXISTING route under `app/[locale]/`
 * (`lib/guards/public-intents.test.ts` checks each one against the tree on
 * every CI run). Links into the signed-in product carry `account: true`:
 *
 *   · none of them is a role-gated prefix (`lib/auth/role-gated-routes.ts`),
 *     so any signed-in person reaches the page itself — the guard asserts it;
 *   · a signed-out visitor who follows one is sent to login by the middleware
 *     with the destination preserved in `?next=`, and lands on it after
 *     signing in — no second auth path;
 *   · the list is a presentation, never a permission: every page re-checks
 *     its own rights under RLS.
 *
 * Nothing that is not live appears here. A future intent destination is added
 * the day its route works, not before.
 */

import { AGENCY_DOOR_NEXT, INSTITUTION_DOOR_NEXT } from "@/lib/marketing/public-doors";
import { WORKER_PROFILE_DOOR_HREF, WORKER_PROFILE_DOOR_NEXT } from "@/lib/marketing/worker-profile-door";
import { requestDoorHref } from "@/lib/staffing/request-door-link";

/** Sign-up that returns to `next` after the account exists. */
function signUpThen(next: string): string {
  return `/auth/signup?next=${encodeURIComponent(next)}`;
}

export const PUBLIC_INTENT_IDS = [
  "work",
  "workers",
  "services",
  "contractors",
  "partners",
  "agencies",
] as const;
export type PublicIntentId = (typeof PUBLIC_INTENT_IDS)[number];

export type PublicIntentIconKey =
  | "briefcase"
  | "userSearch"
  | "wrench"
  | "fileSignature"
  | "handshake"
  | "building";

export type PublicIntentLink = {
  /** Message key under `siteNav.links`. */
  readonly id: string;
  /** Locale-less internal path. */
  readonly href: string;
  /** True when the page is inside the signed-in product. */
  readonly account: boolean;
  /**
   * An account link's door for a signed-out visitor, when sign-in is the
   * wrong first step for them: the sign-up that returns to `href`. Signed in,
   * the link is `href` itself (owner P0 2026-11-16, N3).
   */
  readonly guestHref?: string;
};

export type PublicIntent = {
  readonly id: PublicIntentId;
  readonly iconKey: PublicIntentIconKey;
  readonly links: readonly PublicIntentLink[];
};

export const PUBLIC_INTENTS: readonly PublicIntent[] = [
  {
    id: "work",
    iconKey: "briefcase",
    links: [
      { id: "jobs", href: "/jobs", account: false },
      { id: "workOpportunities", href: "/work-opportunities", account: false },
      { id: "createCv", href: WORKER_PROFILE_DOOR_NEXT, account: true, guestHref: WORKER_PROFILE_DOOR_HREF },
      { id: "workAbroad", href: "/work-abroad", account: false },
      { id: "forWorkers", href: "/for-workers", account: false },
    ],
  },
  {
    id: "workers",
    iconKey: "userSearch",
    links: [
      // The ONE canonical structured-demand entry (doctrine §17).
      { id: "companyNeed", href: "/company-need", account: false },
      { id: "forCompanies", href: "/for-companies", account: false },
      { id: "labourMarket", href: "/labour-market", account: false },
    ],
  },
  {
    // The PROVIDER's goal. Since V3 (owner decision D1, variant A, 2026-11-13)
    // it also carries the two order-finding areas that used to be the goal
    // "orders": both belong to the same person, the one who offers services.
    id: "services",
    iconKey: "wrench",
    links: [
      { id: "myServices", href: "/dashboard/services", account: true },
      { id: "serviceRequests", href: "/dashboard/service-requests", account: true },
      { id: "marketListings", href: "/dashboard/listings", account: true },
      { id: "commercial", href: "/dashboard/commercial", account: true },
    ],
  },
  {
    // The BUYER's goal (D1, variant A): someone who needs a service or a
    // contractor. Public personal services reuse the existing offering loop;
    // both structured enquiry doors remain reachable.
    id: "contractors",
    iconKey: "fileSignature",
    links: [
      { id: "findServices", href: "/services", account: false },
      { id: "b2bEnquiry", href: requestDoorHref("b2b"), account: false },
      { id: "projectEnquiry", href: requestDoorHref("project"), account: false },
    ],
  },
  {
    id: "partners",
    iconKey: "handshake",
    links: [
      // Signed out, the first step is an account: sign-up that returns here
      // (its page offers sign-in, keeping `next`, to people who have one).
      // A first-time visitor was sent to sign-in (walk 2026-12-13).
      { id: "network", href: "/dashboard/network", account: true, guestHref: signUpThen("/dashboard/network") },
      // The partner enquiry door — the same destination the landing's
      // PARTNER_DOOR uses (a commercial relationship with the company behind
      // the product, not a workspace).
      { id: "partnerWithUs", href: requestDoorHref("partner"), account: false },
      // THE EDUCATION INSTITUTION'S DOOR (owner 2026-11-19, UX gap I-6): the
      // landing had no way in for a school or training provider. Inside this
      // goal, not a seventh one: the organisation setup with the
      // training_provider capability, through sign-up when signed out.
      {
        id: "setUpInstitution",
        href: INSTITUTION_DOOR_NEXT,
        account: true,
        guestHref: signUpThen(INSTITUTION_DOOR_NEXT),
      },
    ],
  },
  {
    id: "agencies",
    iconKey: "building",
    links: [
      { id: "forAgencies", href: "/for-agencies", account: false },
      // Derived from the onboarding router, never retyped: the ONE canonical
      // organisation setup with the staffing-agency type preselected.
      // Signed out: sign-up first, then this setup (walk 2026-12-13).
      { id: "setUpAgency", href: AGENCY_DOOR_NEXT, account: true, guestHref: signUpThen(AGENCY_DOOR_NEXT) },
    ],
  },
];

/**
 * "Ask the assistant" — the signed-in conversation home (`/dashboard` IS the
 * chat). Spelled here, not imported from `lib/config/navigation`, because that
 * module's import graph reaches the dashboard's client components and the
 * public shell ships only a small message pick
 * (`lib/guards/client-messages-allowlist.test.ts`). The intent guard asserts
 * it equals `CANONICAL_HOME`, so the two cannot drift.
 */
export const ASSISTANT_HREF = "/dashboard";

/**
 * The same entry for a signed-out visitor (owner P0 2026-11-15, F8): the
 * landing's question box (`#find`), which needs no account. A sentence typed
 * there rides through sign-up into the conversation as `?say=`. Without this
 * the desktop entry dropped a visitor on the sign-in page with no word of why.
 */
export const ASSISTANT_GUEST_HREF = "/#find";

/**
 * Goal ids that no longer exist, and the goal that now holds what they held.
 * A link someone saved to `#goal=orders` opens "Offer services", where the
 * order-finding areas moved — never nothing.
 */
export const GOAL_ID_ALIASES: Readonly<Record<string, PublicIntentId>> = { orders: "services" };

/** The current id for a goal id that may be an old one. */
export function canonicalGoalId(id: string | null): string | null {
  return id === null ? null : (GOAL_ID_ALIASES[id] ?? id);
}

/**
 * THE ADDRESS OF A GOAL — a fragment of the page the navigator is on
 * (`#goal=work`), never a page of its own. A fragment keeps everything a URL
 * state needs (browser Back closes the panel, a shared link opens it, the
 * landing stays one static page) without adding a new public screen, which
 * the product constitution (A-09) reserves for an owner decision.
 */
export function publicNavigationHref(section: string): string {
  return "/navigation/" + encodeURIComponent(section);
}

export const GOAL_FRAGMENT_PREFIX = "#goal=";

export function goalHref(id: PublicIntentId | typeof MORE_GOAL_ID): string {
  return `${GOAL_FRAGMENT_PREFIX}${id}`;
}

/** `#goal=work` → `work`; anything else → null. */
export function goalFromFragment(hash: string): PublicIntentId | null {
  if (!hash.startsWith(GOAL_FRAGMENT_PREFIX)) return null;
  const id = canonicalGoalId(hash.slice(GOAL_FRAGMENT_PREFIX.length)) ?? "";
  return isPublicIntentId(id) ? id : null;
}

/**
 * The one extra card a goal navigator may carry after its goals: "More" — the
 * remaining areas that belong to no goal (signed-in: work in numbers, profile,
 * gallery …), mirroring the header bar's "More". Its fragment is `#goal=more`.
 */
export const MORE_GOAL_ID = "more";

/** `#goal=<id>` → `<id>` as written; anything else → null. The navigator
 *  itself decides whether it has a card with that id. */
export function goalIdFromFragment(hash: string): string | null {
  if (!hash.startsWith(GOAL_FRAGMENT_PREFIX)) return null;
  const id = hash.slice(GOAL_FRAGMENT_PREFIX.length);
  return /^[a-z][a-z0-9_-]{0,40}$/.test(id) ? id : null;
}

export function isPublicIntentId(value: string): value is PublicIntentId {
  return (PUBLIC_INTENT_IDS as readonly string[]).includes(value);
}

/** The first link of an intent is its primary destination. */
export function primaryHref(intent: PublicIntent): string {
  return intent.links[0].href;
}
