"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { DarkListbox } from "@/components/ui/DarkListbox";
import {
  exactSpokenLanguageOption,
  filterSpokenLanguageOptions,
  spokenLanguageOptionsForLocale,
  type SpokenLanguageOption,
} from "@/lib/worker/spoken-language-names";
import { spokenLanguageOptionsAction } from "@/lib/worker/spoken-language-options-action";

/** THE picker of a language a person speaks: every ISO 639-1 language, named
 *  in the reader's language and found by typing any of its names. */
export function SpokenLanguagePicker({
  value,
  onChange,
  options,
  name,
  ariaLabel,
  testId,
}: {
  value: string;
  onChange: (code: string) => void;
  options: readonly SpokenLanguageOption[];
  name?: string;
  ariaLabel: string;
  testId?: string;
}) {
  const t = useTranslations("cvSections.languagePicker");
  return (
    <DarkListbox
      value={value}
      onChange={onChange}
      options={options}
      name={name}
      placeholder="—"
      ariaLabel={ariaLabel}
      searchable
      filter={filterSpokenLanguageOptions}
      exactMatch={exactSpokenLanguageOption}
      searchPlaceholder={t("search")}
      searchEmptyLabel={t("empty")}
      testId={testId}
    />
  );
}

/** One request per language on screen, shared by every form. */
const fromServer = new Map<string, Promise<readonly SpokenLanguageOption[]>>();

/** The language list for a surface drawn in the browser after a tap (the chat's
 *  form, the CV review). The server names every language and the browser does
 *  not, so the languages this browser can name show at once and the whole list
 *  follows. */
export function useSpokenLanguageOptions(locale: string, needed: boolean): readonly SpokenLanguageOption[] {
  const [options, setOptions] = useState<readonly SpokenLanguageOption[]>([]);
  useEffect(() => {
    if (!needed) return;
    let live = true;
    setOptions(spokenLanguageOptionsForLocale(locale).filter((o) => o.label !== o.value.toUpperCase()));
    let request = fromServer.get(locale);
    if (!request) {
      request = spokenLanguageOptionsAction(locale);
      fromServer.set(locale, request);
    }
    request.then(
      (all) => {
        if (live) setOptions(all);
      },
      () => fromServer.delete(locale),
    );
    return () => {
      live = false;
    };
  }, [locale, needed]);
  return options;
}

/** The name of one language from such a list. */
export function spokenLanguageLabel(options: readonly SpokenLanguageOption[], code: string): string {
  return options.find((o) => o.value === code)?.label ?? code.toUpperCase();
}
