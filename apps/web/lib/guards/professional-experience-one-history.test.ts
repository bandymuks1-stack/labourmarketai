import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ONE PERSON = ONE CONTINUOUS PROFESSIONAL HISTORY (decision 0025, 2026-10-17).
 *
 * What this protects:
 *  1. every surface that states a person's experience reads the ONE reading
 *     (`deriveProfessionalExperience`) — no second total arithmetic anywhere;
 *  2. the reading is pure, reads no finance, and never attributes an
 *     organization's records about other people to a leader;
 *  3. roles (ownership / management) reach the reading through the one
 *     membership spine and carry no hours;
 *  4. a confirmation state never filters a line out;
 *  5. the copy exists in every locale the Work-in-Numbers block is published in.
 */

const root = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8").replace(/\r\n/g, "\n");
const code = (rel: string) =>
  read(rel)
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join("\n");

const reading = read("lib/journal/professional-experience.ts");
const reader = read("lib/journal/professional-experience-read.ts");
const scale = read("components/app/work-in-numbers/experience-scale.tsx");
const station = read("app/[locale]/dashboard/work-in-numbers/page.tsx");
const section = read("components/app/journal-work-intelligence.tsx");
const cvBuilder = read("lib/cv-export/verified-cv.ts");
const cvPage = read("app/[locale]/cv/page.tsx");
const profilePage = read("app/[locale]/dashboard/profile/page.tsx");
const identityFacts = read("lib/player-card/identity-facts.ts");
const capabilities = read("lib/capabilities/domain-action-capabilities.ts");

