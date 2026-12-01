import { expect, it } from "vitest";
import { effectivePartialKind, leaveLabel, leaveMinutesOf, partialLeaveKind, partialLeaveRules } from "./leave";
import { parseBasePolicy, parseSettings } from "./settings";
const minutes = { dailyWorkMinutes: 480, halfDayWorkMinutes: 240, quarterDayWorkMinutes: 360 };
it("휴가 이름에 시간대를 붙인다", () => {
  expect(leaveLabel("QUARTER_DAY", "PM")).toBe("반반차(오후)"); expect(leaveLabel("HALF_DAY", null)).toBe("반차"); expect(leaveLabel("ANNUAL")).toBe("연차"); expect(leaveLabel("UNPAID_LEAVE")).toBe("무급휴가·휴직"); expect(leaveLabel("EXTERNAL_UNKNOWN")).toBe("휴가");
});
it("하루 휴가가 정확히 1건인 반차·반반차만 부분 휴가로 본다", () => {
  expect(partialLeaveKind([{ leaveType: "QUARTER_DAY" }])).toBe("QUARTER_DAY");
  expect(partialLeaveKind([{ leaveType: "QUARTER_DAY" }, { leaveType: "HALF_DAY" }])).toBeNull();
  expect(partialLeaveKind([{ leaveType: "ANNUAL" }])).toBeNull();
});
it("반반차 기본값은 실근로 360분·휴게 30분이고 연장 기준은 정책 설정이다", () => {
  expect(parseBasePolicy({}).quarterDayWorkMinutes).toBe(360);
  const settings = parseSettings(undefined); expect(settings.quarterDayBreakMinutes).toBe(30); expect(settings.quarterDayOvertime).toBe("UNDECIDED");
  expect(partialLeaveRules("QUARTER_DAY", minutes, { ...settings, quarterDayOvertime: "AFTER_SIX_HOURS" })).toEqual({ requiredMinutes: 360, requiredBreakMinutes: 30, overtimeThresholdMinutes: 360 });
  expect(partialLeaveRules("QUARTER_DAY", minutes, { ...settings, quarterDayOvertime: "AFTER_EIGHT_HOURS" }).overtimeThresholdMinutes).toBe(480);
});
it("반반차 휴게는 0과 미정(빈칸)을 구분한다", () => {
  expect(parseSettings({ quarterDayBreakMinutes: "0" }).quarterDayBreakMinutes).toBe(0);
  expect(parseSettings({ quarterDayBreakMinutes: "" }).quarterDayBreakMinutes).toBeNull();
  expect(partialLeaveRules("QUARTER_DAY", minutes, parseSettings({ quarterDayBreakMinutes: "" })).requiredBreakMinutes).toBeNull();
});
it("시간 휴가는 반차·반반차와 같은 분량이면 그 설정을, 다른 분량이면 미정으로 둔다", () => {
  expect(leaveLabel("HOURLY", "PM")).toBe("시간 휴가(오후)");
  expect(partialLeaveKind([{ leaveType: "HOURLY" }])).toBe("HOURLY");
  expect(leaveMinutesOf({ startAt: new Date("2026-11-13T01:00:00Z"), endAt: new Date("2026-11-13T07:00:00Z") })).toBe(360);
  expect(effectivePartialKind("HOURLY", minutes, 240)).toBe("HALF_DAY"); expect(effectivePartialKind("HOURLY", minutes, 120)).toBe("QUARTER_DAY"); expect(effectivePartialKind("HOURLY", minutes, 360)).toBe("HOURLY");
  const settings = { ...parseSettings(undefined), halfDayOvertime: "AFTER_FOUR_HOURS" as const };
  expect(partialLeaveRules("HOURLY", minutes, settings, 240)).toEqual(partialLeaveRules("HALF_DAY", minutes, settings));
  expect(partialLeaveRules("HOURLY", minutes, settings, 360)).toEqual({ requiredMinutes: 120, requiredBreakMinutes: null, overtimeThresholdMinutes: 480 });
});
