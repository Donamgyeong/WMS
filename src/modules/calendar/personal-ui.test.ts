import { expect, it } from "vitest";
import { personalQuery, personalHref, personalReason, safePersonalReturn, monthRange } from "./personal-ui";
it("날짜 지정 링크로 해당 월과 선택일을 복원한다", () => {
  expect(personalQuery({ date: "2026-10-12" }, "2026-11-17")).toEqual({ from: "2026-10-01", to: "2026-11-01", date: "2026-10-12", view: "month" });
});
it("조회 기간·선택일·조회 방식을 URL에서 복원한다", () => {
  const query = { from: "2026-10-12", to: "2026-11-14", date: "2026-11-13", view: "range" as const };
  const url = new URL(personalHref("attendance", query), "http://wms.local");
  expect(personalQuery(Object.fromEntries(url.searchParams), "2026-11-17")).toEqual(query);
});
it("URL의 종료일은 포함 기준이고 내부 조회는 다음 날까지다", () => {
  const query = personalQuery({ from: "2026-11-01", to: "2026-11-30" }, "2026-11-17");
  expect(query).toMatchObject({ from: "2026-11-01", to: "2026-12-01", view: "month" });
  expect(new URL(personalHref("calendar", query), "http://wms.local").searchParams.get("to")).toBe("2026-11-30");
  expect(personalQuery({ from: "2026-11-05", to: "2026-11-05" }, "2026-11-17")).toMatchObject({ from: "2026-11-05", to: "2026-11-06", view: "range" });
});
it("잘못된 날짜·기간은 오늘이 포함된 월로 복구한다", () => {
  expect(personalQuery({ date: "2026-02-30" }, "2026-11-17").date).toBe("2026-11-17");
  expect(personalQuery({ from: "2026-11-10", to: "2026-11-01" }, "2026-11-17").from).toBe("2026-11-01");
  expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2027-01-01" });
});
it("외부 주소·관리자 경로로 복귀할 수 없다", () => {
  for (const value of ["https://evil.example/me/attendance", "//evil.example/me/attendance", "/admin", "javascript:alert(1)", "/me/corrections"]) expect(safePersonalReturn(value)).toBe("/me/attendance");
  expect(safePersonalReturn("/me/calendar?date=2026-11-12")).toBe("/me/calendar?date=2026-11-12");
});
it("미정 사유를 직원이 확인할 업무 용어로 표시한다", () => {
  expect(personalReason("OPEN_SESSION")).toContain("퇴근 기록");
  expect(personalReason("NIGHT_END_UNDECIDED")).toContain("관리자");
  expect(personalReason("UNKNOWN_CODE")).not.toContain("UNKNOWN_CODE");
});
