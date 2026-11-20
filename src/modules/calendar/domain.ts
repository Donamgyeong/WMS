import { toExclusiveEnd } from "@/shared/time/inclusive-end";
export class CalendarError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const fail = (message: string): never => { throw new CalendarError(400, message); };
function text(value: unknown, label: string, optional = false): string {
  if (optional && (value === null || value === undefined || value === "")) return "";
  if (typeof value !== "string" || !value.trim() || value.trim().length > 254) return fail(`${label}을 확인하세요.`);
  return value.trim();
}
function date(value: unknown, optional = false): string | null {
  if (optional && (value === null || value === undefined || value === "")) return null;
  const v = text(value, "날짜");
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) return fail("날짜를 확인하세요.");
  return v;
}
function period(from: unknown, to: unknown) {
  const effectiveFrom = date(from)!, inclusiveTo = date(to, true);
  if (inclusiveTo && effectiveFrom > inclusiveTo) fail("종료일은 시작일 이상이어야 합니다.");
  return { effectiveFrom, effectiveTo: toExclusiveEnd(inclusiveTo) };
}
function strings(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 100 || value.some(v => typeof v !== "string" || !v || v.length > 254)) return fail("직원 선택값을 확인하세요.");
  return [...new Set(value)];
}
export const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
export function range(from: unknown, to: unknown) {
  const start = date(from)!, end = toExclusiveEnd(date(to)!);
  if (start >= end || Date.parse(end) - Date.parse(start) > 366 * 86400000) fail("조회 기간은 시작일·종료일 포함, 최대 366일입니다.");
  return { from: start, to: end };
}
export const active = (entry: { effectiveFrom: string; effectiveTo: string | null }, day: string) => entry.effectiveFrom <= day && (!entry.effectiveTo || day < entry.effectiveTo);
export function parseChange(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("입력을 확인하세요.");
  const v = input as Record<string, unknown>;
  const kind = text(v.kind, "종류");
  const allowed: Record<string, string[]> = {
    calendar: ["name"], holiday: ["calendarId", "holidayDate", "name", "holidayType", "isPaid", "source"],
    assignment: ["employeeId", "calendarId", "effectiveFrom", "effectiveTo"],
    schedule: ["employeeIds", "from", "to", "dayType", "requiredWorkMinutes", "isWorkScheduled"],
  };
  if (!Object.hasOwn(allowed, kind) || Object.keys(v).some(k => !["kind", "id", "revision", "reason", "remove", ...allowed[kind]].includes(k))) fail("허용되지 않은 입력입니다.");
  const base = { kind, id: text(v.id, "대상", true), revision: text(v.revision, "조회 버전"), reason: text(v.reason, "변경 사유"), remove: v.remove === true };
  if (v.remove !== undefined && typeof v.remove !== "boolean") fail("삭제 여부를 확인하세요.");
  if (base.remove) { if (!base.id) fail("제외 대상을 확인하세요."); return { ...base, values: {} }; }
  let values: Record<string, unknown>;
  if (kind === "calendar") values = { name: text(v.name, "캘린더 이름"), timezone: "Asia/Seoul" };
  else if (kind === "holiday") {
    if (!["PUBLIC", "SUBSTITUTE", "COMPANY"].includes(String(v.holidayType))) fail("휴일 종류를 확인하세요.");
    if (v.isPaid !== null && typeof v.isPaid !== "boolean") fail("유급 여부를 확인하세요.");
    values = { calendarId: text(v.calendarId, "캘린더"), holidayDate: date(v.holidayDate), name: text(v.name, "휴일 이름"), holidayType: v.holidayType, isPaid: v.isPaid, source: text(v.source, "출처") };
  } else if (kind === "assignment") values = { employeeId: text(v.employeeId, "직원"), calendarId: text(v.calendarId, "캘린더"), ...period(v.effectiveFrom, v.effectiveTo) };
  else {
    const employeeIds = strings(v.employeeIds), dates = range(v.from, v.to);
    if (!employeeIds.length || employeeIds.length * ((Date.parse(dates.to) - Date.parse(dates.from)) / 86400000) > 1000) fail("일괄 등록은 1~1000개 직원·날짜 조합만 지원합니다.");
    if (!["WORKDAY", "HOLIDAY", "DAY_OFF"].includes(String(v.dayType)) || typeof v.isWorkScheduled !== "boolean") fail("근무 구분을 확인하세요.");
    if (v.requiredWorkMinutes !== null && (!Number.isInteger(v.requiredWorkMinutes) || Number(v.requiredWorkMinutes) < 0 || Number(v.requiredWorkMinutes) > 1440)) fail("의무 근로시간은 0~1440분 또는 미정이어야 합니다.");
    if (!v.isWorkScheduled && v.requiredWorkMinutes !== null && v.requiredWorkMinutes !== 0) fail("근무 예정이 없으면 의무 근로시간은 0 또는 미정이어야 합니다.");
    values = { employeeIds, ...dates, dayType: v.dayType, isWorkScheduled: v.isWorkScheduled, requiredWorkMinutes: v.requiredWorkMinutes };
  }
  return { ...base, values };
}
export function estimate(input: { now: Date; state: string; work: number; rest: number; target: number | null; requiredRest: number | null }) {
  if (input.target === null || input.requiredRest === null) return { at: null, remaining: null, additionalBreak: null, reason: "적용 일정·정책 또는 반차 휴게시간이 미정입니다." };
  const remaining = Math.max(0, input.target - input.work), additionalBreak = Math.max(0, input.requiredRest - input.rest);
  if (!["WORKING", "ON_BREAK"].includes(input.state)) return { at: null, remaining, additionalBreak, reason: input.state === "FINISHED" ? "퇴근한 근무입니다." : "출근 후 예상 시각을 제공합니다." };
  return { at: new Date(input.now.getTime() + (remaining + additionalBreak) * 60000).toISOString(), remaining, additionalBreak, reason: "지금부터 남은 실근로와 필요한 추가 휴게를 이어서 진행하는 경우입니다." };
}
