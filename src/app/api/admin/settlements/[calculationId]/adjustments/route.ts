import { settlementHttp } from "@/modules/settlement/http";
export async function GET(request: Request, context: { params: Promise<{ calculationId: string }> }) {
  return settlementHttp(request, "adjustments", (await context.params).calculationId);
}
export async function POST(request: Request, context: { params: Promise<{ calculationId: string }> }) {
  return settlementHttp(request, "adjustments", (await context.params).calculationId);
}
