import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { activeLocales } from "@/lib/i18n/config";
import {
  SPINE_SIGNALS,
  buildSpineNotifications,
  type SpineCounts,
} from "@/lib/notifications/spine-signals";
import {
  getDashboardModule,
  moduleAttentionSignalsAreValid,
} from "@/lib/dashboard/dashboard-module-registry";

/**
 * Job Recommendation Engine surfacing guard (Sprint v2 §4).
 *
 * Extends the §19 guard family (fit-not-rating.test.ts): every surfaced fit
 * must carry the canonical basis form — the matched/total counts WITH the
 * confirmed-vs-declared share — and the aggregate "new matching jobs"
 * notification must stay ONE count-gated row (never per-job spam, never a
 * context-free percentage). Also pins the seen-model wiring (rendering IS
 * the read event) and the owner-gated migration's shape.
 */

const APP = join(__dirname, "..", "..");
const REPO = join(APP, "..", "..");
const read = (rel: string): string => readFileSync(join(APP, rel), "utf8");

const resolveKey = (msgs: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>(
    (node, k) =>
      node && typeof node === "object"
        ? (node as Record<string, unknown>)[k]
        : undefined,
    msgs,
  );

const ZERO: SpineCounts = {
  unreadConversations: 0,
  pendingIncomingServiceRequests: 0,
  serviceRequestResponsesNew: 0,
  serviceRequestUpdatesNew: 0,
  pendingIncomingBookings: 0,
  bookingResponsesNew: 0,
  pendingInvitations: 0,
  pendingMembershipInvitations: 0,
  openTaskAttention: 0,
  newJobMatches: 0,
  pendingAbsenceReviews: 0,
  pendingConnectionInvites: 0,
  sharedRequestsAwaitingOffer: 0,
  openCandidateOffers: 0,
  openTeamOffers: 0,
  purchaseRequestsToAnswer: 0,
  purchaseHandoversToMark: 0,
};

/* W3 row 5: the compact recommendation surface is no longer a card on the
 * second dashboard — it is the `opportunities` RESULT. Same canonical use
 * case, same §19 basis form, same "rendering IS the read event" rule, so the
 * guards below simply follow it to its new home. */
const RESULT = read("components/app/workspace/opportunities-result.tsx");
const JOURNAL_BLOCK = read("components/app/journal-job-context.tsx");

describe("§19 form — recommendation copy always carries counts + confirmed share", () => {
  for (const loc of activeLocales) {
    it(`${loc}: basis copy has {matched}+{total}+{confirmed}; notification has no bare %`, () => {
      const msgs = JSON.parse(read(`messages/${loc}.json`)) as unknown;

      // Compact basis (dashboard card + journal block) — the §19 canonical
      // form: count share AND confirmed share, inseparable.
      const compact = resolveKey(
        msgs,
        "opportunities.recommendations.basisCompact",
      );
      expect(typeof compact).toBe("string");
      for (const part of ["{matched}", "{total}", "{confirmed}"]) {
        expect(compact, `${loc}: basisCompact must carry ${part}`).toContain(
          part,
        );
      }

      // Board basis stays aligned (same three components — one canonical form
      // across the card and the 978-line board).
      const boardBasis = resolveKey(msgs, "opportunities.skillMatch.basis");
      expect(typeof boardBasis).toBe("string");
      for (const part of ["{matched}", "{total}", "{confirmed}"]) {
        expect(boardBasis, `${loc}: skillMatch.basis must carry ${part}`).toContain(
          part,
        );
      }

      // The aggregate notification is a count-gated label — it must never
      // smuggle a context-free percentage (§19: no % without its basis).
      const notif = resolveKey(
        msgs,
        "auth.notifications.types.new_job_matches",
      );
      expect(typeof notif === "string" && notif.trim().length > 0).toBe(true);
      expect(notif as string).not.toMatch(/%/);

      // Card copy exists in every locale (the activity centre's read-semantics
      // lines were removed by the owner rule 2026-12-20).
      for (const key of [
        // `auth.dashboard.jobsCard.*` used to be listed here. The card it
        // named died with the second dashboard (W3 Package 4) and the copy
        // was removed by the worker mobile IA slice (2026-09-13 §4: dead
        // copy) — a guard is not a consumer, so it no longer pins it.
        "opportunities.recommendations.newBadge",
        "opportunities.recommendations.salaryWithin",
        "opportunities.recommendations.salaryNegotiable",
        "opportunities.recommendations.journalTitle",
        "opportunities.recommendations.journalLine",
      ]) {
        const v = resolveKey(msgs, key);
        expect(
          typeof v === "string" && (v as string).trim().length > 0,
          `${loc}: missing ${key}`,
        ).toBe(true);
      }

      // Honesty (§7): journal support is evidence-support, never
      // verification — the connection line must not claim "confirmed".
      const journalLine = resolveKey(
        msgs,
        "opportunities.recommendations.journalLine",
      ) as string;
      expect(journalLine.toLowerCase()).not.toMatch(
        /patvirtino|confirmed the skill|bevestigde|bestätigte|подтвердила/,
      );
    });
  }

  it("the result renders the basis through basisCompact with all three params", () => {
    expect(RESULT).toMatch(/basisCompact/);
    expect(RESULT).toMatch(/opportunities-match-basis/);
    expect(RESULT).toMatch(/matched: match\.basis\.matchedTotal/);
    expect(RESULT).toMatch(/total: match\.basis\.needTotal/);
    expect(RESULT).toMatch(/confirmed: match\.basis\.matchedConfirmed/);
    // Never a standalone percentage in the result.
    expect(RESULT).not.toMatch(/basis\.pct/);
  });

  it("the journal block renders the same basis form", () => {
    expect(JOURNAL_BLOCK).toMatch(/basisCompact/);
    expect(JOURNAL_BLOCK).toMatch(/matched: rec\.basis\.matchedTotal/);
    expect(JOURNAL_BLOCK).toMatch(/total: rec\.basis\.needTotal/);
    expect(JOURNAL_BLOCK).toMatch(/confirmed: rec\.basis\.matchedConfirmed/);
    expect(JOURNAL_BLOCK).not.toMatch(/basis\.pct/);
  });
});

describe("aggregate anti-spam notification (one signal, never per-job rows)", () => {
  it("exactly ONE job-match signal exists in the catalogue", () => {
    const jobSignals = SPINE_SIGNALS.filter((s) =>
      s.id.includes("job"),
    );
    expect(jobSignals.map((s) => s.id)).toEqual(["new-job-matches"]);
    expect(jobSignals[0].type).toBe("new_job_matches");
    expect(jobSignals[0].href).toBe("/dashboard/opportunities?view=new-matches#unseen-job-matches");
    // No featureKey: opportunities is not a primary-nav tab — the badge
    // stays card-level (module registry), never a nav badge.
    expect(jobSignals[0].featureKey).toBeUndefined();
  });

  it("renders and marks only the list returned by the unseen recommendation reader", () => {
    const board = read("app/[locale]/dashboard/opportunities/page.tsx");
    const view = board.slice(board.indexOf('if (sp.view === "new-matches")'), board.indexOf('const tSkill = await getTranslations("skillNames");', board.indexOf('if (sp.view === "new-matches")')));
    expect(view).toContain("loadUnseenMarketplaceMatches()");
    expect(view).toContain("result.matches.map");
    expect(view).toContain("requestIds={result.matches.map((match) => match.requestId)}");
    expect(view).not.toContain("externalVacancies");
  });

  it("zero unseen matches → no row; N unseen → ONE aggregate row with count N", () => {
    expect(buildSpineNotifications(ZERO, "worker")).toEqual([]);
    const rows = buildSpineNotifications(
      { ...ZERO, newJobMatches: 3 },
      "worker",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "new-job-matches",
      type: "new_job_matches",
      count: 3,
      href: "/dashboard/opportunities?view=new-matches#unseen-job-matches",
    });
  });

  it("the opportunities module card carries the SAME spine count (registry-driven badge)", () => {
    const m = getDashboardModule("opportunities");
    expect(m.attentionSignalIds).toEqual(["new-job-matches"]);
    expect(moduleAttentionSignalsAreValid(m)).toBe(true);
  });

  it("the spine count loads from the ONE canonical marketplace use case", () => {
    const spine = read("lib/notifications/spine.ts");
    expect(spine).toMatch(
      /import \{ getNewMarketplaceMatchCount \} from "@\/lib\/marketplace\/worker-opportunities"/,
    );
    expect(spine).toMatch(/getNewMarketplaceMatchCount\(\)/);
  });

  it("the spine count never pays for the external supply reads (production 2026-10-15)", () => {
    // Every dashboard page renders the spine. The count is derived from the
    // platform's own demand only, so it must read the board WITHOUT the
    // external public-source ads (the heaviest reads on the largest table).
    const use = read("lib/marketplace/worker-opportunities.ts");
    expect(use).toMatch(/return await loadUnseenRecommendationCount\(\)/);
    const model = read("lib/opportunities/recommendations.ts");
    expect(model).toMatch(
      /loadUnseenRecommendations = cache\([\s\S]*?loadWorkerPlatformDemand\(\)[\s\S]*?deriveJobRecommendations\(board\.opportunities, seen, Date\.now\(\)\)\.filter\(\(match\) => match\.unseen\)/,
    );
    const loader = read("lib/opportunities/load-worker-opportunities.ts");
    expect(loader).toMatch(/loadWorkerPlatformDemand\(\)[\s\S]*?loadBoard\(undefined, false\)/);
    expect(loader).toMatch(/readExternalSupply\s*\?\s*loadExternalVacancyCards\(/);
  });

  it("the read model reuses the canonical pipeline — no second engine", () => {
    const model = read("lib/opportunities/recommendations.ts");
    expect(model).toMatch(/loadWorkerOpportunities/);
    const pure = read("lib/opportunities/recommendations-model.ts");
    expect(pure).toMatch(/from "@\/lib\/market\/match-v1"/);
    expect(pure).toMatch(/compareMatches/);
    // The pure model never CALLS the engine (comment mentions allowed —
    // strip them first, same convention as the module-registry guard).
    const pureCode = pure
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
    expect(pureCode).not.toMatch(/matchWorkerToNeed/);
  });
});

describe("shown model — rendering a recommendation IS the read event", () => {
  /* Stage B: the shown/seen path is owned by the canonical marketplace use
   * case. The surface-by-surface wiring and the "shown, never merely loaded"
   * rule live in canonical-marketplace-use-case.test.ts; these cases only pin
   * that each recommendation surface still reports what it rendered. */
  it("the opportunities board reports the rows it actually renders", () => {
    const page = read("app/[locale]/dashboard/opportunities/page.tsx");
    expect(page).toMatch(/<OpportunitiesShownMarker/);
  });

  it("the opportunities result and the journal block report their shown rows", () => {
    expect(RESULT).toMatch(/<OpportunitiesShownMarker/);
    expect(JOURNAL_BLOCK).toMatch(/<OpportunitiesShownMarker/);
  });

  it("the store vocabulary lives ONLY in the repository", () => {
    const lib = read("lib/opportunities/seen.ts");
    expect(lib).toMatch(/mark_worker_opportunities_seen_v1/);
    expect(lib).toMatch(/worker_opportunity_seen/);
  });

  /**
   * W3 row 5 — the capability MOVED, and this is the pin that says so.
   *
   * The old assertion was "the second dashboard mounts the card". W3
   * Package 4 then deleted `/dashboard/advanced` outright (the deletion
   * ratchet owns that absence), so the surviving half of the pin is the one
   * that matters: the result surface renders the recommendations.
   */
  it("the recommendation surface lives in the workspace result panel", () => {
    const body = read("components/app/workspace/result-body.tsx");
    expect(body).toMatch(/case "opportunities":/);
    expect(body).toMatch(/<OpportunitiesResult/);
  });

  it("the result enters through the canonical marketplace use case only", () => {
    // No second engine, no direct recommendations import, no RPC or table
    // vocabulary on a surface.
    expect(RESULT).toMatch(/loadOpportunitiesResultAction/);
    expect(RESULT).not.toMatch(/lib\/opportunities\/recommendations/);
    expect(RESULT).not.toMatch(/lib\/opportunities\/seen/);
    expect(RESULT).not.toMatch(/\.rpc\(/);
    expect(RESULT).not.toMatch(/worker_opportunity_seen/);
  });

  it("every reason for having no rows is a DISTINCT state, never one emptiness", () => {
    // A card could render nothing when the gated demand source was unapplied;
    // a result the person asked for may not. The three cases must stay apart.
    expect(RESULT).toMatch(/opportunities-unavailable/);
    expect(RESULT).toMatch(/opportunities-no-worker/);
    expect(RESULT).toMatch(/opportunities-empty/);
    // …and a failed read is never one of them.
    expect(RESULT).toMatch(/opportunities-error/);
    expect(RESULT).toMatch(/opportunities-retry/);
  });

  it("the journal page mounts the context block at ONE insertion point", () => {
    const journal = read("app/[locale]/dashboard/journal/page.tsx");
    const mounts = journal.match(/<JournalJobContext/g) ?? [];
    expect(mounts).toHaveLength(1);
    // Streamed behind its own boundary (phone LCP 2026-12-02): its slow
    // opportunity read must never hold back the rest of the journal.
    expect(journal).toMatch(/<Suspense fallback=\{null\}>\s*<JournalJobContext/);
  });
});

describe("owner-gated seen migration is shaped right (not applied from repo)", () => {
  const MIG_REL = join(
    REPO,
    "supabase",
    "migrations",
    "20260714170000_worker_opportunity_seen_v1.sql",
  );
  const DOWN_REL = join(
    REPO,
    "supabase",
    "rollbacks",
    "20260714170000_worker_opportunity_seen_v1.down.sql",
  );

  it("migration + paired rollback files exist", () => {
    expect(existsSync(MIG_REL)).toBe(true);
    expect(existsSync(DOWN_REL)).toBe(true);
  });

  it("migration is draft-gated, owner-only RLS, RPC-only writes", () => {
    const sql = readFileSync(MIG_REL, "utf8");
    expect(sql).toMatch(/DO NOT APPLY automatically/);
    expect(sql).toMatch(/primary key \(profile_id, customer_request_id\)/);
    expect(sql).toMatch(/enable row level security/);
    expect(sql).toMatch(/profile_id = auth\.uid\(\) or public\.is_admin\(\)/);
    // Exactly ONE policy — SELECT only (writes stay RPC-only).
    const policies = sql.match(/create policy/g) ?? [];
    expect(policies).toHaveLength(1);
    expect(sql).toMatch(/for select/);
    expect(sql).toMatch(
      /revoke insert, update, delete on public\.worker_opportunity_seen from authenticated/,
    );
    expect(sql).toMatch(/mark_worker_opportunities_seen_v1/);
    expect(sql).toMatch(/security definer/);
    expect(sql).toMatch(/set search_path = public/);
    // -- DOWN reference so the rollback pairing is explicit in-file.
    expect(sql).toMatch(/-- DOWN/);
  });

  it("APPLIED_LEDGER carries the deferred entry", () => {
    const ledger = readFileSync(join(REPO, "docs", "APPLIED_LEDGER.md"), "utf8");
    expect(ledger).toContain("20260714170000_worker_opportunity_seen_v1.sql");
  });
});

describe("no worker-initiated apply/contact CTA (platform workflow only)", () => {
  // Strip comments first — the honest doc comment NAMES the banned pattern
  // ("deliberately NO apply/contact CTA") without being one (same convention
  // as fit-not-rating.test.ts).
  const stripComments = (s: string): string =>
    s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

  /**
   * The rule this guard protects is "no worker-initiated apply/contact CTA —
   * the platform workflow only". It used to also forbid the canonical
   * `WorkerInterestButton` on the compact surface, because that surface was a
   * passive dashboard CARD in a grid and acting belonged on the board.
   *
   * W3 changed what the compact surface IS. The Context Panel result is the
   * successor to the CHAT's answer, not to the dashboard card — and the chat's
   * answer always carried the interest control. Consolidating the two
   * renderers into one would otherwise have silently deleted a capability the
   * conversation already had, which is the opposite of the intent.
   *
   * So the interest control is allowed HERE and nowhere else new, and the
   * apply/contact ban is untouched on both surfaces. Expressing interest is a
   * canonical in-platform signal with one write path; "apply" and
   * "contact-employer" remain the things no compact surface may offer.
   */
  it("neither surface offers apply/contact", () => {
    for (const src of [RESULT, JOURNAL_BLOCK].map(stripComments)) {
      expect(src).not.toMatch(/contact-employer/i);
      expect(src).not.toMatch(/\bapply\b/i);
    }
  });

  it("the journal block stays read-only — it is a context block, not an answer", () => {
    expect(stripComments(JOURNAL_BLOCK)).not.toMatch(/WorkerInterestButton/);
  });

  it("the result acts through the ONE canonical interest control, never its own", () => {
    // Not a second button, not a local state machine, not a second write path.
    expect(RESULT).toMatch(/WorkerInterestButton/);
    expect(RESULT).not.toMatch(/expressInterestAction|interest-actions/);
  });
});
