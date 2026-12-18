import { describe, expect, it } from "vitest";
import { aggregate, calculate, weekStartOf, type DayContext } from "./engine";
import type { Event } from "@/modules/attendance/domain";

const at = (s: string) => new Date(`${s}+09:00`);
const events = (...pairs: [Event["eventType"], string][]): Event[] => pairs.map(([eventType, time], i) => ({ id: String(i), eventType, occurredAt: at(time), source: "PC" }));
const day = (date: string, extra: Partial<DayContext> = {}): DayContext => ({ date, policyId: "p1", policyVersion: 1, requiredMinutes: 480, holiday: false, halfDay: false, requiredBreakMinutes: 60, ...extra });

describe("주 40시간 초과 연장 (문서 §4.1)", () => {
  // 2026-11-14 토요일 9~14시(실근로 5시간). 같은 주 앞선 소정 근로 분은 weekPriorRegularMinutes로 넘긴다.
  const saturday = events(["CLOCK_IN", "2026-11-14T09:00:00"], ["CLOCK_OUT", "2026-11-14T14:00:00"]);
  const weekly = (prior: number | null | undefined, days = [day("2026-11-14")]) => calculate({ events: saturday, asOf: at("2027-01-02T12:00:00"), days, nightEndHour: 6, weekPriorRegularMinutes: prior });

  it("주 40시간을 채운 뒤의 근무는 전부 연장이다", () => {
    const r = weekly(2400);
    expect(r.segments.every(s => s.isOvertime === true)).toBe(true);
    expect(r.unresolvedReasons).not.toContain("WEEKLY_OVERTIME_BASIS_UNAVAILABLE");
  });
  it("주 40시간에 도달하는 지점에서 구간을 나눈다", () => {
    const r = weekly(2400 - 120);
    expect(r.segments.map(s => [s.durationMinutes, s.isOvertime])).toEqual([[120, false], [180, true]]);
  });
  it("40시간 미만이면 일 8시간 이내 근무는 연장이 아니다", () => {
    expect(weekly(1800).segments.every(s => s.isOvertime === false)).toBe(true);
  });
  it("휴일근로는 주 40시간 판정에서 제외하고 휴일 플래그로만 구분한다", () => {
    const r = weekly(2400, [day("2026-11-14", { holiday: true, requiredMinutes: 0, overtimeThresholdMinutes: 480 })]);
    expect(r.segments.every(s => s.isOvertime === false && s.isHolidayWork === true)).toBe(true);
  });
  it("앞선 근로 분을 알 수 없으면(주 시작일 미정) 미확정 사유를 남긴다", () => {
    expect(weekly(null).unresolvedReasons).toContain("WEEKLY_OVERTIME_BASIS_UNAVAILABLE");
  });
  it("주 판정 입력이 없으면 종전 일 기준 판정이다", () => {
    const r = weekly(undefined);
    expect(r.segments.every(s => s.isOvertime === false)).toBe(true);
    expect(r.unresolvedReasons).not.toContain("WEEKLY_OVERTIME_BASIS_UNAVAILABLE");
  });
});

it("7일 집계에서만 주 연장 12시간 초과를 표시한다", () => {
  const seg = (start: string, end: string) => ({ startedAt: at(start), endedAt: end ? at(end) : at(start), durationMinutes: 0, isOvertime: true, isNight: false, isHolidayWork: false, unresolvedReasons: [] as string[] });
  const sessions = [{ id: "s", workDate: "2026-11-10", calculationVersion: 1, calculation: { unresolvedReasons: [], segments: [seg("2026-11-10T09:00:00", "2026-11-10T22:30:00")] } as unknown as ReturnType<typeof calculate> }];
  const week = { key: "w", start: at("2026-11-09T00:00:00"), end: at("2026-11-16T00:00:00") };
  expect(aggregate(sessions, [week], "WORK_DATE")[0].exceedsWeeklyOvertimeLimit).toBe(true);
  expect(aggregate(sessions, [{ ...week, end: at("2026-12-09T00:00:00") }], "WORK_DATE")[0].exceedsWeeklyOvertimeLimit).toBe(false);
});

describe("주 시작일 계산", () => {
  // 2026-11-14 토, 2026-11-15 일, 2026-11-09 월
  it.each<[string, number, string]>([["2026-11-14", 1, "2026-11-09"], ["2026-11-15", 1, "2026-11-09"], ["2026-11-09", 1, "2026-11-09"], ["2026-11-14", 0, "2026-11-08"], ["2026-11-14", 6, "2026-11-14"], ["2026-11-01", 1, "2026-10-26"]])("%s 주 시작 요일 %i는 %s", (date, startsOn, expected) => expect(weekStartOf(date, startsOn)).toBe(expected));
  it("미확정 연장이 있으면 주 연장 한도 초과 여부는 null이다", () => {
    const seg = { startedAt: at("2026-11-10T09:00:00"), endedAt: at("2026-11-10T10:00:00"), durationMinutes: 60, isOvertime: null, isNight: false, isHolidayWork: false, unresolvedReasons: [] as string[] };
    const sessions = [{ id: "s", workDate: "2026-11-10", calculationVersion: 1, calculation: { unresolvedReasons: [], segments: [seg] } as unknown as ReturnType<typeof calculate> }];
    expect(aggregate(sessions, [{ key: "w", start: at("2026-11-09T00:00:00"), end: at("2026-11-16T00:00:00") }], "WORK_DATE")[0].exceedsWeeklyOvertimeLimit).toBeNull();
  });
});

describe("파트타임 주 소정근로시간 초과 (문서 §6.2)", () => {
  const saturday = events(["CLOCK_IN", "2026-11-14T09:00:00"], ["CLOCK_OUT", "2026-11-14T12:00:00"]);
  const run = (prior: number, weeklyLimitMinutes?: number) => calculate({ events: saturday, asOf: at("2027-01-02T12:00:00"), days: [day("2026-11-14")], nightEndHour: 6, weekPriorRegularMinutes: prior, weeklyLimitMinutes });
  it("계약 주 소정근로시간(1440분)을 채우면 40시간 미만이어도 이후 근무는 연장이다", () => {
    expect(run(1440, 1440).segments.every(s => s.isOvertime === true)).toBe(true);
    expect(run(1440).segments.every(s => s.isOvertime === false)).toBe(true);
  });
  it("법정 40시간보다 큰 소정근로시간은 법정 한도로 제한한다", () => {
    expect(run(2400, 3000).segments.every(s => s.isOvertime === true)).toBe(true);
  });
});
