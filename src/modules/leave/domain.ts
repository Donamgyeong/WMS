import { commonDay } from "@/modules/calendar/common";
import { dayAfter, midnight } from "@/modules/worktime/engine";
/** 수동 등록 휴가(API 연동 전 임시). 연차·무급휴가는 기간, 반차·반반차는 하루와 시간대로 받는다. */
export const MANUAL_LEAVE_TYPES = ["ANNUAL", "HALF_DAY", "QUARTER_DAY", "HOURLY", "UNPAID_LEAVE"] as const;
export type ManualLeaveType = (typeof MANUAL_LEAVE_TYPES)[number];
export const isPartialType = (type: string): type is "HALF_DAY" | "QUARTER_DAY" | "HOURLY" => type === "HALF_DAY" || type === "QUARTER_DAY" || type === "HOURLY";
/** 시간 휴가: 하루 1건, 2·4·6시간 중 하나를 오전(출근 직후) 또는 오후(퇴근 직전)에 붙여서만 쓴다. 8시간은 연차이다. */
export const HOURLY_HOURS = [2, 4, 6] as const;
export class LeaveError extends Error { constructor(public status: number, message: string) { super(message); } }
const fail = (message: string): never => { throw new LeaveError(400, message); };
const day = (value: unknown, label: string) => {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(value) || new Date(value).toISOString().slice(0, 10) !== value) return fail(`${label}을 확인하세요.`);
  return value;
};
const MAX_SPAN_DAYS = 366;
export type LeaveInput = { employeeId: string; leaveType: ManualLeaveType; leavePart: "AM" | "PM" | null; hours: number | null; from: string; to: string; note: string };
/** 등록·미리보기 입력 검사. to는 종료일(포함)이다. 반차·반반차는 하루만 허용한다. */
export function parseLeaveInput(input: unknown): LeaveInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) return fail("입력을 확인하세요.");
  const v = input as Record<string, unknown>;
  if (typeof v.employeeId !== "string" || !v.employeeId || v.employeeId.length > 254) fail("직원을 확인하세요.");
  if (!MANUAL_LEAVE_TYPES.includes(v.leaveType as ManualLeaveType)) fail("휴가 유형을 확인하세요.");
  const leaveType = v.leaveType as ManualLeaveType;
  const from = day(v.from, "시작일"), to = day(v.to ?? v.from, "종료일");
  if (to < from) fail("종료일은 시작일 이후여야 합니다.");
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_SPAN_DAYS) fail(`휴가 기간은 최대 ${MAX_SPAN_DAYS}일입니다.`);
  let leavePart: "AM" | "PM" | null = null, hours: number | null = null;
  if (leaveType === "HOURLY") {
    hours = typeof v.hours === "string" && v.hours.trim() !== "" ? Number(v.hours) : (v.hours as number);
    if (!HOURLY_HOURS.includes(hours as (typeof HOURLY_HOURS)[number])) fail("시간 휴가는 2·4·6시간 중에서 선택하세요(8시간은 연차).");
  } else if (v.hours !== undefined && v.hours !== null && v.hours !== "") fail("시간은 시간 휴가에만 지정합니다.");
  if (isPartialType(leaveType)) {
    if (v.leavePart !== "AM" && v.leavePart !== "PM") fail("반차·반반차·시간 휴가는 오전 또는 오후를 선택하세요.");
    leavePart = v.leavePart as "AM" | "PM";
    if (from !== to) fail("반차·반반차·시간 휴가는 하루만 등록할 수 있습니다.");
  } else if (v.leavePart !== undefined && v.leavePart !== null && v.leavePart !== "") fail("연차·무급휴가에는 시간대를 지정하지 않습니다.");
  const note = typeof v.note === "string" ? v.note.trim() : "";
  if (!note || note.length > 254) fail("사유를 입력하세요(254자 이내).");
  return { employeeId: v.employeeId as string, leaveType, leavePart, hours, from, to, note };
}
/** 기간 중 근무일만 골라낸다. 공통 캘린더의 휴일과 정책 휴무 요일은 제외한다. */
export function leaveWorkdays(from: string, to: string, holidays: readonly { holidayDate: string }[], restWeekdaysOn: (day: string) => readonly number[] | undefined) {
  const workdays: string[] = [], skipped: { day: string; kind: "HOLIDAY" | "DAY_OFF" }[] = [];
  for (let d = from; d <= to; d = dayAfter(d)) {
    const kind = commonDay(d, holidays, restWeekdaysOn(d));
    if (kind === "WORKDAY") workdays.push(d); else skipped.push({ day: d, kind });
  }
  return { workdays, skipped };
}
export type WindowPolicy = { clockInFrom: string; dailyWorkMinutes: number; breakMinutes: number; halfDayWorkMinutes: number; quarterDayWorkMinutes: number };
/**
 * 반차·반반차의 표준 시각(유연근무 기준). 출근은 08:00~10:00 자율이므로 정책의 출근 시작 시각에 근무를 시작하는 표준 하루를 가정한다.
 * 휴가 시간 = 일 기본 실근로 − 의무 실근로(반차 4시간·반반차 2시간). 오전은 출근 시작부터, 오후는 표준 퇴근(출근 시작 + 실근로 + 휴게)에서 거슬러 계산한다.
 * 실제 의무 실근로·연장 판정은 휴가 유형으로 하며 이 시각에 의존하지 않는다.
 */
export function partialLeaveWindow(type: "HALF_DAY" | "QUARTER_DAY" | "HOURLY", part: "AM" | "PM", workDay: string, policy: WindowPolicy, hours?: number | null) {
  const required = type === "HALF_DAY" ? policy.halfDayWorkMinutes : policy.quarterDayWorkMinutes;
  const leaveMinutes = type === "HOURLY" ? (hours ?? 0) * 60 : policy.dailyWorkMinutes - required;
  if (type === "HOURLY" && (leaveMinutes <= 0 || leaveMinutes >= policy.dailyWorkMinutes)) throw new LeaveError(409, "정책의 일 기본 실근로보다 짧은 시간만 시간 휴가로 등록할 수 있습니다.");
  if (leaveMinutes <= 0) throw new LeaveError(409, "정책의 반차·반반차 실근로가 일 기본 실근로 이상이어서 휴가 시간을 계산할 수 없습니다.");
  const [h, m] = policy.clockInFrom.split(":").map(Number);
  const start = midnight(workDay).getTime() + (h * 60 + m) * 60_000;
  const end = start + (policy.dailyWorkMinutes + policy.breakMinutes) * 60_000;
  return part === "AM" ? { startAt: new Date(start), endAt: new Date(start + leaveMinutes * 60_000) } : { startAt: new Date(end - leaveMinutes * 60_000), endAt: new Date(end) };
}
/** 연차·무급휴가는 근무일 하루 전체(서울 0시~다음 0시)로 저장한다. */
export const fullDayWindow = (workDay: string) => ({ startAt: midnight(workDay), endAt: midnight(dayAfter(workDay)) });
export const leaveTypeText: Record<ManualLeaveType, string> = { ANNUAL: "연차", HALF_DAY: "반차", QUARTER_DAY: "반반차", HOURLY: "시간 휴가", UNPAID_LEAVE: "무급휴가·휴직" };
