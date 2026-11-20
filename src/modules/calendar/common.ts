/** Shared holiday calendar. Weekend rest days do not imply a statutory premium. */
export const COMMON_CALENDAR_ID = "common-holidays";
export function commonDay(date: string, holidays: readonly { holidayDate: string }[]) {
  if (holidays.some(h => h.holidayDate === date)) return "HOLIDAY" as const;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6 ? "DAY_OFF" as const : "WORKDAY" as const;
}
