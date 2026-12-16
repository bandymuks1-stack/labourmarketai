import { describe, expect, it } from "vitest";
import { classifyIntent } from "./intent-router";

const intentOf = (sentence: string) => classifyIntent(sentence).intent;

describe("a denied action never starts the action", () => {
  it.each([
    ["nerašyk darbdaviui", "write-employer"],
    ["don't write to the employer", "write-employer"],
    ["не пиши работодателю", "write-employer"],
    ["schreib dem Arbeitgeber nicht", "write-employer"],
    ["I'm not available next week", "availability"],
    ["Not available on Friday", "availability"],
    ["I don't accept the offer", "accept-offer"],
    ["nicht verfügbar nächste Woche", "availability"],
    ["we no longer need workers", "need-workers"],
    ["nebereikia darbuotojų", "need-workers"],
    ["meil pole enam töölisi vaja", "need-workers"],
    ["šiandien nedirbau", "log-work"],
    ["I haven't worked today", "log-work"],
    ["nepatvirtink darbo", "confirm-work"],
    ["nekviesk kliento", "invite-client"],
  ])("%s is not %s", (sentence, action) => {
    expect(intentOf(sentence)).not.toBe(action);
  });

  it("the part that is not denied is still read", () => {
    expect(intentOf("neieškau darbo, ieškau darbuotojų")).toBe("need-workers");
    expect(intentOf("I worked 8 hours, no break")).toBe("log-work");
  });
});

describe("messages are the inbox, never a message to an employer", () => {
  it.each(["žinutės", "naujos žinutės", "gavau žinutę", "messages", "сообщения", "Nachrichten", "berichten", "wiadomości"])(
    "%s",
    (sentence) => expect(intentOf(sentence)).toBe("messages-view"),
  );
});

describe("everyday work sentences do not open the job search", () => {
  it.each(["pavėluosiu į darbą", "noriu išeiti iš darbo", "man nesumokėjo už darbą", "ich brauche keinen Job"])(
    "%s",
    (sentence) => expect(intentOf(sentence)).not.toBe("find-work"),
  );
  it("finished work is the journal", () => {
    expect(intentOf("baigiau darbą")).toBe("log-work");
    expect(intentOf("I finished the job")).toBe("log-work");
  });
});

describe("the right door for neighbouring questions", () => {
  it.each([
    ["where do I work tomorrow", "calendar-view"],
    ["where do I work", "current-work"],
    ["kas prašo atostogų", "admin-approvals"],
    ["which leave requests are waiting", "admin-approvals"],
    ["nodig een klant uit", "invite-client"],
    ["perkelk Petrą į kitą objektą", "move-worker"],
    ["move Peter to another site", "move-worker"],
    ["suche Arbeit als Schweisser", "find-work"],
    ["welche Kunden brauchen Leute", "client-demand"],
    ["noriu pasiūlyti suvirintoją klientui", "propose-candidate"],
  ])("%s → %s", (sentence, intent) => {
    expect(intentOf(sentence)).toBe(intent);
  });
});

describe("\"my hours\" shows the hours already recorded, in all 12 languages", () => {
  it.each([
    "mano valandos", "my hours", "мои часы", "mijn uren", "meine Stunden", "moje godziny", "mina timmar",
    "mine timer", "manas stundas", "minu tunnid", "мої години", "show my hours",
  ])("%s", (sentence) => expect(intentOf(sentence)).toBe("journal-recent"));

  it("assigning a colleague to a site is not a work-log entry", () => {
    expect(intentOf("priskirk Petrą prie objekto")).not.toBe("log-work");
    expect(intentOf("assign Peter to the site")).not.toBe("log-work");
  });
});
