// SCOPED OWNER WAIVERS — the only way an axiom violation may pass the gate.
//
// Owner ruling, 2026-07-29. The problem it solves, in the owner's words: a
// transitional exception that always returns `exit 1` is not a waiver, it is a
// permanent blocker. But a blanket exception would delete the axiom. So the
// gate now accepts exactly one thing — a waiver record that names WHAT is
// excused, for WHICH pull request, on WHICH file, WHY, until WHEN, and WHAT
// removes it.
//
// ── WHAT THIS IS NOT ───────────────────────────────────────────────────────
// It does not amend A-01. It does not delete the `not_reflected_on_map`
// finding: the violation is still detected, still printed, and still named in
// the architecture diff. What changes is only the EXIT CODE for a violation the
// owner has already reviewed and bounded.
//
// ── WHY IT CANNOT LEAK ─────────────────────────────────────────────────────
// Five independent constraints must ALL hold, or the waiver does nothing:
//   1. the finding's CODE is listed;
//   2. the finding's AXIOM is listed;
//   3. the finding's FILE is listed;
//   4. the pull request is listed (a different PR — W5, or anything new —
//      matches nothing, so it can never inherit the exception);
//   5. today is inside the waiver's CURRENT TERM (see "VALIDITY" below).
// And one more, which is what makes "any extra diff re-triggers review" real:
//   6. the run's findings must be a SUBSET of `expectedFindings`. One new
//      violation anywhere — even on a waived file — and the gate blocks again.
//
// ── WHY THE BINDING KEY IS THE PR NUMBER ───────────────────────────────────
// The ruling allows "specific PRs OR their exact head SHAs". Head-SHA pinning
// is self-defeating here: the waiver has to live IN the branch whose CI must
// honour it, so writing the SHA down changes the SHA. `approvedHeadShas` is
// therefore recorded for audit and enforced only when a run supplies a SHA to
// check (`PR_HEAD_SHA`), while the PR number is the always-on binding.
//
// ── NO SELF-GRANT (owner order 2026-12-05, §1.14 P11) ──────────────────────
// Since 2026-12-05 a waiver may no longer ride in the PR it waives: a listed PR
// that also changes this file is rejected ("self-granted"). The record lands
// on the base branch first, in its own PR that carries the owner gate (this
// file is a protected mechanism), and the waived PR then picks it up from the
// base. Agents never write a waiver for their own PR.
//
// ── BASE-BRANCH WAIVERS ONLY (owner order 2026-12-05, §1.14 P11) ───────────
// The gate honours a waiver only if the SAME record already exists on the
// pull request's BASE commit (`waiversOnBase`, the gate reads this file at the
// base). A waiver the PR adds, or a record it edits, is ignored for that PR on
// every branch of `decideWaiver` — including the unrelated-PR branch, where a
// freshly added record naming another PR could otherwise excuse a finding on
// a surface this PR never touched.
//
// ── VALIDITY (owner P0 2026-10-22, supersedes per-record calendar dates) ───
// A waiver is an internal owner decision. It is valid for 12 months from
// `approvedAt` and renews automatically, term after term, through the ONE
// central rule `rollingInternalExpiryIso` in
// `apps/web/lib/authority/internal-authority-validity.mjs`. Renewal extends
// TIME only: never the PR list, the files, the codes, the axioms or the
// expected-finding set. A waiver ends by REVOCATION (the owner removes the
// record) or by RESOLUTION (`resolvedBy` ships and the findings disappear).
// Only a term the OWNER set for that specific record (`ownerSetExpiresAt`,
// inclusive ISO date) still expires by the calendar.
//
// THIS FILE IS THE SINGLE IMPLEMENTATION: the gate imports it, and the vitest
// guard imports the same module. There is no second copy of the rules.

/**
 * The active waivers.
 *
 * The list was EMPTY from W6 (the `w3-w4-context-panel-not-on-map` record was
 * removed the moment the workspace map shipped and `reflectedOnMap` became a
 * real yes — exactly the self-expiry the owner demanded) until the record
 * below, which is a NEW owner ruling and not a leftover.
 */
import { rollingInternalExpiryIso } from "../../apps/web/lib/authority/internal-authority-validity.mjs";

