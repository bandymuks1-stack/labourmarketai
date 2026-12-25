import type { RoutedIntent } from "./intent-registry";

/**
 * The ONE-LINE HINT per EXISTING conversation intent — the whole vocabulary
 * the Gemini proposer (owner approval 2026-09-05) may choose from. Typed as a
 * complete record so a new intent cannot ship without a hint (it would be
 * invisible to the proposer and reachable only by the deterministic router).
 *
 * Product vocabulary only: no data, no names, no ids of anything. English,
 * because the model reads the catalogue while the sentence may be in any
 * language. Pure module: no IO, safe on client and server.
 */
export const INTENT_HINTS: Readonly<Record<RoutedIntent, string>> = {
  "log-work": "record work the person did (a work-journal entry: what, when, where)",
  "find-work": "find work / job opportunities for the person",
  opportunities: "show matching opportunities for the person",
  "write-employer": "draft a message to an employer or company",
  translate: "translate a message or text",
  "calendar-view": "show the person's plan, agenda, calendar or today's context",
  reminder: "set a reminder",
  cv: "import or upload a CV file for the person — an explicit write",
  "cv-export": "download or print the person's verified CV sheet",
  "cv-view": "open and look at the CV the product already holds for the person",
  "cv-choose": "the person named their CV without saying whether to view, upload or change it",
  "what-changed":
    "what changed after the person's own work: recorded → confirmed → Living CV → matching, plus agreed bookings and other state changes (read only)",
  "evidence-photos":
    "show the work photos / files the person already uploaded to their work journal — did the photo save, show the one just uploaded, open the gallery. NOT the CV.",
  profile: "the person's profile: add a language, skill, experience or education",
  "player-card": "show the person's professional card (work card)",
  experiences: "the person's work experience list",
  engagements: "the person's engagements, contracts and memberships",
  offers: "incoming booking offers the person received",
  "accept-offer":
    "the person ACCEPTS what is waiting for them — the work offer or the invitation they received ('priimu pasiūlymą', 'I accept'); shows the accept card, never accepts by itself",
  "interest-inbox": "responses to the person's own interest in opportunities",
  criteria: "read back the person's search criteria or preferences",
  "next-action": "what the person should do next",
  resume: "resume where the person left off",
  "skill-gap": "which skills the person is missing for a goal",
  "journal-recent": "show the person's recent work-journal entries",
  "journal-skill": "how many recorded hours went to ONE named skill or kind of work, and where it was used ('kiek programavau?', 'where did I use tiling?')",
  "journal-skills-top": "which skills the person's recorded work uses most (hours per skill)",
  "journal-activities-top": "which activity or kind of work takes most of the person's recorded time",
  "journal-confirmed": "which of the person's recorded hours and entries a manager or client has confirmed",
  "journal-growth": "where the person's own recorded work indicates potential to deepen a skill or expand into an adjacent direction ('kur galėčiau augti?') — a derived reading, never a score",
  figures: "confirmed hours, figures or a report (also a CSV export)",
  documents: "the person's documents and certificates: what is valid, expiring or missing",
  "add-document": "record a new document or certificate the person holds",
  "learning-compass": "what the person should learn next (learning compass)",
  "need-workers": "a company needs workers: describe a demand / need",
  "need-service": "a company or person needs a service from the marketplace",
  "open-conversation":
    "the speaker wants to message or open a conversation with a NAMED person ('parašyk Jonui', 'atidaryk pokalbį su Jonu', 'message Anna')",
  "new-jobs":
    "asks which NEW jobs appeared for the person ('kokių naujų darbų man atsirado?', 'any new jobs for me?') - not a fresh search",
  "product-help":
    "asks HOW to use the product or WHERE something is ('kaip pridėti žmogų?', 'kur mano valandos?', 'kodėl atsirado šis perspėjimas?', 'how do I schedule a worker?')",
  "find-partners":
    "the speaker wants to find other BUSINESSES to partner or cooperate with ('noriu rasti partnerių savo verslui', 'find business partners'). NOT a job search and NOT hiring workers.",
  "find-housing":
    "LOOKS FOR housing: a room, flat or beds for themselves or a crew ('reikia kambario Osle', 'būstas brigadai') — NOT hiring workers or a job with housing, NOT offering a flat",
  "offer-value": "offer a service or value on the marketplace",
  "profession-statement": "the person states their profession or a past job ('esu buhalteris', 'dirbau projektų vadovu 5 metus')",
  availability: "the person states from when they can work ('galiu dirbti nuo spalio 1 d.', 'available from October')",
  "pay-statement": "the person states their pay expectation per hour, day or month ('mano atlyginimo lūkestis nuo 2500 iki 3500 eurų', 'at least 3000 EUR')",
  "language-statement": "the person states which languages they speak ('kalbu angliškai ir rusiškai', 'I speak English B2')",
  "skill-statement": "the person states a skill they learned or have ('išmokau skaityti techninius brėžinius')",
  "saved-opportunities": "the jobs / opportunities the person saved (bookmarked) on the opportunities page",
  "open-tasks": "which tasks are still open — all, or in a named project ('kokios užduotys projekte X?')",
  "correct-work":
    "the person corrects their newest work-journal entry in words ('ne 5, o 6 valandas', 'tai buvo vakar'); a day correction is prepared behind a confirmation",
  "current-work": "where the person works now: their active work relationships with organizations ('kur dabar dirbu?')",
  "company-overview": "overview of the company workspace",
  "create-organization": "create a company or organization",
  "rename-organization":
    "rename the organization the user is acting for, or give an unnamed one its name ('pervadink agentūrą į …', 'change our company name to …'). Not a person's profile, CV or a project.",
  context: "which company or role the user is acting for (context readback)",
  capabilities:
    "what the user can achieve from where they are standing right now — asked when they do not yet know the product ('what can I do here?'). Not what they still have to do, and not what we know about them.",
  "switch-context": "switch the company or role the user acts for",
  projects: "list the company's projects (or the person's projects)",
  "open-project": "open one specific project",
  "create-project": "create a new project or site",
  candidates: "show candidates for the company's demand",
  "find-workers": "find or search workers for the company",
  "who-available": "who in the company's team is free or available in a period",
  "add-task": "add a task or work package to a project",
  "task-status": "mark a task as done, started or blocked",
  "stage-status": "mark a project stage as done, started or blocked",
  "confirm-work": "the employer confirms a person's work entry (verifies the skills it proves), or sees what awaits confirmation",
  "who-verifies-work": "who can verify or confirm the work the person has already done, and where to submit it",
  "move-worker": "move a person from one project to another (with the consequences first)",
  "project-risk": "which project is at risk or how the projects are going",
  "project-readiness": "what a project or its team still needs (readiness, documents, gaps)",
  "invite-client": "an agency invites a client company",
  "invite-candidate": "invite a worker or candidate to the company's team",
  "propose-candidate": "an agency proposes a candidate for a client's need",
  "client-demand": "what the agency's clients need (shared demands)",
  "proposal-status": "status of the agency's proposals / client decisions",
  "agency-offers": "the candidates an agency offered to this company",
  "agency-invites": "an agency's invitation to connect with this company, or sharing one of this company's needs with a connected agency",
  "propose-booking": "the employer wants to offer work / a booking to a candidate for an open need",
  "offer-team": "the speaker's organisation offers its own team / crew / brigade as one unit against an open need (\"I want to offer my team\")",
  "offer-capacity":
    "the speaker HAS people or capacity and is offering them to the market (agency supply: \"we have 20 welders and are looking for work for them\") — the opposite of needing workers",
  "invite-student": "an education institution invites a student / learner",
  programmes: "an institution's programmes, cohorts or learner assignment",
  lmc: "credits, balance or payments (LMC)",
  commercial:
    "the speaker's own commercial proposals, contracts, orders or service requests — to LOOK at them ('parodyk mano sutartis', 'my orders'). NOT uploading a contract as a document, and NOT a job offer.",
  "billing-plan":
    "which plan or subscription the account or organization is on, its status, or the payments for it ('kokia mano prenumerata?', 'what plan am I on?'). NOT the LMC credit balance.",
  "admin-approvals": "the approvals area (what awaits approval)",
  "admin-requests": "admin requests area",
  timesheets: "timesheets and planning area",
  "hours-report-schedule": "send the person's own hours report automatically every day, week or month",
  "hours-import": "import hours from a file",
  "work-hours": "work hours and allocations",
  absences: "absences, leave or holidays",
  "market-map": "the map: projects, needs, people or the person's own work shown by place or period",
  activity: "the activity centre / recent activity",
  "messages-view": "messages and conversations inbox",
  "my-team": "the people the speaker works with — their team, colleagues, crew or the organization's members",
  "employer-visibility":
    "whether employers can see or find the person's professional profile — current state, then the explicit revocable consent to turn it on or off ('kas mato mano profilį?')",
  invitations: "invitations addressed to me (join an organization, become a student or an employee)",
  "capability-door":
    "one named change, confirmed first: cancel own leave, pause/resume/complete a project, close or reopen a need, withdraw our offer ('atšauk mano atostogas', 'sustabdyk projektą Alfa')",
};

