/**
 * OWNER RULE 2026-12-20 (decision 0032, extended): no explanatory, instructional
 * or repeated helper text in the ORGANIZATION workspace. Design, names, buttons
 * and states carry the meaning; legal, consent, security, privacy and essential
 * action-consequence texts stay.
 *
 * Each row pins one removed text: its keys are gone from EVERY catalogue and
 * the surface that rendered it no longer reads them.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const CATALOGUES = readdirSync(join(ROOT, "messages")).filter((f) => f.endsWith(".json"));
const catalogue = (f: string) => JSON.parse(read(`messages/${f}`)) as Record<string, unknown>;
const at = (o: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((n, k) => (n && typeof n === "object" ? (n as Record<string, unknown>)[k] : undefined), o);

interface Row {
  readonly item: string;
  /** Dotted catalogue keys that must not exist in any locale. */
  readonly removedKeys: readonly string[];
  /** Source files and the patterns they must no longer contain. */
  readonly sources: readonly { readonly file: string; readonly absent: readonly RegExp[] }[];
}

const ROWS: readonly Row[] = [
  {
    item: "org door subtitles (home, people, needs, partners, history, settings, agency needs)",
    removedKeys: [
      "organizationDoors.pages.now.subtitle",
      "organizationDoors.pages.people.subtitle",
      "organizationDoors.pages.needs.subtitle",
      "organizationDoors.pages.partners.subtitle",
      "organizationDoors.pages.history.subtitle",
      "organizationDoors.pages.settings.subtitle",
      "organizationDoors.pages.needsAgency.subtitle",
    ],
    sources: [
      { file: "app/[locale]/dashboard/company/page.tsx", absent: [/tDoors\("subtitle"\)/] },
      { file: "app/[locale]/dashboard/company/needs/page.tsx", absent: [/\bt\("subtitle"\)/] },
      { file: "app/[locale]/dashboard/company/partners/page.tsx", absent: [/\bt\("subtitle"\)/] },
      { file: "app/[locale]/dashboard/company/history/page.tsx", absent: [/\bt\("subtitle"\)/] },
      { file: "app/[locale]/dashboard/company/settings/page.tsx", absent: [/\bt\("subtitle"\)/] },
    ],
  },
  {
    item: "company type note (the chip alone names the type)",
    removedKeys: ["roleDashboards.company.typeNotes"],
    sources: [
      { file: "app/[locale]/dashboard/company/page.tsx", absent: [/typeNotes/, /company-dashboard-type-note/] },
      { file: "app/[locale]/dashboard/company/settings/page.tsx", absent: [/typeNotes/, /company-dashboard-type-note/] },
    ],
  },
  {
    item: "home offers note and capacity notes",
    removedKeys: ["companyHome.offers.note", "companyHome.capacity.outlookNote", "companyHome.capacity.absencesUnknown"],
    sources: [
      {
        file: "components/app/company-home-field-section.tsx",
        absent: [/offers\.note/, /capacity\.outlookNote/, /capacity\.absencesUnknown/],
      },
    ],
  },
  {
    item: "Work page intro, card hints, model note and the More tools hints",
    removedKeys: [
      "projects.deck.newHint",
      "projects.deck.assignHint",
      "projects.deck.teamsHint",
      "projects.model",
      "projects.moreToolsHint",
      "organizationDoors.pages.settings.moreToolsHint",
      "organizationDoors.pages.people.moreToolsHint",
    ],
    sources: [
      {
        file: "app/[locale]/dashboard/projects/page.tsx",
        absent: [/\bt\("intro"\)/, /Hint"\)/, /t\("model\./, /projects-model-note/, /hint=\{/],
      },
      { file: "app/[locale]/dashboard/company/settings/page.tsx", absent: [/moreToolsHint/, /hint=\{/] },
    ],
  },
  {
    item: "action rooms: lead sentence, step list and 'next' line",
    removedKeys: ["company", "candidates", "buyer", "agency", "projects"].flatMap((r) => [
      `companyActionRooms.${r}.whatTitle`,
      `companyActionRooms.${r}.whatBody`,
      `companyActionRooms.${r}.nextLine`,
      `companyActionRooms.${r}.flow`,
    ]),
    sources: [
      {
        file: "components/app/company-action-next-actions.tsx",
        absent: [/whatBody/, /whatTitle/, /nextLine/, /ExplainMore/, /company-action-flow/],
      },
    ],
  },
  {
    item: "Needs page: stepper caption, door notes and the not-verified sentence",
    removedKeys: [
      "auth.dashboard.wow.demand.progressHelper",
      "organizationDoors.pages.needs.matchingNote",
      "organizationDoors.pages.needsSides.needNote",
      "organizationDoors.pages.needsSides.offerNote",
      "organizationDoors.pages.needsSides.boardNote",
      "demandReadback.notVerifiedYet",
    ],
    sources: [
      {
        file: "app/[locale]/dashboard/company/needs/page.tsx",
        absent: [/progressHelper/, /matchingNote/, /needNote/, /offerNote/, /boardNote/, /notVerifiedYet/],
      },
    ],
  },
  {
    item: "Settings: pilot disclaimer and the company-space feature note",
    removedKeys: ["roleDashboards.company.pilotDisclaimer", "featureNotes.companySpace"],
    sources: [
      {
        file: "app/[locale]/dashboard/company/settings/page.tsx",
        absent: [/pilotDisclaimer/, /company-dashboard-pilot-disclaimer/, /FeatureNote/, /companySpace/],
      },
    ],
  },
  {
    item: "People: roster intro, invite description and hints",
    removedKeys: [
      "organizationRoster.intro",
      "roleDashboards.company.workers.inviteDescription",
      "roleDashboards.company.workers.inviteNoteHint",
      "roleDashboards.company.workers.inviteShareLinkHint",
    ],
    sources: [
      { file: "components/app/organization-roster-section.tsx", absent: [/t\("intro"\)/, /organization-roster-explain/] },
      {
        file: "components/app/company-workers-section.tsx",
        absent: [/inviteDescription/, /inviteNoteHint/, /inviteShareLinkHint/],
      },
      { file: "lib/company/company-section-labels.ts", absent: [/inviteDescription/, /inviteNoteHint/, /inviteShareLinkHint/] },
    ],
  },
  {
    item: "Project operations: schema note, 'what these numbers mean' block and per-section notes",
    removedKeys: [
      "projectOps.schemaNote",
      "projectOps.notesTitle",
      "projectOps.notes.readiness",
      "projectOps.centre.honestNote",
      "projectOps.centre.attention.note",
      "projectOps.centre.resources.note",
      "projectOps.centre.evidence.note",
      "projectOps.centre.hours.note",
    ],
    sources: [
      {
        file: "components/app/project-operations-board.tsx",
        absent: [/schemaNote/, /notesTitle/, /ops-honesty-notes/, /readinessHonestyNote/],
      },
      {
        file: "app/[locale]/dashboard/projects/[id]/operations/page.tsx",
        absent: [/tCentre\("honestNote"\)/, /tCentre\("(attention|resources|evidence|hours)\.note"\)/, /schemaNote/, /notes\.readiness/],
      },
    ],
  },
  {
    item: "Project stages: intro and honest note",
    removedKeys: ["projectStages.intro", "projectStages.honestNote"],
    sources: [{ file: "components/app/project-stages-panel.tsx", absent: [/t\("intro"\)/, /t\("honestNote"\)/] }],
  },
  {
    item: "Workforce planning: intro, hints and section notes",
    removedKeys: [
      "workforcePlanning.intro",
      "workforcePlanning.action.statusHint",
      "workforcePlanning.utilisation.denominatorNote",
      "workforcePlanning.committedWhere.intro",
      "workforcePlanning.action.optionalHint",
      "workforcePlanning.action.altWindowsNote",
      "workforcePlanning.timeline.undatedHint",
    ],
    sources: [
      {
        file: "app/[locale]/dashboard/company/planning/page.tsx",
        absent: [
          /t\("intro"\)/,
          /statusHint/,
          /denominatorNote/,
          /committedWhere\.intro/,
          /optionalHint/,
          /altWindowsNote/,
          /undatedHint/,
        ],
      },
    ],
  },
  {
    item: "Finance: intro, export note and form hints",
    removedKeys: ["finance.exportNote", "finance.form.amountHint", "finance.form.invoiceHint"],
    sources: [
      {
        file: "app/[locale]/dashboard/finance/page.tsx",
        absent: [/t\("intro"\)/, /exportNote/, /amountHint/, /invoiceHint/],
      },
    ],
  },
  {
    item: "Reports: honesty note and exports note",
    removedKeys: ["reports.honestyNote", "reports.exports.note"],
    sources: [{ file: "app/[locale]/dashboard/reports/page.tsx", absent: [/honestyNote/, /exports\.note/, /t\("intro"\)/] }],
  },
  {
    item: "Shared calendar: intro, filter note, month and year hints",
    removedKeys: ["planning.intro", "planning.filterNote", "planning.month.hint", "planning.year.hint"],
    sources: [
      {
        file: "app/[locale]/dashboard/planning/page.tsx",
        absent: [/t\("intro"\)/, /filterNote/, /month\.hint/, /year\.hint/, /planning-year-hint/],
      },
    ],
  },
  {
    item: "History import: hours grid note, fold hints and the import intro",
    removedKeys: ["organizationDoors.pages.history.hoursGridNote", "historyDuplicates.hint", "evidenceImport.intro"],
    sources: [
      { file: "app/[locale]/dashboard/company/history/page.tsx", absent: [/hoursGridNote/, /hint=\{/] },
      { file: "components/app/evidence-import-section.tsx", absent: [/t\("intro"\)/] },
    ],
  },
  {
    item: "Partners (agency): intro, legacy note and per-action notes",
    removedKeys: [
      "roleDashboards.company.agencyMode.intro",
      "roleDashboards.company.agencyMode.legacyNote",
      "roleDashboards.company.agencyMode.actions.roster.note",
      "roleDashboards.company.agencyMode.actions.offer.note",
      "roleDashboards.company.agencyMode.actions.scouting.note",
    ],
    sources: [{ file: "app/[locale]/dashboard/company/partners/page.tsx", absent: [/agencyMode\.intro/, /\.note`\)/, /legacyNote/] }],
  },
  {
    item: "Approvals queue: the 'what' line and the empty 'next' line",
    removedKeys: ["companyModel.approvals.what", "companyModel.approvals.emptyNext"],
    sources: [{ file: "components/app/organization/organization-today-view.tsx", absent: [/emptyNext/, /tApprovals\("what"\)/] }],
  },
  {
    item: "Person page in the organization: provenance paragraphs and CV-comparison notes",
    removedKeys: [
      "companyPerson.profile.subtitle",
      "companyPerson.months.note",
      "companyPerson.skills.note",
      "companyPerson.cvCompare.traditional.note",
      "companyPerson.cvCompare.living.note",
    ],
    sources: [
      { file: "components/app/organization/historical-person-profile.tsx", absent: [/t\("subtitle"\)/] },
      { file: "components/app/organization/person-history-summary.tsx", absent: [/months\.note/, /skills\.note/] },
      { file: "components/app/organization/cv-comparison.tsx", absent: [/traditional\.note/, /living\.note/] },
    ],
  },
  {
    item: "Team offer: intro paragraphs",
    removedKeys: ["teamDemandOffer.intro", "teamDemandOffer.orgIntro", "teamDemandOffer.progress.startIntro"],
    sources: [
      { file: "components/app/team-demand-offer-form.tsx", absent: [/t\("intro"\)/, /t\("orgIntro"\)/] },
      { file: "components/app/offer-progress-panel.tsx", absent: [/startIntro/] },
    ],
  },
  {
    item: "Company setup: form subtitle and field help",
    removedKeys: [
      "roleDashboards.company.setup.formSubtitle",
      "roleDashboards.company.setup.companyTypeHelp",
      "roleDashboards.company.setup.registrationCodeHelp",
    ],
    sources: [
      {
        file: "components/app/company-setup-form.tsx",
        absent: [/labels\.subtitle/, /companyTypeHelp/, /registrationCodeHelp/],
      },
      {
        file: "app/[locale]/dashboard/start/company/page.tsx",
        absent: [/formSubtitle/, /companyTypeHelp/, /registrationCodeHelp/],
      },
    ],
  },
  {
    item: "Education programmes: direction hint and export hint",
    removedKeys: ["roleDashboards.company.programs.form.setDirectionHint", "roleDashboards.company.programs.exportReportHint"],
    sources: [
      { file: "components/app/institution-program-forms.tsx", absent: [/setDirectionHint/] },
      { file: "components/app/institution-programs-section.tsx", absent: [/setDirectionHint/, /exportReportHint/] },
    ],
  },
];

describe("organization workspace: removed explanatory texts stay removed (owner 2026-12-20)", () => {
  for (const row of ROWS) {
    it(`${row.item}: gone from every catalogue`, () => {
      for (const f of CATALOGUES) {
        const m = catalogue(f);
        for (const key of row.removedKeys) expect(at(m, key), `${f}: ${key}`).toBeUndefined();
      }
    });
    for (const s of row.sources) {
      it(`${row.item}: ${s.file} no longer renders it`, () => {
        const src = read(s.file);
        for (const re of s.absent) expect(src, `${s.file} ${re}`).not.toMatch(re);
      });
    }
  }
});

describe("organization workspace: states replace sentences", () => {
  it("each saved offer carries a 'not public' chip, and the empty state is short", () => {
    const src = read("components/app/company-home-field-section.tsx");
    expect(src).toMatch(/data-testid="company-home-offer-not-public"[\s\S]{0,80}t\("offers\.notPublic"\)/);
    const lt = catalogue("lt.json");
    expect(at(lt, "companyHome.offers.notPublic")).toBe("Neviešas");
    expect(at(lt, "companyHome.offers.empty")).toBe("Pasiūlymų nėra");
  });
  it("the needs doors name themselves; an unverified company sees a chip and the way forward", () => {
    const lt = catalogue("lt.json");
    expect(at(lt, "organizationDoors.pages.needsSides.needDoor")).toBe("Ieškome žmonių");
    expect(at(lt, "organizationDoors.pages.needsSides.offerDoor")).toBe("Siūlome žmones");
    expect(at(lt, "organizationDoors.pages.needsSides.boardDoor")).toBe("Kitų poreikiai");
    expect(at(lt, "demandReadback.hiddenFromWorkers")).toBe("Nerodoma darbuotojams");
    expect(at(lt, "demandReadback.notVerifiedHowTo")).toBe("Patvirtinti įmonę");
  });
  it("the invite button says it makes a link; the note shows a character counter", () => {
    const lt = catalogue("lt.json");
    expect(at(lt, "roleDashboards.company.workers.inviteSubmit")).toBe("Sukurti kvietimo nuorodą");
    expect(at(lt, "organizationRoster.empty")).toBe("Sąrašas tuščias");
    const src = read("components/app/company-workers-section.tsx");
    expect(src).toMatch(/maxLength=\{INVITE_NOTE_MAX\}/);
    expect(src).toMatch(/data-testid="company-workers-invite-note-count"/);
    expect(src).toMatch(/\{noteLength\}\/\{INVITE_NOTE_MAX\}/);
  });
  it("the roster keeps its consent line: a name is not an account and not consent", () => {
    expect(read("components/app/organization-roster-section.tsx")).toMatch(/t\("meaning"\)/);
  });
  it("project operations keep their legal lines once: 'ready' and 'checked' are not legal verification", () => {
    const board = read("components/app/project-operations-board.tsx");
    expect((board.match(/\{labels\.statusHelper\}/g) ?? []).length).toBe(1);
    expect((board.match(/\{labels\.checklist\.helper\}/g) ?? []).length).toBe(1);
    // Privacy: skill clarifications stay private to the worker; documents are never shown as received unmarked.
    expect((board.match(/\{labels\.candidateSkillNote\}/g) ?? []).length).toBe(1);
    expect((board.match(/\{labels\.documentsNote\}/g) ?? []).length).toBe(1);
    expect(read("app/[locale]/dashboard/projects/[id]/operations/page.tsx")).toMatch(/t\("manage\.completeHint"\)/);
  });
  it("workforce planning: a short empty state; the leave list keeps its privacy line", () => {
    expect(at(catalogue("lt.json"), "workforcePlanning.empty")).toBe("Būsimų darbų nėra");
    const page = read("app/[locale]/dashboard/company/planning/page.tsx");
    expect(page).toMatch(/t\("availability\.intro"\)/);
    expect(page).toMatch(/t\("committedWhere\.conflictNote"\)/);
  });
  it("finance keeps its 'no money moves' consequence line and a short empty state", () => {
    expect(read("app/[locale]/dashboard/finance/page.tsx")).toMatch(/t\("scopeNote"\)/);
    expect(at(catalogue("lt.json"), "finance.empty")).toBe("Įrašų nėra");
  });
  it("the organization's person page keeps provenance as its chip and the fit's privacy line", () => {
    expect(read("app/[locale]/dashboard/company/people/[personId]/page.tsx")).toMatch(/\{t\("badge"\)\}/);
    expect(read("components/app/organization/historical-person-profile.tsx")).toMatch(/t\("fit\.note"\)/);
    expect(at(catalogue("lt.json"), "companyPerson.empty")).toBe("Įrašų nėra");
  });
  it("team offers keep their privacy, consent and 'not a contract' lines", () => {
    expect(read("components/app/team-demand-offer-form.tsx")).toMatch(/t\("orgPrivacy"\) : t\("privacy"\)/);
    const received = read("components/app/team-offers-received.tsx");
    expect(received).toMatch(/t\("received\.subtitle"\)/);
    expect(received).toMatch(/t\("received\.assignIntro"\)/);
    expect(read("components/app/offer-candidates-panel.tsx")).toMatch(/t\("introSupplier"\) : t\("introReceiver"\)/);
  });
  it("company setup: the field is named 'Pagrindinė veikla' and the code is marked optional", () => {
    const lt = catalogue("lt.json");
    expect(at(lt, "roleDashboards.company.setup.companyType")).toBe("Pagrindinė veikla");
    expect(at(lt, "roleDashboards.company.setup.registrationCodeOptional")).toBe("neprivaloma");
    expect(read("components/app/company-setup-form.tsx")).toMatch(/\(\{labels\.registrationCodeOptional\}\)/);
  });
  it("education programmes: a short empty state; the recognition legal line stays", () => {
    expect(at(catalogue("lt.json"), "roleDashboards.company.programs.empty")).toBe("Programų nėra");
    expect(typeof at(catalogue("lt.json"), "roleDashboards.company.programs.recognition.hint")).toBe("string");
  });
  it("a free person without absence data reads 'free (no leave data)' with a dimmed dot; the outlook says 'by plan'", () => {
    const src = read("components/app/company-home-field-section.tsx");
    expect(src).toMatch(/absencesKnown \? t\("capacity\.free"\) : t\("capacity\.freeNoLeaveData"\)/);
    expect(src).not.toMatch(/absencesKnown \? "" : "\?"/);
    expect(src).toMatch(/live: w\.state === "free" && absencesKnown/);
    const lt = catalogue("lt.json");
    expect(at(lt, "companyHome.capacity.freeNoLeaveData")).toBe("laisvas (nėra atostogų duomenų)");
    expect(at(lt, "companyHome.capacity.outlookHeading")).toMatch(/pagal planą/);
    expect(at(catalogue("en.json"), "companyHome.capacity.outlookHeading")).toMatch(/by plan/);
  });
  it("the invite says what happens: a link, signed up with the invited address (consequence in the labels)", () => {
    const lt = catalogue("lt.json");
    const en = catalogue("en.json");
    expect(at(lt, "roleDashboards.company.workers.inviteHeading")).toBe("Pakviesti darbuotoją");
    expect(at(en, "roleDashboards.company.workers.inviteHeading")).not.toMatch(/email/i);
    expect(at(lt, "roleDashboards.company.workers.inviteShareLinkLabel")).toMatch(/pakviestu el\. paštu/);
    expect(at(en, "roleDashboards.company.workers.inviteShareLinkLabel")).toMatch(/invited email/);
  });
  it("'ready' is not a verification for either chip: statusHelper names the computed readiness too", () => {
    const lt = catalogue("lt.json");
    const en = catalogue("en.json");
    expect(at(en, "projectOps.statusHelper")).toMatch(/skills and work evidence/);
    expect(at(en, "projectOps.statusHelper")).toMatch(/not legal verification[\s\S]*AI judgement/);
    expect(at(lt, "projectOps.statusHelper")).toMatch(/Pasiruošęs[\s\S]*nėra teisinis patvirtinimas[\s\S]*DI vertinimas/);
  });
  it("organization settings keep the privacy assurance: the public profile is off by default and never shows private data", () => {
    expect(read("app/[locale]/dashboard/company/settings/page.tsx")).toMatch(/<BusinessPublicProfilePanel\b/);
    const panel = read("components/app/business-public-profile-panel.tsx");
    expect(panel).toMatch(/t\("panelIntro"\)/);
    expect(panel).toMatch(/t\("enableHint"\)/);
    const en = catalogue("en.json");
    expect(at(en, "businessProfile.panelIntro")).toMatch(/Off by default/);
    expect(at(en, "businessProfile.enableHint")).toMatch(/Private data is never shown/);
  });
});
