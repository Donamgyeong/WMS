import { batchPreview, runBatch } from "./batch";
import { getDb } from "@/db";
import { currentPrincipal } from "@/modules/identity/service";
import { AccessError, authorize } from "@/modules/identity/domain";
import { isTrustedOrigin } from "@/modules/identity/origins";
import { CompensationError } from "./domain";
import { runPayroll, readPayroll } from "./calculation-service";
const headers = { "Cache-Control": "no-store" };
export async function payrollHttp(request: Request) {
  try {
    const actor = authorize(await currentPrincipal(request.headers), "ADMIN");
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams;
      if (params.get("scope") === "all") return Response.json(await batchPreview(getDb(),actor,params.get("month") ?? ""), {headers});
      if ([...params.keys()].some(k => !["employeeId", "month"].includes(k)) || params.getAll("employeeId").length !== 1 || params.getAll("month").length !== 1 || !params.get("employeeId")) throw new CompensationError(400, "직원과 정산월을 확인하세요.");
      return Response.json(await readPayroll(getDb(), actor, params.get("employeeId")!, params.get("month")), { headers });
    }
    if (!isTrustedOrigin(request.headers.get("origin")) || request.headers.get("sec-fetch-site") === "cross-site") throw new CompensationError(403, "허용되지 않은 출처입니다.");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new CompensationError(415, "JSON 요청이 필요합니다.");
    const raw = await request.text();
    if (raw.length > 20000) throw new CompensationError(413, "요청이 너무 큽니다.");
    let body;
    try { body = JSON.parse(raw); } catch { throw new CompensationError(400, "잘못된 JSON 요청입니다."); }
    if (body?.scope === "all" && typeof body.revision === "string") return Response.json(await runBatch(getDb(),actor,body.month,body.revision,body.retry === true), {headers});
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["employeeId", "month"].includes(k)) || typeof body.employeeId !== "string" || !body.employeeId.trim() || body.employeeId.length > 254) throw new CompensationError(400, "직원과 정산월을 확인하세요.");
    return Response.json(await runPayroll(getDb(), actor, body.employeeId, body.month), { headers });
  } catch (error) {
    if (error instanceof AccessError || error instanceof CompensationError) return Response.json({ error: error.message }, { status: error.status, headers });
    const cause = error as { code?: string; cause?: { code?: string } };
    const conflict = ["23505", "23503", "23514", "23P01", "40001", "40P01"].includes(cause.code ?? cause.cause?.code ?? "");
    return Response.json({ error: conflict ? "계산 입력이나 정산 상태가 변경되었습니다. 다시 조회하세요." : "임금 계산을 완료하지 못했습니다." }, { status: conflict ? 409 : 500, headers });
  }
}
