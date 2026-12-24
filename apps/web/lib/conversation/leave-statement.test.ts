import { describe, expect, it } from "vitest";

import { classifyIntent } from "./intent-router";
import {
  isExistingLeaveChange,
  isSentLeave,
  leaveCalendarDays,
  leaveMonthOf,
  overlappingLeave,
  readAbsenceKind,
  readLeaveChangeDays,
  readLeaveStatement,
  readOwnLeaveRequest,
} from "./leave-statement";

// A Monday, so "next week" is 2026-12-21 … 2026-12-27.
const TODAY = "2026-12-14";

describe("readLeaveStatement — what the sentence says, nothing more", () => {
  it("is null when no absence is named (the old route answer stays)", () => {
    expect(readLeaveStatement("noriu pateikti prašymą", TODAY)).toBeNull();
    expect(readLeaveStatement("Wniosek", TODAY)).toBeNull();
  });

  it("reads a Lithuanian month-first range", () => {
    expect(readLeaveStatement("Noriu atostogų gruodžio 22–24", TODAY)).toEqual({
      absenceType: "annual_leave",
      startDate: "2026-12-22",
      endDate: "2026-12-24",
      halfDay: false,
    });
  });

  it("reads a day-first range in English, Polish and Russian", () => {
    expect(readLeaveStatement("I need holiday 22-24 December", TODAY)).toMatchObject({
      absenceType: "annual_leave",
      startDate: "2026-12-22",
      endDate: "2026-12-24",
    });
    expect(readLeaveStatement("urlop od 22 do 24 grudnia", TODAY)).toMatchObject({
      startDate: "2026-12-22",
      endDate: "2026-12-24",
    });
    expect(readLeaveStatement("отпуск с 22 по 24 декабря", TODAY)).toMatchObject({
      absenceType: "annual_leave",
      startDate: "2026-12-22",
      endDate: "2026-12-24",
    });
  });

  it("crosses the year through the shared start / end readers", () => {
    expect(readLeaveStatement("Leave request from 22 December to 3 January", TODAY)).toMatchObject({
      startDate: "2026-12-22",
      endDate: "2027-01-03",
    });
  });

  it("keeps a stated start without an end open — the form asks", () => {
    expect(readLeaveStatement("Хочу подать заявление на отпуск с 5 января", TODAY)).toMatchObject({
      absenceType: "annual_leave",
      startDate: "2027-01-05",
      endDate: null,
    });
  });

  it("reads one named day as that day", () => {
    expect(readLeaveStatement("sick leave tomorrow", TODAY)).toEqual({
      absenceType: "sickness",
      startDate: "2026-12-15",
      endDate: "2026-12-15",
      halfDay: false,
    });
    expect(readLeaveStatement("atostogos 2026-12-30", TODAY)).toMatchObject({
      startDate: "2026-12-30",
      endDate: "2026-12-30",
    });
  });

  it("reads half a day as one day", () => {
    expect(readLeaveStatement("half a day of leave on 22 December", TODAY)).toEqual({
      absenceType: "annual_leave",
      startDate: "2026-12-22",
      endDate: "2026-12-22",
      halfDay: true,
    });
  });

  it("reads next week as the coarse window, and the kind before the word leave", () => {
    expect(readLeaveStatement("unpaid leave next week", TODAY)).toEqual({
      absenceType: "unpaid",
      startDate: "2026-12-21",
      endDate: "2026-12-27",
      halfDay: false,
    });
  });

  it("invents no days when none are written", () => {
    expect(readLeaveStatement("Ich möchte Urlaub beantragen", TODAY)).toEqual({
      absenceType: "annual_leave",
      startDate: null,
      endDate: null,
      halfDay: false,
    });
  });

  it("reads Swedish only in a Swedish sentence", () => {
    expect(readLeaveStatement("Jag vill ansöka om semester 22–24 december", TODAY)).toMatchObject({
      absenceType: "annual_leave",
      startDate: "2026-12-22",
      endDate: "2026-12-24",
    });
  });
});

