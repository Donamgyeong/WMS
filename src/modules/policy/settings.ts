/** Versioned administrator choices. No unresolved policy acquires an implicit default. */
export const choices = {
  allocation: { label: "포괄 포함시간 배정", options: { UNDECIDED: "미정", CHRONOLOGICAL: "근로 발생 순서", GENERAL_FIRST: "일반 연장 우선", NIGHT_FIRST: "야간 연장 우선" } },
  allowanceComparison: { label: "고정수당·산정수당 비교", options: { UNDECIDED: "미정", ENSURE_STATUTORY: "포괄 제외액과 산정수당 부족액 중 큰 금액 추가 지급" } },
  halfDayOvertime: { label: "반차일 연장 기준", options: { UNDECIDED: "미정", AFTER_FOUR_HOURS: "반차 의무 실근로 초과 (기본 4시간)", AFTER_EIGHT_HOURS: "일 기본 실근로 초과 (기본 8시간)" } },
  overtimeApproval: { label: "연장근무 승인", options: { UNDECIDED: "미정", NOT_REQUIRED: "별도 승인 없이 실제 연장 반영", REQUIRED: "승인 필요 (승인 기능 연결 전 확정 보류)" } },
  quarterDayOvertime: { label: "반반차일 연장 기준", options: { UNDECIDED: "미정", AFTER_SIX_HOURS: "반반차 의무 실근로 초과 (기본 6시간)", AFTER_EIGHT_HOURS: "일 기본 실근로 초과 (기본 8시간)" } },
  holidayInclusion: { label: "휴일 연장 포괄 포함", options: { UNDECIDED: "미정", INCLUDE: "포괄 포함", EXCLUDE: "포괄 제외" } },
  holidayCombination: { label: "휴일 배율 적용 방식", options: { UNDECIDED: "미정", ADD_PREMIUM: "일반·연장 배율에 (휴일 배율−1) 가산" } },
  nonOvertimeNight: { label: "연장이 아닌 야간근로", options: { UNDECIDED: "미정", BASE_ONLY: "기본 배율 적용", ADD_PREMIUM: "기본 배율에 야간 가산 배율 추가" } },
  rounding: { label: "금액 반올림 (월 항목 합계별 원 단위)", options: { UNDECIDED: "미정", FLOOR: "원 미만 버림", HALF_UP: "원 미만 반올림", CEIL: "원 미만 올림" } },
  monthAttribution: { label: "월 정산 귀속", options: { UNDECIDED: "미정", WORK_DATE: "출근일 기준", ACTUAL_TIME: "실제 근로 시각 기준" } },
  correctionApproval: { label: "근태 정정 승인", options: { UNDECIDED: "미정", REQUIRED: "관리자 승인 필요", NOT_REQUIRED: "별도 승인 불필요" } },
  holidaySource: { label: "공휴일 수집", options: { UNDECIDED: "미정", MANUAL: "관리자 등록", EXTERNAL: "HuDy API 연동" } },
  taxScope: { label: "세금·공제 범위", options: { UNDECIDED: "미정", GROSS_ONLY: "세전 근로 산정액만 계산", EXTERNAL: "세금·공제 외부 처리" } },
} as const;
// Labels are shared by validation and the existing settings form.

