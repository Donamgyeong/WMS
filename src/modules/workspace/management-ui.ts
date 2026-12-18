import type { ManagementData, ManagementQuery, ManagementRow } from "./management-types";
import { choices } from "@/modules/policy/settings";

export const detailSections = new Set(["원본 이벤트", "정정 이력", "정정 신청·처리", "계산 버전 이력", "근로 구간", "적용 정책", "선택 정산", "계산 근거", "정산 버전 이력", "별도 조정 이력", "정정 반영 합계"]);
export const settlementListTitle = "정산 목록 · 직원별 최신 버전";
export const settlementStatuses = ["UNRESOLVED", "CALCULATED", "FINALIZED"] as const;
export type ListFilters = { search: string; department: string; status: string };
export function matchesList(row: ManagementRow, filters: ListFilters, employees: ManagementData["employees"]) {
  if (filters.department && row.employeeId && !employees.some(p => p.id === row.employeeId && (p.departmentId ?? "unassigned") === filters.department)) return false;
  if (filters.status && row.calculationId && row.cells[2] !== filters.status) return false;
  if (filters.status && row.workDate && !row.cells.some(c => c.includes(filters.status))) return false;
  return !filters.search || row.cells.flatMap(c => [c, displayValue(c)]).join(" ").toLocaleLowerCase().includes(filters.search.trim().toLocaleLowerCase());
}
/** 정책별 휴무 요일 집합을 모든 정책 공통(rest)과 정책별 상이(mixed)로 요약한다. 정책이 없으면 종전 규칙(토·일)이다. */
export function summarizeRestWeekdays(sets: readonly (readonly number[])[]): { rest: number[]; mixed: number[] } {
  if (!sets.length) return { rest: [0, 6], mixed: [] };
  const rest: number[] = [], mixed: number[] = [];
  for (let day = 0; day < 7; day++) {
    const count = sets.filter(set => set.includes(day)).length;
    if (count === sets.length) rest.push(day); else if (count > 0) mixed.push(day);
  }
  return { rest, mixed };
}
/** 근무 종료와 계산 확정은 별개다. 열린 근무는 잠정 집계, 미확정 사유가 남은 기록은 미확정, 나머지는 계산 완료로 표시한다. */
export function calculationStatus(c: { provisional: boolean; unresolvedReasons: readonly string[] }) {
  return c.provisional ? "잠정 집계" : c.unresolvedReasons.length ? "미확정" : "계산 완료";
}
export function nextDate(date: string) { return new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10); }
export function previousDate(date: string) { return new Date(Date.parse(`${date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10); }
export function monthRange(month: string) {
  const [year, number] = month.split("-").map(Number);
  return { from: `${month}-01`, to: `${number === 12 ? year + 1 : year}-${String(number === 12 ? 1 : number + 1).padStart(2, "0")}-01` };
}
export function shiftMonth(month: string, delta: number) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7);
}
export function recordQuery(list: ManagementQuery, record: ManagementRow): ManagementQuery {
  return { ...list, ...(record.workDate ? { from: record.workDate, to: nextDate(record.workDate) } : {}), employeeId: record.employeeId, workDate: record.workDate, calculationId: record.calculationId };
}
const labels: Record<string, string> = {
  OPEN_SESSION: "미종료", OPEN: "미종료", WORKING: "근무 중", ON_BREAK: "휴게 중", FINISHED: "퇴근 완료", NOT_STARTED: "출근 기록 없음",
  UNRESOLVED: "미확정", UNDECIDED: "미정", PENDING: "승인 대기", APPROVED: "승인", REJECTED: "반려",
  DRAFT: "작성 중", CALCULATED: "계산 완료", FINALIZED: "확정", ACCEPTED: "검증 통과",
  CLOCK_IN: "출근", CLOCK_OUT: "퇴근", BREAK_START: "휴게 시작", BREAK_END: "휴게 종료",
  HUDY: "HuDy 공휴일", PC: "PC", MOBILE: "모바일", MANUAL: "관리자 등록", PUBLIC: "공휴일", SUBSTITUTE: "대체공휴일", COMPANY: "회사 휴일",
  CHRONOLOGICAL: "근로 발생 순서", GENERAL_FIRST: "일반 연장 우선", NIGHT_FIRST: "야간 연장 우선",
  ENSURE_STATUTORY: "산정수당 부족액 비교", true: "예", false: "아니오",
};
for (const definition of Object.values(choices)) for (const [key, label] of Object.entries(definition.options)) labels[key] ??= label;
export function displayValue(value: string) { return labels[value] ?? value; }
export function isTechnicalCell(column: string, value: string) {
  return /ID$|스냅샷|등록 정책 설정|요청 변경|변경 내용/.test(column) || value.startsWith("{") || value.startsWith("[");
}

export const configurationActions: Record<string, { add: string; edit: string }> = {
  "직원 목록": { add: "직원 등록", edit: "수정" }, "부서 정보": { add: "부서 등록", edit: "수정" },
  "근무 정책": { add: "정책 만들기", edit: "정책 수정" }, "근무지·접속 검증": { add: "근무지 등록", edit: "수정" },
  "정책 적용 이력": { add: "정책 배정", edit: "재배정" },
};

const itemColumns = new Set(["미확정 사유", "근무·휴게 경고", "허용 CIDR"]);
/** Columns whose cell holds several values; returns them separately so long lists can be folded. */
export function splitCellItems(column: string, value: string): string[] | null {
  if (!itemColumns.has(column) || value === "—" || value === "등록 없음") return null;
  if (column === "근무·휴게 경고") return value.split(/ · (?=\d{4}-\d{2}-\d{2} · )/);
  try { const parsed: unknown = JSON.parse(value); if (Array.isArray(parsed)) return parsed.map(String); } catch { /* Plain text list. */ }
  return value.split(", ");
}
