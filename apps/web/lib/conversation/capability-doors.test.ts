import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { listCapabilities } from "@/lib/capabilities/registry";

import { getConversationAction } from "./action-registry";
import {
  CAPABILITY_DOORS,
  doorRefusalOf,
  doorRow,
  isCancellableAbsence,
  narrowByName,
  readCapabilityDoor,
  readDoorFacts,
  readProjectStatusAsked,
  sentenceNamesAnObject,
  type DoorId,
} from "./capability-doors";
import { classifyIntent } from "./intent-router";

/**
 * The chat's capability doors (owner order 2026-12-19). These tests pin the
 * REVIEWED allowlist to paths that already exist — a capability read, draft
 * or confirm, or a dispatcher action with its registered tier — and the
 * sentences that open each door, in every served language.
 */

describe("the reviewed allowlist names only paths that already exist", () => {
  const byId = new Map(listCapabilities().map((c) => [c.id, c]));

  it("has the six doors, once each", () => {
    expect(CAPABILITY_DOORS.map((d) => d.id).sort()).toEqual(
      ["absence.cancel", "demand.close", "demand.reopen", "journal.correct", "offer.withdraw", "project.status_set"].sort(),
    );
    expect(new Set(CAPABILITY_DOORS.map((d) => d.id)).size).toBe(CAPABILITY_DOORS.length);
  });

  it.each(CAPABILITY_DOORS.filter((d) => d.path.kind === "pair").map((d) => [d.id, d] as const))(
    "%s: its draft, confirm and read are exposed capabilities of that kind",
    (_id, row) => {
      if (row.path.kind !== "pair") throw new Error("not a pair");
      const slots: Array<[string | null, string]> = [
        [row.path.draft, "draft"],
        [row.path.confirm, "confirm"],
        [row.path.read, "read"],
      ];
      for (const [id, kind] of slots) {
        if (id === null) continue;
        const cap = byId.get(id);
        expect(cap, `${id} is not a registered capability`).toBeDefined();
        expect(cap!.kind).toBe(kind);
        expect(cap!.exposed).toBe(true);
      }
    },
  );

  it.each(CAPABILITY_DOORS.filter((d) => d.path.kind === "dispatch").map((d) => [d.id, d] as const))(
    "%s: its dispatcher action exists with the tier the door assumes",
    (_id, row) => {
      if (row.path.kind !== "dispatch") throw new Error("not a dispatch");
      const action = getConversationAction(row.path.actionId);
      expect(action, row.path.actionId).toBeDefined();
      if (row.path.tier === "reversible") expect(action!.confirmation).toBe("reversible_write");
      else expect(["important_write", "strong_irreversible"]).toContain(action!.confirmation);
      const read = byId.get(row.path.read);
      expect(read?.kind).toBe("read");
      expect(read?.exposed).toBe(true);
    },
  );

  it("no door reaches an execute capability", () => {
    for (const row of CAPABILITY_DOORS) {
      const ids = row.path.kind === "pair" ? [row.path.draft, row.path.confirm, row.path.read] : [row.path.read];
      for (const id of ids) if (id) expect(byId.get(id)?.kind).not.toBe("execute");
    }
  });

  it("an unknown door does not exist", () => {
    expect(doorRow("assignment.end")).toBeNull();
    expect(doorRow(undefined)).toBeNull();
    expect(doorRow("absence.cancel")?.space).toBe("any");
    // The person's own entry in any space; the chat says it is personal when
    // the person acts AS the organization.
    expect(doorRow("journal.correct")?.space).toBe("any");
    expect(doorRow("offer.withdraw")?.space).toBe("organization");
  });
});

