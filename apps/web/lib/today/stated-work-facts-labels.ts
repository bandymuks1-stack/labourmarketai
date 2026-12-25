import { statedPayText } from "@/lib/worker/stated-pay";
import type { StatedWorkFactLine } from "@/components/app/today/stated-facts";
import { countryDisplayName } from "@/lib/location/country-model";
import type { StatedWorkFact } from "@/lib/today/stated-work-facts";
import { formatUtcDate } from "@/lib/time/display";

type T = (key: string, values?: Record<string, string | number>) => string;

/** The facts in the reader's language, with the work card's OWN words
 *  (`auth.dashboard.workCard`) — the card and the home say the same thing.
 *  The pay carries its own unit wherever it is shown. */
export function statedWorkFactLines(
  facts: readonly StatedWorkFact[],
  locale: string,
  tCard: T,
): readonly StatedWorkFactLine[] {
  const country = (code: string) => countryDisplayName(code, locale) || code;

  const value = (fact: StatedWorkFact): string => {
    switch (fact.kind) {
      case "missing":
        return tCard(`dim.${fact.id}.missing`);
      case "from":
        return tCard("value.from", { date: formatUtcDate(fact.date, locale) ?? fact.date });
      case "status":
        return tCard(`editor.availabilityOption.${fact.status}`);
      case "countries":
        return fact.codes.map(country).join(", ") + (fact.more > 0 ? ` +${fact.more}` : "");
      case "pay":
        return statedPayText(fact.pay, locale, tCard);
    }
  };
  return facts.map((fact) => ({
    id: fact.id,
    label: tCard(`dim.${fact.id}.label`),
    value: value(fact),
    stated: fact.kind !== "missing",
  }));
}
