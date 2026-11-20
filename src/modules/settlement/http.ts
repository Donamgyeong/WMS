import { getDb } from "@/db";
import { currentPrincipal } from "@/modules/identity/service";
import { AccessError, authorize } from "@/modules/identity/domain";
import { isTrustedOrigin } from "@/modules/identity/origins";
import { WorktimeError } from "@/modules/worktime/engine";
import { CompensationError } from "@/modules/payroll/domain";
import { objectBody, SettlementError } from "./domain";
import { createReview, finalizePeriod, readAdjustments, readFinalization, recordAdjustment, reverseAdjustment } from "./service";
const headers = { "Cache-Control": "no-store" };
export type SettlementAction = "period" | "finalize" | "review" | "adjustments" | "reverse";
export async function settlementHttp(request: Request, action: SettlementAction, id = "") {
  try {
    const actor = authorize(await currentPrincipal(request.headers), "ADMIN");
    if (request.method === "GET") {
      const q = new URL(request.url).searchParams;
      if (action === "period") {
        if ([...q.keys()].some(k => k !== "month") || q.getAll("month").length !== 1) throw new SettlementError(400, "정산월을 확인하세요.");
        return Response.json(await readFinalization(getDb(), actor, q.get("month")!), { headers });
      }
      if (action !== "adjustments" || q.size) throw new SettlementError(400, "조회 조건을 확인하세요.");
      return Response.json(await readAdjustments(getDb(), actor, id), { headers });
    }
    if (request.method !== "POST") return Response.json({ error: "지원하지 않는 요청입니다." }, { status: 405, headers });
    if (!isTrustedOrigin(request.headers.get("origin")) || request.headers.get("sec-fetch-site") === "cross-site") throw new SettlementError(403, "허용되지 않은 출처입니다.");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new SettlementError(415, "JSON 요청이 필요합니다.");
    const raw = await request.text();
    if (raw.length > 200000) throw new SettlementError(413, "요청이 너무 큽니다.");
    let body: unknown;
    try { body = JSON.parse(raw); } catch { throw new SettlementError(400, "잘못된 JSON 요청입니다."); }
    let result;
    if (action === "finalize") result = await finalizePeriod(getDb(), actor, id, body);
    else if (action === "review") { objectBody(body, []); result = await createReview(getDb(), actor, id); }
    else if (action === "adjustments") result = await recordAdjustment(getDb(), actor, id, body);
    else if (action === "reverse") result = await reverseAdjustment(getDb(), actor, id, body);
    else throw new SettlementError(400, "요청 경로를 확인하세요.");
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof AccessError || error instanceof SettlementError || error instanceof CompensationError || error instanceof WorktimeError) return Response.json({ error: error.message }, { status: error.status, headers });
    const e = error as { code?: string; cause?: { code?: string } };
    const conflict = ["23505", "23503", "23514", "23P01", "40001", "40P01", "55P03"].includes(e.code ?? e.cause?.code ?? "");
    return Response.json({ error: conflict ? "정산 상태나 입력이 변경되었습니다. 다시 검토하세요." : "정산 처리를 완료하지 못했습니다." }, { status: conflict ? 409 : 500, headers });
  }
}
