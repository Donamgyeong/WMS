import { describe, it, expect } from "vitest";
import { calculatePayroll, type WageInput, type WageSegment } from "./engine";
import { defaultSettings } from "@/modules/policy/settings";
import { decimal, ratio, exact, rounded, terminating } from "./money";
const settings: WageInput["settings"] = { ...defaultSettings, allocation: "CHRONOLOGICAL", allowanceComparison: "ENSURE_STATUTORY", rounding: "HALF_UP", monthAttribution: "WORK_DATE", nonOvertimeNight: "BASE_ONLY", overtimeApproval: "NOT_REQUIRED" };
function segment(minutes: number, extra: Partial<WageSegment> = {}, offsetMinutes = 0): WageSegment {
  const start = new Date("2026-11-01T09:00:00+09:00").getTime() + offsetMinutes * 60000;
  return { sourceSessionId: "source", startedAt: new Date(start), endedAt: new Date(start + minutes * 60000), isOvertime: false, isNight: false, isHolidayWork: false, hourlyRate: "10000", contractId: "contract", policyId: "policy", regularMultiplier: "1", overtimeMultiplier: "1.5", nightOvertimeMultiplier: "2", unresolvedReasons: [], ...extra };
}
const run = (segments: WageSegment[], extra: Partial<WageInput> = {}) => calculatePayroll({ segments, settings, includedMinutes: 960, fixedAllowance: "0", unresolvedReasons: [], ...extra });
describe("임금 계산", () => {
  it("기본 8시간은 8만원이며 고정수당을 총액에 포함한다", () => {
    const r = run([segment(480)], { fixedAllowance: "200000" });
    expect(r.status).toBe("CALCULATED"); expect(r.regularPay).toBe("80000"); expect(r.totalCalculatedPay).toBe("280000");
  });
  it.each([[false, "30000"], [true, "40000"]] as const)("일반/야간 연장을 중복 없이 계산한다 (%s)", (isNight, expected) => {
    const r = run([segment(120, { isOvertime: true, isNight })]); expect(r.additionalOvertimePay).toBe(expected); expect(r.lines[0].grossAmount).toBe(expected);
  });
  it("실제 연장 20시간은 포함16/추가4를 분리하고 정책 미정이면 금액은 NULL이다", () => {
    const r = run([segment(1200, { isOvertime: true })], { settings: { ...settings, allocation: "UNDECIDED" } });
    expect(r.overtimeMinutes).toBe("1200"); expect(r.actualWorkMinutes).toBe("1200"); expect(r.includedOvertimeMinutes).toBe("960"); expect(r.payableOvertimeMinutes).toBe("240"); expect(r.additionalOvertimePay).toBeNull(); expect(r.totalCalculatedPay).toBeNull();
  });
  it("포괄 포함시간 안에서도 고정수당 부족액을 지급한다", () => {
    const r = run([segment(120, { isOvertime: true })], { fixedAllowance: "10000" });
    expect(r.additionalOvertimePay).toBe("20000"); expect(r.totalCalculatedPay).toBe("30000");
  });
  it("배정 순서에 따라 제외 금액을 계산하고 법정 부족액 이상을 보장한다", () => {
    const segments = [segment(60, { isOvertime: true }), segment(60, { isOvertime: true, isNight: true }, 60)];
    const a = run(segments, { includedMinutes: 60, fixedAllowance: "50000", settings: { ...settings, allocation: "GENERAL_FIRST" } });
    const b = run(segments, { includedMinutes: 60, fixedAllowance: "50000", settings: { ...settings, allocation: "NIGHT_FIRST" } });
    expect(a.additionalOvertimePay).toBe("20000"); expect(b.additionalOvertimePay).toBe("15000");
  });
  it.each([959, 960, 961])("960분 경계 (%s분)", minutes => {
    const r = run([segment(minutes, { isOvertime: true })]); expect(r.includedOvertimeMinutes).toBe(String(Math.min(minutes, 960))); expect(r.payableOvertimeMinutes).toBe(String(Math.max(0, minutes - 960)));
  });
  it("휴일은 독립 가산하고 포괄 제외 선택을 반영한다", () => {
    const r = run([segment(60, { isOvertime: true, isNight: true, isHolidayWork: true })], { fixedAllowance: "50000", settings: { ...settings, holidayMultiplier: "1.5", holidayCombination: "ADD_PREMIUM", holidayInclusion: "EXCLUDE" } });
    expect(r.lines[0].multiplier).toBe("2.5"); expect(r.includedOvertimeMinutes).toBe("0"); expect(r.additionalOvertimePay).toBe("25000");
  });
  it("휴일/야간/연장 분류와 시급 누락을 0으로 바꾸지 않는다", () => {
    const r = run([segment(60, { isOvertime: null, isNight: null, isHolidayWork: null, hourlyRate: null })]);
    expect(r.status).toBe("UNRESOLVED"); expect(r.regularPay).toBeNull(); expect(r.overtimeMinutes).toBeNull(); expect(r.totalCalculatedPay).toBeNull();
  });
  it("기록된 미정 사유나 승인 대기만 있어도 최종 금액을 보류한다", () => {
    const r = run([segment(60, { unresolvedReasons: ["OVERTIME_APPROVAL_PENDING"] })]); expect(r.totalCalculatedPay).toBeNull();
  });
  it("휴게 부족은 경고로 남기고 기록된 실근로를 계산하며 다른 미정 사유는 유지한다", () => {
    const warning = { code: "BREAK_REQUIREMENT_UNMET" as const, workDate: "2026-11-01", actualMinutes: 0, requiredMinutes: 60 };
    const calculated = run([segment(60)], { unresolvedReasons: [warning.code], warnings: [warning] });
    expect(calculated.status).toBe("CALCULATED"); expect(calculated.totalCalculatedPay).toBe("10000"); expect(calculated.unresolvedReasons).toEqual([]); expect(calculated.warnings).toEqual([warning]);
    const pending = run([segment(60, { unresolvedReasons: [warning.code, "OVERTIME_APPROVAL_PENDING"] })], { warnings: [warning] });
    expect(pending.status).toBe("UNRESOLVED"); expect(pending.totalCalculatedPay).toBeNull(); expect(pending.unresolvedReasons).toEqual(["OVERTIME_APPROVAL_PENDING"]);
  });
  it("반올림은 구간마다 하지 않고 월 항목 합계에서 한다", () => {
    const r = run([segment(1, { hourlyRate: "10" }), segment(1, { hourlyRate: "10" }, 1), segment(1, { hourlyRate: "10" }, 2)]);
    expect(r.lines[0].grossAmount).toBeNull(); expect(r.lines[0].exactAmount).toEqual({ numerator: "1", denominator: "6" }); expect(r.regularPay).toBe("1");
  });
  it("밀리초와 긴 소수 시급도 정확한 금액 근거를 보존한다", () => {
    const r = run([segment(1 / 60000, { hourlyRate: "12345.123456789" })]);
    expect(r.lines[0].exactAmount).toEqual({ numerator: "4115041152263", denominator: "1200000000000000" }); expect(r.regularPay).toBe("0");
  });
  it("중복 근로 구간은 거절하며 동일 입력 계산은 결정적이다", () => {
    expect(() => run([segment(60), segment(60)])).toThrow(); expect(run([segment(60)])).toEqual(run([segment(60)]));
  });
});
it("정확한 십진수·분수와 반올림", () => {
  expect(terminating(decimal("12000.123456789"))).toBe("12000.123456789"); expect(exact(ratio(BigInt(2), BigInt(6)))).toEqual({ numerator: "1", denominator: "3" });
  expect(rounded(ratio(BigInt(3), BigInt(2)), "FLOOR")).toBe("1"); expect(rounded(ratio(BigInt(3), BigInt(2)), "HALF_UP")).toBe("2"); expect(rounded(ratio(BigInt(1), BigInt(3)), "UNDECIDED")).toBeNull();
});
