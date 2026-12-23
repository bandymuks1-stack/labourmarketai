import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Owner rule 2026-12-20 (decision 0032, person workspace sweep): no
 * explanatory, instructional or repeated helper text. A function explains
 * itself through its name, its control and its visible state. Legal,
 * consent, security, privacy and essential action-consequence texts stay.
 *
 * Each block pins one surface: the removed keys are gone from EVERY
 * catalogue and from the code that rendered them, so no later change wires
 * the copy back in.
 */
const WEB = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
type Json = Record<string, unknown>;
const CATALOGUES = readdirSync(join(WEB, "messages"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => [f, JSON.parse(read(`messages/${f}`)) as Json] as const);
const at = (obj: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Json)[k] : undefined), obj);

/** The key is absent from every catalogue. */
function goneFromCatalogues(keys: readonly string[]) {
  for (const [file, json] of CATALOGUES) {
    for (const key of keys) expect(at(json, key), `${file}: ${key}`).toBeUndefined();
  }
}

/** No source file names the label key any more. */
function goneFromCode(files: readonly string[], needles: readonly string[]) {
  for (const f of files) {
    const src = read(f);
    for (const n of needles) expect(src, `${f}: ${n}`).not.toMatch(new RegExp(`\\b${n}\\b`));
  }
}

