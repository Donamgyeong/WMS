import "server-only";
import { CalendarError } from "@/modules/calendar/domain";
export type HudyHoliday = { id: string; name: string; date: string; type: "public" };
export function parseHolidays(value: unknown, year: number): HudyHoliday[] {
  const v = value as { result?: unknown; data?: unknown } | null;
  if (!v || v.result !== true || !Array.isArray(v.data) || !v.data.length || v.data.length > 1000) throw new CalendarError(502, "HuDy 공휴일 응답을 확인할 수 없습니다.");
  const ids = new Set<string>();
  return v.data.map((row: unknown) => {
    const h = row as HudyHoliday | null;
    if (!h || typeof h.id !== "string" || !h.id || h.id.length > 254 || ids.has(h.id) || typeof h.name !== "string" || !h.name.trim() || h.name.length > 254 || typeof h.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(h.date) || !h.date.startsWith(`${year}-`) || !Number.isFinite(Date.parse(h.date)) || new Date(h.date).toISOString().slice(0, 10) !== h.date || h.type !== "public") throw new CalendarError(502, "HuDy 공휴일 형식 또는 종류를 확인하세요.");
    ids.add(h.id);
    return { id: h.id, name: h.name.trim(), date: h.date, type: h.type };
  });
}
export async function fetchHolidays(year: number) {
  const key = process.env.HUDY_API_KEY?.trim();
  if (!key) throw new CalendarError(503, "서버에 HUDY_API_KEY를 설정하세요.");
  try {
    const response = await fetch(`https://api.hudy.co.kr/v2/holidays?year=${year}`, { headers: { "x-api-key": key }, cache: "no-store", signal: AbortSignal.timeout(10000), redirect: "error" });
    if (!response.ok) throw new CalendarError(502, "HuDy 공휴일 조회에 실패했습니다. 인증과 호출 한도를 확인하세요.");
    const raw: unknown = await response.json();
    return { holidays: parseHolidays(raw, year), raw };
  } catch (error) {
    if (error instanceof CalendarError) throw error;
    throw new CalendarError(502, "HuDy에 연결할 수 없습니다. 기존 휴일은 유지됩니다.");
  }
}