describe("1 · one reading, every surface", () => {
  it("the experience scale derives the total through the one reading and does no arithmetic of its own", () => {
    expect(scale).toContain('from "@/lib/journal/professional-experience"');
    expect(scale).toMatch(/deriveProfessionalExperience\(\{ wi, relationships, projectNames \}\)/);
    expect(scale).toContain('testId="wi-experience-total"');
    expect(scale).not.toMatch(/all\.hours \+|\+ orgHours|\.reduce\(\(s, l\) => s \+ l\.hours/);
  });
  it("the station and the shared section hand the scale the person's relationships", () => {
    expect(station).toContain("readOwnExperienceRelationships(supabase, user.id)");
    expect(station).toContain("<ExperienceScale wi={wi} locale={locale} t={t} relationships={relationships} />");
    expect(section).toContain("relationships?: readonly ExperienceRelationship[] | null;");
    expect(section).toContain("<ExperienceScale wi={wi} locale={locale} t={t} relationships={relationships} />");
  });
  it("the Living CV carries the reading as data (so the MCP cv.verified.get states the same history) and prints its total", () => {
    expect(cvBuilder).toContain("professionalExperience: ProfessionalExperience | null;");
    // the same derivation, with the total UNKNOWN when relationships are unread (one rule, 2026-10-20)
    expect(cvBuilder).toMatch(/professionalExperience: workIntelligence\s*\?\s*withUnknownTotalWhenUnattributed\(\s*deriveProfessionalExperience\(\{/);
    expect(cvBuilder).toContain("readOwnExperienceRelationships(supabase, user.id)");
    expect(capabilities).toMatch(/read\("cv\.verified\.get"[\s\S]*?buildVerifiedCv\(\)/);
    expect(cvPage).toContain('data-testid="cv-professional-experience-total"');
    // The fact strip states the total from the same reading (owner reference 2026-11-24).
    expect(cvPage).toMatch(/experience\.hours !== null && experience\.hours\.total > 0/);
    expect(cvPage).toContain('tPremium("facts.experienceTotal")');
    expect(cvPage).toMatch(/const experienceTotal = cv\.professionalExperience\?\.hours \?\? null;/);
  });
  it("keeps source-text skill samples opt-in on the shared verified-CV reader", () => {
    expect(cvBuilder).toMatch(/export async function buildVerifiedCv\(\s*options: \{ readonly includeSkillSamples\?: boolean \} = \{\}/);
    expect(cvBuilder).toMatch(/loadWorkIntelligence\(\{ supabase, userId: user\.id \}, workerId, \{ includeSkillSamples: options\.includeSkillSamples === true \}\)/);
    expect(cvBuilder).not.toContain("includeSkillSamples: true");
  });
  it("the profile fact strip states the same total, derived by the same function", () => {
    expect(profilePage).toContain("readOwnExperienceRelationships(supabase, user.id)");
    // 2026-10-20: one helper for every identity surface (lib/journal/experience-figures.ts),
    // which derives the total with deriveProfessionalExperience — the profile, the Player
    // Card (chat + profile) and the journal page all pass the SAME figures to the strip.
    expect(profilePage).toMatch(/experienceFiguresOf\(\s*workIntelligence,\s*experienceRelationships,?\s*\)/);
    const helper = read("lib/journal/experience-figures.ts");
    expect(helper).toMatch(/deriveProfessionalExperience\(\{ wi, relationships/);
    expect(read("lib/player-card/player-card-result.ts")).toMatch(/\.\.\.experienceFiguresOf\(intel, relationships\)/);
    expect(read("app/[locale]/dashboard/journal/page.tsx")).toMatch(/\.\.\.experienceFiguresOf\(workIntelligence, manoRelationships\)/);
    expect(identityFacts).toContain('testid: "player-card-fact-experience-total"');
    expect(identityFacts).toContain('label: t("experienceTotal")');
  });
  it("no surface re-adds journal and organization hours by hand", () => {
    for (const [name, src] of [
      ["cv page", cvPage],
      ["profile page", profilePage],
      ["identity facts", identityFacts],
      ["station", station],
    ] as const) {
      expect(src, name).not.toMatch(/recordedHoursTotal\s*\+\s*|organizationHistoryHours\s*\+\s*|\+\s*organizationHistoryHours|totalHours\s*\+\s*organization/);
    }
  });
  it("an organization viewing a person sees the ONE reading, not workers.experience_years (CV-1)", () => {
    // `workers.experience_years` is written by nothing; the person page printed
    // it as their experience. The page now states the decision-0025 figure over
    // the RLS-scoped work model it already renders, with the person's
    // engagements as far as the VIEWER's RLS returns them.
    const personPage = read("app/[locale]/dashboard/people/[workerId]/page.tsx");
    const pageCode = code("app/[locale]/dashboard/people/[workerId]/page.tsx");
    expect(pageCode).not.toMatch(/worker\.experience_years\s*>|t\("experienceYears"/);
    expect(personPage).toMatch(/experienceFiguresOf\(orgWorkIntelligence, visibleRelationships\)/);
    // the figure and, when same-day records may be the same work, its lower end (owner 2026-12-05)
    expect(personPage).toContain("experienceFigures?.professionalExperienceHours ?? null");
    expect(personPage).toContain("experienceFigures?.professionalExperienceMinHours ?? null");
    expect(personPage).toContain("readVisibleExperienceRelationships(supabase,");
    expect(personPage).toContain('data-testid="person-experience-total"');
    expect(personPage).toContain('t("recordedExperienceHours",');
    expect(personPage).not.toContain('tIdentity("experienceTotal")');
    // the scale below gets the same relationships, so its total is the same figure —
    // and, like the headline, none on a truncated read (Codex P2 on #3732)
    expect(personPage).toMatch(/relationships=\{orgWorkIntelligence\.coverage\.truncated \? null : visibleRelationships\}/);
    // a truncated read never prints a partial "total"
    expect(personPage).toMatch(/orgWorkIntelligence && !orgWorkIntelligence\.coverage\.truncated/);
    // the viewer-scoped relationships: engagement rows ONLY, under the viewer's RLS
    const start = reader.indexOf("export async function readVisibleExperienceRelationships(");
    const visible = reader.slice(start, reader.indexOf("\n}\n", start));
    expect(start).toBeGreaterThan(-1);
    expect(visible).toMatch(/\.from\("engagement_contexts"\)[\s\S]*?\.eq\("profile_id", profileId\)/);
    expect(visible).toContain(".limit(READ_LIMIT + 1)");
    expect(visible).toContain("if ((contexts.data?.length ?? 0) > READ_LIMIT) return null");
    expect(visible).not.toMatch(/readMyLedOrganizations|organization_people|readWorkedOrganizationPeriods|service_role|createAdminClient/);
  });
  it("the company-side person card never adds a period total into its headline hours (CV-4)", () => {
    const summary = code("lib/organization-evidence/person-history-summary.ts");
    const card = code("components/app/organization/person-history-summary.tsx");
    expect(summary).toMatch(/const hours = personHoursOf\(live\);/);
    expect(summary).not.toMatch(/statedHours|reduce\(\(s, r\) => s \+ \(r\.hours \?\? 0\), 0\)/);
    expect(card).toMatch(/value=\{`\$\{nf\(summary\.dayHours\)\} h`\}/);
    expect(card).not.toMatch(/summary\.statedHours/);
  });
});

describe("2 · the reading is pure, finance-free and person-scoped", () => {
  it("is pure: no IO, no clock, no i18n", () => {
    expect(reading).not.toMatch(/from "@\/lib\/supabase|server-only|fetch\(|new Date\(|getTranslations|console\./);
  });
  it("reads no invoice, payment or settlement anywhere on the path", () => {
    for (const f of ["lib/journal/professional-experience.ts", "lib/journal/professional-experience-read.ts"]) {
      expect(code(f), f).not.toMatch(/finance_records|invoice|lmc_transactions|payment|paid_at|settlement/i);
    }
  });
  it("the relationships reader reads the person's OWN rows only — never an organization's records about other people, never organization-wide hours", () => {
    expect(reader).toMatch(/\.from\("engagement_contexts"\)[\s\S]*?\.eq\("profile_id", userId\)/);
    expect(reader).not.toMatch(/organization_evidence_records|work_hour_allocations|evidence_import|service_role|createAdminClient/);
    // organization_people ONLY as the person's OWN confirmed roster row (2026-10-20):
    // every read of it is bound to linked_profile_id = the caller, never the roster.
    const rosterReads = reader.split('.from("organization_people")').slice(1);
    expect(rosterReads.length).toBe(1);
    for (const r of rosterReads) {
      expect(r.slice(0, 300)).toMatch(/\.eq\("linked_profile_id", userId\)\s*\.eq\("link_state", "linked"\)\s*\.eq\("link_method", "worker_confirmed"\)/);
    }
    expect(reader).toContain("readMyLedOrganizations()");
  });
  it("roles come from the membership spine and carry no hours in the reading", () => {
    expect(reader).toMatch(/\.in\("relationship_slug", \[\.\.\.PROFESSIONAL_HISTORY_RELATIONSHIPS, \.\.\.LEADERSHIP_RELATIONSHIPS\]\)/);
    expect(reader).toContain('const LEADERSHIP_RELATIONSHIPS = ["manager"] as const;');
    // an ExperienceRelationship has no hours field at all
    const relType = reading.slice(reading.indexOf("export type ExperienceRelationship = {"), reading.indexOf("export type ExperienceHourSource"));
    expect(relType).not.toMatch(/hours/i);
    // organization lines come from the person's own ledger in the model, keyed by their linked roster rows
    expect(reading).toMatch(/wi\.organizationDayRecords \?\? wi\.organizationContextRecords/);
    expect(reading).toContain("wi.organizationPeriodRecords");
  });
  it("a confirmation state never filters a line out; the confirmed part is a sub-figure", () => {
    expect(reading).not.toMatch(/reviewResult|confirmedHours > 0 \? [^:]*: null|\.filter\([^)]*confirmed/);
    expect(reading).toContain("journalConfirmed: round2(journalConfirmed)");
  });
  it("every not-counted line names its reason; the five reasons are the only ones", () => {
    expect(reading).toMatch(/"describes_journal_entry"\s*\|\s*"period_spans_day_records"\s*\|\s*"journal_within_organization_period"/);
    // Owner 2026-12-05: a same-day record is classified, never assumed a
    // duplicate — two more reasons, each from a positive signal.
    expect(reading).toMatch(/\|\s*"probable_same_work"[\s\S]*?\|\s*"same_time_as_journal";/);
    expect(reading).toMatch(/notCountedReason: a\.describesJournal\s*\?\s*"describes_journal_entry"\s*:\s*a\.sameDay === "probable_duplicate"\s*\?\s*"probable_same_work"\s*:\s*a\.sameDay === "same_time"\s*\?\s*"same_time_as_journal"\s*:\s*null/);
    expect(reading).toContain('notCountedReason: spansDayRecords ? "period_spans_day_records" : null');
    expect(reading).toContain('notCountedReason: counted ? null : "journal_within_organization_period"');
  });
  it("the model's all-time journal lines are NOT focus-scoped and are keyed on the model's own entries", () => {
    const source = code("lib/journal/work-intelligence.ts");
    const at = source.indexOf("const allTimeAcc = new Map<");
    const end = source.indexOf("const entryIds =", at);
    expect(at).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(at);
    const block = source.slice(at, end);
    expect(block).toContain('const historyEnd = workPeriodBounds("all", input.todayIso, null, input.horizonIso).endIso;');
    expect(block).toContain("const history = derived.filter((d) => !isValidIsoDate(d.time.day) || d.time.day <= historyEnd);");
    expect(block).toMatch(/for \(const d of history\)/);
    expect(block).not.toMatch(/scoped|focus/i);
    expect(source.slice(end)).toMatch(/^const entryIds = history\.map\(\(d\) => d\.entry\.entryId\)\.sort\(\);/);
    expect(source).toContain("derived.filter((d) => !isValidIsoDate(d.time.day) || d.time.day <= bounds.endIso)");
  });
});

describe("3 · copy in every published locale", () => {
  const KEYS = [
    "totalLabel",
    "totalSub",
    "totalSubJournalOnly",
    "totalSource",
    "totalSourceConfirmed",
    "ruleOnce",
    "rulePeriods",
    "ruleRoles",
    "breakdownTitle",
    "personalRecords",
    "orgUnnamed",
    "rowJournal",
    "rowJournalConfirmed",
    "rowOrganization",
    "rowSpan",
    "rowNoHours",
    "roleNow",
    "roleDatesNotRecorded",
    "businessPeriod",
    "datesNotDocumented",
    "projectsTitle",
    "projectUnnamed",
    "notCountedTitle",
    "notCounted.describes_journal_entry",
    "notCounted.period_spans_day_records",
    "notCounted.journal_within_organization_period",
    "rolesUnknown",
    "source.journal",
    "source.organization_day",
    "source.organization_period",
  ];
  for (const loc of ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"] as const) {
    it(`${loc}: journal.intelligence.experience, cvExport and playerCard.identity carry the keys with real text`, () => {
      const j = JSON.parse(read(`messages/${loc}/journal.json`)) as { intelligence: { experience: Record<string, unknown> } };
      const exp = j.intelligence.experience;
      for (const key of KEYS) {
        const value = key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], exp);
        expect(typeof value === "string" && value.trim().length > 0, `${loc}.experience.${key}`).toBe(true);
      }
      // the old contradiction is gone
      expect(exp.ruleSeparate).toBeUndefined();
      const base = JSON.parse(read(`messages/${loc}.json`)) as {
        cvExport: { premium: { facts: Record<string, string> }; professionalExperienceTotal: string; professionalExperienceNotCounted: string };
        playerCard: { identity: Record<string, string> };
      };
      expect(base.cvExport.premium.facts.experienceTotal).toMatch(/\S/);
      expect(base.cvExport.professionalExperienceTotal).toContain("{total}");
      expect(base.cvExport.professionalExperienceNotCounted).toContain("{hours}");
      expect(base.playerCard.identity.experienceTotal).toMatch(/\S/);
    });
  }
});

describe("4 · one organization identity with a name history (owner correction 2026-10-17)", () => {
  const orgHistory = read("lib/cv-export/organization-history.ts");
  const evidenceRead = read("lib/organization-evidence/worker-evidence-read.ts");
  const context = read("lib/organization-evidence/professional-history-context.ts");
  const lines = read("components/app/cv/organization-history-lines.ts");
  const leadership = read("components/app/organization/organizations-leadership.tsx");

  it("a former name follows ONLY from a period the owner states as the same legal entity (renamed / same_entity)", () => {
    expect(reading).toContain('export const FORMER_NAME_RELATIONS: ReadonlySet<string> = new Set(["renamed", "same_entity"]);');
    expect(reading).toMatch(/export function formerNamesOf\(/);
    expect(reading).toMatch(/export function periodLabelFor\(/);
  });
  it("the record's source label travels as data from the one evidence read into the context and the CV group — and is never printed raw", () => {
    expect(evidenceRead).toContain("source_sheet:source_fact->>source_sheet");
    expect(evidenceRead).toContain("sourceLabel: (r.source_sheet as string | null) ?? null");
    expect(context).toContain("label: clean(i.sourceLabel ?? null)");
    expect(orgHistory).toContain("norm(c.source.label)");
    expect(orgHistory).toContain("sourceLabel: c.source.label");
    // the CV line prints the resolved PERIOD, through the caller's resolver, never e.sourceLabel itself
    expect(lines).toMatch(/w\.periodLabel\?\.\(e\.sourceLabel\)/);
    expect(lines).not.toMatch(/\$\{e\.sourceLabel\}|e\.sourceLabel\s*\]/);
    expect(scale).not.toMatch(/source\.label|sourceLabel/);
  });
  it("the experience scale, the CV and the leadership block say the former name beside the current one and use the business history's relation words", () => {
    expect(scale).toContain('data-testid="wi-experience-org-formerly"');
    expect(scale).toContain('getTranslations("companyWorkHistory.business.relation")');
    expect(scale).toContain('data-testid="wi-experience-by-period"');
    expect(leadership).toContain('getTranslations("companyWorkHistory.business.relation")');
    expect(leadership).toContain('data-testid="organizations-leadership-formerly"');
    expect(leadership).not.toMatch(/relation\.\$\{p\.legalEntityRelation === "not_asserted"/);
    expect(cvPage).toContain("periodLabelOf={periodLabelOf}");
    expect(cvPage).toMatch(/const businessPeriods = \(cv\.professionalExperience\?\.roles \?\? \[\]\)\.flatMap\(\(r\) => r\.businessPeriods\);/);
  });
  it("the copy exists in every published locale", () => {
    for (const loc of ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"] as const) {
      const j = JSON.parse(read(`messages/${loc}/journal.json`)) as { intelligence: { experience: Record<string, string> } };
      for (const k of ["formerly", "periodBand", "byPeriodUnplaced"]) {
        expect(j.intelligence.experience[k], `${loc}.experience.${k}`).toMatch(/\S/);
      }
      const base = JSON.parse(read(`messages/${loc}.json`)) as {
        cvOrganizationHistory: Record<string, string>;
        organizationsLeadership: Record<string, string>;
        companyWorkHistory: { business: { relation: Record<string, string> } };
      };
      expect(base.cvOrganizationHistory.periodBand).toContain("{label}");
      expect(base.cvOrganizationHistory.formerly).toContain("{names}");
      expect(base.organizationsLeadership.formerly).toContain("{names}");
      for (const r of ["not_asserted", "same_entity", "renamed", "successor", "sold_and_continued_by_new_entity", "other"]) {
        expect(base.companyWorkHistory.business.relation[r], `${loc}.relation.${r}`).toMatch(/\S/);
      }
    }
  });
});

describe("5 · separate legal entities, one person history (owner final statement 2026-10-17)", () => {
  it("an earlier legal entity is its own row in the reading, administered by the continuing organization; only renamed / same_entity make a former name", () => {
    expect(reading).toContain('readonly kind: "organization" | "earlier_legal_entity" | "personal";');
    expect(reading).toMatch(/const earlierEntitiesOf = \(id: string \| null\): ExperienceBusinessPeriod\[\] =>\s*id \? \(periodsByOrg\.get\(id\) \?\? \[\]\)\.filter\(\(p\) => !FORMER_NAME_RELATIONS\.has\(p\.legalEntityRelation\)\) : \[\];/);
    expect(reading).toContain('"earlier_legal_entity", org.organizationId, p.legalEntityLabel ?? p.label');
    expect(reading).toContain("administeredBy: org.organizationId");
    // the owner is projected onto the earlier entity as a DERIVED role; nobody else is
    expect(reading).toMatch(/if \(r\.relationship === "owner"\) \{\s*for \(const p of earlierEntitiesOf\(r\.organizationId\)\)/);
    expect(reading).toContain("derived: true");
    // records are never moved: a line keeps its organizationId, the row only says the entity of the time
    expect(reading).not.toMatch(/organizationId: p\.legalEntityOrganizationId|organizationId: e\.organizationId/);
  });
  it("the experience scale and the CV say separate legal entity + administered by, never a former name, for such a period", () => {
    expect(scale).toContain('data-testid="wi-experience-earlier-entity"');
    expect(scale).toContain('data-testid="wi-experience-entity-relation"');
    expect(scale).toContain('t("experience.administeredBy"');
    expect(scale).toContain('t("experience.roleDerived")');
    expect(scale).toMatch(/\.filter\(\(p\) => FORMER_NAME_RELATIONS\.has\(p\.legalEntityRelation\)\)/);
    expect(cvPage).toContain('tOrgHist("legalEntityBand", {');
    expect(cvPage).toMatch(/if \(FORMER_NAME_RELATIONS\.has\(p\.legalEntityRelation\)\) return tOrgHist\("periodBand"/);
  });
  it("the decision record carries the final owner statement and withdraws the renamed proposal", () => {
    const doc = read("../../docs/DECISIONS/0025-one-person-one-continuous-professional-history.md");
    expect(doc).toContain("## Addendum B");
    expect(doc).toContain("sold_and_continued_by_new_entity");
    expect(doc).toMatch(/Superseded in part by Addendum B/);
  });
  it("the copy exists in every published locale", () => {
    for (const loc of ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"] as const) {
      const j = JSON.parse(read(`messages/${loc}/journal.json`)) as { intelligence: { experience: Record<string, string> } };
      for (const k of ["earlierEntity", "administeredBy", "continues", "roleDerived"]) {
        expect(j.intelligence.experience[k], `${loc}.experience.${k}`).toMatch(/\S/);
      }
      const base = JSON.parse(read(`messages/${loc}.json`)) as { cvOrganizationHistory: Record<string, string> };
      expect(base.cvOrganizationHistory.legalEntityBand).toContain("{label}");
      expect(base.cvOrganizationHistory.legalEntityBand).toContain("{org}");
    }
  });
});
