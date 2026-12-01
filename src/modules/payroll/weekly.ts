import { commonDay } from "@/modules/calendar/common";
import { dayAfter, midnight } from "@/modules/worktime/engine";
/** proration.ts의 UNPAID_LEAVE_TYPE과 같은 값(순환 참조를 피하려 복제). */
const UNPAID_LEAVE_TYPE = "UNPAID_LEAVE";

/** 주 의무 근로시간 대비 부족 시간 판정 입력. 요일이 아니라 주간 총량으로 판정한다. */
export type WeeklyInput = {
  /** 정산월 [from, to). 주의 마지막 날이 이 범위에 속하는 주를 해당 월에 귀속한다. */
  from: string; to: string;
  weekStartsOn: number; requiredMinutes: number; dailyMinutes: number;
  restWeekdays?: readonly number[]; holidays: readonly { holidayDate: string }[];
  /** 재직·계약이 모두 유효한 날인지. */
  isCovered: (day: string) => boolean;
  /** 근무일(workDate)별 실근로 분. */
  workedMinutes: ReadonlyMap<string, number>;
  /** 종료되지 않은 근무 기록이 있는 근무일. 해당 주는 미확정으로 둔다. */
  incompleteDates?: ReadonlySet<string>;
  leaves: readonly { leaveType: string; startAt: Date; endAt: Date }[];
  /** 승인 유급휴가의 근로 인정 분(연차·반차·반반차). */
  leaveCredit: { ANNUAL: number; HALF_DAY: number; QUARTER_DAY: number };
  /** 이 날짜(KST) 이전에 끝난 주만 판정한다. */
  today: string;
};
export type WeekShortfall = { weekStart: string; weekEnd: string; requiredMinutes: number; creditedMinutes: number; shortfallMinutes: number };
export type WeeklyResult = { weeks: WeekShortfall[]; pendingWeekStarts: string[]; shortfallMinutes: number };

const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const addDays = (day: string, n: number) => { let d = day; for (let i = 0; i < n; i++) d = dayAfter(d); return d; };
function backTo(day: string, weekStartsOn: number) {
  const back = (weekdayOf(day) - weekStartsOn + 7) % 7;
  return new Date(Date.parse(`${day}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
}

/** 정산월에 귀속되는 주(마지막 날이 [from,to)에 속하는 주)의 시작일 목록. */
export function weekStartsFor(from: string, to: string, weekStartsOn: number) {
  const starts: string[] = [];
  for (let start = backTo(from, weekStartsOn); start < to; start = addDays(start, 7)) {
    const end = addDays(start, 6);
    if (end >= from && end < to) starts.push(start);
  }
  return starts;
}

/**
 * 주 부족 시간 = max(0, 주 의무시간 − 인정 시간).
 * - 의무 근무일은 주 시작일부터 휴무 요일을 뺀 앞선 ⌈의무시간÷일 기본시간⌉일이다.
 * - 의무 근무일이 공휴일·무급휴가·재직 외 기간이면 그날의 일 기본시간만큼 의무시간을 뺀다.
 * - 인정 시간은 일별 min(실근로 + 유급휴가 인정, 일 기본시간)의 합이다. 초과분은 다른 날의 부족을 채우지 못한다.
 */
export function computeWeeklyShortfall(i: WeeklyInput): WeeklyResult {
  const rest = i.restWeekdays ?? [0, 6];
  const slots = Math.ceil(i.requiredMinutes / i.dailyMinutes);
  const weeks: WeekShortfall[] = [], pendingWeekStarts: string[] = [];
  for (const weekStart of weekStartsFor(i.from, i.to, i.weekStartsOn)) {
    const weekEnd = addDays(weekStart, 6);
    const days = Array.from({ length: 7 }, (_, n) => addDays(weekStart, n));
    if (weekEnd >= i.today || days.some(d => i.incompleteDates?.has(d))) { pendingWeekStarts.push(weekStart); continue; }
    const slotDays = new Set(days.filter(d => !rest.includes(weekdayOf(d))).slice(0, slots));
    let required = i.requiredMinutes, credited = 0;
    for (const day of days) {
      const covered = i.isCovered(day);
      const holiday = commonDay(day, i.holidays, rest) === "HOLIDAY";
      const dayLeaves = i.leaves.filter(l => l.startAt < midnight(dayAfter(day)) && l.endAt > midnight(day));
      const unpaid = dayLeaves.some(l => l.leaveType === UNPAID_LEAVE_TYPE);
      const removed = !covered || unpaid || (holiday && slotDays.has(day));
      if (removed) { if (slotDays.has(day)) required -= i.dailyMinutes; continue; }
      // 시간 휴가는 저장된 휴가 구간 길이만큼 근로로 인정한다.
      const leave = dayLeaves.reduce((sum, l) => sum + (l.leaveType === "HOURLY" ? Math.round((l.endAt.getTime() - l.startAt.getTime()) / 60_000) : (i.leaveCredit[l.leaveType as keyof WeeklyInput["leaveCredit"]] ?? 0)), 0);
      credited += Math.min(i.dailyMinutes, (i.workedMinutes.get(day) ?? 0) + leave);
    }
    required = Math.max(0, required);
    weeks.push({ weekStart, weekEnd, requiredMinutes: required, creditedMinutes: credited, shortfallMinutes: Math.max(0, required - credited) });
  }
  return { weeks, pendingWeekStarts, shortfallMinutes: weeks.reduce((sum, w) => sum + w.shortfallMinutes, 0) };
}
