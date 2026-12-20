import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CONFIRMED_HOURS_STEPS } from "@/lib/journal/confirmed-hours-steps";
import { LEAGUE_MEASURES, LEAGUE_PERIOD_KEYS } from "@/lib/leagues/divisions";

/**
 * DIVISIONS AND LEAGUES STATE REAL ACTIVITY, ONE KIND OF WORK AT A TIME
 * (decision 0035, FN-12.6).
 *
 * The behaviour is pinned where it runs (`lib/leagues/divisions.test.ts`:
 * confirmed-only steps, no division below the first step, unknown never zero,
 * teams by membership, tables by one named measure). This guard holds the
 * things a behaviour test cannot see:
 *
 *  1. no name in the league code describes a person, a team or an
 *     organization across kinds of work (no overall figure, score, rating or
 *     rank), so one cannot be added without this guard failing;
 *  2. the steps are stated in ONE module and restated nowhere in the league
 *     code or its copy;
 *  3. every league sentence exists in each full catalogue, a division is
 *     always named with its kind of work and its figure, and no catalogue
 *     gives a step a name of worth;
 *  4. the organization read is the caller's own organization under the
 *     caller's own access: no privileged client, no write, no entry text;
 *  5. both views live on screens that already exist.
 */

const ROOT = join(__dirname, "..", "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
/** Code without comments: the comments name what is forbidden. */
const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

const LEAGUE_DIRS = ["lib/leagues", "components/app/leagues"] as const;
const LEAGUE_SOURCES = LEAGUE_DIRS.flatMap((dir) =>
  readdirSync(join(ROOT, dir))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => `${dir}/${f}`),
);

/** The catalogues that carry the league copy in full. */
const CATALOGUES = ["lt", "en", "ru", "nl", "de", "pl", "sv", "da", "uk"] as const;
type Json = { [key: string]: Json | string };
const catalogue = (locale: string): Json => JSON.parse(read(`messages/${locale}.json`)) as Json;
const at = (node: Json | string | undefined, path: string): Json | string | undefined =>
  path.split(".").reduce<Json | string | undefined>((n, k) => (n && typeof n === "object" ? n[k] : undefined), node);
