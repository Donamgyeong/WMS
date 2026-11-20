import { createHash, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Tx } from "@/modules/worktime/repository";
import { recalculateInTransaction } from "@/modules/worktime/service";
import { dayAfter } from "@/modules/worktime/engine";
import { ConfigurationError, text } from "./domain";
import type { Configuration } from "./service";

type PolicyDraft = { sourceId: string; archiveSource: boolean; values: Omit<typeof s.workPolicies.$inferInsert, "id"> };

export async function applyRetroactive(tx: Tx, actorId: string, data: Configuration, ids: string[], policyId: string, from: string, to: string | null, body: Record<string, unknown>, draft?: PolicyDraft) {
  const reason = text(body.reason, "소급 사유");
  const overlaps = data.assignments.filter(a => (draft ? a.workPolicyId === draft.sourceId : ids.includes(a.employeeId)) && (!to || a.effectiveFrom < to) && (!a.effectiveTo || a.effectiveTo > from));
  if (draft) {
    ids = [...new Set(overlaps.map(a => a.employeeId))];
  }
  // Match the worktime recalculation lock order.
  await tx.select({ id: s.employees.id }).from(s.employees)
    .where(inArray(s.employees.id, ids)).orderBy(s.employees.id).for("update");
  await tx.execute(sql`LOCK TABLE work_sessions, attendance_events, correction_requests, payroll.payroll_periods IN SHARE ROW EXCLUSIVE MODE`);
  const changes = draft ? overlaps.map(a => ({
    employeeId: a.employeeId, workPolicyId: policyId,
    effectiveFrom: a.effectiveFrom > from ? a.effectiveFrom : from,
    effectiveTo: a.effectiveTo && (!to || a.effectiveTo < to) ? a.effectiveTo : to,
  })) : ids.map(employeeId => ({ employeeId, workPolicyId: policyId, effectiveFrom: from, effectiveTo: to }));
  const targetLabel = draft ? `${draft.values.name} v${draft.values.version}` : data.policies.find(p => p.id === policyId)?.name;
  const sessions = await tx.selectDistinctOn([s.workSessions.employeeId,s.workSessions.workDate]).from(s.workSessions)
    .where(inArray(s.workSessions.employeeId, ids)).orderBy(s.workSessions.employeeId,s.workSessions.workDate,sql`${s.workSessions.calculationVersion} desc`);
  const localDate = (d: Date) => d.toLocaleDateString("sv-SE",{timeZone:"Asia/Seoul"});
  const impacted = sessions.filter(r => changes.some(a => a.employeeId === r.employeeId && (
    (r.workDate >= a.effectiveFrom && (!a.effectiveTo || r.workDate < a.effectiveTo)) ||
    (r.clockInAt && (!a.effectiveTo || localDate(r.clockInAt) < a.effectiveTo) && (!r.clockOutAt || localDate(r.clockOutAt) >= a.effectiveFrom))
  )));
  const openSessions = impacted.filter(r => !r.clockOutAt).map(r => r.id);
  const periods = await tx.select().from(s.payrollPeriods);
  const months = new Set<string>();
  for (const r of impacted) {
    months.add(r.workDate.slice(0,7));
    if (r.clockInAt) months.add(localDate(r.clockInAt).slice(0,7));
    if (r.clockOutAt) months.add(localDate(r.clockOutAt).slice(0,7));
  }
  for (const p of periods) if ((!to || p.periodStart < to) && p.periodEnd > from) months.add(p.periodStart.slice(0,7));
  const summary = ids.map(id => {
    const days = impacted.filter(r => r.employeeId === id);
    const before = overlaps.filter(a => a.employeeId === id).map(a => data.policies.find(p => p.id === a.workPolicyId)).map(p => p && `${p.name} v${p.version}`);
    return `${data.people.find(p => p.id === id)?.name} · ${[...new Set(before)].join(", ") || "기존 배정 없음"} → ${targetLabel} · 종료 근무 ${days.filter(d => d.clockOutAt).length}일 · 종료 후 계산 ${days.filter(d => !d.clockOutAt).length}일`;
  });
  const settlementMonths = [...months].sort().map(month => ({month, finalized:periods.some(p => p.periodStart.startsWith(month) && p.status === "FINALIZED")}));
  const sessionState = impacted.map(r => [r.id, r.clockInAt, r.clockOutAt]);
  const revision = createHash("sha256").update(JSON.stringify([
    data.revision, ids, draft ?? policyId, from, to, reason, sessionState, settlementMonths,
  ])).digest("hex");
  const preview = { revision, summary, settlementMonths };
  if (body.preview === true) return { id:"", preview };
  if (body.review !== revision) throw new ConfigurationError(409,"소급 영향을 다시 확인하세요.");
  if (draft) {
    await tx.update(s.workPolicies).set(draft.archiveSource ? { archivedAt: new Date() } : { effectiveTo: from })
      .where(eq(s.workPolicies.id, draft.sourceId));
    await tx.insert(s.workPolicies).values({ ...draft.values, id: policyId });
  }
  for (const a of overlaps) {
    if (a.effectiveFrom < from) await tx.update(s.employeePolicyAssignments).set({effectiveTo:from}).where(eq(s.employeePolicyAssignments.id,a.id));
    else await tx.delete(s.employeePolicyAssignments).where(eq(s.employeePolicyAssignments.id,a.id));
    if (to && (!a.effectiveTo || a.effectiveTo > to)) await tx.insert(s.employeePolicyAssignments).values({...a,id:randomUUID(),effectiveFrom:to});
  }
  const replacements = changes.map(a => ({ ...a, id: randomUUID() }));
  if (replacements.length) await tx.insert(s.employeePolicyAssignments).values(replacements);
  for (const r of impacted) if (r.clockOutAt) await recalculateInTransaction(tx,r.employeeId,{from:r.workDate,to:dayAfter(r.workDate)});
  const auditId = randomUUID();
  await tx.insert(s.auditLogs).values({id:auditId,actorId,action:draft ? "policy.create.retroactive" : "policy.retroactive",targetType:"WORK_POLICY",targetId:policyId,metadata:{reason,sourcePolicyId:draft?.sourceId,before:overlaps,after:replacements,openSessions,preview}});
  return { id: draft ? policyId : auditId, preview };
}
