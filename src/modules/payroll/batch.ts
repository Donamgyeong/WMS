import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Db, Tx } from "@/modules/worktime/repository";
import { authorize, type Principal } from "@/modules/identity/domain";
import { monthRange, calculateEmployee } from "./calculation-service";
import { isPayrollEmployee } from "./eligibility";
import { CompensationError } from "./domain";
import { payrollReason, payrollWarning } from "./reasons";

export async function payrollRoster(tx: Tx, month: string) {
  const { from, to } = monthRange(month);
  const result = await tx.execute<{ id: string; name: string; eligible: boolean; status: string | null; detail: string | null }>(sql`
    select e.id, coalesce(e.name,u.name) as name,
      (e.hired_at is not null or exists(select 1 from payroll.compensation_contracts c where c.employee_id=e.id and c.effective_from < ${to}::date and (c.effective_to is null or c.effective_to > ${from}::date))
       or exists(select 1 from work_sessions w where w.employee_id=e.id and w.work_date >= ${from}::date and w.work_date < ${to}::date)
       or exists(select 1 from payroll.payroll_calculations c join payroll.payroll_periods p on p.id=c.payroll_period_id where c.employee_id=e.id and p.period_start=${from}::date)) as eligible,
      b.status,b.detail
    from employees e join auth_users u on u.id=e.user_id left join payroll.batch_items b on b.employee_id=e.id and b.month=${month}
    where ${isPayrollEmployee(sql`e.id`)} and (e.hired_at is null or e.hired_at < ${to}::date) and (e.terminated_at is null or e.terminated_at >= ${from}::date) order by e.id`);
  return result.rows;
}
export async function batchPreview(db: Db, actor: Principal, month: string) {
  authorize(actor, "ADMIN");
  return db.transaction(async tx => preview(tx, month));
}
async function preview(tx: Tx, month: string) {
  const rows = await payrollRoster(tx, month);
  const revision = createHash("sha256").update(JSON.stringify(rows.map(r => [r.id,r.eligible]))).digest("hex");
  return { month, rows, revision };
}
async function lockMonth(tx: Tx, month: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"payroll:" + monthRange(month).from}))`);
}
export async function runBatch(db: Db, actor: Principal, month: string, revision: string, retry: boolean) {
  authorize(actor, "ADMIN");
  const jobs = await db.transaction(async tx => {
    await lockMonth(tx, month);
    const view = await preview(tx, month);
    if (view.revision !== revision) throw new CompensationError(409, "대상이 변경되었습니다. 다시 확인하세요.");
    const [period] = await tx.select().from(s.payrollPeriods).where(eq(s.payrollPeriods.periodStart,monthRange(month).from));
    if (period?.status === "FINALIZED") throw new CompensationError(409,"확정된 정산월입니다.");
    const pending = view.rows.filter(r => r.eligible && (!retry || ["실패","대기"].includes(r.status ?? "")));
    for (const r of pending) await tx.insert(s.payrollBatchItems).values({id:randomUUID(),month,employeeId:r.id,actorId:actor.employeeId,status:"대기",detail:""}).onConflictDoUpdate({target:[s.payrollBatchItems.month,s.payrollBatchItems.employeeId],set:{actorId:actor.employeeId,status:"대기",detail:""}});
    return pending;
  });
  for (const job of jobs) {
    const item = and(eq(s.payrollBatchItems.employeeId,job.id),eq(s.payrollBatchItems.month,month),eq(s.payrollBatchItems.status,"대기"));
    await db.transaction(async tx => {
      await lockMonth(tx,month);
      const [queued] = await tx.select().from(s.payrollBatchItems).where(item).for("update");
      if (!queued) return;
      try {
        const saved = await tx.transaction(inner => calculateEmployee(inner,actor,job.id,month));
        const status = saved.calculation.status === "UNRESOLVED" ? "미확정" : saved.replayed ? "기존 결과와 동일" : "계산 완료";
        const warnings = saved.result?.warnings ?? [];
        await tx.update(s.payrollBatchItems).set({status,detail:[...saved.calculation.unresolvedReasons.map(payrollReason), ...warnings.map(payrollWarning)].join(", ")}).where(item);
      } catch (error) {
        await tx.update(s.payrollBatchItems).set({status:"실패",detail:error instanceof CompensationError ? error.message : "계산에 실패했습니다. 다시 시도하세요."}).where(item);
      }
    });
  }
  return batchPreview(db,actor,month);
}
