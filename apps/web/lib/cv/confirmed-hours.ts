import type { ExperienceHourLine, ProfessionalExperience } from "@/lib/journal/professional-experience";

export type ConfirmedHoursRow = {
  readonly line: ExperienceHourLine;
  /** What the hours ledger counts of this line as confirmed. */
  readonly hours: number;
};

/**
 * THE RECORDS BEHIND THE CONFIRMED HOURS: every line the ledger counts as
 * confirmed, with exactly the hours it adds, so the rows sum to the figure.
 * Journal work and organization records stay separate lines (decision 0025);
 * a line listed but not counted adds nothing and is not here. With no total
 * (a relationship could not be read, so hours may stand in two lines) there
 * is nothing the rows could sum to, and none are given.
 */
export function confirmedHoursRows(
  experience: Pick<ProfessionalExperience, "lines" | "ledger" | "hours"> | null | undefined,
): readonly ConfirmedHoursRow[] {
  if (!experience?.hours) return [];
  const lineOf = new Map(experience.lines.map((l) => [l.key, l]));
  return experience.ledger.lines
    .flatMap(({ key, byState }) => {
      const line = lineOf.get(key);
      return line && byState.confirmed > 0 ? [{ line, hours: byState.confirmed }] : [];
    })
    .sort((a, b) => (b.line.to ?? "").localeCompare(a.line.to ?? "") || a.line.key.localeCompare(b.line.key));
}