/**
 * Actions that only an ORGANISATION's own workspace performs — an agency's
 * client desk, an institution's learners, an employer's candidates, review
 * queue and project operations. A person acting in their personal space
 * cannot run any of them there: each handler first needs an organisation
 * context. They are left out of the PERSON's catalogue only (quota, owner
 * order 2026-11-22: send the model the lines relevant to the speaker), so the
 * proposer cannot pick them for a person. Nothing becomes unreachable:
 *
 *   · the deterministic router still reads every one of these sentences, for
 *     every identity, before the model is asked anything;
 *   · `switch-context`, `create-organization`, `need-workers` and
 *     `find-workers` stay in the person's catalogue — the doors a person uses
 *     to start acting for an organisation;
 *   · the COMPANY catalogue is complete: an organisation member is also a
 *     person and may ask anything.
 *
 * A guard (`intent-catalogue-identity.test.ts`) pins this list against the
 * registry, so an id that is renamed or removed fails CI instead of silently
 * leaving a stale exclusion.
 */
export const ORGANIZATION_WORKSPACE_ONLY_INTENTS: readonly RoutedIntent[] = [
  "agency-invites",
  "agency-offers",
  "client-demand",
  "company-overview",
  "invite-candidate",
  "invite-client",
  "invite-student",
  "programmes",
  "proposal-status",
  "propose-booking",
  "propose-candidate",
  "who-available",
  "candidates",
  // NOT `confirm-work`: the counterparty who reviews a worker's entry may be
  // a private client acting as a person (decision 0018).
  "move-worker",
  "stage-status",
  "add-task",
  "project-risk",
  "project-readiness",
];

/**
 * The catalogue for ONE speaker identity. `company` receives the whole
 * vocabulary; `person` receives it without the organisation-workspace-only
 * actions above.
 */
export function intentCatalogueFor(
  identity: "person" | "company",
): ReadonlyArray<{ readonly id: RoutedIntent; readonly hint: string }> {
  if (identity === "company") return intentCatalogue();
  const excluded = new Set<RoutedIntent>(ORGANIZATION_WORKSPACE_ONLY_INTENTS);
  return intentCatalogue().filter((row) => !excluded.has(row.id));
}

/** The catalogue as the proposer receives it — ids + hints, nothing else. */
export function intentCatalogue(): ReadonlyArray<{ readonly id: RoutedIntent; readonly hint: string }> {
  return (Object.keys(INTENT_HINTS) as RoutedIntent[]).map((id) => ({ id, hint: INTENT_HINTS[id] }));
}