describe("chat — assistant lead-ins before a door", () => {
  const CHAT = "components/app/conversation/chat/conversation-chat.tsx";
  const LABELS = "components/app/conversation/chat/labels.ts";
  const HINTS = [
    "messagesHint",
    "cvViewHint",
    "cvExportHint",
    "journalNumbersHint",
    "learningCompassHint",
    "lmcHint",
    "commercialHint",
    "billingPlanHint",
    "writeEmployerHint",
  ] as const;

  it("the narrating sentences are gone from the chat and every catalogue", () => {
    goneFromCode([CHAT, LABELS], HINTS);
    goneFromCatalogues(HINTS.map((k) => `conversation.chat.${k}`));
  });

  it("each door answer is its destination's own name, shown once as the link", () => {
    const src = read(CHAT);
    expect(src).toMatch(/assistant\(labels\.navMessages, \[\s*\{ id: "link:\/dashboard\/communication", label: labels\.navMessages, line: 0 \}/);
    expect(src).toMatch(/assistant\(labels\.chipJournalNumbers, \[\s*\{ id: "[^"]+", label: labels\.chipJournalNumbers, line: 0 \}/);
    expect(src.match(/assistant\(labels\.chipLearningCompass, \[\s*\{ id: "[^"]+", label: labels\.chipLearningCompass, line: 0 \}/g)).toHaveLength(2);
    expect(src).toMatch(/assistant\(labels\.chipLmc, \[\s*\{ id: "[^"]+", label: labels\.chipLmc, line: 0 \}/);
    expect(src).toMatch(/assistant\(labels\.chipCommercial, \[\s*\{ id: "[^"]+", label: labels\.chipCommercial, line: 0 \}/);
    expect(src).toMatch(/assistant\(labels\.chipBillingPlan, \[\s*\{ id: "[^"]+", label: labels\.chipBillingPlan, line: 0 \}/);
    expect(src).toMatch(/assistant\(labels\.chipCvSheet, \[\{ id: "link:\/cv", label: labels\.chipCvSheet, line: 0 \}/);
    // Writing to an employer from a company space is a personal act, named as such.
    expect(src).toMatch(/writeEmployer: \(\) => \{\s*if \(identity === "company"\) \{[^}]*withTyping\(answerPersonalOnly\);/);
    // The line is the link; the chip row does not repeat it.
    const msgs = read("components/app/conversation/chat/messages.tsx");
    expect(msgs).toMatch(/lines\[c\.line\] === c\.label/);
    expect(msgs).toMatch(/<Chips chips=\{chipsBesideLines\(m\.text, m\.chips\)\}/);
  });
});

describe("'Mano erdvė' intro card", () => {
  const VIEW = "components/app/workspace/personal-workspace-intro.tsx";
  it("carries no intro paragraph; self-declared is a state chip", () => {
    goneFromCatalogues(["personalWorkspace.intro"]);
    expect(read(VIEW)).not.toContain("labels.intro");
    expect(read("lib/workspace/personal-workspace-labels.ts")).not.toMatch(/t\("intro"\)/);
    expect(read(VIEW)).toMatch(/<StatusChip variant="neutral" testid="personal-workspace-intro-self-declared">/);
  });

  it("the completion line is one short counted sentence", () => {
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "personalWorkspace.readiness.complete") as string;
      expect(v, file).toContain("{count}");
      expect(v, file).not.toMatch(/\.\s+\S/);
    }
  });
});

describe("opportunities — nothing above the list, no per-row notes", () => {
  const PERSONAL = "components/app/opportunities/personal-opportunities.tsx";
  const PAGE = "app/[locale]/dashboard/opportunities/page.tsx";

  it("the personal list starts right under its title; the empty state is title + actions", () => {
    const src = read(PERSONAL);
    expect(src).toMatch(/<\/h1>\s*<\/header>/);
    goneFromCode([PERSONAL], ["subtitle", "discoverSubtitle", "emptyBody"]);
    goneFromCatalogues([
      "opportunities.personal.subtitle",
      "opportunities.personal.discoverSubtitle",
      "opportunities.personal.emptyBody",
    ]);
  });

  it("the board drops its explanatory notes and keeps provenance only", () => {
    const src = read(PAGE);
    for (const k of ["possibleNote", "skillMatch.recognizedNote", "readinessIntro", "trustNote", "footnote", "discovery.how.body", "external.sectionNote"]) {
      expect(src, k).not.toContain(`t("${k}")`);
    }
    expect(src).not.toMatch(/FeatureNote/);
    expect(src).toContain('t("discovery.how.version"');
    // The disclosure is named for what it holds: sources and the calculation.
    expect(at(CATALOGUES.find(([f]) => f === "lt.json")![1], "opportunities.discovery.how.title")).toBe("Šaltiniai ir skaičiavimas");
    expect(at(CATALOGUES.find(([f]) => f === "en.json")![1], "opportunities.discovery.how.title")).toBe("Sources and calculation");
    goneFromCatalogues([
      "opportunities.possibleNote",
      "opportunities.skillMatch.recognizedNote",
      "opportunities.readinessIntro",
      "opportunities.trustNote",
      "opportunities.footnote",
      "opportunities.discovery.how.body",
      "opportunities.external.sectionNote",
      "featureNotes.opportunities",
    ]);
    expect(read("components/app/external-vacancies-section.tsx")).not.toContain("sectionNote");
  });

  it("recognised-not-confirmed requirements are a named state, a missing field is a door", () => {
    const src = read(PAGE);
    expect(src).toMatch(/data-testid="opportunity-matched-skills"\s*data-recognized=/);
    expect(src).toMatch(/"border-dashed bg-transparent "/);
    // Each chip names its own state to a screen reader, not only the chip above.
    expect(
      src.match(/<span className="sr-only">\{` \(\$\{t\("skillMatch\.unconfirmed"\)\}\)`\}<\/span>/g)?.length,
    ).toBe(2);
    // The outline alone carries no meaning: the state is named, for every reader.
    expect(src).toMatch(
      /<StatusChip variant="neutral" testid="opportunity-skill-match-unconfirmed">\s*\{t\("skillMatch\.unconfirmed"\)\}/,
    );
    for (const [file, json] of CATALOGUES) {
      if (!at(json, "opportunities.skillMatch")) continue;
      const v = at(json, "opportunities.skillMatch.unconfirmed") as string;
      expect(v, file).toBeTruthy();
      expect(v.split(/\s+/).length, file).toBeLessThanOrEqual(3);
    }
    // Stated or missing, each fact is a door to where it is changed; none is a dead chip.
    expect(src).toMatch(
      /<Link href=\{href\}[^>]*>\s*\{t\(`ready\.\$\{key\}`\)\} · \{ok \? t\("ready\.set"\) : `\$\{t\("ready\.missing"\)\} →`\}/,
    );
    expect(src).toMatch(/const workCardHref = `\$\{profileHref\}#work-card-editor-section`;/);
  });
});

describe("person home — first value and today regions", () => {
  const FIRST = "components/app/home/home-first-value.tsx";
  const REGIONS = "components/app/home/home-regions.tsx";

  it("the profession question and the skill chips carry no help lines; the source is one line", () => {
    expect(read(FIRST)).not.toMatch(/t\("(pickHelp|skillsHelp)"\)/);
    goneFromCatalogues(["homeRegions.start.pickHelp", "homeRegions.start.skillsHelp"]);
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "homeRegions.start.source") as string;
      expect(v, file).toContain("LabourMarket.ai");
      expect(v, file).not.toMatch(/\.\s+\S/);
    }
  });

  it("today: no assistant note, no learning basis, privacy as a lock, truncation as ≥", () => {
    const src = read(REGIONS);
    expect(src).not.toMatch(/tFocus\("(unlockAssistNote|learnBasis)"\)/);
    expect(src).not.toContain('t("work.truncated")');
    expect(src).toMatch(/<Lock aria-label=\{labels\.onlyYou\} role="img"/);
    expect(src).toMatch(/work\.truncated && hoursKnown\(p\) \? "≥ " : ""/);
    goneFromCatalogues([
      "homeRegions.outside.unlockAssistNote",
      "homeRegions.outside.learnBasis",
      "todayScreen.home.work.truncated",
    ]);
  });
});

describe("instructions — worker card and manager composer", () => {
  const PAGE = "app/[locale]/dashboard/instructions/page.tsx";
  it("no intro, foundation note, help line, language or scope note", () => {
    goneFromCode([PAGE, "components/app/worker-instruction-card.tsx", "components/app/manager-instruction-composer.tsx"], [
      "workerIntro",
      "managerIntro",
      "foundationNote",
      "helpLine",
      "languageNote",
      "scopeNote",
    ]);
    goneFromCatalogues([
      "instructions.workerIntro",
      "instructions.managerIntro",
      "instructions.foundationNote",
      "instructions.manager.languageNote",
      "instructions.manager.scopeNote",
      "instructions.card.helpLine",
    ]);
    // The translation caveat stays as the short label of the translated text.
    expect(read("components/app/worker-instruction-card.tsx")).toContain("labels.autoTranslation");
  });
});

describe("activity centre and the bell", () => {
  it("no read-model note, stored-events intro or per-row read semantics", () => {
    goneFromCode(["app/[locale]/dashboard/activity/page.tsx"], ["readModel", "storedIntro", "readSemantics"]);
    goneFromCatalogues(["activityCentre.readModel", "activityCentre.storedIntro", "activityCentre.readSemantics"]);
    // activityCentre.intro stays as the module registry's description; the page
    // itself opens with its title, no intro line.
    expect(read("app/[locale]/dashboard/activity/page.tsx")).not.toContain('tA("intro")');
  });

  it("empty states are one sentence", () => {
    expect(read("components/app/notification-panel.tsx")).not.toContain("emptyBody");
    goneFromCatalogues(["auth.notifications.emptyBody"]);
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "activityCentre.allClear");
      if (typeof v === "string") expect(v, file).not.toMatch(/[.!]\s+\S/);
    }
  });
});

describe("journal — skill links under every entry", () => {
  const LINKS = "components/app/journal-entry-skill-links.tsx";
  it("no helper sentence, picker hint or review helper; not-reviewed is a state chip", () => {
    goneFromCode([LINKS], ["helperConfirmedLinks", "pickerHint", "reviewHelper"]);
    goneFromCatalogues([
      "journalSkillLinks.helperConfirmedLinks",
      "journalSkillLinks.pickerHint",
      "journalSkillLinks.reviewHelper",
    ]);
    expect(read(LINKS)).toMatch(/<StatusChip variant="neutral"[^>]*>\s*\{t\("helper"\)\}/);
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "journalSkillLinks.helper");
      if (typeof v === "string") expect(v, file).not.toMatch(/[.—–]/);
    }
  });
});

describe("journal — the CV bridge is a count", () => {
  it("keeps the count, drops the clause after the dash, in both catalogues", () => {
    const dirs = readdirSync(join(WEB, "messages"), { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const d of dirs) {
      const v = (JSON.parse(read(`messages/${d.name}/journal.json`)) as Json).cvBridge as string;
      expect(v, d.name).toMatch(/\{confirmed\}[\s\S]*\{total\}/);
      expect(v, d.name).not.toContain("—");
    }
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "journal.cvBridge");
      if (typeof v === "string") expect(v, file).not.toContain("—");
    }
  });
});

describe("profile — identity notice, preferences, capability setup, about", () => {
  const PAGE = "app/[locale]/dashboard/profile/page.tsx";
  it("the non-worker notice keeps title, failed-read body and the company link only", () => {
    goneFromCode([PAGE, "components/app/non-worker-identity-notice.tsx"], ["bodySectionsEmpty", "companyProfileHint", "addIdentityHint"]);
    goneFromCatalogues([
      "profileIdentityNotice.bodySectionsEmpty",
      "profileIdentityNotice.companyProfileHint",
      "profileIdentityNotice.addIdentityHint",
    ]);
  });

  it("preferences and languages: no restating hints; the privacy clause stays", () => {
    goneFromCatalogues(["workerPrefs.v2.hint", "workerLanguages.hint"]);
    expect(read("components/app/worker-languages-section.tsx")).not.toContain("labels.hint");
    expect(read("components/app/worker-availability-prefs-form.tsx")).not.toContain("labels.v2.hint");
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "workerPrefs.hint") as string;
      expect(v, file).not.toMatch(/[.]\s+\S/);
    }
  });

  it("capability, hub and text-first setup carry no explainer lines", () => {
    expect(read("components/app/capability-profile-section.tsx")).not.toContain('t("intro")');
    expect(read("components/app/profession-skills-picker.tsx")).not.toContain("pickerHelp");
    expect(read("components/app/profile-text-first-flow.tsx")).not.toMatch(/t\("(helper|manualHelper)"\)/);
    const hub = read("components/app/profile-hub-overview.tsx");
    expect(hub).not.toMatch(/t\("(explainer|evidence\.intro)"\)/);
    expect(hub).toMatch(/<StatusChip variant="neutral" testid="profile-hub-not-verified">/);
    expect(hub).toContain('s.key === "goal" ? tStep("steps.goal.hint") : null');
    goneFromCatalogues([
      "capabilityProfile.intro",
      "profileHub.explainer",
      "profileHub.evidence.intro",
      "skills.textFirst.helper",
      "skills.textFirst.manualHelper",
      "skills.pickerHelp",
      ...["experience", "review", "location", "availability"].map((k) => `setupJourney.steps.${k}.hint`),
    ]);
  });

  it("the about disclosure: no caption, no feature notes; a zero count is a door to the journal", () => {
    expect(read(PAGE)).not.toMatch(/FeatureNote|tFeatureNotes/);
    const block = read("components/app/trust-block.tsx");
    expect(block).not.toMatch(/labels\.(caption|zeroHint)/);
    expect(block).toMatch(/href="\/dashboard\/journal"[\s\S]{0,300}data-testid="trust-log-work"/);
    goneFromCatalogues(["trust.caption", "trust.zeroHint", "featureNotes.workerProfile", "featureNotes.identityModel"]);
  });
});

describe("what the live walk of 2026-12-21 still found", () => {
  it("projects, the context panel, leadership, the profile and market reach state facts only", () => {
    expect(read("app/[locale]/dashboard/projects/page.tsx")).not.toMatch(/myProjects(How|Next)/);
    expect(read("lib/world-state/work-context-server.ts")).not.toMatch(/suggestBasis|"workHeadline"/);
    expect(read("components/app/organization/organizations-leadership.tsx")).not.toMatch(/t\("(subtitle|note)"\)/);
    expect(read("components/app/profile-hub-overview.tsx")).not.toContain('"missingNone"');
    expect(read("components/app/cv/cv-market-reach.tsx")).not.toContain('"scopeAll"');
    goneFromCatalogues([
      "projects.myProjectsHow", "projects.myProjectsNext", "workspace.panel.suggestBasis", "workspace.panel.workHeadline",
      "organizationsLeadership.subtitle", "organizationsLeadership.note", "playerCard.live.missingNone",
      "cvMarketReach.scopeAll", "skills.aboutDisclosure",
    ]);
  });
});

describe("Living CV — sections, journey and market reach", () => {
  it("section hints and the journey's focus hint are gone; the summary is the map's accessible name only", () => {
    for (const f of ["components/app/cv-completeness-grid.tsx", "components/app/worker-achievements-section.tsx", "components/app/worker-education-section.tsx"]) {
      expect(read(f), f).not.toContain('t("hint")');
    }
    const map = read("components/app/cv/career-journey-map.tsx");
    expect(map).not.toContain("focusHint");
    expect(map).not.toMatch(/<p[^>]*>\{labels\.summary\}<\/p>/);
    expect(map).toContain("aria-label={labels.summary}");
    goneFromCatalogues(["cvSections.grid.hint", "cvSections.education.hint", "cvSections.achievements.hint", "careerJourney.focusHint"]);
  });

  it("a derived profession is a short provenance tag", () => {
    expect(read("components/app/cv/cv-market-reach.tsx")).toContain('<DerivedTag label={t("derived")} />');
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "cvMarketReach.derived");
      if (typeof v === "string") expect(v.split(/\s+/).length, file).toBeLessThanOrEqual(3);
    }
  });
});

describe("account and settings", () => {
  const PAGE = "app/[locale]/dashboard/account/page.tsx";
  it("no page, security, roles, notification or language intros; the language field names itself", () => {
    const src = read(PAGE);
    expect(src).not.toMatch(/empty\.account_intro|account\.security\.intro|account\.rolesIntro|tPrefs\("intro"\)|tComm\("intro"\)/);
    expect(read("components/app/notification-preferences-section.tsx")).not.toContain("labels.intro");
    expect(read("components/app/communication-locale-select.tsx")).not.toContain("labels.intro");
    goneFromCatalogues([
      "auth.dashboard.account.rolesIntro",
      "auth.dashboard.empty.account_intro",
      "auth.dashboard.account.security.intro",
      "notificationPrefs.intro",
      "communicationLocale.intro",
    ]);
    const lt = CATALOGUES.find(([f]) => f === "lt.json")![1];
    expect(at(lt, "communicationLocale.label")).toBe("Darbo žinučių vertimo kalba");
    // Consent and privacy notes stay.
    expect(read("components/app/notification-preferences-section.tsx")).toContain("labels.emailConsentNote");
  });
});

describe("timesheets and absences (person)", () => {
  it("timesheets: no intro, no derived note; the empty state is one sentence", () => {
    const src = read("app/[locale]/dashboard/planning/timesheets-section.tsx");
    expect(src).not.toMatch(/t\("intro"\)|t\("mine\.derivedNote"\)/);
    goneFromCatalogues(["timesheets.intro", "timesheets.mine.derivedNote"]);
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "timesheets.mine.empty");
      if (typeof v === "string") expect(v, file).not.toMatch(/[.!]\s+\S/);
    }
  });

  it("timesheets: the date rule lives in the inputs, not in a hint under them", () => {
    const src = read("app/[locale]/dashboard/planning/timesheets-section.tsx");
    expect(src).not.toContain('t("create.hint")');
    goneFromCatalogues(["timesheets.create.hint"]);
    expect(src).toMatch(/max=\{timesheetLatestPeriodEnd\(defaultPeriod\.start\)/);
    expect(src).toContain("<TimesheetPeriodLimits");
    const limits = read("components/app/timesheet-period-limits.tsx");
    expect(limits).toContain("timesheetPeriodOverlaps(");
    expect(limits).toContain("setCustomValidity(");
  });

  it("absences: no page intro, no honest note; the balance keeps who decides and the source", () => {
    expect(read("app/[locale]/dashboard/absences/page.tsx")).not.toContain('t("pageIntro")');
    expect(read("components/app/absence-panel.tsx")).not.toContain("honestNote");
    expect(read("components/app/conversation/leave-request-action.tsx")).not.toContain("honestNote");
    goneFromCatalogues(["absences.honestNote"]);
    // The 'guidance for planning' lead-in is gone; who decides and the
    // not-the-law source stay (pinned by the employee-requests honesty guard).
    const en = CATALOGUES.find(([f]) => f === "en.json")![1];
    expect(at(en, "absences.balance.advisoryNote")).toBe(
      "Your manager makes the decision. The numbers come from your company's own settings, not from the law.",
    );
  });
});

describe("documents, privacy and learning compass (person)", () => {
  it("documents: no subtitle, report intro, open-and-print notes, country help or consent hints", () => {
    const page = read("app/[locale]/dashboard/documents/page.tsx");
    expect(page).not.toMatch(/t\("subtitle"\)|t\("reports\.intro"\)|reports\.cvNote|reports\.evidenceNote|t\("country\.help"\)/);
    const toggle = read("components/app/docs-consent-toggle.tsx");
    expect(toggle).not.toMatch(/onHint|offHint/);
    // The switch still names its state, and the consent explainer stays.
    expect(toggle).toMatch(/t\("onLabel"\)/);
    // Its action is the control itself: a switch, announced and drawn as one.
    expect(toggle).toMatch(/role="switch"\s+aria-checked=\{effective\}/);
    expect(toggle).toContain('data-testid="docs-consent-switch"');
    goneFromCatalogues([
      "documents.subtitle",
      "documents.reports.intro",
      "documents.reports.cvNote",
      "documents.reports.evidenceNote",
      "documents.country.help",
      "documents.consent.onHint",
      "documents.consent.offHint",
    ]);
    for (const [file, json] of CATALOGUES) {
      const v = at(json, "documents.empty");
      if (typeof v === "string") expect(v, file).not.toMatch(/[.!]\s+\S/);
      const ex = at(json, "documents.consent.explainer");
      if (file === "lt.json" || file === "en.json") expect(typeof ex, file).toBe("string");
    }
  });

  it("privacy: no intro and no export body; the contents note and deletion texts stay", () => {
    const page = read("app/[locale]/dashboard/privacy/page.tsx");
    expect(page).not.toMatch(/t\("intro"\)|t\("export\.body"\)/);
    expect(page).toContain('t("export.includes")');
    goneFromCatalogues(["privacySelfService.intro", "privacySelfService.export.body"]);
  });

  it("learning compass: no subtitle", () => {
    expect(read("components/app/learning-compass-section.tsx")).not.toContain('t("subtitle")');
    goneFromCatalogues(["learningCompass.subtitle"]);
  });
});

describe("dead explanatory copy stays out of the catalogues", () => {
  it("unrendered person explanations are deleted so no later change re-wires them", () => {
    goneFromCatalogues([
      "jobDiscovery.page.subtitle",
      "jobDiscovery.list.body",
      "jobDiscovery.list.honestNote",
      "jobDiscovery.list.empty",
      "todayScreen.action.body",
      "todayScreen.action.doneBody",
      "todayScreen.path.body",
      "todayScreen.path.empty",
      "todayScreen.layout.hiddenNote",
      "todayScreen.home.visibilityAskBody",
      "setupJourney.subtitle",
      "setupJourney.readyBody",
      "livingCvStory.next.body",
      "opportunities.world.derivedNote",
      "myWorkView.subtitle",
      "profileCvClarity",
      "auth.dashboard.firstUse.body",
      "cvExport.premium.emptyCapabilities",
      "cvExport.premium.emptyExperience",
    ]);
  });
});
