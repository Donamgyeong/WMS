import { describe, expect, it } from "vitest";
import { fullDayWindow, leaveWorkdays, LeaveError, parseLeaveInput, partialLeaveWindow } from "./domain";
const base = { employeeId: "e1", leaveType: "ANNUAL", from: "2026-11-09", to: "2026-11-13", note: "개인 사유" };
const policy = { clockInFrom: "08:00:00", dailyWorkMinutes: 480, breakMinutes: 60, halfDayWorkMinutes: 240, quarterDayWorkMinutes: 360 };
const kst = (d: Date) => d.toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }).replace(" ", "T");
describe("휴가 입력 검사", () => {
  it("연차·무급휴가는 기간으로 받고 종료일이 시작일보다 이르면 거절한다", () => {
    expect(parseLeaveInput(base)).toMatchObject({ leaveType: "ANNUAL", leavePart: null, from: "2026-11-09", to: "2026-11-13" });
    expect(parseLeaveInput({ ...base, leaveType: "UNPAID_LEAVE" }).leaveType).toBe("UNPAID_LEAVE");
    expect(() => parseLeaveInput({ ...base, to: "2026-11-08" })).toThrow(LeaveError);
  });
  it("반차·반반차는 하루와 오전/오후가 필수이고 연차에는 시간대를 줄 수 없다", () => {
    expect(() => parseLeaveInput({ ...base, leaveType: "HALF_DAY" })).toThrow(/하루만|오전/);
    expect(() => parseLeaveInput({ ...base, leaveType: "HALF_DAY", leavePart: "AM" })).toThrow(/하루만/);
    expect(parseLeaveInput({ ...base, leaveType: "QUARTER_DAY", leavePart: "PM", to: "2026-11-09" })).toMatchObject({ leavePart: "PM" });
    expect(() => parseLeaveInput({ ...base, leaveType: "QUARTER_DAY", to: "2026-11-09" })).toThrow(/오전 또는 오후/);
    expect(() => parseLeaveInput({ ...base, leavePart: "AM" })).toThrow(/시간대/);
  });
  it("알 수 없는 유형·잘못된 날짜·사유 누락·과도한 기간을 거절한다", () => {
    for (const bad of [{ leaveType: "SICK" }, { from: "2026-02-30" }, { note: " " }, { employeeId: "" }, { from: "2026-01-01", to: "2027-06-01" }]) expect(() => parseLeaveInput({ ...base, ...bad })).toThrow(LeaveError);
    expect(() => parseLeaveInput(null)).toThrow(LeaveError);
  });
});
describe("시간 휴가(2시간 단위, 붙여쓰기)", () => {
  const hourly = { ...base, leaveType: "HOURLY", leavePart: "PM", hours: 4, to: "2026-11-09" };
  it("2·4·6시간만 허용하고 하루·오전/오후가 필수이다", () => {
    for (const h of [2, 4, 6, "6"]) expect(parseLeaveInput({ ...hourly, hours: h })).toMatchObject({ leaveType: "HOURLY", hours: Number(h), leavePart: "PM" });
    for (const h of [0, 1, 3, 8, 10, undefined, "", "abc"]) expect(() => parseLeaveInput({ ...hourly, hours: h })).toThrow(/2·4·6시간/);
    expect(() => parseLeaveInput({ ...hourly, leavePart: undefined })).toThrow(/오전 또는 오후/);
    expect(() => parseLeaveInput({ ...hourly, to: "2026-11-10" })).toThrow(/하루만/);
    expect(() => parseLeaveInput({ ...base, hours: 2 })).toThrow(/시간 휴가에만/);
  });
  it("오전은 출근 시작부터, 오후는 표준 퇴근에서 거슬러 붙여서 계산한다", () => {
    const am = partialLeaveWindow("HOURLY", "AM", "2026-11-13", policy, 6), pm = partialLeaveWindow("HOURLY", "PM", "2026-11-13", policy, 6);
    expect([kst(am.startAt), kst(am.endAt)]).toEqual(["2026-11-13T08:00:00", "2026-11-13T14:00:00"]);
    expect([kst(pm.startAt), kst(pm.endAt)]).toEqual(["2026-11-13T11:00:00", "2026-11-13T17:00:00"]);
    const four = partialLeaveWindow("HOURLY", "PM", "2026-11-13", policy, 4), half = partialLeaveWindow("HALF_DAY", "PM", "2026-11-13", policy);
    expect([four.startAt, four.endAt]).toEqual([half.startAt, half.endAt]);
  });
  it("일 기본 실근로 이상의 시간은 계산하지 않는다", () => {
    expect(() => partialLeaveWindow("HOURLY", "AM", "2026-11-13", { ...policy, dailyWorkMinutes: 360 }, 6)).toThrow(LeaveError);
  });
});
describe("근무일만 휴가로 취급", () => {
  it("주말과 공통 휴일은 기간에서 제외한다", () => {
    const r = leaveWorkdays("2026-11-12", "2026-11-17", [{ holidayDate: "2026-11-16" }], () => undefined);
    expect(r.workdays).toEqual(["2026-11-12", "2026-11-13", "2026-11-17"]);
    expect(r.skipped).toEqual([{ day: "2026-11-14", kind: "DAY_OFF" }, { day: "2026-11-15", kind: "DAY_OFF" }, { day: "2026-11-16", kind: "HOLIDAY" }]);
  });
  it("정책의 휴무 요일을 따른다", () => {
    expect(leaveWorkdays("2026-11-13", "2026-11-15", [], () => [0]).workdays).toEqual(["2026-11-13", "2026-11-14"]);
  });
});
describe("반차 시각 자동 계산 (유연근무 기준)", () => {
  it("반차: 오전은 출근 시작부터 4시간, 오후는 표준 퇴근 4시간 전부터", () => {
    const am = partialLeaveWindow("HALF_DAY", "AM", "2026-11-13", policy), pm = partialLeaveWindow("HALF_DAY", "PM", "2026-11-13", policy);
    expect([kst(am.startAt), kst(am.endAt)]).toEqual(["2026-11-13T08:00:00", "2026-11-13T12:00:00"]);
    expect([kst(pm.startAt), kst(pm.endAt)]).toEqual(["2026-11-13T13:00:00", "2026-11-13T17:00:00"]);
  });
  it("반반차는 2시간이며 정책의 출근 시작·실근로·휴게 값을 따른다", () => {
    const am = partialLeaveWindow("QUARTER_DAY", "AM", "2026-11-13", { ...policy, clockInFrom: "09:30" }), pm = partialLeaveWindow("QUARTER_DAY", "PM", "2026-11-13", { ...policy, clockInFrom: "09:30", breakMinutes: 30 });
    expect([kst(am.startAt), kst(am.endAt)]).toEqual(["2026-11-13T09:30:00", "2026-11-13T11:30:00"]);
    expect([kst(pm.startAt), kst(pm.endAt)]).toEqual(["2026-11-13T16:00:00", "2026-11-13T18:00:00"]);
  });
  it("정책의 반차 실근로가 일 기본 이상이면 계산하지 않는다", () => {
    expect(() => partialLeaveWindow("HALF_DAY", "AM", "2026-11-13", { ...policy, halfDayWorkMinutes: 480 })).toThrow(LeaveError);
  });
  it("연차·무급휴가는 서울 기준 하루 전체로 저장한다", () => {
    const w = fullDayWindow("2026-11-13");
    expect([kst(w.startAt), kst(w.endAt)]).toEqual(["2026-11-13T00:00:00", "2026-11-14T00:00:00"]);
  });
});
