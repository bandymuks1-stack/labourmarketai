/**
 * The one way a surface prints a total that may be a range: same-day records
 * that may be the same work make it "min–max" (`ProfessionalExperienceHours.range`).
 * Two ends that read the same after rounding are one figure, never "8–8".
 */
export function hoursRangeText(
  min: number | null | undefined,
  max: number,
  format: (hours: number) => string,
  separator = "–",
): string {
  const high = format(max);
  if (min === null || min === undefined || min >= max) return high;
  const low = format(min);
  return low === high ? high : `${low}${separator}${high}`;
}
