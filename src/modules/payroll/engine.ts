import { defaultSettings, type PolicySettings } from "@/modules/policy/settings";
import * as m from "./money";
/**
 * 월 임금 = 기본급(일할) + 추가 연장수당.
 * 기본급에는 계약 포함 연장시간이 들어 있고, 초과 연장분만 계약 연장 시급(1.5배 포함 최종 단가)으로 추가 지급한다.
 * 야간 연장은 통상시급(연장 시급 ÷ 일반 연장 배율)에 야간 연장 추가 가산 배율을 곱한 금액을 더한다.
 */
export const PAYROLL_ENGINE_VERSION = "payroll-v4-work-policy";
/** 문서 §3·§4.1: 연장 근로는 기본 시급의 150%이며 고정 연장근로수당도 같은 배율로 환산한다. */
export const OVERTIME_RATIO = "1.5";
export type WageSegment = {
  sourceSessionId: string; startedAt: Date; endedAt: Date;
  isOvertime: boolean | null; isNight: boolean | null; isHolidayWork: boolean | null;
  contractId: string | null; policyId: string | null;
  regularMultiplier: string; overtimeMultiplier: string; nightOvertimeMultiplier: string;
  unresolvedReasons: string[];
};
/** 주 의무 근로시간 부족 근거(주 단위 판정). 요일이 아니라 주간 총량으로 부족 시간을 공제한다. */
export type WeeklyBasis = {
  dailyMinutes: number; shortfallMinutes: number;
  weeks: { weekStart: string; weekEnd: string; requiredMinutes: number; creditedMinutes: number; shortfallMinutes: number }[];
  /** 아직 끝나지 않아 판정하지 못한 주의 시작일. */
  pendingWeekStarts: string[];
};
/**
 * 기본급 일할 근거. payableDays = coveredDays − 무급휴가일 − 결근일.
 * 주 의무시간 정책을 쓰는 계산은 결근일 대신 weekly의 부족 시간(분)을 일 기본시간 비율로 추가 공제한다.
 */
