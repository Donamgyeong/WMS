import { CompensationError } from "./domain";

const gcd = (a: bigint, b: bigint): bigint => (b ? gcd(b, a % b) : a);

/**
 * 주 5일(주 40시간) 기준 월 통상임금 산정 기준시간·고정 연장시간을 계약 주 소정근로시간 비율로 환산한다(문서 §6.1).
 * 분 단위·소수로 정확히 떨어지지 않으면 임의로 반올림하지 않고 거부한다.
 */
export function scaleForSchedule(standardHours: string, fixedOvertimeMinutes: number, weeklyScheduledMinutes: number) {
  if (!Number.isInteger(weeklyScheduledMinutes) || weeklyScheduledMinutes < 1 || weeklyScheduledMinutes > 2400) throw new CompensationError(400, "주 소정근로시간(분)은 1~2400 사이 정수로 입력하세요.");
  if (!Number.isInteger(fixedOvertimeMinutes) || fixedOvertimeMinutes < 0 || fixedOvertimeMinutes > 44640) throw new CompensationError(400, "고정 연장시간(분)을 확인하세요.");
  const scaledMinutes = (fixedOvertimeMinutes * weeklyScheduledMinutes) / 2400;
  if (!Number.isInteger(scaledMinutes)) throw new CompensationError(400, "고정 연장시간을 소정근로 비율로 환산하면 분 단위로 떨어지지 않습니다. 주 소정근로시간을 조정하세요.");
  const [whole, fraction = ""] = standardHours.split(".");
  const numerator = BigInt(whole + fraction) * BigInt(weeklyScheduledMinutes);
  const denominator = BigInt(10) ** BigInt(fraction.length) * BigInt(2400);
  const g = gcd(numerator, denominator);
  const n = numerator / g, d = denominator / g;
  let rest = d;
  while (rest % BigInt(2) === BigInt(0)) rest /= BigInt(2);
  while (rest % BigInt(5) === BigInt(0)) rest /= BigInt(5);
  if (rest !== BigInt(1)) throw new CompensationError(400, "월 통상임금 산정 기준시간을 소정근로 비율로 환산하면 소수로 떨어지지 않습니다. 주 소정근로시간을 조정하세요.");
  let out = String(n / d), remainder = n % d;
  if (remainder) {
    out += ".";
    while (remainder) { remainder *= BigInt(10); out += String(remainder / d); remainder %= d; }
  }
  return { standardHours: out, fixedOvertimeMinutes: scaledMinutes };
}
