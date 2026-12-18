import { nextDate } from "./management-ui";

/** 계산 미확정 기록으로 가는 링크. 한 건이면 해당 근무일 상세를, 여러 건이면 조회 주의 직원 목록을 연다. */
export function unresolvedHref(area: "team" | "admin", employeeId: string, unresolvedDates: readonly string[], week: { from: string; to: string }) {
  const params = new URLSearchParams({ employeeId, from: week.from, to: nextDate(week.to) });
  if (unresolvedDates.length === 1) params.set("workDate", unresolvedDates[0]);
  return `/${area}/attendance?${params}`;
}
