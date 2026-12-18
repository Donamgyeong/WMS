import { describe, it, expect } from "vitest";
import { calculatePayroll, prorationFor, type WageInput, type WageSegment } from "./engine";
import { defaultSettings, workPolicyDefaults } from "@/modules/policy/settings";

// 문서 §4.4 근로 유형별 지급 배율. 기본 시급 10,000원 기준(월 고정급여 = 2,330,000 ÷ 233 = 10,000, 기준시간 209 + 고정 연장 16시간 × 1.5).
// 배율은 근로시간 임금과 가산수당의 합계다. 일반 1.0배·휴일 1.0배분은 월 고정급여(기본급·유급휴일 임금)에 포함되므로 추가 지급액은 (배율 − 1.0)이다.
const settings: WageInput["settings"] = { ...defaultSettings, ...workPolicyDefaults, rounding: "HALF_UP", monthAttribution: "WORK_DATE", holidayInclusion: "EXCLUDE" } as WageInput["settings"];
function seg(extra: Partial<WageSegment>): WageSegment {
  const start = new Date("2026-11-02T09:00:00+09:00").getTime();
  return { sourceSessionId: "s", startedAt: new Date(start), endedAt: new Date(start + 3_600_000), isOvertime: false, isNight: false, isHolidayWork: false, contractId: "c", policyId: "p", regularMultiplier: "1", overtimeMultiplier: "1.5", nightOvertimeMultiplier: "2", unresolvedReasons: [], ...extra };
}
// 포함 연장시간 0분으로 두어 연장 구간 1시간이 전부 추가 지급 대상이 되도록 한다. 기준시간 209만으로 기본 시급 10,000이 되도록 월 고정급여는 2,090,000.
const hourly = (s: WageSegment) => Number(calculatePayroll({ segments: [s], settings, includedMinutes: 0, baseSalary: "2090000", overtimeRate: null, standardHours: "209", proration: prorationFor(30, 30, [], []), unresolvedReasons: [] }).additionalOvertimePay);

describe("근로 유형별 지급 배율 (문서 §4.4)", () => {
  // [유형, 구간, 총 배율, 추가 지급액]. 연장이 아닌 근로의 1.0배분은 월 고정급여에 포함되어 가산분만 추가 지급하고,
  // 연장 구간은 기본급 포함 시간 0분 기준에서 연장 시급(1.5배)부터 전액 추가 지급한다.
  it.each<[string, Partial<WageSegment>, number, number]>([
    ["일반근로", {}, 1.0, 0],
    ["연장근로", { isOvertime: true }, 1.5, 15000],
    ["일반 야간근로", { isNight: true }, 1.5, 5000],
    ["연장 및 야간근로", { isOvertime: true, isNight: true }, 2.0, 20000],
    ["휴일근로 8시간 이내", { isHolidayWork: true }, 1.5, 5000],
    ["휴일근로 8시간 초과분", { isHolidayWork: true, isOvertime: true }, 2.0, 20000],
    ["휴일 및 야간근로 8시간 이내", { isHolidayWork: true, isNight: true }, 2.0, 10000],
    ["휴일 및 야간근로 8시간 초과분", { isHolidayWork: true, isNight: true, isOvertime: true }, 2.5, 25000],
  ])("%s는 총 %s배", (_name, extra, multiplier, additional) => {
    const paid = hourly(seg(extra));
    expect(paid).toBe(additional);
    // 총 배율 = (추가 지급액 + 기본급에 포함된 1.0배분) ÷ 기본 시급. 연장 구간은 기본급에 포함된 시간이 없다.
    expect((paid + (extra.isOvertime ? 0 : 10000)) / 10000).toBe(multiplier);
  });
});