describe("readOwnLeaveRequest — the speaker's own absence, every served language", () => {
  it.each([
    "rytoj sergu",
    "Rytoj sergu, neateisiu",
    "I'm sick tomorrow",
    "I am sick tomorrow, I will not come",
    "ich bin morgen krank",
    "ik ben morgen ziek",
    "jutro jestem chory",
    "завтра болею",
    "Я завтра болен",
    "я завтра хворію",
    "jag är sjuk imorgon",
    "jeg er syg i morgen",
    "jeg er syk i morgen",
    "rīt esmu slims",
    "rīt slimoju",
    "homme olen haige",
  ])("prepares one sick day for %s", (sentence) => {
    expect(classifyIntent(sentence).intent).toBe("unknown");
    expect(readOwnLeaveRequest(sentence, TODAY)).toEqual({
      absenceType: "sickness",
      startDate: "2026-12-15",
      endDate: "2026-12-15",
      halfDay: false,
    });
  });

  it.each(["sergu", "sergu, negaliu dirbti", "я хвора", "olen haige"])(
    "takes %s without inventing a day",
    (sentence) => {
      expect(readOwnLeaveRequest(sentence, TODAY)).toMatchObject({
        absenceType: "sickness",
        startDate: null,
        endDate: null,
      });
    },
  );

  it.each([
    ["jeg vil gerne have ferie 22-24 december", "2026-12-22", "2026-12-24"],
    ["jeg vil ha ferie fra 22 desember", "2026-12-22", null],
    ["jeg vil ha ferie 22 desember til 3 januar", "2026-12-22", "2027-01-03"],
    ["vēlos atvaļinājumu no 22. līdz 24. decembrim", "2026-12-22", "2026-12-24"],
    ["vēlos atvaļinājumu no 22. decembra", "2026-12-22", null],
    ["soovin puhkust 22. detsembrist 3. jaanuarini", "2026-12-22", "2027-01-03"],
    ["soovin puhkust reedel", "2026-12-18", "2026-12-18"],
    ["хочу відпустку з 22 по 24 грудня", "2026-12-22", "2026-12-24"],
    ["хочу відпустку з 22 грудня", "2026-12-22", null],
    ["хочу відпустку у п'ятницю", "2026-12-18", "2026-12-18"],
  ])("reads the days of %s", (sentence, startDate, endDate) => {
    expect(readOwnLeaveRequest(sentence, TODAY)).toMatchObject({
      absenceType: "annual_leave",
      startDate,
      endDate,
    });
  });

  it.each([
    // somebody else
    "Jonas rytoj serga",
    "mano vaikas serga",
    "он завтра болеет",
    "I need a nurse for sick people tomorrow",
    "I am a nurse for sick people",
    // a question
    "kas rytoj serga?",
    "hvor meget ferie har jeg?",
    "скільки у мене відпустки?",
    // the opposite, a condition, a figure of speech
    "nesergu",
    "ich bin nicht krank",
    "I am not sick",
    "sergu diabetu",
    "jestem chora na cukrzycę",
    "I'm sick of this job",
    // not leave
    "soovin koolitust 22 detsember",
    "I want a holiday job from 22 December",
    "I want to start the semester 22 December",
  ])("leaves %s alone", (sentence) => {
    expect(readOwnLeaveRequest(sentence, TODAY)).toBeNull();
  });
});

describe("readOwnLeaveRequest — changing, cancelling or not wanting leave is not a new request", () => {
  const TODAY_ISO = "2026-12-15";
  it.each([
    "I want to cancel my leave tomorrow",
    "I need to change my holiday on Friday",
    "noriu atšaukti atostogas rytoj",
    "noriu pakeisti atostogas gruodžio 22",
    "хочу отменить отпуск завтра",
    "не хочу отпуск завтра",
    "хочу скасувати відпустку завтра",
    "ich möchte meinen Urlaub morgen stornieren",
    "ich brauche morgen keinen Urlaub",
    "ik wil mijn verlof morgen annuleren",
    "chcę anulować urlop jutro",
    "nie chcę urlopu jutro",
    "jag vill avboka min ledighet imorgon",
    "jeg vil aflyse min ferie i morgen",
    "jeg vil avlyse ferien i morgen",
    "gribu atcelt atvaļinājumu rīt",
    "soovin puhkuse homme tühistada",
  ])("%s", (sentence) => {
    expect(readOwnLeaveRequest(sentence, TODAY_ISO)).toBeNull();
  });

  it("a sickness that also cancels a shift is still the sickness", () => {
    expect(readOwnLeaveRequest("I'm sick tomorrow, cancel my shift", TODAY_ISO)?.absenceType).toBe("sickness");
  });

  it.each(["jeg er syk fra i morgen", "jeg er syg fra i morgen"])("%s states no end, so none is filled in", (sentence) => {
    const read = readOwnLeaveRequest(sentence, TODAY_ISO);
    expect(read?.startDate).toBe("2026-12-16");
    expect(read?.endDate).toBeNull();
  });
});

