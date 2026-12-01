const labels: Record<string, string> = {
  ALLOCATION_UNDECIDED: "포함 연장시간 배정 순서(일반·야간 연장)를 등록하세요.",
  BASE_SALARY_MISSING: "계약 기본급을 등록하세요.",
  OVERTIME_RATE_MISSING: "추가 지급 대상 연장시간이 있어 계약 연장 시급을 등록하세요.",
  NIGHT_OVERTIME_ADDITION_UNDECIDED: "야간 연장 추가 가산 배율을 정책에 등록하세요.",
  ALLOWANCE_COMPARISON_UNDECIDED: "고정수당 비교 정책을 등록하세요.",
  ROUNDING_UNDECIDED: "금액 반올림 정책을 등록하세요.",
  MONTH_ATTRIBUTION_UNDECIDED: "월 정산 귀속 기준을 등록하세요.",
  FIXED_ALLOWANCE_MISSING: "(종전 계산) 계약 고정 연장수당을 등록하세요.",
  HOURLY_RATE_MISSING: "(종전 계산) 근로일에 적용할 계약 시급을 등록하세요.",
  CONTRACT_MISSING: "정산월에 적용할 계약(재직 기간과 겹치는 계약)을 등록하세요.",
  POLICY_MISSING: "직원에게 적용할 근무 정책을 배정하세요.",
  MONTH_CONTRACT_CHANGE_REVIEW_REQUIRED: "월중 계약 변경의 기본급·포함 연장시간 적용을 검토해야 합니다.",
  MONTH_POLICY_CHANGE_REVIEW_REQUIRED: "월중 정책 변경의 적용 기준을 검토해야 합니다.",
  OVERTIME_CLASSIFICATION: "연장근로 구분을 확인하세요.",
  NIGHT_CLASSIFICATION: "야간 연장 구분을 확인하세요.",
  NIGHT_END_UNDECIDED: "야간 종료 시각을 등록하세요.",
  NON_OVERTIME_NIGHT_UNDECIDED: "연장이 아닌 야간근로의 임금 정책을 등록하세요.",
  HOLIDAY_CLASSIFICATION: "근무일의 휴일·일정 정보를 확인하세요.",
  HOLIDAY_PREMIUM_UNDECIDED: "휴일근로 가산 비율을 정책에 등록하세요.",
  HOLIDAY_MULTIPLIER_UNDECIDED: "(종전 계산) 휴일 배율과 가산 방식을 등록하세요.",
  HOLIDAY_INCLUSION_UNDECIDED: "휴일 연장의 포괄 포함 여부를 등록하세요.",
  OVERTIME_APPROVAL_PENDING: "연장근무 승인 기능 연결과 승인이 필요합니다.",
  OVERTIME_APPROVAL_UNDECIDED: "연장근무 승인 정책을 등록하세요.",
  HALF_DAY_OVERTIME: "반차일 연장 기준 또는 휴가 유형을 확인하세요.",
  HALF_DAY_BREAK: "반차 휴게 정책 또는 휴가 유형을 확인하세요.",
  QUARTER_DAY_OVERTIME: "반반차일 연장 기준 또는 휴가 유형을 확인하세요.",
  HOURLY_OVERTIME: "시간 휴가(반차·반반차 외 분량)의 연장 기준이 정해지지 않았습니다.",
  HOURLY_BREAK: "시간 휴가(반차·반반차 외 분량)의 휴게 기준이 정해지지 않았습니다.",
  QUARTER_DAY_BREAK: "반반차 휴게 정책 또는 휴가 유형을 확인하세요.",
  BREAK_REQUIREMENT_UNMET: "기록된 휴게시간이 의무 휴게시간보다 짧습니다.",
  WORK_REQUIREMENT_UNMET: "기록된 실근로시간이 의무 실근로시간보다 짧습니다.",
  POLICY_BOUNDARY_OR_MISSING: "근로 중 정책 변경 또는 적용 정책 누락을 확인하세요.",
  CORRECTION_REPLAY_PENDING: "승인된 근태 정정의 계산 반영이 필요합니다.",
  CALENDAR_TIMEZONE_UNSUPPORTED: "근무 캘린더의 시간대를 확인하세요.",
  WEEKLY_REQUIRED_PENDING: "아직 끝나지 않은 주가 있어 주 의무 근로시간 부족 공제를 확정할 수 없습니다.",
  WEEK_START_UNDECIDED: "주 의무 근로시간을 적용하려면 주 시작일 정책이 필요합니다.",
  NO_WORK_RECORDS: "정산 범위에 근로 기록이 없습니다.",
  OPEN_SESSION: "미종료 근무 기록을 확인하세요.",
  OPEN_BREAK: "휴게 종료 기록을 확인하세요.",
  MISSING_CLOCK_IN: "출근 기록을 확인하세요.",
};
export const payrollReason = (code: string) => labels[code] ?? "근태 및 정책 입력을 확인해야 합니다.";
export function payrollWarning(warning: { code: string; workDate: string; actualMinutes: number; requiredMinutes: number }) {
  return `${warning.workDate} · ${payrollReason(warning.code)} (기록 ${warning.actualMinutes}분 / 기준 ${warning.requiredMinutes}분)`;
}
export function payrollWarningIssue(warning: { code: string; workDate: string; actualMinutes: number; requiredMinutes: number }) {
  return { title: payrollReason(warning.code), detail: `${warning.workDate} · 기록 ${warning.actualMinutes}분 / 기준 ${warning.requiredMinutes}분` };
}
