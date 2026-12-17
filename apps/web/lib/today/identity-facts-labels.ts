import type { IdentityFactLine } from "@/components/app/today/today-identity";
import { countryDisplayName } from "@/lib/location/country-model";
import type { IdentityFact } from "@/lib/today/identity-facts";
import { formatUtcDate } from "@/lib/time/display";

type T = (key: string, values?: Record<string, string | number>) => string;

/** The facts in the reader's language, with the work card's OWN words
 *  (`auth.dashboard.workCard`) — the card and the home say the same thing. */
export function identityFactLines(
  facts: readonly IdentityFact[],
  locale: string,
  tCard: T,
): readonly IdentityFactLine[] {
  const amount = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(n);
  const euro = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
  const country = (code: string) => countryDisplayName(code, locale) || code;

  const value = (fact: IdentityFact): string => {
    switch (fact.kind) {
      case "missing":
        return tCard(`dim.${fact.id}.missing`);
      case "from":
        return tCard("value.from", { date: formatUtcDate(fact.date, locale) ?? fact.date });
      case "status":
        return tCard(`editor.availabilityOption.${fact.status}`);
      case "countries":
        return fact.codes.map(country).join(", ") + (fact.more > 0 ? ` +${fact.more}` : "");
      case "range":
        if (fact.min !== null && fact.max !== null)
          return fact.min === fact.max
            ? euro.format(fact.min)
            : tCard("value.payRange", { min: amount(fact.min), max: amount(fact.max) });
        return fact.min !== null
          ? tCard("value.payFrom", { min: amount(fact.min) })
          : tCard("value.payTo", { max: amount(fact.max as number) });
    }
  };
  return facts.map((fact) => ({
    id: fact.id,
    label: tCard(`dim.${fact.id}.label`),
    value: value(fact),
    stated: fact.kind !== "missing",
  }));
}
