import { commonDay } from "@/modules/calendar/common";
import { dayAfter, midnight } from "@/modules/worktime/engine";
import { prorationFor, type Proration } from "./engine";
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
    if (day < i.today && commonDay(day, i.holidays, i.restWeekdays) === "WORKDAY" && !i.workDates.has(day) && dayLeaves.length === 0) absent.push(day);
  }
  return prorationFor(monthDays, covered, unpaid, absent);
}
