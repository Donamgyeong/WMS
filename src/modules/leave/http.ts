import "server-only";
import { authorize, AccessError } from "@/modules/identity/domain";
import { currentPrincipal } from "@/modules/identity/service";
import { isTrustedOrigin } from "@/modules/identity/origins";
import { LeaveError } from "./domain";
import { cancelLeave, createLeave, getLeaves, previewLeave, updateLeave } from "./service";
/** 관리자 전용 휴가 수동 등록 API(다우오피스 연동 전 임시). */
export async function leaveHttp(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const p = authorize(await currentPrincipal(request.headers), "ADMIN");
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams;
      const employeeId = params.get("employeeId");
      if ([...params.keys()].some(k => k !== "employeeId") || !employeeId) throw new LeaveError(400, "조회 조건을 확인하세요.");
      return Response.json(await getLeaves(p, employeeId), { headers });
    }
    if (!isTrustedOrigin(request.headers.get("origin")) || request.headers.get("sec-fetch-site") === "cross-site") throw new LeaveError(403, "허용되지 않은 출처입니다.");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new LeaveError(415, "JSON 요청이 필요합니다.");
    let body: Record<string, unknown>;
    try { body = await request.json(); } catch { throw new LeaveError(400, "잘못된 JSON입니다."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new LeaveError(400, "입력을 확인하세요.");
    const { action, key, revision, ...input } = body;
    if (action === "preview") return Response.json(await previewLeave(p, input, typeof key === "string" ? key : undefined), { headers });
    if (action === "create") return Response.json(await createLeave(p, input, revision), { headers });
    if (action === "update") return Response.json(await updateLeave(p, key, input, revision), { headers });
    if (action === "cancel") return Response.json(await cancelLeave(p, input.employeeId, key, input.note, revision), { headers });
    throw new LeaveError(400, "처리 종류를 확인하세요.");
  } catch (e) {
    if (e instanceof AccessError || e instanceof LeaveError) return Response.json({ error: e.message }, { status: e.status, headers });
    const code = (e as { cause?: { code?: string }; code?: string }).cause?.code ?? (e as { code?: string }).code;
    if (code && ["23503", "23505", "23514", "23P01"].includes(code)) return Response.json({ error: "참조·중복·입력 제약을 확인하세요. 변경 사항은 저장되지 않았습니다." }, { status: 409, headers });
    console.error("Leave request failed", e);
    return Response.json({ error: "휴가를 처리하지 못했습니다." }, { status: 500, headers });
  }
}
