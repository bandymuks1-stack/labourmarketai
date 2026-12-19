import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * SOURCE PINS for "Komandos darbas" and "Palyginti pagal poreikį" on the
 * organization's People screen: where the two blocks live, what binds them to
 * one organization, and that the comparison states facts without a verdict.
 */
const WEB = join(__dirname, "..", "..");
const read = (file: string): string => readFileSync(join(WEB, file), "utf8");
const code = (file: string): string =>
  read(file)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/[^\n]*/gm, "");

const PAGE = "app/[locale]/dashboard/company/people/page.tsx";
const PERIOD_VIEW = "components/app/organization/team-period-work.tsx";
const COMPARE_VIEW = "components/app/organization/team-need-comparison.tsx";
const READER = "lib/organization/team-work-read.ts";
const NEEDS_READ = "lib/market/organization-open-needs-read.ts";
const PERIOD_MODEL = "lib/organization/team-work-summary.ts";
const COMPARE_MODEL = "lib/organization/team-need-comparison.ts";
const LOCALES = ["lt", "en", "da", "de", "nl", "pl", "ru", "sv", "uk"] as const;

type Tree = { [key: string]: string | Tree };
type TeamWorkMessages = { period: Tree; compare: Tree } & Record<string, string | Tree>;
const catalogue = (locale: string): { teamRecordedWork: TeamWorkMessages; teamBrigades: { structure: Tree } } =>
  JSON.parse(read(`messages/${locale}.json`)) as { teamRecordedWork: TeamWorkMessages; teamBrigades: { structure: Tree } };
const messages = (locale: string): TeamWorkMessages => catalogue(locale).teamRecordedWork;
const leaves = (node: Tree, prefix = ""): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === "string") out[`${prefix}${k}`] = v;
    else Object.assign(out, leaves(v, `${prefix}${k}.`));
  }
  return out;
};

