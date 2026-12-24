import { describe, expect, it } from "vitest";
import { readStatedProgress } from "./progress-status-phrase";

/** "Not done" used to be written down as done: the completion word was read, the "not" was not. */
describe("a denied state is never written down as that state", () => {
  it.each([
    "Etapas pamatai nebaigtas",
    "Etapas pamatai dar nėra baigtas",
    "Užduotis dar ne iki galo atlikta",
    "The foundation stage is not done",
    "The foundation stage isn't finished yet",
    "The foundation stage is unfinished",
    "The foundation stage is not yet done",
    "The task is not yet fully completed",
    "Užduotis dar nėra visai baigta",
    "Etappen är inte ännu klar",
    "Этап ещё не был завершён",
    "The task has not been completed",
    "Die Etappe Fundament ist noch nicht ganz fertig",
    "De fase fundering is nog niet klaar",
    "Этап фундамент не завершён",
    "Этап фундамент ещё не полностью готов",
    "Etap fundamenty nie został jeszcze ukończony",
    "Etap fundamenty nieukończony",
    "Etappen grund är inte klar",
    "Etapen fundament er ikke færdig",
    "The foundation stage has not started",
    "Užduotis nepradėta",
    "The task is unblocked",
  ])("%s", (sentence) => {
    expect(readStatedProgress(sentence, "stage")).toBeNull();
    expect(readStatedProgress(sentence, "task")).toBeNull();
  });

  it.each([
    ["The stage is not done, it is blocked", "blocked"],
    ["Etapas nebaigtas, sustojo dėl lietaus", "blocked"],
    ["The stage is not blocked and done", "done"],
    ["Etapas pamatai baigtas", "done"],
    ["The foundation stage is done", "done"],
    ["Die Etappe Fundament ist fertig", "done"],
    ["Этап фундамент завершён", "done"],
    ["Etap fundamenty ukończony", "done"],
    ["Etappen grund är klar", "done"],
    ["Etapen fundament er færdig", "done"],
    ["The task install scaffolding is not only done but also reviewed", "done"],
    ["The task is not only blocked but also unsafe", "blocked"],
    ["Užduotis ne tik atlikta, bet ir patikrinta", "done"],
    ["Die Etappe ist nicht nur fertig, sondern auch geprüft", "done"],
    ["Этап не только завершён, но и проверен", "done"],
    ["Etapen er ikke kun færdig, men også godkendt", "done"],
    ["The task install scaffolding started yesterday and is not safe but blocked", "blocked"],
    ["Užduotis nėra saugi, bet atlikta", "done"],
    ["Užduotis nėra saugi bet atlikta", "done"],
    ["Etappen är inte säker men klar", "done"],
    ["Užduotis pradėta", "in_progress"],
    ["Užduotis užstrigo", "blocked"],
  ] as const)("still reads: %s", (sentence, state) => {
    expect(readStatedProgress(sentence, "stage")).toBe(state);
  });
});
