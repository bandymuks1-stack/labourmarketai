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
const COMPARE_MODEL = "lib/organization/team-need-comparison.ts";
const LOCALES = ["lt", "en", "da", "de", "nl", "pl", "ru", "sv", "uk"] as const;

type Tree = { [key: string]: string | Tree };
const messages = (locale: string): { period: Tree; compare: Tree } =>
  (JSON.parse(read(`messages/${locale}.json`)) as { teamRecordedWork: { period: Tree; compare: Tree } }).teamRecordedWork;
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
    expect(page).toMatch(/view === "work" && organizationId \? \(\s*<TeamPeriodWorkView/);
    expect(page).toMatch(/view === "compare" && organizationId \? \(\s*<TeamNeedComparisonView/);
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
    expect(page).toMatch(/listStatedNeeds\(organizationId\)/);
  });

  it("a team, a need and a pair from the URL are accepted only when they are this organization's own", () => {
    expect(page).toMatch(/teamScopeOptions\(teamRoster\.people, initialBrigades\.teams\)/);
    expect(page).toMatch(/resolveTeamWorkScope\(scopePeople, scopeTeams, typeof sp\.team === "string" \? sp\.team : null\)/);
    expect(page).toMatch(/\(statedNeeds \?\? \[\]\)\.find\(\(n\) => n\.id === sp\.need\) \?\? null/);
    expect(page).toMatch(/pickedTeams\(teamOptions, typeof sp\.a === "string" \? sp\.a : null, typeof sp\.b === "string" \? sp\.b : null\)/);
    // Nothing else reads these parameters.
    expect(page.match(/\bsp\.(?:team|need|a|b)\b/g)?.length).toBe(7);
  });

  it("the comparison is offered only with two teams and a need that states its requirements", () => {
    expect(page).toMatch(/organizationId && teamOptions\.length >= 2 && requestedView !== "structure"\s*\? listStatedNeeds/);
    expect(page).toMatch(/compare: \(compareNeeds\?\.length \?\? 0\) > 0/);
    expect(page).toMatch(/const canCompare = teamOptions\.length >= 2 && \(statedNeeds\?\.length \?\? 0\) > 0;/);
    expect(page).toMatch(/\{canCompare \? \(\s*<Link href=\{teamCompareHref\(currentOrg\)/);
    expect(page).toMatch(/compareHref=\{canCompare \? teamCompareHref\(currentOrg\) : null\}/);
  });

  it("the roster's compact work block stays, and the period view is not a second copy of it", () => {
    expect(page).toMatch(/<TeamRecordedWork\b/);
    expect(code(PERIOD_VIEW)).not.toMatch(/summarizeTeamWork|TeamRecordedWork\b/);
  });
});

describe("the reads are bound to the organization and to the one reader", () => {
  const reader = code(READER);

  it("every loader that takes an organization checks it against the active workspace before any read", () => {
    const READS = /\bdb\(|\.from\(|readPerson\(|loadWorkIntelligence\(|listWorkPlanEntries\(|getEmployerWorker|readOrganizationContextIds\(/;
    for (const name of ["loadTeamPeriodWork", "listStatedNeeds", "loadTeamNeedComparison"]) {
      const start = reader.indexOf(`export async function ${name}(`);
      expect(start, name).toBeGreaterThan(-1);
      const next = reader.indexOf("\nexport ", start + 1);
      const body = reader.slice(start, next === -1 ? undefined : next);
      const gate = body.search(/const caller = await callerActingFor\((?:input\.)?organizationId\);\s*if \(!caller\) return null;/);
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
    expect(reader).toMatch(/\.or\(demandsOfWorkspaceFilter\(caller\.userId, organizationId\)\)/);
    expect(reader).toMatch(/\.eq\("organization_id", organizationId\)/);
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
    expect(src).toMatch(/m\.work\.state === "no_entries"\s*\? t\("noEntriesShort"\)/);
    expect(src).toMatch(/t\("notKnownCut"\)/);
    // A plan stands beside the fact only where a plan exists.
    expect(src).toMatch(/plan\.state === "planned" \? \(/);
    expect(src).toMatch(/plan\.hours !== null \? \(/);
    // The bound is said as a fact.
    expect(src).toMatch(/t\("bound", \{ shown: work\.bound\.shown, total: work\.bound\.total \}\)/);
  });
});

describe("the comparison states facts and no verdict", () => {
  it("neither the model nor the screen orders, totals or rates a team or a person", () => {
    const model = code(COMPARE_MODEL);
    const view = code(COMPARE_VIEW);
    // The only sort in the model picks the EARLIEST of one person's own dates.
    expect(model.match(/\.sort\(/g)?.length).toBe(2);
    expect(model.match(/\.sort\(byStart\)/g)?.length).toBe(2);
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
