import { compensationHttp } from "@/modules/payroll/http";
export async function GET(request: Request, context: { params: Promise<{ employeeId: string; }> }) {
  const { employeeId } = await context.params;
  return compensationHttp(request, employeeId);
}
