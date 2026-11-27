import { commonDay } from "@/modules/calendar/common";
import { dayAfter, midnight } from "@/modules/worktime/engine";
import { prorationFor, type Proration } from "./engine";
import { computeWeeklyShortfall, type WeeklyInput } from "./weekly";
/** 무급휴가·휴직으로 기본급을 공제하는 휴가 유형. */
export const UNPAID_LEAVE_TYPE = "UNPAID_LEAVE";
export type ProrationInput = {
  from: string; to: string;
  contract: { effectiveFrom: string; effectiveTo: string | null };
  hiredAt: string | null; terminatedAt: string | null;
  restWeekdays?: readonly number[]; holidays: readonly { holidayDate: string }[];
  /** 근로 세션이 있는 근무일. */
  workDates: ReadonlySet<string>;
  /** 승인된 휴가. */
  leaves: readonly { leaveType: string; startAt: Date; endAt: Date }[];
  /** 이 날짜(KST) 이전의 근무일만 결근으로 본다. */
  today: string;
  /**
   * 주 의무 근로시간 정책. 지정하면 일 단위 결근 판정 대신 주간 부족 시간을 공제한다.
   * 주 경계에 걸친 앞뒤 기간의 계약·기록·휴가도 함께 전달해야 한다.
   */
  weekly?: Pick<WeeklyInput, "weekStartsOn" | "requiredMinutes" | "dailyMinutes" | "workedMinutes" | "incompleteDates" | "leaveCredit"> & { contracts: readonly { effectiveFrom: string; effectiveTo: string | null }[] };
};
/** 기본급 일할 근거를 계산한다. 재직·계약 유효 일수에서 무급휴가일과 결근일을 뺀다. */
export function computeProration(i: ProrationInput): Proration {
  let monthDays = 0, covered = 0;
  const unpaid: string[] = [], absent: string[] = [];
  for (let day = i.from; day < i.to; day = dayAfter(day)) {
    monthDays++;
    const inContract = i.contract.effectiveFrom <= day && (!i.contract.effectiveTo || day < i.contract.effectiveTo);
    const employed = (!i.hiredAt || day >= i.hiredAt) && (!i.terminatedAt || day <= i.terminatedAt);
    if (!inContract || !employed) continue;
    covered++;
    const dayLeaves = i.leaves.filter(l => l.startAt < midnight(dayAfter(day)) && l.endAt > midnight(day));
    if (dayLeaves.some(l => l.leaveType === UNPAID_LEAVE_TYPE)) { unpaid.push(day); continue; }
    if (!i.weekly && day < i.today && commonDay(day, i.holidays, i.restWeekdays) === "WORKDAY" && !i.workDates.has(day) && dayLeaves.length === 0) absent.push(day);
  }
  if (!i.weekly) return prorationFor(monthDays, covered, unpaid, absent);
  const w = i.weekly;
  const isCovered = (day: string) => w.contracts.some(c => c.effectiveFrom <= day && (!c.effectiveTo || day < c.effectiveTo)) && (!i.hiredAt || day >= i.hiredAt) && (!i.terminatedAt || day <= i.terminatedAt);
  const result = computeWeeklyShortfall({ from: i.from, to: i.to, restWeekdays: i.restWeekdays, holidays: i.holidays, leaves: i.leaves, today: i.today, isCovered, ...w });
  return prorationFor(monthDays, covered, unpaid, [], { dailyMinutes: w.dailyMinutes, ...result });
}
