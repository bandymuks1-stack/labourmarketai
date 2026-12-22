import { redirect } from "next/navigation";
import { PageBack } from "@/components/app/premium/page-back";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Card } from "@/components/ui/Card";
import { ChecksList } from "@/components/app/work-in-numbers/checks-list";
import { CoverageNote } from "@/components/app/work-in-numbers/coverage-note";
import { DominantLead } from "@/components/app/work-in-numbers/dominant-lead";
import { GrowthKinds, type GrowthSkillDirection } from "@/components/app/work-in-numbers/growth-kinds";
import { HoursRemainder } from "@/components/app/work-in-numbers/hours-remainder";
import { OrgLedger } from "@/components/app/work-in-numbers/org-ledger";
import { PeriodNav, scopeText } from "@/components/app/work-in-numbers/period-nav";
import { OwnExperienceScale as ExperienceScale } from "@/components/app/work-in-numbers/experience-scale";
import { SkillShareList } from "@/components/app/work-in-numbers/skill-share-list";
import { Link } from "@/lib/i18n/navigation";
import { deriveAttributionExpectation } from "@/lib/journal/attribution-expectation";
import { deriveGrowthReading } from "@/lib/journal/growth-reading";
import { readOwnOccupationPath } from "@/lib/journal/journal-occupation-path";
import {
  WORK_IN_NUMBERS_HREF,
  dominantAnswer,
  focusPeriod,
  orgLedger,
  skillRows,
} from "@/lib/journal/work-in-numbers-view";
import {
  normalizeWorkRange,
  WORK_PERIOD_KEYS,
  type WorkPeriodKey,
} from "@/lib/journal/work-intelligence";
import {
  loadOwnPrimaryProfessionSlug,
  loadOwnWorkIntelligence,
} from "@/lib/journal/work-intelligence-read";
import { journalRecordReviewHref } from "@/lib/journal/journal-record-selection";
import { readOwnExperienceRelationships } from "@/lib/journal/professional-experience-read";
import { createClient } from "@/lib/supabase/server";
import { skillsForProfession } from "@/lib/taxonomy/profession-skills";
import { formatUtcDate } from "@/lib/time/display";
import { PageTitle } from "@/components/app/premium/page-title";
import { ExplainMore } from "@/components/app/premium/disclosure";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/work-in-numbers", "journal.intelligence.numbers.stationTitle");


/**
 * MANO VEIKLA SKAIČIAIS — the Work-in-Numbers station (target worker IA
 * 2026-09-13 §2; issue #1689 / #1724). Worker-only, server-rendered.
 *
 * A FIRST-CLASS SURFACE under Product Constitution A-14 (owner decision
 * 0015, 2026-09-13): the person's DERIVED reading of their work over a period
 * is a distinct user job (understand what dominates, over which window, how
 * it moves) on the TIME → CAPABILITY edge of the product graph — not the
 * journal's job (record → see it saved → correct). Declared in
 * `lib/product-gate/surface-registry.ts`; owns no action (the journal owns
 * every write); reads through the ONE reader the journal, the CV, the chat
 * and the organization pages read.
 *
 * Answers, first and above the fold on a phone, "Kokie įgūdžiai užima
 * didžiausią mano veiklos dalį?" — then, in this order: the period
 * selector (real links, the scope named in words beside every figure), what
 * the reads covered, the share bars per skill, the hours no skill can claim
 * and where every hour came from, the organization's own ledger BESIDE the
 * journal (never summed), the plausibility checks with the one
 * acknowledgement flow, and the growth kinds with their WHY in figures.
 *
 * Every figure comes from `loadOwnWorkIntelligence` — the same reader the
 * conversation and the Living CV answer from. A reader that returns null is
 * UNKNOWN: the station says it could not read and shows no zero (SEP-7).
 * Nothing is filtered on the client (§T); a `?period=` or `?from&to`
 * changes the server read.
 */

const MAX_STATION_SKILLS = 12;
const MAX_STATION_KINDS = 8;
const MAX_STATION_DIRECTIONS = 3;

const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;

