import { describe, expect, it } from "vitest";
import { active, estimate, parseChange, range } from "./domain";
const base = { kind: "schedule", revision: "v1", reason: "근무 변경", employeeIds: ["a"], from: "2026-11-17", to: "2026-11-18", dayType: "WORKDAY", requiredWorkMinutes: 480, isWorkScheduled: true };
describe("일정 변경 검증", () => {
  it("다중 직원 중복을 제거하며 날짜 종료를 제외한다", () => {
    expect(parseChange({ ...base, employeeIds: ["a", "a", "b"] }).values.employeeIds).toEqual(["a", "b"]);
    expect(active({ effectiveFrom: "2026-11-01", effectiveTo: "2026-11-17" }, "2026-11-17")).toBe(false);
  });
  it.each([{ from: "2026-02-30" }, { to: "2026-11-16" }, { to: "2028-11-17" }, { employeeIds: [] }, { requiredWorkMinutes: -1 }, { requiredWorkMinutes: 1.5 }, { isWorkScheduled: false }, { isWorkScheduled: "false" }, { dayType: "SUNDAY" }, { reason: "" }, { payroll: true }])("잘못된 일정 입력 %j를 거부한다", v => expect(() => parseChange({ ...base, ...v })).toThrow());
  it("필수 시간의 미정과 유급 여부 미정을 유지한다", () => {
    expect(parseChange({ ...base, requiredWorkMinutes: null }).values.requiredWorkMinutes).toBeNull();
    expect(parseChange({ kind: "holiday", revision: "v", reason: "등록", name: "휴일", holidayDate: "2026-11-17", holidayType: "COMPANY", isPaid: null, source: "MANUAL", calendarId: "c" }).values.isPaid).toBeNull();
  });
  it("근무 예정이 없는 휴일에도 근무를 임의 추가하지 않는다", () => expect(parseChange({ ...base, dayType: "HOLIDAY", isWorkScheduled: false, requiredWorkMinutes: 0 }).values.isWorkScheduled).toBe(false));
  it("제외에는 대상과 사유가 필요하다", () => {
    expect(() => parseChange({ kind: "holiday", revision: "v", reason: "제외", remove: true })).toThrow();
    expect(parseChange({ kind: "schedule", revision: "v", reason: "제외", id: "s", remove: true }).remove).toBe(true);
  });
  it("상속된 객체 키를 일정 종류로 받아들이지 않는다", () => expect(() => parseChange({ ...base, kind: "constructor" })).toThrow("허용되지 않은 입력"));
  it("조회 기간이 366일을 초과할 수 없다", () => expect(() => range("2026-01-01", "2027-01-03")).toThrow());
  it("종료일을 포함해 366일까지 허용하고 내부 종료는 다음 날이다", () => {
    expect(range("2028-01-01", "2028-12-31")).toEqual({ from: "2028-01-01", to: "2029-01-01" });
    expect(range("2026-01-01", "2027-01-01")).toEqual({ from: "2026-01-01", to: "2027-01-02" });
    expect(() => range("2026-01-01", "2027-01-02")).toThrow("최대 366일");
  });
  it("시작일과 같은 종료일은 하루 기간이고 종료일이 앞서면 거부한다", () => {
    expect(range("2026-11-17", "2026-11-17")).toEqual({ from: "2026-11-17", to: "2026-11-18" });
    expect(() => range("2026-11-17", "2026-11-16")).toThrow();
    expect(parseChange({ ...base, to: "2026-11-17" }).values).toMatchObject({ from: "2026-11-17", to: "2026-11-18" });
  });
  it("배정 종료일은 포함하고 저장 종료는 다음 날로 둔다", () => {
    const v = parseChange({ kind: "assignment", revision: "v", reason: "배정", employeeId: "e", calendarId: "c", effectiveFrom: "2026-11-01", effectiveTo: "2026-11-30" }).values;
    expect(v).toMatchObject({ effectiveFrom: "2026-11-01", effectiveTo: "2026-12-01" });
    expect(active({ effectiveFrom: "2026-11-01", effectiveTo: "2026-12-01" }, "2026-11-30")).toBe(true);
    expect(active({ effectiveFrom: "2026-11-01", effectiveTo: "2026-12-01" }, "2026-12-01")).toBe(false);
    expect(() => parseChange({ kind: "assignment", revision: "v", reason: "배정", employeeId: "e", calendarId: "c", effectiveFrom: "2026-11-02", effectiveTo: "2026-11-01" })).toThrow("종료일은 시작일 이상");
  });
});
describe("예상 퇴근", () => {
  const input = { now: new Date("2026-11-17T14:00:00+09:00"), state: "WORKING", work: 240, rest: 30, target: 480, requiredRest: 60 };
  it("남은 실근로와 추가 휴게를 합산한다", () => {
    const result = estimate(input);
    expect(result).toMatchObject({ at: "2026-11-17T09:30:00.000Z", remaining: 240, additionalBreak: 30 });
  });
  it("진행 중 휴게도 이미 경과한 휴게만 제외한다", () => expect(estimate({ ...input, state: "ON_BREAK", rest: 45 }).additionalBreak).toBe(15));
  it("목표 초과·충분한 휴게에 음수 시간을 만들지 않는다", () => expect(estimate({ ...input, work: 500, rest: 90 })).toMatchObject({ remaining: 0, additionalBreak: 0, at: input.now.toISOString() }));
  it.each(["NOT_STARTED", "FINISHED"])("%s에는 시각을 확정하지 않는다", state => expect(estimate({ ...input, state }).at).toBeNull());
  it("반차 휴게 미정·정책 미정은 0분으로 바꾸지 않는다", () => {
    expect(estimate({ ...input, target: 240, requiredRest: null })).toMatchObject({ at: null, remaining: null, additionalBreak: null });
    expect(estimate({ ...input, target: null }).at).toBeNull();
  });
});
