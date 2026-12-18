import { describe, it, expect } from "vitest";
import { calculatePayroll, prorationFor, type WageInput, type WageSegment } from "./engine";
import { computeProration } from "./proration";
import { defaultSettings } from "@/modules/policy/settings";
import { decimal, ratio, exact, rounded, terminating } from "./money";
const settings: WageInput["settings"] = { ...defaultSettings, allocation: "CHRONOLOGICAL", rounding: "HALF_UP", monthAttribution: "WORK_DATE", nonOvertimeNight: "BASE_ONLY", overtimeApproval: "NOT_REQUIRED" };
function segment(minutes: number, extra: Partial<WageSegment> = {}, offsetMinutes = 0): WageSegment {
  const start = new Date("2026-11-01T09:00:00+09:00").getTime() + offsetMinutes * 60000;
  return { sourceSessionId: "source", startedAt: new Date(start), endedAt: new Date(start + minutes * 60000), isOvertime: false, isNight: false, isHolidayWork: false, contractId: "contract", policyId: "policy", regularMultiplier: "1", overtimeMultiplier: "1.5", nightOvertimeMultiplier: "2", unresolvedReasons: [], ...extra };
}
const full = prorationFor(30, 30, [], []);
const run = (segments: WageSegment[], extra: Partial<WageInput> = {}) => calculatePayroll({ segments, settings, includedMinutes: 960, baseSalary: "3000000", overtimeRate: "15000", proration: full, unresolvedReasons: [], ...extra });
describe("기본급 + 초과 연장 임금", () => {
  it("연장이 없으면 기본급만 지급한다", () => {
    const r = run([segment(480)]);
    expect(r.status).toBe("CALCULATED"); expect(r.regularPay).toBe("3000000"); expect(r.additionalOvertimePay).toBe("0"); expect(r.totalCalculatedPay).toBe("3000000"); expect(r.fixedAllowance).toBe("0");
  });
  it("실제 연장 20시간은 포함 16시간·추가 4시간이며 초과분에만 연장 시급을 곱한다", () => {
    const r = run([segment(1200, { isOvertime: true })]);
    expect(r.overtimeMinutes).toBe("1200"); expect(r.includedOvertimeMinutes).toBe("960"); expect(r.payableOvertimeMinutes).toBe("240");
    expect(r.additionalOvertimePay).toBe("60000"); expect(r.totalCalculatedPay).toBe("3060000");
  });
  it.each([[959, "0"], [960, "0"], [961, "250"]])("포함 960분 경계 (%s분 → 추가 %s원)", (minutes, pay) => {
    const r = run([segment(minutes, { isOvertime: true })]); expect(r.additionalOvertimePay).toBe(pay);
    expect(r.includedOvertimeMinutes).toBe(String(Math.min(minutes, 960))); expect(r.payableOvertimeMinutes).toBe(String(Math.max(0, minutes - 960)));
  });
  it("계약에 포함 연장시간이 다르면 그 값을 쓴다", () => {
    const r = run([segment(180, { isOvertime: true })], { includedMinutes: 60 }); expect(r.payableOvertimeMinutes).toBe("120"); expect(r.additionalOvertimePay).toBe("30000");
  });
  it("야간 연장은 통상시급(연장 시급÷1.5) × 0.5를 더한다", () => {
    const r = run([segment(60, { isOvertime: true, isNight: true })], { includedMinutes: 0 });
    // 15000 + 15000/1.5*0.5 = 20000
    expect(r.additionalOvertimePay).toBe("20000"); expect(r.lines[0].additionalAmount).toBe("20000"); expect(r.nightOvertimeMinutes).toBe("60");
  });
  it("야간 가산 배율이 정책에서 미정이면 야간 추가 지급 금액을 확정하지 않는다", () => {
    const r = run([segment(60, { isOvertime: true, isNight: true })], { includedMinutes: 0, settings: { ...settings, nightOvertimeAddition: null } });
    expect(r.status).toBe("UNRESOLVED"); expect(r.unresolvedReasons).toContain("NIGHT_OVERTIME_ADDITION_UNDECIDED"); expect(r.additionalOvertimePay).toBeNull(); expect(r.totalCalculatedPay).toBeNull();
  });
  it("포함 시간 안의 야간 연장도 야간 추가 가산(통상시급 × 0.5)을 별도 지급한다", () => {
    const r = run([segment(60, { isOvertime: true, isNight: true })]);
    expect(r.status).toBe("CALCULATED"); expect(r.includedOvertimeMinutes).toBe("60"); expect(r.payableOvertimeMinutes).toBe("0"); expect(r.additionalOvertimePay).toBe("5000");
    const undecided = run([segment(60, { isOvertime: true, isNight: true })], { settings: { ...settings, nightOvertimeAddition: null } });
    expect(undecided.unresolvedReasons).toContain("NIGHT_OVERTIME_ADDITION_UNDECIDED"); expect(undecided.additionalOvertimePay).toBeNull();
  });
  it("일반·야간 연장이 섞여도 야간 가산을 별도 지급하므로 배정 순서는 총액에 영향이 없다", () => {
    const segments = [segment(60, { isOvertime: true }), segment(60, { isOvertime: true, isNight: true }, 60)];
    for (const allocation of ["GENERAL_FIRST", "NIGHT_FIRST", "CHRONOLOGICAL", "UNDECIDED"] as const) {
      const r = run(segments, { includedMinutes: 60, settings: { ...settings, allocation } });
      expect(r.additionalOvertimePay).toBe("20000"); expect(r.unresolvedReasons).not.toContain("ALLOCATION_UNDECIDED");
    }
  });
  it("배정 순서 미정이어도 연장 종류가 하나뿐이면 계산한다", () => {
    const r = run([segment(1200, { isOvertime: true })], { settings: { ...settings, allocation: "UNDECIDED" } });
    expect(r.status).toBe("CALCULATED"); expect(r.additionalOvertimePay).toBe("60000");
  });
  it("기본급·연장 시급 누락은 0원이 아니라 미확정이다", () => {
    const noSalary = run([segment(60)], { baseSalary: null }); expect(noSalary.regularPay).toBeNull(); expect(noSalary.totalCalculatedPay).toBeNull(); expect(noSalary.unresolvedReasons).toContain("BASE_SALARY_MISSING");
    const noRate = run([segment(1200, { isOvertime: true })], { overtimeRate: null }); expect(noRate.additionalOvertimePay).toBeNull(); expect(noRate.unresolvedReasons).toContain("OVERTIME_RATE_MISSING");
    const within = run([segment(60, { isOvertime: true })], { overtimeRate: null }); expect(within.status).toBe("CALCULATED");
  });
  describe("휴일근로 가산", () => {
    const holiday = { ...settings, holidayPremium: "0.5", holidayInclusion: "EXCLUDE" as const };
    it("연장이 아닌 휴일근로는 통상시급(연장 시급÷1.5) × 가산 비율을 추가 지급한다", () => {
      // 통상시급 10000 × 0.5 × 2시간 = 10000
      const r = run([segment(120, { isHolidayWork: true })], { settings: holiday });
      expect(r.status).toBe("CALCULATED"); expect(r.additionalOvertimePay).toBe("10000"); expect(r.totalCalculatedPay).toBe("3010000"); expect(r.lines[0].additionalAmount).toBe("10000");
    });
    it("가산 비율은 정책값을 따르고 0이면 가산하지 않는다", () => {
      expect(run([segment(120, { isHolidayWork: true })], { settings: { ...holiday, holidayPremium: "1" } }).additionalOvertimePay).toBe("20000");
      expect(run([segment(120, { isHolidayWork: true })], { settings: { ...holiday, holidayPremium: "0" } }).additionalOvertimePay).toBe("0");
    });
    it("휴일 연장은 연장 시급에 휴일 가산(·야간 가산)을 더하며 ‘포괄 제외’면 포함 시간을 쓰지 않는다", () => {
      const r = run([segment(60, { isOvertime: true, isHolidayWork: true })], { settings: holiday });
      // 15000 + 10000 × 0.5 = 20000, 포함 960분이 있어도 휴일 연장은 포함 제외
      expect(r.includedOvertimeMinutes).toBe("0"); expect(r.additionalOvertimePay).toBe("20000");
      const night = run([segment(60, { isOvertime: true, isNight: true, isHolidayWork: true })], { settings: holiday });
      // 15000 + 야간 5000 + 휴일 5000 = 25000
      expect(night.additionalOvertimePay).toBe("25000");
    });
    it("‘포괄 포함’이면 휴일 연장도 포함 시간을 먼저 사용하고 가산도 포함된다", () => {
      const r = run([segment(60, { isOvertime: true, isHolidayWork: true })], { settings: { ...holiday, holidayInclusion: "INCLUDE" } });
      expect(r.includedOvertimeMinutes).toBe("60"); expect(r.payableOvertimeMinutes).toBe("0"); expect(r.additionalOvertimePay).toBe("5000");
    });
    it("가산 비율이나 휴일 연장 포괄 포함 여부가 미정이면 금액을 확정하지 않는다", () => {
      const noPremium = run([segment(60, { isHolidayWork: true })], { settings: { ...holiday, holidayPremium: null } });
      expect(noPremium.unresolvedReasons).toContain("HOLIDAY_PREMIUM_UNDECIDED"); expect(noPremium.totalCalculatedPay).toBeNull();
      const noInclusion = run([segment(60, { isOvertime: true, isHolidayWork: true })], { settings: { ...holiday, holidayInclusion: "UNDECIDED" } });
      expect(noInclusion.unresolvedReasons).toContain("HOLIDAY_INCLUSION_UNDECIDED"); expect(noInclusion.additionalOvertimePay).toBeNull();
    });
    it("휴일이 아닌 근로에는 휴일 가산을 적용하지 않는다", () => {
      expect(run([segment(120)], { settings: holiday }).additionalOvertimePay).toBe("0");
    });
  });
  it("분류 누락과 승인 대기는 금액을 보류한다", () => {
    expect(run([segment(60, { isOvertime: null, isNight: null, isHolidayWork: null })]).totalCalculatedPay).toBeNull();
    expect(run([segment(60, { unresolvedReasons: ["OVERTIME_APPROVAL_PENDING"] })]).totalCalculatedPay).toBeNull();
  });
  it("휴게 부족은 경고로 남기고 다른 미정 사유는 유지한다", () => {
    const warning = { code: "BREAK_REQUIREMENT_UNMET" as const, workDate: "2026-11-01", actualMinutes: 0, requiredMinutes: 60 };
    const ok = run([segment(60)], { unresolvedReasons: [warning.code], warnings: [warning] });
    expect(ok.status).toBe("CALCULATED"); expect(ok.unresolvedReasons).toEqual([]); expect(ok.warnings).toEqual([warning]);
    expect(run([segment(60, { unresolvedReasons: [warning.code, "OVERTIME_APPROVAL_PENDING"] })]).unresolvedReasons).toEqual(["OVERTIME_APPROVAL_PENDING"]);
  });
  it("중복 근로 구간은 거절하며 동일 입력 계산은 결정적이다", () => {
    expect(() => run([segment(60), segment(60)])).toThrow(); expect(run([segment(60)])).toEqual(run([segment(60)]));
  });
});
describe("기본급 일할", () => {
  it("재직·계약 일수와 무급·결근 일수만큼 기본급을 일할한다", () => {
    const r = run([segment(60)], { proration: prorationFor(30, 20, ["2026-11-10"], ["2026-11-11"]) });
    expect(r.proration?.payableDays).toBe(18); expect(r.regularPay).toBe("1800000"); expect(r.totalCalculatedPay).toBe("1800000");
  });
  it("원 미만은 정책 반올림을 월 기본급에 한 번 적용한다", () => {
    const r = run([segment(60)], { baseSalary: "3000000", proration: prorationFor(31, 10, [], []) });
    expect(r.regularPay).toBe("967742");
  });
  it("같은 날짜가 무급과 결근에 중복되어도 한 번만 공제한다", () => {
    expect(prorationFor(30, 30, ["2026-11-03"], ["2026-11-03"]).payableDays).toBe(29);
  });
  const base = { from: "2026-11-01", to: "2026-12-01", contract: { effectiveFrom: "2020-01-01", effectiveTo: null }, hiredAt: "2020-01-01", terminatedAt: null, holidays: [], workDates: new Set<string>(), leaves: [], today: "2026-12-05" };
  it("입사일 이후만 재직 일수로 센다", () => {
    const p = computeProration({ ...base, hiredAt: "2026-11-16", workDates: new Set(["2026-11-16"]) });
    expect(p.monthDays).toBe(30); expect(p.coveredDays).toBe(15);
  });
  it("퇴사일은 포함하고 계약 종료일은 제외한다", () => {
    expect(computeProration({ ...base, terminatedAt: "2026-11-10", workDates: new Set(["2026-11-02"]) }).coveredDays).toBe(10);
    expect(computeProration({ ...base, contract: { effectiveFrom: "2020-01-01", effectiveTo: "2026-11-10" } }).coveredDays).toBe(9);
  });
  it("근무일에 기록·승인 휴가가 없으면 결근이며 휴일·주말·오늘 이후는 제외한다", () => {
    const worked = new Set(["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"]);
    const p = computeProration({ ...base, holidays: [{ holidayDate: "2026-11-09" }], workDates: worked, today: "2026-11-12", leaves: [{ leaveType: "ANNUAL", startAt: new Date("2026-11-10T00:00:00+09:00"), endAt: new Date("2026-11-11T00:00:00+09:00") }] });
    // 11/2~11/6 근무, 11/9 공휴일, 11/10 연차, 11/11 결근 (11/12 이후는 미확정)
    expect(p.absentDates).toEqual(["2026-11-11"]); expect(p.payableDays).toBe(29);
  });
  it("승인된 무급휴가·휴직일은 결근과 별개로 공제한다", () => {
    const p = computeProration({ ...base, workDates: new Set(), today: "2026-11-02", leaves: [{ leaveType: "UNPAID_LEAVE", startAt: new Date("2026-11-03T00:00:00+09:00"), endAt: new Date("2026-11-06T00:00:00+09:00") }] });
    expect(p.unpaidLeaveDates).toEqual(["2026-11-03", "2026-11-04", "2026-11-05"]); expect(p.payableDays).toBe(27);
  });
});
it("정확한 십진수·분수와 반올림", () => {
  expect(terminating(decimal("12000.123456789"))).toBe("12000.123456789"); expect(exact(ratio(BigInt(2), BigInt(6)))).toEqual({ numerator: "1", denominator: "3" });
  expect(rounded(ratio(BigInt(3), BigInt(2)), "FLOOR")).toBe("1"); expect(rounded(ratio(BigInt(3), BigInt(2)), "HALF_UP")).toBe("2"); expect(rounded(ratio(BigInt(1), BigInt(3)), "UNDECIDED")).toBeNull();
});
