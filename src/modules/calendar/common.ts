/** Shared holiday calendar. Weekend rest days do not imply a statutory premium. */
export const COMMON_CALENDAR_ID = "common-holidays";
const DEFAULT_REST_WEEKDAYS: readonly number[] = [0, 6];
/** restWeekdays는 적용 정책의 휴무 요일(0=일요일). 정책이 없으면 종전 규칙(토·일)을 사용한다. */
export function commonDay(date: string, holidays: readonly { holidayDate: string }[], restWeekdays: readonly number[] = DEFAULT_REST_WEEKDAYS) {
  if (holidays.some(h => h.holidayDate === date)) return "HOLIDAY" as const;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return restWeekdays.includes(weekday) ? "DAY_OFF" as const : "WORKDAY" as const;
}
