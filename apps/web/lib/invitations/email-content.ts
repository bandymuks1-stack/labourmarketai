import { createTranslator } from "next-intl";

import {
  activeLocales,
  communicationLanguageNames,
  defaultLocale,
  isActiveLocale,
  type ActiveLocale,
} from "@/lib/i18n/config";
import type { InvitationType } from "@/lib/invitations/model";
import ukInvitationEmail from "./email-uk.json";

/**
 * Invitation email content (V8 W4-B item 6) — RECIPIENT-oriented language.
 *
 * The subject/body used to be hardcoded LT/EN ternaries keyed on the
 * SENDER'S UI locale: a Lithuanian manager inviting a Russian-speaking
 * worker produced a Lithuanian email with a Lithuanian invite link. The
 * strings now live in the i18n catalogs (`invitations.email.*`, 5 routed
 * locales) and the language is the RECIPIENT language the inviter picks on
 * the form — validated server-side against the active-locale list, falling
 * back to the sender's locale, then the default.
 *
 * The builders take an injected translator so the SAME functions run under
 * `getTranslations({ locale, namespace: "invitations.email" })` in the
 * server action (the repo's server-side catalog precedent — see
 * lib/conversation/agenda-summary.ts) and under `createTranslator` with the
 * real JSON catalogs in unit tests.
 */

/** The minimal translator surface the builders need. */
export type InvitationEmailTranslator = (
  key: string,
  values?: Record<string, string | number>,
) => string;

/** Server-side validation: an unknown/inactive requested locale can never
 *  pick a language — the sender's locale, then the default, backs it up. */
export function resolveRecipientLocale(
  requested: string | null | undefined,
  senderLocale: string,
): ActiveLocale {
  if (
    typeof requested === "string" &&
    (activeLocales as readonly string[]).includes(requested)
  ) {
    return requested as ActiveLocale;
  }
  if ((activeLocales as readonly string[]).includes(senderLocale)) {
    return senderLocale as ActiveLocale;
  }
  return defaultLocale;
}

/** Four subject variants cover the seven types — the same grouping the old
 *  hardcoded switch encoded. */
const SUBJECT_VARIANT: Record<
  InvitationType,
  "project" | "collaborate" | "platform" | "team"
> = {
  join_project: "project",
  collaborate_partner: "collaborate",
  join_platform: "platform",
  invite_company: "platform",
  join_organization: "team",
  join_team: "team",
  join_as_employee: "team",
  // Universal network v1: an employer's invitation to a work need reads as
  // the project family — a specific piece of work, not a team seat.
  invite_to_demand: "project",
};

export function buildInvitationSubject(
  t: InvitationEmailTranslator,
  type: InvitationType,
): string {
  return t(`subject.${SUBJECT_VARIANT[type] ?? "team"}`);
}

export function buildInvitationBody(
  t: InvitationEmailTranslator,
  input: {
    link: string;
    personalMessage: string | null;
    /** Set when the person's language is not a routed interface language:
     *  the mail then names the languages the interface IS available in. */
    interfaceLanguages?: string | null;
    /** How many days the link stays valid, from the invitation's real
     *  expiry. Unknown (e.g. a reissue that keeps the original expiry): the
     *  mail states no term rather than a wrong one. */
    validDays?: number | null;
  },
): string {
  const lines = [t("intro")];
  if (input.personalMessage?.trim()) {
    lines.push("", `"${input.personalMessage.trim()}"`);
  }
  lines.push("", t("open"), input.link);
  if (input.interfaceLanguages) {
    lines.push("", t("interfaceLanguages", { languages: input.interfaceLanguages }));
  }
  const days = input.validDays != null && Number.isFinite(input.validDays) ? Math.max(1, Math.round(input.validDays)) : null;
  lines.push("", days == null ? t("ignore") : t("validity", { days }));
  return lines.join("\n");
}

/**
 * THE LANGUAGE OF A PARTNER-REFERRED INVITATION (Nonstop P5, 2026-12-01).
 *
 * A partner sends the language the person chose. Two things follow from it:
 *
 * - `routeLocale`: the interface the invite link opens. The invite page,
 *   sign-up and onboarding all keep it (the link is `/{routeLocale}/invite/…`;
 *   the sign-up form and onboarding read the locale from the route). Only a
 *   routed (active) locale can be one; anything else opens English, never
 *   Russian for Ukrainian (see lib/i18n/unsupported-language.ts).
 * - `emailLocale`: the language the mail is written in. The routed locale, or
 *   a language with an invitation-mail catalog but no interface yet
 *   (`INVITATION_EMAIL_ONLY_LOCALES`; catalog lib/invitations/email-uk.json,
 *   outside messages/ because every directory there is a taxonomy locale),
 *   else English.
 *
 * Whenever the interface is not in the person's language, the mail names the
 * languages it is available in (`interfaceLanguages`).
 */
export const INVITATION_EMAIL_ONLY_LOCALES = ["uk"] as const;
export type InvitationEmailOnlyLocale = (typeof INVITATION_EMAIL_ONLY_LOCALES)[number];

export type InvitationLanguagePlan = {
  readonly routeLocale: ActiveLocale;
  readonly emailLocale: ActiveLocale | InvitationEmailOnlyLocale;
  /** Self-named interface languages; set only when the person's language is not one. */
  readonly interfaceLanguages: string | null;
};

const INTERFACE_LANGUAGE_LIST = activeLocales.map((l) => communicationLanguageNames[l]).join(", ");

function isEmailOnlyLocale(value: string): value is InvitationEmailOnlyLocale {
  return (INVITATION_EMAIL_ONLY_LOCALES as readonly string[]).includes(value);
}

export function planInvitationLanguage(chosen: string | null | undefined): InvitationLanguagePlan {
  const code = (chosen ?? "").trim().toLowerCase();
  if (isActiveLocale(code)) {
    return { routeLocale: code, emailLocale: code, interfaceLanguages: null };
  }
  return {
    routeLocale: "en",
    emailLocale: isEmailOnlyLocale(code) ? code : "en",
    interfaceLanguages: INTERFACE_LANGUAGE_LIST,
  };
}

const EMAIL_ONLY_CATALOGS: Record<InvitationEmailOnlyLocale, { invitations: { email: Record<string, unknown> } }> = {
  uk: ukInvitationEmail,
};

/** The translator for a mail-only language; null for a routed locale, whose
 *  strings the request catalogs serve (`getTranslations`). */
export function emailOnlyTranslator(locale: string): InvitationEmailTranslator | null {
  if (!isEmailOnlyLocale(locale)) return null;
  return createTranslator({
    locale,
    messages: EMAIL_ONLY_CATALOGS[locale],
    namespace: "invitations.email",
  }) as unknown as InvitationEmailTranslator;
}