describe("readLeaveStatement — the shared entry: changes and exact days", () => {
  const ON = "2026-12-15"; // a Tuesday
  it.each([
    "noriu atšaukti atostogų prašymą rytoj",
    "I want to cancel my leave request tomorrow",
    "cancel my sick leave request tomorrow",
    "хочу отменить заявление на отпуск",
    "I am sick today, please cancel my sick leave request for tomorrow",
    "sergu šiandien, atšaukite mano atostogų prašymą rytoj",
    "Ich möchte morgen nicht in Urlaub gehen",
    "I want no leave tomorrow",
    "I don't want any leave tomorrow",
    "nenoriu atostogų rytoj",
    "jeg vil ikke ha ferie i morgen",
    "jag vill inte ha semester imorgon",
    "ik wil morgen niet met vakantie",
    "negribu atvaļinājumu rīt",
    "atostogų rytoj nereikia",
    "отпуск завтра не нужен",
    "my leave tomorrow, please cancel it",
  ])("%s never becomes a new card, whatever route it came by", (sentence) => {
    expect(readLeaveStatement(sentence, ON)).toBeNull();
    expect(isExistingLeaveChange(sentence)).toBe(true);
  });

  it.each([
    ["I want leave 22 December to 20 December", "2026-12-22", null],
    ["I want leave 22 December 2027 to 3 January 2028", "2027-12-22", "2028-01-03"],
    ["I want leave 22 December to 3 January 2028", "2027-12-22", "2028-01-03"],
    ["I want leave December 22 to January 3", "2026-12-22", "2027-01-03"],
    ["I want leave 22–24 December 2027", "2027-12-22", "2027-12-24"],
    ["I want leave December 22nd, 2027", "2027-12-22", "2027-12-22"],
    ["noriu atostogų 2027 m. gruodžio 22 d.", "2027-12-22", "2027-12-22"],
    ["noriu atostogų nuo gruodžio 22 d. iki sausio 3 d.", "2026-12-22", "2027-01-03"],
    ["I want leave from 2026-12-22 to 2026-12-24", "2026-12-22", "2026-12-24"],
    ["I want leave from Monday to Friday", "2026-12-21", "2026-12-25"],
    ["noriu atostogų nuo pirmadienio iki penktadienio", "2026-12-21", "2026-12-25"],
    ["ich möchte Urlaub von Montag bis Freitag", "2026-12-21", "2026-12-25"],
    ["chcę urlop od poniedziałku do piątku", "2026-12-21", "2026-12-25"],
    ["хочу отпуск с понедельника по пятницу", "2026-12-21", "2026-12-25"],
    ["I want leave from Monday", "2026-12-21", null],
    ["I want leave from next Monday", "2026-12-21", null],
    ["I want leave from tomorrow until Friday", "2026-12-16", "2026-12-18"],
    ["I want leave from Monday for 3 days", "2026-12-21", "2026-12-23"],
    ["I want leave until Friday", null, "2026-12-18"],
    ["noriu atostogų iki penktadienio", null, "2026-12-18"],
    ["Jeg vil have ferie til fredag", null, "2026-12-18"],
    ["Vēlos atvaļinājumu līdz piektdienai", null, "2026-12-18"],
    ["Soovin puhkust kuni reedeni", null, "2026-12-18"],
    ["Хочу відпустку до п’ятниці", null, "2026-12-18"],
    ["ich möchte Urlaub vom 22. bis zum 24. Dezember", "2026-12-22", "2026-12-24"],
    ["chcę urlop od jutra do piątku", "2026-12-16", "2026-12-18"],
    ["soovin puhkust esmaspäevast reedeni", "2026-12-21", "2026-12-25"],
    ["I want leave from 25 December until tomorrow", "2026-12-25", null],
    ["I want leave 22 December to 20 December 2026", "2026-12-22", null],
    ["I don't want to work tomorrow, I need leave on Friday", "2026-12-18", "2026-12-18"],
    ["ich kann morgen nicht arbeiten, ich brauche Urlaub am Freitag", "2026-12-18", "2026-12-18"],
    ["Noriu atostogų rytoj, viešbučio nereikia", "2026-12-16", "2026-12-16"],
    ["Noriu atostogų rytoj, nereikia priemokos", "2026-12-16", "2026-12-16"],
    ["хочу отпуск завтра, гостиница не нужна", "2026-12-16", "2026-12-16"],
    ["chcę urlop jutro, nie potrzebuję hotelu", "2026-12-16", "2026-12-16"],
    ["jag vill ha semester imorgon, vill inte ha hotell", "2026-12-16", "2026-12-16"],
    ["vēlos atvaļinājumu rīt, viesnīcu nevajag", "2026-12-16", "2026-12-16"],
    ["soovin puhkust homme, hotelli ei soovi", "2026-12-16", "2026-12-16"],
    ["I want leave tomorrow, cancel my shift", "2026-12-16", "2026-12-16"],
    ["I want leave 22 December to 20 December 2027", "2027-12-22", null],
    ["I want leave 1 March to 20 December 2027", "2027-03-01", "2027-12-20"],
    ["I want leave on Friday, December 25", "2026-12-25", "2026-12-25"],
    ["I work tomorrow, I want leave on Friday, December 25, 2026", "2026-12-25", "2026-12-25"],
    ["I want leave on Friday, December 25, 2026", "2026-12-25", "2026-12-25"],
    ["I want leave on Thursday, December 25, 2026", null, null],
    ["I want leave on Thursday, December 25", null, null],
    ["I want leave on 25 December (Thursday)", null, null],
    ["noriu atostogų ketvirtadienį, gruodžio 25 d.", null, null],
    ["I want leave from Monday, 21 December to Friday, 24 December", "2026-12-21", null],
    ["I want leave from 22 December to Monday, 3 January 2028", "2027-12-22", "2028-01-03"],
    ["I want leave from 22 December to Friday, 3 January 2028", "2027-12-22", null],
    ["I want leave tomorrow, Wednesday", "2026-12-16", "2026-12-16"],
    ["I want leave on 25 December (Friday)", "2026-12-25", "2026-12-25"],
    ["I want leave from Monday, 21 December to Wednesday, 23 December", "2026-12-21", "2026-12-23"],
    ["jeg vil have ferie fredag den 25. december", "2026-12-25", "2026-12-25"],
    ["I want leave this Friday", "2026-12-18", "2026-12-18"],
    ["I want leave 1 March to 2027-02-31", "2027-03-01", null],
    ["noriu atostogų nuo sausio", "2027-01-01", null],
    ["I want leave on Friday", "2026-12-18", "2026-12-18"],
  ])("%s → %s … %s", (sentence, startDate, endDate) => {
    expect(readOwnLeaveRequest(sentence, ON)).toMatchObject({ startDate, endDate });
  });

  it.each([
    ["I'm sick since Monday", "2026-12-14", null],
    ["sergu nuo pirmadienio", "2026-12-14", null],
    ["sergu nuo pirmadienio iki penktadienio", "2026-12-14", "2026-12-18"],
    ["sergu nuo gruodžio 12", "2026-12-12", null],
    ["ich bin seit Montag krank", "2026-12-14", null],
    ["ik ben sinds maandag ziek", "2026-12-14", null],
    ["ich bin ab morgen krank", "2026-12-16", null],
    ["slimoju kopš pirmdienas", "2026-12-14", null],
    ["I'm sick from next Monday", "2026-12-21", null],
    ["I'm sick on Friday", "2026-12-18", "2026-12-18"],
  ])("a sickness already running: %s → %s … %s", (sentence, startDate, endDate) => {
    expect(readOwnLeaveRequest(sentence, ON)).toMatchObject({ absenceType: "sickness", startDate, endDate });
  });

  it("this week is the week, and the speaker's leave", () => {
    const read = readOwnLeaveRequest("I would like leave this week", ON);
    expect(read?.absenceType).toBe("annual_leave");
    expect(read?.startDate).toBe("2026-12-15");
    expect(read?.endDate).toBe("2026-12-20");
  });

  it.each(["I want leave on 2027-02-31", "I want leave from 2027-02-31", "I want leave from 30 February"])(
    "%s names no real day, so none is filled in",
    (sentence) => {
      expect(readLeaveStatement(sentence, ON)).toMatchObject({ startDate: null, endDate: null });
    },
  );

  it.each(["I need to leave the office tomorrow", "I want to leave early tomorrow", "I need the unpaid invoice tomorrow"])(
    "%s is not leave",
    (sentence) => expect(readOwnLeaveRequest(sentence, ON)).toBeNull(),
  );
});

