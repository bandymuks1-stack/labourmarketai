import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  overview: vi.fn(),
  schedules: vi.fn(),
  save: vi.fn(),
  active: "org-b",
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async () => (key: string, values?: { date?: string; zone?: string; period?: string }) =>
    values?.period ? `${key}(${values.period})` : values ? `${key}(${values.date}|${values.zone})` : key,
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ activeWorkspaceId: m.active }),
}));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: async () => ({ timeZone: "Europe/Vilnius" }) }));
vi.mock("@/lib/timesheets/timesheets", () => ({ getTimesheetsOverview: m.overview }));
vi.mock("@/lib/timesheets/timesheet-schedules", () => ({ getTimesheetSchedules: m.schedules }));
vi.mock("@/lib/timesheets/timesheet-schedule-core", () => ({ saveTimesheetSchedule: m.save }));

import { HoursReportScheduleAction } from "@/components/app/conversation/hours-report-schedule-action";
import { loadHoursReportChatAction, saveHoursReportFromChatAction } from "./hours-report-chat";
import { readHoursReportSchedule } from "./hours-report-statement";
import { classifyIntent } from "./intent-router";
import { readPublicEntry } from "@/lib/marketing/public-entry";

const ORGS = [
  { organizationId: "org-a", name: "A", canGovern: false },
  { organizationId: "org-b", name: "B", canGovern: false },
];
const TEMPLATE_B = { id: "t-b", organization_id: "org-b", name: "Approvers B" };

beforeEach(() => {
  vi.clearAllMocks();
  m.active = "org-b";
  m.overview.mockResolvedValue({ status: "ok", error: null, orgOptions: ORGS, orgOptionsComplete: true });
  m.schedules.mockResolvedValue({ available: true, schedules: [], templates: [TEMPLATE_B] });
  m.save.mockResolvedValue("saved");
});

