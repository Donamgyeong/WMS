import { describe, it, expect } from "vitest";
import { calculatePayroll, prorationFor, type WageInput, type WageSegment } from "./engine";
import { defaultSettings } from "@/modules/policy/settings";

const settings: WageInput["settings"] = { ...defaultSettings, allocation: "CHRONOLOGICAL", rounding: "HALF_UP", monthAttribution: "WORK_DATE", nonOvertimeNight: "BASE_ONLY", overtimeApproval: "NOT_REQUIRED", holidayPremium: "0.5", holidayInclusion: "INCLUDE" };
function segment(minutes: number, extra: Partial<WageSegment> = {}, offsetMinutes = 0): WageSegment {
  const start = new Date("2026-11-01T09:00:00+09:00").getTime() + offsetMinutes * 60000;
  return { sourceSessionId: "source", startedAt: new Date(start), endedAt: new Date(start + minutes * 60000), isOvertime: true, isNight: false, isHolidayWork: false, contractId: "contract", policyId: "policy", regularMultiplier: "1", overtimeMultiplier: "1.5", nightOvertimeMultiplier: "2", unresolvedReasons: [], ...extra };
}
const run = (segments: WageSegment[], extra: Partial<WageInput> = {}) => calculatePayroll({ segments, settings, includedMinutes: 960, baseSalary: "3000000", overtimeRate: "15000", proration: prorationFor(30, 30, [], []), unresolvedReasons: [], ...extra });
// 연장 시급 15000(1.5배 포함) → 통상시급 10000. 야간 추가 = 10000 × 0.5 = 5000/h, 휴일 가산 = 10000 × 0.5 = 5000/h.

describe("포함 연장시간 안의 야간·휴일 가산 (문서 §5.3)", () => {
  it("포함과 초과에 걸친 야간 구간은 전 구간에 야간 가산, 초과분에만 연장 시급을 지급한다", () => {
    // 포함 60분 중 30분만 남은 상태: 앞선 일반 연장 30분 + 야간 연장 60분, 포함 60분.
    const r = run([segment(30), segment(60, { isNight: true }, 30)], { includedMinutes: 60 });
    // 포함 60분(일반 30 + 야간 30) → 야간 30분 가산 2500. 초과 야간 30분 → 연장 7500 + 가산 2500.
    expect(r.additionalOvertimePay).toBe("12500");
    const night = r.lines[1];
    expect(night.includedMinutes).toBe("30"); expect(night.payableMinutes).toBe("30");
  });
  it("포함 안의 야간 휴일 연장은 두 가산을 모두 지급한다", () => {
    const r = run([segment(60, { isNight: true, isHolidayWork: true })]);
    expect(r.additionalOvertimePay).toBe("10000");
  });
  it("휴일 연장 포괄 제외는 포함 시간을 쓰지 않고 연장 시급과 가산을 모두 지급한다", () => {
    const r = run([segment(60, { isHolidayWork: true })], { settings: { ...settings, holidayInclusion: "EXCLUDE" } });
    expect(r.includedOvertimeMinutes).toBe("0"); expect(r.additionalOvertimePay).toBe("20000");
  });
  it("포함 안의 휴일 연장도 휴일 가산 비율이 없으면 확정하지 않는다", () => {
    const r = run([segment(60, { isHolidayWork: true })], { settings: { ...settings, holidayPremium: null } });
    expect(r.unresolvedReasons).toContain("HOLIDAY_PREMIUM_UNDECIDED"); expect(r.additionalOvertimePay).toBeNull(); expect(r.totalCalculatedPay).toBeNull();
  });
  it("포함 안의 야간 연장도 연장 시급이 없으면 확정하지 않고 일반 연장만이면 영향이 없다", () => {
    const night = run([segment(60, { isNight: true })], { overtimeRate: null });
    expect(night.unresolvedReasons).toContain("OVERTIME_RATE_MISSING"); expect(night.additionalOvertimePay).toBeNull();
    const general = run([segment(60)], { overtimeRate: null });
    expect(general.status).toBe("CALCULATED"); expect(general.additionalOvertimePay).toBe("0");
  });
});