describe("readAbsenceKind", () => {
  it("names the kind, sickness and unpaid before annual leave", () => {
    expect(readAbsenceKind("sergu, reikia nedarbingumo")).toBe("sickness");
    expect(readAbsenceKind("zwolnienie lekarskie")).toBe("sickness");
    expect(readAbsenceKind("nemokamos atostogos")).toBe("unpaid");
    expect(readAbsenceKind("Schulung nächste Woche, Urlaub")).toBe("training");
    expect(readAbsenceKind("verlof aanvragen")).toBe("annual_leave");
    expect(readAbsenceKind("of course I will send it")).toBeNull();
  });
});

describe("leaveMonthOf", () => {
  it("reads the shared months and the ones only this card needs", () => {
    expect(leaveMonthOf("gruodzio")).toBe(12);
    expect(leaveMonthOf("desember")).toBe(12);
    expect(leaveMonthOf("decembri")).toBe(12);
    expect(leaveMonthOf("грудня")).toBe(12);
    expect(leaveMonthOf("vasaros")).toBeNull();
  });
});

describe("days, overlap and read-back", () => {
  it("counts inclusive calendar days, 0 for no range", () => {
    expect(leaveCalendarDays("2026-12-22", "2026-12-24")).toBe(3);
    expect(leaveCalendarDays("2026-12-31", "2027-01-01")).toBe(2);
    expect(leaveCalendarDays("2026-12-24", "2026-12-22")).toBe(0);
    expect(leaveCalendarDays(null, "2026-12-22")).toBe(0);
  });

  it("names only live requests that share a day", () => {
    const rows = [
      { startDate: "2026-12-20", endDate: "2026-12-22", status: "approved" as const },
      { startDate: "2026-12-24", endDate: "2026-12-24", status: "cancelled" as const },
      { startDate: "2026-12-28", endDate: "2026-12-29", status: "requested" as const },
    ];
    expect(overlappingLeave(rows, "2026-12-22", "2026-12-24")).toEqual([rows[0]]);
    expect(overlappingLeave(rows, null, "2026-12-24")).toEqual([]);
  });

  it("says sent only for the exact stored request", () => {
    const sent = { absenceType: "annual_leave" as const, startDate: "2026-12-22", endDate: "2026-12-24" };
    expect(isSentLeave({ ...sent, status: "requested" }, sent)).toBe(true);
    expect(isSentLeave({ ...sent, status: "approved" }, sent)).toBe(false);
    expect(isSentLeave({ ...sent, endDate: "2026-12-23", status: "requested" }, sent)).toBe(false);
  });
});

