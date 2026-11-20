import { settlementHttp } from "@/modules/settlement/http";
export async function POST(request: Request, context: { params: Promise<{ calculationId: string }> }) {
  return settlementHttp(request, "review", (await context.params).calculationId);
}