export const numberSettings = {
  nightEndHour: { label: "야간 종료 시각 (0~22시, 빈칸 미정)", min: 0, max: 22 },
  halfDayBreakMinutes: { label: "반차 휴게시간 (분, 빈칸 미정)", min: 0, max: 1440 },
  quarterDayBreakMinutes: { label: "반반차 휴게시간 (분, 기본 30, 빈칸 미정)", min: 0, max: 1440 },
  weekStartsOn: { label: "주 시작일 (0=일요일, 1=월요일, 빈칸 미정)", min: 0, max: 6 },
  weeklyRequiredMinutes: { label: "주 의무 근로시간 (분, 예: 2400, 빈칸 미정)", min: 1, max: 10080 },
  weeklyAlertMinutes: { label: "주간 경보 기준 (분, 빈칸 미정)", min: 1, max: 10080 },
} as const;
export const decimalSettings = {
  holidayMultiplier: "휴일 배율 (기본 1 포함, 빈칸 미정)",
  nightPremium: "비연장 야간 가산 배율 (빈칸 미정)",
  holidayPremium: "휴일근로 가산 비율 (예: 0.5 = 통상시급의 50% 추가, 0은 가산 없음, 빈칸 미정)",
  minimumHourlyWage: "법정 최저시급 (원, 기본 시급 검증용, 빈칸 미정)",
  nightOvertimeAddition: "야간 연장 추가 가산 배율 (기본 0.5, 22시 이후 연장분에 통상시급 기준 추가, 빈칸 미정)",
} as const;
/** 값이 생략된 소수 설정의 기본값. 빈 문자열·null을 명시하면 미정이다. */
const decimalDefaults: Partial<Record<keyof typeof decimalSettings, string>> = { nightOvertimeAddition: "0.5" };
export type PolicySettings = { [K in keyof typeof choices]: keyof (typeof choices)[K]["options"] } & { [K in keyof typeof numberSettings]: number | null } & { [K in keyof typeof decimalSettings]: string | null } & { restWeekdays: number[]; weeklyHolidayWeekdays: number[] };
/** 휴무 요일(0=일요일~6=토요일). 기존 정책에는 값이 없으므로 종전 규칙인 토·일을 기본으로 한다. */
export const DEFAULT_REST_WEEKDAYS: readonly number[] = [0, 6];
/** 정기 주휴 요일(0=일요일). 근로 정책 문서 §4.3: 정기 주휴일은 일요일이며 법정 유급휴일이라 근무하면 휴일근로다. 생략하면 일요일, 빈 배열은 주휴일 없음이다. 토요일은 지정하지 않는 한 휴무일일 뿐 휴일근로가 아니다. */
export const DEFAULT_WEEKLY_HOLIDAY_WEEKDAYS: readonly number[] = [0];
export const weekdayLabels = ["일", "월", "화", "수", "목", "금", "토"] as const;
/** 값이 생략된 숫자 설정의 기본값. 빈 문자열·null을 명시하면 미정이다. */
const numberDefaults: Partial<Record<keyof typeof numberSettings, number>> = { quarterDayBreakMinutes: 30 };
export const defaultSettings = { ...Object.fromEntries([...Object.keys(choices).map(k => [k, "UNDECIDED"]), ...Object.keys(numberSettings).map(k => [k, numberDefaults[k as keyof typeof numberSettings] ?? null]), ...Object.keys(decimalSettings).map(k => [k, decimalDefaults[k as keyof typeof decimalSettings] ?? null])]), restWeekdays: [...DEFAULT_REST_WEEKDAYS], weeklyHolidayWeekdays: [...DEFAULT_WEEKLY_HOLIDAY_WEEKDAYS] } as PolicySettings;
/**
 * 근로 정책 문서(docs/work-policy.md)가 확정한 신규 정책 입력 기본값. 문서 §4.2·§4.4·§5.3·§7 기준.
 * parseSettings의 생략 기본값(defaultSettings)과 분리한다: 이미 저장된 정책의 의미는 바꾸지 않고, 새 정책·새 버전 등록 화면의 초기값으로만 쓴다.
 */
/**
 * holidayPremium 0.5는 통상시급의 추가 가산분이다. 휴일 8시간 이내는 1.0+0.5=1.5배이고, 8시간 초과분은 연장 시급(1.5배)에 같은 가산을 더해 2.0배가 되어 §4.4와 일치한다.
 * overtimeApproval·allocation은 사용자가 문서 기준(§5.3·§7)으로 확정했다(2026-12-18).
 */