export type Proration = { monthDays: number; coveredDays: number; unpaidLeaveDates: string[]; absentDates: string[]; payableDays: number; weekly?: WeeklyBasis };
export type WageInput = {
  segments: WageSegment[]; settings: PolicySettings; includedMinutes: number;
  baseSalary: string | null; overtimeRate: string | null; proration: Proration | null;
  /**
   * 월 통상임금 산정 기준시간(소정근로·주휴 등 유급시간, 시간). 있으면 문서 §3에 따라
   * 기본 시급 = 월 고정급여 ÷ (기준시간 + 고정 연장시간 × 1.5), 연장 시급 = 기본 시급 × 1.5로 파생하고 overtimeRate는 쓰지 않는다.
   * 없으면 종전처럼 계약 연장 시급(overtimeRate)을 사용한다.
   */
  standardHours?: string | null;
  unresolvedReasons: string[];
  warnings?: { code: "BREAK_REQUIREMENT_UNMET" | "WORK_REQUIREMENT_UNMET"; workDate: string; actualMinutes: number; requiredMinutes: number }[];
};
const exactOf = (r: m.Rational) => ({ ...m.exact(r), approx: Number(r.n * BigInt(10000) / r.d) / 10000 });
export function prorationFor(monthDays: number, coveredDays: number, unpaidLeaveDates: string[], absentDates: string[], weekly?: WeeklyBasis): Proration {
  const deducted = new Set([...unpaidLeaveDates, ...absentDates]).size;
  return { monthDays, coveredDays, unpaidLeaveDates, absentDates, payableDays: Math.max(0, coveredDays - deducted), ...(weekly ? { weekly } : {}) };
}
export function calculatePayroll(input: WageInput) {
  const settings = { ...defaultSettings, ...input.settings };
  const reasons = new Set(input.unresolvedReasons);
  const warnings = [...(input.warnings ?? [])];
  reasons.delete("BREAK_REQUIREMENT_UNMET");
  const segments = [...input.segments].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  if (!Number.isInteger(input.includedMinutes) || input.includedMinutes < 0) throw new Error("Invalid included minutes");
  const minutes = (ms: number) => String(ms / 60000);
  const zero = m.ratio(BigInt(0));
  const ot = m.decimal(OVERTIME_RATIO);
  const salary = input.baseSalary === null ? null : m.decimal(input.baseSalary);
  // 기본 시급(통상시급) 파생: 월 고정급여 ÷ (기준시간 + 고정 연장시간 × 1.5). 분수로 정확히 유지한다.
  const derivedBase = input.standardHours != null && salary !== null ? m.div(salary, m.add(m.decimal(input.standardHours), m.mul(m.ratio(BigInt(input.includedMinutes), BigInt(60)), ot))) : null;
  if (input.standardHours != null && derivedBase === null) reasons.add("BASE_SALARY_MISSING");
  const rate = input.standardHours != null ? (derivedBase ? m.mul(derivedBase, ot) : null) : input.overtimeRate === null ? null : m.decimal(input.overtimeRate);
  // 표시·저장용 단가 문자열. 나누어떨어지지 않으면 소수 4자리 버림(금액 계산은 항상 정확 분수를 쓴다).
  const rateText = rate ? (m.terminating(rate) ?? (() => { const scaled = rate.n * BigInt(10000) / rate.d; const text = String(scaled).padStart(5, "0"); return `${text.slice(0, -4)}.${text.slice(-4)}`; })()) : null;
  let actualMs = 0, overtimeMs = 0, nightMs = 0, eligibleMs = 0;
  let overtimeKnown = true, nightKnown = true;
  const lines = segments.map((s, i) => {
    const ms = s.endedAt.getTime() - s.startedAt.getTime();
    if (!Number.isSafeInteger(ms) || ms <= 0 || i && s.startedAt < segments[i - 1].endedAt) throw new Error("Invalid or overlapping wage segments");
    actualMs += ms;
    s.unresolvedReasons.forEach(r => { if (r !== "BREAK_REQUIREMENT_UNMET") reasons.add(r); });
    if (s.isOvertime === null) { overtimeKnown = false; reasons.add("OVERTIME_CLASSIFICATION"); }
    if (s.isOvertime) { overtimeMs += ms; if (s.isNight) nightMs += ms; if (s.isNight === null) { nightKnown = false; reasons.add("NIGHT_CLASSIFICATION"); } }
    if (s.isHolidayWork === null) reasons.add("HOLIDAY_CLASSIFICATION");
    // 휴일근로는 정책의 휴일 가산 비율을 적용한다. 비율이 없으면 금액을 확정하지 않는다.
    if (s.isHolidayWork && settings.holidayPremium === null) reasons.add("HOLIDAY_PREMIUM_UNDECIDED");
    if (s.isHolidayWork && s.isOvertime && settings.holidayInclusion === "UNDECIDED") reasons.add("HOLIDAY_INCLUSION_UNDECIDED");
    // 휴일 연장은 정책이 ‘포괄 포함’일 때만 기본급 포함 연장시간을 사용한다.
    const eligible = s.isOvertime === true && (s.isHolidayWork === false || s.isHolidayWork === true && settings.holidayInclusion === "INCLUDE");
    if (eligible) eligibleMs += ms;
    return { ...s, durationMinutes: minutes(ms), hourlyRate: s.isOvertime ? rateText : null, multiplier: null as string | null, grossAmount: null as string | null, exactAmount: null as { numerator: string; denominator: string } | null, includedMinutes: null as string | null, payableMinutes: null as string | null, additionalAmount: null as string | null, ms, eligible, amount: null as m.Rational | null, payableAmount: null as m.Rational | null };
  });
  const inclusionKnown = overtimeKnown && !lines.some(l => l.isOvertime && (l.isHolidayWork === null || l.isHolidayWork && settings.holidayInclusion === "UNDECIDED"));
  const includedMs = Math.min(eligibleMs, input.includedMinutes * 60000);
  // 야간 연장 추가 단가: 통상시급 환산(연장 시급 ÷ 연장 배율) × 추가 가산 배율.
  const nightUnit = (line: (typeof lines)[number]) => rate && settings.nightOvertimeAddition !== null && m.decimal(line.overtimeMultiplier).n > BigInt(0) ? m.mul(m.div(rate, m.decimal(line.overtimeMultiplier)), m.decimal(settings.nightOvertimeAddition)) : null;
  // 휴일 가산 단가: 통상시급 환산(연장 시급 ÷ 연장 배율) × 휴일 가산 비율. 야간 가산과 독립이라 함께 적용된다.
  const holidayUnit = (line: (typeof lines)[number]) => rate && settings.holidayPremium !== null && m.decimal(line.overtimeMultiplier).n > BigInt(0) ? m.mul(m.div(rate, m.decimal(line.overtimeMultiplier)), m.decimal(settings.holidayPremium)) : null;
  // 포함 시간 안에서도 야간·휴일 가산을 별도 지급하므로 일반·야간 연장의 배정 순서는 총액에 영향이 없다(문서 §5.3). ALLOCATION_UNDECIDED 보류를 쓰지 않는다.
  if (settings.rounding === "UNDECIDED") reasons.add("ROUNDING_UNDECIDED");
  if (settings.monthAttribution === "UNDECIDED") reasons.add("MONTH_ATTRIBUTION_UNDECIDED");
  const ordered = [...lines].sort((a, b) => {
    if (settings.allocation === "GENERAL_FIRST" || settings.allocation === "NIGHT_FIRST") {
      const rank = (l: typeof a) => settings.allocation === "NIGHT_FIRST" ? Number(!l.isNight) : Number(Boolean(l.isNight));
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
    }
    return a.startedAt.getTime() - b.startedAt.getTime();
  });
  let remaining = includedMs;
  let additional = zero, payableOvertimeMs = 0;
  let additionalKnown = true;
  for (const line of ordered) {
    if (!line.isOvertime) {
      if (line.isOvertime === false) { line.includedMinutes = "0"; line.payableMinutes = line.durationMinutes; line.additionalAmount = "0"; }
      // 연장이 아닌 근로: 기본급에 포함되며 야간 가산(선택)과 휴일 가산만 통상시급 환산액으로 더한다.
      if (line.isOvertime === false) {
        let extra = zero, applied = false, ok = true;
        const hours = m.ratio(BigInt(line.ms), BigInt(3_600_000));
        if (line.isNight !== false) {
          if (line.isNight === null || settings.nonOvertimeNight === "UNDECIDED" || settings.nonOvertimeNight === "ADD_PREMIUM" && settings.nightPremium === null) { reasons.add("NON_OVERTIME_NIGHT_UNDECIDED"); ok = false; }
          else if (settings.nonOvertimeNight === "ADD_PREMIUM") {
            if (!rate) { reasons.add("OVERTIME_RATE_MISSING"); ok = false; }
            else { extra = m.add(extra, m.mul(m.mul(m.div(rate, m.decimal(line.overtimeMultiplier)), m.decimal(settings.nightPremium!)), hours)); applied = true; }
          }
        }
        if (line.isHolidayWork) {
          const unit = holidayUnit(line);
          if (!unit) { if (!rate) reasons.add("OVERTIME_RATE_MISSING"); ok = false; }
          else { extra = m.add(extra, m.mul(unit, hours)); applied = true; }
        }
        if (!ok) additionalKnown = false;
        else if (applied) { additional = m.add(additional, extra); line.additionalAmount = m.terminating(extra); line.exactAmount = m.exact(extra); line.payableAmount = extra; }
      }
      continue;
    }
    if (!inclusionKnown) continue;
    const included = line.eligible ? Math.min(remaining, line.ms) : 0;
    remaining -= included;
    const payableMs = line.ms - included;
    payableOvertimeMs += payableMs;
    line.includedMinutes = minutes(included);
    line.payableMinutes = m.terminating(m.sub(m.decimal(line.durationMinutes), m.decimal(line.includedMinutes!)));
    // 단가·가산이 필요한 경우에만 누락을 미확정 사유로 올린다. 금액은 0으로 바꾸지 않는다.
    const night = line.isNight === true, holiday = line.isHolidayWork === true;
    const nu = night ? nightUnit(line) : zero, hu = holiday ? holidayUnit(line) : zero;
    if (!rate || (night && !nu) || (holiday && !hu)) {
      line.additionalAmount = null;
      // 포함 시간 안의 야간·휴일 가산도 별도 지급 대상이므로 단가가 없으면 보류한다.
      if (payableMs > 0 || included > 0 && (night || holiday)) {
        additionalKnown = false;
        if (!rate) reasons.add("OVERTIME_RATE_MISSING");
        else if (night && !nu) reasons.add("NIGHT_OVERTIME_ADDITION_UNDECIDED");
        else reasons.add("HOLIDAY_PREMIUM_UNDECIDED");
      }
      continue;
    }
    const perHour = m.add(m.add(rate, nu ?? zero), hu ?? zero);
    line.amount = m.mul(perHour, m.ratio(BigInt(line.ms), BigInt(3_600_000)));
    line.grossAmount = m.terminating(line.amount); line.exactAmount = m.exact(line.amount);
    // 포함 연장시간(기본급에 포함된 1.5배분) 안에서도 야간·휴일 가산은 별도로 지급한다(문서 §5.3).
    line.payableAmount = m.add(m.mul(perHour, m.ratio(BigInt(payableMs), BigInt(3_600_000))), m.mul(m.add(nu ?? zero, hu ?? zero), m.ratio(BigInt(included), BigInt(3_600_000))));
    line.additionalAmount = m.terminating(line.payableAmount);
    additional = m.add(additional, line.payableAmount);
  }
  // 기본급: 계약 월 기본급을 재직·계약 유효 일수에서 무급휴가·결근을 뺀 일수만큼 일할한다.
  const base = salary;
  if (base === null) reasons.add("BASE_SALARY_MISSING");
  let prorated: m.Rational | null = null;
  if (base !== null && input.proration) {
    if (input.proration.monthDays <= 0) throw new Error("Invalid month days");
    const { payableDays, monthDays, weekly } = input.proration;
    // 주간 부족 시간은 일 기본시간 기준으로 일 단위 기본급에서 시간 비례 공제한다. 공제가 지급분을 넘으면 0이다.
    const paidMinutes = weekly ? Math.max(0, payableDays * weekly.dailyMinutes - weekly.shortfallMinutes) : payableDays;
    const perDay = weekly ? weekly.dailyMinutes : 1;
    prorated = m.mul(base, m.ratio(BigInt(paidMinutes), BigInt(monthDays * perDay)));
    if (weekly?.pendingWeekStarts.length) reasons.add("WEEKLY_REQUIRED_PENDING");
  }
  const unresolvedReasons = [...reasons].sort();
  const resolved = unresolvedReasons.length === 0 && prorated !== null && additionalKnown && inclusionKnown;
  const regularPay = prorated ? m.rounded(prorated, settings.rounding) : null;
  const additionalOvertimePay = resolved ? m.rounded(additional, settings.rounding) : null;
  // 월 항목(기본급·추가 연장수당)을 각각 한 번 반올림한 뒤 합산한다.
  const totalCalculatedPay = resolved && regularPay !== null && additionalOvertimePay !== null ? m.terminating(m.add(m.decimal(regularPay), m.decimal(additionalOvertimePay))) : null;
  return {
    engineVersion: PAYROLL_ENGINE_VERSION, status: resolved ? "CALCULATED" as const : "UNRESOLVED" as const,
    actualWorkMinutes: minutes(actualMs),
    regularMinutes: overtimeKnown ? minutes(actualMs - overtimeMs) : null,
    overtimeMinutes: overtimeKnown ? minutes(overtimeMs) : null,
    nightOvertimeMinutes: overtimeKnown && nightKnown ? minutes(nightMs) : null,
    includedOvertimeMinutes: inclusionKnown ? minutes(includedMs) : null,
    // 저장 시 NUMERIC 배정 합계 제약이 정확히 성립하도록 직렬화된 분 값끼리 뺀다.
    payableOvertimeMinutes: inclusionKnown ? m.terminating(m.sub(m.decimal(minutes(overtimeMs)), m.decimal(minutes(includedMs)))) : null,
    // 문서 §3: 기본 시급은 법정 최저임금을 충족해야 한다. 최저시급 정책이 없으면 검증하지 않고(null) 충족으로 취급하지 않는다.
    minimumWage: derivedBase && settings.minimumHourlyWage ? { minimumHourlyWage: settings.minimumHourlyWage, met: derivedBase.n * m.decimal(settings.minimumHourlyWage).d >= m.decimal(settings.minimumHourlyWage).n * derivedBase.d } : null,
    regularPay, additionalOvertimePay, totalCalculatedPay,
    baseSalary: input.baseSalary, overtimeRate: rateText, standardHours: input.standardHours ?? null, derivedBaseHourlyRate: derivedBase ? exactOf(derivedBase) : null, proration: input.proration,
    // 구 계산과의 저장 호환을 위해 고정수당 항목은 항상 0이다(기본급에 포함).
    fixedAllowance: "0",
    unresolvedReasons, warnings,
    lines: lines.map(line => {
      const { ms, amount, payableAmount, eligible, ...output } = line;
      void ms; void amount; void payableAmount; void eligible; void payableOvertimeMs;
      return output;
    }),
  };
}
