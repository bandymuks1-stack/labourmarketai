"use server";

import "server-only";

import { toActiveLocale } from "@/lib/i18n/config";
import { spokenLanguageOptionsForLocale, type SpokenLanguageOption } from "./spoken-language-names";

/** The list of spoken languages for a form drawn in the browser: public names
 *  from the server's CLDR data, which are complete where a browser's are not.
 *  Reads nothing about the person and writes nothing. */
export async function spokenLanguageOptionsAction(locale: string): Promise<SpokenLanguageOption[]> {
  return spokenLanguageOptionsForLocale(toActiveLocale(locale));
}
