import type { Principal, Role } from "@/modules/identity/domain";

export const directCorrectionPolicy = "ADMINISTRATIVE";

export function canCorrectDirectly(actor: Principal, target: { id: string; departmentId: string | null; roles: Role[] }) {
  if (actor.roles.includes("ADMIN")) return true;
  return actor.roles.includes("MANAGER") &&
    target.id !== actor.employeeId &&
    !target.roles.some(role => role === "ADMIN" || role === "MANAGER") &&
    target.departmentId !== null && actor.departmentIds.includes(target.departmentId);
}
