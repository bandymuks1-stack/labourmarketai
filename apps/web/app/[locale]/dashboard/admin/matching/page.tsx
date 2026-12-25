import { setRequestLocale, getTranslations } from "next-intl/server";
import { PageBack } from "@/components/app/premium/page-back";

import { Link } from "@/lib/i18n/navigation";
import { requireSuperadmin } from "@/lib/auth/superadmin";
import {
  listWorkbench,
  listTeamsForMatching,
  type DemandRow,
  type SupplyWorkerRow,
} from "@/lib/admin/matching-workbench";
import {
  MatchingWorkbenchReview,
  type MatchingReviewLabels,
} from "@/components/app/matching-workbench-review";
import { filterSupply } from "@/lib/admin/supply-filter";
import { computeContextFit } from "@/lib/market/fit";
import { matchWorkerToNeed, compareMatches } from "@/lib/market/match-v1";
import { matchTeamToNeed } from "@/lib/market/match-team-v1";
import {
  MatchTierExplanation,
  type MatchTierLabels,
} from "@/components/app/match-tier-explanation";
import { StructureNeedForm } from "@/components/app/structure-need-form";
import { openDirectConversationAction } from "@/lib/communication/open-conversation-action";
import type { DarkListboxOption } from "@/components/ui/DarkListbox";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/admin/matching");


/**
 * Phase 3.2 — Human-Run Matching Workbench (Marketplace v1 heart, product
 * plan §8). Open demand (`customer_requests`, the one canonical intake) next
 * to the worker supply; a HUMAN joins them and records the decision + a
 * feedback note. No automatic matching, no scoring, no AI suggestions.
 *
 * Server-side gate: requireSuperadmin(locale) is the FIRST awaited call.
 * Reads + the match write both ride the EXISTING RLS (admin) — no migration,
 * no new table (decision lives in payload.match_log, append-only).
 *
 * UI: TASK 07.4 final skin — the DRAFT board (living-arena, FUT draft
 * energy): demand and supply as arena cards, supply rows as mini player
 * cards. The decision stays 100% human — no scoring, no ranking, no
 * auto-pick; mobile-first stack.
 */

function initialsOf(name: string | null): string {
  if (!name) return "•";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "•";
}

const STATUS_TONE: Record<string, string> = {
  submitted: "border-brand-blue/40 bg-brand-blue/5 text-brand-blue",
  in_review: "border-state-warning/40 bg-state-warning/5 text-state-warning",
  needs_followup:
    "border-state-warning/40 bg-state-warning/5 text-state-warning",
  approved: "border-state-success/40 bg-state-success/5 text-state-success",
};

const AVAILABILITY_KEYS = ["available", "busy", "unavailable"] as const;

export default async function AdminMatchingWorkbenchPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    country?: string;
    availability?: string;
    confirmed?: string;
    profession?: string;
    located?: string;
  }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireSuperadmin(locale);
  const {
    country: filterCountry,
    availability: filterAvailability,
    confirmed: filterConfirmedRaw,
    profession: filterProfession,
    located: filterLocatedRaw,
  } = await searchParams;
  // The league counts people by where they ARE; its links ask for the same.
  const locatedOnly = filterLocatedRaw === "1";
  // Trust→visibility (S4 item 5): a FACTUAL signal filter — workers with ≥1
  // manager-confirmed skill. Never an invented numeric rating.
  const filterConfirmed = filterConfirmedRaw === "1";

  const t = await getTranslations("admin.matching");
  const tProf = await getTranslations("professions");
  // Contract-v2 criterion vocabulary is localized ONCE, in the shared
  // opportunities.discovery namespace (same explanation codes as scouting).
  const tCrit = await getTranslations("opportunities.discovery.criterion");
  const tDiscTiers = await getTranslations("opportunities.discovery.tiers");
  const result = await listWorkbench(locale);

  const demand: readonly DemandRow[] =
    result.kind === "ok" ? result.demand : [];
  const supply: readonly SupplyWorkerRow[] =
    result.kind === "ok" ? result.supply : [];
  const visibleSupply = filterSupply(supply, {
    country: filterCountry ?? null,
    availability: filterAvailability ?? null,
    locatedOnly,
  })
    // Factual visibility signal — never a score (doctrine §7).
    .filter((w) => !filterConfirmed || w.skillsConfirmed > 0)
    // Factual profession filter (slug membership, no ranking).
    .filter((w) => !filterProfession || w.professionSlugs.includes(filterProfession));
  const supplyById = new Map(supply.map((w) => [w.id, w]));

  // Wagon 4: read teams ONLY when a team-target demand is on the board.
  const hasTeamTargets = demand.some((d) => {
    const ts = d.matchNeed?.structuredV2?.target_supply;
    return ts === "team" || ts === "multiple_workers";
  });
  const teamsRead = hasTeamTargets ? await listTeamsForMatching() : null;

  const criterionLabel = (c: string): string =>
    (tCrit.has(c as never) ? tCrit(c as never) : c);
  const tierLabels: MatchTierLabels = {
    blockingTitle: tDiscTiers("blocking"),
    strengthsTitle: tDiscTiers("strengths"),
    negotiablesTitle: tDiscTiers("negotiables"),
    missingTitle: tDiscTiers("missing"),
    criterionLabel,
    missingLabel: (side, label) =>
      side === "worker"
        ? t("missing.worker", { criterion: label })
        : t("missing.demand", { criterion: label }),
    // Tier provenance (Wagon 4): author-tiered criteria say so.
    authorMarkedLabel: t("engine.authorMarked"),
  };
  const escoLabel = (uri: string): string =>
    (result.kind === "ok" ? result.escoLabelsByUri[uri] : undefined) ??
    uri.split("/").pop() ??
    uri;
  const migrationNeeded = result.kind === "needs-migration";
  const loadError = result.kind === "error" ? result.message : null;

  const professionLabel = (slug: string): string => {
    try {
      return tProf(slug);
    } catch {
      return slug;
    }
  };

  const workerOptions: DarkListboxOption[] = supply.map((w) => ({
    value: w.id,
    label: `${w.displayName ?? t("supply.unnamed")} · ${
      w.professionSlugs.length > 0
        ? w.professionSlugs.map(professionLabel).join(", ")
        : t("supply.noProfession")
    }`,
  }));

  const reviewLabels: MatchingReviewLabels = {
    workerLabel: t("match.workerLabel"),
    workerPlaceholder: t("match.workerPlaceholder"),
    noteLabel: t("match.noteLabel"),
    notePlaceholder: t("match.notePlaceholder"),
    recordInReview: t("match.recordInReview"),
    recordFollowup: t("match.recordFollowup"),
    recordApproved: t("match.recordApproved"),
    statusSaved: t("result.saved"),
    statusNotAdmin: t("result.notAdmin"),
    statusInvalid: t("result.invalid"),
    statusNotFound: t("result.notFound"),
    statusNeedsMigration: t("result.needsMigration"),
    statusError: t("result.error"),
  };

  return (
    <div className="flex flex-col gap-6" data-testid="admin-matching-workbench">
      <header className="flex flex-col gap-1">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("eyebrow")}
        </p>
        <PageTitle>{t("title")}</PageTitle>
        <p className="text-sm text-text-secondary">{t("subtitle")}</p>
        {/* Honest method statement — the match is a human decision. */}
        <p
          className="mt-1 rounded-md border border-brand-blue/30 bg-brand-blue/5 px-3 py-2 text-xs text-text-secondary"
          data-testid="admin-matching-human-note"
        >
          {t("humanNote")}
        </p>
        <PageBack href={"/dashboard/admin" as "/dashboard"}>{t("back")}</PageBack>
      </header>

      {migrationNeeded ? (
        <p
          className="rounded-md border border-state-warning bg-state-warning/10 px-3 py-2 text-xs text-state-warning"
          data-testid="admin-matching-migration-blocker"
        >
          {t("migrationBlocker")}
        </p>
      ) : loadError ? (
        <p className="rounded-md border border-state-warning bg-state-warning/10 px-3 py-2 text-xs text-state-warning">
          {t("result.error")} {loadError}
        </p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          {/* ── Demand side ────────────────────────────────────────────── */}
          <section className="flex flex-col gap-3" data-testid="admin-matching-demand">
            <h2 className="font-display text-lg font-semibold text-text-primary">
              {t("demand.title")}
            </h2>
            <p className="text-xs text-text-secondary">
              {t("demand.count", { count: demand.length })}
            </p>
            {demand.length === 0 ? (
              <p className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted">
                {t("demand.empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {demand.map((r) => (
                  <li
                    key={r.id}
                    className="card-border glow-hover rise-in flex flex-col gap-3 p-4"
                    data-testid={`matching-demand-row-${r.id}`}
                    data-status={r.status}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-semibold text-text-primary">
                          {r.title}
                        </span>
                        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                          {r.kind ? `${t(`kind.${r.kind}` as never)} · ` : ""}
                          {t("fields.created")}: {r.createdAt.slice(0, 10)}
                        </span>
                      </div>
                      <span
                        className={`rounded-sm border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${
                          STATUS_TONE[r.status] ?? STATUS_TONE.submitted
                        }`}
                      >
                        {t(`status.${r.status}` as never)}
                      </span>
                    </div>

                    {r.needSummary ? (
                      <p className="text-xs text-text-secondary">{r.needSummary}</p>
                    ) : null}

                    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                      <Field label={t("fields.country")} value={r.country} />
                      <Field label={t("fields.location")} value={r.location} />
                      <Field label={t("fields.role")} value={r.roleOrWorkType} />
                      <Field
                        label={t("fields.teamSize")}
                        value={r.teamSize !== null ? String(r.teamSize) : null}
                      />
                      <Field label={t("fields.startPeriod")} value={r.startPeriod} />
                      <Field label={t("fields.duration")} value={r.duration} />
                      <Field label={t("fields.language")} value={r.languageRequirement} />
                      <Field label={t("fields.notes")} value={r.notes} />
                    </dl>

                    {/* Workstream B entry point: conversation FROM a
                        customer_request — message the requester directly. */}
                    {r.profileId ? (
                      <form action={openDirectConversationAction} className="self-start">
                        <input type="hidden" name="profileId" value={r.profileId} />
                        <input type="hidden" name="locale" value={locale} />
                        <input
                          type="hidden"
                          name="fallback"
                          value={`/${locale}/dashboard/admin/matching`}
                        />
                        <button
                          type="submit"
                          className="rounded-md border border-ink-500 px-2 py-1 text-meta text-text-secondary hover:border-brand-blue hover:text-brand-blue"
                          data-testid={`matching-message-requester-${r.id}`}
                        >
                          {t("demand.messageRequester")}
                        </button>
                      </form>
                    ) : null}

                    {r.payloadFields.length > 0 ? (
                      <div className="rounded-md border border-ink-600 bg-ink-800/30 px-2 py-1">
                        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                          {t("fields.payload")}
                        </p>
                        <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-0.5 text-meta sm:grid-cols-2">
                          {r.payloadFields.map((f) => (
                            <div key={f.key} className="flex gap-1">
                              <dt className="font-mono text-text-muted">{f.key}:</dt>
                              <dd className="text-text-secondary">{f.value}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    ) : null}

                    {r.matchLog.length > 0 ? (
                      <div
                        className="rounded-md border border-state-success/30 bg-state-success/5 px-2 py-1"
                        data-testid={`matching-log-${r.id}`}
                      >
                        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                          {t("log.title")}
                        </p>
                        <ul className="mt-1 flex flex-col gap-1 text-meta text-text-secondary">
                          {r.matchLog.map((m, i) => (
                            <li key={`${m.worker_id}-${i}`}>
                              {m.decided_at.slice(0, 16).replace("T", " ")} ·{" "}
                              {m.worker_name ?? m.worker_id} →{" "}
                              {t(`status.${m.status_set}` as never)}
                              {m.note ? ` — ${m.note}` : ""}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {r.manualReviewNote && r.matchLog.length === 0 ? (
                      <p className="rounded-md border border-ink-600 bg-ink-800/30 px-2 py-1 text-meta text-text-secondary">
                        <span className="font-mono uppercase tracking-label text-text-muted">
                          {t("fields.reviewNote")}:
                        </span>{" "}
                        {r.manualReviewNote}
                      </p>
                    ) : null}

                    {/* Wagon 4: the ONE deterministic engine (match-v1) —
                        the same explanation codes company scouting shows.
                        Rule-based reasons only (§7), the human decides;
                        "start conversation" reuses the canonical messaging
                        entry (B entry point). */}
                    {(() => {
                      if (!r.matchNeed) return null;
                      const results = supply
                        .filter(
                          (w): w is SupplyWorkerRow & { subject: NonNullable<SupplyWorkerRow["subject"]> } =>
                            w.subject !== null,
                        )
                        .map((w) => ({ w, match: matchWorkerToNeed(r.matchNeed!, w.subject) }))
                        // Need-context ordering via the SHARED comparator
                        // (§19 d) — never a global person score.
                        .sort((a, b) => compareMatches(a.match, b.match))
                        .slice(0, 8);
                      if (results.length === 0) return null;
                      return (
                        <div
                          className="rounded-md border border-brand-blue/20 bg-brand-blue/5 p-2"
                          data-testid={`matching-engine-${r.id}`}
                        >
                          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                            {t("engine.title")}
                          </p>
                          <p className="text-meta text-text-secondary">
                            {t("engine.humanRule")}
                          </p>
                          <ul className="mt-1 flex flex-col gap-1.5">
                            {results.map(({ w, match }) => (
                              <li
                                key={w.id}
                                className="flex flex-col gap-1 rounded-sm border border-ink-600 bg-ink-800/40 px-2 py-1.5"
                                data-testid={`matching-engine-row-${r.id}-${w.id}`}
                                data-match-status={match.status}
                              >
                                <span className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-text-primary">
                                    {w.displayName ?? t("supply.unnamed")}
                                  </span>
                                  <span className="flex items-center gap-2">
                                    <span className="rounded-sm border border-brand-blue/30 px-1.5 py-0.5 font-mono text-meta uppercase tracking-label text-brand-blue">
                                      {t(`engine.status.${match.status}` as never)}
                                    </span>
                                    {w.profileId ? (
                                      <form action={openDirectConversationAction}>
                                        <input type="hidden" name="profileId" value={w.profileId} />
                                        <input type="hidden" name="locale" value={locale} />
                                        <input
                                          type="hidden"
                                          name="fallback"
                                          value={`/${locale}/dashboard/admin/matching`}
                                        />
                                        <button
                                          type="submit"
                                          className="rounded-md border border-brand-blue/50 px-2 py-1 text-meta font-semibold text-brand-blue hover:border-brand-blue"
                                          data-testid={`matching-start-conversation-${r.id}-${w.id}`}
                                        >
                                          {t("engine.start")}
                                        </button>
                                      </form>
                                    ) : null}
                                  </span>
                                </span>
                                {/* §19: the coverage % never without its basis. */}
                                {match.skillFit ? (
                                  <span className="font-mono text-meta uppercase tracking-label text-text-secondary">
                                    {match.skillFit.pct}% ·{" "}
                                    {t("fit.basis", {
                                      matched: match.skillFit.matchedTotal,
                                      total: match.skillFit.needTotal,
                                      confirmed: match.skillFit.matchedConfirmed,
                                    })}
                                  </span>
                                ) : null}
                                <MatchTierExplanation
                                  blocking={match.blocking}
                                  strengths={match.strengths}
                                  negotiables={match.negotiables}
                                  missingFacts={match.missingFacts}
                                  labels={tierLabels}
                                  testId={`matching-engine-tiers-${r.id}-${w.id}`}
                                />
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })()}

                    {/* Wagon 4: read-only TEAM matching for team-target
                        demands — set-level coverage with its full basis,
                        composed from the same engine. Honest states when
                        teams/members are not readable. */}
                    {(() => {
                      const ts = r.matchNeed?.structuredV2?.target_supply;
                      if (!r.matchNeed || (ts !== "team" && ts !== "multiple_workers")) {
                        return null;
                      }
                      return (
                        <div
                          className="rounded-md border border-brand-cyan/20 bg-brand-cyan/5 p-2.5"
                          data-testid={`matching-team-${r.id}`}
                        >
                          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                            {t("team.title")}
                          </p>
                          {teamsRead === null || teamsRead.kind === "unreadable" ? (
                            <p
                              className="mt-1 text-meta text-text-muted"
                              data-testid="team-not-readable"
                            >
                              {t("team.notReadable")}
                            </p>
                          ) : teamsRead.teams.length === 0 ? (
                            <p className="mt-1 text-meta text-text-muted">
                              {t("team.empty")}
                            </p>
                          ) : (
                            <ul className="mt-1.5 flex flex-col gap-2">
                              {teamsRead.teams.map((team) => {
                                const matchable = team.memberWorkerIds
                                  .map((id) => supplyById.get(id))
                                  .filter(
                                    (w): w is SupplyWorkerRow & { subject: NonNullable<SupplyWorkerRow["subject"]> } =>
                                      !!w && w.subject !== null,
                                  );
                                // Canonical contract input (Wagon 2 shape) +
                                // member subjects the admin session holds.
                                const teamMatch = matchTeamToNeed(
                                  r.matchNeed!,
                                  team.input,
                                  matchable.length > 0
                                    ? {
                                        subjects: matchable.map((m) => m.subject),
                                        refs: matchable.map(
                                          (m) => m.displayName ?? t("supply.unnamed"),
                                        ),
                                      }
                                    : undefined,
                                );
                                const unmatchable =
                                  team.input.activeMemberCount - matchable.length;
                                return (
                                  <li
                                    key={team.input.teamId}
                                    className="flex flex-col gap-1 rounded-sm border border-ink-600 bg-ink-800/40 px-2 py-1.5"
                                    data-testid={`team-match-${r.id}-${team.input.teamId}`}
                                    data-team-status={teamMatch.status}
                                  >
                                    <span className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-xs font-semibold text-text-primary">
                                        {team.name}
                                      </span>
                                      <span className="rounded-sm border border-brand-cyan/30 px-1.5 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted">
                                        {t(`engine.status.${teamMatch.status}` as never)}
                                      </span>
                                    </span>
                                    {matchable.length === 0 ? (
                                      <span className="text-meta text-text-muted">
                                        {t("team.noMatchableMembers")}
                                      </span>
                                    ) : (
                                      <>
                                        {/* §19: coverage with its FULL basis. */}
                                        {teamMatch.coverage ? (
                                          <span className="text-meta text-text-secondary">
                                            {t("team.coverage", {
                                              covered: teamMatch.coverage.coveredCount,
                                              total: teamMatch.coverage.needTotal,
                                              eligible: teamMatch.eligibleMemberCount ?? 0,
                                              members: teamMatch.memberCount,
                                            })}
                                          </span>
                                        ) : null}
                                        {teamMatch.setBlockers.length > 0 ? (
                                          <span className="text-meta text-state-danger">
                                            {t("team.blockers")}{" "}
                                            {teamMatch.setBlockers
                                              .map(
                                                (b) =>
                                                  criterionLabel(b.criterion) +
                                                  (b.authorMarked === true
                                                    ? ` (${t("engine.authorMarked")})`
                                                    : ""),
                                              )
                                              .join(", ")}
                                          </span>
                                        ) : null}
                                        <ul className="flex flex-col gap-0.5">
                                          {teamMatch.members.map((m) => (
                                            <li
                                              key={m.memberRef}
                                              className="text-meta text-text-secondary"
                                            >
                                              {m.memberRef} ·{" "}
                                              {t(`engine.status.${m.result.status}` as never)}{" "}
                                              ·{" "}
                                              {t("team.memberCovers", {
                                                count: m.coveredSkillIds.length,
                                              })}
                                            </li>
                                          ))}
                                        </ul>
                                      </>
                                    )}
                                    {unmatchable > 0 ? (
                                      <span className="text-meta text-text-muted">
                                        {t("team.unmatchableMembers", { count: unmatchable })}
                                      </span>
                                    ) : null}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      );
                    })()}

                    {/* ── S6 §19: contextual fit — ONLY inside this need's
                        context, ONLY with the full basis, never persisted.
                        Unstructured need = NO percentage + the one-click
                        human structuring path. ── */}
                    {r.structuredNeed ? (
                      (() => {
                        const need = r.structuredNeed.escoSkillUris;
                        const fits = supply
                          .map((w) => ({
                            w,
                            fit: computeContextFit(need, w.escoSkills),
                          }))
                          .filter(
                            (x): x is { w: SupplyWorkerRow; fit: NonNullable<ReturnType<typeof computeContextFit>> } =>
                              x.fit !== null && x.fit.matchedTotal > 0,
                          )
                          // Fit ordering is allowed ONLY here — inside one
                          // need's context (§19 d); never a people ranking.
                          .sort(
                            (a, b) =>
                              b.fit.pct - a.fit.pct ||
                              b.fit.matchedConfirmed - a.fit.matchedConfirmed,
                          )
                          .slice(0, 8);
                        return (
                          <div
                            className="rounded-md border border-brand-cyan/20 bg-brand-cyan/5 p-2.5"
                            data-testid={`matching-fit-${r.id}`}
                          >
                            <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                              {t("fit.title")}
                            </p>
                            <p className="text-meta leading-relaxed text-text-secondary">
                              {t("fit.needLine", { n: r.structuredNeed.escoSkillUris.length })}{" "}
                              {r.structuredNeed.escoSkillUris.map(escoLabel).join(", ")}
                            </p>
                            {fits.length === 0 ? (
                              <p
                                className="mt-1 text-meta text-text-muted"
                                data-testid="fit-no-overlap"
                              >
                                {t("fit.noOverlap")}
                              </p>
                            ) : (
                              <ul className="mt-1.5 flex flex-col gap-1.5">
                                {fits.map(({ w, fit }) => (
                                  <li
                                    key={w.id}
                                    className="flex flex-col gap-0.5 rounded-sm border border-ink-600 bg-ink-800/40 px-2 py-1.5"
                                    data-testid="fit-row"
                                  >
                                    <span className="flex flex-wrap items-baseline justify-between gap-2">
                                      <span className="text-xs font-semibold text-text-primary">
                                        {w.displayName ?? t("supply.unnamed")}
                                      </span>
                                      <span className="font-mono text-sm font-bold text-brand-cyan">
                                        {fit.pct}%
                                      </span>
                                    </span>
                                    {/* §19 b/c: the basis, with the confirmed
                                        share always separated. */}
                                    <span className="font-mono text-meta uppercase tracking-label text-text-secondary">
                                      {t("fit.basis", {
                                        matched: fit.matchedTotal,
                                        total: fit.needTotal,
                                        confirmed: fit.matchedConfirmed,
                                      })}
                                    </span>
                                    {fit.missingUris.length > 0 ? (
                                      <span className="text-meta text-text-muted">
                                        {t("fit.missing")}:{" "}
                                        {fit.missingUris.map(escoLabel).join(", ")}
                                      </span>
                                    ) : null}
                                  </li>
                                ))}
                              </ul>
                            )}
                            <p className="mt-1.5 text-meta leading-relaxed text-text-muted">
                              {t("fit.humanNote")}
                            </p>
                          </div>
                        );
                      })()
                    ) : (
                      <div className="flex flex-col gap-1.5" data-testid={`fit-unstructured-${r.id}`}>
                        <p className="rounded-md border border-dashed border-ink-500 px-3 py-2 text-meta leading-relaxed text-text-muted">
                          {t("fit.unstructured")}
                        </p>
                        <StructureNeedForm requestId={r.id} />
                      </div>
                    )}

                    {/* S5/S6: agency proposal marks — visible NEXT TO fit;
                        the decision stays the human's below. */}
                    {r.agencyOffers.length > 0 ? (
                      <div
                        className="rounded-md border border-state-success/20 bg-state-success/5 px-2 py-1.5"
                        data-testid={`agency-offers-${r.id}`}
                      >
                        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                          {t("agencyOffers.title")}
                        </p>
                        <ul className="mt-0.5 flex flex-col gap-0.5 text-meta text-text-secondary">
                          {r.agencyOffers.map((o, i) => (
                            <li key={`${o.agencyName ?? "x"}-${i}`}>
                              {o.agencyName ?? t("agencyOffers.unnamed")}
                              {o.markedAt ? ` · ${o.markedAt.slice(0, 10)}` : ""}
                              {o.note ? ` — ${o.note}` : ""}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    <MatchingWorkbenchReview
                      requestId={r.id}
                      workers={workerOptions}
                      labels={reviewLabels}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ── Supply side (reference; recency order, no ranking) ──────── */}
          <section id="supply" className="flex scroll-mt-20 flex-col gap-3" data-testid="admin-matching-supply">
            <h2 className="font-display text-lg font-semibold text-text-primary">
              {t("supply.title")}
            </h2>
            <p className="text-xs text-text-secondary">
              {t("supply.count", { count: visibleSupply.length })}
            </p>
            {/* Server-rendered filters (searchParams links — themed, no
                native OS controls). */}
            {(() => {
              const countries = [
                ...new Set(
                  supply
                    .flatMap((w) => [w.locationCountry, ...w.preferredCountries])
                    .filter((c): c is string => !!c)
                    .map((c) => c.toUpperCase()),
                ),
              ].sort();
              const link = (
                c: string | null,
                a: string | null,
                conf: boolean = filterConfirmed,
                prof: string | null = filterProfession ?? null,
              ): string => {
                const q = new URLSearchParams();
                if (c) q.set("country", c);
                if (a) q.set("availability", a);
                if (conf) q.set("confirmed", "1");
                if (prof) q.set("profession", prof);
                if (locatedOnly && c && c === filterCountry) q.set("located", "1");
                const qs = q.toString();
                return `/dashboard/admin/matching${qs ? `?${qs}` : ""}`;
              };
              const professions = [
                ...new Set(supply.flatMap((w) => w.professionSlugs)),
              ].sort();
              const chip = (active: boolean): string =>
                `rounded-md border px-2 py-1 font-mono text-meta uppercase tracking-label ${
                  active
                    ? "border-brand-blue text-brand-blue"
                    : "border-ink-500 text-text-secondary hover:border-brand-blue"
                }`;
              return (
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  data-testid="matching-supply-filters"
                >
                  <Link
                    href={link(null, filterAvailability ?? null) as "/dashboard"}
                    className={chip(!filterCountry)}
                  >
                    {t("filters.all")}
                  </Link>
                  {countries.map((c) => (
                    <Link
                      key={c}
                      href={link(c, filterAvailability ?? null) as "/dashboard"}
                      className={chip(filterCountry?.toUpperCase() === c)}
                    >
                      {c}
                    </Link>
                  ))}
                  <span className="mx-1 text-ink-500">·</span>
                  {(["available", "busy", "unavailable"] as const).map((a) => (
                    <Link
                      key={a}
                      href={
                        link(
                          filterCountry ?? null,
                          filterAvailability === a ? null : a,
                        ) as "/dashboard"
                      }
                      className={chip(filterAvailability === a)}
                    >
                      {t(`supply.availability.${a}` as never)}
                    </Link>
                  ))}
                  <span className="mx-1 text-ink-500">·</span>
                  <Link
                    href={
                      link(
                        filterCountry ?? null,
                        filterAvailability ?? null,
                        !filterConfirmed,
                      ) as "/dashboard"
                    }
                    className={chip(filterConfirmed)}
                    data-testid="matching-filter-confirmed"
                  >
                    {t("filters.confirmedOnly")}
                  </Link>
                  {professions.length > 0 ? (
                    <>
                      <span className="mx-1 text-ink-500">·</span>
                      {professions.map((p) => (
                        <Link
                          key={p}
                          href={
                            link(
                              filterCountry ?? null,
                              filterAvailability ?? null,
                              filterConfirmed,
                              filterProfession === p ? null : p,
                            ) as "/dashboard"
                          }
                          className={chip(filterProfession === p)}
                          data-testid="matching-filter-profession"
                        >
                          {professionLabel(p)}
                        </Link>
                      ))}
                    </>
                  ) : null}
                </div>
              );
            })()}
            {supply.length === 0 ? (
              <p className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-muted">
                {t("supply.empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {visibleSupply.map((w) => (
                  <li
                    key={w.id}
                    className="card-border glow-hover rise-in flex flex-col gap-1.5 p-3"
                    data-testid={`matching-supply-row-${w.id}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border bg-ink-700 font-display text-xs font-bold text-text-primary ${
                            w.skillsConfirmed > 0
                              ? "border-trust-accent/50"
                              : "border-ink-500"
                          }`}
                        >
                          {initialsOf(w.displayName)}
                        </span>
                        <span className="truncate text-sm font-semibold text-text-primary">
                          {w.displayName ?? t("supply.unnamed")}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono text-meta uppercase tracking-label text-text-muted">
                        {w.availabilityStatus === "available" ? (
                          <span className="live-dot" aria-hidden />
                        ) : null}
                        {w.availabilityStatus &&
                        (AVAILABILITY_KEYS as readonly string[]).includes(
                          w.availabilityStatus,
                        )
                          ? t(`supply.availability.${w.availabilityStatus}` as never)
                          : t("supply.availability.unknown")}
                      </span>
                    </div>
                    <p className="text-meta text-text-secondary">
                      {w.professionSlugs.length > 0
                        ? w.professionSlugs.map(professionLabel).join(", ")
                        : t("supply.noProfession")}
                      {w.locationCountry ? ` · ${w.locationCountry}` : ""}
                      {w.experienceYears !== null
                        ? ` · ${t("supply.years", { count: w.experienceYears })}`
                        : ""}
                    </p>
                    {/* Honest signal counts — declared is NOT verified. */}
                    <p className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-meta uppercase tracking-label">
                      <span className="text-text-muted">
                        {t("supply.skillsDeclared")}: {w.skillsDeclared}
                      </span>
                      <span
                        className={
                          w.skillsConfirmed > 0
                            ? "text-state-success"
                            : "text-text-muted"
                        }
                      >
                        {t("supply.skillsConfirmed")}: {w.skillsConfirmed}
                      </span>
                      <span className="text-text-muted">
                        {t("supply.entries")}: {w.journalEntries}
                      </span>
                      <span
                        className={
                          w.managerConfirmations > 0
                            ? "text-state-success"
                            : "text-text-muted"
                        }
                      >
                        {t("supply.confirmations")}: {w.managerConfirmations}
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string | null }) {
  if (!value || value.length === 0) return null;
  return (
    <div>
      <dt className="text-text-muted">{label}</dt>
      <dd className="text-text-primary">{value}</dd>
    </div>
  );
}
