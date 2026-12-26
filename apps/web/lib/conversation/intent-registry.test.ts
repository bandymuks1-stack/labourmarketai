import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { INTENT_REGISTRY, type RoutedIntent } from "./intent-registry";

/**
 * G2 (chat-first audit 2026-08-30): the intent→handling table is DATA now,
 * so the invariants that used to be provable only by slicing the component's
 * source are asserted here against the registry itself. TypeScript already
 * enforces exhaustiveness in both directions (every ConversationIntent has a
 * row; every row names an implemented handler) — these tests pin the
 * SEMANTIC classification, which types cannot.
 */

const entries = Object.entries(INTENT_REGISTRY) as [
  RoutedIntent,
  (typeof INTENT_REGISTRY)[RoutedIntent],
][];

const intentsWhere = (pred: (d: (typeof INTENT_REGISTRY)[RoutedIntent]) => boolean) =>
  entries
    .filter(([, d]) => pred(d))
    .map(([intent]) => intent)
    .sort();

describe("the intent registry is the enumerable routing contract", () => {
  it("covers every routed intent and never the `unknown` sentinel", () => {
    // The count is the union's size minus `unknown` — a new intent that
    // updates the union but not this expectation fails HERE, loudly, instead
    // of silently shipping unclassified. 33 → 35 with G8 (`projects` and
    // `candidates` — the chip surfaces, reachable by sentence); 35 → 36 with
    // `timesheets` (the dedicated planning view, reachable by sentence);
    // 36 → 42 with the §9 chat-first coverage slice, which gives the six
    // domains that shipped reachable ONLY by URL a sentence each
    // (hours-import, work-hours, absences, documents, market-map, activity);
    // 42 → 50 with the real recruiter pilot (2026-09-04): five agency intents
    // (invite-client, invite-candidate, client-demand, propose-candidate,
    // proposal-status) and three student/institution route intents
    // (learning-compass, invite-student, programmes); 50 → 51 with F2
    // (`create-project` — the site as a project object, by sentence); 51 → 52
    // with `agency-offers` (the client's side of the agency bridge, read);
    // 52 → 53 with `add-document` (a document recorded by sentence, write);
    // 53 → 54 with `cv-export` (the verified CV sheet, route); 54 → 55 with
    // `add-task` (a work package on the project, write); 55 → 56 with
    // `who-available` (capacity from the roster + absences, read); 56 → 57
    // with `stage-status` (a stage moved to a real status, write); 57 → 58
    // with `move-worker` (§11 what-if move between projects, write); 58 → 60
    // with `task-status` (§14 a task moved to a real status, write) and
    // `project-risk` (every live project's real signals, read); 60 → 61 with
    // `project-readiness` (the people on a live project and what each still
    // needs, read); 61 → 62 with `confirm-work` (§14 the employer confirms a
    // work entry; verified skills follow, write).
    // 62 -> 63 with `invitations` (4D the invitations addressed to me, read).
    // 63 -> 64 with `profession-statement` (window 6: "esu buhalteris" /
    // "dirbau projektų vadovu 5 metus" — the person names a profession or a
    // past job; reads the sentence, offers the existing doors, read).
    // 64 -> 65 with `availability` ("galiu dirbti nuo spalio 1 d." — the
    // person states from when they can work; opens the work card with the
    // date in it, write).
    // 65 -> 66 with `offer-capacity` (owner window 7 §4: "turime 20
    // suvirintojų, ieškome jiems darbo" — the SUPPLY side of the market,
    // which until now was routed as a personal job search or, worse,
    // inverted into "we need 20 welders"; opens the same canonical intake
    // stamped intent "partner" → kind agency_offer, write).
    // 66 -> 67: `who-verifies-work` (owner P0 2026-09-06). The WORKER's side
    // of the confirmation loop — "Kam pateikti atliktą darbą?" used to match
    // `find-work` on the bare noun `darbą` and was answered with job adverts.
    // 67 -> 69: `cv-view` and `cv-choose` (owner window 11 §5/§30). VIEW ≠
    // UPLOAD ≠ EDIT ≠ EXPORT, and the bare noun no longer resolves to any of
    // them — it asks. Measured before the split: 11 of 22 ordinary CV
    // sentences, including "noriu pamatyti savo CV", opened the IMPORT flow.
    // 69 -> 70: `capabilities` (takeover 2026-09-10). "Ką galiu padaryti
    // šioje paskyroje?" scored 0 and reached the generic fallback — and the
    // Gemini proposer could not rescue it either, because `llm-proposal.ts`
    // re-validates the model's answer against THIS registry. A question with
    // no id here is unanswerable by both routers, permanently. The id is the
    // seam; the answer itself is derived from the active context and the
    // workspace's real state (`lib/conversation/capability-answer.ts`).
    // 70 -> 74: the work-intelligence doors (issue #1689, re-audit
    // 2026-09-11, owner chat lines 2–5 and 7). "Kiek programavau?" scored 0,
    // "Kur naudojau programavimo įgūdį?" and "Kokius įgūdžius naudoju
    // daugiausia?" reached `profile` (the completeness answer), "Kokia
    // veikla užima daugiausia laiko?" and "Kas patvirtinta?" scored 0 —
    // while every figure they ask for already sat in the work-in-numbers
    // model. Four read intents (journal-skill, journal-skills-top,
    // journal-activities-top, journal-confirmed), ONE handler over the ONE
    // model.
    // 74 -> 75: owner line 8, "Kur yra didžiausias augimo potencialas?"
    // scored 0 — the growth reading (journal-growth) over the SAME model,
    // the same handler; a fact block and a block said to be derived.
    // 75 -> 76: `evidence-photos` (issue #1689, defect G). "Parodyk įkeltą
    // nuotrauką, ar tikrai išsisaugojo" scored 0 — no photo / file / gallery
    // word in the router — so the proposer chose `cv-view` and the chat said
    // the CV was empty about a photo that WAS stored. A read over the ONE
    // personal-gallery projection, shown back inside the thread.
    // 76 → 78 (2026-09-19): agency-invites (client bridge) + propose-booking.
    // 78 → 79 (2026-09-20): accept-offer — a decision by sentence lands on the
    // ONE offer card (the button stays the commitment).
    // 79 → 80 (2026-09-22, owner P0 §5): my-team — "Parodyk mano komandą"
    // scored 0 everywhere while /dashboard/network, the relationships
    // surface the primary nav carries and the invitation answers already
    // chip to, was the answer. A ROUTE to that page; no new read, no new UI.
    // 80 → 81 (2026-09-23, owner program CASE 3/4): rename-organization —
    // "Pervadink šią agentūrą į Nonstop Group UAB." scored 0 in six locales
    // and the proposer had no id to pick. A WRITE behind the ONE confirm form.
    // 81 → 82 (2026-09-23, capability matrix P0): employer-visibility — "Kas
    // mato mano profilį?" / "make me visible to employers" scored 0 while 57
    // of 59 production workers were invisible to all supply matching, the
    // consent reachable only behind the profile's closed "More". The state is
    // read and said first, then the EXISTING consent component is embedded;
    // the sentence itself writes nothing.
    // 82 → 83 (2026-09-29, owner continuation §5): pay-statement — "Mano
    // atlyginimo lūkestis nuo 2500 iki 3500 eurų" scored 0 and the fallback
    // only READ the criteria back. It opens the SAME work-card form with the
    // figures in it; the sentence writes nothing.
    // 83 → 84 (2026-09-29, owner continuation §7): correct-work — "Ne 5, o 6
    // valandas" after a saved entry opened a SECOND 6 h entry. It names the
    // newest entry and hands over one chip to the canonical supersede editor.
    // 84 → 85 (2026-09-29): current-work — "Kur dabar dirbu?" answered from
    // the canonical work contexts; the booking-engagements panel listed only
    // an ended placement.
    // 85 → 86 (2026-09-29): language-statement — "Kalbu angliškai ir
    // rusiškai" scored 0; one language form per stated language.
    // 86 → 87 (2026-09-29): skill-statement — "Išmokau skaityti techninius
    // brėžinius" scored 0; the words are offered as the person's own claim.
    // 87 → 88 (2026-09-29): saved-opportunities — a job saved on the page
    // was invisible to the chat ("parodyk išsaugotus darbus" ran a search).
    // 88 → 89 (2026-09-29): open-tasks — "Kokios užduotys projekte …?" could
    // not read the task the project panel already counted.
    // 89 → 90 (2026-10-01): find-partners — "Noriu rasti partnerių savo
    // verslui" was answered as a job search; a business-side route intent.
    // 90 -> 91: product-help — how-to / where-is questions answered in words with the door.
    // 91 -> 92: open-conversation - 'parašyk Jonui' opens the ONE conversation.
    // 92 -> 93: new-jobs - the new ads over the one job-alert matching.
    // 93 -> 94: what-changed - the ONE consequence trace, read in the chat.
    // 94 -> 95: offer-team (owner P1 2026-11-22) - "Noriu pasiūlyti savo
    // komandą" reached offer-value / my-team; it opens the ONE team-offer form.
    // 95 -> 97: commercial + billing-plan - orders and the plan by sentence
    // (owner P0 2026-11-12); both route-class, neither can commit money.
    // 97 -> 98: capability-door (owner order 2026-12-19) - "atšauk mano
    // atostogas", "sustabdyk projektą Alfa": the reviewed doors to existing
    // actions, each behind its own prepare step and the confirmation card.
    // 98 -> 99: hours-report-schedule (vision §12, row 5.20) - "every Friday
    // send my hours report": the card over the ONE schedule write.
    // 99 -> 100: find-housing (vision §8, row 6.22) - "Būstas brigadai" was
    // read as a worker need; it opens the ONE market search on accommodation.
    expect(entries.length).toBe(100);
    expect(Object.keys(INTENT_REGISTRY)).not.toContain("unknown");
  });

  it("the blocked set is exactly the honest-degradation set — nothing fake, nothing hidden", () => {
    // reminder/translate have no engine (doctrine §7/§18); write-employer
    // neither acts nor refuses cleanly — the recorded gap G18. Growing this
    // set silently would hide product shrinkage; shrinking it means an
    // engine shipped and the copy must change with it.
    // write-employer left this set 2026-09-20: it now resolves the ONE active
    // interest to the same contact action the interest card uses.
    expect(intentsWhere((d) => d.access === "blocked")).toEqual([
      "reminder",
      "translate",
    ]);
  });

  it("the write set is exactly the flows that can persist — all behind explicit confirmation", () => {
    expect(intentsWhere((d) => d.access === "write")).toEqual([
      // "priimu pasiūlymą" — resolves to the one offer card; the button commits.
      "accept-offer",
      // Documents first-class: a document recorded by sentence.
      "add-document",
      // PROJECT → WORK: a work package by sentence.
      "add-task",
      // "galiu dirbti nuo spalio 1 d." — the work card opened with the date.
      "availability",
      // "atšauk mano atostogas" — a reviewed capability door: the action's own
      // prepare step, then the confirmation card; the button is the act.
      "capability-door",
      // §14 EMPLOYER CONFIRMATION: approve an entry + verify the declared skills it proves.
      "confirm-work",
      // "tai buvo vakar" — the day correction opens the journal.correct door
      // behind the confirmation card; the sentence writes nothing.
      "correct-work",
      // F2 — the site as a project object, by sentence.
      "create-project",
      // "Kas mato mano profilį?" — the EXISTING discoverability consent,
      // embedded after the current state is said. Write-class because the
      // consent can record a grant — behind its own equal buttons and the full
      // legal text, never by the sentence. NOT route: a route intent may only
      // hand over a chip, and this door can persist.
      "employer-visibility",
      // "every Friday send my hours report" — the schedule card; its button saves.
      "hours-report-schedule",
      "invite-candidate",
      "invite-client",
      // Owner contract 2026-09-04 §15 — the institution's commands by
      // sentence (learner invitation; programme / cohort / assignment
      // through the `programmes` handler), all important-tier over the ONE
      // dispatcher.
      "invite-student",
      // "kalbu angliškai" — the language form per language; its save is the write.
      "language-statement",
      "log-work",
      "move-worker",
      "need-workers",
      // SUPPLY — the same canonical intake as a need, stamped "partner".
      "offer-capacity",
      // "Noriu pasiūlyti savo komandą" — the ONE team-offer form; its button is the act.
      "offer-team",
      // "mano atlyginimo lūkestis nuo 2500 iki 3500" — the work card opened
      // with the figures; the form's save is the write.
      "pay-statement",
      "programmes",
      "propose-candidate",
      // Owner program 2026-09-23: rename the ACTIVE organization — the ONE
      // confirm form over `company.rename-organization` (important tier).
      "rename-organization",
      // "išmokau …" — the person's words as a skill claim, saved by an explicit chip.
      "skill-statement",
      // PROJECT → PROGRESS: a stage moved to a real status, by sentence.
      "stage-status",
      "switch-context",
      // §14 WORK PERFORMED → RESULT: a task moved to a real status, by sentence.
      "task-status",
      // "parašyk darbdaviui" — the one active interest opens its conversation.
      "write-employer",
    ]);
  });

  it("the route set is exactly the link-chip answers to canonical surfaces", () => {
    // The §9 additions are ALL route-class, and that is the point: each names
    // a screen the product already renders, so the chat hands over one chip
    // instead of growing a second projection — and a route intent can never
    // become a second write path.
    expect(intentsWhere((d) => d.access === "route")).toEqual([
      "absences",
      "activity",
      "admin-approvals",
      "admin-requests",
      // "Kokia mano prenumerata?" — the account plan fold. A door only:
      // ordering, paying and cancelling stay the person's own click there.
      "billing-plan",
      // "Parodyk mano sutartis" — the commercial and service-request screens.
      // Nothing is created, sent, accepted or signed by the sentence.
      "commercial",
      "company-overview",
      "create-organization",
      // The three CV doors are all route-class on purpose: each hands over a
      // chip to `/cv` (or, for `cv-choose`, to the three real doors) and none
      // of them can become a second write path. The IMPORT intent (`cv`) is
      // deliberately NOT here — it is the only one that writes.
      "cv-choose",
      "cv-export",
      "cv-view",
      "documents",
      // "Noriu rasti partnerių savo verslui" — chips to the existing
      // marketplace doors (or which company); never a job search, no write.
      "find-partners",
      "hours-import",
      "lmc",
      "market-map",
      // "Parodyk mano komandą" (owner P0 2026-09-22 §5) — one chip to
      // /dashboard/network, the relationships surface the primary nav
      // already carries. Route-class for exactly the reason above.
      "my-team",
      "need-service",
      // "Parašyk Jonui" — resolves WHO, then navigates to the ONE conversation; sends nothing.
      "open-conversation",
      "timesheets",
      "work-hours",
    ]);
  });

  it("§9: every route-class intent chip points at a real dashboard surface", () => {
    // A route intent whose chip goes nowhere is worse than no intent at all:
    // the sentence is understood and the answer is a dead end. Pinned here
    // against the ROUTES the component actually emits.
    const CHAT = readFileSync(
      join(__dirname, "..", "..", "components", "app", "conversation", "chat", "conversation-chat.tsx"),
      "utf8",
    );
    for (const route of [
      "/cv",
      // hours-import for an ORGANIZATION opens the canonical historical
      // import door (IA 2026-09-16), never the hours form's import mode.
      "/dashboard/company/history",
      "/dashboard/hours",
      "/dashboard/absences",
      "/dashboard/documents",
      "/dashboard/market-map",
      "/dashboard/activity",
    ]) {
      expect(CHAT, route).toContain(`link:${route}`);
    }
  });

  it("opportunities runs the SAME engine as find-work — one matching pipeline, no second stack", () => {
    expect(INTENT_REGISTRY["opportunities"].handler).toBe(
      INTENT_REGISTRY["find-work"].handler,
    );
  });

  it("synchronous answers (route/blocked) never claim their own async typing cue", () => {
    for (const [intent, d] of entries) {
      if (d.access === "route" || d.access === "blocked") {
        expect(d.ownTyping, intent).toBe(false);
      }
    }
  });
});

