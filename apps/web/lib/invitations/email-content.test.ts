import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTranslator } from "next-intl";

import { activeLocales } from "@/lib/i18n/config";
import { INVITATION_TYPES } from "@/lib/invitations/model";
import {
  buildInvitationBody,
  buildInvitationSubject,
  emailOnlyTranslator,
  INVITATION_EMAIL_ONLY_LOCALES,
  planInvitationLanguage,
  resolveRecipientLocale,
  type InvitationEmailTranslator,
} from "./email-content";

/**
 * Recipient-oriented invitation emails (V8 W4-B item 6).
 *
 * The subject/body used to be LT/EN ternaries keyed on the SENDER'S UI
 * locale. These tests prove the catalog-backed builders resolve for EVERY
 * active locale and EVERY invitation type against the REAL message files
 * (createTranslator over messages/{locale}.json — the same catalogs
 * getTranslations serves in production), and that an invalid requested
 * locale falls back to the sender's locale.
 */

const APP = join(__dirname, "..", "..");

function translatorFor(locale: string): InvitationEmailTranslator {
  const catalog = JSON.parse(
    readFileSync(join(APP, "messages", `${locale}.json`), "utf8"),
  ) as { invitations: { email: Record<string, unknown> } };
  return createTranslator({
    locale,
    messages: { invitations: catalog.invitations },
    namespace: "invitations.email",
  }) as unknown as InvitationEmailTranslator;
}

describe("subject and body resolve for all 5 active locales", () => {
  for (const locale of activeLocales) {
    it(`${locale}: every invitation type gets a real subject`, () => {
      const t = translatorFor(locale);
      for (const type of INVITATION_TYPES) {
        const subject = buildInvitationSubject(t, type);
        expect(subject.trim().length, `${locale} ${type}`).toBeGreaterThan(0);
        expect(subject, `${locale} ${type}`).toContain("LabourMarket.ai");
        // A missing key would come back as the raw dotted key.
        expect(subject).not.toContain("invitations.email");
      }
    });

    it(`${locale}: the body carries intro, link and validity note`, () => {
      const t = translatorFor(locale);
      const body = buildInvitationBody(t, {
        link: "https://labourmarket.ai/xx/invite/tok123",
        personalMessage: null,
      });
      expect(body).toContain("https://labourmarket.ai/xx/invite/tok123");
      expect(body).not.toContain("invitations.email");
      expect(body.split("\n").length).toBeGreaterThanOrEqual(5);
    });
  }

  it("a personal message rides quoted; none means no quote line", () => {
    const t = translatorFor("en");
    const withMsg = buildInvitationBody(t, {
      link: "https://x.example/l",
      personalMessage: "  welcome aboard  ",
    });
    expect(withMsg).toContain('"welcome aboard"');
    const without = buildInvitationBody(t, {
      link: "https://x.example/l",
      personalMessage: null,
    });
    expect(without).not.toContain('"');
  });

  it("distinct languages produce distinct copy (not five copies of EN)", () => {
    const en = buildInvitationSubject(translatorFor("en"), "join_project");
    const lt = buildInvitationSubject(translatorFor("lt"), "join_project");
    const ru = buildInvitationSubject(translatorFor("ru"), "join_project");
    expect(new Set([en, lt, ru]).size).toBe(3);
  });
});

describe("resolveRecipientLocale — validated server-side", () => {
  it("a valid active requested locale wins", () => {
    expect(resolveRecipientLocale("ru", "lt")).toBe("ru");
  });

  it("an invalid or inactive requested locale falls back to the sender's", () => {
    for (const bad of ["da", "xx", "", null, undefined, "LT"]) {
      expect(resolveRecipientLocale(bad, "de"), String(bad)).toBe("de");
    }
  });

  it("an invalid sender locale falls back to the default locale", () => {
    expect(resolveRecipientLocale("xx", "zz")).toBe("lt");
  });
});

