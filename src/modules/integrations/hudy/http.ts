import "server-only";
import { getDb } from "@/db";
import { authorize, AccessError } from "@/modules/identity/domain";
import { currentPrincipal } from "@/modules/identity/service";
import { isTrustedOrigin } from "@/modules/identity/origins";
import { CalendarError } from "@/modules/calendar/domain";
import { COMMON_CALENDAR_ID } from "@/modules/calendar/common";
import { importHudy } from "./service";
export async function hudyHttp(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const p = authorize(await currentPrincipal(request.headers), "ADMIN");
    if (!isTrustedOrigin(request.headers.get("origin")) || request.headers.get("sec-fetch-site") === "cross-site") throw new CalendarError(403, "허용되지 않은 출처입니다.");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new CalendarError(415, "JSON 요청이 필요합니다.");
    let input: unknown;
    try { input = await request.json(); } catch { throw new CalendarError(400, "잘못된 JSON입니다."); }
    const v = input as { calendarId?: unknown; year?: unknown; reason?: unknown } | null;
    if (!v || Object.keys(v).some(k => !["calendarId", "year", "reason"].includes(k)) || (v.calendarId !== undefined && v.calendarId !== COMMON_CALENDAR_ID) || !Number.isInteger(v.year) || Number(v.year) < 2000 || Number(v.year) > 2099 || typeof v.reason !== "string" || !v.reason.trim() || v.reason.length > 254) throw new CalendarError(400, "캘린더·연도·변경 사유를 확인하세요.");
    const calendarId = COMMON_CALENDAR_ID, year = Number(v.year), reason = v.reason.trim();
    const result = await importHudy(getDb(), calendarId, year, p.employeeId, reason);
    return Response.json({ ...result, message: "공휴일을 가져왔습니다. 기존 휴일과 계산·정산은 보존됩니다. 검토 항목은 자동 반영하지 않았습니다." }, { headers });
  } catch (error) {
    if (error instanceof AccessError || error instanceof CalendarError) return Response.json({ error: error.message }, { status: error.status, headers });
    return Response.json({ error: "공휴일을 저장하지 못했습니다. 변경 사항은 롤백되었습니다." }, { status: 500, headers });
  }
}