describe("the component implements the registry, not a parallel map", () => {
  const CHAT = readFileSync(
    join(
      __dirname,
      "..",
      "..",
      "components",
      "app",
      "conversation",
      "chat",
      "conversation-chat.tsx",
    ),
    "utf8",
  );

  it("dispatch goes through dispatchIntent — the inline switch is gone for good", () => {
    expect(CHAT).toMatch(/dispatchIntent\(intent, handlers, withTyping/);
    // The pre-G2 shapes must not come back: a switch on the classified
    // intent, or a local workflow map keyed by intent, would be a second
    // routing table next to the registry.
    expect(CHAT).not.toMatch(/switch \(intent\)/);
    expect(CHAT).not.toMatch(/const WORKFLOWS/);
  });

  it("every declared handler id is implemented in the component", () => {
    for (const [, d] of entries) {
      expect(CHAT, d.handler).toMatch(new RegExp(`${d.handler}: \\(\\) =>`));
    }
  });

  it("G8: the sentence intents run the SAME functions the chips run", () => {
    // A typed request and a tapped chip are ONE path: `projects` and
    // `candidates` sentences resolve to the exact component functions the
    // chip cases call — never a parallel engine for the same request.
    expect(CHAT).toMatch(/projectsList: \(\) => startProjects\(\)/);
    expect(CHAT).toMatch(/employerCandidates: \(\) => startEmployerCandidates\(\)/);
    expect(CHAT).toMatch(/case "projects":[\s\S]{0,200}?startProjects\(\)/);
    expect(CHAT).toMatch(/case "candidates":[\s\S]{0,200}?startEmployerCandidates\(\)/);
  });
});

describe("Timesheets chat shortcut", () => {
  it("opens the dedicated calendar view directly", () => {
    const source = readFileSync(join(__dirname, "../../components/app/conversation/chat/conversation-chat.tsx"), "utf8");
    expect(source).toContain('id: "link:/dashboard/planning?section=timesheets"');
    expect(source).not.toContain('id: "link:/dashboard/planning#timesheets"');
  });
});
