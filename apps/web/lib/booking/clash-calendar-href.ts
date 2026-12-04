/**
 * Where "View in calendar" leads from a booking clash (3.35): the planning
 * calendar opened on the month of the offered booking's start date
 * (`?date=`, the calendar's own date parameter), where the clashing booking
 * sits beside it. Without a usable date, the calendar's current month.
 */
export function bookingClashCalendarHref(startDate: string | null | undefined): string {
  return startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)
    ? `/dashboard/planning?date=${startDate}`
    : "/dashboard/planning";
}
