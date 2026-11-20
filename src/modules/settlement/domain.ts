import * as m from "@/modules/payroll/money";
export class SettlementError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function signedDecimal(value: string) {
  return value.startsWith("-") ? m.sub(m.ratio(BigInt(0)), m.decimal(value.slice(1))) : m.decimal(value);
}
export function sumAmounts(values: string[]) { return m.terminating(values.reduce((a, v) => m.add(a, signedDecimal(v)), m.ratio(BigInt(0))))!; }
export function difference(comparison: string | null, original: string, adjustments: string) {
  return comparison === null ? null : m.terminating(m.sub(signedDecimal(comparison), m.add(signedDecimal(original), signedDecimal(adjustments))));
}
export function requiredText(value: unknown, label: string, max = 254) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new SettlementError(400, `${label}을 확인하세요.`);
  return value.trim();
}
export function objectBody(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) throw new SettlementError(400, "요청 항목을 확인하세요.");
  return value as Record<string, unknown>;
}
