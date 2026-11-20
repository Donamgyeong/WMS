import { sql, type SQLWrapper } from "drizzle-orm";
import { employeeRoles } from "@/db/schema";

export function isPayrollEmployee(employeeId: string | SQLWrapper) {
  return sql<boolean>`not exists (select 1 from ${employeeRoles}
    where ${employeeRoles.employeeId} = ${employeeId} and ${employeeRoles.role} = 'ADMIN')`;
}
