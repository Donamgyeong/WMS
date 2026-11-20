import { settlementHttp } from "@/modules/settlement/http";
export async function POST(request: Request, context: { params: Promise<{ periodId: string }> }) {
  return settlementHttp(request, "finalize", (await context.params).periodId);
}
