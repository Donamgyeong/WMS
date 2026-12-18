/**
 * 정책 설정 화면에서 시간 단위로 입력하는 항목. 저장값은 계속 분 단위이며 화면 입력·표시만 시간으로 바꾼다.
 * 기본값이 60분을 넘는 항목(일 기본 실근로 480분, 반차 240분, 반반차 360분, 주 의무 근로 2400분 등)만 대상이다.
 * 기본 휴게(60분)·반차/반반차 휴게(30분 등)는 분 단위를 유지한다.
 */
export const hourUnitLabels = {
  dailyWorkMinutes: "일 기본 실근로 (시간)",
  halfDayWorkMinutes: "반차 실근로 (시간)",
  quarterDayWorkMinutes: "반반차 실근로 (시간)",
  weeklyRequiredMinutes: "주 의무 근로시간 (시간, 예: 40, 빈칸 미정)",
  weeklyAlertMinutes: "주간 경보 기준 (시간, 빈칸 미정)",
} as const;
export type HourUnitKey = keyof typeof hourUnitLabels;
export const isHourUnit = (key: string): key is HourUnitKey => Object.hasOwn(hourUnitLabels, key);

/** 분 문자열을 시간 문자열로. 빈 값·숫자가 아닌 값은 빈 문자열이다(미정을 0으로 바꾸지 않는다). */
export function minutesToHours(minutes: string | null | undefined) {
  if (minutes == null || minutes === "" || !/^\d+$/.test(minutes)) return "";
  return String(Number((Number(minutes) / 60).toFixed(4)));
}
/** 시간 문자열을 분 문자열로. 1분 단위로 반올림하며 빈 값·잘못된 값은 빈 문자열이다. */
export function hoursToMinutes(hours: string) {
  const text = hours.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return "";
  return String(Math.round(Number(text) * 60));
}
