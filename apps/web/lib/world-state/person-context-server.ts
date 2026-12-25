import "server-only";

import { getLocale, getTranslations } from "next-intl/server";

import { listActiveCompanyWorkers, COMPANY_ROSTER_READ_LIMIT } from "@/lib/company/company-workers";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { rosterStatusWord } from "@/lib/company/roster-status-word";
import { getWorkerReadiness } from "@/lib/company/worker-readiness";
import { getWorkerCoreRow } from "@/lib/data/worker-core";
import { toActiveLocale } from "@/lib/i18n/config";
import { hoursRangeText } from "@/lib/journal/hours-range";
import { experienceFiguresOf } from "@/lib/journal/experience-figures";
import { readVisibleExperienceRelationships } from "@/lib/journal/professional-experience-read";
import { loadWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import { getWorkerPlayerCard } from "@/lib/player-card/player-card";
import { getOwnWorkHistory, readRecordedWorkFor } from "@/lib/player-card/work-history";
import { createClient } from "@/lib/supabase/server";
import { formatUtcDate } from "@/lib/time/display";
import { anonymizedWorkerToken } from "@/lib/visibility/worker-profile-visibility";
import { viewerHasWorkerRelation } from "@/lib/visibility/worker-identity-visibility";
import { professionDisplayName } from "@/lib/worker/self-declared-profession";
import type {
  ContextAction,
  ContextFact,
  ContextHistoryEntry,
  ContextRelated,
  EntityContextResult,
  EntityContextView,
} from "./entity-context";
import {
  derivePersonRosterModel,
  derivePersonSelfModel,
  type PersonContextModel,
} from "./person-context-model";

/**
 * `person` entity → Context Panel, server half.
 *
 * WHAT THIS CLOSES. A person named in the workspace (a project's crew) was
 * plain text, and reading about them meant leaving for their page. A person is
 * now an entity of the same world: selecting one opens them here, the address
 * unchanged. The person page stays — deep links, the phone, and everything the
 * panel does not carry (named skills, photos, messages) still live there.
 *
 * THE ID IS A `workers` ROW ID, AND ONLY THAT. A crew member without a worker
 * record carries no reference at all, so nothing here ever reads a profile id
 * or an organization-people card as a person.
 *
 * TWO STANDINGS, EACH THROUGH THE READS ITS SURFACE ALREADY MAKES:
 *
 *   self   — the viewer's own row (`getWorkerCoreRow`) and their own canonical
 *            card (`getWorkerPlayerCard`, request-cached) plus their own
 *            recorded work (`getOwnWorkHistory`). The full card is one chip
 *            away: the existing `player-card` chip, never a second renderer.
 *
 *   roster — somebody on the viewer's ACTIVE organization's roster: the team
 *            list's own read (`requireEmployerCompany` →
 *            `listActiveCompanyWorkers`), then the person page's reads over
 *            that row — `getWorkerReadiness`, `readRecordedWorkFor` and
 *            `viewerHasWorkerRelation` together, then `loadWorkIntelligence`,
 *            `readVisibleExperienceRelationships` and `experienceFiguresOf`
 *            for the ONE experience reading (decision 0025). Every read is the
 *            caller's own RLS client; nothing here names a table.
 *
 * COST, STATED. Opening a roster person re-reads the roster (50 rows plus its
 * engagement-link, project-title and profession sub-reads). That is the price
 * of reusing the team list's read rather than writing a narrower copy of it;
 * nothing else is read per open.
 *
 * WHO IS NOT HERE. A person this viewer reaches only another way (a scouting
 * candidate, a booking, a partner team) is not on the roster, and the honest
 * answer is that their details open from the team list — never "not on your
 * team", which RLS may contradict, and never a half-empty panel.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolvePersonContext(workerId: string): Promise<EntityContextResult> {
  const tPanel = await getTranslations("workspace.panel");
  const gone: EntityContextResult = { kind: "unavailable", reason: tPanel("unavailableGone") };
  const unreadable: EntityContextResult = {
    kind: "unavailable",
    reason: tPanel("unavailableGeneric"),
  };
  const offRoster: EntityContextResult = {
    kind: "unavailable",
    reason: tPanel("unavailablePersonOffRoster"),
  };

  // The id is a selection made in the browser: anything that is not a row id
  // cannot name a person, and is answered without a read.
  if (!UUID.test(workerId)) return gone;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return unreadable;

  // ── self ─────────────────────────────────────────────────────────────────
  const own = await getWorkerCoreRow();
  if (own?.id === workerId) {
    const [card, history] = await Promise.all([
      getWorkerPlayerCard().catch(() => null),
      getOwnWorkHistory().catch(() => ({ status: "unavailable" as const })),
    ]);
    if (!card) return unreadable;
    // The card keeps a failed read in its empty shape (0 or []) and names it
    // in `unavailable`; a surface reads that list first, so an unanswered
    // count reaches the panel as unknown, never as a real 0.
    const unanswered = new Set<string>(card.unavailable ?? []);
    const known = (dimension: string, value: number): number | null =>
      unanswered.has(dimension) ? null : value;
    const model = derivePersonSelfModel({
      workerId,
      card: {
        displayName: card.displayName,
        professions: card.professions,
        availabilityStatus: card.availabilityStatus,
        availableFrom: card.availableFrom,
        locationCountry: card.locationCountry,
        evidenceEntries: known("evidenceEntries", card.evidenceEntries),
        skillsDeclared: known("skillsDeclared", card.skillsDeclared),
        confirmedSkills: known("verifiedSkills", card.verifiedSkills.length),
      },
      recordedWork: history,
    });
    return { kind: "context", view: await localizePersonContext(model) };
  }

  // ── roster ───────────────────────────────────────────────────────────────
  const employer = await requireEmployerCompany();
  if (!employer.ok) return employer.reason === "error" ? unreadable : offRoster;

  const roster = await listActiveCompanyWorkers(employer.companyId).catch(() => null);
  if (!roster || roster.kind !== "ok") return unreadable;
  const row = roster.rows.find((r) => r.workerId === workerId);
  if (!row) {
    // At the read's bound the person may simply be past it: unknown, not
    // "off the roster".
    return roster.rows.length >= COMPANY_ROSTER_READ_LIMIT ? unreadable : offRoster;
  }

  const profileId = row.profileId || null;
  const [readiness, recordedWork, nameVisible] = await Promise.all([
    getWorkerReadiness([workerId])
      .then((m) => m.get(workerId) ?? null)
      .catch(() => null),
    readRecordedWorkFor(profileId ?? ""),
    viewerHasWorkerRelation(supabase, workerId, profileId).catch(() => false),
  ]);

  // The person page's rule: the work model is composed only when the viewer
  // already sees recorded work, and a truncated or unreadable read yields no
  // figure (UNKNOWN), never a partial total.
  const wi =
    recordedWork.status === "ok" && recordedWork.entries.length > 0
      ? await loadWorkIntelligence({ supabase, userId: user.id }, workerId, { focus: "all" }).catch(
          () => null,
        )
      : null;
  const relationships = wi
    ? await readVisibleExperienceRelationships(supabase, profileId ?? "").catch(() => null)
    : null;
  const experience = wi && !wi.coverage.truncated ? experienceFiguresOf(wi, relationships) : null;

  const model = derivePersonRosterModel({
    workerId,
    row: {
      status: row.status,
      displayName: row.displayName,
      operationsTitle: row.operationsTitle,
      availabilityStatus: row.availabilityStatus,
      availableFrom: row.availableFrom,
      locationCountry: row.locationCountry,
      currentProjects: row.currentProjects,
      professions: row.professions,
    },
    nameVisible,
    readiness,
    recordedWork,
    experienceHours: experience?.professionalExperienceHours ?? null,
    experienceMinHours: experience?.professionalExperienceMinHours ?? null,
  });
  return { kind: "context", view: await localizePersonContext(model) };
}

async function localizePersonContext(model: PersonContextModel): Promise<EntityContextView> {
  const locale = await getLocale();
  const active = toActiveLocale(locale);
  const [tPanel, tPeople, tWorkers, tReady, tProf, tCv, tHub, tlm, tChat] = await Promise.all([
    getTranslations("workspace.panel"),
    getTranslations("people"),
    getTranslations("roleDashboards.company.workers"),
    getTranslations("workerReadiness"),
    getTranslations("professions"),
    getTranslations("cv"),
    getTranslations("profileHub.pillars.availability"),
    getTranslations("labourMarket"),
    getTranslations("conversation.chat"),
  ]);
  const notStated = tPanel("notStated");
  const fact = (label: string, value: string | null): ContextFact =>
    value ? { label, value } : { label, value: notStated, unknown: true };
  /** A count the read did not answer is unknown — never 0 (SEP-7). */
  const count = (label: string, value: number | null): ContextFact =>
    value === null ? { label, value: notStated, unknown: true } : { label, value: String(value) };

  const facts: ContextFact[] = [];

  // The link's status first: an ended or pending link must never read as a
  // current team member. The same word the team list prints.
  if (model.rosterStatus) {
    facts.push({
      label: tWorkers("columnStatus"),
      value: rosterStatusWord(
        {
          statusWordActive: tWorkers("statusWordActive"),
          statusWordPending: tWorkers("statusWordPending"),
          statusWordAccepted: tWorkers("statusWordAccepted"),
          statusWordCancelled: tWorkers("statusWordCancelled"),
          statusWordExpired: tWorkers("statusWordExpired"),
          statusWordEnded: tWorkers("statusWordEnded"),
        },
        model.rosterStatus,
      ),
    });
  }

  const professionNames = model.professions
    .map((p) => professionDisplayName(p, (slug) => (tProf.has(slug) ? tProf(slug) : null)))
    .filter((n): n is string => n !== null);
  facts.push(fact(tCv("profession"), professionNames.length > 0 ? professionNames.join(", ") : null));
  // A role the organization gave is its own fact (SEP-5) and is said only
  // when it exists.
  if (model.role) facts.push({ label: tPanel("fieldRole"), value: model.role });

  // The person's OWN stated availability — the team list's words.
  const availabilityKey = model.availabilityStatus;
  const availability =
    availabilityKey && tWorkers.has(`identity.availability.${availabilityKey}`)
      ? (tWorkers(`identity.availability.${availabilityKey}` as never) as string)
      : null;
  const from = model.availableFrom ? formatUtcDate(model.availableFrom, active) : null;
  facts.push(
    fact(
      tHub("label"),
      availability && from
        ? `${availability} · ${tPeople("availableFrom", { date: from })}`
        : availability,
    ),
  );
  const country =
    model.country && tlm.has(`countryNames.${model.country}`)
      ? (tlm(`countryNames.${model.country}` as never) as string)
      : model.country;
  facts.push(fact(tPanel("fieldLocation"), country));

  // The readiness signals, with the readiness summary's own names. Signals,
  // not a rating: no total, no order, no percentage.
  facts.push(count(tReady("journalEntries"), model.journalEntries));
  facts.push(count(tReady("declaredSkills"), model.declaredSkills));
  facts.push(count(tReady("confirmedSkills"), model.confirmedSkills));
  if (model.standing === "roster") {
    facts.push(count(tReady("openReview"), model.openReviewItems));
    if (model.lastActivity) {
      const last = formatUtcDate(model.lastActivity, active);
      if (last) facts.push({ label: tReady("lastActivity"), value: last });
    }
  }

  // ── history: the recorded work this viewer may see ───────────────────────
  const history: ContextHistoryEntry[] = (model.history ?? []).map((h) => {
    const kind = h.kind === "practice" ? tPeople("kindPractice") : tPeople("kindEmployment");
    const span = h.current
      ? ` — ${tPeople("workCurrent")}`
      : h.endedAt
        ? ` — ${formatUtcDate(h.endedAt, active) ?? h.endedAt}`
        : "";
    const head = [h.title, h.organizationName].filter(Boolean).join(" · ");
    return { text: `${head} (${kind})${span}`, at: h.startedAt };
  });

  // ── related: the projects the person is on. Named, not opened — the
  // team list's read carries their titles, not their ids.
  const related: ContextRelated[] = model.currentProjects.map((title) => ({ label: title, ref: null }));

  // ── actions: the person's own full card, for the person themself ─────────
  const actions: ContextAction[] =
    model.standing === "self"
      ? [{ kind: "chip", chipId: "player-card", label: tChat("chipMyCard") }]
      : [];

  // The recorded-work note says what is shown: the part this viewer may see.
  const notes = [tPanel("contactNote")];
  if (model.standing === "roster") {
    notes.push(model.history === null ? tPeople("workUnavailable") : tPeople("workScopeNote"));
  }

  const hoursText =
    model.experienceHours !== null && model.experienceHours > 0
      ? tPeople("recordedExperienceHours", {
          hours: hoursRangeText(model.experienceMinHours, model.experienceHours, (h) =>
            new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(h),
          ),
        })
      : null;

  return {
    ref: { type: "person", id: model.workerId },
    title: model.name ?? tPeople("anonymousName", { token: anonymizedWorkerToken(model.workerId) }),
    // A person carries no trust marker of their own in this read.
    badge: null,
    description: hoursText,
    facts,
    contactNote: notes.join("\n"),
    // A person is not a set of requirements to tick off.
    requirements: [],
    history,
    related,
    // No derived advice about a person: nothing here may read as a judgement.
    recommendations: [],
    actions,
  };
}
