import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { CONTEXT_PANEL_CONTENT, WORKSPACE_PARTS } from "@/lib/product-gate/world-state";
import { PRODUCT_SURFACES } from "@/lib/product-gate/surface-registry";
import { activeLocales } from "@/lib/i18n/config";
import { REGISTERED_ENTITY_TYPES } from "@/lib/world-state/resolvers";
import { MAPPED_ENTITY_TYPES, isMappedEntityType } from "@/lib/world-state/workspace-map-model";

/**
 * W3 — CONTEXT PANEL guards.
 *
 * These pin the decisions that make the panel a WORKSPACE PART rather than
 * another screen. Each one is a rule that would be silently undone by an
 * ordinary-looking future patch, which is the only reason it is in CI:
 *
 *  1. the panel is never a dialog and never traps the person;
 *  2. nothing in the world-state path navigates — no route, no Link, no router;
 *  3. the panel renders every section the owner's lock lists;
 *  4. it owns no read path and no write path of its own;
 *  5. a new entity type is a REGISTRATION, not an edit to the panel;
 *  6. the declaration exists, and its one "no" is waived honestly rather than
 *     answered dishonestly;
 *  7. the copy exists in every active locale.
 */

const WEB = resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");

const PANEL = "components/app/world-state/context-panel.tsx";
const PROVIDER = "components/app/world-state/world-state-provider.tsx";
const STATE = "lib/world-state/world-state.ts";
const RESOLVERS = "lib/world-state/resolvers.ts";
const JOB_SERVER = "lib/world-state/job-context-server.ts";
const CHAT = "components/app/conversation/chat/conversation-chat.tsx";
/* W3 consolidation: selecting a match is a Context Panel result row now, not
   a thread card. The invariant ("selecting writes World State, it does not
   open a page") is unchanged — only its home is. */
const MESSAGES = "components/app/workspace/opportunities-result.tsx";

const VACANCY_SERVER = "lib/world-state/vacancy-context-server.ts";
const VACANCY_MODEL = "lib/world-state/vacancy-context-model.ts";
const PUBLIC_JOB_PAGE = "app/[locale]/(marketing)/jobs/[id]/page.tsx";

const LOCALES = ["lt", "en", "ru", "nl", "de", "da", "et", "lv", "no", "pl", "sv"] as const;

/** Source with its comments removed. These files explain, in prose, the very
 *  things they must not do ("no `<Link>` and no router"), so a rule about what
 *  the CODE contains is checked against the code. */
const codeOf = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

