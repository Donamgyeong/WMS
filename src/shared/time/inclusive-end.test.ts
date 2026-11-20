import { describe, expect, it } from "vitest";
import { toExclusiveEnd, toInclusiveEnd } from "./inclusive-end";

describe("종료일 포함·제외 변환", () => {
  it("포함 종료일은 다음 날 제외 종료일로 저장한다", () => {
    expect(toExclusiveEnd("2026-11-20")).toBe("2026-11-21");
    expect(toExclusiveEnd("2026-11-30")).toBe("2026-12-01");
    expect(toExclusiveEnd("2026-12-31")).toBe("2027-01-01");
    expect(toExclusiveEnd("2028-02-28")).toBe("2028-02-29");
    expect(toExclusiveEnd("2028-02-29")).toBe("2028-03-01");
    expect(toExclusiveEnd("2027-02-28")).toBe("2027-03-01");
  });
  it("저장된 제외 종료일은 전날 포함 종료일로 표시한다", () => {
    expect(toInclusiveEnd("2026-12-01")).toBe("2026-11-30");
    expect(toInclusiveEnd("2027-01-01")).toBe("2026-12-31");
    expect(toInclusiveEnd("2028-03-01")).toBe("2028-02-29");
  });
  it("무기한(null·빈 값)은 변환하지 않는다", () => {
    expect(toExclusiveEnd(null)).toBeNull();
    expect(toExclusiveEnd("")).toBeNull();
    expect(toInclusiveEnd(null)).toBeNull();
    expect(toInclusiveEnd(undefined)).toBeNull();
  });
  it("두 변환은 서로 역변환이다", () => {
    for (const day of ["2026-01-01", "2026-03-31", "2028-02-29", "2099-12-31"]) expect(toInclusiveEnd(toExclusiveEnd(day))).toBe(day);
  });
});
