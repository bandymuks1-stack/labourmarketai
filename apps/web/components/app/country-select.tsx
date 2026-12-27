import { countryDisplayName, resolveCountryCode } from "@/lib/location/country-model";
import { countryOptionsForLocale } from "@/lib/location/country-options";

/**
 * A country asked for in a form: the one country list
 * (`countryOptionsForLocale`), named in the reader's language. The value is
 * the ISO code the stores keep. A recorded value the resolver does not know
 * keeps its own row, so the select never shows another country in its place.
 */
export function CountrySelect({
  value,
  onChange,
  locale,
  className,
  testId,
}: {
  value: string;
  onChange: (code: string) => void;
  locale: string;
  className?: string;
  testId?: string;
}) {
  const current = resolveCountryCode(value) ?? value;
  const options = countryOptionsForLocale(locale);
  return (
    <select
      value={current}
      onChange={(e) => onChange(e.target.value)}
      data-testid={testId}
      className={className}
    >
      <option value="">—</option>
      {current !== "" && !options.some((o) => o.value === current) ? (
        <option value={current}>{current}</option>
      ) : null}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** The recorded country named in the reader's language, for a readback line. */
export function countryReadback(value: string, locale: string): string {
  const code = resolveCountryCode(value);
  return code ? countryDisplayName(code, locale) : value;
}
