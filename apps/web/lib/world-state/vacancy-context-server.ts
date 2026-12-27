import "server-only";

import { getLocale, getTranslations } from "next-intl/server";

import { toActiveLocale } from "@/lib/i18n/config";
import { displayLanguageName } from "@/lib/i18n/language-name";
import { readPublicJobForMember } from "@/lib/opportunities/public-job-reading";
import { resolveVacancyInterestLabels } from "@/lib/opportunities/vacancy-interest-labels";
import { createClient } from "@/lib/supabase/server";
import { formatUtcDate } from "@/lib/time/display";
import { vacancyPayLabel } from "@/lib/vacancy-store/vacancy-pay-label";
import { getPublicVacancyById } from "@/lib/vacancy-store/vacancy-read";
import type {
  ContextAction,
  ContextFact,
  ContextHistoryEntry,
  ContextRecommendation,
  ContextRequirement,
  EntityContextResult,
  EntityContextView,
} from "./entity-context";
import { deriveVacancyContextModel, type VacancyContextModel } from "./vacancy-context-model";

/**
 * `vacancy` entity → Context Panel, server half.
 *
 * WHAT THIS CLOSES. A person who asked the workspace for work got imported
 * public advertisements as rows they could not open: only platform demand was
 * an entity, so reading an ad meant leaving the workspace for its public page.
 * An imported ad is now an entity of the same world — selecting it opens it
 * here, the address unchanged.
 *
 * WHERE THE FACTS COME FROM. The public page's own member read, unchanged:
 * `getPublicVacancyById` through the CALLER'S OWN client, so the row arrives
 * under the RLS policy `public_vacancies_read_active` and the reader's own
 * liveness filter (active, not expired). An ad that is closed, expired or
 * never existed is "not found" there and "no longer on your board" here —
 * never a half-rendered shell. The person's reading of it (the ONE engine's
 * verdict, the existing interest state) is `readPublicJobForMember`, the same
 * call the public page makes. This module names no table and runs no query of
 * its own; a second read path would be a second set of visibility rules.
 *
 * WHAT IT SHOWS. Exactly the projection in `vacancy-context-model.ts`: title,
 * employer as published, place, published terms, the publication date, the
 * publisher's own text, the source that must be credited and — for a
 * foreign-language ad — its language and the automatic-rendering note.
 * Nothing the public page does not state.
 *
 * WHAT IT OFFERS. The two controls the ad already has everywhere else, each
 * with its own single write or exit path: "I want this job"
 * (`VacancyInterestButton`) and the publisher's original advertisement behind
 * one confirm (`ExternalApplyConfirm`). No chip here navigates.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveVacancyContext(vacancyId: string): Promise<EntityContextResult> {
  const tPanel = await getTranslations("workspace.panel");
  const gone: EntityContextResult = { kind: "unavailable", reason: tPanel("unavailableGone") };
  const unreadable: EntityContextResult = {
    kind: "unavailable",
    reason: tPanel("unavailableGeneric"),
  };

  // The id is a selection made in the browser. Anything that is not a row id
  // cannot name an ad, so it is answered without a read.
  if (!UUID.test(vacancyId)) return gone;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // The member projection exists only for a signed-in reader — the public
  // page gives an anonymous visitor a different, narrower one.
  if (!user) return unreadable;

  let read: Awaited<ReturnType<typeof getPublicVacancyById>>;
  try {
    read = await getPublicVacancyById(supabase, vacancyId);
  } catch {
    // An unexpected read error is stated as such — never as "closed".
    return unreadable;
  }
  if (read.status === "not_provisioned") return unreadable;
  if (read.status !== "ok") return gone;
  const vacancy = read.vacancy;

  // A failed reading leaves the ad standing on its own facts: no verdict and
  // no interest control, rather than a guessed one.
  const reading = await readPublicJobForMember(supabase, user.id, vacancy).catch(() => null);

  const locale = await getLocale();
  // Loaded here, not at module top: the translation reader carries the AI
  // runtime graph. This reads ONLY a rendering that already exists beside the
  // original — nothing is translated on the way to the panel.
  const { storedVacancyTitles } = await import("@/lib/vacancy-store/vacancy-translation-read");
  const rendering = vacancy.storeId
    ? (storedVacancyTitles([vacancy], locale).get(vacancy.storeId) ?? null)
    : null;

  const model = deriveVacancyContextModel({
    vacancy,
    vacancyId,
    readerLocale: locale,
    rendering,
    reading,
  });
  return { kind: "context", view: await localizeVacancyContext(model, locale) };
}

async function localizeVacancyContext(
  model: VacancyContextModel,
  locale: string,
): Promise<EntityContextView> {
  const active = toActiveLocale(locale);
  const [tRoot, tPanel, tOpp, tlm, tCv, tsd] = await Promise.all([
    getTranslations(),
    getTranslations("workspace.panel"),
    getTranslations("opportunities"),
    getTranslations("labourMarket"),
    getTranslations("companyPerson.cvCompare.traditional"),
    getTranslations("structuredDemand"),
  ]);

  const notStated = tPanel("notStated");
  const fact = (label: string, value: string | null): ContextFact =>
    value ? { label, value } : { label, value: notStated, unknown: true };

  // ── facts: employer, place, pay — then the terms the publisher stated ────
  const countryLabel =
    model.country && tlm.has(`countryNames.${model.country}`)
      ? (tlm(`countryNames.${model.country}` as never) as string)
      : model.country;
  const place = [model.city, model.region, countryLabel]
    .filter((p): p is string => typeof p === "string" && p.length > 0)
    .join(", ");

  const facts: ContextFact[] = [
    fact(tCv("employer"), model.employerName),
    fact(tPanel("fieldLocation"), place || null),
    // The ONE pay wording: the range and the currency exactly as supplied, no
    // period the publisher did not state. No amount = "not stated". Labelled
    // as the board labels an imported ad's pay: the publisher's statement.
    fact(
      tOpp("external.payAsPublished"),
      vacancyPayLabel(
        {
          compensationCurrency: model.payCurrency,
          compensationMin: model.payMin,
          compensationMax: model.payMax,
        },
        active,
      ),
    ),
  ];
  // Employment form and working time come from the ONE chip builder the
  // public board and the public job page use. A term the publisher did not
  // state yields no chip there and no fact here. Loaded here, not at module
  // top: the builder lives beside the public card, whose navigation helper is
  // not something every importer of the resolver registry should load.
  const { vacancyFactChips } = await import("@/components/marketing/public-vacancy-card");
  // One chip per call, so each term sits under its own label: a working time
  // ("Full time") is not an employment form and is never stated as one.
  const term = (employmentForm: string | null, workingTime: string | null) =>
    vacancyFactChips(
      {
        employmentForm,
        workingTime,
        positions: null,
        compensationCurrency: null,
        compensationMin: null,
        compensationMax: null,
      },
      active,
    )[0] ?? null;
  const form = term(model.employmentForm, null);
  if (form) facts.push({ label: tsd("engagementFormLabel"), value: form });
  const time = term(null, model.workingTime);
  if (time) {
    facts.push({ label: tOpp("discovery.criterion.shifts_hours"), value: time });
  }
  // Shown under the same rule as the public page: only above one.
  if (model.positions !== null && model.positions > 1) {
    facts.push({ label: tOpp("fieldTeam"), value: String(model.positions) });
  }
  if (model.titleOriginal) {
    facts.push({
      label: tRoot("vacancySources.language.originalTitle"),
      value: model.titleOriginal,
    });
  }

  // ── the person's reading: the engine's band and its own reasons ──────────
  const comparison = model.comparison;
  const whyText = (code: string): string | null =>
    tOpp.has(`fitWhy.${code}`)
      ? (tOpp(`fitWhy.${code}` as never) as string)
      : tOpp.has(`gap.${code}`)
        ? (tOpp(`gap.${code}` as never) as string)
        : null;
  const description =
    comparison.kind === "assessed" && tOpp.has(`world.chip.${comparison.band}`)
      ? [
          tOpp(`world.chip.${comparison.band}` as never) as string,
          ...comparison.whyCodes.map(whyText).filter((s): s is string => s !== null),
        ].join(" · ")
      : null;

  const criterionLabel = (criterion: string) =>
    tOpp.has(`discovery.criterion.${criterion}`)
      ? (tOpp(`discovery.criterion.${criterion}` as never) as string)
      : criterion;
  const requirements: ContextRequirement[] =
    comparison.kind === "assessed"
      ? [
          ...comparison.metCriteria.map((c) => ({ label: criterionLabel(c), met: true })),
          ...comparison.unmetCriteria.map((c) => ({ label: criterionLabel(c), met: false })),
        ]
      : [];

  // ── next step: only the one the public page names ────────────────────────
  const recommendations: ContextRecommendation[] =
    comparison.kind === "profile_needed"
      ? [
          {
            text: tPanel("recNextAction.complete_profile"),
            basis: tPanel("recNextActionBasis"),
            chipId: "profile",
          },
        ]
      : [];

  // ── history: the publication date, and what the person did ───────────────
  const history: ContextHistoryEntry[] = [];
  const published = model.publishedAt ? formatUtcDate(model.publishedAt, active) : null;
  if (published) {
    history.push({ text: tOpp("external.publishedOn", { date: published }), at: null });
  }
  // Only the two states a person's own signal on a public ad can be in. The
  // other statuses describe a company's answer, which an imported ad has no
  // company on this platform to give.
  const interestStatus = model.interest.status;
  if (interestStatus === "interested" || interestStatus === "withdrawn") {
    history.push({
      text: tPanel(`historyInterest.${interestStatus}` as never) as string,
      at: null,
    });
  }

  // ── actions: the ad's two existing controls ──────────────────────────────
  const actions: ContextAction[] = [];
  if (model.interest.offered) {
    actions.push({
      kind: "vacancy_interest",
      vacancyId: model.vacancyId,
      initialStatus: model.interest.status,
      initialHandoff: model.interest.handoff,
      labels: await resolveVacancyInterestLabels(),
    });
  }
  if (model.applicationUrl) {
    actions.push({
      kind: "source_advertisement",
      url: model.applicationUrl,
      openLabel: tOpp("external.openOriginal"),
      noticeText: tOpp("external.confirmNotice"),
      continueLabel: tOpp("external.confirmContinue"),
      dismissLabel: tOpp("external.confirmDismiss"),
    });
  }

  // ── the closing note: whose advertisement this is, and in whose words ────
  // An imported ad shown without its source would read as a labourmarket.ai
  // posting. The attribution therefore travels with every view.
  const note: string[] = [
    tRoot.has(model.attributionCode as never)
      ? (tRoot(model.attributionCode as never) as string)
      : tRoot("vacancySources.provenance.externalPublicSource"),
  ];
  if (model.sourceLanguage && model.language !== "own") {
    const language = displayLanguageName(model.sourceLanguage, active);
    if (model.language === "rendered") {
      note.push(tRoot("vacancySources.language.translatedFrom", { language }));
      note.push(tRoot("vacancySources.language.machineNote"));
    } else {
      note.push(tRoot("vacancySources.language.originalIn", { language }));
    }
  }
  if (!model.applicationUrl) {
    note.push(tOpp("external.noApplicationRoute"));
  }

  return {
    ref: { type: "vacancy", id: model.vacancyId },
    title: model.title,
    titleLanguage: model.titleLanguage,
    // A badge is a trust marker from a real signal on a real row. An imported
    // ad carries none on this platform, so it gets none.
    badge: null,
    description,
    // The publisher's own text, in its own language: what the job is and,
    // for an ad that published no application address, often how to apply.
    text: model.text ? { body: model.text, language: model.sourceLanguage } : null,
    facts,
    contactNote: note.join("\n"),
    requirements,
    history,
    // Nothing this ad is connected to can be opened here today.
    related: [],
    recommendations,
    actions,
  };
}
