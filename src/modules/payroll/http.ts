import { getDb } from "@/db";
import { currentPrincipal } from "@/modules/identity/service";
import { AccessError, authorize } from "@/modules/identity/domain";
import { isTrustedOrigin } from "@/modules/identity/origins";
import { CompensationError } from "./domain";
import { changeCompensation, getCompensation } from "./service";
export async function compensationHttp(request: Request, employeeId: string, kind?: "hourly-rates" | "contracts", previousId?: string) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const actor = authorize(await currentPrincipal(request.headers), "ADMIN");
    if (!kind) return Response.json(await getCompensation(getDb(), actor, employeeId), { headers });
    if (!isTrustedOrigin(request.headers.get("origin")) || request.headers.get("sec-fetch-site") === "cross-site") throw new CompensationError(403, "허용되지 않은 출처입니다.");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new CompensationError(415, "JSON 요청이 필요합니다.");
    const raw = await request.text();
    if (raw.length > 20000) throw new CompensationError(413, "요청이 너무 큽니다.");
    let body: unknown;
    try { body = JSON.parse(raw); } catch { throw new CompensationError(400, "잘못된 JSON 요청입니다."); }
    return Response.json(await changeCompensation(getDb(), actor, employeeId, kind, previousId, body), { status: 201, headers });
  } catch (e) {
    if (e instanceof AccessError || e instanceof CompensationError) return Response.json({ error: e.message }, { status: e.status, headers });
    const error = e as { code?: string; cause?: { code?: string } };
    const conflict = ["23P01", "23505", "23514", "23503"].includes(error.code ?? error.cause?.code ?? "");
    return Response.json({ error: conflict ? "적용 기간 또는 참조 데이터가 변경되었습니다. 다시 조회하세요." : "저장하지 못했습니다. 다시 시도하세요." }, { status: conflict ? 409 : 500, headers });
  }
}
