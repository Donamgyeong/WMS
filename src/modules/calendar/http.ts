import "server-only";
import { authorize, AccessError } from "@/modules/identity/domain";
import { currentPrincipal } from "@/modules/identity/service";
import { isTrustedOrigin } from "@/modules/identity/origins";
import { CalendarError, range } from "./domain";
import { changeCalendar, getCalendarConfiguration, getPersonalCalendar } from "./service";
export async function calendarHttp(request: Request, admin = false) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const p = authorize(await currentPrincipal(request.headers), admin ? "ADMIN" : undefined);
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams;
      if (admin) { if (params.size) throw new CalendarError(400, "허용되지 않은 조회 조건입니다."); return Response.json(await getCalendarConfiguration(p), { headers }); }
      if ([...params.keys()].some(k => !["from", "to"].includes(k) || params.getAll(k).length !== 1)) throw new CalendarError(400, "조회 조건을 확인하세요.");
      return Response.json(await getPersonalCalendar(p, range(params.get("from"), params.get("to"))), { headers });
    }
    authorize(p, "ADMIN");
    if (!isTrustedOrigin(request.headers.get("origin")) || request.headers.get("sec-fetch-site") === "cross-site") throw new CalendarError(403, "허용되지 않은 출처입니다.");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new CalendarError(415, "JSON 요청이 필요합니다.");
    let input: unknown;
    try { input = await request.json(); } catch { throw new CalendarError(400, "잘못된 JSON입니다."); }
    return Response.json(await changeCalendar(p, input), { headers });
  } catch (e) {
    if (e instanceof AccessError || e instanceof CalendarError) return Response.json({ error: e.message }, { status: e.status, headers });
    const code = (e as { cause?: { code?: string }; code?: string }).cause?.code ?? (e as { code?: string }).code;
    if (code && ["23503", "23505", "23514", "23P01"].includes(code)) return Response.json({ error: "참조·중복·적용 기간을 확인하세요. 변경 사항은 저장되지 않았습니다." }, { status: 409, headers });
    console.error("Calendar request failed", e);
    return Response.json({ error: "일정을 처리하지 못했습니다." }, { status: 500, headers });
  }
}
