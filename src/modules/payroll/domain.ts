import { toInclusiveEnd } from "@/shared/time/inclusive-end";
export class CompensationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export type Period = { id: string; effectiveFrom: string; effectiveTo: string | null };
export function required(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 1000) throw new CompensationError(400, `${label}을 확인하세요.`);
  return value.trim();
}
export function validDate(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new CompensationError(400, "적용 날짜를 확인하세요.");
  return value;
}
export function decimal(value: unknown, positive: boolean): string {
  if (typeof value !== "string" || value.length > 100 || !/^\d+(\.\d+)?$/.test(value) || (positive && !/[1-9]/.test(value))) throw new CompensationError(400, "금액은 반올림 없이 유효한 십진수로 입력하세요.");
  return value;
}
export function planPeriod(rows: Period[], previousId: string | undefined, from: string, to: string | null) {
  if (to && to <= from) throw new CompensationError(400, "종료일은 시작일 이상이어야 합니다.");
  const previous = previousId ? rows.find(r => r.id === previousId) : undefined;
  if (previousId && !previous) throw new CompensationError(404, "변경할 이력을 찾을 수 없습니다.");
  if (previous && (from <= previous.effectiveFrom || (previous.effectiveTo && from >= previous.effectiveTo))) throw new CompensationError(409, "변경일은 기존 적용 기간 안에서 시작일 이후여야 합니다.");
  if (previous?.effectiveTo && (!to || to > previous.effectiveTo)) throw new CompensationError(409, "새 이력은 기존 종료일을 초과할 수 없습니다.");
  const conflict = rows.find(r => r.id !== previousId && (!r.effectiveTo || r.effectiveTo > from) && (!to || r.effectiveFrom < to));
  if (conflict) throw new CompensationError(409, `기존 기간 ${conflict.effectiveFrom} ~ ${toInclusiveEnd(conflict.effectiveTo) ?? "무기한"}과 겹칩니다.`);
  return previous;
}
