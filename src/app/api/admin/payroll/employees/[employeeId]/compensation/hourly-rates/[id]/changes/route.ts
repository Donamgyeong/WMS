import { compensationHttp } from "@/modules/payroll/http";
export async function POST(request: Request, context: { params: Promise<{ employeeId: string; id: string; }> }) {
  const { employeeId, id } = await context.params;
  return compensationHttp(request, employeeId, "hourly-rates", id);
}