function leaves(node: Json | string, prefix = "", out: [string, string][] = []): [string, string][] {
  if (typeof node === "string") out.push([prefix, node]);
  else for (const [k, v] of Object.entries(node)) leaves(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}
const icuArgs = (value: string): string[] => [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe("1 · nothing in the league code describes anybody across kinds of work", () => {
  it("covers the pure module, the reads and both views", () => {
    expect(LEAGUE_SOURCES).toEqual(
      expect.arrayContaining([
        "lib/leagues/divisions.ts",
        "lib/leagues/league-entries.ts",
        "lib/leagues/organization-league-read.ts",
        "components/app/leagues/person-divisions.tsx",
        "components/app/leagues/organization-league.tsx",
      ]),
    );
  });

  it("no overall figure, score, rating or rank is named", () => {
    const forbidden = /overall|score|rating|ranking|\brank|\bovr\b|leaderboard|\btier\b|\blevel\b|points\b/i;
    for (const rel of LEAGUE_SOURCES) {
      const hits = code(read(rel)).match(new RegExp(forbidden.source, "gi")) ?? [];
      expect(hits, rel).toEqual([]);
    }
  });

  it("the only measures a table can be ordered by are figures of one kind of work in one period", () => {
    expect([...LEAGUE_MEASURES]).toEqual(["confirmed_hours", "recorded_hours", "people", "finished_projects"]);
    expect([...LEAGUE_PERIOD_KEYS]).toEqual(["month", "year", "all"]);
  });

  it("every team row names the measure it is ordered by, and people are listed by name", () => {
    const view = read("components/app/leagues/organization-league.tsx");
    expect(view).toMatch(/data-testid="league-team"[\s\S]*?data-measure=\{league\.orderedBy\}/);
    expect(view).toContain("{rowOf(league.orderedBy)}");
    expect(view).toMatch(/t\("row", \{ activity: activityLabel, measure: t\(MEASURE_KEY\[measure\]\), period: periodDates \}\)/);
    const model = code(read("lib/leagues/divisions.ts"));
    expect(model).toMatch(/members: members\.filter\(\(m\) => m\.step === step\)\.sort\(byName\)/);
    expect(model).toMatch(/withoutDivision: members\.filter\(\(m\) => m\.step === null\)\.sort\(byName\)/);
  });
});

describe("2 · the steps of confirmed hours are stated once", () => {
  it("the list is the shared one", () => {
    expect([...CONFIRMED_HOURS_STEPS]).toEqual([100, 500, 1000, 2000, 5000, 10000]);
  });

  it("no league file, capability or league sentence restates a step", () => {
    // In code a restated list is two neighbouring steps side by side.
    for (const rel of LEAGUE_SOURCES) expect(code(read(rel)), rel).not.toMatch(/\b100\s*,\s*500\b|\b5000\s*,\s*10000\b/);
    // In copy a step is always the figure the view passes in, never written out.
    const restated = /\b(100|500|1000|2000|5000|10000|1 000|2 000|5 000|10 000)\b/;
    for (const locale of CATALOGUES) {
      for (const [path, value] of leaves(at(catalogue(locale), "leagues") as Json)) {
        expect(value, `${locale} leagues.${path}`).not.toMatch(restated);
      }
    }
    // the capability reads the same list through the same function
    const capability = read("lib/capabilities/registry.ts");
    expect(capability).toContain('import { CONFIRMED_HOURS_STEPS, confirmedHoursStanding } from "@/lib/journal/confirmed-hours-steps"');
    expect(capability).toContain('CONFIRMED_HOURS_STEPS.join(" / ")');
    expect(capability).toMatch(/wi\.scope === "all" && !wi\.coverage\.truncated \? confirmedHoursStanding\(a\.confirmedHours\) : null/);
  });
});

describe("3 · the copy", () => {
  const usedKeys = (rel: string, extra: readonly string[]): string[] => [
    ...new Set([...[...read(rel).matchAll(/\bt\("([A-Za-z.]+)"/g)].map((m) => m[1]!), ...extra]),
  ];
  const PERSON_KEYS = usedKeys("components/app/leagues/person-divisions.tsx", ["unknown", "unknownPartial"]);
  const ORGANIZATION_KEYS = usedKeys("components/app/leagues/organization-league.tsx", [
    ...LEAGUE_PERIOD_KEYS.map((k) => `period.${k}`),
    "measure.confirmedHours",
    "measure.recordedHours",
    "measure.people",
    "measure.finishedProjects",
    // asked for by the reports screen
    "partial",
  ]);

  it("the views ask for a real set of sentences", () => {
    expect(PERSON_KEYS.length).toBeGreaterThanOrEqual(14);
    expect(ORGANIZATION_KEYS.length).toBeGreaterThanOrEqual(20);
  });

  it.each(CATALOGUES)("%s carries every sentence the views ask for, with the master's arguments", (locale) => {
    const lt = catalogue("lt");
    const own = catalogue(locale);
    for (const [namespace, keys] of [
      ["leagues.person", PERSON_KEYS],
      ["leagues.organization", ORGANIZATION_KEYS],
    ] as const) {
      for (const key of keys) {
        const value = at(own, `${namespace}.${key}`);
        const master = at(lt, `${namespace}.${key}`);
        expect(typeof value, `${locale} ${namespace}.${key}`).toBe("string");
        expect((value as string).trim(), `${locale} ${namespace}.${key}`).not.toBe("");
        expect(icuArgs(value as string), `${locale} ${namespace}.${key}`).toEqual(icuArgs(master as string));
      }
    }
    for (const path of ["cvExport.blocks.divisions", "reports.org.league.title"]) {
      expect(typeof at(own, path), `${locale} ${path}`).toBe("string");
    }
  });

  it("no catalogue carries a sentence the views do not ask for", () => {
    const lt = at(catalogue("lt"), "leagues") as Json;
    expect(leaves(lt.person!).map(([k]) => k).sort()).toEqual([...PERSON_KEYS].sort());
    expect(leaves(lt.organization!).map(([k]) => k).sort()).toEqual([...ORGANIZATION_KEYS].sort());
  });

  it.each(CATALOGUES)("%s names a division with its kind of work and its figure, never a name of worth", (locale) => {
    const leagues = at(catalogue(locale), "leagues") as Json;
    // A figure row names kind of work, measure and period (decision 0035);
    // a division names its figure on its own kind of work's row.
    for (const ns of ["person", "organization"]) {
      expect(at(leagues, `${ns}.row`)).toMatch(/\{activity\}.*\{measure\}.*\{period\}/);
    }
    expect(at(leagues, "person.step")).toMatch(/\{step\}/);
    expect(at(leagues, "organization.division")).toMatch(/\{step\}/);
    const worth =
      /bronz|silver|sidabr|silber|zilver|srebr|серебр|срібл|gold|auks|goud|złot|золот|platin|diamond|deimant|master|meistr|мастер|майстер|elite|elit|champion|čempion|чемпион|чемпіон|legend/i;
    for (const [path, value] of leaves(leagues)) expect(value, `${locale} leagues.${path}`).not.toMatch(worth);
  });
});

describe("4 · the organization's league is read under the caller's own access", () => {
  const readSource = code(read("lib/leagues/organization-league-read.ts"));

  it("the organization is the one the caller acts for, resolved on the server", () => {
    expect(readSource).toMatch(/const employer = await requireEmployerCompany\(\);/);
    expect(readSource).toMatch(/\.eq\("organization_id", employer\.organizationId\)/);
    // the reader takes a period and a measure, never an organization
    expect(readSource).toMatch(/export async function readOrganizationLeague\(opts: \{\s*readonly period: LeaguePeriodKey;\s*readonly orderBy: LeagueMeasure;\s*\}\)/);
  });

  it("no privileged client, no function call, no write", () => {
    expect(readSource).not.toMatch(/supabase\/admin|createAdminClient|service_role/);
    expect(readSource).not.toMatch(/\.rpc\(|\.insert\(|\.update\(|\.delete\(|\.upsert\(/);
    const tables = [...readSource.matchAll(/\.from\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]).sort();
    expect([...new Set(tables)]).toEqual(["engagement_contexts", "journal_entries", "organizations", "projects"]);
  });

  it("live entries only, each correction chain once, and never the entry text", () => {
    expect(readSource).toMatch(/liveJournalEntriesOnly\(/);
    expect(code(read("lib/leagues/league-entries.ts"))).toMatch(/for \(const row of countedOnce\(rows\)\)/);
    expect(readSource).not.toMatch(/original_text|clean_text|photo/);
  });

  it("confirmed means confirmed by somebody other than the person", () => {
    expect(code(read("lib/leagues/league-entries.ts"))).toMatch(
      /reviewResult: deriveIndependentReviewResult\(row\.journal_entry_confirmations, subjectProfileId\)/,
    );
  });

  it("the teams are the caller's own teams, the same rule as the people page's team work", () => {
    // A team is an organizations row its OWNER holds (create_team_v1); no
    // column ties it to a company. The people page (FN-3.7 team work) reads
    // exactly the caller's own teams; the league reads no wider.
    expect(readSource).toMatch(/\.eq\("owner_profile_id", userId\)\s*\.eq\("organization_type", "team"\)/);
    expect(code(read("lib/company/team-brigades.ts"))).toMatch(
      /\.eq\("owner_profile_id", user\.id\)\s*\.eq\("organization_type", "team"\)/,
    );
    // and a team counts only hours recorded in THIS organization
    expect(readSource).toMatch(/const personKey = personKeyByProfileId\.get\(r\.profile_id\);\s*\/\/[^\n]*\n\s*if \(!personKey\) return \[\];/);
  });

  it("a read that stopped short states no league", () => {
    expect(readSource).toMatch(/if \(read\.truncated \|\| rows\.length > ENTRY_CEILING\) return \{ status: "unavailable", reason: "partial" \};/);
  });
});

describe("6 · no explanatory text (owner 2026-12-20)", () => {
  it("neither view asks for an intro, a hint, a note or a basis sentence", () => {
    for (const rel of ["components/app/leagues/person-divisions.tsx", "components/app/leagues/organization-league.tsx"]) {
      expect(code(read(rel)), rel).not.toMatch(/\bt\("[^"]*(intro|hint|note|basis|explain|help|description)[^"]*"/i);
    }
  });
});

describe("5 · both views live on screens that already exist (decision 0034)", () => {
  it("a person's divisions are a block of the Living CV with its own address", () => {
    const page = read("app/[locale]/cv/page.tsx");
    expect(page).toMatch(/<CvTabPanel block="divisions" active=\{activeBlock\}>\s*\{divisions !== null \? \(\s*<PersonDivisionsBlock/);
    // read only when it is the block on screen, and from the person's own whole reading
    expect(page).toMatch(/activeBlock === "divisions"\s*\? derivePersonDivisions\(\{\s*wi: await loadOwnWorkIntelligence\(\)\.catch\(\(\) => null\),/);
    expect(read("components/app/leagues/person-divisions.tsx")).toMatch(/id="cv-divisions"/);
  });

  it("an organization's league is a view of the reports screen", () => {
    const page = read("app/[locale]/dashboard/reports/page.tsx");
    expect(page).toMatch(/\{ key: "league", title: "org\.league\.title", icon: Layers \}/);
    // No calculation-basis note under the league: each row names its measure.
    expect(page).not.toContain('basisKey="orgLeague"');
    expect(page).toMatch(/view\.kind === "org" && section\.key === "league"/);
    for (const dir of ["app/[locale]/dashboard/league", "app/[locale]/dashboard/leagues", "app/[locale]/dashboard/divisions"]) {
      expect(existsSync(join(ROOT, dir, "page.tsx")), dir).toBe(false);
    }
  });
});
