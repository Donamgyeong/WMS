/** 부분 휴가(반차·반반차) 규칙. 하루 휴가는 1건만 허용하며 알 수 없는 유형은 규칙을 만들지 않는다. */
import type { PolicySettings } from "./settings";
export type PartialLeaveKind = "HALF_DAY" | "QUARTER_DAY";
export const leaveTypeLabels: Record<string, string> = { ANNUAL: "연차", HALF_DAY: "반차", QUARTER_DAY: "반반차", UNPAID_LEAVE: "무급휴가·휴직" };
export const leavePartLabels: Record<string, string> = { AM: "오전", PM: "오후" };
/** 화면 표시용 휴가 이름. 예: "반반차(오후)" */
export function leaveLabel(type: string, part?: string | null) {
  const base = leaveTypeLabels[type] ?? "휴가";
  return part && leavePartLabels[part] ? `${base}(${leavePartLabels[part]})` : base;
}
/** 승인된 휴가가 정확히 1건이고 반차·반반차일 때만 종류를 돌려준다. */
export function partialLeaveKind(leaves: readonly { leaveType: string }[]): PartialLeaveKind | null {
  return leaves.length === 1 && (leaves[0].leaveType === "HALF_DAY" || leaves[0].leaveType === "QUARTER_DAY") ? leaves[0].leaveType : null;
}
type PolicyMinutes = { dailyWorkMinutes: number; halfDayWorkMinutes: number; quarterDayWorkMinutes: number };
/** 부분 휴가일의 의무 실근로·휴게·연장 기준. 휴게가 미정이면 null이다. */
export function partialLeaveRules(kind: PartialLeaveKind, policy: PolicyMinutes, settings: PolicySettings) {
  const half = kind === "HALF_DAY";
  const requiredMinutes = half ? policy.halfDayWorkMinutes : policy.quarterDayWorkMinutes;
  const own = half ? settings.halfDayOvertime === "AFTER_FOUR_HOURS" : settings.quarterDayOvertime === "AFTER_SIX_HOURS";
  return {
    requiredMinutes,
    requiredBreakMinutes: half ? settings.halfDayBreakMinutes : settings.quarterDayBreakMinutes,
    overtimeThresholdMinutes: own ? requiredMinutes : policy.dailyWorkMinutes,
  };
}
