import "server-only";
import { authorize, AccessError } from "@/modules/identity/domain";
import { currentPrincipal } from "@/modules/identity/service";
import { CalendarError, range } from "./domain";
import { WorktimeError } from "@/modules/worktime/engine";
import { getPersonalAttendance, getPersonalEstimate } from "./personal-service";
export async function personalHttp(request: Request, estimate = false) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const p = authorize(await currentPrincipal(request.headers));
    const params = new URL(request.url).searchParams;
    if ([...params.keys()].some(k => estimate || !["from", "to"].includes(k) || params.getAll(k).length !== 1)) throw new CalendarError(400, "허용되지 않은 조회 조건입니다.");
    return Response.json(estimate ? await getPersonalEstimate(p) : await getPersonalAttendance(p, range(params.get("from"), params.get("to"))), { headers });
  } catch (e) {
    if (e instanceof AccessError || e instanceof CalendarError || e instanceof WorktimeError) return Response.json({ error: e.message }, { status: e.status, headers });
    console.error("Personal request failed", e);
    return Response.json({ error: "개인 근무 정보를 불러오지 못했습니다." }, { status: 500, headers });
  }
}
