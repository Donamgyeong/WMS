import { describe, it, expect } from "vitest";
import { computeWeeklyShortfall, weekStartsFor, type WeeklyInput } from "./weekly";
import { computeProration } from "./proration";
import { calculatePayroll, prorationFor } from "./engine";
import { defaultSettings } from "@/modules/policy/settings";

const credit = { ANNUAL: 480, HALF_DAY: 240, QUARTER_DAY: 120 };
const day = (d: string, h: number) => [d, h * 60] as const;
// 2026-11-02(월)~11-08(일) 한 주. 월요일 시작, 일요일 휴무, 토요일은 근무 요일(선택).
const run = (worked: Array<readonly [string, number]>, extra: Partial<WeeklyInput> = {}) => computeWeeklyShortfall({
  from: "2026-11-01", to: "2026-12-01", weekStartsOn: 1, requiredMinutes: 2400, dailyMinutes: 480, restWeekdays: [0], holidays: [],
  isCovered: () => true, workedMinutes: new Map(worked), leaves: [], leaveCredit: credit, today: "2026-12-05", ...extra,
});
const week = (r: ReturnType<typeof run>, start = "2026-11-02") => r.weeks.find(w => w.weekStart === start)!;
const monFri = ["02", "03", "04", "05", "06"].map(d => day(`2026-11-${d}`, 8));
const leave = (type: string, d: string) => ({ leaveType: type, startAt: new Date(`${d}T00:00:00+09:00`), endAt: new Date(`${d}T23:00:00+09:00`) });

describe("주 의무 근로시간 부족 판정", () => {
  it("평일에 주 의무시간을 채우면 토요일 무기록도 부족이 아니다", () => {
    expect(week(run(monFri)).shortfallMinutes).toBe(0);
  });
  it("월~목만 근무하면 금·토와 무관하게 8시간 부족이다", () => {
    expect(week(run(monFri.slice(0, 4))).shortfallMinutes).toBe(480);
  });
  it("하루 일부만 부족하면 그만큼만 부족이다", () => {
    expect(week(run([...monFri.slice(0, 4), day("2026-11-06", 6)])).shortfallMinutes).toBe(120);
  });
  it("토요일 근무로 평일 부족을 채운다", () => {
    expect(week(run([...monFri.slice(0, 4), day("2026-11-07", 8)])).shortfallMinutes).toBe(0);
  });
  it("일 기본시간 초과분은 다른 날 부족을 채우지 못한다", () => {
    expect(week(run([day("2026-11-02", 12), ...monFri.slice(1, 4)])).shortfallMinutes).toBe(480);
  });
  it("공휴일은 의무시간에서 빼고 그날 근무는 인정하지 않는다", () => {
    const r = run(monFri.slice(1), { holidays: [{ holidayDate: "2026-11-02" }] });
    expect(week(r)).toMatchObject({ requiredMinutes: 1920, creditedMinutes: 1920, shortfallMinutes: 0 });
  });
  it("의무 근무일이 아닌 토요일 공휴일은 의무시간을 줄이지 않는다", () => {
    expect(week(run(monFri.slice(0, 4), { holidays: [{ holidayDate: "2026-11-07" }] })).shortfallMinutes).toBe(480);
  });
  it("유급휴가는 인정하고 반차·반반차는 휴가 시간만큼 인정한다", () => {
    expect(week(run(monFri.slice(0, 3), { leaves: [leave("ANNUAL", "2026-11-05"), leave("ANNUAL", "2026-11-06")] })).shortfallMinutes).toBe(0);
    expect(week(run([...monFri.slice(0, 4), day("2026-11-06", 4)], { leaves: [leave("HALF_DAY", "2026-11-06")] })).shortfallMinutes).toBe(0);
    expect(week(run([...monFri.slice(0, 4), day("2026-11-06", 2)], { leaves: [leave("QUARTER_DAY", "2026-11-06")] })).shortfallMinutes).toBe(240);
  });
  it("시간 휴가는 저장된 휴가 구간(2·4·6시간)만큼 근로로 인정한다", () => {
    const hourly = (hours: number) => ({ leaveType: "HOURLY", startAt: new Date("2026-11-06T08:00:00+09:00"), endAt: new Date(`2026-11-06T${String(8 + hours).padStart(2, "0")}:00:00+09:00`) });
    expect(week(run([...monFri.slice(0, 4), day("2026-11-06", 6)], { leaves: [hourly(2)] })).shortfallMinutes).toBe(0);
    expect(week(run([...monFri.slice(0, 4), day("2026-11-06", 2)], { leaves: [hourly(6)] })).shortfallMinutes).toBe(0);
    expect(week(run([...monFri.slice(0, 4), day("2026-11-06", 2)], { leaves: [hourly(2)] })).shortfallMinutes).toBe(240);
  });
  it("무급휴가는 의무시간에서 빼 이중 공제하지 않는다", () => {
    const leaves = [{ leaveType: "UNPAID_LEAVE", startAt: new Date("2026-11-06T00:00:00+09:00"), endAt: new Date("2026-11-07T00:00:00+09:00") }];
    expect(week(run(monFri.slice(0, 4), { leaves })).shortfallMinutes).toBe(0);
  });
  it("재직·계약 밖의 날은 의무시간에서 뺀다(주 중 입사)", () => {
    const r = run(monFri.slice(3), { isCovered: d => d >= "2026-11-05" });
    expect(week(r)).toMatchObject({ requiredMinutes: 960, shortfallMinutes: 0 });
  });
  it("끝나지 않은 주와 종료되지 않은 기록이 있는 주는 판정 전으로 둔다", () => {
    expect(run(monFri, { today: "2026-11-08" }).pendingWeekStarts).toContain("2026-11-02");
    expect(run(monFri, { today: "2026-11-09" }).pendingWeekStarts).not.toContain("2026-11-02");
    expect(run(monFri, { incompleteDates: new Set(["2026-11-03"]) }).pendingWeekStarts).toContain("2026-11-02");
  });
  it("주의 마지막 날이 속한 월에 귀속한다", () => {
    expect(weekStartsFor("2026-11-01", "2026-12-01", 1)[0]).toBe("2026-10-26");
    expect(weekStartsFor("2026-11-01", "2026-12-01", 1).at(-1)).toBe("2026-11-23");
  });
});

