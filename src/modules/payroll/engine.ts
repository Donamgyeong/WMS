import { defaultSettings, type PolicySettings } from "@/modules/policy/settings";
import * as m from "./money";
export const PAYROLL_ENGINE_VERSION = "payroll-v2-contract-rate";
export type WageSegment = {
  sourceSessionId: string; startedAt: Date; endedAt: Date;
  isOvertime: boolean | null; isNight: boolean | null; isHolidayWork: boolean | null;
  hourlyRate: string | null; contractId: string | null; policyId: string | null;
  regularMultiplier: string; overtimeMultiplier: string; nightOvertimeMultiplier: string;
  unresolvedReasons: string[];
};
export type WageInput = {
  segments: WageSegment[]; settings: PolicySettings; includedMinutes: number;
  fixedAllowance: string | null; unresolvedReasons: string[];
  warnings?: { code: "BREAK_REQUIREMENT_UNMET" | "WORK_REQUIREMENT_UNMET"; workDate: string; actualMinutes: number; requiredMinutes: number }[];
};
export function calculatePayroll(input: WageInput) {
  const settings = { ...defaultSettings, ...input.settings };
  const reasons = new Set(input.unresolvedReasons);
  const warnings = [...(input.warnings ?? [])];
  reasons.delete("BREAK_REQUIREMENT_UNMET");
  const segments = [...input.segments].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  if (!Number.isInteger(input.includedMinutes) || input.includedMinutes < 0) throw new Error("Invalid included minutes");
  const minutes = (ms: number) => String(ms / 60000);
  const zero = m.ratio(BigInt(0));
  let regular = zero, statutory = zero, excluded = zero;
  let actualMs = 0, overtimeMs = 0, nightMs = 0, eligibleMs = 0;
  let overtimeKnown = true, nightKnown = true, regularKnown = true;
  const lines = segments.map((s, i) => {
    const ms = s.endedAt.getTime() - s.startedAt.getTime();
    if (!Number.isSafeInteger(ms) || ms <= 0 || i && s.startedAt < segments[i - 1].endedAt) throw new Error("Invalid or overlapping wage segments");
    actualMs += ms;
    s.unresolvedReasons.forEach(r => { if (r !== "BREAK_REQUIREMENT_UNMET") reasons.add(r); });
    if (s.isOvertime === null) { overtimeKnown = false; regularKnown = false; reasons.add("OVERTIME_CLASSIFICATION"); }
    if (s.isOvertime) { overtimeMs += ms; if (s.isNight) nightMs += ms; if (s.isNight === null) nightKnown = false; }
    if (s.hourlyRate === null) reasons.add("HOURLY_RATE_MISSING");
    if (s.isHolidayWork === null) reasons.add("HOLIDAY_CLASSIFICATION");
    let multiplier: m.Rational | null = s.isOvertime === null ? null : s.isOvertime ? (s.isNight === null ? null : m.decimal(s.isNight ? s.nightOvertimeMultiplier : s.overtimeMultiplier)) : m.decimal(s.regularMultiplier);
    if (s.isOvertime && s.isNight === null) reasons.add("NIGHT_CLASSIFICATION");
    if (!s.isOvertime && s.isNight !== false) {
      if (s.isNight === null || settings.nonOvertimeNight === "UNDECIDED" || settings.nonOvertimeNight === "ADD_PREMIUM" && settings.nightPremium === null) { multiplier = null; reasons.add("NON_OVERTIME_NIGHT_UNDECIDED"); }
      else if (settings.nonOvertimeNight === "ADD_PREMIUM") multiplier = multiplier && m.add(multiplier, m.decimal(settings.nightPremium!));
    }
    if (s.isHolidayWork) {
      if (settings.holidayMultiplier === null || settings.holidayCombination === "UNDECIDED") { multiplier = null; reasons.add("HOLIDAY_MULTIPLIER_UNDECIDED"); }
      else multiplier = multiplier && m.add(multiplier, m.sub(m.decimal(settings.holidayMultiplier), m.ratio(BigInt(1))));
      if (s.isOvertime && settings.holidayInclusion === "UNDECIDED") reasons.add("HOLIDAY_INCLUSION_UNDECIDED");
    }
    if (s.isHolidayWork === null) multiplier = null;
    const amount = multiplier && s.hourlyRate ? m.mul(m.mul(m.decimal(s.hourlyRate), multiplier), m.ratio(BigInt(ms), BigInt(3_600_000))) : null;
    if (!s.isOvertime && s.isOvertime !== null) {
      if (!amount) regularKnown = false; else regular = m.add(regular, amount);
    }
    if (s.isOvertime && amount) statutory = m.add(statutory, amount);
    const eligible = s.isOvertime === true && (s.isHolidayWork === false || s.isHolidayWork === true && settings.holidayInclusion === "INCLUDE");
    if (eligible) eligibleMs += ms;
    return { ...s, durationMinutes: minutes(ms), multiplier: multiplier ? m.terminating(multiplier) : null, grossAmount: amount ? m.terminating(amount) : null, exactAmount: amount ? m.exact(amount) : null, includedMinutes: null as string | null, payableMinutes: null as string | null, additionalAmount: null as string | null, ms, amount, eligible };
  });
  const inclusionKnown = overtimeKnown && !lines.some(l => l.isOvertime && (l.isHolidayWork === null || l.isHolidayWork && settings.holidayInclusion === "UNDECIDED"));
  const includedMs = Math.min(eligibleMs, input.includedMinutes * 60000);
  if (settings.allocation === "UNDECIDED") reasons.add("ALLOCATION_UNDECIDED");
  if (settings.allowanceComparison === "UNDECIDED") reasons.add("ALLOWANCE_COMPARISON_UNDECIDED");
  if (settings.rounding === "UNDECIDED") reasons.add("ROUNDING_UNDECIDED");
  if (input.fixedAllowance === null) reasons.add("FIXED_ALLOWANCE_MISSING");
  if (settings.monthAttribution === "UNDECIDED") reasons.add("MONTH_ATTRIBUTION_UNDECIDED");
  const ordered = [...lines].sort((a, b) => {
    if (settings.allocation === "GENERAL_FIRST" || settings.allocation === "NIGHT_FIRST") {
      const rank = (l: typeof a) => settings.allocation === "NIGHT_FIRST" ? Number(!l.isNight) : Number(Boolean(l.isNight));
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
    }
    return a.startedAt.getTime() - b.startedAt.getTime();
  });
  let remaining = includedMs;
  for (const line of ordered) {
    if (!line.isOvertime) { if (line.isOvertime === false) { line.includedMinutes = "0"; line.payableMinutes = line.durationMinutes; line.additionalAmount = "0"; } continue; }
    if (!inclusionKnown || settings.allocation === "UNDECIDED") continue;
    const included = line.eligible ? Math.min(remaining, line.ms) : 0;
    remaining -= included;
    line.includedMinutes = minutes(included);
    // Serialized NUMERIC minute values must satisfy the DB allocation identity exactly.
    line.payableMinutes = m.terminating(m.sub(m.decimal(line.durationMinutes), m.decimal(line.includedMinutes!)));
    if (line.amount) {
      const payable = m.mul(line.amount, m.ratio(BigInt(line.ms - included), BigInt(line.ms)));
      excluded = m.add(excluded, payable); line.additionalAmount = m.terminating(payable);
    }
  }
  // Never waive a statutory shortfall merely because the time falls in the fixed allowance.
  const fixed = input.fixedAllowance === null ? null : m.decimal(input.fixedAllowance);
  const extra = fixed ? m.max(excluded, m.max(zero, m.sub(statutory, fixed))) : null;
  const unresolvedReasons = [...reasons].sort();
  const resolved = unresolvedReasons.length === 0 && regularKnown && extra !== null;
  const regularPay = regularKnown ? m.rounded(regular, settings.rounding) : null;
  const additionalOvertimePay = resolved ? m.rounded(extra!, settings.rounding) : null;
  const fixedPay = fixed ? m.rounded(fixed, settings.rounding) : null;
  // Round monthly components once, then sum basic + contractual fixed allowance + additional.
  const totalCalculatedPay = resolved && regularPay !== null && additionalOvertimePay !== null ? m.terminating(m.add(m.add(m.decimal(regularPay), m.decimal(additionalOvertimePay)), m.decimal(fixedPay!))) : null;
  return {
    engineVersion: PAYROLL_ENGINE_VERSION, status: resolved ? "CALCULATED" as const : "UNRESOLVED" as const,
    actualWorkMinutes: minutes(actualMs),
    regularMinutes: overtimeKnown ? minutes(actualMs - overtimeMs) : null,
    overtimeMinutes: overtimeKnown ? minutes(overtimeMs) : null,
    nightOvertimeMinutes: overtimeKnown && nightKnown ? minutes(nightMs) : null,
    includedOvertimeMinutes: inclusionKnown ? minutes(includedMs) : null,
    payableOvertimeMinutes: inclusionKnown ? m.terminating(m.sub(m.decimal(minutes(overtimeMs)), m.decimal(minutes(includedMs)))) : null,
    regularPay, additionalOvertimePay, totalCalculatedPay,
    fixedAllowance: fixedPay,
    grossPay: totalCalculatedPay,
    statutoryOvertime: m.exact(statutory), excludedOvertime: m.exact(excluded), allowanceShortfall: fixed ? m.exact(m.max(zero, m.sub(statutory, fixed))) : null,
    unresolvedReasons, warnings,
    lines: lines.map(line => {
      const { ms, amount, eligible, ...output } = line;
      void ms; void amount; void eligible;
      return output;
    }),
  };
}
