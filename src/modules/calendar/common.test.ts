import { describe, expect, it } from "vitest";
import { commonDay } from "./common";
describe("전 직원 공통 날짜 기준", () => {
  it("일정이 없는 평일은 근무일이다", () => expect(commonDay("2026-11-19", [])).toBe("WORKDAY"));
  it.each(["2026-11-21", "2026-11-22"])("토·일은 휴무일이다: %s", date => expect(commonDay(date, [])).toBe("DAY_OFF"));
  it.each(["2026-11-19", "2026-11-21", "2026-11-22"])("등록된 날짜는 요일과 관계없이 휴일이다: %s", date => expect(commonDay(date, [{holidayDate:date}])).toBe("HOLIDAY"));
  it("연도·윤년 경계를 날짜 그대로 판정한다", () => { expect(commonDay("2028-02-29", [])).toBe("WORKDAY"); expect(commonDay("2027-01-01", [{holidayDate:"2026-01-01"}])).toBe("WORKDAY"); });
});
