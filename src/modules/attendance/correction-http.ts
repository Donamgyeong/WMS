import "server-only";
import { currentPrincipal } from "@/modules/identity/service";
import { authorize, AccessError } from "@/modules/identity/domain";
import { isTrustedOrigin } from "@/modules/identity/origins";
import { AttendanceError } from "./domain";
import { WorktimeError } from "@/modules/worktime/engine";
import { correctionInbox, submitCorrection, decideCorrection, readNotification, getDirectCorrection, changeDirectCorrection } from "./correction-service";
export async function correctionHttp(request: Request, scope: "employee" | "admin" | "direct" = "employee") {
  const headers = { "Cache-Control": "no-store" };
  try {
    const actor = authorize(await currentPrincipal(request.headers), scope === "admin" ? "ADMIN" : undefined);
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams;
      if (scope === "direct") return Response.json(await getDirectCorrection(actor, params.get("employeeId") ?? "", params.get("workDate") ?? ""), { headers });
      if ([...params.keys()].some(key => key !== "sessionId" || scope === "admin") || params.getAll("sessionId").length > 1) throw new AttendanceError(400, "조회 조건을 확인하세요.");
      const sessionId = params.get("sessionId") ?? undefined;
      if (sessionId !== undefined && (!sessionId.trim() || sessionId.length > 100)) throw new AttendanceError(400, "정정 대상을 확인하세요.");
      return Response.json(await correctionInbox(actor, scope, sessionId), { headers });
    }
    if (!isTrustedOrigin(request.headers.get("origin")) || request.headers.get("sec-fetch-site") === "cross-site") throw new AttendanceError(403, "허용되지 않은 출처입니다.");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new AttendanceError(415, "JSON 요청이 필요합니다.");
    let body;
    try { body = await request.json(); } catch { throw new AttendanceError(400, "잘못된 JSON입니다."); }
    if (scope === "direct") return Response.json(await changeDirectCorrection(actor, body), { headers });
    const action = new URL(request.url).searchParams.get("action");
    if ((action === "decide" && scope !== "admin") || (!action && scope === "admin")) throw new AttendanceError(403, "신청은 직원 페이지, 승인은 관리자 페이지에서 처리하세요.");
    if (action && !["decide", "read"].includes(action)) throw new AttendanceError(400, "지원하지 않는 작업입니다.");
    const result = action === "decide" ? await decideCorrection(actor, body) : action === "read" ? (typeof body?.id === "string" ? await readNotification(actor, body.id) : (() => { throw new AttendanceError(400, "알림 ID를 확인하세요."); })()) : await submitCorrection(actor, body);
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof AttendanceError || error instanceof AccessError || error instanceof WorktimeError) return Response.json({ error: error.message }, { status: error.status, headers });
    console.error("Correction request failed", error);
    return Response.json({ error: "정정을 처리하지 못했습니다. 같은 요청으로 다시 시도하세요." }, { status: 500, headers });
  }
}
