import { describe, expect, it } from "vitest";
import { basePolicyFields, numberSettings } from "./settings";
import { hourUnitLabels, hoursToMinutes, isHourUnit, minutesToHours } from "./units";

describe("정책 설정 시간 단위 입력", () => {
  it("분 값을 시간으로 표시하고 다시 분으로 되돌린다", () => {
    expect(minutesToHours("480")).toBe("8"); expect(minutesToHours("240")).toBe("4"); expect(minutesToHours("360")).toBe("6"); expect(minutesToHours("2400")).toBe("40");
    expect(minutesToHours("450")).toBe("7.5"); expect(minutesToHours("485")).toBe("8.0833");
    for (const m of ["480", "450", "485", "2400", "1", "0"]) expect(hoursToMinutes(minutesToHours(m))).toBe(m);
  });
  it("빈 값과 잘못된 값은 미정을 0으로 바꾸지 않고 빈 문자열이다", () => {
    for (const v of ["", null, undefined, "x", "1.5"]) expect(minutesToHours(v)).toBe("");
    for (const v of ["", " ", "x", "-1", "1,5", "8h"]) expect(hoursToMinutes(v)).toBe("");
    expect(hoursToMinutes("0")).toBe("0"); expect(hoursToMinutes("7.5")).toBe("450"); expect(hoursToMinutes(" 8 ")).toBe("480");
  });
  it("기본값이 60분을 넘는 분 단위 설정만 시간 단위이고 60분 이하 기본값은 분 단위를 유지한다", () => {
    for (const key of Object.keys(basePolicyFields)) {
      const field = basePolicyFields[key as keyof typeof basePolicyFields];
      if (key.endsWith("Minutes") && field.type === "number") expect(isHourUnit(key), key).toBe(Number(field.default) > 60);
    }
    expect(isHourUnit("breakMinutes")).toBe(false); expect(isHourUnit("halfDayBreakMinutes")).toBe(false); expect(isHourUnit("quarterDayBreakMinutes")).toBe(false);
    // 주 단위 분 설정은 값이 커서 모두 시간 단위다.
    for (const key of ["weeklyRequiredMinutes", "weeklyAlertMinutes"] as const) { expect(isHourUnit(key)).toBe(true); expect(numberSettings[key].max).toBe(10080); }
    expect(Object.keys(hourUnitLabels)).toHaveLength(5);
  });
});
