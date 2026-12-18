import { describe, it, expect } from "vitest";
import { scaleForSchedule } from "./schedule";

describe("파트타임 소정근로 비율 환산 (문서 §6.1)", () => {
  it("주 5일(2400분)은 100%로 그대로다", () => {
    expect(scaleForSchedule("209", 960, 2400)).toEqual({ standardHours: "209", fixedOvertimeMinutes: 960 });
  });
  it.each([[1920, "167.2", 768], [1440, "125.4", 576], [960, "83.6", 384], [480, "41.8", 192]])("주 %i분(%s) 비율로 기준시간·고정 연장시간을 환산한다", (weekly, hours, minutes) => {
    expect(scaleForSchedule("209", 960, weekly)).toEqual({ standardHours: hours, fixedOvertimeMinutes: minutes });
  });
  it("소수 기준시간도 정확히 환산한다", () => {
    expect(scaleForSchedule("208.5", 960, 1440)).toEqual({ standardHours: "125.1", fixedOvertimeMinutes: 576 });
  });
  it("분 또는 소수로 정확히 떨어지지 않으면 반올림하지 않고 거부한다", () => {
    expect(() => scaleForSchedule("209", 960, 1000)).toThrow("소수");
    expect(() => scaleForSchedule("209", 961, 1440)).toThrow("분 단위");
    expect(() => scaleForSchedule("209", 960, 1)).toThrow();
  });
  it("범위를 벗어난 소정근로시간을 거부한다", () => {
    for (const w of [0, 2401, -1, 1.5]) expect(() => scaleForSchedule("209", 960, w)).toThrow();
  });
});