export const SCOPED_OWNER_WAIVERS = [
  /**
   * PUBLIC ACQUISITION ROUTE — `/create-cv`.
   *
   * OWNER RULING, PUBLIC BETA TRAIN V3 §2.1 (2026-08-10), verbatim:
   *   "YES — labourmarket.ai SHOULD have a dedicated public FREE CV creation /
   *    acquisition surface. The public CV builder is intentional. Do NOT fold
   *    it invisibly into /worker-intake merely to avoid adding a page."
   *   "If the Product Constitution requires an explicit scoped owner waiver for
   *    #1119, this command supplies the PRODUCT DECISION: APPROVED: dedicated
   *    public /create-cv route."
   *
   * WHAT IS ACTUALLY BEING EXCUSED. Not the axiom — the CATEGORY ERROR. A-01's
   * five World-State questions describe a surface inside the AUTHENTICATED
   * workspace. An anonymous visitor arriving from a search result or an advert
   * has no World State, no avatar, no map and no assistant, so all five answers
   * are honestly "no", and `worldStateCanControlIt` is "no" for the same
   * reason. The declaration in `surface-registry.ts` records them as "no"
   * rather than rewriting them to green — A-06 forbids the lie more strongly
   * than A-01 forbids the page.
   *
   * WHY THIS IS BOUNDED AND NOT A HOLE. The gate's own six constraints all
   * bind: the six codes, the axiom A-01, the file `/create-cv`, PR #1119, the
   * expiry, and the subset rule. A seventh finding anywhere — including on
   * `/create-cv` itself — un-waives the whole run. No other route, PR or axiom
   * inherits anything, which is exactly what the owner meant by "Do not
   * interpret this as permission to waive unrelated landing/page rules."
   *
   * WHAT REMOVES IT (`resolvedBy`). The gate does not model a pre-auth public
   * acquisition route as a distinct kind, so it judges one by workspace rules.
   * The 118 grandfathered BASELINE screens — `/`, `/for-workers`,
   * `/for-companies`, `/pricing` — fail the same five questions and escape only
   * by being older, not by being compliant. Teaching the gate that category is
   * a CONSTITUTION CHANGE and therefore an owner decision; this train had
   * authority over the product surface, not over the constitution, so it took
   * the bounded waiver and left the amendment to the owner.
   *
   * KNOWN PROPERTY THE OWNER SHOULD SEE. `decideWaiver` tests the expiry
   * BEFORE the unrelated-PR escape, so an expired waiver blocks EVERY pull
   * request in the repository (rule 6c re-validates the whole registry). Since
   * the owner's 12-month internal validity rule (P0 2026-10-22) the term rolls
   * automatically, so only an OWNER-SET `ownerSetExpiresAt` can now trigger
   * that repo-wide block; the former agent-chosen `expiresAt: "2026-12-31"`
   * was replaced by `approvedAt` + the rolling term.
   */
  {
    id: "public-acquisition-route-create-cv",
    axioms: ["A-01"],
    scope: "The public free-CV acquisition route /create-cv (PUBLIC BETA TRAIN V3 §2.1)",
    /**
     * #1119 CREATED the route under the ruling above. #1123 changes its CTA
     * markup and nothing else, so the owner extended the same ruling to it —
     * OWNER APPROVAL, PUBLIC BETA TRAIN V5_1 §1 (2026-08-11), verbatim:
     *   "OWNER APPROVES extending the existing /create-cv
     *    product-constitution waiver to PR #1123."
     *   "This approval is specifically for #1123. It is NOT a general
     *    authority to self-approve future waivers."
     *
     * The four conditions the owner attached were checked before this line was
     * written, by RUNNING the gate at head `bd5ab221` rather than reasoning
     * about it:
     *   * "0 new product surface(s) in this diff" — the gate's own words;
     *   * the diff adds exactly ONE file, a Playwright spec — no route, no
     *     page, no surface-registry entry;
     *   * the six findings are byte-identical to `expectedFindings` below,
     *     same codes, same `/create-cv`, same axiom A-01 — the subset rule is
     *     satisfied with nothing left over;
     *   * PR head unchanged from the one the owner reviewed.
     *
     * WHAT #1123 ACTUALLY DOES to this route: a <button> nested inside the
     * anchor is removed, and the anchor itself carries the CTA grammar. The
     * route's existence, purpose and copy are untouched, which is why the
     * ruling that approved the route still covers it.
     *
     * Nothing is loosened. The six codes, axiom A-01, the file list, the
     * expiry and the subset rule all still bind; a seventh finding anywhere
     * still un-waives the whole run; and no other PR, route or axiom inherits
     * anything from this line.
     *
     * ── #1131 (2026-08-12) ──────────────────────────────────────────────────
     * OWNER APPROVAL, PUBLIC BETA TRAIN V6_4 §1 "OWNER APPROVAL B", verbatim:
     *   "The owner explicitly authorizes adding PR 1131 to
     *    public-acquisition-route-create-cv ... pullRequests list."
     *   "This approval is ONLY for the six already-known /create-cv A-01
     *    findings described in the V6.3 report."
     * and, equally binding, what it is NOT: not permission for future waivers,
     * not for unrelated product-gate findings, not to weaken the product
     * constitution, not to expand the waiver scope, not to change the expected
     * findings. None of those were touched.
     *
     * The owner's pre-conditions were checked by RUNNING the gate, not by
     * reasoning about it — the CI run on head `7809272d` is the evidence:
     *   * "product-gate: 0 new product surface(s) in this diff" — its own words;
     *   * exactly SIX findings, all `/create-cv`, all axiom A-01, byte-identical
     *     to `expectedFindings` below — the subset rule satisfied with nothing
     *     left over, and no unrelated finding anywhere in the run;
     *   * the sole rejection was `pr-not-covered`, i.e. the waiver was working
     *     correctly and simply did not list this PR;
     *   * PR head unchanged from the one the owner approved (`7809272d`);
     *   * `expiresAt` unchanged.
     *
     * WHAT #1131 ACTUALLY DOES to this route: two CTA hrefs gain
     * `?next=/dashboard/profile` (from one named constant), so a visitor who
     * came to build a free CV is no longer dropped on the generic dashboard
     * after signup. The route's existence, purpose and copy are untouched —
     * the same class of change as #1123, which is why the ruling that approved
     * the route still covers it.
     */
    pullRequests: [1119, 1123, 1131],
    // Deliberately empty: the waiver must live IN the branch whose CI honours
    // it, so writing the head SHA down changes the head SHA. The PR number is
    // the binding key; see the module header.
    approvedHeadShas: [],
    // After the squash-merge the gate re-validates the whole registry on
    // `main`, so the post-merge branch run must be covered too.
    postMergeBranches: ["main"],
    // TWO entries, and both are load-bearing — this is the subtle one.
    //
    //  • "/create-cv" is the finding's `what` (a ROUTE id), and `decideWaiver`
    //    requires `files.includes(finding.what)`.
    //  • the page PATH is what `touchesWaivedFile` compares against the real
    //    diff. Without it, no changed file would ever end with "/create-cv",
    //    every unlisted PR would look "unrelated", and the "nothing new can
    //    inherit this waiver" guarantee would silently evaporate. Proven by the
    //    negative-control test that puts the page in an unlisted PR's diff and
    //    expects `pr-not-covered`.
    files: ["/create-cv", "apps/web/app/[locale]/(marketing)/create-cv/page.tsx"],
    // EXACTLY the finding set produced by
    //   BASE_SHA=origin/main PR_NUMBER=1119 node .github/scripts/product-gate.mjs
    // on 2026-08-10. Verified by running the gate, not by reading the rules.
    expectedFindings: [
      { code: "not_world_state_driven", file: "/create-cv" },
      { code: "not_reflected_on_map", file: "/create-cv" },
      { code: "not_ai_controlled", file: "/create-cv" },
      { code: "requires_leaving_workspace", file: "/create-cv" },
      { code: "requires_new_page", file: "/create-cv" },
      { code: "world_state_cannot_control_it", file: "/create-cv" },
    ],
    reason:
      "A pre-authentication public acquisition route cannot satisfy questions that presuppose an authenticated workspace. The owner approved the surface; the honest declaration answers all six 'no'; this record excuses those six answers for this one route and nothing else.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    // Was `expiresAt: "2026-12-31"` — an agent-chosen internal date, not an owner-set term;
    // replaced by the 12-month rolling term (owner P0 2026-10-22).
    approvedAt: "2026-08-10",
    owner:
      "Owner ruling, PUBLIC BETA TRAIN V3 §2.1 (2026-08-10) — APPROVED: dedicated public /create-cv route.",
  },

  {
    id: "public-jobs-one-url-per-ad",
    axioms: ["A-01"],
    /**
     * OWNER TASK, 2026-12-23, verbatim (given in the "Nonstop Group darbų auditas" session, for
     * labourmarket.ai and nonstopgroup.eu):
     *   "Patikrinkite robots.txt, sitemap, canonical, hreflang, struktūrinius duomenis, CDN ir
     *    botų prieigos apribojimus. … Atlikite faktinius pataisymus …"
     *
     * #4213 gives every imported ad one indexable address (IDX-21): the page metadata names one
     * canonical and the jobs sitemap lists it. It adds no surface, no finding and no visible
     * change. A NEW record, first among the jobs records: the gate honours only records
     * unchanged on the base, and `decideWaiver` answers from the first record that names a
     * finding. Same axiom, codes, surfaces and files as the records below, because each of them
     * guards the same files and a PR touching one of those files must answer for every finding
     * they name; one PR.
     */
    scope:
      "The public job board /jobs, /jobs/[id] and the public vacancy card, for PR #4213 only (one indexable address per imported ad, IDX-21)",
    pullRequests: [4213],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: [
      "/jobs",
      "/jobs/[id]",
      "components/marketing/public-vacancy-card.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/page.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/[id]/page.tsx",
    ],
    expectedFindings: [
      { code: "not_world_state_driven", file: "/jobs" },
      { code: "not_reflected_on_map", file: "/jobs" },
      { code: "not_ai_controlled", file: "/jobs" },
      { code: "requires_leaving_workspace", file: "/jobs" },
      { code: "requires_new_page", file: "/jobs" },
      { code: "world_state_cannot_control_it", file: "/jobs" },
      { code: "not_world_state_driven", file: "/jobs/[id]" },
      { code: "not_reflected_on_map", file: "/jobs/[id]" },
      { code: "not_ai_controlled", file: "/jobs/[id]" },
      { code: "requires_leaving_workspace", file: "/jobs/[id]" },
      { code: "requires_new_page", file: "/jobs/[id]" },
      { code: "world_state_cannot_control_it", file: "/jobs/[id]" },
      { code: "not_world_state_driven", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_reflected_on_map", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_ai_controlled", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_leaving_workspace", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_new_page", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "world_state_cannot_control_it", file: "components/marketing/public-vacancy-card.tsx" },
    ],
    reason:
      "A pre-authentication public acquisition route cannot satisfy questions that presuppose an authenticated workspace. #4213 only changes which address search engines are told to prefer; this record excuses the same six answers on the same three surfaces for that one PR and nothing else.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    approvedAt: "2026-12-23",
    owner:
      "Takes effect only by the owner's approval of this record's exact PR head — one PR, eighteen named findings; no other authority.",
  },

  {
    id: "public-jobs-danish",
    axioms: ["A-01"],
    // Owner decision 21 (coordination register, 2026-11-30): only fully translated and checked
    // languages are activated. #4224 activates Danish and adds one Danish line per text on the
    // three jobs surfaces. First among the jobs records, because `decideWaiver` answers from the
    // first record that names a finding. Same axiom, codes, surfaces and files; one PR.
    scope:
      "The Danish texts of the public job board /jobs, /jobs/[id] and the public vacancy card, for PR #4224 only (owner decision 21)",
    pullRequests: [4224],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: [
      "/jobs",
      "/jobs/[id]",
      "components/marketing/public-vacancy-card.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/page.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/[id]/page.tsx",
    ],
    expectedFindings: [
      { code: "not_world_state_driven", file: "/jobs" },
      { code: "not_reflected_on_map", file: "/jobs" },
      { code: "not_ai_controlled", file: "/jobs" },
      { code: "requires_leaving_workspace", file: "/jobs" },
      { code: "requires_new_page", file: "/jobs" },
      { code: "world_state_cannot_control_it", file: "/jobs" },
      { code: "not_world_state_driven", file: "/jobs/[id]" },
      { code: "not_reflected_on_map", file: "/jobs/[id]" },
      { code: "not_ai_controlled", file: "/jobs/[id]" },
      { code: "requires_leaving_workspace", file: "/jobs/[id]" },
      { code: "requires_new_page", file: "/jobs/[id]" },
      { code: "world_state_cannot_control_it", file: "/jobs/[id]" },
      { code: "not_world_state_driven", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_reflected_on_map", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_ai_controlled", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_leaving_workspace", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_new_page", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "world_state_cannot_control_it", file: "components/marketing/public-vacancy-card.tsx" },
    ],
    reason:
      "A pre-authentication public acquisition route cannot satisfy questions that presuppose an authenticated workspace. #4224 only adds Danish texts to the three jobs surfaces; this record excuses the same six answers on them for that one PR and nothing else.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    approvedAt: "2026-12-24",
    owner:
      "Owner decision 21 (2026-11-30) and the owner's approval of this record's PR head — one PR, eighteen named findings; no other authority.",
  },

  {
    id: "public-jobs-behaviour-not-notes",
    axioms: ["A-01"],
    /**
     * OWNER RULE, 2026-12-20, verbatim: the same rule quoted in `public-jobs-no-explanatory-text`
     * below ("Jokių papildomų paaiškinimų … Nekelkite jų virš skelbimų sąrašo. Šis principas
     * galioja VISAI LabourMarket.ai platformai …").
     *
     * #4152 applies it to the two notes #4142 left above the /jobs list: `?country=` now
     * redirects to the same board without the country instead of a "not available yet" note,
     * and the same-job search links move below the results. It adds no surface and no finding.
     * A NEW record, first among the jobs records, for the same reasons as the record below:
     * the gate honours only records unchanged on the base, and `decideWaiver` answers from the
     * first record that names a finding. Same axiom, codes, surfaces and files; one PR.
     */
    scope:
      "The public job board /jobs, /jobs/[id] and the public vacancy card, for PR #4152 only (owner rule 2026-12-20: no explanatory text, fix by behaviour)",
    pullRequests: [4152],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: [
      "/jobs",
      "/jobs/[id]",
      "components/marketing/public-vacancy-card.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/page.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/[id]/page.tsx",
    ],
    expectedFindings: [
      { code: "not_world_state_driven", file: "/jobs" },
      { code: "not_reflected_on_map", file: "/jobs" },
      { code: "not_ai_controlled", file: "/jobs" },
      { code: "requires_leaving_workspace", file: "/jobs" },
      { code: "requires_new_page", file: "/jobs" },
      { code: "world_state_cannot_control_it", file: "/jobs" },
      { code: "not_world_state_driven", file: "/jobs/[id]" },
      { code: "not_reflected_on_map", file: "/jobs/[id]" },
      { code: "not_ai_controlled", file: "/jobs/[id]" },
      { code: "requires_leaving_workspace", file: "/jobs/[id]" },
      { code: "requires_new_page", file: "/jobs/[id]" },
      { code: "world_state_cannot_control_it", file: "/jobs/[id]" },
      { code: "not_world_state_driven", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_reflected_on_map", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_ai_controlled", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_leaving_workspace", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_new_page", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "world_state_cannot_control_it", file: "components/marketing/public-vacancy-card.tsx" },
    ],
    reason:
      "A pre-authentication public acquisition route cannot satisfy questions that presuppose an authenticated workspace. #4152 only replaces two notes above the /jobs list with behaviour under the owner rule of 2026-12-20; this record excuses the same six answers on the same three surfaces for that one PR and nothing else.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    approvedAt: "2026-12-20",
    owner:
      "Owner rule 2026-12-20 (no explanatory text, applied by #4152) and the owner's approval of this record's PR head — one PR, eighteen named findings; no other authority.",
  },

  {
    id: "public-jobs-no-explanatory-text",
    axioms: ["A-01"],
    /**
     * OWNER RULE, 2026-12-20, verbatim (given in the coordinator's session):
     *   "Jokių papildomų paaiškinimų, instrukcijų ar aiškinamųjų tekstų negrąžinti ir nekurti.
     *    Dizainas, pavadinimai, mygtukai, navigacija ir veiksmų logika turi būti savaime
     *    suprantami bet kuriam žmogui. Jeigu naudotojui reikia paaiškinimo, kaip naudotis
     *    funkcija, taisykite pačią funkciją, jos dizainą, pavadinimą arba veikimo logiką, o ne
     *    pridėkite daugiau teksto. Pašalinkite pasikartojančius ir nereikalingus užrašus.
     *    Nekelkite jų virš skelbimų sąrašo. Šis principas galioja VISAI LabourMarket.ai
     *    platformai, visoms auditorijoms, kalboms ir įrenginiams. Atitinkamai pataisykite #4142
     *    ir tęskite darbus. Ankstesnis nurodymas grąžinti žingsnių paaiškinimus atšaukiamas."
     * and the owner's approval of this record's PR head:
     *   "patvirtinu ir merge #4143 0615a416, merge #4142"
     *
     * It stands BEFORE `public-acquisition-route-jobs` because `decideWaiver` answers from the
     * first record that names a finding. A NEW record, not an edit of `public-acquisition-route-jobs`: the gate honours only a
     * record that exists unchanged on the base, so editing that record would drop the waiver
     * of every jobs surface for the PR that edits it. Same axiom, codes, surfaces and files as
     * that record; one PR. #4142 removes the repeated per-card lines from the public vacancy
     * card and the notes above the /jobs list; it adds no surface and no finding.
     */
    scope:
      "The public job board /jobs, /jobs/[id] and the public vacancy card, for PR #4142 only (owner rule 2026-12-20: no explanatory or repeated text)",
    pullRequests: [4142],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: [
      "/jobs",
      "/jobs/[id]",
      "components/marketing/public-vacancy-card.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/page.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/[id]/page.tsx",
    ],
    expectedFindings: [
      { code: "not_world_state_driven", file: "/jobs" },
      { code: "not_reflected_on_map", file: "/jobs" },
      { code: "not_ai_controlled", file: "/jobs" },
      { code: "requires_leaving_workspace", file: "/jobs" },
      { code: "requires_new_page", file: "/jobs" },
      { code: "world_state_cannot_control_it", file: "/jobs" },
      { code: "not_world_state_driven", file: "/jobs/[id]" },
      { code: "not_reflected_on_map", file: "/jobs/[id]" },
      { code: "not_ai_controlled", file: "/jobs/[id]" },
      { code: "requires_leaving_workspace", file: "/jobs/[id]" },
      { code: "requires_new_page", file: "/jobs/[id]" },
      { code: "world_state_cannot_control_it", file: "/jobs/[id]" },
      { code: "not_world_state_driven", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_reflected_on_map", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_ai_controlled", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_leaving_workspace", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_new_page", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "world_state_cannot_control_it", file: "components/marketing/public-vacancy-card.tsx" },
    ],
    reason:
      "A pre-authentication public acquisition route cannot satisfy questions that presuppose an authenticated workspace. The surfaces are the ones the 2026-08-18 directive ordered; #4142 only removes text under the owner rule of 2026-12-20; this record excuses the same six answers on the same three surfaces for that one PR and nothing else.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    approvedAt: "2026-12-20",
    owner:
      "Owner rule 2026-12-20 (no explanatory or repeated text, applied by #4142) and the owner's approval of this record's PR head 0615a416 — one PR, eighteen named findings; no other authority.",
  },

  {
    id: "public-acquisition-route-jobs",
    axioms: ["A-01"],
    /**
     * PUBLIC JOB BOARD — `/jobs`, `/jobs/[id]`, and the row card.
     *
     * OWNER RULING, 2026-08-18 directive §5 "CANONICAL JOB VISIBILITY POLICY",
     * verbatim:
     *   "Owner decision is final. Jobs must be publicly discoverable."
     *   "Every eligible active vacancy should have a stable indexable public URL
     *    where source terms permit."
     *   "But anonymous users MUST NOT receive the complete vacancy."
     * and the funnel it mandates (§6): "SEARCH ENGINE / SOCIAL / DIRECT → PUBLIC
     * JOB SEARCH → PUBLIC JOB PREVIEW → REGISTER / LOGIN → RETURN TO SAME JOB".
     *
     * This is a NEW owner ruling about a NEW surface. It does not inherit
     * anything from `public-acquisition-route-create-cv`, whose own record
     * states its approvals were "NOT a general authority to self-approve future
     * waivers" — that constraint is respected here by citing the owner's own
     * 2026-08-18 words rather than the 2026-08-10 ones.
     *
     * WHAT IS ACTUALLY BEING EXCUSED — the same CATEGORY ERROR as /create-cv,
     * not the axiom. A-01's five World-State questions describe a surface INSIDE
     * the authenticated workspace. The audience for this one is a person with no
     * account arriving from a search engine: no World State, no avatar, no map,
     * no assistant. All five answers are therefore honestly "no", and
     * `worldStateCanControlIt` is "no" for the same reason. The declarations in
     * `surface-registry.ts` record them as "no" rather than rewriting them to
     * green — A-06 forbids that lie more strongly than A-01 forbids the page.
     *
     * WHY THE PRODUCT ANSWER IS NOT "PUT IT IN THE CHAT". Members already reach
     * these vacancies inside the workspace via /dashboard/opportunities, which
     * the assistant does drive. This adds no second board: it adds the pre-auth
     * doorway to the same supply, and hands off with `?next=` so the workspace
     * resumes the visitor's actual intent.
     *
     * WHY THIS IS BOUNDED AND NOT A HOLE. All six gate constraints bind: the six
     * codes, axiom A-01, the five file entries, PR #1184, the expiry, and the
     * subset rule. A nineteenth finding anywhere — including on these three
     * surfaces — un-waives the whole run. No other route, PR or axiom inherits
     * anything.
     *
     * WHAT REMOVES IT (`resolvedBy`) — identical to the /create-cv record: the
     * gate does not model a pre-auth public acquisition route as a distinct
     * kind, so it judges one by workspace rules. Teaching it that category is a
     * CONSTITUTION change and therefore an owner decision. This train had
     * authority over the product surface (the owner ordered it explicitly), not
     * over the constitution.
     */
    /**
     * #1184 OPENED the surface. #1193 completes the funnel the SAME owner
     * ruling mandated, and stops it dead-ending.
     *
     * OWNER RULING, 2026-08-18 priority override, verbatim:
     *   "The only vacancy work that remains P0 now is the PRODUCT FUNNEL:
     *    public vacancy → registration/login → exact same vacancy →
     *    authenticated safe unlock → useful next action"
     *   "Security and cache isolation remain mandatory."
     *
     * That is the same funnel §6 already described ("REGISTER / LOGIN → RETURN
     * TO SAME JOB"), and #1193 implements its last step: the page was
     * auth-blind, so a visitor who registered was returned to the identical
     * "create an account" card.
     *
     * NOTHING ELSE ABOUT THIS RECORD CHANGES — not the axiom, not the six
     * codes, not the five files, not the expiry, not the reason. Only the PR
     * binding widens, and the finding set #1193 produces is byte-identical to
     * `expectedFindings` below: verified by running
     *   BASE_SHA=origin/main PR_NUMBER=1193 node .github/scripts/product-gate.mjs
     * which rejected all 18 for `pr-not-covered` and for NO other reason. The
     * subset rule therefore still binds — one new violation anywhere, including
     * on these three surfaces, re-blocks the run.
     *
     * THE CATEGORY ERROR BEING EXCUSED IS UNCHANGED. #1193 adds an
     * authenticated branch to a pre-auth acquisition route, so the five
     * World-State answers stay honestly "no" for the anonymous caller this
     * surface exists for, and the authenticated caller is handed into the
     * workspace — which is what `chatIntegration` above already promised.
     *
     * ── #1203 (2026-08-19) ──────────────────────────────────────────────────
     * OWNER APPROVAL, verbatim (2026-08-19):
     *   "OWNER APPROVAL: patvirtinu scoped product-gate waiver išplėtimą
     *    PR #1203. Įtrauk tik #1203 į jau egzistuojančią /jobs waiver
     *    taisyklę, nekeisk pačių product-gate kriterijų ir jų nesilpnink."
     * ("I approve extending the scoped product-gate waiver to PR #1203.
     *  Add ONLY #1203 to the existing /jobs waiver rule; do not change the
     *  product-gate criteria themselves and do not weaken them.")
     *
     * Exactly that was done: one number added to `pullRequests`. The axiom,
     * the six codes per surface, the three surfaces, the file list, the
     * expected finding set, the expiry and the subset rule are byte-unchanged,
     * and `product-gate.mjs` itself is not touched by this PR at all.
     *
     * The pre-conditions were checked by RUNNING the gate on this head rather
     * than reasoning about it — the same head, twice, differing only in the PR
     * number:
     *   BASE_SHA=origin/main PR_NUMBER=1193 → PRODUCT_GATE_PASS_WITH_SCOPED_TRANSITIONAL_WAIVER
     *   BASE_SHA=origin/main PR_NUMBER=1203 → 24 violations, every one rejected
     *                                         for `pr-not-covered` and no other
     *                                         reason.
     * So the diff adds ZERO findings; the waiver was working correctly and
     * simply did not list this PR.
     *
     * WHAT #1203 ACTUALLY DOES to these surfaces: a signed-in worker gets a
     * PRIVATE BOOKMARK — Save/Saved/Unsave on `/jobs/[id]`, and the return path
     * that makes a bookmark a bookmark: a saved tab on `/jobs` plus a "Saved"
     * marker on the card. It is not an application, not a shortlist, not
     * employer interest and not candidate disclosure — nobody but the saving
     * worker ever learns a save happened. The route's existence, purpose and
     * anonymous copy are untouched, which is the same class of change as #1193.
     *
     * ── #1208 (2026-08-19) ──────────────────────────────────────────────────
     * OWNER APPROVAL, verbatim (2026-08-19):
     *   "Patvirtinu scoped /jobs product-gate waiver PR #1208: pridėk tik
     *    `1208` prie esamo `pullRequests` sąrašo. Nekeisk ir nesilpnink pačių
     *    gate kriterijų. Drive-to-green ir merge tik su visais required checks
     *    GREEN."
     * ("I approve the scoped /jobs product-gate waiver for PR #1208: add ONLY
     *  `1208` to the existing `pullRequests` list. Do not change or weaken the
     *  gate criteria themselves. Drive to green and merge only with every
     *  required check GREEN.")
     *
     * Exactly that was done, and nothing else: ONE number added to
     * `pullRequests`. The axiom, the six codes per surface, the three
     * surfaces, the file list, the expected finding set, the expiry and the
     * subset rule are byte-unchanged, and `product-gate.mjs` is not touched by
     * this PR at all.
     *
     * The pre-conditions were checked by RUNNING the gate on this head, not by
     * reasoning about it — the same head, twice, differing only in the PR
     * number:
     *   BASE_SHA=origin/main PR_NUMBER=1203 → PRODUCT_GATE_PASS_WITH_SCOPED_TRANSITIONAL_WAIVER
     *   BASE_SHA=origin/main PR_NUMBER=1208 → 24 violations, 18 `not waived`
     *                                         lines, every one `pr-not-covered`
     *                                         and no other reason.
     * So the diff adds ZERO findings; the waiver was working correctly and
     * simply did not list this PR.
     *
     * WHAT #1208 ACTUALLY DOES to these surfaces: a profession filter the
     * board could always have passed. `search_public_vacancy_previews_v1` has
     * taken `p_profession_slug` since it shipped and 17,145 browsable rows
     * carry a slug, so a Lithuanian worker had to guess the Swedish word to
     * reach ads the platform had already classified. Plus `lang` on the
     * publisher's own words (WCAG 3.1.2), which were being read aloud with the
     * reader's phonetics. No new route, no new page, no new component family,
     * no auth change, no schema. The five World-State answers stay honestly
     * "no" for the anonymous visitor this surface exists for — same class of
     * change as #1193 and #1203.
     *
     * ── #1255 (2026-08-24) ──────────────────────────────────────────────────
     * OWNER APPROVAL (MASTER ORDER, 2026-08-24): "WAIVER APPROVAL IS STRICTLY
     * SCOPED: Push ONLY the described #1255 extension to the ... EXISTING
     * owner-waiver records ... Allowed: add PR #1255 to those existing scoped
     * waiver PR lists; add the dated explanatory comments ... NOT allowed:
     * changing Product Constitution axioms; creating a global waiver;
     * broadening the affected surfaces; deleting findings; suppressing new
     * findings; weakening the product gate."
     *
     * Exactly that was done, and nothing else: ONE number added to
     * `pullRequests`. The axiom, the six codes per surface, the file list,
     * the expected finding set, the expiry and the subset rule are
     * byte-unchanged, and `product-gate.mjs` is not touched by this PR.
     *
     * Pre-condition from the ACTUAL CI run on head `21c813d` (quality job
     * 97363265872): 30 violations — the six codes on exactly these five file
     * entries — and every `not waived` line carried the single reason
     * `pr-not-covered` ("covers PR 1184, 1193, 1203, 1208 and branch main;
     * this run is PR 1255"). The diff adds ZERO findings; the waiver was
     * working correctly and simply did not list this PR.
     *
     * WHAT #1255 ACTUALLY DOES to these surfaces: it NARROWS what an
     * anonymous visitor can see — the P0 identity/location boundary (owner
     * directive 2026-08-24): anonymous cards/detail stop echoing raw titles
     * that leaked employer names, cities and street addresses, attribution
     * stops naming the source country, and search stops matching the hidden
     * title (a probe oracle). Members keep the full detail via their own RLS
     * read path. No new route, no new page, no new component family, no auth
     * change; the DB half is the already-applied `20260824120000` SECDEF
     * narrowing. Same surfaces, strictly less exposure — the World-State
     * answers stay honestly "no" for the anonymous visitor.
     *
     * ── #1649 (2026-09-08) ──────────────────────────────────────────────────
     * OWNER APPROVAL, verbatim (2026-09-08):
     *   "I approve adding ONLY PR 1649 to the existing
     *    `public-acquisition-route-jobs` waiver `pullRequests` list.
     *    This is NOT general authority to self-approve future waivers.
     *    Do not broaden, weaken or change the waiver criteria/scope."
     *
     * Exactly that was done: one number added to `pullRequests`. The axiom,
     * the six codes per surface, the three surfaces, the file list, the
     * expected finding set, the expiry and the subset rule are byte-unchanged,
     * and `product-gate.mjs` is not touched by this PR at all.
     *
     * Pre-conditions checked by RUNNING the gate on this head rather than
     * reasoning about it — the same head, twice, differing only in the number:
     *   BASE_SHA=origin/main PR_NUMBER=1649 → 18 violations, and EVERY
     *                                         `not waived` line carried the
     *                                         single reason `pr-not-covered`;
     *                                         zero cited any other reason.
     *   BASE_SHA=origin/main PR_NUMBER=1255 → PRODUCT_GATE_PASS_WITH_SCOPED_
     *                                         TRANSITIONAL_WAIVER
     * The diff adds ZERO findings; the waiver was working correctly and simply
     * did not list this PR. The subset rule therefore still binds.
     *
     * WHAT #1649 ACTUALLY DOES to these surfaces: it makes a FAILURE honest.
     * `searchPublicVacancyPreviews` re-threw a statement timeout, so the board
     * answered HTTP 500; catching it and returning an empty list would have
     * been worse, because that tells a person the labour market is empty when
     * the read simply did not answer. `57014` now maps to a NAMED
     * `unavailable` state, distinct from "not provisioned" and from a genuine
     * zero (SEP-7). No new route, no new page, no new component, no auth
     * change, no change to the projection or to what an anonymous visitor may
     * see. The World-State answers stay honestly "no" for the same anonymous
     * caller this surface exists for.
     *
     * ── #1786 (2026-09-18) ──────────────────────────────────────────────────
     * OWNER APPROVAL, verbatim (2026-09-18):
     *   "I approve adding ONLY PR 1786 to the existing
     *    public-acquisition-route-jobs and oauth-consent-auth-infrastructure
     *    waiver pullRequests lists."
     *
     * Exactly that was done: one number added to `pullRequests` here and one
     * to the consent waiver below. The axiom, the codes, the surfaces, the
     * file list, the expected finding set, the expiry and the subset rule are
     * byte-unchanged, and `product-gate.mjs` is not touched.
     *
     * WHAT #1786 ACTUALLY DOES to these surfaces: the list page, the detail
     * page and the vacancy card used shadcn class names
     * (`text-muted-foreground`, `hover:bg-accent`, `border-input`,
     * `bg-background`, `border-foreground`) that were never in the token map
     * and compiled to NO CSS — secondary text rendered in the primary colour
     * and the card hover did nothing. They now use the canonical tokens; the
     * card's publication date is a mono stamp and the MEMBER-ONLY detail
     * location carries the same place-precision chip the map wears (a stated
     * city = city, a country alone = country, never inferred upward). No new
     * route, page, auth change or projection change; the anonymous visitor
     * still receives no employer, location or apply link (guarded on code in
     * `work-world-jobs.test.ts`). The World-State answers stay honestly "no".
     *
     * ── #1809 (2026-09-20) ──────────────────────────────────────────────────
     * OWNER APPROVAL, verbatim (2026-09-20):
     *   "I approve adding ONLY PR 1809 to the existing
     *    public-acquisition-route-jobs waiver pullRequests list."
     *
     * Exactly that was done: one number added to `pullRequests`. The axiom,
     * the six codes per surface, the three surfaces, the file list, the
     * expected finding set, the expiry and the subset rule are byte-unchanged,
     * and `product-gate.mjs` is not touched by this PR at all.
     *
     * Pre-conditions checked by RUNNING the gate on this head, not by
     * reasoning about it:
     *   BASE_SHA=origin/main PR_NUMBER=1809 → 18 `not waived` lines, EVERY one
     *                                         `pr-not-covered` and no other
     *                                         reason ("covers PR 1184, 1193,
     *                                         1203, 1208, 1255, 1649, 1786 and
     *                                         branch main; this run is PR 1809").
     *   CI quality run 35495974758 (head c061a4a2): the same 18, same reason.
     * The diff adds ZERO findings; the waiver was working correctly and simply
     * did not list this PR. The subset rule therefore still binds.
     *
     * WHAT #1809 ACTUALLY DOES to these surfaces (owner P0 directive
     * 2026-09-20, the acquisition loop): the MEMBER half of `/jobs/[id]` reads
     * the job against the person with the ONE engine (band + one honest
     * sentence + per-criterion tiers + facts not yet provided + the ad's own
     * unknowns), mounts the EXISTING "I want this job" control, offers up to
     * three other live ads of the same profession beside a non-fit, sends a
     * member without a declared profession to the profile, and tells a member
     * whose ad closed that the AD changed; the page's own `next` carries
     * `?via=auth` so the JOB A → REGISTER → JOB A return is measurable; both
     * surfaces emit the public-job funnel events. No new route, page, auth
     * change, schema or projection change; the anonymous visitor receives
     * exactly what they received before. The World-State answers stay honestly
     * "no" for the anonymous caller this surface exists for — same class as
     * #1193, #1203, #1786.
     *
     * ── #1810 (2026-09-20) ──────────────────────────────────────────────
     * OWNER APPROVAL, verbatim (2026-09-20):
     *   "I approve adding ONLY PR 1810 to the existing
     *    public-acquisition-route-jobs waiver pullRequests list.
     *    Do not broaden the waiver."
     *
     * Exactly that was done: one number added to `pullRequests`. Axiom, codes,
     * surfaces, file list, expected finding set, expiry and subset rule are
     * byte-unchanged; `product-gate.mjs` is not touched.
     *
     * Pre-conditions checked by RUNNING the gate, not by reasoning:
     *   CI quality run 35516914331 (head 9c149543) and the local run on the
     *   merged head df8bc6ed (BASE_SHA=origin/main PR_NUMBER=1810): 42
     *   `not waived` lines, EVERY one `pr-not-covered` and no other reason
     *   ("covers PR 1184, 1193, 1203, 1208, 1255, 1649, 1786, 1809 and branch
     *   main; this run is PR 1810"). The diff adds ZERO findings.
     *
     * WHAT #1810 ACTUALLY DOES to these surfaces: activates `pl` as a UI
     * locale through the existing architecture — the `/jobs` and `/jobs/[id]`
     * pages and the public vacancy card gain their Polish entries in the
     * `Record<ActiveLocale, …>` copy maps that the type system forces to be
     * exhaustive. No new route, page, auth change, schema or projection
     * change; the anonymous visitor receives the same projection, now also in
     * Polish. The World-State answers stay honestly "no" — same class as
     * #1193, #1203, #1786, #1809.
     *
     * ── #1838 (2026-09-22) ──────────────────────────────────────────────
     * OWNER APPROVAL, verbatim (2026-09-22):
     *   "I approve adding ONLY PR 1838 to the existing
     *    public-acquisition-route-jobs waiver pullRequests list.
     *    Do not broaden the waiver."
     * The same ruling adds: "Do not add another route, finding class or
     * permanent exception."
     *
     * Exactly that was done: one number added to `pullRequests`. Axiom, codes,
     * surfaces, file list, expected finding set, expiry and subset rule are
     * byte-unchanged; `product-gate.mjs` is not touched.
     *
     * Pre-conditions checked by RUNNING the gate, not by reasoning:
     *   CI quality run 35743586467 (head 2bb419d1): 42 `not waived` lines,
     *   EVERY one `pr-not-covered` and no other reason ("covers PR 1184, 1193,
     *   1203, 1208, 1255, 1649, 1786, 1809, 1810 and branch main; this run is
     *   PR 1838"). The diff adds ZERO findings.
     *
     * WHAT #1838 ACTUALLY DOES to these surfaces (owner decision 2026-09-22,
     * the vacancy translation policy): it STOPS the board translating — the
     * reader-locale path becomes a synchronous read of renderings that already
     * exist, so no page view can reach a provider — and adds, inside the
     * EXISTING member-only branch of `/jobs/[id]`, the advertisement's own
     * language plus ONE explicit "translate this advertisement" control.
     * Entitlement-gated, charged only on a usable result. No new route, page,
     * auth change, schema or projection change; the ANONYMOUS visitor receives
     * exactly what they received before and carries ZERO translate controls in
     * all six served locales (verified on the built app). The World-State
     * answers stay honestly "no" for the anonymous caller this surface exists
     * for — same class as #1193, #1203, #1786, #1809, #1810.
     */
    pullRequests: [
      1184, 1193, 1203, 1208, 1255, 1649, 1786, 1809, 1810, 1838,
      // OWNER APPROVAL 2026-09-27, verbatim: "I approve adding PR #1837 AND the
      // immediately required public vacancy card localization/source-language
      // fix to the existing `public-acquisition-route-jobs` waiver
      // `pullRequests` scope, strictly limited to the already-defined `/jobs`,
      // `/jobs/[id]`, and public vacancy row/card acquisition surfaces required
      // to close this concrete localization defect." The same message states it
      // "does not authorize unrelated waiver expansion, security weakening, new
      // public data exposure, or general self-approval of future waivers".
      //
      // Exactly that was done: TWO numbers added to `pullRequests`. The axiom,
      // the six codes per surface, the surfaces, the file list, the expected
      // finding set, the expiry and the subset rule are byte-unchanged, and
      // `product-gate.mjs` is not touched by either PR.
      //
      // #1837 — `/jobs/[id]` renders the canonical opportunity view, so the
      //         language disclosure has something to attach to: ONE presentation
      //         of a vacancy instead of two.
      // #1890 — the row card stops rendering the publisher's foreign occupation
      //         as a BARE second line beneath the localized heading, and names
      //         the ad's language on one compact line using the same key
      //         /jobs/[id] already uses. No new route, page, projection, auth or
      //         schema change, no new copy in any locale, nothing translated and
      //         nothing egressed — `translate_vacancy` stays ungranted. The
      //         anonymous visitor receives exactly the fields they did before,
      //         so the five World-State answers stay honestly "no" for this
      //         surface — same class as #1809 and #1810.
      1837, 1890,
      // OWNER APPROVAL 2026-09-27, verbatim: "I approve adding ONLY PR #1892 to
      // the existing `public-acquisition-route-jobs` waiver `pullRequests` list,
      // strictly for removing the identified compensating/now-false human-facing
      // disclaimer from the already-scoped public jobs surface. This is not
      // general authority to expand the waiver or self-approve future waived
      // changes."
      //
      // #1892 DELETES human-facing text and adds none. `ORIGINAL_LANGUAGE_NOTE`
      // told a visitor "occupation labels are shown in the employer's language",
      // which its own source comment admitted existed "rather than letting a
      // visitor wonder why a Lithuanian page lists Swedish occupation labels" —
      // a disclaimer compensating for a confusing component, and FALSE since
      // #1890 shipped: verified on deployed production that a mapped ad heads
      // with the localized catalogue name and every card names its own source
      // language ("Sandėlio darbuotojas · Skelbimo kalba: švedų · Lagerarbetare").
      //
      // Strictly LESS content on the page: one constant and one <p> removed, no
      // route, page, component, projection, auth or schema change, no new copy,
      // nothing translated and nothing egressed. The anonymous visitor receives
      // fewer words and the same fields.
      1892,
      // OWNER APPROVAL 2026-09-29, verbatim: "I approve adding PR #1991 and PR #1993 to the existing
      // public-acquisition-route-jobs waiver pullRequests, strictly for the
      // /jobs/[id] signed-in crash fix and the job-page hreflang fix."
      // Bounded: not authority for any future waived change.
      //
      // #1991 — a signed-in reader of a foreign-language ad got the route
      //         error page: server-to-client FUNCTION labels on the translate
      //         control. Labels become template strings; no field, policy,
      //         RLS or copy change.
      // #1993 — the job page head declares the same language alternates its
      //         sitemap already declares (one helper). Metadata still reads
      //         only the anonymous projection.
      1991, 1993,
      // OWNER APPROVAL 2026-10-01, verbatim: "Patvirtinu #2045 įtraukimą į abu
      // /jobs owner-waiver sąrašus."
      // #2045 — a typed word that is exactly one catalogue profession in the
      //         reader's language redirects to the SAME profession filter
      //         (no second search); the search box takes the full row on
      //         phones. No new route, projection, auth or schema change.
      2045,
      // OWNER AUTHORISATION 2026-10-02 (task directive, verbatim intent): the
      // `/jobs` INTRO_MEMBER change, "if its only purpose is to remove an
      // already-proven dead end / misleading state"; not authority for broader
      // marketing, landing or product-structure changes.
      // #2101 — a SIGNED-IN worker was told "sign in to see the employer…";
      //         the intro now says to open the vacancy. One string selection,
      //         no route, projection, auth or schema change.
      2101,
      // OWNER APPROVAL 2026-10-09, verbatim: "I approve the scoped
      // public-acquisition-route-jobs owner waiver strictly for the three
      // described /jobs fixes in PR #2211: out-of-range pagination recovery,
      // cross-active-locale profession filter mapping, and locale-correct
      // LT/RU number formatting. This approval does not authorize removal,
      // narrowing or replacement of any existing /jobs functionality, data
      // source, country, filter, route, projection, authorization rule or
      // schema." Bounded — not authority for any future waived change.
      // #2211 — an empty page past the end redirects to page 1 of the SAME
      //         search; a profession word from another active catalogue maps
      //         to the same slug filter (reader's own catalogue first, only
      //         an unambiguous slug); the count uses Intl.NumberFormat.
      2211,
      // OWNER DIRECTIVE 2026-10-10, verbatim: "Darbo skelbimų pateikimo
      // trūkumus taisyk naudodamas esamą architektūrą, išsaugodamas SEO,
      // lokalizacijas ir faktinius skelbimų duomenis. Nepriskirk vertimų,
      // kurių sistema negali patikimai pateikti." Bounded — not authority for
      // any future waived change.
      // #2253 — /jobs/[id] heads with the catalogue profession name in the
      //         reader's language when the ad carries a known slug (the board
      //         card's registry), else the publisher's words; metadata through
      //         buildPageMetadata (brand suffix, share image, same hreflang
      //         helper); the card's own fact chips. No route, projection, auth,
      //         schema or data-source change; nothing machine-translated.
      2253,
      // OWNER APPROVAL 2026-10-15, verbatim: "Patvirtinu scoped /jobs
      // product-gate waiver PR #2388: pridėk tik #2388 prie esamo
      // `public-acquisition-route-jobs` pullRequests sąrašo; tik anoniminiams
      // naudotojams saugūs struktūriniai duomenys (`CollectionPage` /
      // `ItemList`, `WebPage` / `Occupation`), be `JobPosting`, be darbdavio,
      // vietos ir kitų neviešų laukų. Nekeisk ir nesilpnink pačių taisyklių."
      //
      // Exactly that was done: ONE number added. The axiom, the codes, the
      // surfaces, the file list, the expected finding set, the expiry and the
      // subset rule are byte-unchanged; `product-gate.mjs` is not touched.
      // #2388 — JSON-LD on /jobs (CollectionPage/ItemList of occupation
      //         labels) and /jobs/[id] (WebPage about an Occupation + salary
      //         band + date), built ONLY from the anonymous preview shape:
      //         never JobPosting, employer, location, publisher title, source
      //         or links; never from the member projection; never on the
      //         saved view (guard: public-jobs-structured-data.test.ts).
      2388,
      // OWNER APPROVAL 2026-10-18, verbatim: "Patvirtinu PR #2467 įtraukimą į
      //   siaurą `/jobs` produkto vartų išimtį, skirtą tik tuščios reikšmės „—“
      //   kortelėje ir mobiliosios paieškos išdėstymo taisymams. Tai nėra
      //   bendras leidimas apeiti produkto kokybės, saugumo ar migracijų
      //   patikras."
      //
      // Exactly that was done: ONE number added. The axiom, the codes, the
      // surfaces, the file list, the expected finding set, the expiry and the
      // subset rule are byte-unchanged; `product-gate.mjs` is not touched.
      // #2467 — an anonymous card with no profession match and no source
      //         occupation label headed with a bare "—"; it now uses the
      //         board's existing localized GENERIC_TITLE as the LAST fallback
      //         (marked as our text). The /jobs profession select fills the
      //         phone row beside the search button. No route, projection,
      //         auth, schema, data-source or member-field change.
      2467,
      // OWNER APPROVAL 2026-10-25, verbatim: "Patvirtinu PR #2771 įtraukimą į `public-acquisition-route-jobs` išimties `pullRequests` sąrašą. Pridėk tik `#2771`, nekeisk kitų išimties sąlygų ir nesilpnink saugiklių."
      // #2771 — one <main> landmark: the /jobs and /jobs/[id] page wrappers
      // become <div> inside the marketing layout's <main id="main-content">
      // (found by the ai-off-honesty production walk). Markup only; the
      // axiom, codes, surfaces, files, expiry and subset rule are unchanged.
      2771,
      // OWNER APPROVAL 2026-11-03, verbatim (given to the coordinator in its own
      // session): "I approve adding ONLY PR 2991 and PR 2984 to the existing
      // public-acquisition-route-jobs waiver pullRequests list." — "Jokių kitų
      // išimties pakeitimų nedaryti." #2991: job cards show pay when supplied,
      // members see employer + place, signed-out cards stay anonymous (the
      // 08-24 rule). #2984: job-list page ≥ 2 canonicals to itself. Only the two
      // numbers are added; axiom, codes, surfaces, files, expiry and subset rule
      // are unchanged.
      2984, 2991,
      // OWNER APPROVAL 2026-11-04, verbatim (given to the coordinator in its own
      // session): "I approve adding ONLY PR 3087 to the existing
      // public-acquisition-route-jobs waiver pullRequests list." #3087: the signed-in
      // board search starts alongside the session reads; the page shows the same
      // content. Only the number is added; axiom, codes, surfaces, files, expiry and
      // subset rule are unchanged.
      3087,
      // OWNER APPROVAL 2026-11-08, verbatim (given to the coordinator in its own
      // session): "I approve adding ONLY PR 3149 to the existing public-acquisition-route-jobs waiver pullRequests list."
      // #3149: a job id that does not exist gets the not-found page title. Only
      // the number is added; axiom, codes, surfaces, files, expiry and subset
      // rule are unchanged.
      3149,
      // OWNER APPROVAL 2026-11-08, verbatim (given to the coordinator in its own
      // session): "I approve adding ONLY PR 3154 to the existing public-acquisition-route-jobs waiver pullRequests list."
      // #3154: the not-found page of a missing job gets the not-found title and
      // noindex. Only the number is added; axiom, codes, surfaces, files, expiry
      // and subset rule are unchanged.
      3154,
      // OWNER APPROVAL 2026-11-09, verbatim (given to the coordinator in its own
      // session): "I approve adding ONLY PR 3171 to the existing public-acquisition-route-jobs waiver pullRequests list."
      // #3171: a ?country= link says country filtering is not available yet instead of looking applied. Only the number is added; axiom, codes, surfaces, files,
      // expiry and subset rule are unchanged.
      3171,
      // OWNER APPROVAL 2026-11-09, verbatim (given to the coordinator in its own
      // session): "I approve adding ONLY PR 3123 to the existing public-acquisition-route-jobs waiver pullRequests list."
      // #3123: a typed profession word keeps its page (SR-4). Only the number is
      // added; axiom, codes, surfaces, files, expiry and subset rule are unchanged.
      3123,
      // OWNER APPROVAL 2026-11-12, verbatim (given to the coordinator in its own
      // session): "Pakartotinai patvirtinu savininko leidimą įtraukti PR #3255 į public-acquisition-route-jobs išimčių sąrašą, laikantis anksčiau patvirtintų sąlygų."
      // Checked before the change by running the gate on head fac8740f5 twice:
      // as PR 3255 → 18 findings, every one with the single reason
      // `pr-not-covered`; as an already listed PR → pass, zero new findings.
      // #3255: a /jobs profession listing gets its own canonical, title, h1 and
      // description, and is indexable only from 10 live ads. No new route. Only
      // the number is added; axiom, codes, surfaces, files, expiry and subset
      // rule are unchanged; `product-gate.mjs` is not touched.
      3255,
      // OWNER APPROVAL 2026-11-12, verbatim (given to the coordinator in its own
      // session): "Patvirtinu jūsų patikrintą tikslinį produkto vartų išimčių papildymą, nekeičiant kitų vartų sąlygų."
      // Checked by the coordinator on the PR head, gate run twice: as PR 3261 →
      // 18 findings, every one with the single reason `pr-not-covered`; as an
      // already listed PR → pass, zero new findings.
      // #3261: the job board's per-locale text tables gain the Swedish entry. Only the number is added; axiom, codes, surfaces, files,
      // expiry and subset rule are unchanged; `product-gate.mjs` is not touched.
      3261,
      // OWNER APPROVAL 2026-11-16, verbatim (given in this PR's session): "I approve adding ONLY PRs 3181 and 3448 to the existing public-acquisition-route-jobs waiver pullRequests list."
      // Checked before the change: on #3448's head 4ef7e25d1 the CI gate reported every finding with the
      // single reason `pr-not-covered` and no new finding code; #3181 stopped at the same reason.
      // #3448: a signed-out visitor on /jobs/[id] gets one tracked link to the worker-need form.
      // #3181: each /jobs/[id] page gets its own meta description from the anonymous preview.
      // Each PR added only its own number; axiom, codes, surfaces, files, expiry and subset rule are
      // unchanged; `product-gate.mjs` is not touched.
      3448,
      3181,
      // OWNER APPROVAL 2026-11-27: "Leidžiu įtraukti tik #3327".
      // Only this PR binding is added; all other waiver constraints stay unchanged.
      3327,
      // Owner 2026-11-27: "Leidžiu įtraukti tik #2642". All other scope stays unchanged.
      2642,
      // Owner approval 2026-11-28 is scoped to #2403 and public job title consistency.
      2403,
    ],
    // Empty for the same reason as the record above: the waiver must live IN
    // the branch whose CI honours it, so writing the head SHA down changes it.
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    // Route ids are what `decideWaiver` matches (`files.includes(finding.what)`);
    // the real paths are what `touchesWaivedFile` compares against the diff.
    // Both halves are load-bearing — see the /create-cv note above.
    files: [
      "/jobs",
      "/jobs/[id]",
      "components/marketing/public-vacancy-card.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/page.tsx",
      "apps/web/app/[locale]/(marketing)/jobs/[id]/page.tsx",
    ],
    // EXACTLY the finding set produced by
    //   BASE_SHA=origin/main PR_NUMBER=1184 node .github/scripts/product-gate.mjs
    // on 2026-08-18, AFTER the three declarations were added (which is what
    // removed the four `undeclared_surface` findings). Verified by running the
    // gate, not by reading the rules.
    expectedFindings: [
      { code: "not_world_state_driven", file: "/jobs" },
      { code: "not_reflected_on_map", file: "/jobs" },
      { code: "not_ai_controlled", file: "/jobs" },
      { code: "requires_leaving_workspace", file: "/jobs" },
      { code: "requires_new_page", file: "/jobs" },
      { code: "world_state_cannot_control_it", file: "/jobs" },
      { code: "not_world_state_driven", file: "/jobs/[id]" },
      { code: "not_reflected_on_map", file: "/jobs/[id]" },
      { code: "not_ai_controlled", file: "/jobs/[id]" },
      { code: "requires_leaving_workspace", file: "/jobs/[id]" },
      { code: "requires_new_page", file: "/jobs/[id]" },
      { code: "world_state_cannot_control_it", file: "/jobs/[id]" },
      { code: "not_world_state_driven", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_reflected_on_map", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "not_ai_controlled", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_leaving_workspace", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "requires_new_page", file: "components/marketing/public-vacancy-card.tsx" },
      { code: "world_state_cannot_control_it", file: "components/marketing/public-vacancy-card.tsx" },
    ],
    reason:
      "A pre-authentication public acquisition route cannot satisfy questions that presuppose an authenticated workspace. The owner ordered the surface in the 2026-08-18 directive §5; the declarations answer all six 'no' honestly; this record excuses those six answers on these three surfaces and nothing else.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    // Was `expiresAt: "2026-12-31"` — an agent-chosen internal date, not an owner-set term;
    // replaced by the 12-month rolling term (owner P0 2026-10-22).
    approvedAt: "2026-08-18",
    owner:
      "Owner directive 2026-08-18 §5 — 'Owner decision is final. Jobs must be publicly discoverable.' with the anonymous-field restriction it mandates.",
  },

  /**
   * PUBLIC LANDING V1 — canonical `/` acquisition surface.
   *
   * OWNER RULING, 2026-08-20, verbatim title and decision:
   *   "OWNER DECISION — SHIP THIS LANDING AS V1."
   * The same ruling requires the Europe-first living-market composition,
   * Work → Evidence → Opportunity chain, real-data panel, canonical CTAs,
   * responsive QA and shipping through the normal safe merge/deploy workflow.
   *
   * WHAT IS EXCUSED. Only the gate's existing category mismatch: an anonymous
   * acquisition page exists before World State, the avatar, the map workspace
   * and AI conversation exist, so its six workspace answers are honestly no.
   * The declaration records those no values; this waiver does not rewrite the
   * answers, alter the gate, or cover the `/live-market-review` alias (which is
   * a redirect and therefore not a second product surface).
   *
   * WHY THIS CANNOT LEAK. It is bound to one route, one implementation file,
   * PR #1221, A-01, the exact six findings below and a fixed expiry. Any extra
   * finding remains blocking through the existing subset rule.
   */
  {
    id: "public-acquisition-route-landing-v1",
    axioms: ["A-01"],
    scope:
      "The canonical public landing at / approved by the owner — the restored previous production landing as the DEFAULT FOCUS arm and the living-market V1 as the optional LIVE arm, both behind one URL",
    pullRequests: [1221, 1231, 1232, 1380],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: ["/", "apps/web/app/[locale]/page.tsx"],
    expectedFindings: [
      { code: "not_world_state_driven", file: "/" },
      { code: "not_reflected_on_map", file: "/" },
      { code: "not_ai_controlled", file: "/" },
      { code: "requires_leaving_workspace", file: "/" },
      { code: "requires_new_page", file: "/" },
      { code: "world_state_cannot_control_it", file: "/" },
    ],
    reason:
      "A pre-authentication public landing cannot satisfy workspace-only questions. The owner explicitly approved and ordered this V1 to ship; the declaration answers all six no honestly; this record excuses those six findings for this one route and nothing else. Extended to #1231 on 2026-08-22: the owner approved restoring the ACTUAL previous production landing as the FOCUS arm of this same canonical route, while LIVE stays unchanged. That adds no route, no seventh finding and no new axiom — both arms answer the same six workspace questions the same honest no, and a crawler still receives exactly one indexed landing at /. The waiver is NOT broadened to anything else. Extended again to #1232 on the same day: FOCUS became the DEFAULT arm and both arms were bound to the one canonical market reader. That moves which arm an unknown visitor sees and where its numbers come from — it adds no route, no seventh finding and no new axiom, and the six answers stay the same honest no for whichever arm renders. Extended to #1380 on 2026-08-31 under the owner's explicit P0 order of that day ('Investigate this as a real production performance/reliability regression … fix root cause if reproducible … no disabling functionality'): the fresh-visit entry was function-bound and cold-start-exposed, so the DEFAULT FOCUS arm became static/CDN-cached and the explicit-LIVE choice moved to a middleware rewrite of the SAME canonical route. Rendering strategy only — no route added, no arm removed, no seventh finding, no new axiom; the six answers stay the same honest no.",
    resolvedBy:
      "gate-learns-public-acquisition-route-category (owner constitution decision)",
    // Was `expiresAt: "2026-12-31"` — an agent-chosen internal date, not an owner-set term;
    // replaced by the 12-month rolling term (owner P0 2026-10-22).
    approvedAt: "2026-08-20",
    owner: "Product owner — OWNER DECISION: SHIP THIS LANDING AS V1 (2026-08-20)",
  },

  /**
   * ORGANIZATION MULTI-CAPABILITY CARD — the education pilot's registration
   * surface.
   *
   * OWNER RULING, 2026-08-27, verbatim:
   *   "APPROVED as a temporary PR-scoped waiver ONLY for: not_reflected_on_map,
   *    not_ai_controlled. Scope: components/app/organization-capabilities-card.tsx.
   *    Axiom: A-01. PR: 1299."
   *   "The organization multi-capability UI is required to close the
   *    education/institution pilot cycle now. The underlying multi-role
   *    architecture is canonical and already production-backed. World Map
   *    reflection and conversational AI control remain required follow-up
   *    integrations; absence of those two secondary representations must not
   *    block the real organization capability workflow."
   *   "This waiver MUST NOT waive any other Product Gate finding. Do not
   *    broaden its scope."
   *
   * WHAT IS BEING EXCUSED — two SECONDARY REPRESENTATIONS, not the surface.
   * The card's declaration answers `reflectedOnMap: false` and
   * `aiControlled: false` HONESTLY (A-06 outranks the temptation to rewrite
   * them green): nothing renders an organization's training capability on the
   * market map today, and the assistant cannot yet open the card. The three
   * remaining World-State answers — `changesWorldState`,
   * `usableWithoutLeavingWorkspace`, `needsNoNewPage` — are real YES, so this
   * is a partial, two-answer debt on an existing surface, not a new page
   * escaping the lock.
   *
   * WHY IT CANNOT LEAK. All six gate constraints bind: the two codes, axiom
   * A-01, the single file, PR #1299, the expiry, and the subset rule. A third
   * finding anywhere — including on this same card — un-waives the entire run.
   * No other surface, PR or axiom inherits anything.
   *
   * ENABLING STEPS (owner-required; either one landing removes half of this
   * record, both remove it entirely):
   *   1. MAP — reflect organization capabilities on the canonical World Map /
   *      state representation, so declared education supply is visible where
   *      the market is read. `mapEffect` in the declaration then becomes a real
   *      effect and `reflectedOnMap` a real yes.
   *   2. CONVERSATION — make capability declaration and change reachable
   *      through the canonical conversational action layer WITHOUT creating a
   *      parallel write path: the assistant must call the SAME
   *      `add_organization_role_v1` the card calls. A second writer would be a
   *      doctrine violation that costs more than the waiver it removes.
   *
   * WHY THE ARCHITECTURE ALREADY SUPPORTS BOTH. `organization_roles`
   * (20260827050000, applied) is a registry-keyed, many-valued fact — neither
   * enabling step needs a schema change, which is why they are integrations
   * and not redesigns.
   */
  {
    id: "organization-multi-capability-card",
    axioms: ["A-01"],
    scope:
      "The organization multi-capability declaration card (education pilot P0.1) — its map reflection and conversational control ONLY",
    pullRequests: [1299],
    approvedHeadShas: [],
    /**
     * Once #1299 merges the debt lives in `main`, and the gate validates the
     * whole registry on every run rather than only the diff. Without this the
     * merged waiver would turn `main` red and block every later PR — the exact
     * failure the mechanism exists to remove. Every other constraint still
     * binds; only `main` is listed.
     */
    postMergeBranches: ["main"],
    files: ["components/app/organization-capabilities-card.tsx"],
    expectedFindings: [
      { code: "not_reflected_on_map", file: "components/app/organization-capabilities-card.tsx" },
      { code: "not_ai_controlled", file: "components/app/organization-capabilities-card.tsx" },
    ],
    reason:
      "An education institution cannot register honestly without a way to state that it educates, and the single-value company_type field cannot carry it. The multi-role architecture behind the card is canonical and production-backed. The two failing answers are missing SECONDARY representations of a fact the card records truthfully — a map layer and a conversational entry point — and the owner ruled that their absence must not block the real organization capability workflow. Both are recorded as NO in the declaration rather than rewritten to YES.",
    resolvedBy:
      "organization-capabilities-on-map + capability-declaration-via-canonical-conversational-action-layer (the two enabling steps above; no schema change needed for either)",
    // Was `expiresAt: "2026-11-30"` — an agent-chosen internal date, not an owner-set term;
    // replaced by the 12-month rolling term (owner P0 2026-10-22).
    approvedAt: "2026-08-27",
    owner:
      "Product owner — OWNER RULING 2026-08-27 §3, PR-scoped waiver for #1299, axiom A-01, codes not_reflected_on_map + not_ai_controlled only",
  },

  /**
   * OAUTH CONSENT SCREEN — the human-only step of the client ecosystem.
   *
   * OWNER RULING, 2026-08-29 execution order §4, verbatim:
   *   "Prepare and perform the minimum configuration required for
   *    LabourMarket.ai to act as the OAuth authorization server for
   *    MCP/ChatGPT IF the currently authorized Supabase tooling allows this
   *    safely."
   * The Supabase OAuth 2.1 server REQUIRES the product to host the
   * authorization UI at a fixed URL (Authorization Path); this screen IS the
   * minimum configuration, so the ruling that ordered the configuration
   * ordered the surface.
   *
   * WHAT IS BEING EXCUSED — a THIRD category, distinct from the pre-auth
   * acquisition records above: STANDARDS-SHAPED AUTH INFRASTRUCTURE. OAuth
   * 2.1 defines this screen's existence, URL-stability and redirect flow, so
   * `needsNoNewPage` and `usableWithoutLeavingWorkspace` are honestly "no"
   * by specification, not by design preference. And `aiControlled` /
   * `aiCanWorkWithIt` are "no" as a SECURITY PROPERTY: the one step where a
   * person grants an external agent standing access must never itself be
   * agent-drivable — an assistant that could operate this screen could be
   * prompt-injected into granting itself access. Waiving the A-09 finding
   * here is therefore not excusing a gap; it is refusing to close one that
   * must stay open. All answers are recorded as "no" in the declaration
   * rather than rewritten (A-06).
   *
   * WHY THIS CANNOT LEAK. All six gate constraints bind: the seven codes,
   * axioms A-01 + A-09 (A-09 for the single `ai_cannot_work_with_entity`
   * code only), the two file entries, PR #1347, the expiry, and the subset
   * rule — an eighth finding anywhere un-waives the whole run. No other
   * surface, PR or axiom inherits anything.
   *
   * WHAT REMOVES IT (`resolvedBy`): the gate learning an
   * auth-infrastructure category (a constitution change, owner-only) — the
   * same resolution path as the acquisition records, plus one honest
   * difference: for THIS surface `aiControlled` must never become "yes", so
   * category-learning is the only resolution that can exist.
   */
  {
    id: "oauth-consent-auth-infrastructure",
    axioms: ["A-01", "A-09"],
    scope:
      "The OAuth 2.1 consent screen /oauth/consent (owner directive 2026-08-29 §4) — the delegated Supabase Authorization Path UI",
    // #1786 (2026-09-18): owner approval quoted verbatim in the jobs waiver
    // above — one number added here, nothing else changed. #1786 replaces the
    // consent page's dead `bg-primary` / `text-primary-foreground` /
    // `hover:bg-muted` classes (never in the token map: the primary button
    // had no background) with the canonical tokens. No auth change.
    pullRequests: [1347, 1786],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: [
      "/oauth/consent",
      "apps/web/app/[locale]/oauth/consent/page.tsx",
    ],
    // EXACTLY the finding set produced by
    //   BASE_SHA=origin/main PR_NUMBER=1347 node .github/scripts/product-gate.mjs
    // on 2026-08-29, after the declaration was added. Verified by running the
    // gate, not by reading the rules.
    expectedFindings: [
      { code: "not_world_state_driven", file: "/oauth/consent" },
      { code: "not_reflected_on_map", file: "/oauth/consent" },
      { code: "not_ai_controlled", file: "/oauth/consent" },
      { code: "requires_leaving_workspace", file: "/oauth/consent" },
      { code: "requires_new_page", file: "/oauth/consent" },
      { code: "ai_cannot_work_with_entity", file: "/oauth/consent" },
      { code: "world_state_cannot_control_it", file: "/oauth/consent" },
    ],
    reason:
      "OAuth 2.1 and the Supabase Authorization Path contract require a consent screen at a fixed URL, outside the workspace, that no AI may operate — the last property being the security point of the screen, not a debt. The owner ordered the minimum OAuth-server configuration on 2026-08-29; this screen is that configuration's product half. All seven answers are declared honestly and excused for this one route and nothing else.",
    resolvedBy:
      "gate-learns-auth-infrastructure-category (owner constitution decision; note aiControlled must remain 'no' for this surface permanently)",
    // Was `expiresAt: "2026-12-31"` — an agent-chosen internal date, not an owner-set term;
    // replaced by the 12-month rolling term (owner P0 2026-10-22).
    approvedAt: "2026-08-29",
    owner:
      "Owner ruling 2026-08-29 execution order §4 — 'Prepare and perform the minimum configuration required for LabourMarket.ai to act as the OAuth authorization server for MCP/ChatGPT.'",
  },

  {
    id: "work-hours-allocation-surface",
    axioms: ["A-01"],
    /**
     * WORK-HOUR ALLOCATIONS — `/dashboard/hours` (M3, PR #1344).
     *
     * OWNER APPROVAL, 2026-08-31 closure session, verbatim:
     *   "M3_MIGRATION_APPROVAL: APPROVE
     *    HOURS_PRODUCT_GATE_WAIVER: APPROVE
     *    Approval scope is limited strictly to the fresh #1344 / package 0010
     *    implementation described in the closure report."
     *
     * WHAT IS BEING EXCUSED. The surface declares three honest "no" answers:
     * it is a structured per-day hour ledger (numeric facts per worker ×
     * object × date), not yet reflected on the workspace map, not yet
     * AI-operable, and it needs its own page because a dense editable grid
     * does not fit a chat turn. The declaration refuses to claim otherwise;
     * this record excuses exactly those three answers for this one route,
     * per the /jobs precedent (the surface must not waive itself — the
     * waiver arrives WITH the owner approval, not before).
     */
    scope:
      "The manager hour-allocation surface /dashboard/hours (M3, decision package docs/DECISIONS/0010-owner-migration-decision-package-2026-08-31.md Item 2)",
    // #2101 — OWNER AUTHORISATION 2026-10-02 (task directive): the `/hours`
    // no-company state gets a link to the Work Journal; only that dead end.
    // #2159 — OWNER DECISION 2026-10-05 (option 1): the default day when no
    // `?d=` is given comes from `viewerWorkToday()` instead of the UTC day.
    // One-line correctness edit; the three waived answers are unchanged.
    // #2234 — OWNER DECISION 2026-10-09: narrowly scoped waiver for the PREMIUM
    // REDESIGN of `/dashboard/hours` — presentation only (page title, card
    // layout, empty-state next action). Data, permissions, accounting semantics
    // and the three waived answers are unchanged; no other route is covered.
    // #2526 — OWNER DIRECTIVE 2026-10-19 (task directive, verbatim: "tai kas
    // nesujungta sujungti ir sutaisyti"): the no-objects state's door opened
    // project creation, which never creates a site, so it looped back to the
    // same empty state; it now opens the existing sites form. Only that dead
    // end, like #2101; the three waived answers are unchanged.
    // #3140 — OWNER APPROVAL 2026-11-07, verbatim: "/dashboard/hours: leidžiu pridėti
    // viršuje aiškiai matomą nuorodą „Laukia patvirtinimo: N“, vedančią į patvirtinimo
    // eilę, jei N skaičiuojamas pagal realiai šiam naudotojui leidžiamas patvirtinti
    // ataskaitas. Nekeisti duomenų, teisių ar esamos patvirtinimo verslo logikos."
    // Only that link; the three waived answers are unchanged.
    pullRequests: [1344, 2101, 2159, 2234, 2526, 3140],
    // Deliberately empty — the waiver lives IN the branch whose CI must
    // honour it, so pinning the head SHA would change the head SHA.
    approvedHeadShas: [],
    // After the squash-merge the gate re-validates the whole registry on
    // `main`, so the post-merge branch run must be covered too.
    postMergeBranches: ["main"],
    files: [
      "/dashboard/hours",
      "apps/web/app/[locale]/dashboard/hours/page.tsx",
    ],
    // EXACTLY the finding set produced by
    //   BASE_SHA=origin/main PR_NUMBER=1344 node .github/scripts/product-gate.mjs
    // on 2026-08-31 (post main-merge at 371c0eaa). Verified by running the
    // gate, not by reading the rules.
    expectedFindings: [
      { code: "not_reflected_on_map", file: "/dashboard/hours" },
      { code: "not_ai_controlled", file: "/dashboard/hours" },
      { code: "requires_new_page", file: "/dashboard/hours" },
    ],
    reason:
      "The canonical row-level work-hour fact (work_hour_allocations) needs a dense per-day editing surface that cannot honestly claim map reflection or AI operability on day one. The owner reviewed package 0010 and approved both the RED migration and these three declared 'no' answers for this one route and nothing else.",
    resolvedBy:
      "hours-surface-reaches-map-and-chat (reflect allocations on the workspace map and expose an AI/chat write path, then delete this record)",
    // Was `expiresAt: "2026-12-31"` — an agent-chosen internal date, not an owner-set term;
    // replaced by the 12-month rolling term (owner P0 2026-10-22).
    approvedAt: "2026-08-31",
    owner:
      "Owner decision, 2026-08-31 closure session — 'HOURS_PRODUCT_GATE_WAIVER: APPROVE' (scope: fresh #1344 / package 0010 only).",
  },

  {
    id: "journal-photo-viewer-modal",
    axioms: ["A-01", "A-09"],
    /**
     * JOURNAL PHOTO VIEWER — components/app/journal/journal-photo-viewer.tsx
     * (PR #2026).
     *
     * OWNER APPROVAL, 2026-09-30, given in chat in answer to the gate block
     * on #2026: option "Scoped owner waiver #2026 (Recommended)" — that the
     * modal photo viewer is permitted, scoped to this PR and this file.
     *
     * WHAT IS BEING EXCUSED. The declaration states honest "no" answers: a
     * photo zoom is opened by a tap on a thumbnail, not by the conversation,
     * is not reflected on the map and cannot be operated by the World State.
     * It refuses to claim otherwise; this record excuses exactly those
     * answers for this one file.
     */
    scope:
      "The Journal day-object photo viewer — a modal image zoom over the day's own already-signed private photos (owner request 2026-09-30)",
    pullRequests: [2026],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: ["components/app/journal/journal-photo-viewer.tsx"],
    // EXACTLY the finding set produced by
    //   BASE_SHA=origin/main PR_NUMBER=2026 node .github/scripts/product-gate.mjs
    // on 2026-09-30, AFTER the declaration was added. Verified by running the
    // gate, not by reading the rules.
    expectedFindings: [
      { code: "not_world_state_driven", file: "components/app/journal/journal-photo-viewer.tsx" },
      { code: "not_reflected_on_map", file: "components/app/journal/journal-photo-viewer.tsx" },
      { code: "not_ai_controlled", file: "components/app/journal/journal-photo-viewer.tsx" },
      { code: "ai_cannot_work_with_entity", file: "components/app/journal/journal-photo-viewer.tsx" },
      { code: "world_state_cannot_control_it", file: "components/app/journal/journal-photo-viewer.tsx" },
    ],
    reason:
      "An image zoom over a private journal photo is a presentation of an already-loaded fact: it fetches, signs and stores nothing, and the assistant has no task in it. The owner asked for it explicitly and approved the waiver in chat.",
    resolvedBy:
      "a shared image viewer/lightbox component that the gate recognises as a declared primitive (then delete this record and fold the declaration into it)",
    // Was `expiresAt: "2026-12-31"` — an agent-chosen internal date, not an owner-set term;
    // replaced by the 12-month rolling term (owner P0 2026-10-22).
    approvedAt: "2026-09-30",
    owner:
      "Owner decision 2026-09-30, in chat — selected 'Scoped owner waiver #2026 (Recommended)' for the Journal photo viewer modal (scope: #2026 / journal-photo-viewer.tsx only).",
  },
  {
    id: "public-services-phone-row",
    axioms: ["A-01"],
    // Decision 0013 (accepted; kept by decision 0014 as a secondary surface): provider cards are
    // swiped. #4223 shows the existing /services results one card at a time on a phone. First
    // among the services records, for the same reason as above; one PR.
    scope:
      "The phone layout of the public service results on /services, for PR #4223 only (decision 0013)",
    pullRequests: [4223],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: [
      "/services",
      "/services/[id]",
      "apps/web/app/[locale]/(marketing)/services/page.tsx",
      "apps/web/app/[locale]/(marketing)/services/search-form.tsx",
      "apps/web/app/[locale]/(marketing)/services/[id]/page.tsx",
      "apps/web/app/[locale]/(marketing)/services/[id]/not-found.tsx",
    ],
    expectedFindings: [
      { code: "not_world_state_driven", file: "/services" },
      { code: "not_reflected_on_map", file: "/services" },
      { code: "not_ai_controlled", file: "/services" },
      { code: "requires_leaving_workspace", file: "/services" },
      { code: "requires_new_page", file: "/services" },
      { code: "world_state_cannot_control_it", file: "/services" },
      { code: "not_world_state_driven", file: "/services/[id]" },
      { code: "not_reflected_on_map", file: "/services/[id]" },
      { code: "not_ai_controlled", file: "/services/[id]" },
      { code: "requires_leaving_workspace", file: "/services/[id]" },
      { code: "requires_new_page", file: "/services/[id]" },
      { code: "world_state_cannot_control_it", file: "/services/[id]" },
    ],
    reason:
      "A pre-authentication public acquisition route cannot satisfy questions that presuppose an authenticated workspace. #4223 only changes how the existing results are laid out on a phone; this record excuses the same six answers on the two services routes for that one PR and nothing else.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    approvedAt: "2026-12-24",
    owner:
      "Decision 0013, kept by the owner's decision of 2026-07-25 (0014), and the owner's approval of this record's PR head — one PR, twelve named findings; no other authority.",
  },
  {
    id: "public-acquisition-route-services",
    axioms: ["A-01"],
    // Owner instruction 2026-11-25: public service search must return real
    // results before mandatory registration; authentication is required for
    // saving, publishing or contacting. Existing privacy permissions remain.
    // This records that explicit product decision for its implementation PR;
    // it does not inherit the /jobs waiver or approve SQL/anonymous grants.
    // The declarations honestly retain the six pre-auth workspace answers as
    // false. Product Gate measured exactly these 12 new A-01 findings after
    // both declarations were added. Prospective object history is supplied
    // by the existing private audit chain; no A-09 history finding is waived.
    scope:
      "Public personal-service search and detail before login, preserving explicit author opt-in and the existing authenticated request workflow",
    pullRequests: [3818],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: [
      "/services",
      "/services/[id]",
      "apps/web/app/[locale]/(marketing)/services/page.tsx",
      "apps/web/app/[locale]/(marketing)/services/search-form.tsx",
      "apps/web/app/[locale]/(marketing)/services/[id]/page.tsx",
      "apps/web/app/[locale]/(marketing)/services/[id]/not-found.tsx",
    ],
    expectedFindings: [
      { code: "not_world_state_driven", file: "/services" },
      { code: "not_reflected_on_map", file: "/services" },
      { code: "not_ai_controlled", file: "/services" },
      { code: "requires_leaving_workspace", file: "/services" },
      { code: "requires_new_page", file: "/services" },
      { code: "world_state_cannot_control_it", file: "/services" },
      { code: "not_world_state_driven", file: "/services/[id]" },
      { code: "not_reflected_on_map", file: "/services/[id]" },
      { code: "not_ai_controlled", file: "/services/[id]" },
      { code: "requires_leaving_workspace", file: "/services/[id]" },
      { code: "requires_new_page", file: "/services/[id]" },
      { code: "world_state_cannot_control_it", file: "/services/[id]" },
    ],
    reason:
      "The owner explicitly requires useful public service results before registration. A visitor without an authenticated workspace has no World State, map or assistant; this record excuses only those six category-mismatch answers on the two public routes. SQL, anonymous-access and migration approval remain separate and pending.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    approvedAt: "2026-11-25",
    owner:
      "Owner commercial-priority instruction 2026-11-25: real public service-search results before registration, with existing privacy and access permissions preserved (implementation: PR #3818).",
  },
  {
    id: "public-navigation-directory",
    axioms: ["A-01", "A-09"],
    scope: "The public navigation directory, which lists links to existing functions.",
    pullRequests: [3845],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: ["/navigation/[section]", "apps/web/app/[locale]/navigation/[section]/page.tsx"],
    expectedFindings: [
      { code: "not_ai_controlled", file: "/navigation/[section]" },
      { code: "not_entity_based", file: "/navigation/[section]" },
      { code: "ai_cannot_work_with_entity", file: "/navigation/[section]" },
    ],
    reason: "An unauthenticated visitor follows navigation links. This screen owns no entity, reads no user records and dispatches no assistant action.",
    resolvedBy: "Owner decision on the classification of a public navigation-only directory or retirement of this route.",
    approvedAt: "2026-11-28",
    owner: "Project owner approved only PR #3845 and these three criteria on /navigation/[section].",
  },
  {
    id: "public-acquisition-route-worker-guides",
    axioms: ["A-01"],
    scope:
      "The public worker guides at /work-abroad/[guide] (Russian and Turkish country and profession-by-country guides), as public informational content only.",
    // OWNER APPROVAL 2026-12-02, typed by hand in the coordinator chat, verbatim:
    //   "#3178 patvirtinu waiver viešam /work-abroad/[guide] maršrutui pagal
    //    /jobs ir /create-cv precedentą. Leidimas taikomas tik viešam
    //    informaciniam turiniui, nesuteikiant prieigos prie privačių naudotojų
    //    duomenų ar autentifikavimo reikalaujančių funkcijų."
    // (In English: the waiver covers the public /work-abroad/[guide] route on
    // the /jobs and /create-cv precedent; it applies to public informational
    // content only and grants no access to private user data or to functions
    // that require authentication.)
    //
    // Measured, not reasoned: `BASE_SHA=origin/main PR_NUMBER=3178 node
    // .github/scripts/product-gate.mjs` reports exactly ONE finding on this
    // route, `not_ai_controlled`. The other five pre-auth answers are already
    // excused as notices by the route's owner-ruled A-14 block, and A-14 never
    // excuses `aiControlled`, which is why this record exists.
    //
    // The owner's limit is enforced by a guard, not only stated here:
    // `scoped-owner-waiver.test.ts` fails if the guide page or the guide
    // modules import a database client, an auth or session reader, or any
    // server action. A guide that reads private data or needs a sign-in is
    // outside this waiver and must go back to the owner.
    pullRequests: [3178],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: ["/work-abroad/[guide]", "apps/web/app/[locale]/(marketing)/work-abroad/[guide]/page.tsx"],
    expectedFindings: [{ code: "not_ai_controlled", file: "/work-abroad/[guide]" }],
    reason:
      "A pre-authentication public guide has no workspace and no assistant to be driven by. This record excuses only the one aiControlled answer on this one route; the page reads no private user data and requires no authentication.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    approvedAt: "2026-12-02",
    owner:
      "Project owner, 2026-12-02 (chat, typed by hand): waiver for the public /work-abroad/[guide] route on the /jobs and /create-cv precedent, public informational content only, no access to private user data or authenticated functions (PR #3178).",
  },
  {
    id: "public-audience-pages-education-service-providers",
    axioms: ["A-01"],
    /**
     * PUBLIC AUDIENCE PAGES — `/for-education` and `/for-service-providers`.
     *
     * OWNER APPROVAL, 2026-11-13, verbatim (Lithuanian, the owner's own words):
     *   "Tvirtinu A-01 išimtį tik šiems LabourMarket.ai viešiesiems puslapiams:
     *    - "/for-education" - "/for-service-providers"
     *    PR #3307, dabartinis head "ec0681eb3"."
     *   "Leidžiu į "owner-waivers.mjs" įrašyti vieną aiškiai apribotą išimtį,
     *    apimančią tik šiuos du maršrutus, 12 nurodytų radinių ir A-01 aksiomą."
     *   "A-01 IŠIMTIS PATVIRTINTA."
     * and the conditions attached, equally binding:
     *   1. it must not weaken the product gate or any other safety check;
     *   2. it holds for no other page and no other finding;
     *   3. the full CI, the tests and the production build run after the change;
     *   4. any other error that remains is NOT worked around;
     *   5. the launch register (#3265) records the reason, scope and approval;
     *   6. it grants NO permission to merge or deploy PR #3307.
     * The owner also set the purpose it serves: the two pages "must clearly
     * explain the real benefit of LabourMarket.ai, not artificially imitate
     * functions merely to pass the product gate".
     *
     * The surfaces themselves were ordered by the owner the same day ("Sukurti
     * "/for-education" puslapį mokykloms, kolegijoms ir universitetams",
     * "Sukurti "/for-service-providers" puslapį"). That order built the pages;
     * THIS approval, given separately and explicitly after the gate stopped the
     * PR at head ec0681eb3, is what excuses the findings. It inherits nothing
     * from the /create-cv or public-job-board records.
     *
     * WHAT IS EXCUSED — the same category error as those two records, not the
     * axiom. A-01's questions describe a surface INSIDE the authenticated
     * workspace. These pages are read by a visitor with no account: no World
     * State, no map, no assistant, no workspace, and by definition a new page.
     * `surface-registry.ts` records all six answers as "no" rather than
     * rewriting them to green (A-06 forbids that lie).
     *
     * WHY IT IS BOUNDED. Twelve findings, exactly: six codes on each of two
     * routes, axiom A-01, PR #3307. A thirteenth finding anywhere — on these
     * routes included — is not covered and blocks the run. No other route, PR
     * or axiom inherits anything. `approvedHeadShas` stays empty for the reason
     * this file's header gives (writing the SHA down changes the SHA); the
     * owner-reviewed head is recorded above. `postMergeBranches` only keeps
     * `main` from blocking itself IF the owner later merges the PR — it is not
     * a merge permission.
     */
    scope:
      "The public audience pages /for-education and /for-service-providers (owner approval 2026-11-13, PR #3307)",
    pullRequests: [3307],
    approvedHeadShas: [],
    postMergeBranches: ["main"],
    files: [
      "/for-education",
      "/for-service-providers",
      "apps/web/app/[locale]/(marketing)/for-education/page.tsx",
      "apps/web/app/[locale]/(marketing)/for-service-providers/page.tsx",
    ],
    expectedFindings: [
      { code: "not_world_state_driven", file: "/for-education" },
      { code: "not_reflected_on_map", file: "/for-education" },
      { code: "not_ai_controlled", file: "/for-education" },
      { code: "requires_leaving_workspace", file: "/for-education" },
      { code: "requires_new_page", file: "/for-education" },
      { code: "world_state_cannot_control_it", file: "/for-education" },
      { code: "not_world_state_driven", file: "/for-service-providers" },
      { code: "not_reflected_on_map", file: "/for-service-providers" },
      { code: "not_ai_controlled", file: "/for-service-providers" },
      { code: "requires_leaving_workspace", file: "/for-service-providers" },
      { code: "requires_new_page", file: "/for-service-providers" },
      { code: "world_state_cannot_control_it", file: "/for-service-providers" },
    ],
    reason:
      "A pre-authentication public audience page cannot satisfy questions that presuppose an authenticated workspace. The owner ordered both pages and then approved this exception explicitly; the honest declarations answer all six 'no'; this record excuses those twelve answers for these two routes and nothing else.",
    resolvedBy: "gate-learns-public-acquisition-route-category (owner constitution decision)",
    approvedAt: "2026-11-13",
    owner:
      "Owner approval 2026-11-13 — A-01 exception for /for-education and /for-service-providers only, PR #3307, twelve named findings; no merge or deploy permission.",
  },
];