describe("the People screen carries both blocks, no parallel page", () => {
  const page = code(PAGE);

  it("the two views are views of the existing People route", () => {
    expect(page).toMatch(/work: Boolean\(organizationId\)/);
    expect(page).toMatch(/view === "work" && organizationId \? \(\s*<Suspense fallback=\{<TeamWorkPending testId="[a-z-]+" \/>\}>\s*<TeamPeriodWorkView/);
    expect(page).toMatch(/view === "compare" && organizationId \? \(\s*<Suspense fallback=\{<TeamWorkPending testId="[a-z-]+" \/>\}>\s*<TeamNeedComparisonView/);
    expect(page).toMatch(/work: tTeamWork\("period\.title"\)/);
    expect(page).toMatch(/compare: tTeamWork\("compare\.title"\)/);
    // Reachable from the People directory and from the roster's own work block.
    expect(page).toMatch(/testId: "company-people-work-card"/);
    expect(page).toMatch(/data-testid="company-people-work-link"/);
  });

  it("the organization is the server-resolved one, never a value from the URL", () => {
    expect(page).toMatch(/const organizationId = employerCtx\.kind === "ok" \? employerCtx\.organizationId : null;/);
    expect(page.match(/organizationId=\{organizationId\}/g)?.length).toBe(2);
    expect(page).not.toMatch(/organizationId=\{(?:sp|currentOrg)\b/);
    expect(page).toMatch(/hasOpenNeedToCompare\(organizationId\)/);
  });

  it("a team, a need and a pair from the URL are accepted only when they are this organization's own", () => {
    expect(page).toMatch(/teamScopeOptions\(teamRoster\.people, initialBrigades\.teams\)/);
    expect(page).toMatch(/const workTeamId = typeof sp\.team === "string" \? sp\.team : null;/);
    expect(page).toMatch(/resolveTeamWorkScope\(scopePeople, scopeTeams, workTeamId\)/);
    // Worker ids are resolved for the members of teams found among THIS
    // organization's teams; an id from the URL that is no such team asks nothing.
    expect(page).toMatch(/const team = scopeTeams\.find\(\(t\) => t\.id === teamId\);\s*return team \? \[team\.members\.map\(\(m\) => m\.profileId\)\] : \[\];/);
    expect(page).toMatch(/pickedTeams\(teamOptions, typeof sp\.a === "string" \? sp\.a : null, typeof sp\.b === "string" \? sp\.b : null\)/);
    // The need's id goes to the comparison screen as text; the screen uses it
    // only when it is one of the needs it read for this organization.
    expect(page).toMatch(/needId=\{typeof sp\.need === "string" \? sp\.need : null\}/);
    expect(code(COMPARE_VIEW)).toMatch(/listStatedNeeds\(organizationId\)/);
    expect(code(COMPARE_VIEW)).toMatch(/const need = needs\.find\(\(n\) => n\.id === needId\) \?\? null;/);
    // Nothing else reads these parameters.
    expect(page.match(/\bsp\.(?:team|need|a|b)\b/g)?.length).toBe(8);
  });

  it("the comparison is offered only with two teams and an open need", () => {
    expect(page).toMatch(/organizationId && teamOptions\.length >= 2 && requestedView !== "structure"\s*\? hasOpenNeedToCompare/);
    expect(page).toMatch(/compare: compareOffered,/);
    expect(page).toMatch(/const canCompare = teamOptions\.length >= 2 && hasOpenNeed === true;/);
    expect(page).toMatch(/\{canCompare \? \(\s*<Link href=\{teamCompareHref\(currentOrg\)/);
    expect(page).toMatch(/compareHref=\{canCompare \? teamCompareHref\(currentOrg\) : null\}/);
  });

  it("to decide a link the People screen asks ONE id: it reads no need, no requirement and no catalogue", () => {
    // The needs and the ESCO bridge are read by the comparison screen alone.
    expect(page).not.toMatch(/listStatedNeeds|readOrganizationOpenNeeds|buildNeedFromRequestRow/);
    const reader = code(READER);
    const start = reader.indexOf("export async function hasOpenNeedToCompare(");
    const body = reader.slice(start, reader.indexOf("\nexport ", start + 1));
    expect(body).toMatch(/organizationHasOpenNeed\(/);
    expect(body).not.toMatch(/readOrganizationOpenNeeds|listStatedNeeds/);
    const needsRead = code(NEEDS_READ);
    const check = needsRead.slice(needsRead.indexOf("export async function organizationHasOpenNeed("));
    expect(check).toMatch(/openNeedsOf\(supabase, scope, "id"\)\.limit\(1\)/);
    expect(check).not.toMatch(/"skills"|buildNeedFromRequestRow/);
  });

  it("both screens stream: the page paints first, each screen follows into a placeholder", () => {
    expect(page).toMatch(/<Suspense fallback=\{<TeamWorkPending testId="team-period-work-pending" \/>\}>\s*<TeamPeriodWorkView/);
    expect(page).toMatch(/<Suspense fallback=\{<TeamWorkPending testId="team-need-comparison-pending" \/>\}>\s*<TeamNeedComparisonView/);
    // Inside each screen the form paints at once and the readings (one per
    // person) follow: the reads are not awaited by the form.
    const period = code(PERIOD_VIEW);
    expect(period).toMatch(/<Suspense fallback=\{<TeamWorkPending testId="team-period-pending" \/>\}>\s*<PeriodResult/);
    const periodView = period.slice(period.indexOf("export async function TeamPeriodWorkView("), period.indexOf("export function shownOfPeople("));
    expect(periodView).not.toMatch(/loadTeamPeriodWork\(/);
    const compare = code(COMPARE_VIEW);
    expect(compare).toMatch(/<Suspense fallback=\{<TeamWorkPending testId="team-compare-pending" \/>\}>\s*<ComparisonLoader/);
    const compareView = compare.slice(compare.indexOf("export async function TeamNeedComparisonView("), compare.indexOf("async function ComparisonLoader("));
    expect(compareView).not.toMatch(/loadTeamNeedComparison\(/);
    // The placeholder is the platform's one skeleton primitive.
    expect(period).toMatch(/import \{ SkeletonBlock, SkeletonCardGrid, SkeletonScreen \} from "@\/components\/app\/skeleton";/);
    expect(period).not.toMatch(/animate-pulse/);
  });

  it("a roster whose invited people could not be read says so on both screens", () => {
    // The page hands the roster's own flag to both screens, never drops it.
    expect(page.match(/rosterIncomplete=\{teamRoster\?\.incomplete === true\}/g)?.length).toBe(2);
    // Each screen shows the team structure's own note for it: one wording.
    for (const [file, testId] of [
      [PERIOD_VIEW, "team-period-roster-incomplete"],
      [COMPARE_VIEW, "team-compare-roster-incomplete"],
    ] as const) {
      const src = code(file);
      expect(src, file).toMatch(/getTranslations\("teamBrigades\.structure"\)/);
      expect(src, file).toMatch(new RegExp(`rosterIncomplete[^?]*\\? \\(\\s*<p [^>]*data-testid="${testId}"[^>]*>\\s*\\{tStructure\\("outsideIncomplete"\\)\\}`));
    }
    expect(code("components/app/organization/company-team-structure.tsx")).toMatch(/outsideIncomplete/);
    for (const locale of LOCALES) {
      expect(leaves(catalogue(locale).teamBrigades.structure).outsideIncomplete, locale).toBeTypeOf("string");
    }
  });

  it("the roster's compact work block stays, and the period view is not a second copy of it", () => {
    expect(page).toMatch(/<TeamRecordedWork\b/);
    expect(code(PERIOD_VIEW)).not.toMatch(/summarizeTeamWork|TeamRecordedWork\b/);
  });
});

describe("the reads are bound to the organization and to the one reader", () => {
  const reader = code(READER);

  it("every loader that takes an organization checks it against the active workspace before any read", () => {
    const READS =
      /\bdb\(|\.from\(|readPerson\(|loadWorkIntelligence\(|listWorkPlanEntries\(|getEmployerWorker|readOrganizationContextIds\(|readOrganizationOpenNeeds\(|organizationHasOpenNeed\(|checkWorkersReservation\(/;
    for (const name of ["loadTeamPeriodWork", "listStatedNeeds", "hasOpenNeedToCompare", "loadTeamNeedComparison"]) {
      const start = reader.indexOf(`export async function ${name}(`);
      expect(start, name).toBeGreaterThan(-1);
      const next = reader.indexOf("\nexport ", start + 1);
      const body = reader.slice(start, next === -1 ? undefined : next);
      const gate = body.search(/const caller = await callerActingFor\((?:input\.)?organizationId\);\s*if \(!caller\) return (?:null|false);/);
      expect(gate, `${name}: the gate`).toBeGreaterThan(-1);
      // Not one read stands before the gate.
      expect(body.slice(0, gate), name).not.toMatch(READS);
      expect(body.slice(gate), name).toMatch(READS);
    }
    expect(reader).toMatch(/employer\.kind !== "ok" \|\| employer\.organizationId !== organizationId\) return null;/);
  });

  it("uses the session's own client and THE work-intelligence reader; no admin client, no write", () => {
    expect(reader).toMatch(/import \{ loadWorkIntelligence \} from "@\/lib\/journal\/work-intelligence-read";/);
    expect(reader).toMatch(/import \{ createClient \} from "@\/lib\/supabase\/server";/);
    expect(reader).not.toMatch(/admin|service[_-]?role/i);
    expect(reader).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
    expect(reader).toMatch(/\.eq\("organization_id", organizationId\)/);
    // The needs come from THE one needs read, with the caller's own client
    // and the organization the gate accepted.
    expect(reader.match(/caller\.supabase as SupabaseClient, \{\s*userId: caller\.userId,\s*organizationId,?\s*\}/g)?.length).toBe(2);
  });

  it("the needs read is ONE: the workspace's open rows, shared with the roster-person fit", () => {
    const needsRead = code(NEEDS_READ);
    expect(needsRead).toMatch(/\.or\(demandsOfWorkspaceFilter\(scope\.userId, scope\.organizationId\)\)/);
    // Closed needs leave in the query, before the bound; the bound reads one past itself.
    expect(needsRead).toMatch(/\.not\("status", "in", `\(\$\{NOT_OPEN_NEED_STATUSES\.join\(","\)\}\)`\)/);
    expect(needsRead).toMatch(/NOT_OPEN_NEED_STATUSES = \[\.\.\.CLOSED_NEED_STATUSES, "draft"\] as const;/);
    // The kind and the platform-request rule are the query's too, in the ONE
    // builder the list and the one-id check share.
    const builder = needsRead.slice(needsRead.indexOf("function openNeedsOf("), needsRead.indexOf("export async function readOrganizationOpenNeeds("));
    expect(builder).toMatch(/\.or\(DEMAND_KIND_OR_FILTER\)/);
    expect(builder).toMatch(/\.is\("payload->>privacy_request_type", null\)\s*\.is\("payload->>help_type", null\)/);
    expect(needsRead.match(/\.from\("customer_requests"\)/g)?.length).toBe(1);
    expect(needsRead).toMatch(/\.limit\(ORGANIZATION_OPEN_NEEDS_LIMIT \+ 1\)/);
    expect(needsRead).toMatch(/mayBeCut: rows\.length > ORGANIZATION_OPEN_NEEDS_LIMIT/);
    expect(needsRead).not.toMatch(/admin|service[_-]?role/i);
    expect(needsRead).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
    // Both consumers call it; neither keeps a query of its own.
    for (const file of [READER, "lib/market/roster-person-fit-read.ts"]) {
      const src = code(file);
      expect(src, file).toMatch(/readOrganizationOpenNeeds\(/);
      expect(src, file).not.toMatch(/from\("customer_requests"\)|from\("skills"\)|demandsOfWorkspaceFilter|buildNeedFromRequestRow/);
    }
  });

  it("availability, plan days and evidence state come from the existing rules, not from copies", () => {
    const reader = code(READER);
    const compareModel = code(COMPARE_MODEL);
    const periodModel = code(PERIOD_MODEL);
    // THE reservation composition; no employer read and no overlap of its own.
    expect(reader).toMatch(/import \{ checkWorkersReservation \} from "@\/lib\/planning\/worker-reservation";/);
    expect(reader).toMatch(/checkWorkersReservation\(\{ workerIds, window \}\)/);
    expect(reader).not.toMatch(/getEmployerWorkerAvailability|getEmployerWorkerCommitments/);
    for (const src of [reader, compareModel]) expect(src).not.toMatch(/rangesOverlapInclusive|unavailabilityOverlaps/);
    expect(compareModel).toMatch(/import type \{ ReservationVerdict, ReservationWindow \} from "@\/lib\/workforce\/commitment-reservation";/);
    // The evidence tier rule.
    expect(compareModel).toMatch(/import \{ computeSkillSource \} from "@\/lib\/journal\/skill-source";/);
    expect(compareModel).toMatch(/evidence: computeSkillSource\(\{/);
    // The plan's days and day length.
    expect(periodModel).toMatch(/import \{ planFactsOf \} from "@\/lib\/projects\/team-view-model";/);
    expect(periodModel).toMatch(/planFactsOf\(e, clip\)/);
    expect(periodModel).not.toMatch(/86_?400_?000|expandShiftRuns|countShiftDays|split\(":"\)/);
    // The shared rules carry what this screen needed, for every consumer.
    expect(code("lib/planning/shift-pattern.ts")).toMatch(/expandShiftRuns\(pattern, planStart, planEnd, clip\)/);
    expect(code("lib/projects/team-view-model.ts")).toMatch(/export function dayHoursOf\(/);
    expect(code("lib/projects/team-view-model.ts")).toMatch(/export function planFactsOf\(/);
    expect(code("lib/projects/team-view-model.ts")).toMatch(/countShiftDays\(pattern, e\.startDate, e\.endDate, clip\)/);
  });
});

describe("the screens: plain GET forms, shared controls, 44 px", () => {
  it.each([PERIOD_VIEW, COMPARE_VIEW])("%s is a server component with a keyboard-operable GET form", (file) => {
    const src = code(file);
    expect(src).not.toMatch(/"use client"/);
    expect(src).toMatch(/<form method="get"/);
    expect(src).toMatch(/<input type="hidden" name="view" value="(work|compare)" \/>/);
    expect(src).toMatch(/\{currentOrg \? <input type="hidden" name="org" value=\{currentOrg\} \/> : null\}/);
    expect(src).not.toMatch(/<button\b|<select\b|<textarea\b|onClick|onChange/);
    expect(src.match(/<input\b(?![^>]*type="hidden")[^>]*>/g) ?? []).toEqual([]);
    for (const control of src.match(/<(?:Button|Select|Input)\b[^>]*>/g) ?? []) {
      expect(control, `${file}: ${control.slice(0, 60)}`).toMatch(/min-h-11/);
    }
    for (const link of src.match(/<Link\b[^>]*>/g) ?? []) {
      expect(link, `${file}: ${link.slice(0, 60)}`).toMatch(/min-h-11/);
    }
  });

  it("the period view keeps recorded and confirmed as two figures and says unknown as unknown", () => {
    const src = code(PERIOD_VIEW);
    expect(src).toMatch(/key: "recorded"/);
    expect(src).toMatch(/key: "confirmed"/);
    expect(src).not.toMatch(/r\.hours \+ r\.confirmedHours|hours \+ confirmedHours/);
    expect(src).toMatch(/m\.work\.state === "no_entries"\s*\? noRecords/);
    expect(src).toMatch(/t\("notKnownCut"\)/);
    // A plan stands beside the fact only where a plan exists.
    expect(src).toMatch(/plan\.state === "planned" \? \(/);
    expect(src).toMatch(/plan\.hours !== null \? \(/);
    // The bound is said as a fact.
    expect(src).toMatch(/shownOfPeople\(t, work\.bound\.shown, work\.bound\.total, work\.bound\.totalAtLeast\)/);
    expect(src).toMatch(/atLeast \? t\("boundAtLeast", \{ shown, total: people \}\) : t\("bound", \{ shown, total: people \}\)/);
  });

  it("work with entries and no stated duration is never '0 h': it is the roll-up's own 'no timed hours'", () => {
    const src = code(PERIOD_VIEW);
    // One wording with the roster roll-up of the same page, from its own keys.
    expect(src).toMatch(/noRecords=\{tWork\("memberNoReadable"\)\} noTimedHours=\{tWork\("confirmedNoHours"\)\}/);
    expect(code("components/app/organization/team-recorded-work.tsx")).toMatch(/"memberNoReadable"|memberNoReadable/);
    // Every recorded-hours figure goes through the null check.
    expect(src).toMatch(/const timed = \(h: number \| null, atLeast = false\): string => \(h === null \? noTimedHours : hours\(h, atLeast\)\);/);
    expect(src).toMatch(/value: r \? timed\(r\.hours, r\.atLeast\) : noRecords/);
    expect(src).toMatch(/value: r \? \(r\.hours === null \? noTimedHours : hours\(r\.confirmedHours, r\.atLeast\)\) : noRecords/);
    expect(src).toMatch(/m\.work\.hours === null\s*\? `\$\{t\("entries", \{ count: m\.work\.entries \}\)\} · \$\{noTimedHours\}`/);
    expect(src).toMatch(/timed\(plan\.recorded\.hours, plan\.recorded\.atLeast\)/);
    // No recorded figure is formatted from a bare hour value of a person or the team.
    expect(src).not.toMatch(/hours\(r\.hours\b|hours\(plan\.recorded\.hours\b/);
    expect(src).toMatch(/t\("untimedPeople", \{ count: r\.untimedPeople \}\)/);
    for (const locale of LOCALES) {
      const m = messages(locale);
      expect(m.memberNoReadable, locale).toBeTypeOf("string");
      expect(m.confirmedNoHours, locale).toBeTypeOf("string");
      // The two parallel wordings are gone: one way to say "no entries".
      expect(leaves(m.period)).not.toHaveProperty("noEntries");
      expect(leaves(m.period)).not.toHaveProperty("noEntriesShort");
    }
  });

  it("the comparison says every bound: people of a team, open needs, requirements outside the catalogue", () => {
    const src = code(COMPARE_VIEW);
    // "N of M" for a team past the bound (or a capped roster), per team.
    expect(src).toMatch(/comparison\.teams\.filter\(\(team\) => team\.bound\.shown < team\.bound\.people \|\| rosterCapped\)/);
    expect(src).toMatch(/data-testid=\{`team-compare-bound-\$\{team\.teamId\}`\}>\s*\{team\.name\}: \{bound\(team\.bound\.shown, team\.bound\.people\)\}/);
    expect(src).toMatch(/bound=\{\(shown, people\) => shownOfPeople\(tPeriod, shown, people, rosterCapped\)\}/);
    // More open needs than were read.
    expect(src).toMatch(/stated\?\.mayBeCut \? \(\s*<p [^>]*data-testid="team-compare-needs-bound">\{t\("needsBound", \{ count: stated\.limit \}\)\}/);
    // Picked requirements the catalogue does not hold.
    expect(src).toMatch(/comparison\.need\.outsideCatalogue > 0 \? \(\s*<p [^>]*data-testid="team-compare-outside-catalogue">\s*\{t\("outsideCatalogue", \{ count: comparison\.need\.outsideCatalogue \}\)\}/);
    // A failed needs read is said; an organization without a stated need is said differently.
    expect(src).toMatch(/stated === null \? \(\s*<Notice tone="warning" testId="team-compare-unread">/);
    expect(src).toMatch(/needs\.length === 0 \? \(\s*<Notice testId="team-compare-no-needs">\{t\("noStatedNeeds"\)\}/);
    // The reader reads and asks about every person it shows.
    const reader = code(READER);
    expect(reader).toMatch(/const shown = \(t: TeamWorkScope\): readonly TeamScopePerson\[\] => t\.people\.slice\(0, TEAM_PERIOD_MAX\);/);
    expect(reader).toMatch(/for \(const t of teams\) for \(const p of shown\(t\)\) people\.set\(p\.profileId, p\);/);
    expect(reader).toMatch(/rosterPeople: t\.people\.length,/);
    expect(reader).toMatch(/members: shown\(t\)\.map\(/);
  });
});

describe("the comparison states facts and no verdict", () => {
  it("neither the model nor the screen orders, totals or rates a team or a person", () => {
    const model = code(COMPARE_MODEL);
    const view = code(COMPARE_VIEW);
    // Nothing is ordered: not the teams, not the people, not the rows.
    expect(model).not.toMatch(/\.sort\(|\.reduce\(|toFixed|%/);
    expect(view).not.toMatch(/\.sort\(|\.reduce\(|Math\.|toFixed|%/);
    for (const src of [model, view]) {
      expect(src).not.toMatch(/\b(score|rank|rating|winner|best|better|percent|percentage|total)\b/i);
    }
    // No count of holders is rendered as a figure for a team.
    expect(view).not.toMatch(/\{cell\.holders\.length\}|\{team\.members\.length\}/);
    // Evidence words come from the one evidence vocabulary.
    expect(view).toMatch(/getTranslations\("evidenceTier"\)/);
    expect(view).toMatch(/tEvidence\(EVIDENCE_TIER_MESSAGE_KEY\[tier\]\)/);
  });

  it("rows follow the need and columns follow the pick", () => {
    const view = code(COMPARE_VIEW);
    expect(view).toMatch(/comparison\.requirements\.map\(\(row\) =>/);
    expect(view).toMatch(/row\.cells\.map\(\(cell, i\) =>/);
    expect(view).toMatch(/comparison\.teams\.map\(\(team, i\) =>/);
  });
});

describe("the words", () => {
  it("every locale that has the roster's work block has both new blocks, with the same keys", () => {
    const lt = messages("lt");
    const ltKeys = { period: Object.keys(leaves(lt.period)).sort(), compare: Object.keys(leaves(lt.compare)).sort() };
    for (const locale of LOCALES) {
      const m = messages(locale);
      expect(Object.keys(leaves(m.period)).sort(), `${locale} period`).toEqual(ltKeys.period);
      expect(Object.keys(leaves(m.compare)).sort(), `${locale} compare`).toEqual(ltKeys.compare);
      for (const [key, value] of Object.entries({ ...leaves(m.period, "period."), ...leaves(m.compare, "compare.") })) {
        expect(value.trim().length, `${locale} ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("the Lithuanian master names the two blocks plainly", () => {
    const lt = messages("lt");
    expect(lt.period.title).toBe("Komandos darbas");
    expect(lt.compare.title).toBe("Palyginti pagal poreikį");
  });

  it("every key the two screens ask for exists", () => {
    const lt = messages("lt");
    const asked = (file: string, translator: string): string[] =>
      [...code(file).matchAll(new RegExp(`\\b${translator}\\("([A-Za-z.-]+)"`, "g"))].map((m) => m[1]!);
    const period = leaves(lt.period);
    const compare = leaves(lt.compare);
    for (const key of asked(PERIOD_VIEW, "t")) expect(period[key], `period.${key}`).toBeTypeOf("string");
    for (const key of asked(COMPARE_VIEW, "t")) expect(compare[key], `compare.${key}`).toBeTypeOf("string");
    for (const key of asked(COMPARE_VIEW, "tPeriod")) expect(period[key], `period.${key}`).toBeTypeOf("string");
    // The period options are built from the model's own keys.
    for (const key of ["month", "last-month", "three-months", "custom"]) expect(period[`periods.${key}`]).toBeTypeOf("string");
    // And nothing unused is shipped.
    const used = new Set([...asked(PERIOD_VIEW, "t"), ...asked(COMPARE_VIEW, "tPeriod"), "title"]);
    // The roll-up's keys the period view borrows exist too.
    for (const key of asked(PERIOD_VIEW, "tWork")) expect(lt[key], `teamRecordedWork.${key}`).toBeTypeOf("string");
    for (const key of Object.keys(period)) if (!key.startsWith("periods.")) expect(used.has(key), `unused period.${key}`).toBe(true);
    const usedCompare = new Set(asked(COMPARE_VIEW, "t"));
    for (const key of Object.keys(compare)) expect(usedCompare.has(key), `unused compare.${key}`).toBe(true);
  });

  it("no locale words the comparison as a verdict, a rating or a percentage", () => {
    // Whole words, Unicode-aware (\b does not see Lithuanian or Cyrillic letters).
    const stems = [
      "best", "better", "worse", "winner", "score", "rating", "rank\\p{L}*", "geriaus\\p{L}*", "geresn\\p{L}*", "blogesn\\p{L}*",
      "laimėtoj\\p{L}*", "įvertinim\\p{L}*", "reiting\\p{L}*", "beste\\p{L}*", "besser\\p{L}*", "bedre", "bedst\\p{L}*", "bättre",
      "bäst\\p{L}*", "lepsz\\p{L}*", "najleps\\p{L}*", "лучш\\p{L}*", "кращ\\p{L}*", "найкращ\\p{L}*", "рейтинг\\p{L}*",
    ];
    const verdict = new RegExp(`%|(?<!\\p{L})(?:${stems.join("|")})(?!\\p{L})`, "iu");
    expect("Geriausia komanda").toMatch(verdict);
    expect("Лучшая команда").toMatch(verdict);
    expect("Davon von anderen bestätigt").not.toMatch(verdict);
    for (const locale of LOCALES) {
      const m = messages(locale);
      for (const [key, value] of Object.entries({ ...leaves(m.period, "period."), ...leaves(m.compare, "compare.") })) {
        expect(value, `${locale} ${key}`).not.toMatch(verdict);
      }
    }
  });
});