describe("readCapabilityDoor — the door a sentence opens, every served language", () => {
  const cases: ReadonlyArray<readonly [string, DoorId]> = [
    ["Atšauk mano atostogas", "absence.cancel"],
    ["Cancel my leave", "absence.cancel"],
    ["Отмени мой отпуск", "absence.cancel"],
    ["Annuleer mijn verlof", "absence.cancel"],
    ["Storniere meinen Urlaub", "absence.cancel"],
    ["Anuluj mój urlop", "absence.cancel"],
    ["Jag vill avboka min semester", "absence.cancel"],
    ["Sustabdyk projektą Alfa", "project.status_set"],
    ["Pause project Alpha", "project.status_set"],
    ["Приостанови проект Альфа", "project.status_set"],
    ["Pauzeer project Alpha", "project.status_set"],
    ["Pausiere das Projekt Alpha", "project.status_set"],
    ["Wstrzymaj projekt Alfa", "project.status_set"],
    ["Jag vill pausa projektet Alfa", "project.status_set"],
    ["Uždaryk poreikį suvirintojams", "demand.close"],
    ["Close the need for welders", "demand.close"],
    ["Закрой потребность в сварщиках", "demand.close"],
    ["Sluit de behoefte aan lassers", "demand.close"],
    ["Schließe den Bedarf an Schweißern", "demand.close"],
    ["Zamknij potrzebę na spawaczy", "demand.close"],
    ["Vėl atidaryk poreikį suvirintojams", "demand.reopen"],
    ["Reopen the need for welders", "demand.reopen"],
    ["Открой снова потребность в сварщиках", "demand.reopen"],
    ["Heropen de behoefte aan lassers", "demand.reopen"],
    ["Öffne den Bedarf an Schweißern wieder", "demand.reopen"],
    ["Otwórz ponownie potrzebę na spawaczy", "demand.reopen"],
    ["Jag vill öppna behovet av svetsare igen", "demand.reopen"],
    ["Atšauk mūsų pasiūlymą", "offer.withdraw"],
    ["Withdraw our offer", "offer.withdraw"],
    ["Отзови наше предложение", "offer.withdraw"],
    ["Trek ons aanbod in", "offer.withdraw"],
    ["Zieh unser Angebot zurück", "offer.withdraw"],
    ["Wycofaj naszą ofertę", "offer.withdraw"],
    ["Dra tillbaka vårt erbjudande", "offer.withdraw"],
  ];
  it.each(cases)("%s → %s", (sentence, door) => {
    expect(readCapabilityDoor(sentence)).toBe(door);
  });

  it.each([
    // a NEW leave request is the leave intake's, not a cancellation
    "Noriu pateikti atostogų prašymą",
    // a plan, not a command
    "I need to finish the project by Friday",
    // a stage of the project, not the project
    "užbaik projekto Alpha etapą Pamatai",
    // someone else's leave is a review, never this door
    "Approve Anna's leave",
    "Cancel my shift tomorrow",
    "Close the window",
    // an offer RECEIVED is the person's inbox, not ours to withdraw
    "Withdraw the offer we received",
    "Atšauk susitikimą",
    "Pause the music",
    "",
  ])("%s opens no door", (sentence) => {
    expect(readCapabilityDoor(sentence)).toBeNull();
  });

  it.each([
    "Please cancel my leave",
    "Can you cancel my leave?",
    "Cancel my leave request",
    "Отмени мою заявку на отпуск",
    "Prašau atšaukti mano atostogas",
    "Noriu atšaukti atostogas",
    "Ich möchte meinen Urlaub stornieren",
    "atšauk mano atostogas gruodžio 22-24",
    "cancel my leave on Friday",
    "Отмени мой отпуск, пожалуйста",
  ])("%s is the speaker's own leave, asked for", (sentence) => {
    expect(readCapabilityDoor(sentence)).toBe("absence.cancel");
    expect(classifyIntent(sentence).intent).toBe("capability-door");
  });

  it.each([
    "Ich möchte unser Angebot zurückziehen",
    "Ik wil ons aanbod intrekken",
    "Ich möchte das Projekt Alfa pausieren",
    "Schließe das Projekt Alfa ab",
    "Can you pause project Alpha?",
    "Den Bedarf an Schweißern schließen",
  ])("%s is a command with its opener", (sentence) => {
    expect(readCapabilityDoor(sentence)).not.toBeNull();
  });
});

/**
 * Review 2026-12-20, checked against the base router: each of these used to
 * keep a read-only route (or none) and must keep it — someone else's leave is
 * never the speaker's card, and a negation, a question or a plan is never the
 * change it mentions.
 */
describe("a door opens on the speaker's own command only", () => {
  it.each([
    // someone else's leave
    ["Atšauk Jono atostogas", "admin-requests"],
    ["Отмени отпуск Ивана", "admin-requests"],
    ["Anuluj urlop Jana", "admin-requests"],
    ["Storniere den Urlaub von Anna", "admin-requests"],
    ["cancel the leave of Anna", "unknown"],
    ["cancel leave for Anna", "unknown"],
    ["Отмени Ивану отпуск", "admin-requests"],
    // a negation
    ["Do not withdraw our offer", "offers"],
    ["Nenoriu atšaukti atostogų", "admin-requests"],
    // a question
    ["How do I cancel my leave?", "unknown"],
    ["Kaip atšaukti atostogas?", "admin-requests"],
    ["Should we pause the project?", "unknown"],
    ["Ar reikia sustabdyti projektą?", "unknown"],
    ["Kada aktyvuoti projektą?", "unknown"],
    ["Can we pause the project?", "unknown"],
    // a plan, a deadline, the work itself
    ["I will resume work on the project tomorrow", "cv-choose"],
    ["Tęsk darbą projekte Alfa", "projects"],
    ["we might close our needs next week", "candidates"],
    ["Ich muss das Projekt bis Freitag abschließen", "unknown"],
    ["Ik moet het project afronden", "unknown"],
    ["Projekt trzeba zakończyć do piątku", "unknown"],
    ["Jag ska avsluta projektet imorgon", "unknown"],
  ])("%s keeps the route %s", (sentence, route) => {
    expect(readCapabilityDoor(sentence)).toBeNull();
    expect(classifyIntent(sentence).intent).toBe(route);
  });

  it.each([
    "Please don't cancel my leave",
    "I cancelled my leave",
    "Cancel Anna's leave",
    "Скасуй відпустку Івана",
    "Cancel the leave request of Anna",
    "Avboka Annas semester",
    "Jag vill inte avboka min semester",
    "I want to finish the project",
    "Ich möchte das Projekt abschließen",
    "Resume work on the project",
    "Poreikį suvirintojams reikia uždaryti",
    "Wir sollten unser Angebot zurückziehen",
  ])("%s opens no door", (sentence) => {
    expect(readCapabilityDoor(sentence)).toBeNull();
  });
});

