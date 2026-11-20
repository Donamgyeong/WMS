import { settlementHttp } from "@/modules/settlement/http";
export async function POST(request: Request, context: { params: Promise<{ adjustmentId: string }> }) {
  return settlementHttp(request, "reverse", (await context.params).adjustmentId);
}