describe("a decision on someone else's leave is not a new request", () => {
  const ON = "2026-12-20";
  it.each([
    "Patvirtink Jono atostogas",
    "Approve Anna's leave",
    "Отклони отпуск Ивана",
    "Genehmige den Urlaub von Jan",
    "Zatwierdź urlop Jana",
    "Godkänn Johans semester",
  ])("%s never opens a new leave card", (sentence) => {
    expect(readLeaveStatement(sentence, ON)).toBeNull();
    expect(isExistingLeaveChange(sentence)).toBe(true);
  });

  it.each([
    ["approve my leave next week", "2026-12-21", "2026-12-27"],
    ["Prašau patvirtinti atostogas gruodžio 22-24", "2026-12-22", "2026-12-24"],
  ])("%s is still the speaker's own new request", (sentence, start, end) => {
    const read = readLeaveStatement(sentence, ON);
    expect(read?.startDate).toBe(start);
    expect(read?.endDate).toBe(end);
  });
});

describe("readLeaveChangeDays — the days a cancellation names", () => {
  const ON = "2026-12-20"; // a Sunday
  it.each([
    ["atšauk mano atostogas gruodžio 22", "2026-12-22", "2026-12-22"],
    ["atšauk mano atostogas gruodžio 22-24", "2026-12-22", "2026-12-24"],
    ["cancel my leave on Friday", "2026-12-25", "2026-12-25"],
  ])("%s", (sentence, start, end) => {
    expect(readLeaveChangeDays(sentence, ON)).toEqual({ startDate: start, endDate: end });
  });

  it("names no day when the sentence names none", () => {
    expect(readLeaveChangeDays("cancel my leave", ON)).toEqual({ startDate: null, endDate: null });
  });
});
