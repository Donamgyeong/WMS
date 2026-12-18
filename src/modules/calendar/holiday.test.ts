import { expect, it } from "vitest";
import { isStatutoryHoliday } from "./common";

// 2026-12-05 토, 2026-12-06 일, 2026-12-25 금(성탄절)
it("일요일 주휴일과 공통 캘린더 휴일은 휴일근로이고 토요일은 아니다", () => {
  const holidays = [{ holidayDate: "2026-12-25" }];
  expect(isStatutoryHoliday("2026-12-06", holidays)).toBe(true);
  expect(isStatutoryHoliday("2026-12-25", holidays)).toBe(true);
  expect(isStatutoryHoliday("2026-12-05", holidays)).toBe(false);
  expect(isStatutoryHoliday("2026-12-07", holidays)).toBe(false);
});
it("정책의 주휴 요일을 바꾸거나 비우면 그에 따른다", () => {
  expect(isStatutoryHoliday("2026-12-06", [], [])).toBe(false);
  expect(isStatutoryHoliday("2026-12-05", [], [6])).toBe(true);
  expect(isStatutoryHoliday("2026-12-25", [{ holidayDate: "2026-12-25" }], [])).toBe(true);
});