export default async function WorkInNumbersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{
    period?: string | string[];
    from?: string | string[];
    to?: string | string[];
  }>;
}) {
  const { locale } = await params;
  const sp = (await searchParams) ?? {};
  setRequestLocale(locale);

  const periodKey: WorkPeriodKey =
    typeof sp.period === "string" &&
    (WORK_PERIOD_KEYS as readonly string[]).includes(sp.period)
      ? (sp.period as WorkPeriodKey)
      : "all";
  // An explicit window (`?from=YYYY-MM-DD&to=YYYY-MM-DD`) becomes the
  // model's `range` row; a malformed one is refused by the model, never
  // repaired into a window nobody asked for.
  const focusRange =
    typeof sp.from === "string" && typeof sp.to === "string" && DAY_RX.test(sp.from) && DAY_RX.test(sp.to)
      ? normalizeWorkRange({ startIso: sp.from, endIso: sp.to })
      : null;

  const t = await getTranslations("journal.intelligence");
  const tTier = await getTranslations("evidenceTier");
  const tOpen = await getTranslations("todayScreen.home.open");
  const tSkillName = await getTranslations("skillNames");
  const tProf = await getTranslations("professions");
  const tUnit = await getTranslations("productivityUnits");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);
  const { data: worker } = await supabase
    .from("workers")
    .select("id")
    .eq("profile_id", user.id)
    .maybeSingle();
  if (!worker) redirect(`/${locale}/dashboard`);

  const [wi, primaryProfessionSlug, ownPath, relationships] = await Promise.all([
    loadOwnWorkIntelligence({ focus: periodKey, focusRange }),
    loadOwnPrimaryProfessionSlug(),
    readOwnOccupationPath(supabase, worker.id).catch(() => null),
    // The person's relationships to organizations (jobs, ownership,
    // management) — the one professional-experience reading joins the
    // journal's contexts to them (decision 0025). null = could not be read.
    readOwnExperienceRelationships(supabase, user.id).catch(() => null),
  ]);

  const safeName = (tx: (k: string) => string, ns: string) => (slug: string): string | null => {
    try {
      const v = tx(slug);
      return v && v !== slug && v !== `${ns}.${slug}` ? v : null;
    } catch {
      return null;
    }
  };
  const skillNameOf = safeName(tSkillName, "skillNames");
  const professionNameOf = safeName(tProf, "professions");
  const unitNameOf = safeName(tUnit, "productivityUnits");
  const dayLabel = (iso: string | null) =>
    iso ? (formatUtcDate(iso, locale, { month: "short", day: "numeric" }) ?? iso) : null;
  const periodHref = (key: WorkPeriodKey) => `${WORK_IN_NUMBERS_HREF}?period=${key}`;
  const rangeHref = focusRange
    ? `${WORK_IN_NUMBERS_HREF}?from=${focusRange.startIso}&to=${focusRange.endIso}`
    : undefined;

  // ── every row below is READ from the one model; nothing re-derived ──────
  const rowsAll = wi ? skillRows(wi, skillNameOf).filter((r) => r.name !== null) : [];
  const rows = rowsAll.slice(0, MAX_STATION_SKILLS);
  const answer = dominantAnswer(wi, rowsAll);
  const period = wi ? focusPeriod(wi) : null;
  const scope = wi ? scopeText(wi, locale, t) : t("numbers.scope.all");
  const attribution = wi ? deriveAttributionExpectation(ownPath?.iscoGroups ?? [], wi) : null;
  const growth = wi ? deriveGrowthReading(wi, { primaryProfessionSlug }) : null;
  const kindsAll = (growth?.directions ?? [])
    .filter((d): d is GrowthSkillDirection => d.kind !== "adjacent_opportunity")
    .map((d) => ({ ...d, name: skillNameOf(d.slug) }))
    .filter((d): d is typeof d & { name: string } => d.name !== null);
  const kinds = kindsAll.slice(0, MAX_STATION_KINDS);
  const directionsAll = (growth?.expand ?? [])
    .map((d) => ({
      professionId: d.professionId,
      name: professionNameOf(d.professionId),
      sharedCount: d.sharedCount,
      total: skillsForProfession(d.professionId).length,
      missingNames: d.missingSkills
        .map((s) => skillNameOf(s))
        .filter((n): n is string => n !== null)
        .slice(0, 3),
    }))
    .filter((d): d is typeof d & { name: string } => d.name !== null);
  const directions = directionsAll.slice(0, MAX_STATION_DIRECTIONS);
  const potential = (growth?.potential ?? [])
    .map((p) => ({
      slug: p.slug,
      name: skillNameOf(p.slug),
      fromNames: p.fromSlugs.map((f) => skillNameOf(f)).filter((n): n is string => n !== null),
    }))
    .filter((p): p is typeof p & { name: string } => p.name !== null);
  const capLine = (kind: string, shown: number, total: number) =>
    total > shown ? (
      <p
        className="text-meta leading-relaxed text-text-muted"
        data-testid={`wi-cap-${kind}`}
        data-shown={shown}
        data-total={total}
      >
        {t("listCap", { shown, total })}
      </p>
    ) : null;

  return (
    <div
      className="flex flex-col gap-5"
      data-testid="work-in-numbers"
      data-state={answer.kind}
      data-period={wi?.scope ?? periodKey}
    >
      {/* No `journal_viewed` here (activation audit fix #7): this station is
          not the journal, and counting it inflated the journal funnel's top
          step. `journal_viewed` is emitted by the journal page only. */}
      <header className="flex flex-col gap-1">
        <PageTitle>{t("numbers.stationTitle")}</PageTitle>
        <p className="text-support leading-relaxed text-text-secondary">
          {t("numbers.stationSubtitle")}
        </p>
      </header>

      {/* 0 · THE SCALE — ONE continuous professional history (decision 0025,
          2026-10-17): the all-time total, every work hour once, over the
          journal and the organization history as its two provenances; roles
          (ownership, management, jobs) and the organization's earlier business
          periods inside it. */}
      {wi ? (
        <Card compact>
          <ExperienceScale wi={wi} locale={locale} t={t} relationships={relationships} />
        </Card>
      ) : null}

      {/* 1 · THE ANSWER — one sentence, the scope in the same breath, the
          period's hours under it; the period selector right after so the
          person can change the window without leaving the answer */}
      <section aria-labelledby="wi-question" data-testid="wi-lead">
        <Card compact className="flex flex-col gap-4">
          <h2 id="wi-question" className="font-mono text-meta uppercase tracking-label text-text-secondary">
            {t("numbers.question")}
          </h2>
          <DominantLead answer={answer} period={period} scope={scope} locale={locale} t={t} untimedWords={(n) => tOpen("untimed", { n })} compact />
          {wi ? (
            <>
              <PeriodNav wi={wi} locale={locale} t={t} href={periodHref} rangeHref={rangeHref} />
              <ExplainMore>
                <p className="text-meta leading-relaxed text-text-muted" data-testid="wi-scope-note">
                  {t("numbers.scopeNote", { scope })}
                </p>
              </ExplainMore>
              <CoverageNote coverage={wi.coverage} t={t} />
            </>
          ) : null}
        </Card>
      </section>

      {wi && period && answer.kind !== "no_entries" ? (
        <>
          {/* 2 · the share bars — every skill the entries back, share desc */}
          <Card compact className="flex flex-col gap-4">
            <SkillShareList
              rows={rows}
              attributedHours={wi.attributedHours}
              periodHours={period.hours}
              periodWord={scope}
              locale={locale}
              t={t}
              tTier={tTier}
              linkHref={(slug) => journalRecordReviewHref("recorded", period, slug)}
              unitName={unitNameOf}
              dayLabel={dayLabel}
              attributionNote={attribution}
              capNote={capLine("skills", rows.length, rowsAll.length)}
              title={t("numbers.skillsTitle")}
            />
            {/* 3 · what no skill can claim, and where every hour came from */}
            <HoursRemainder wi={wi} period={period} locale={locale} t={t} />
          </Card>

          {/* 4 · the organization's ledger — beside, never summed */}
          <OrgLedger view={orgLedger(wi)} periodWord={scope} locale={locale} t={t} own />

          {/* 5 · plausibility checks with the ONE acknowledgement flow */}
          {wi.checks.length > 0 ? (
            <div id="wi-checks" className="scroll-mt-20">
              <Card compact>
                <ChecksList checks={wi.checks} locale={locale} t={t} unitName={unitNameOf} dayLabel={dayLabel} />
              </Card>
            </div>
          ) : null}

          {/* 6 · growth kinds with their WHY — a reading, said to be one */}
          {growth && (kinds.length > 0 || directions.length > 0 || potential.length > 0) ? (
            <Card compact className="flex flex-col gap-3" data-testid="wi-growth-station">
              <div className="flex flex-col gap-1" data-kind={growth.kind} data-limitation={growth.limitation}>
                <h2 className="font-mono text-meta uppercase tracking-label text-text-secondary">
                  {t("growthTitle")}
                </h2>
              </div>
              <GrowthKinds
                kinds={kinds}
                directions={directions}
                locale={locale}
                t={t}
                dayLabel={dayLabel}
                kindsCap={capLine("kinds", kinds.length, kindsAll.length)}
                directionsCap={capLine("directions", directions.length, directionsAll.length)}
                intro={t("growthDerivedHint")}
                potential={potential}
                own
              />
            </Card>
          ) : null}

          {/* 7 · what the figures feed — the person's own consequence */}
          <p
            className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-text-muted"
            data-testid="wi-consequence"
          >
            <span>{t("feedsCv")}</span>
            <Link href="/cv" className="inline-flex min-h-11 items-center font-medium text-brand-blue hover:underline" data-testid="wi-cv-link">
              {t("openCv")} →
            </Link>
            <Link
              href={"/dashboard/opportunities" as "/dashboard"}
              className="inline-flex min-h-11 items-center font-medium text-brand-blue hover:underline"
              data-testid="wi-opportunities-link"
            >
              {t("openOpportunities")} →
            </Link>
          </p>
        </>
      ) : null}

      {/* A person with NO journal entries can still hold organization history
          they confirmed as their own (the roster-claim path). Their ledger is
          the one figure this station has for them, so it is not hidden behind
          the journal: same component, same honest states ("none" renders
          nothing, "unknown" says it could not be read), still beside and never
          summed with anything. */}
      {wi && period && answer.kind === "no_entries" ? (
        <OrgLedger view={orgLedger(wi)} periodWord={scope} locale={locale} t={t} own />
      ) : null}

      <PageBack href="/dashboard/journal" data-testid="wi-back-to-journal">{t("numbers.backToJournal")}</PageBack>
    </div>
  );
}