describe("기본급 공제 반영", () => {
  const settings = { ...defaultSettings, rounding: "HALF_UP" as const, allocation: "CHRONOLOGICAL" as const, monthAttribution: "WORK_DATE" as const, nonOvertimeNight: "BASE_ONLY" as const };
  const pay = (proration: ReturnType<typeof prorationFor>) => calculatePayroll({ segments: [], settings, includedMinutes: 960, baseSalary: "3000000", overtimeRate: "15000", proration, unresolvedReasons: [] });
  const weekly = (m: number, pending: string[] = []) => ({ dailyMinutes: 480, shortfallMinutes: m, weeks: [], pendingWeekStarts: pending });
  it("부족 시간은 일 단위 기본급을 시간 비례로 공제한다", () => {
    // 월 30일, 하루 100,000원. 8시간 부족 = 100,000원, 2시간 부족 = 25,000원.
    expect(pay(prorationFor(30, 30, [], [], weekly(480))).regularPay).toBe("2900000");
    expect(pay(prorationFor(30, 30, [], [], weekly(120))).regularPay).toBe("2975000");
    expect(pay(prorationFor(30, 30, [], [], weekly(0))).regularPay).toBe("3000000");
  });
  it("판정 전 주가 있으면 확정하지 않는다", () => {
    const r = pay(prorationFor(30, 30, [], [], weekly(0, ["2026-11-23"])));
    expect(r.status).toBe("UNRESOLVED"); expect(r.unresolvedReasons).toContain("WEEKLY_REQUIRED_PENDING"); expect(r.totalCalculatedPay).toBeNull();
  });
  it("주 의무시간 정책이 없으면 종전 결과(일 단위 결근, weekly 근거 없음)와 같다", () => {
    expect(pay(prorationFor(30, 30, [], ["2026-11-02"])).regularPay).toBe("2900000");
    expect(prorationFor(30, 30, [], [])).not.toHaveProperty("weekly");
  });
  it("computeProration은 주간 정책에서 결근일을 만들지 않고 토요일 무기록을 공제하지 않는다", () => {
    const base = { from: "2026-11-01", to: "2026-12-01", contract: { effectiveFrom: "2020-01-01", effectiveTo: null }, hiredAt: "2020-01-01", terminatedAt: null, restWeekdays: [0], holidays: [], leaves: [], today: "2026-12-05", workDates: new Set<string>() };
    const worked = new Map<string, number>();
    for (let d = new Date("2026-10-26T00:00:00Z"); d < new Date("2026-12-01T00:00:00Z"); d = new Date(d.getTime() + 86_400_000)) if ([1, 2, 3, 4, 5].includes(d.getUTCDay())) worked.set(d.toISOString().slice(0, 10), 480);
    const p = computeProration({ ...base, weekly: { weekStartsOn: 1, requiredMinutes: 2400, dailyMinutes: 480, workedMinutes: worked, leaveCredit: credit, contracts: [base.contract] } });
    expect(p.absentDates).toEqual([]);
    expect(p.weekly?.shortfallMinutes).toBe(0); expect(p.payableDays).toBe(30);
  });
});
