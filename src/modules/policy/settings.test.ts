import { expect, it } from "vitest";
import { parseSettings, defaultSettings, unresolvedSettings } from "./settings";
it("생략한 정책은 미정이며 명시한 0과 빈칸을 구분한다", () => {
  expect(parseSettings(undefined)).toEqual(defaultSettings);
  const s = parseSettings({ nightEndHour: "0", halfDayBreakMinutes: "0", holidayMultiplier: "1.5" });
  expect(s.nightEndHour).toBe(0); expect(s.halfDayBreakMinutes).toBe(0); expect(s.weekStartsOn).toBeNull(); expect(unresolvedSettings(s)).toContain("ROUNDING");
});
it.each<unknown>([{ allocation: "FAKE" }, { nightEndHour: true }, { nightEndHour: 23 }, { halfDayBreakMinutes: -1 }, { weekStartsOn: 7 }, { weeklyAlertMinutes: "1.5" }, { holidayMultiplier: "0.5" }, { nightPremium: "NaN" }, { toString: "bad" }, []])("잘못된 정책을 거부한다 %j", input => expect(() => parseSettings(input)).toThrow());

it("기본 근무 규칙과 배율을 명시적으로 등록하고 검증한다", async () => {
  const { parseBasePolicy } = await import("./settings");
  expect(parseBasePolicy({ dailyWorkMinutes: "420", overtimeMultiplier: "1.7" })).toMatchObject({ dailyWorkMinutes: 420, overtimeMultiplier: "1.7", breakMinutes: 60 });
  expect(() => parseBasePolicy({ clockInFrom: "25:00" })).toThrow(); expect(() => parseBasePolicy({ regularMultiplier: "0" })).toThrow(); expect(() => parseBasePolicy({ dailyWorkMinutes: -1 })).toThrow();
});

it("휴무 요일은 생략하면 토·일이고 지정하면 정렬·중복 제거한다", () => {
  expect(parseSettings(undefined).restWeekdays).toEqual([0, 6]);
  expect(parseSettings({}).restWeekdays).toEqual([0, 6]);
  expect(parseSettings({ restWeekdays: [6, 1, 1] }).restWeekdays).toEqual([1, 6]);
  expect(parseSettings({ restWeekdays: [] }).restWeekdays).toEqual([]);
});
it.each<unknown>([[0, 1, 2, 3, 4, 5, 6], [7], [-1], [1.5], "0,6"])("잘못된 휴무 요일을 거부한다 %j", v => expect(() => parseSettings({ restWeekdays: v })).toThrow());

it("근로 정책 문서 기본값은 신규 정책 입력값이며 저장된 정책의 생략 기본값을 바꾸지 않는다", async () => {
  const { workPolicyDefaults } = await import("./settings");
  expect(workPolicyDefaults).toMatchObject({ nightEndHour: 6, nonOvertimeNight: "ADD_PREMIUM", nightPremium: "0.5", holidayPremium: "0.5", allocation: "CHRONOLOGICAL", holidayInclusion: "EXCLUDE", overtimeApproval: "NOT_REQUIRED" });
  expect(() => parseSettings(workPolicyDefaults)).not.toThrow();
  const old = parseSettings({});
  expect(old.nightEndHour).toBeNull(); expect(old.holidayPremium).toBeNull(); expect(old.holidayInclusion).toBe("UNDECIDED"); expect(old.overtimeApproval).toBe("UNDECIDED");
});

it("정기 주휴 요일은 생략하면 일요일이고 지정하면 정렬·중복 제거하며 잘못된 값은 거부한다", () => {
  expect(parseSettings({}).weeklyHolidayWeekdays).toEqual([0]);
  expect(parseSettings({ weeklyHolidayWeekdays: [] }).weeklyHolidayWeekdays).toEqual([]);
  expect(parseSettings({ restWeekdays: [0, 3, 6], weeklyHolidayWeekdays: [3, 0, 3] }).weeklyHolidayWeekdays).toEqual([0, 3]);
  for (const v of [[7], [-1], [1.5], "0"]) expect(() => parseSettings({ weeklyHolidayWeekdays: v })).toThrow();
});

it("주휴 요일은 휴무 요일 안에서만 지정하며 생략 기본값(일요일)은 휴무 요일일 때만 적용한다", () => {
  expect(parseSettings({ restWeekdays: [6] }).weeklyHolidayWeekdays).toEqual([]);
  expect(parseSettings({ restWeekdays: [0, 6] }).weeklyHolidayWeekdays).toEqual([0]);
  expect(() => parseSettings({ restWeekdays: [6], weeklyHolidayWeekdays: [0] })).toThrow();
  expect(() => parseSettings({ weeklyHolidayWeekdays: [3] })).toThrow();
  expect(parseSettings({ restWeekdays: [0, 6], weeklyHolidayWeekdays: [6] }).weeklyHolidayWeekdays).toEqual([6]);
});
