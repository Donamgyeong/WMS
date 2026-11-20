import { describe, expect, it } from "vitest";
import { decimal, planPeriod, validDate } from "./domain";
describe("보상 이력 검증", () => {
  it("금액을 반올림하지 않고 미확정과 0을 구분한다", () => {
    expect(decimal("12345.123456789", true)).toBe("12345.123456789");
    expect(decimal("0", false)).toBe("0");
    for (const v of ["0", "-1", "1e3", "NaN", 100]) expect(() => decimal(v, true)).toThrow();
  });
  it("실제 달력 날짜만 허용한다", () => {
    expect(validDate("2028-02-29")).toBe("2028-02-29");
    expect(() => validDate("2026-02-29")).toThrow();
  });
  it("경계가 인접한 기간은 허용하고 중복·역전·예약 충돌은 거절한다", () => {
    const rows = [{ id: "a", effectiveFrom: "2026-01-01", effectiveTo: "2026-12-01" }, { id: "b", effectiveFrom: "2026-12-01", effectiveTo: null }];
    expect(planPeriod(rows, "a", "2026-11-01", "2026-12-01")?.id).toBe("a");
    expect(() => planPeriod(rows, "a", "2026-11-01", null)).toThrow();
    expect(() => planPeriod(rows, undefined, "2026-11-01", null)).toThrow();
    expect(() => planPeriod([], undefined, "2026-12-01", "2026-11-01")).toThrow();
    expect(() => planPeriod(rows, "a", "2026-01-01", null)).toThrow();
  });
  it("겹침 오류는 저장된 제외 종료일이 아니라 포함 종료일로 안내한다", () => {
    const rows = [{ id: "a", effectiveFrom: "2026-01-01", effectiveTo: "2026-12-01" }];
    expect(() => planPeriod(rows, undefined, "2026-11-01", null)).toThrow("2026-01-01 ~ 2026-11-30과 겹칩니다");
    expect(() => planPeriod([{ id: "b", effectiveFrom: "2026-01-01", effectiveTo: null }], undefined, "2026-11-01", null)).toThrow("무기한");
  });
});