describe("mail-only languages (Nonstop P5): the same keys and arguments as English", () => {
  const flat = (node: unknown, prefix = "", out: Record<string, string> = {}) => {
    if (typeof node === "string") out[prefix] = node;
    else if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node)) flat(v, prefix ? `${prefix}.${k}` : k, out);
    }
    return out;
  };
  const args = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  const en = flat(
    (JSON.parse(readFileSync(join(APP, "messages", "en.json"), "utf8")) as { invitations: { email: unknown } })
      .invitations.email,
  );

  for (const locale of INVITATION_EMAIL_ONLY_LOCALES) {
    it(`${locale}: exactly the English keys, the same ICU arguments, no [EN] marker`, () => {
      const own = flat(
        (
          JSON.parse(readFileSync(join(__dirname, `email-${locale}.json`), "utf8")) as {
            invitations: { email: unknown };
          }
        ).invitations.email,
      );
      expect(Object.keys(own).sort()).toEqual(Object.keys(en).sort());
      for (const [key, text] of Object.entries(own)) {
        expect(args(text), key).toEqual(args(en[key]));
        expect(text, key).not.toContain("[EN]");
        expect(text, key).not.toBe(en[key]);
      }
    });

    it(`${locale}: the translator builds a full mail`, () => {
      const t = emailOnlyTranslator(locale)!;
      expect(buildInvitationSubject(t, "join_platform")).toContain("LabourMarket.ai");
      const body = buildInvitationBody(t, { link: "https://x.example/en/invite/t", personalMessage: null, interfaceLanguages: "English" });
      expect(body).not.toContain("invitations.email");
      expect(body).toContain("English");
    });
  }

  it("a routed locale has no mail-only translator", () => {
    for (const locale of activeLocales) expect(emailOnlyTranslator(locale)).toBeNull();
  });

  it("every routed catalog names the interface languages", () => {
    for (const locale of activeLocales) {
      const body = buildInvitationBody(translatorFor(locale), { link: "l", personalMessage: null, interfaceLanguages: "X1" });
      expect(body, locale).toContain("X1");
      expect(body, locale).not.toContain("invitations.email");
    }
  });
});

describe("planInvitationLanguage", () => {
  it("a routed locale is both the interface and the mail language", () => {
    for (const locale of activeLocales) {
      expect(planInvitationLanguage(locale)).toEqual({ routeLocale: locale, emailLocale: locale, interfaceLanguages: null });
    }
  });

  it("Ukrainian: Ukrainian mail, English interface, never Russian", () => {
    const plan = planInvitationLanguage("uk");
    expect(plan.routeLocale).toBe("en");
    expect(plan.emailLocale).toBe("uk");
    expect(plan.interfaceLanguages).toBe("Lietuvių, English, Русский, Nederlands, Deutsch, Polski, Svenska");
  });

  it("anything else: English mail and interface, with the language list", () => {
    for (const other of ["fr", "it", "fi", "da", "ka", "", null, undefined]) {
      const plan = planInvitationLanguage(other);
      expect(plan.routeLocale, String(other)).toBe("en");
      expect(plan.emailLocale, String(other)).toBe("en");
      expect(plan.interfaceLanguages, String(other)).toContain("English");
    }
  });
});

describe("the mail states the invitation's real term", () => {
  const body = (locale: string, validDays?: number | null) =>
    buildInvitationBody(locale === "uk" ? emailOnlyTranslator("uk")! : translatorFor(locale), {
      link: "l",
      personalMessage: null,
      validDays,
    });

  it("the number is the one passed, in every catalog that carries the mail", () => {
    for (const locale of [...activeLocales, "da", "uk"]) {
      expect(body(locale, 30), locale).toContain("30");
      expect(body(locale, 30), locale).not.toContain("14");
      expect(body(locale, 14), locale).toContain("14");
    }
  });

  it("plural forms read right", () => {
    expect(body("en", 30)).toContain("valid for 30 days.");
    expect(body("en", 1)).toContain("valid for 1 day.");
    expect(body("lt", 30)).toContain("galioja 30 dienų.");
    expect(body("lt", 21)).toContain("galioja 21 dieną.");
    expect(body("ru", 30)).toContain("действительна 30 дней.");
    expect(body("ru", 2)).toContain("действительна 2 дня.");
    expect(body("pl", 30)).toContain("przez 30 dni.");
    expect(body("uk", 30)).toContain("дійсне 30 днів.");
    expect(body("de", 30)).toContain("30 Tage gültig.");
  });

  it("an unknown term states none rather than a wrong one", () => {
    for (const locale of [...activeLocales, "da", "uk"]) {
      const text = body(locale, null);
      expect(text, locale).not.toMatch(/\d/);
      expect(text, locale).not.toContain("invitations.email");
    }
  });
});
