/** 부분 휴가(반차·반반차) 규칙. 하루 휴가는 1건만 허용하며 알 수 없는 유형은 규칙을 만들지 않는다. */
import type { PolicySettings } from "./settings";
export type PartialLeaveKind = "HALF_DAY" | "QUARTER_DAY" | "HOURLY";
/** 시간 휴가(2시간 단위) 허용 시간. 8시간은 연차로 처리한다. */
export const HOURLY_LEAVE_HOURS = [2, 4, 6] as const;
export const leaveTypeLabels: Record<string, string> = { ANNUAL: "연차", HALF_DAY: "반차", QUARTER_DAY: "반반차", HOURLY: "시간 휴가", UNPAID_LEAVE: "무급휴가·휴직" };
export const leavePartLabels: Record<string, string> = { AM: "오전", PM: "오후" };
/** 화면 표시용 휴가 이름. 예: "반반차(오후)" */
export function leaveLabel(type: string, part?: string | null) {
  const base = leaveTypeLabels[type] ?? "휴가";
  return part && leavePartLabels[part] ? `${base}(${leavePartLabels[part]})` : base;
}
/** 승인된 휴가가 정확히 1건이고 반차·반반차·시간 휴가일 때만 종류를 돌려준다. */
export function partialLeaveKind(leaves: readonly { leaveType: string }[]): PartialLeaveKind | null {
  const type = leaves.length === 1 ? leaves[0].leaveType : null;
  return type === "HALF_DAY" || type === "QUARTER_DAY" || type === "HOURLY" ? type : null;
}
/** 시간 휴가의 휴가 시간(분). 저장된 시작~종료 구간 길이이다. */
export const leaveMinutesOf = (leave: { startAt: Date | string; endAt: Date | string }) => Math.round((new Date(leave.endAt).getTime() - new Date(leave.startAt).getTime()) / 60_000);
type PolicyMinutes = { dailyWorkMinutes: number; halfDayWorkMinutes: number; quarterDayWorkMinutes: number };
/**
 * 시간 휴가는 휴가 시간이 반차(일 기본−반차 실근로)·반반차와 같으면 그 정책 설정을 쓴다.
 * 그 밖의 분량(예: 6시간)은 휴게·연장 인정이 미정이므로 HOURLY로 남겨 확정을 보류한다.
 */
export function effectivePartialKind(kind: PartialLeaveKind, policy: PolicyMinutes, leaveMinutes?: number): PartialLeaveKind {
  if (kind !== "HOURLY") return kind;
  if (leaveMinutes === policy.dailyWorkMinutes - policy.halfDayWorkMinutes) return "HALF_DAY";
  if (leaveMinutes === policy.dailyWorkMinutes - policy.quarterDayWorkMinutes) return "QUARTER_DAY";
  return "HOURLY";
}
/** 부분 휴가일의 의무 실근로·휴게·연장 기준. 휴게가 미정이면 null이다. 시간 휴가는 leaveMinutes가 필요하다. */
export function partialLeaveRules(kind: PartialLeaveKind, policy: PolicyMinutes, settings: PolicySettings, leaveMinutes?: number) {
  const effective = effectivePartialKind(kind, policy, leaveMinutes);
  if (effective === "HOURLY") return { requiredMinutes: leaveMinutes === undefined ? null : policy.dailyWorkMinutes - leaveMinutes, requiredBreakMinutes: null as number | null, overtimeThresholdMinutes: policy.dailyWorkMinutes };
  kind = effective;
  const half = kind === "HALF_DAY";
  const requiredMinutes: number | null = half ? policy.halfDayWorkMinutes : policy.quarterDayWorkMinutes;
  const own = half ? settings.halfDayOvertime === "AFTER_FOUR_HOURS" : settings.quarterDayOvertime === "AFTER_SIX_HOURS";
  return {
    requiredMinutes,
    requiredBreakMinutes: half ? settings.halfDayBreakMinutes : settings.quarterDayBreakMinutes,
    overtimeThresholdMinutes: own ? requiredMinutes : policy.dailyWorkMinutes,
  };
}