describe("W3 — the panel is a part of the workspace, not a screen", () => {
  it("is never a dialog and never modal", () => {
    const src = read(PANEL);
    // A modal would make the workspace two places: the conversation would stop
    // being usable while the panel is open, which is the entire failure mode
    // WORLD_STATE_UX_ARCHITECTURE_V1 exists to prevent.
    expect(src).not.toMatch(/role=["']dialog["']/);
    expect(src).not.toMatch(/<Dialog\b|<Modal\b|showModal\(|aria-modal/);
    // It is a complementary landmark instead.
    expect(src).toMatch(/<aside/);
  });

  it("never navigates — not from the panel, not from the state", () => {
    for (const file of [PANEL, PROVIDER, STATE]) {
      const src = read(file);
      expect(src, `${file} must not route`).not.toMatch(/useRouter|router\.push|redirect\(/);
      expect(src, `${file} must not link`).not.toMatch(/<Link\b|href=/);
    }
  });

  it("has no commit control — the world never waits for an Apply button", () => {
    const src = read(PANEL).toLowerCase();
    for (const forbidden of ['>apply<', '>search<', '>go<', "applyfilters"]) {
      expect(src, `"${forbidden}" is a forbidden commit control`).not.toContain(forbidden);
    }
  });

  it("renders every section the lock lists for a selected object", () => {
    const src = read(PANEL);
    const serverSrc = read(JOB_SERVER);
    // CONTEXT_PANEL_CONTENT is the owner's list. Each entry must be reachable:
    // either the panel renders a section for it, or the server fills it.
    const covered: Record<string, boolean> = {
      title: /view\.title|entity\?\.title/.test(src),
      description: /view\.description/.test(src),
      salary: /fieldPay/.test(serverSrc),
      schedule: /fieldStart/.test(serverSrc),
      contacts: /contactNote/.test(src) && /contactNote/.test(serverSrc),
      requirements: /view\.requirements/.test(src),
      history: /view\.history/.test(src),
      related_objects: /view\.related/.test(src),
      ai_recommendations: /view\.recommendations/.test(src),
      available_actions: /view\.actions/.test(src),
    };
    for (const key of CONTEXT_PANEL_CONTENT) {
      expect(covered[key], `panel does not cover "${key}"`).toBe(true);
    }
  });

  it("is mounted in the workspace beside the conversation, once", () => {
    const src = read(CHAT);
    expect(src).toMatch(/<WorldStateProvider/);
    expect(src).toMatch(/<ContextPanel/);
    // One mount: two would be two panels that could disagree.
    expect(src.match(/<ContextPanel/g) ?? []).toHaveLength(1);
    // The panel is one of the three declared workspace parts, never a surface.
    expect(WORKSPACE_PARTS).toContain("context_panel");
  });
});

describe("W3 — one dispatcher, one write path", () => {
  it("the panel performs no action of its own — it dispatches into the chat", () => {
    const src = read(PANEL);
    // No server action other than the two READ entrypoints may be imported.
    expect(src).toMatch(/loadEntityContext/);
    expect(src).toMatch(/loadWorkContext/);
    expect(src).not.toMatch(/Action\(|createClient|supabase/);
    // The interactive controls it renders are CANONICAL components owned
    // elsewhere, each with its own single write path (W3 row 6 added the
    // second one): the marketplace's interest button and the worker
    // invitations' accept control.
    expect(src).toMatch(/WorkerInterestButton/);
    expect(src).toMatch(/WorkerInvitations/);
    // It submits nothing of its own — no form, no submit control. That is the
    // rule those two components are the exception to, and the reason a third
    // control cannot be hand-rolled here.
    expect(src).not.toMatch(/<form\b|type="submit"|formAction/);
    // Everything else goes back through the conversation's chip handler.
    expect(src).toMatch(/onChip/);
  });

  it("the invitation control is REUSED, not reimplemented (W3 row 6)", () => {
    // Row 6's whole claim is that nothing was ported. The panel renders the
    // same component the deleted dashboard card rendered, and that component
    // still owns the only accept path.
    const control = read("components/app/worker-invitations.tsx");
    expect(control).toMatch(/acceptWorkerInvitationAction/);
    const context = read("lib/world-state/work-context-server.ts");
    expect(context).toContain('import { resolveWorkerInvitations } from "@/lib/worker/invitation-view"');
    expect(context).toMatch(/const invitations = await resolveWorkerInvitations\(locale, pendingInvitations\)/);
    expect(context).toMatch(/\binvitations,\s*$/m);
    const inviteView = read("lib/worker/invitation-view.ts");
    // All six outcome states survive through the shared, localized presenter.
    for (const outcome of [
      "outcomeLinked",
      "outcomeAlreadyLinked",
      "outcomeNoInvitation",
      "outcomeNoWorker",
      "outcomeError",
      "outcomeNeedsMigration",
    ]) {
      expect(control, `${outcome} must survive`).toMatch(outcome);
      // …and the panel's server half must supply the copy for each of them,
      // or the moved control would render raw keys.
      expect(inviteView, outcome).toContain(`${outcome}: t("${outcome}")`);
    }
  });

  it("the chat routes panel chips into its EXISTING handler", () => {
    const src = read(CHAT);
    expect(src).toMatch(/handlePanelChip/);
    expect(src).toMatch(/handleChip\(\{\s*id: chipId/);
  });

  it("the server half reads through the canonical use case only", () => {
    const src = read(JOB_SERVER);
    expect(src).toMatch(/loadWorkerOpportunityBoard/);
    // No table, no RPC, no client of its own — the authorization rules live in
    // the use case, and a second read path would be a second set of them.
    expect(src).not.toMatch(/createClient|\.from\(|\.rpc\(/);
  });

  it("selecting a match writes World State instead of opening a page", () => {
    const src = read(MESSAGES);
    expect(src).toMatch(/openEntity\(\{\s*type: "job"/);
    expect(src).toMatch(/useWorldStateOptional/);
  });
});

describe("the chrome title follows the result's own state (IA 2026-09-13 §4; #1689 defect H)", () => {
  // RETIRED: the panel headed EVERY opportunities result "Man tinkantys
  // darbai", including a result made only of found-not-assessed rows. The
  // registry now names a discovery title, the result declares its state on
  // its rows, and the panel observes that declaration — without learning
  // what an opportunity is.
  it("the registry names the discovery title for the opportunities result", () => {
    const registry = read("lib/conversation/result-registry.ts");
    expect(registry).toMatch(/readonly discoveryTitleKey\?: string;/);
    expect(registry).toMatch(
      /kind: "opportunities",[\s\S]*?discoveryTitleKey: "conversation\.results\.opportunities\.titleDiscovery"/,
    );
  });

  it("the panel observes `data-discovery-only` in its own body and switches the title", () => {
    const src = read(PANEL);
    expect(src).toMatch(/querySelector\('\[data-discovery-only="true"\]'\)/);
    expect(src).toMatch(/MutationObserver/);
    expect(src).toMatch(/discoveryOnly && resultDescriptor\.discoveryTitleKey/);
    // Generic: no result kind is named in the panel (the per-type rule above).
    expect(src).not.toMatch(/"opportunities"/);
  });

  it("the result really declares that state, and the discovery title exists in every active locale", () => {
    expect(read(MESSAGES)).toMatch(/data-discovery-only=\{discoveryOnly \? "true" : undefined\}/);
    for (const locale of ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"] as const) {
      const json = JSON.parse(read(`messages/${locale}.json`)) as {
        conversation: { results: { opportunities: Record<string, string> } };
      };
      const o = json.conversation.results.opportunities;
      expect(o.titleDiscovery, `${locale}: titleDiscovery`).toBeTruthy();
      expect(o.titleDiscovery).not.toBe(o.title);
    }
  });

  it("the panel is not a home for persistent content ŠIANDIEN carries", () => {
    // The worker's now (today's work, open items, growth, opportunity lines)
    // lives on the page; the panel renders an entity or a result readback.
    const src = read(PANEL);
    expect(src).not.toMatch(/loadOwnWorkIntelligence|deriveGrowthReading|loadTodayHead|TodayScreen/);
  });
});

describe("W3 — a new entity type is a registration", () => {
  it("the registry is the only place a type is bound to a resolver", () => {
    const src = read(RESOLVERS);
    expect(src).toMatch(/registerEntityContextResolver\("job", resolveJobContext\)/);
    // W4 added `project` — one registration line, no panel change. The exact
    // list is not pinned (the world is meant to grow); what is pinned is that
    // growth happens HERE and nowhere else, plus the two-way sync below.
    expect(REGISTERED_ENTITY_TYPES).toContain("job");
  });

  it("the allowlist and the registrations stay in sync, both ways", () => {
    // A registered resolver missing from the allowlist would be unreachable;
    // an allowlisted type with no resolver would degrade for no reason. Both
    // are silent failures, so both are asserted.
    const src = read(RESOLVERS);
    const registered = [...src.matchAll(/registerEntityContextResolver\("([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect([...registered].sort()).toEqual([...REGISTERED_ENTITY_TYPES].sort());
  });

  it("the entity type never reaches the lookup unvalidated", () => {
    // The type comes from the client. CodeQL flagged the direct
    // `resolverFor(ref.type)` form as an unvalidated dynamic dispatch; the
    // fix — match against this module's own constant list, then look up with
    // the MATCHED LITERAL — must not be undone by a later simplification.
    const src = read(RESOLVERS);
    expect(src).not.toMatch(/resolverFor\(ref\.type\)/);
    expect(src).toMatch(/REGISTERED_ENTITY_TYPES\.find\(/);
    expect(src).toMatch(/typeof resolver !== "function"/);
  });

  it("the panel has no per-type branch — it renders the resolved view", () => {
    const src = read(PANEL);
    // If the panel ever learns what a "job" is, registering a type stops being
    // enough and `registrationIsEnough` in the declaration becomes a lie.
    expect(src).not.toMatch(/"job"|'job'/);
    expect(src).not.toMatch(/"person"|"organization"|"project"/);
    // Person and need joined as registrations too; the panel still names
    // neither.
    expect(src).not.toMatch(/'person'|"need"|'need'/);
  });

  it("an unregistered type degrades honestly instead of rendering emptiness", () => {
    expect(read(RESOLVERS)).toMatch(/unknownTypeReason/);
    expect(read(PANEL)).toMatch(/context-panel-unavailable/);
  });
});

describe("W3 — an imported public vacancy opens in the workspace and never leaves it", () => {
  // THE DEFECT THIS PINS SHUT (owner order 2026-12-19: work search is part of
  // the one work environment, by real behaviour). The workspace listed an
  // imported public advertisement as a row it could not open: only platform
  // demand was a registered entity, so reading the ad meant leaving for its
  // public page. Every link in that chain is asserted here, because removing
  // any one of them quietly turns the row back into a dead end.

  it("the result row opens the ad as an entity — the transition a platform match makes", () => {
    const src = read(MESSAGES);
    const row = src.slice(
      src.indexOf("export function ExternalRow"),
      src.indexOf("function Explained"),
    );
    expect(row.length).toBeGreaterThan(0);
    expect(row).toMatch(/openEntity\(\{\s*type: "vacancy", id: vacancyId\s*\}\)/);
    // A real button, with the pressed state a platform match's control has.
    expect(row).toMatch(/<button\s+type="button"/);
    expect(row).toMatch(/data-testid="opportunities-external-open"/);
    expect(row).toMatch(/aria-pressed=\{selected\}/);
    // …and never a control that cannot open anything.
    expect(row).toMatch(/world && vacancyId !== null \?/);
  });

  it("the result holds no link to any internal page — the public job page included", () => {
    const code = codeOf(read(MESSAGES));
    expect(code).not.toMatch(/<Link\b|useRouter|router\.push|redirect\(/);
    expect(code).not.toMatch(/href=/);
    expect(code).not.toMatch(/\/jobs\//);
    expect(code).not.toMatch(/["'`]link:/);
  });

  it("the row carries the store id the ad is opened by, straight from the use case", () => {
    expect(read("lib/marketplace/worker-opportunities-contract.ts")).toMatch(
      /readonly vacancyId\?: string \| null;/,
    );
    expect(read("lib/marketplace/opportunities-result.ts")).toMatch(
      /vacancyId: c\.vacancyId \?\? null/,
    );
  });

  it("the type is registered, so the selection resolves instead of degrading", () => {
    expect(read(RESOLVERS)).toMatch(
      /registerEntityContextResolver\("vacancy", resolveVacancyContext\)/,
    );
    expect(REGISTERED_ENTITY_TYPES).toContain("vacancy");
  });

  it("the loader reads through the public page's own two reads and owns no query", () => {
    const code = codeOf(read(VACANCY_SERVER));
    expect(code).toMatch(/getPublicVacancyById\(supabase, vacancyId\)/);
    expect(code).toMatch(/readPublicJobForMember\(supabase, user\.id, vacancy\)/);
    // No table, no RPC, no privileged client: the visibility rules live in the
    // public reader and RLS, and a second read path would be a second set.
    expect(code).not.toMatch(/\.from\(|\.rpc\(|createAdminClient|service_role/);
    // The very calls the public page makes — the two cannot drift apart
    // without one of these lines failing.
    const page = read(PUBLIC_JOB_PAGE);
    expect(page).toMatch(/getPublicVacancyById\(supabase, id\)/);
    expect(page).toMatch(/readPublicJobForMember\(supabase, user\.id, member\)/);
  });

  it("a closed, expired or unknown ad is stated — never an empty shell, never an exit", () => {
    const code = codeOf(read(VACANCY_SERVER));
    expect(code).toMatch(/if \(read\.status !== "ok"\) return gone;/);
    expect(code).toMatch(/tPanel\("unavailableGone"\)/);
    expect(code).toMatch(/tPanel\("unavailableGeneric"\)/);
  });

  it("the loader never emits a navigation chip or an internal address", () => {
    const code = codeOf(read(VACANCY_SERVER));
    expect(code).not.toMatch(/\b(chipId|id)\s*:\s*["'`]link:/);
    expect(code).not.toMatch(/\/jobs\//);
    expect(code).not.toMatch(/redirect\(|useRouter|<Link\b|href/);
  });

  it("nothing outside the public set is read into the panel", () => {
    // The stored row carries more than the public page shows. Neither half of
    // the loader may even name those fields.
    for (const file of [VACANCY_MODEL, VACANCY_SERVER]) {
      const code = codeOf(read(file));
      for (const hidden of [
        "homepage",
        "externalOrgId",
        // The raw row field: the text comes only through the presentation
        // contract's ORIGINAL slot (next test), never straight off the row.
        "descriptionRaw",
        "skillSlugs",
        "contentHash",
        "externalId",
        "occupationConceptId",
        "location.lat",
        "location.lng",
      ]) {
        expect(code, `${file} reads ${hidden}`).not.toContain(hidden);
      }
    }
  });

  it("the publisher's own text is shown in the panel — the ad is readable without leaving", () => {
    // Before: the panel left the text out "because it is one confirm away in
    // the original advertisement" — false for an ad that published no
    // application address, so such an ad could not be read from the
    // workspace at all. The text is the member page's, in the publisher's
    // own words: the ORIGINAL slot, never the rendering slot.
    const model = codeOf(read(VACANCY_MODEL));
    expect(model).toMatch(/text: view\.descriptionOriginal\.trim\(\) \|\| null/);
    expect(model).not.toMatch(/view\.description\b(?!Original)/);
    expect(codeOf(read(VACANCY_SERVER))).toMatch(
      /text: model\.text \? \{ body: model\.text, language: model\.sourceLanguage \} : null/,
    );
    // The panel renders it generically, as TEXT in its own language.
    const panel = codeOf(read(PANEL));
    expect(panel).toMatch(/\{view\.text \? \(/);
    expect(panel).toMatch(/lang=\{view\.text\.language \?\? undefined\}/);
    expect(panel).toMatch(/\{view\.text\.body\}/);
    expect(panel).not.toMatch(/dangerouslySetInnerHTML/);
  });

  it("an ad that closed before the tap is not headed 'Reading…' for good", () => {
    // "Reading…" only while a read is in flight; an unavailable selection is
    // headed by the panel's own name while the body says why.
    expect(read(PANEL)).toMatch(
      /entity\?\.title \?\? \(loading \? t\("loading"\) : t\("regionLabel"\)\)/,
    );
  });

  it("an ad opened from an expanded result keeps the expanded room", () => {
    // The conversation docks on the expanded state alone; a panel that fell
    // back to 22rem beside it left an empty band across the desktop row.
    const src = read(PANEL);
    expect(src).toMatch(/const entityOverFull = full && panel\.mode === "entity";/);
    expect(src).toMatch(/entityOverFull \|\| isFull\s*\?\s*"lg:min-w-0 lg:flex-1"/);
    expect(src).toMatch(/data-panel-width=\{isFull \|\| entityOverFull \? "full"/);
  });

  it("an ad is not put on a map that cannot place it", () => {
    // The workspace map draws only the types its read emits. Opening an ad
    // must not mount it: the person's other pins, with no marker for the ad
    // and nothing to fly to, would read as the ad's location.
    expect(MAPPED_ENTITY_TYPES).not.toContain("vacancy");
    expect(isMappedEntityType("vacancy")).toBe(false);
    for (const type of ["job", "project"]) expect(isMappedEntityType(type)).toBe(true);
    // The list is exactly what the map's read emits — no more, no less.
    const emitted = [
      ...codeOf(read("lib/world-state/map-actions.ts")).matchAll(/ref: \{ type: "([a-z_]+)"/g),
    ].map((m) => m[1]);
    expect([...new Set(emitted)].sort()).toEqual([...MAPPED_ENTITY_TYPES].sort());
    // The panel asks the declaration, never a type name of its own.
    expect(read(PANEL)).toMatch(/isMappedEntityType\(panel\.ref\.type\)/);
  });

  it("the panel offers the ad's two EXISTING controls, by action kind", () => {
    const src = read(PANEL);
    // "I want this job" and the original advertisement behind one confirm —
    // the canonical components, each with its own single write or exit path.
    expect(src).toContain('from "@/components/app/vacancy-interest-button"');
    expect(src).toContain('from "@/components/app/external-vacancy-confirm"');
    expect(src).toMatch(/<VacancyInterestButton\b/);
    expect(src).toMatch(/<ExternalApplyConfirm\b/);
    // The interest control's own action stays the one write path.
    expect(read("components/app/vacancy-interest-button.tsx")).toMatch(
      /expressVacancyInterestAction/,
    );
    // Still no per-type branch: the panel renders what the resolver sent.
    expect(src).not.toMatch(/"vacancy"|'vacancy'/);
    const server = codeOf(read(VACANCY_SERVER));
    expect(server).toMatch(/kind: "vacancy_interest"/);
    expect(server).toMatch(/kind: "source_advertisement"/);
    // Offered only when they can do something — never a dead control.
    expect(server).toMatch(/if \(model\.interest\.offered\) \{/);
    expect(server).toMatch(/if \(model\.applicationUrl\) \{/);
  });

  it("every string the ad's panel shows is real copy in every active locale", () => {
    const KEYS = [
      "workspace.panel.fieldLocation",
      "workspace.panel.sectionDescription",
      "opportunities.external.payAsPublished",
      "workspace.panel.notStated",
      "workspace.panel.unavailableGone",
      "workspace.panel.unavailableGeneric",
      "workspace.panel.recNextAction.complete_profile",
      "workspace.panel.recNextActionBasis",
      "workspace.panel.historyInterest.interested",
      "workspace.panel.historyInterest.withdrawn",
      "companyPerson.cvCompare.traditional.employer",
      "structuredDemand.engagementFormLabel",
      "opportunities.discovery.criterion.shifts_hours",
      "opportunities.fieldTeam",
      "opportunities.external.publishedOn",
      "opportunities.external.openOriginal",
      "opportunities.external.confirmNotice",
      "opportunities.external.confirmContinue",
      "opportunities.external.confirmDismiss",
      "opportunities.external.noApplicationRoute",
      "opportunities.vacancyInterest.express",
      "opportunities.vacancyInterest.sent",
      "opportunities.vacancyInterest.withdraw",
      "opportunities.vacancyInterest.scopeNote",
      "vacancySources.language.originalIn",
      "vacancySources.language.translatedFrom",
      "vacancySources.language.machineNote",
      "vacancySources.language.originalTitle",
      "vacancySources.provenance.externalPublicSource",
    ];
    for (const locale of activeLocales) {
      const json = JSON.parse(read(`messages/${locale}.json`)) as Record<string, unknown>;
      for (const key of KEYS) {
        const value = key
          .split(".")
          .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], json);
        expect(typeof value === "string" && value.trim().length > 0, `${locale}: ${key}`).toBe(true);
      }
    }
  });
});

describe("W3 — the declaration", () => {
  const decl = PRODUCT_SURFACES.find((s) => s.id === PANEL);

  it("exists and cites the axiom that names the Context Panel", () => {
    expect(decl, "the Context Panel must be declared").toBeTruthy();
    expect(decl?.originAxiom).toBe("A-01");
  });

  it("answers the map question with a REAL yes — the waiver is gone (W6)", () => {
    // W6 shipped the workspace map: the selection flies the map to the
    // entity's place and a marker click opens the entity. The transitional
    // waiver was deleted the moment the answer became true — the self-expiry
    // the owner demanded, enforced here so it can never quietly return.
    expect(decl?.reflectedOnMap).toBe(true);
    expect(decl?.transitionalWaiver).toBeUndefined();
  });

  it("answers every blocking question with a real YES", () => {
    expect(decl?.changesWorldState).toBe(true);
    expect(decl?.aiControlled).toBe(true);
    expect(decl?.usableWithoutLeavingWorkspace).toBe(true);
    expect(decl?.needsNoNewPage).toBe(true);
    expect(decl?.usesEntity).toBe(true);
    expect(decl?.registrationIsEnough).toBe(true);
    expect(decl?.worldStateCanControlIt).toBe(true);
  });

  it("adds no route — `needsNoNewPage` is a fact, not a claim", () => {
    // The whole slice must not introduce a page. If a future patch adds one
    // while keeping this declaration, the declaration becomes false — so the
    // panel's own directory is asserted to contain no route file.
    const panelDir = join(WEB, "components", "app", "world-state");
    expect(() => readFileSync(join(panelDir, "page.tsx"), "utf8")).toThrow();
  });
});

describe("W3 — copy exists in every active locale", () => {
  const KEYS = [
    "regionLabel",
    "workTitle",
    "notStated",
    "contactNote",
    "sectionRequirements",
    "sectionRecommendations",
    "sectionActions",
    "unavailableNoAccess",
    "unavailablePersonOffRoster",
  ];

  it("every panel key is present in all 11 catalogues", () => {
    for (const locale of LOCALES) {
      const json = JSON.parse(read(`messages/${locale}.json`)) as {
        workspace?: { panel?: Record<string, unknown> };
      };
      const panel = json.workspace?.panel;
      expect(panel, `${locale}: workspace.panel missing`).toBeTruthy();
      for (const key of KEYS) {
        expect(String(panel?.[key] ?? ""), `${locale}.${key}`).not.toBe("");
      }
    }
  });

  it("the honest 'no direct contact' note is real copy in every locale", () => {
    for (const locale of LOCALES) {
      const json = JSON.parse(read(`messages/${locale}.json`)) as {
        workspace: { panel: Record<string, string> };
      };
      // Contact policy is `platform_workflow_only`; the panel must state it
      // everywhere, not only in English.
      expect(json.workspace.panel.contactNote.length).toBeGreaterThan(20);
    }
  });
});