/**
 * The last valid day (inclusive ISO date) of a waiver as of `today`.
 *
 * An owner-set term (`ownerSetExpiresAt`) is kept exactly as the owner set it.
 * Otherwise the waiver holds the 12-month rolling internal term from
 * `approvedAt` (owner P0 2026-10-22) — the end of the CURRENT term, so it
 * never lapses by the calendar alone. An unreadable `approvedAt` returns
 * `null`, which the caller treats as expired (fail closed).
 */
export function waiverValidUntil(w, today) {
  if (typeof w.ownerSetExpiresAt === "string" && w.ownerSetExpiresAt.length > 0) {
    return w.ownerSetExpiresAt;
  }
  const approved = String(w.approvedAt ?? "");
  if (!/^\d{4}-\d{2}-\d{2}/.test(approved) || Number.isNaN(new Date(approved).getTime())) return null;
  const end = rollingInternalExpiryIso(approved, new Date(`${today}T00:00:00.000Z`));
  // The term ends at the anniversary instant; the last fully valid day is the one before.
  return new Date(new Date(end).getTime() - 86_400_000).toISOString().slice(0, 10);
}

/** This file's repository path — the self-grant rule below checks it. */
export const WAIVER_FILE = ".github/scripts/owner-waivers.mjs";

/** Canonical JSON (object keys sorted) — two records are the same record only if every field is. */
function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * BASE-BRANCH WAIVERS ONLY (owner order 2026-12-05, §1.14 P11).
 *
 * The waivers of `headWaivers` that exist, record for record, in `baseWaivers`
 * (the list read from the pull request's base commit). A waiver the PR adds or
 * edits is dropped; a waiver the PR removes stays removed. An unreadable base
 * list (`null`) yields no waivers at all — fail closed.
 */
export function waiversOnBase(headWaivers, baseWaivers) {
  if (!Array.isArray(baseWaivers) || !Array.isArray(headWaivers)) return [];
  const onBase = new Set(baseWaivers.map(canonicalJson));
  return headWaivers.filter((w) => onBase.has(canonicalJson(w)));
}

/** Is this ONE finding excused? Every constraint must hold. */
export function decideWaiver(finding, ctx, waivers = SCOPED_OWNER_WAIVERS) {
  const no = (rejection, detail) => ({ waived: false, waiver: null, rejection, detail });

  const candidates = waivers.filter((w) =>
    w.expectedFindings.some((e) => e.code === finding.code && e.file === finding.what),
  );
  if (candidates.length === 0) {
    return no("no-waiver", `no waiver names ${finding.code} on ${finding.what}`);
  }

  for (const w of candidates) {
    if (String(w.owner ?? "").trim().length < 3) {
      return no("no-waiver", `${w.id} carries no recorded owner approval`);
    }
    if (!w.axioms.includes(finding.axiom)) {
      return no("axiom-not-waivable", `${w.id} does not cover axiom ${finding.axiom}`);
    }
    if (!w.files.includes(finding.what)) {
      return no("file-not-covered", `${w.id} does not cover file ${finding.what}`);
    }
    const until = waiverValidUntil(w, ctx.today);
    if (until === null || ctx.today > until) {
      return no(
        "expired",
        until === null
          ? `${w.id} has no readable approvedAt — fail closed; resolve ${w.resolvedBy}`
          : `${w.id} expired on ${until} (owner-set term) — remove it and resolve ${w.resolvedBy}`,
      );
    }
    // A run may carry this finding for exactly three reasons.
    const branches = w.postMergeBranches ?? [];
    const isListedPr = ctx.pullRequest !== null && w.pullRequests.includes(ctx.pullRequest);
    const isPostMergeBranch = ctx.pullRequest === null && !!ctx.branch && branches.includes(ctx.branch);
    // (3) PRE-EXISTING DEBT. Once a waived PR merges, the violation lives in the
    //     base branch and the gate — which validates the registry as a whole,
    //     not just the diff — reports it on EVERY later PR. Holding an unrelated
    //     PR responsible for a finding its diff never touched would make the
    //     merged waiver a permanent block on the whole repository, which is the
    //     very failure this mechanism exists to remove. So: if the PR does not
    //     touch any waived file, the finding is not its doing.
    //
    //     This does NOT let a new change inherit the exception. The subset rule
    //     still blocks any NEW finding, and the moment a PR does touch a waived
    //     file it must be one of the listed PRs.
    const touchesWaivedFile =
      ctx.changedFiles === null ||
      w.files.some((f) => ctx.changedFiles.some((c) => c.endsWith(f)));
    const isUnrelatedPr = ctx.pullRequest !== null && !isListedPr && !touchesWaivedFile;

    // SELF-GRANT (owner order 2026-12-05, §1.14 P11): a waiver may never be
    // added or edited in the same pull request it waives. The record must
    // reach the base branch first, through its own owner-gated PR (this file
    // is a protected mechanism in .github/protected-paths.json). Unknown
    // changed files are treated as touching this file — the cautious direction.
    const editsWaiverFile =
      ctx.changedFiles == null || ctx.changedFiles.some((c) => c.endsWith(WAIVER_FILE));
    if (isListedPr && editsWaiverFile) {
      return no(
        "self-granted",
        `${w.id} lists PR ${ctx.pullRequest}, and that PR changes ${WAIVER_FILE}: a waiver cannot be added or edited in the PR it waives — merge it first through its own owner-gated PR`,
      );
    }

    if (!isListedPr && !isPostMergeBranch && !isUnrelatedPr) {
      return no(
        "pr-not-covered",
        `${w.id} covers PR ${w.pullRequests.join(", ")}${
          branches.length > 0 ? ` and branch ${branches.join(", ")}` : ""
        }; this run is ${
          ctx.pullRequest !== null
            ? `PR ${ctx.pullRequest}, and it MODIFIES ${w.files.join(", ")}`
            : ctx.branch
              ? `branch ${ctx.branch}`
              : "not a PR"
        }`,
      );
    }
    if (
      w.approvedHeadShas.length > 0 &&
      ctx.headSha !== null &&
      !w.approvedHeadShas.includes(ctx.headSha)
    ) {
      return no("sha-not-covered", `${w.id} does not cover head ${ctx.headSha}`);
    }
    return {
      waived: true,
      waiver: w,
      rejection: null,
      detail: `${w.id} — ${w.scope}, until ${until}, removed by ${w.resolvedBy}`,
    };
  }
  return no("no-waiver", "no candidate waiver applied");
}

/**
 * Decide the WHOLE run.
 *
 * The subset rule is the teeth: a waiver excuses the exact finding set the
 * owner reviewed and nothing else. One extra violation — anywhere, including
 * on a waived file — and the run is unwaived again.
 */
export function evaluateFindings(findings, ctx, waivers = SCOPED_OWNER_WAIVERS) {
  const waivedFindings = [];
  const blockingFindings = [];
  for (const f of findings) {
    const decision = decideWaiver(f, ctx, waivers);
    if (decision.waived) waivedFindings.push({ finding: f, decision });
    else blockingFindings.push({ finding: f, decision });
  }
  return { pass: blockingFindings.length === 0, waivedFindings, blockingFindings };
}

/** The run context the gate builds from its environment. */
export function waiverContextFromEnv(env = process.env, now = new Date()) {
  const fromRef = /refs\/pull\/(\d+)\//.exec(env.GITHUB_REF ?? "")?.[1];
  const pr = env.PR_NUMBER || fromRef || null;
  // `refs/heads/main` → "main". Only used for the post-merge case above.
  const branch =
    env.GATE_BRANCH ||
    /refs\/heads\/(.+)$/.exec(env.GITHUB_REF ?? "")?.[1] ||
    null;
  return {
    pullRequest: pr === null ? null : Number(pr),
    branch,
    headSha: env.PR_HEAD_SHA || null,
    today: (env.GATE_TODAY || now.toISOString()).slice(0, 10),
    // Filled by the gate from its own diff. `null` means "unknown", which is
    // treated as "touches everything" — the cautious direction.
    changedFiles: null,
  };
}