export const workPolicyDefaults: Partial<PolicySettings> = {
  nightEndHour: 6, nonOvertimeNight: "ADD_PREMIUM", nightPremium: "0.5", nightOvertimeAddition: "0.5", holidayPremium: "0.5",
  // 주 시작일은 문서가 직접 정하지 않았다. 정기 주휴일이 일요일(§4.3)이므로 월요일 시작을 신규 정책의 입력 기본값으로 둔다(확인 필요).
  weekStartsOn: 1, weeklyHolidayWeekdays: [0], allocation: "CHRONOLOGICAL", holidayInclusion: "EXCLUDE", overtimeApproval: "NOT_REQUIRED",
};
export class PolicySettingsError extends Error {}
export function parseSettings(input: unknown): PolicySettings {
  if (input === undefined) return { ...defaultSettings };
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new PolicySettingsError("정책 설정을 확인하세요.");
  const raw = input as Record<string, unknown>;
  const result = { ...defaultSettings } as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!Object.hasOwn(defaultSettings, key)) throw new PolicySettingsError(`알 수 없는 정책: ${key}`);
  }
  const rest = raw.restWeekdays ?? [...DEFAULT_REST_WEEKDAYS];
  if (!Array.isArray(rest) || rest.length > 6 || rest.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw new PolicySettingsError("휴무 요일을 확인하세요. 모든 요일을 휴무로 지정할 수 없습니다.");
  result.restWeekdays = [...new Set(rest as number[])].sort((a, b) => a - b);
  // 생략하면 일요일이되, 휴무 요일이 아니면 주휴일로 보지 않는다(휴일근로와 소정근로가 겹치는 모순을 막는다). 명시한 주휴 요일은 반드시 휴무 요일이어야 한다.
  const restDays = result.restWeekdays as number[];
  const explicitHoliday = raw.weeklyHolidayWeekdays !== undefined;
  const weeklyHoliday = raw.weeklyHolidayWeekdays ?? DEFAULT_WEEKLY_HOLIDAY_WEEKDAYS.filter(d => restDays.includes(d));
  if (!Array.isArray(weeklyHoliday) || weeklyHoliday.length > 7 || weeklyHoliday.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw new PolicySettingsError("주휴 요일을 확인하세요.");
  if (explicitHoliday && (weeklyHoliday as number[]).some(d => !restDays.includes(d))) throw new PolicySettingsError("주휴 요일은 휴무 요일 중에서 선택하세요.");
  result.weeklyHolidayWeekdays = [...new Set(weeklyHoliday as number[])].sort((a, b) => a - b);
  for (const [key, definition] of Object.entries(choices)) {
    const value = raw[key] ?? "UNDECIDED";
    if (typeof value !== "string" || !Object.hasOwn(definition.options, value)) throw new PolicySettingsError(`${definition.label}을 확인하세요.`);
    result[key] = value;
  }
  for (const [key, definition] of Object.entries(numberSettings)) {
    const value = raw[key];
    if (value === undefined && key in numberDefaults) { result[key] = numberDefaults[key as keyof typeof numberDefaults]; continue; }
    if (value == null || value === "") { result[key] = null; continue; }
    const n = typeof value === "number" || typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isInteger(n) || n < definition.min || n > definition.max) throw new PolicySettingsError(`${definition.label}을 확인하세요.`);
    result[key] = n;
  }
  for (const [key, label] of Object.entries(decimalSettings)) {
    const value = raw[key];
    if (value === undefined && key in decimalDefaults) { result[key] = decimalDefaults[key as keyof typeof decimalDefaults]; continue; }
    if (value == null || value === "") { result[key] = null; continue; }
    if (typeof value !== "string" || value.length > 30 || !/^\d+(\.\d+)?$/.test(value) || Number(value) > (key === "minimumHourlyWage" ? 1_000_000 : 100) || (key === "holidayMultiplier" && Number(value) < 1)) throw new PolicySettingsError(`${label}을 확인하세요.`);
    result[key] = value;
  }
  return result as PolicySettings;
}
/** 기본급·연장 시급 모델에서 쓰지 않는 종전 설정. 값은 보존하되 미정 목록·화면에서 제외한다. */
export const legacyKeys: readonly string[] = ["allowanceComparison", "holidayMultiplier", "holidayCombination"];
export function unresolvedSettings(settings: PolicySettings) {
  // 계약 기본급·연장 시급 모델에서는 고정수당 비교 정책을 사용하지 않는다.
  return Object.entries(settings).filter(([k, v]) => !legacyKeys.includes(k) && (v === "UNDECIDED" || v === null)).map(([k]) => k.replace(/[A-Z]/g, c => `_${c}`).toUpperCase());
}
export const basePolicyFields = {
  clockInFrom: { label: "출근 시작 시각", default: "08:00", type: "time" },
  clockInTo: { label: "출근 종료 시각", default: "10:00", type: "time" },
  dailyWorkMinutes: { label: "일 기본 실근로 (분)", default: "480", type: "number" },
  breakMinutes: { label: "기본 휴게 (분)", default: "60", type: "number" },
  halfDayWorkMinutes: { label: "반차 실근로 (분)", default: "240", type: "number" },
  quarterDayWorkMinutes: { label: "반반차 실근로 (분)", default: "360", type: "number" },
  regularMultiplier: { label: "기본 임금 배율", default: "1.0", type: "text" },
  overtimeMultiplier: { label: "일반 연장 배율", default: "1.5", type: "text" },
  nightOvertimeMultiplier: { label: "야간 연장 배율", default: "2.0", type: "text" },
} as const;
export function parseBasePolicy(raw: Record<string, unknown>) {
  const clock = (key: "clockInFrom" | "clockInTo") => {
    const v = raw[key] ?? basePolicyFields[key].default;
    if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(:00)?$/.test(v)) throw new PolicySettingsError("출근 시각을 확인하세요.");
    return v.slice(0, 5);
  };
  const integer = (key: "dailyWorkMinutes" | "breakMinutes" | "halfDayWorkMinutes" | "quarterDayWorkMinutes") => {
    const v = raw[key] ?? basePolicyFields[key].default;
    if ((typeof v !== "number" && typeof v !== "string") || !/^\d+$/.test(String(v)) || Number(v) > 1440) throw new PolicySettingsError(`${basePolicyFields[key].label}을 확인하세요.`);
    return Number(v);
  };
  const multiplier = (key: "regularMultiplier" | "overtimeMultiplier" | "nightOvertimeMultiplier") => {
    const v = raw[key] ?? basePolicyFields[key].default;
    if (typeof v !== "string" || v.length > 30 || !/^\d+(\.\d+)?$/.test(v) || Number(v) <= 0 || Number(v) > 100) throw new PolicySettingsError(`${basePolicyFields[key].label}을 확인하세요.`);
    return v;
  };
  const from = clock("clockInFrom"), to = clock("clockInTo");
  if (from > to) throw new PolicySettingsError("출근 종료 시각은 시작 시각 이후여야 합니다.");
  return { clockInFrom: from, clockInTo: to, dailyWorkMinutes: integer("dailyWorkMinutes"), breakMinutes: integer("breakMinutes"), halfDayWorkMinutes: integer("halfDayWorkMinutes"), quarterDayWorkMinutes: integer("quarterDayWorkMinutes"), regularMultiplier: multiplier("regularMultiplier"), overtimeMultiplier: multiplier("overtimeMultiplier"), nightOvertimeMultiplier: multiplier("nightOvertimeMultiplier") };
}
