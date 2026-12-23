import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import type { TeamBrigade } from "@/lib/company/team-brigades";
import type { CompanyRoster } from "@/lib/company/people-outside-teams";

/**
 * The company's team structure as a person reads it: the real component over
 * the real catalogues. It holds what the pure roster tests cannot: the team
 * count reads as a counted noun in every locale ("1 team", never "1 teams"),
 * and a failed engagement-members read is said on the screen, so "Not in a
 * team" never looks complete when it is not.
 */
const WEB = join(__dirname, "..", "..");
const LOCALES = ["lt", "en", "da", "de", "et", "lv", "nl", "no", "pl", "ru", "sv", "uk"] as const;
const reads = vi.hoisted(() => ({ locale: "en" }));

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children?: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) =>
    createTranslator({
      locale: reads.locale,
      messages: JSON.parse(readFileSync(join(WEB, "messages", `${reads.locale}.json`), "utf8")),
      namespace: namespace as never,
      // A missing key or a broken message throws here instead of printing its name.
      onError: (e) => {
        throw e;
      },
    }),
}));

const { CompanyTeamStructure } = await import("@/components/app/organization/company-team-structure");

const team = (n: number): TeamBrigade =>
  ({ id: `t${n}`, name: `Team ${n}`, createdAt: "2026-12-01", members: [] }) as unknown as TeamBrigade;

async function render(locale: string, teamCount: number, roster: CompanyRoster | null = null) {
  reads.locale = locale;
  const element = await CompanyTeamStructure({
    organizationName: "Pavyzdys UAB",
    teams: Array.from({ length: teamCount }, (_, i) => team(i)),
    roster,
    scope: "company",
    rosterReadLimit: 50,
  });
  return renderToStaticMarkup(element);
}

/** The root line's count and the word printed beside it. */
function rootCountLine(html: string): string {
  const m = html.match(/>(\d+)<\/span><span class="min-w-0 text-xs text-text-muted">([^<]*)<\/span>/);
  if (!m) throw new Error("root count line not found");
  return `${m[1]} ${m[2]}`;
}

describe("the team lead in the structure", () => {
  it.each(LOCALES)("is named beside the person in %s, and nobody else is", async (locale) => {
    reads.locale = locale;
    const member = (n: number, teamRole?: "lead" | "member") => ({ engagementId: `e${n}`, profileId: `u${n}`, name: `Darbuotojas Nr. ${n}`, provenance: "direct" as const, ...(teamRole ? { teamRole } : {}) });
    const html = renderToStaticMarkup(
      await CompanyTeamStructure({
        organizationName: "Pavyzdys UAB",
        teams: [{ ...team(1), members: [member(1), member(2, "lead"), member(3, "member")] }],
        roster: null,
        scope: "company",
        rosterReadLimit: 50,
      }),
    );
    const lead = JSON.parse(readFileSync(join(WEB, "messages", `${locale}.json`), "utf8")).teamBrigades.structure.lead;
    expect(html.split(`>${lead}<`)).toHaveLength(2);
    expect(html.indexOf(`>${lead}<`)).toBeGreaterThan(html.indexOf("Darbuotojas Nr. 2"));
    expect(html.indexOf(`>${lead}<`)).toBeLessThan(html.indexOf("Darbuotojas Nr. 3"));
  });
});

describe("the team structure's team count", () => {
  it("is a counted noun: one team, several teams", async () => {
    expect(rootCountLine(await render("en", 1))).toBe("1 team");
    expect(rootCountLine(await render("en", 3))).toBe("3 teams");
  });

  it("follows the Lithuanian master's plural forms", async () => {
    expect(rootCountLine(await render("lt", 1))).toBe("1 komanda");
    expect(rootCountLine(await render("lt", 2))).toBe("2 komandos");
    expect(rootCountLine(await render("lt", 10))).toBe("10 komandų");
    expect(rootCountLine(await render("lt", 21))).toBe("21 komanda");
  });

  it("uses each language's own forms where they differ", async () => {
    expect(rootCountLine(await render("pl", 1))).toBe("1 zespół");
    expect(rootCountLine(await render("pl", 5))).toBe("5 zespołów");
    expect(rootCountLine(await render("ru", 2))).toBe("2 команды");
    expect(rootCountLine(await render("uk", 5))).toBe("5 команд");
    expect(rootCountLine(await render("de", 1))).toBe("1 Team");
  });

  it.each(LOCALES)("renders in %s for every count without a broken message", async (locale) => {
    for (const n of [1, 2, 5, 11, 21]) {
      expect(rootCountLine(await render(locale, n))).toMatch(new RegExp(`^${n} \\S`));
    }
  });
});

describe("'Not in a team' when the engagement members could not be read", () => {
  const roster = (incomplete: boolean): CompanyRoster => ({
    people: [{ profileId: "pa", name: "Ana" }],
    capped: false,
    incomplete,
  });

  it("says the list may be incomplete and still shows the people it knows", async () => {
    const html = await render("en", 1, roster(true));
    expect(html).toContain('data-testid="company-team-outside-incomplete"');
    expect(html).toContain("may be incomplete");
    expect(html).toContain("Ana");
  });

  it("says nothing of the kind when both roster reads answered", async () => {
    const html = await render("en", 1, roster(false));
    expect(html).not.toContain("company-team-outside-incomplete");
  });

  it.each(LOCALES)("has the incomplete note in %s", async (locale) => {
    expect(await render(locale, 0, roster(true))).toContain('data-testid="company-team-outside-incomplete"');
  });
});