describe("which sentences open the schedule card", () => {
  it.each([
    "Kas penktadieni siusk mano darbo valandas",
    "Automatiškai pateik mano darbo ataskaitą kas savaitę",
    "Send my timesheet every week",
    "Submit my hours automatically every month",
    "Отправляй мой табель каждый понедельник",
    "Schick meinen Stundenzettel jeden Freitag um 17 Uhr",
    "Elke vrijdag mijn uren versturen",
    "Wysyłaj moje godziny co tydzień",
    "Varje fredag, skicka in mina timmar",
    "Stop sending my hours report every Friday",
    "Can you send my hours report every Friday?",
    "Labas, prašau kas savaitę siųsk mano valandų ataskaitą",
    "Kun je elke vrijdag mijn urenstaat versturen?",
    "Dien elke vrijdag mijn uren in",
    "Każdego tygodnia wysyłaj moje godziny, dziękuję",
  ])("%s", (sentence) => {
    expect(classifyIntent(sentence).intent).toBe("hours-report-schedule");
  });

  it.each([
    // A reminder has no engine and keeps its honest answer.
    "Primink man kiekvieną penktadienį pateikti valandų ataskaitą",
    "Remind me every Friday to send my hours report",
    // Somebody else's hours are not the speaker's own report.
    "Kiekvieną penktadienį siųsk man darbuotojų valandas",
    "Send me the workers' hours every Friday",
    // Recorded work, a look and an import are not a schedule.
    "Kiekvieną dieną dirbu po 8 valandas",
    "Šiandien dirbau 8 valandas",
    "Parodyk mano tabelį",
    "Įkelk tabelį",
    "Paruošk ataskaitą",
    "How do I send my hours every Friday?",
  ])("not: %s", (sentence) => {
    expect(classifyIntent(sentence).intent).not.toBe("hours-report-schedule");
  });

  // The route each sentence had before this intent existed, and keeps.
  it.each([
    ["need-workers", "Need 3 welders, 40 hours a week, weekly pay, send CV"],
    ["need-workers", "Need 2 forklift drivers for warehouse, 8 hours daily, send offers"],
    ["need-workers", "Reikia dviejų elektrikų, 160 valandų, atlyginimas kas mėnesį, siųskite pasiūlymus"],
    ["need-workers", "Suche 2 Schweißer, 40 Stunden, wöchentliche Zahlung, bitte Angebote senden"],
    ["need-workers", "Looking for an automation engineer, 40 hours, send CV"],
    ["log-work", "I worked 8 hours every day this week, please submit"],
    ["log-work", "Šią savaitę kasdien dirbau 8 valandas, pateik"],
    ["log-work", "Every day I pack and send parcels, 8 hours"],
    ["log-work", "Codziennie wysyłam paczki, 8 godziny"],
    ["log-work", "Every day I worked 8 hours, submit my hours"],
    ["offers", "Siųsk man darbo pasiūlymus kas savaitę, 40 valandų"],
    ["unknown", "Every Friday send John's hours"],
    ["unknown", "Kas penktadienį siųsk Jono valandas"],
    ["figures", "Every Friday send the company hours report"],
    ["figures", "Every Friday send my company's hours report"],
    ["figures", "Kas savaitę siųsk projekto Alfa darbo ataskaitą"],
    ["unknown", "Every month send the client an invoice for my hours"],
    ["cv-choose", "Send my CV and my hours every week"],
    // One document, a habit told, a question, a report sent to oneself.
    ["timesheets", "Send my weekly timesheet"],
    ["timesheets", "Cancel my timesheet"],
    ["unknown", "I send my hours every Friday"],
    ["figures", "Do you send my hours report every Friday?"],
    ["figures", "Every week send me my hours report"],
    ["figures", "Every Friday send my hours report to my manager"],
    // The request is only a part of the message: the rest is another intent's.
    ["add-task", "Add a task: every Friday submit my timesheet"],
    ["add-task", "Create a task to submit my timesheet every Friday"],
    ["add-task", "Sukurk užduotį kas penktadienį pateikti mano žiniaraštį"],
    ["add-task", "Neue Aufgabe: jeden Freitag meinen Stundenzettel einreichen"],
    ["add-task", "Добавь задачу: каждую пятницу отправить мой табель"],
    ["add-task", "Dodaj zadanie: co piątek wysłać moją ewidencję godzin"],
    ["log-work", "Log my hours: every day this week 8 to 17, submit my hours"],
    ["log-work", "Every day this week I was on site from 8 to 5, submit my hours"],
    ["log-work", "Įrašyk: kasdien nuo 8 iki 17 mūrijau, pateik mano valandas"],
    ["log-work", "Каждый день с 8 до 17 клал плитку, отправь мои часы"],
    ["log-work", "Codziennie od 8 do 17 kładłem płytki, wyślij moje godziny"],
    ["log-work", "Jeden Tag von 8 bis 17 Uhr Fliesen gelegt, schick meine Stunden"],
    ["correct-work", "Correct my hours every day this week to 8-17 and submit my timesheet"],
    ["correct-work", "Pataisyk mano valandas kiekvieną dieną į 8-17 ir pateik mano žiniaraštį"],
    ["open-conversation", "Message Petras: every Friday send my hours"],
    ["open-conversation", "Parašyk Petrui: kas penktadienį siųsk mano valandas"],
    ["hours-import", "Import my timesheet every week and submit my hours"],
    ["find-work", "Find a job and send my hours every week"],
    ["unknown", "Diese Woche jeden Tag 8 bis 17 Uhr, bitte meine Stunden einreichen"],
    ["log-work", "Jeden Tag von 7 bis 16 Uhr auf der Baustelle, bitte meine Stunden senden"],
    ["figures", "Every Friday send my hours report, I start at 7:00"],
    ["figures", "Every Friday at 8 send my hours report for the evening shift"],
    ["unknown", "Every Friday at 9 submit my hours, I work the afternoon shift"],
    ["log-work", "Kas penktadienį 9 val. siųsk mano valandas, dirbu vakarais"],
    ["timesheets", "Каждую пятницу в 9 отправляй мой табель, я работаю вечером"],
    ["figures", "I no longer want to do it by hand, send my hours report every Friday"],
    ["log-work", "Nebenoriu pats pildyti, kas penktadienį siųsk mano valandų ataskaitą"],
    ["figures", "Stop the weekly email, send my hours report every Friday instead"],
    ["timesheets", "Every month on the 15th send my timesheet"],
    ["figures", "Monthly on the 5th send my hours report"],
    ["figures", "Kiekvieno mėnesio 15 dieną siųsk mano valandų ataskaitą"],
    ["figures", "Every Friday send my hours report until I stop"],
    // A repetition the schedule cannot keep, a question, one report, a "not yet".
    ["figures", "Kas dvi savaites penktadieniais siųsk mano valandų ataskaitą"],
    ["figures", "Every Monday and Friday send my hours report"],
    ["figures", "Every weekday send my hours report"],
    ["figures", "Send my hours report on the last Friday of every month"],
    ["figures", "Every Friday at 8:00 or 17:00 send my hours report"],
    ["timesheets", "Jeden Freitag um halb 9 Uhr schick meinen Stundenzettel"],
    ["figures", "Don't forget to send my hours report every Friday"],
    ["figures", "Send my hours report every Friday?"],
    ["unknown", "Submit my hours every day this week"],
    ["unknown", "Send my hours on Friday"],
    ["figures", "Stop sending my hours report on Friday"],
    ["timesheets", "Don't send my timesheet"],
    // The hours worked beside a request to send them: not a time of sending.
    ["log-work", "Elke dag 8 uur, verstuur mijn uren"],
    ["log-work", "Elke dag 8 uur, dien mijn uren in"],
    ["log-work", "Verstuur mijn uren, elke dag 8 uur"],
    ["log-work", "Verstuur mijn uren, elke week 40 uur"],
    ["log-work", "Elke dag 4 uur 's avonds, verstuur mijn uren"],
    ["log-work", "Каждый день 8 часов, отправь мои часы"],
    ["log-work", "Отправь мои часы, каждый день 8 часов"],
    ["log-work", "Отправь мои часы, каждую неделю 40 часов"],
    ["log-work", "Каждый день 8:30 часов, отправь мои часы"],
    ["timesheets", "Каждый день 10 часов, отправь мой табель"],
    ["unknown", "Каждую неделю 3 дня, отправь мои часы"],
    ["log-work", "Kasdien 8 val., pateik mano valandas"],
    ["log-work", "Kiekvieną dieną 8 val. Pateik mano valandas"],
    ["log-work", "Pateik mano valandas, kas savaitę 40 val."],
    ["log-work", "Pateik mano valandas, kas savaitę 20 val."],
    ["timesheets", "Pateik mano žiniaraštį, kasdien 8 val."],
    ["log-work", "Kasdien 8.30 val., pateik mano valandas"],
    ["log-work", "Kas penktadienį 8 val., pateik mano valandas"],
    ["log-work", "Kas penktadienį 17 val. siųsk mano valandas"],
    ["timesheets", "Penktadieniais 8 val., pateik mano žiniaraštį"],
    ["figures", "Kiekvieną penktadienį 40 val. siųsk mano valandų ataskaitą"],
    ["log-work", "Kasdien 8 val. vakare, pateik mano valandas"],
    ["log-work", "Kas savaitę 21 valandą, pateik mano valandas"],
    ["log-work", "Every day 8 hours, submit my hours"],
    ["log-work", "Submit my hours, every week 40 hours"],
    ["unknown", "Every week 40:00, submit my hours"],
    ["unknown", "Every day 8 in the evening, submit my hours"],
    ["log-work", "Jeden Tag 8 Stunden, schick meine Stunden"],
    ["log-work", "Schick meine Stunden, jede Woche 40 Stunden"],
    ["log-work", "Codziennie 8 godzin, wyślij moje godziny"],
    ["log-work", "Wyślij moje godziny, co tydzień 40 godzin"],
    ["unknown", "Codziennie 8 rano, wyślij moje godziny"],
    ["log-work", "Varje dag 8 timmar, skicka mina timmar"],
    ["log-work", "Skicka mina timmar, varje vecka 40 timmar"],
    // By a day of the month: the schedule keeps no such day.
    ["timesheets", "Каждый месяц к 10 отправляй мой табель"],
    ["timesheets", "Каждый месяц к 15 отправляй мой табель"],
    ["timesheets", "Каждый месяц до 10 числа отправляй мой табель"],
    ["timesheets", "Kas mėnesį iki 10 siųsk mano tabelį"],
    ["timesheets", "Kas mėnesį iki 10 dienos siųsk mano tabelį"],
    ["timesheets", "Every month by the 10th send my timesheet"],
    ["timesheets", "Verstuur elke maand voor de 10e mijn urenstaat"],
    ["timesheets", "Schick jeden Monat bis zum 10. meinen Stundenzettel"],
    ["work-hours", "Co miesiąc do 10 wysyłaj moją ewidencję godzin"],
    ["timesheets", "Skicka min tidrapport varje månad senast den 10"],
    // The timesheet is also where time is recorded: stopping it is not "stop sending".
    ["work-hours", "Stop mijn urenregistratie"],
    ["work-hours", "Pauzeer mijn urenregistratie"],
    ["work-hours", "Wstrzymaj moją ewidencję godzin"],
    ["work-hours", "Zatrzymaj moją ewidencję godzin codziennie o 17:00"],
    ["player-card", "Zatrzymaj moją kartę pracy"],
    ["timesheets", "Pause my timesheet"],
    ["unknown", "Stop my hours log"],
    ["timesheets", "Sustabdyk mano žiniaraštį"],
    ["timesheets", "Останови мой табель"],
    ["timesheets", "Stoppe meinen Stundenzettel"],
    ["timesheets", "Stoppa min tidrapport"],
  ])("%s keeps: %s", (intent, sentence) => {
    expect(classifyIntent(sentence).intent).toBe(intent);
  });

  it.each([
    "Need 2 forklift drivers for warehouse, 8 hours daily, send offers",
    "Reikia dviejų elektrikų, 160 valandų, atlyginimas kas mėnesį, siųskite pasiūlymus",
  ])("the public landing still reads an employer: %s", (sentence) => {
    expect(readPublicEntry(sentence)).toMatchObject({ family: "hire" });
  });

  it("a long paste is read in linear time", () => {
    const started = performance.now();
    classifyIntent("send my hours, then stop until ".repeat(300));
    classifyIntent("every friday send my work ".repeat(300));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("what the sentence says about the schedule", () => {
  it.each([
    ["Kiekvieną penktadienį 17:00 siųsk mano valandų ataskaitą", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Every Monday at 8:30 send my hours report", { frequency: "weekly", weekday: 1, localTime: "08:30" }],
    ["Send my hours daily at 6 pm", { frequency: "daily", weekday: null, localTime: "18:00" }],
    ["Каждый месяц отправляй мой табель", { frequency: "monthly", weekday: null, localTime: null }],
    ["Skicka min tidrapport varje fredag", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Automatiškai siųsk mano valandas", { frequency: null, weekday: null, localTime: null }],
    // The part of the day decides the hour.
    ["Каждую пятницу в 5 вечера отправляй мой табель", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Каждую пятницу в 8 утра отправляй мой табель", { frequency: "weekly", weekday: 5, localTime: "08:00" }],
    ["Every Friday afternoon at 5 send my hours report", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Every Friday at 5 p.m. send my hours report", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Kiekvieną penktadienį 6 vakaro siųsk mano valandų ataskaitą", { frequency: "weekly", weekday: 5, localTime: "18:00" }],
    ["Schick jeden Freitag um 6 Uhr abends meinen Stundenzettel", { frequency: "weekly", weekday: 5, localTime: "18:00" }],
    ["Stuur elke vrijdag om 5 uur 's middags mijn urenstaat", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Co piątek o 6 wieczorem wysyłaj moje godziny", { frequency: "weekly", weekday: 5, localTime: "18:00" }],
    ["Varje fredag klockan 6 på kvällen skicka min tidrapport", { frequency: "weekly", weekday: 5, localTime: "18:00" }],
    // Morning or evening was not said, or two different things were.
    ["Every Friday at 5 send my hours report", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Every Friday at 8 send my hours report at 17:00", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Every Monday submit my hours every Friday", { frequency: null, weekday: null, localTime: null }],
    ["Kiekvieną trečiadienį 8:30 siųsk mano valandų ataskaitą", { frequency: "weekly", weekday: 3, localTime: "08:30" }],
    // A time only as the language plainly says one.
    ["Kiekvieną penktadienį 17 val. siųsk mano valandų ataskaitą", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Kas penktadienį 17 val. siųsk mano darbo valandų ataskaitą", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Penktadieniais 17 val. siųsk mano žiniaraštį", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Kas penktadienį siųsk mano valandų ataskaitą 17 val.", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Kiekvieną penktadienį 8 val. vakaro siųsk mano valandų ataskaitą", { frequency: "weekly", weekday: 5, localTime: "20:00" }],
    ["Kiekvieną penktadienį 17:00 val. siųsk mano valandų ataskaitą", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Kiekvieną penktadienį 8 val. vakaro siųsk mano tabelį", { frequency: "weekly", weekday: 5, localTime: "20:00" }],
    ["Каждую пятницу в 17 часов отправляй мой табель", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Elke vrijdag om 17 uur mijn uren versturen", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Jeden Freitag 17 Uhr meinen Stundenzettel schicken", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Co piątek o godz. 17 wysyłaj moją ewidencję godzin", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Varje fredag 17:00 skicka min tidrapport", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    // Only English says "am" and "pm".
    ["Jeden Freitag um 8 am Abend schick meinen Stundenzettel", { frequency: "weekly", weekday: 5, localTime: "20:00" }],
    ["Jeden Freitag um 5 am Nachmittag schick meine Stunden", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Every Friday at 12 pm send my hours report", { frequency: "weekly", weekday: 5, localTime: "12:00" }],
    ["Every Friday evening at 8 am send my hours report", { frequency: "weekly", weekday: 5, localTime: null }],
    // Twelve in the evening or at night is midnight, which belongs to two days.
    ["Kas penktadienį 12 vakaro siųsk mano tabelį", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Every Friday at 12 in the evening send my hours report", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Каждую пятницу в 12 вечера отправляй мой табель", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Каждую пятницу в 12 ночи отправляй мой табель", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Каждую пятницу в 12 дня отправляй мой табель", { frequency: "weekly", weekday: 5, localTime: "12:00" }],
    ["Stuur elke vrijdag om 12 uur 's avonds mijn urenstaat", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Stuur elke vrijdag om 12 uur 's nachts mijn urenstaat", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Schick jeden Freitag um 12 Uhr abends meinen Stundenzettel", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Schick jeden Freitag um 12 Uhr nachts meinen Stundenzettel", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Co piątek o 12 wieczorem wysyłaj moją ewidencję godzin", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Co piątek o 12 w nocy wysyłaj moją ewidencję godzin", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Co piątek o 12 po południu wysyłaj moją ewidencję godzin", { frequency: "weekly", weekday: 5, localTime: "12:00" }],
    ["Varje fredag klockan 12 på kvällen skicka min tidrapport", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Varje fredag klockan 12 på natten skicka min tidrapport", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Каждую неделю в пятницу в 17:00 отправляй мои часы", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
  ])("%s", (sentence, expected) => {
    expect(classifyIntent(sentence).intent).toBe("hours-report-schedule");
    expect(readHoursReportSchedule(sentence)).toEqual({ stop: false, ...expected });
  });

  it.each([
    "Nustok kas penktadienį siųsti mano valandų ataskaitą",
    "Don't send my hours report every Friday",
    "Не отправляй мой табель каждую пятницу",
    "Sluta skicka min tidrapport varje fredag",
    // Without a repetition.
    "Stop sending my hours report",
    "Turn off my hours report",
    "Nustok siųsti mano valandų ataskaitą",
    "Sustabdyk mano valandų ataskaitos siuntimą",
    "Nebesiųsk mano valandų ataskaitos",
    "Перестань отправлять мой табель",
    "Stop de verzending van mijn urenstaat",
    "Stop the sending of my timesheet",
    "Stäng av utskicket av min tidrapport",
    "Schick meinen Stundenzettel nicht mehr",
    "Przestań wysyłać moją ewidencję czasu pracy",
    // Said another way.
    "Perstok kas savaitę siųsti mano ataskaitą",
    "Nebenoriu, kad kas savaitę būtų siunčiama mano valandų ataskaita",
    "I no longer want to send my hours every week",
    "Hör auf, meinen Stundenzettel zu schicken",
  ])("a request to switch it off is never read as a new schedule: %s", (sentence) => {
    expect(classifyIntent(sentence).intent).toBe("hours-report-schedule");
    expect(readHoursReportSchedule(sentence).stop).toBe(true);
  });

  it("a message outside the shapes fills nothing in, whoever routed it here", () => {
    expect(readHoursReportSchedule("Every Friday send my hours report, I start at 7:00")).toEqual({
      stop: false, frequency: null, weekday: null, localTime: null,
    });
  });
});

describe("the card's read", () => {
  it("opens on the active organization with its own published templates only", async () => {
    const ctx = await loadHoursReportChatAction();
    expect(ctx).toMatchObject({ kind: "ok", defaultOrganizationId: "org-b", timeZone: "Europe/Vilnius" });
    if (ctx.kind !== "ok") return;
    expect(ctx.organizations.map((o) => o.templates.map((t) => t.id))).toEqual([[], ["t-b"]]);
    expect(ctx.weekdays[4]).toBe("Friday");
    expect(m.overview).toHaveBeenCalledWith({ syncDecisions: false });
  });

  it("says that no approval template is published instead of offering a card", async () => {
    m.schedules.mockResolvedValue({ available: true, schedules: [], templates: [] });
    expect(await loadHoursReportChatAction()).toEqual({ kind: "text", text: "noTemplateNote" });
    m.overview.mockResolvedValue({ status: "ok", error: null, orgOptions: ORGS, orgOptionsComplete: false });
    expect(await loadHoursReportChatAction()).toEqual({ kind: "text", text: "readError" });
  });

  it("only says there are no organizations after a complete membership read", async () => {
    for (const complete of [false, true]) {
      m.overview.mockResolvedValue({ status: "ok", error: null, orgOptions: [], orgOptionsComplete: complete });
      expect(await loadHoursReportChatAction()).toEqual({ kind: "text", text: complete ? "mine.noOrganizations" : "readError" });
    }
    expect(m.schedules).not.toHaveBeenCalled();
  });

  it("a failed read is said as one, never as a missing template or organization", async () => {
    m.schedules.mockResolvedValue({ available: false, schedules: [], templates: [] });
    expect(await loadHoursReportChatAction()).toEqual({ kind: "text", text: "readError" });
    m.overview.mockResolvedValue({ status: "ok", error: "x", orgOptions: [] });
    expect(await loadHoursReportChatAction()).toEqual({ kind: "text", text: "readError" });
  });
});

describe("the card", () => {
  async function card(sentence: string) {
    const context = await loadHoursReportChatAction();
    if (context.kind !== "ok") throw new Error("no card");
    return renderToStaticMarkup(
      createElement(HoursReportScheduleAction, { draft: readHoursReportSchedule(sentence), context }),
    );
  }

  it("shows what the sentence said, who receives it and what it consents to, before the save", async () => {
    const html = await card("Every Friday at 17:00 send my hours report");
    expect(html).toContain('<option value="5" selected="">Friday</option>');
    expect(html).toContain('value="17:00"');
    expect(html).toContain('<option value="t-b" selected="">Approvers B</option>');
    expect(html).toContain("schedule.consent");
    expect(html).toContain('data-testid="conversation-hours-report-save"');
    expect(m.save).not.toHaveBeenCalled();
  });

  it.each([true, false])("asks before replacing unavailable recipients (enabled: %s)", async (enabled) => {
    m.schedules.mockResolvedValue({
      available: true, templates: [TEMPLATE_B],
      schedules: [{ organization_id: "org-b", definition_id: "unavailable", enabled,
        frequency: "weekly", weekday: 5, local_time: "17:00:00", time_zone: "Europe/Riga" }],
    });
    const html = await card("Every Friday at 17:00 send my hours report");
    expect(html).toContain('<option value="" selected="">schedule.selectTemplate</option>');
    expect(html).toContain('<option value="t-b">Approvers B</option>');
    expect(html.match(/<button[^>]*conversation-hours-report-save[^>]*>/)?.[0]).toContain('disabled=""');
    expect(m.save).not.toHaveBeenCalled();
  });

  it("keeps the saved recipients even when another option appears first", async () => {
    m.schedules.mockResolvedValue({
      available: true, templates: [{ ...TEMPLATE_B, id: "first", name: "Other" }, TEMPLATE_B],
      schedules: [{ organization_id: "org-b", definition_id: "t-b", enabled: false, time_zone: "Europe/Riga" }],
    });
    const html = await card("Every Friday at 17:00 send my hours report");
    expect(html).toContain('<option value="t-b" selected="">Approvers B</option>');
    expect(html).not.toContain("schedule.selectTemplate");
  });

  it("shows which days the saved schedule covers without changing the new request", async () => {
    m.schedules.mockResolvedValue({
      available: true, templates: [TEMPLATE_B],
      schedules: [{ organization_id: "org-b", definition_id: "t-b", enabled: true, frequency: "daily",
        weekday: 3, local_time: "00:15:00", time_zone: "Europe/Riga", next_run_at: "2026-11-30T22:15:00Z" }],
    });
    const html = await card("Every Friday send my hours report");
    expect(html).toMatch(/hours-report-active"[^>]*>[^<]*rules\.coverage/);
    expect(m.save).not.toHaveBeenCalled();
  });

  it("never fills in a time or frequency that was not said, saved or not", async () => {
    m.schedules.mockResolvedValue({
      available: true, templates: [TEMPLATE_B],
      schedules: [{
        organization_id: "org-b", definition_id: "t-b", enabled: true, frequency: "monthly",
        weekday: 3, local_time: "09:00:00", time_zone: "Europe/Riga",
      }],
    });
    const button = (html: string) => html.match(/<button[^>]*conversation-hours-report-save[^>]*>/)?.[0] ?? "";

    const unsaid = await card("Automatically send my hours report");
    expect(unsaid).toContain('<option value="" selected="">—</option>');
    expect(unsaid).not.toMatch(/value="(?:monthly|weekly|09:00)" selected|value="09:00"/);
    expect(unsaid).toContain('value="Europe/Riga"');
    expect(button(unsaid)).toContain('disabled=""');
    // The schedule that is on, which the save would replace.
    expect(unsaid).toMatch(/hours-report-active"[^>]*>schedule\.enabled: schedule\.monthly · 09:00</);

    // The day is still open: "every week" names none.
    const weekly = await card("Every week at 17:00 send my hours report");
    expect(weekly).toContain('<option value="0" selected="">—</option>');
    expect(button(weekly)).toContain('disabled=""');
    expect(button(await card("Every Friday at 17:00 send my hours report"))).not.toContain('disabled=""');
  });

  it("a schedule that is off is not shown as one that is on", async () => {
    m.schedules.mockResolvedValue({
      available: true, templates: [TEMPLATE_B],
      schedules: [{
        organization_id: "org-b", definition_id: "t-b", enabled: false, frequency: "weekly",
        weekday: 5, local_time: "17:00:00", time_zone: "Europe/Riga",
      }],
    });
    expect(await card("Every month send my hours report")).not.toContain("hours-report-active");
  });

  it("the active organization without a published template: says so, and offers no save", async () => {
    m.active = "org-a";
    const html = await card("Every Friday send my hours report");
    expect(html).toContain("noTemplateNote");
    expect(html).not.toContain("conversation-hours-report-save");
  });
});

describe("the card's save", () => {
  const input = {
    organizationId: "org-b", definitionId: "t-b", frequency: "weekly",
    localTime: "17:00", timeZone: "Europe/Vilnius", weekday: 5,
  };

  it("goes through the one schedule write and reports the stored next run", async () => {
    m.schedules.mockResolvedValue({
      available: true, templates: [],
      schedules: [{ organization_id: "org-b", enabled: true, frequency: "weekly", next_run_at: "2026-12-25T15:00:00Z", time_zone: "Europe/Vilnius" }],
    });
    const res = await saveHoursReportFromChatAction(input);
    expect(m.save).toHaveBeenCalledWith({ ...input, enabled: true });
    expect(m.save).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    expect(res.text.replace(/\s+/gu, " ")).toBe(
      "notice.schedule_saved schedule.next(25 Dec 2026, 17:00|Europe/Vilnius) rules.coverage(18/12/2026 – 24/12/2026)",
    );
  });

  it("does not infer dates from the request or another organization's schedule", async () => {
    m.schedules.mockResolvedValue({
      available: true, templates: [],
      schedules: [{ organization_id: "org-a", enabled: true, frequency: "daily", next_run_at: "2026-12-25T15:00:00Z", time_zone: "UTC" }],
    });
    expect(await saveHoursReportFromChatAction(input)).toEqual({ ok: true, text: "notice.schedule_saved" });
  });

  it("stays saved when the stored schedule cannot be read back", async () => {
    m.schedules.mockRejectedValue(new Error("connection lost"));
    expect(await saveHoursReportFromChatAction(input)).toEqual({ ok: true, text: "notice.schedule_saved" });
  });

  it("the card's words for a lost answer do not claim that nothing was saved", async () => {
    const ctx = await loadHoursReportChatAction();
    expect(ctx.kind === "ok" && ctx.labels.unconfirmed).toBe("notice.unconfirmed");
  });

  it.each(["no_template", "not_authorized", "invalid", "error", "unconfirmed"])("%s is never said as saved", async (code) => {
    m.save.mockResolvedValue(code);
    expect(await saveHoursReportFromChatAction(input)).toEqual({ ok: false, text: `notice.${code}` });
  });
});
