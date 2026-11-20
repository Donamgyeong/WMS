import { AccessError, authorize } from "@/modules/identity/domain";
import { isTrustedOrigin } from "@/modules/identity/origins";
import { currentPrincipal } from "@/modules/identity/service";
import { exportSettlement, parseSettlementExport } from "@/modules/reporting/settlement-export";
import { SettlementError } from "@/modules/settlement/domain";
import { ManagementError } from "@/modules/workspace/management-domain";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  try {
    const actor = authorize(await currentPrincipal(request.headers), "ADMIN");
    if (!isTrustedOrigin(request.headers.get("origin")) || request.headers.get("sec-fetch-site") === "cross-site") {
      throw new SettlementError(403, "허용되지 않은 출처입니다.");
    }
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      throw new SettlementError(415, "JSON 요청이 필요합니다.");
    }
    const raw = await request.text();
    if (raw.length > 4096) throw new SettlementError(413, "요청이 너무 큽니다.");
    let body: unknown;
    try { body = JSON.parse(raw); } catch { throw new SettlementError(400, "잘못된 JSON 요청입니다."); }
    const input = parseSettlementExport(body);
    const buffer = await exportSettlement(actor, input);
    const filename = `정산_${input.format === "summary" ? "요약" : "상세구간"}_${input.month}.xlsx`;
    return new Response(new Uint8Array(buffer), { headers: {
      ...headers,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="settlement-${input.format}-${input.month}.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    } });
  } catch (error) {
    if (error instanceof AccessError || error instanceof ManagementError || error instanceof SettlementError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    return Response.json({ error: "정산 Excel을 생성하지 못했습니다." }, { status: 500, headers });
  }
}