describe("the facts a door reads from the sentence", () => {
  it.each([
    ["Pause project Alpha", "paused"],
    ["Resume project Alpha", "live"],
    ["Užbaik projektą Alfa", "completed"],
    ["Jag vill pausa projektet Alfa", "paused"],
  ] as const)("%s asks for %s", (sentence, status) => {
    expect(readProjectStatusAsked(sentence)).toBe(status);
  });

  it("two states, or none, are not guessed — the door asks", () => {
    expect(readProjectStatusAsked("Sustabdyk ir užbaik projektą Alfa")).toBeNull();
    expect(readProjectStatusAsked("Change project Alpha")).toBeNull();
  });

  it("the journal door reads only the day the sentence names", () => {
    expect(readDoorFacts("journal.correct", "Tai buvo vakar")).toEqual({ day: "yesterday" });
    expect(readDoorFacts("journal.correct", "It was the day before yesterday")).toEqual({ day: "day-before" });
    expect(readDoorFacts("journal.correct", "Not 5 but 6 hours")).toEqual({ day: null });
    expect(readDoorFacts("project.status_set", "Pause project Alpha")).toEqual({ toStatus: "paused" });
    expect(readDoorFacts("demand.close", "Close the need")).toEqual({});
  });

  it("narrows to the one object named, else keeps every candidate", () => {
    const items = [{ t: "Alpha tower" }, { t: "Beta" }];
    expect(narrowByName("pause project Beta", items, (i) => i.t)).toEqual({ items: [{ t: "Beta" }], named: true });
    expect(narrowByName("pause project Alpha tower", items, (i) => i.t)).toEqual({ items: [{ t: "Alpha tower" }], named: true });
    expect(narrowByName("pause project Gamma", items, (i) => i.t)).toEqual({ items, named: false });
    // One candidate is kept, but it is not NAMED by "pause it".
    expect(narrowByName("pause it", [{ t: "Beta" }], (i) => i.t)).toEqual({ items: [{ t: "Beta" }], named: false });
  });

  it.each([
    ["close the need for electricians", true],
    ["pause project Delta", true],
    ["Uždaryk poreikį suvirintojams", true],
    ["Projekt Alfa pausieren", true],
    ["Close the need", false],
    ["Reopen the need, please", false],
    ["Withdraw our team offer", false],
    ["Atšauk mūsų pasiūlymą", false],
    ["Zieh unser Angebot zurück", false],
    ["Pause the project", false],
    ["Sustabdyk projektą", false],
  ] as const)("%s names an object: %s", (sentence, named) => {
    expect(sentenceNamesAnObject(sentence)).toBe(named);
  });

  it("a leave request can be cancelled only while requested or approved", () => {
    expect(isCancellableAbsence("requested")).toBe(true);
    expect(isCancellableAbsence("approved")).toBe(true);
    expect(isCancellableAbsence("rejected")).toBe(false);
    expect(isCancellableAbsence("cancelled")).toBe(false);
    expect(isCancellableAbsence(null)).toBe(false);
  });
});

describe("doorRefusalOf — a refusal is never read as a success", () => {
  it.each([
    ["stale_context", "stale_context"],
    ["not_authorized", "not_allowed"],
    ["forbidden", "not_allowed"],
    ["needs_migration", "needs_migration"],
    ["over_plan_cap", "over_plan_cap"],
    ["personal_workspace", "needs_organization"],
    // An organization door opens only in an organization space: an employer
    // context that does not resolve there is a missing right, never "switch".
    ["no_company_context", "not_allowed"],
    ["no_organization_context", "not_allowed"],
    ["over_open_need_limit_upgrade", "need_limit_upgrade"],
    ["over_open_need_limit_individual", "need_limit_individual"],
    ["not_found", "not_found"],
    ["invalid_transition", "invalid_transition"],
    ["confirmation_rejected", "expired"],
    ["stale_confirmation", "expired"],
    ["something_new", "failed"],
    [null, "failed"],
  ] as const)("%s → %s", (code, door) => {
    expect(doorRefusalOf(code)).toBe(door);
  });
});
