import { dayAfter, range } from "./domain";
export type PersonalQuery = { from: string; to: string; date: string; view: "month" | "range" };
export type PersonalParams = Record<string, string | string[] | undefined>;
export function monthRange(month: string) {
  const [year, number] = month.split("-").map(Number);
  return { from: `${month}-01`, to: `${number === 12 ? year + 1 : year}-${String(number === 12 ? 1 : number + 1).padStart(2, "0")}-01` };
}
export function personalQuery(params: PersonalParams, today: string): PersonalQuery {
  const fallback = { ...monthRange(today.slice(0, 7)), date: today, view: "month" as const };
  try {
    const date = typeof params.date === "string" ? range(params.date, dayAfter(params.date)).from : undefined;
    const selectedRange = typeof params.from === "string" && typeof params.to === "string" ? range(params.from, params.to) : date ? monthRange(date.slice(0, 7)) : fallback;
    const isMonth = selectedRange.from.endsWith("-01") && monthRange(selectedRange.from.slice(0, 7)).to === selectedRange.to;
    return { ...selectedRange, date: date && date >= selectedRange.from && date < selectedRange.to ? date : today >= selectedRange.from && today < selectedRange.to ? today : selectedRange.from, view: params.view === "range" || !isMonth ? "range" : "month" };
  } catch { return fallback; }
}
export function personalHref(mode: "calendar" | "attendance", query: PersonalQuery) {
  return `/me/${mode}?${new URLSearchParams(query)}`;
}
export function safePersonalReturn(value?: string) {
  if (!value) return "/me/attendance";
  try {
    const url = new URL(value, "http://wms.local");
    return value.startsWith("/") && url.origin === "http://wms.local" && ["/me/attendance", "/me/calendar"].includes(url.pathname) ? `${url.pathname}${url.search}` : "/me/attendance";
  } catch { return "/me/attendance"; }
}
const reasons: Record<string, string> = {
  OPEN_SESSION: "퇴근 기록이 없어 진행 중인 근무로 집계합니다. 누락된 기록이 있다면 정정을 신청하세요.",
  OPEN_BREAK: "휴게 종료 기록을 확인하세요.", MISSING_CLOCK_IN: "출근 기록을 확인하세요.",
  BREAK_REQUIREMENT_UNMET: "기록된 휴게가 의무 휴게보다 짧습니다. 실제 휴게 기록을 확인하세요.",
  POLICY_BOUNDARY_OR_MISSING: "적용 근무 정책을 관리자에게 확인해 주세요.",
  HOURLY_OVERTIME: "시간 휴가일의 연장 기준을 관리자에게 확인해 주세요.", HOURLY_BREAK: "시간 휴가일의 휴게 기준을 관리자에게 확인해 주세요.", HALF_DAY_OVERTIME: "반차일의 연장 기준을 관리자에게 확인해 주세요.", HALF_DAY_BREAK: "반차일의 휴게 기준을 관리자에게 확인해 주세요.",
  HOLIDAY_CLASSIFICATION: "근무일·휴일 일정 등록 여부를 관리자에게 확인해 주세요.",
  NIGHT_END_UNDECIDED: "야간근로 계산 기준을 관리자에게 확인해 주세요.",
  WEEKLY_OVERTIME_BASIS_UNAVAILABLE: "주 40시간 초과 연장 판정 기준(주 시작일)을 관리자에게 확인해 주세요.",
  OVERTIME_APPROVAL_PENDING: "연장근무 승인 확인이 필요합니다.", OVERTIME_APPROVAL_UNDECIDED: "연장근무 승인 기준을 관리자에게 확인해 주세요.",
  CORRECTION_REPLAY_PENDING: "승인된 정정의 계산 반영을 관리자에게 요청해 주세요.",
  CALENDAR_TIMEZONE_UNSUPPORTED: "근무 캘린더의 시간대를 관리자에게 확인해 주세요.",
};
export const personalReason = (code: string) => reasons[code] ?? "근태 기록과 적용 정책을 관리자에게 확인해 주세요.";
export const recordLabels: Record<string, string> = { CLOCK_IN: "출근", CLOCK_OUT: "퇴근", BREAK_START: "휴게 시작", BREAK_END: "휴게 종료" };
export const sourceLabel = (source: string) => ({ HUDY: "HuDy 공휴일", MANUAL: "관리자 등록", PC: "PC", MOBILE: "모바일" })[source] ?? "등록된 출처";
