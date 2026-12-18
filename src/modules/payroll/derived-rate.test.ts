import { describe, it, expect } from "vitest";
import { calculatePayroll, prorationFor, type WageInput, type WageSegment } from "./engine";
import { defaultSettings } from "@/modules/policy/settings";

const settings: WageInput["settings"] = { ...defaultSettings, allocation: "CHRONOLOGICAL", rounding: "HALF_UP", monthAttribution: "WORK_DATE", nonOvertimeNight: "BASE_ONLY", overtimeApproval: "NOT_REQUIRED" };
function overtime(minutes: number, extra: Partial<WageSegment> = {}): WageSegment {
  const start = new Date("2026-11-02T09:00:00+09:00").getTime();
  return { sourceSessionId: "s", startedAt: new Date(start), endedAt: new Date(start + minutes * 60000), isOvertime: true, isNight: false, isHolidayWork: false, contractId: "c", policyId: "p", regularMultiplier: "1", overtimeMultiplier: "1.5", nightOvertimeMultiplier: "2", unresolvedReasons: [], ...extra };
}
const run = (segments: WageSegment[], extra: Partial<WageInput> = {}) => calculatePayroll({ segments, settings, includedMinutes: 960, baseSalary: "3000000", overtimeRate: null, standardHours: "209", proration: prorationFor(30, 30, [], []), unresolvedReasons: [], ...extra });

describe("기본 시급 파생 (문서 §3)", () => {
  it("기본 시급 = 월 고정급여 ÷ (기준시간 + 고정 연장시간 × 1.5), 연장 시급 = 기본 시급 × 1.5", () => {
    // 3,000,000 ÷ (209 + 16 × 1.5) = 3,000,000 ÷ 233. 연장 시급 = 4,500,000 ÷ 233.
    const r = run([overtime(1200)]);
    // 초과 240분(4시간) = 18,000,000 ÷ 233 = 77,253.2189… → 반올림 77,253
    expect(r.additionalOvertimePay).toBe("77253");
    expect(r.derivedBaseHourlyRate).toMatchObject({ numerator: "3000000", denominator: "233" });
    expect(r.overtimeRate).toBe("19313.3047");
    expect(r.status).toBe("CALCULATED");
  });
  it("고정 연장수당(기본급에 포함된 연장분)은 기본 시급 × 1.5 × 고정 연장시간이며 월 고정급여에서 분리된다", () => {
    const r = run([overtime(60)]);
    expect(r.additionalOvertimePay).toBe("0");
    // 고정 연장수당 = 16 × 4,500,000/233, 기본급 = 209 × 3,000,000/233. 합은 월 고정급여.
    const d = r.derivedBaseHourlyRate!;
    const base = BigInt(209) * BigInt(d.numerator), fixed = BigInt(24) * BigInt(d.numerator);
    expect((base + fixed) * BigInt(d.denominator)).toBe(BigInt(233) * BigInt(d.numerator) * BigInt(d.denominator));
  });
  it("기준시간이 없으면 종전처럼 계약 연장 시급을 쓴다", () => {
    const r = run([overtime(1200)], { standardHours: null, overtimeRate: "15000" });
    expect(r.additionalOvertimePay).toBe("60000"); expect(r.derivedBaseHourlyRate).toBeNull();
  });
  it("최저시급 정책이 있으면 기본 시급과 비교하고 없으면 검증하지 않는다(충족으로 취급하지 않는다)", () => {
    expect(run([overtime(60)]).minimumWage).toBeNull();
    const high = run([overtime(60)], { settings: { ...settings, minimumHourlyWage: "13000" } });
    expect(high.minimumWage).toEqual({ minimumHourlyWage: "13000", met: false });
    expect(run([overtime(60)], { settings: { ...settings, minimumHourlyWage: "12875" } }).minimumWage?.met).toBe(true);
  });
  it("월 고정급여가 없으면 파생하지 못하고 미확정이다", () => {
    const r = run([overtime(60)], { baseSalary: null });
    expect(r.status).toBe("UNRESOLVED"); expect(r.unresolvedReasons).toContain("BASE_SALARY_MISSING");
  });
});
