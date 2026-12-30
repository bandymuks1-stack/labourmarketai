import type { AbstractIntlMessages } from "next-intl";

/**
 * Client message allowlists (Performance Reality Audit v1 + v2).
 *
 * v1: the root layout previously let NextIntlClientProvider inherit the FULL
 * runtime message tree (~440 KB minified per locale), serializing every
 * namespace — including server-only ones (legal, projectOps, scouting, …) —
 * into the RSC flight payload of EVERY page. Only client components
 * (`useTranslations`) actually need messages on the client; server
 * components read via `getTranslations` and never touch this tree.
 * CLIENT_MESSAGE_ROOTS below is the union of:
 *  - every top-level root of a LITERAL `useTranslations("…")` call inside a
 *    "use client" file, and
 *  - the roots reached through DYNAMIC keys: the dashboard module registry
 *    (`labelKey`/`descriptionKey`), the nav tab labels, skill-group labels
 *    and the demand draft-form namespaces.
 *
 * v2 (route-group subsetting): one union list still made every route pay
 * for the heaviest surface — a marketing visitor's client components reach
 * ~4 KB of messages, yet the landing document carried the full ~300 KB
 * union pick. Nested NextIntlClientProvider REPLACES `messages` for its
 * subtree (use-intl context merge: `messages === undefined ?
 * prevContext?.messages : messages`), so each route group now ships exactly
 * the roots its own client components can reach:
 *
 *  - root [locale] layout    → BASE_CLIENT_MESSAGE_ROOTS (error boundary)
 *  - (marketing) layout      → MARKETING_CLIENT_MESSAGE_ROOTS
 *  - auth + onboarding       → AUTH_CLIENT_MESSAGE_ROOTS
 *  - dashboard + design      → CLIENT_MESSAGE_ROOTS (full union pick)
 *  - invite proof prompt   → network.incoming.verify only
 *  - cv, [...rest]           → none beyond BASE (guard-enforced: zero
 *                              client-reachable namespaces)
 *
 * `lib/guards/client-messages-allowlist.test.ts` re-derives EVERY list from
 * source on each CI run (per-group import-graph walk) — a client namespace
 * that becomes reachable from a group without being in that group's list
 * fails the guard instead of silently rendering raw keys.
 */
export const CLIENT_MESSAGE_ROOTS = [
  "absences",
  "assets",
  "commercial",
  "quality",
  "activityCentre",
  "admin",
  "adminPilots",
  "agencyPool",
  "assist",
  "auth",
  "bookings",
  "businessProfile",
  "capabilityProfile",
  // W8: the `candidates` result renders the ONE derived pipeline stage (P4).
  // Reaching for the existing `candidatePipeline.stage.*` lexicon rather than
  // adding a second set of stage labels under `conversation.*` — seven strings
  // that would then have to agree with these forever.
  "candidatePipeline",
  // W6 slice 1: the ONE canonical evidence-tier lexicon (legend + qualifier).
  "evidenceTier",
  // W6 slice 3B: the experience domain (submit/response/dispute client forms).
  "experience",
  "commandFinder",
  "common",
  "communication",
  "company",
  "companyNeed",
  "companyOps",
  "companySwitcher",
  "conversation",
  "cv",
  "cvExport",
  "cvImport",
  "cvSections",
  "demandLocationCapture",
  "documents",
  "draft",
  "errorBoundary",
  /** Organization evidence import (2026-09-07): the import workspace's forms
   *  and the subject-side "what organizations have recorded about me" card are
   *  both client components reading `evidenceImport.*`. */
  "evidenceImport",
  "features",
  "finance",
  "followUp",
  "handoverPassport",
  "helpRequests",
  "intelligence",
  "journal",
  "journalSkillLinks",
  "labourMarket",
  /** Landing rebuild 2026-07-29: `landing.loop` / `landing.moment` are read
   *  by client components on the public landing. */
  "landing",
  "languageFeedback",
  "live",
  "map",
  /** The ONE lifecycle contract's words (lib/market-lifecycle): the same
   *  actions, states and visibility lines on every own need / offer row. */
  "marketLifecycle",
  "marketMap",
  "marketMapBase",
  "marketPulse",
  "marketRecognition",
  "marketplace",
  "marketplaceListings",
  // Goods purchase requests (2026-10-23): the request form and the purchase
  // cards are interactive client components.
  "listingPurchases",
  "messaging",
  // Organization work-area labels (16 short strings): the one header names an
  // organization's core areas for the person who runs it (owner P0-2,
  // 2026-11-03; `getOrganizationHeaderNav`).
  "companyModel",
  // The education institution's learning area in the same header names
  // itself with its organization door's label (`organizationDoors.education`,
  // UX_GAPS 2026-11-18 I-1).
  "organizationDoors",
  "needStructuring",
  "network",
  // The organization capability question ("What does your organization do?").
  // Client-reachable because the card is interactive; the labels are the only
  // thing the reader ever sees — the stored slug never leaves the server.
  "organizationCapabilities",
  // Roster ingestion panel on /dashboard/company (people-import-panel).
  "peopleImport",
  // The plan-cap refusal (FN-7.15: users, people, projects) rendered inside
  // client forms (components/app/plan-cap-refusal.tsx).
  "planCaps",
  // The work behind an organization's record (HistoryContextBlock). It renders
  // inside client sections (the profile's organization history), so its words
  // must reach the browser or the person reads raw keys.
  "historyContext",
  "opportunities",
  "playercards",
  "productivityUnits",
  "professions",
  "profileAvatar",
  "projectEconomics",
  // P4 — the Field on the operations page (client scene, list equivalent,
  // context panel). Small namespace; the projectOps labels it also needs
  // travel as props from the page, exactly as the operations board does.
  "projectField",
  "projectStages",
  // The project's team by stage (components/app/projects/team-view).
  "projectTeamView",
  "projects",
  "relationshipTypes",
  "reports",
  "roleDashboards",
  /** R-9 (2026-09-19): the roster-link end control (worker "leave" on the
   *  profile, owner "remove" on the people page) is a client form. */
  "rosterLinkEnd",
  "salesIntake",
  "shared",
  "skillGroups",
  "skillNames",
  "skills",
  "structuredDemand",
  "structuring",
  "tasks",
  "teamAssignment",
  "teamBrigades",
  "teamDemandOffer",
  "teamEnquiries",
  "waitlist",
  "waze",
  "workEntryReview",
  "workforcePlanning",
  /** Work-hour quick entry — the site operator's daily surface. */
  "workHours",
  /** The one workspace: Context Panel copy (W3). */
  "workspace",
] as const;

