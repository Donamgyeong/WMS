/** Exact rational arithmetic; NUMERIC strings never pass through binary floating point. */
export type Rational = { n: bigint; d: bigint };
const gcd = (a: bigint, b: bigint): bigint => b ? gcd(b, a % b) : a < BigInt(0) ? -a : a;
export function ratio(n: bigint, d = BigInt(1)): Rational {
  if (d <= BigInt(0)) throw new Error("Invalid denominator");
  const g = gcd(n, d); return { n: n / g, d: d / g };
}
export function decimal(value: string): Rational {
  if (value.length > 100 || !/^\d+(\.\d+)?$/.test(value)) throw new Error("Invalid decimal");
  const [whole, fraction = ""] = value.split(".");
  return ratio(BigInt(whole + fraction), BigInt(10) ** BigInt(fraction.length));
}
export const add = (a: Rational, b: Rational) => ratio(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Rational, b: Rational) => ratio(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Rational, b: Rational) => ratio(a.n * b.n, a.d * b.d);
export const div = (a: Rational, b: Rational) => { if (b.n <= BigInt(0)) throw new Error("Invalid divisor"); return ratio(a.n * b.d, a.d * b.n); };
export const max = (a: Rational, b: Rational) => a.n * b.d >= b.n * a.d ? a : b;
export function exact(a: Rational) { return { numerator: String(a.n), denominator: String(a.d) }; }
export function terminating(a: Rational): string | null {
  let d = a.d; while (d % BigInt(2) === BigInt(0)) d /= BigInt(2); while (d % BigInt(5) === BigInt(0)) d /= BigInt(5);
  if (d !== BigInt(1)) return null;
  const sign = a.n < BigInt(0) ? "-" : ""; let n = a.n < BigInt(0) ? -a.n : a.n;
  let out = sign + String(n / a.d); n %= a.d;
  if (n) out += ".";
  while (n) { n *= BigInt(10); out += String(n / a.d); n %= a.d; }
  return out;
}
export function rounded(a: Rational, mode: "UNDECIDED" | "FLOOR" | "HALF_UP" | "CEIL"): string | null {
  if (mode === "UNDECIDED") return terminating(a);
  if (a.n < BigInt(0)) throw new Error("Negative payable amount");
  const q = a.n / a.d, r = a.n % a.d;
  return String(q + (mode === "CEIL" && r > BigInt(0) || mode === "HALF_UP" && BigInt(2) * r >= a.d ? BigInt(1) : BigInt(0)));
}