/** Shipped by the root [locale] layout. The root error boundary
 *  (`app/[locale]/error.tsx`) renders INSIDE the root layout but OUTSIDE
 *  every route-group provider, and `useTranslations` throws without a
 *  provider in scope — so `errorBoundary` must stay at the root. (~0.1 KB) */
export const BASE_CLIENT_MESSAGE_ROOTS = ["errorBoundary"] as const;

/** Only the invitation proof prompt needs client translations here.
 * Keep the rest of the Network catalog on the server. */
export function pickInvitationProofMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  const network = messages.network;
  const incoming = network && typeof network === "object" ? network.incoming : undefined;
  const verify = incoming && typeof incoming === "object" ? incoming.verify : undefined;
  if (!verify || typeof verify !== "object") {
    throw new Error("Missing invitation proof translations");
  }
  return { network: { incoming: { verify } } };
}

/** Public navigation passes its category labels from the server. Shared controls read common. */
export const NAVIGATION_CLIENT_MESSAGE_ROOTS = ["common"] as const;

/** Shipped by `app/[locale]/(marketing)/layout.tsx` — public site chrome
 *  (locale switcher, funnel beacon) + the public demo widgets (draft board,
 *  live map, player cards, market pulse) + the waitlist form. (~4 KB) */
export const MARKETING_CLIENT_MESSAGE_ROOTS = [
  "commandFinder", // Shared, opt-in on-device dictation on the jobs search form.
  "common",
  "company",
  "draft",
  /** Landing rebuild 2026-07-29: the hero core-loop sample
   *  (`landing.loop`) + the market-moment map fragment are client
   *  components reading `landing.*`. */
  "landing",
  "live",
  "map",
  "marketPulse",
  "playercards",
  "shared",
  "waitlist",
] as const;

/** Shipped by `app/[locale]/auth/layout.tsx` and
 *  `app/[locale]/onboarding/layout.tsx`. `common` joined with the V8 W4-B
 *  locale switcher on the auth/onboarding chrome (~1 KB — the switcher's
 *  aria labels); `professions` joined with the onboarding work-type step —
 *  49 short labels, the registry the select offers (~1.5 KB). (~31 KB) */
export const AUTH_CLIENT_MESSAGE_ROOTS = [
  "auth",
  "common",
  "professions",
] as const;

/**
 * THE LANDING's own pick (owner priority 2026-11-12: a lighter first screen).
 * The landing mounted the whole marketing pick — ten namespaces, about 24 kB
 * of text inlined into the document and parsed before hydration — while its
 * client components read two things: `common` (the language switcher) and
 * `landing.entry` (the sentence field). Everything else on the page is
 * rendered on the server and needs no client copy.
 * `lib/guards/client-messages-allowlist.test.ts` re-derives the roots from the
 * landing's import graph; `LANDING_CLIENT_LANDING_KEYS` narrows inside
 * `landing`, and the guard checks every `landing.*` namespace a client
 * component of that tree names against it.
 */
export const LANDING_CLIENT_MESSAGE_ROOTS = ["common", "landing"] as const;
export const LANDING_CLIENT_LANDING_KEYS = ["entry"] as const;

export function pickLandingMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  const out = pickMessages(messages, LANDING_CLIENT_MESSAGE_ROOTS) as Record<string, unknown>;
  const landing = out.landing;
  if (landing && typeof landing === "object") {
    const keep: ReadonlySet<string> = new Set(LANDING_CLIENT_LANDING_KEYS);
    out.landing = Object.fromEntries(
      Object.entries(landing as Record<string, unknown>).filter(([k]) => keep.has(k)),
    );
  }
  return out as AbstractIntlMessages;
}

/** Pure pick of top-level roots — no key is rewritten, so every resolved
 *  translation is byte-identical to the full-tree behaviour. */
export function pickMessages(
  messages: AbstractIntlMessages,
  roots: readonly string[],
): AbstractIntlMessages {
  const set: ReadonlySet<string> = new Set(roots);
  const out: Record<string, unknown> = {};
  for (const [root, value] of Object.entries(messages)) {
    if (set.has(root)) out[root] = value;
  }
  return out as AbstractIntlMessages;
}

/** The full union pick — the dashboard shell and the /design dev gallery
 *  (the only trees that can reach dynamic whole-tree `useTranslations()`
 *  consumers such as the bottom nav and the module grid). */
export function pickClientMessages(
  messages: AbstractIntlMessages,
): AbstractIntlMessages {
  return pickMessages(messages, CLIENT_MESSAGE_ROOTS);
}
