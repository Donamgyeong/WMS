import { payrollRoster } from "@/modules/payroll/batch";
import { isPayrollEmployee } from "@/modules/payroll/eligibility";
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { authorize, type Principal } from "@/modules/identity/domain";
import { evaluatePayroll, lockPayrollInputs, monthRange } from "@/modules/payroll/calculation-service";
import type { Db, Tx } from "@/modules/worktime/repository";
import { difference, objectBody, requiredText, SettlementError, sumAmounts } from "./domain";
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v) ?? "null").digest("hex");
async function audit(tx: Tx, actor: Principal, action: string, targetId: string, metadata: unknown) {
  await tx.insert(s.auditLogs).values({ id: randomUUID(), actorId: actor.employeeId, action, targetType: "SETTLEMENT", targetId, metadata: { schemaVersion: 1, ...(metadata as object) } });
}
async function periodLock(tx: Tx, month: string) {
  const { from } = monthRange(month);
  await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'payroll:' + from}))`);
}
async function latestForPeriod(tx: Tx, periodId: string) {
  const all = await tx.select().from(s.payrollCalculations).where(eq(s.payrollCalculations.payrollPeriodId, periodId)).orderBy(asc(s.payrollCalculations.employeeId), desc(s.payrollCalculations.calculationVersion));
  const latest = new Map<string, typeof all[number]>();
  for (const row of all) if (!latest.has(row.employeeId)) latest.set(row.employeeId, row);
  const { rows: admins } = await tx.execute<{ id: string }>(sql`select e.id from employees e where not ${isPayrollEmployee(sql`e.id`)}`);
  const excluded = new Set(admins.map(a => a.id));
  return [...latest.values()].filter(c => !excluded.has(c.employeeId));
}
async function periodView(tx: Tx, month: string) {
  const { from, to } = monthRange(month);
  const [period] = await tx.select().from(s.payrollPeriods).where(and(eq(s.payrollPeriods.periodStart, from), eq(s.payrollPeriods.periodEnd, to)));
  const roster = await payrollRoster(tx,month);
  if (!period) return { period: null, revision: "", targets: [], blockers:roster.map(r => r.name + (r.eligible ? " · 계산 필요" : " · 재직 기간 확인 필요")) };
  const latest = await latestForPeriod(tx, period.id);
  const people = await tx.select({ id: s.employees.id, name: sql<string>`coalesce(${s.employees.name}, ${s.user.name})` }).from(s.employees).innerJoin(s.user, eq(s.user.id, s.employees.userId));
  const targets = latest.map(c => ({ calculationId: c.id, employeeId: c.employeeId, name: people.find(p => p.id === c.employeeId)?.name ?? c.employeeId, version: c.calculationVersion, status: c.status, total: c.totalCalculatedPay, reasons: c.unresolvedReasons }));
  const blockers = roster.flatMap(r => {
    if (!r.eligible) return [r.name + " · 재직 기간 확인 필요"];
    if (!latest.some(c => c.employeeId === r.id)) return [r.name + " · 계산 필요"];
    if (r.status === "대기" || r.status === "실패") return [r.name + " · 일괄 계산 " + r.status];
    return [];
  });
  for (const c of latest) if (!roster.some(r => r.id === c.employeeId)) blockers.push((people.find(p => p.id === c.employeeId)?.name ?? c.employeeId) + " · 재직 기간과 계산 대상 불일치");
  return { period, revision: hash({ period, latest, roster }), targets, blockers };
}
export async function readFinalization(db: Db, actor: Principal, month: string) {
  authorize(actor, "ADMIN");
  return db.transaction(async tx => {
    await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`);
    return periodView(tx, month);
  });
}
export async function finalizePeriod(db: Db, actor: Principal, periodId: string, body: unknown) {
  authorize(actor, "ADMIN");
  const v = objectBody(body, ["revision", "calculationIds"]);
  const revision = requiredText(v.revision, "조회 버전");
  if (!Array.isArray(v.calculationIds) || !v.calculationIds.length || v.calculationIds.length > 10000 || v.calculationIds.some(id => typeof id !== "string" || !id || id.length > 254) || new Set(v.calculationIds).size !== v.calculationIds.length) throw new SettlementError(400, "확정 대상 계산을 확인하세요.");
  const ids = [...v.calculationIds as string[]].sort();
  return db.transaction(async tx => {
    const [initial] = await tx.select().from(s.payrollPeriods).where(eq(s.payrollPeriods.id, periodId));
    if (!initial) throw new SettlementError(404, "정산 기간이 없습니다.");
    const month = initial.periodStart.slice(0, 7);
    await periodLock(tx, month); await lockPayrollInputs(tx);
    const [period] = await tx.select().from(s.payrollPeriods).where(eq(s.payrollPeriods.id, periodId)).for("update");
    const [existing] = await tx.select().from(s.payrollFinalizations).where(eq(s.payrollFinalizations.payrollPeriodId, periodId));
    if (period.status === "FINALIZED") {
      if (existing?.revision === revision && JSON.stringify(existing.targets.map(t => t.calculationId).sort()) === JSON.stringify(ids)) return { finalization: existing, replayed: true };
      throw new SettlementError(409, "이미 확정된 정산입니다. 다시 조회하세요.");
    }
    await tx.execute(sql`LOCK TABLE employees IN SHARE ROW EXCLUSIVE MODE`);
    const view = await periodView(tx, month);
    if (view.blockers.length) throw new SettlementError(409,view.blockers.join(", "));
    if (view.revision !== revision || JSON.stringify(view.targets.map(t => t.calculationId).sort()) !== JSON.stringify(ids)) throw new SettlementError(409, "확정 대상이 변경되었거나 누락되었습니다. 다시 검토하세요.");
    const targets = await latestForPeriod(tx, periodId);
    for (const c of targets) {
      await tx.select().from(s.employees).where(eq(s.employees.id, c.employeeId)).for("update");
      await tx.select().from(s.payrollCalculations).where(eq(s.payrollCalculations.id, c.id)).for("update");
      const current = await evaluatePayroll(tx, c.employeeId, month);
      const snapshot = c.inputSnapshot as { fingerprint?: string; result?: unknown };
      if (c.status !== "CALCULATED" || c.contractId !== current.contract?.id || c.totalCalculatedPay === null || c.unresolvedReasons.length || snapshot.fingerprint !== current.fingerprint || hash(canonical(snapshot.result)) !== hash(canonical(JSON.parse(JSON.stringify(current.result))))) throw new SettlementError(409, "미확정이거나 입력이 변경된 계산입니다. 월 임금을 다시 계산하세요.");
      // Check stored columns and every saved line against a fresh calculation, beyond JSON snapshots.
      const r = current.result;
      for (const [key, expected] of Object.entries({ regularMinutes: r.regularMinutes, overtimeMinutes: r.overtimeMinutes, nightOvertimeMinutes: r.nightOvertimeMinutes, includedOvertimeMinutes: r.includedOvertimeMinutes, payableOvertimeMinutes: r.payableOvertimeMinutes, regularPay: r.regularPay, fixedAllowancePay: r.fixedAllowance, additionalOvertimePay: r.additionalOvertimePay, totalCalculatedPay: r.totalCalculatedPay })) {
        if (c[key as keyof typeof c] !== expected) throw new SettlementError(409, "저장된 계산 합계가 근거와 다릅니다. 다시 계산하세요.");
      }
      const lines = await tx.select().from(s.payrollLineItems).where(eq(s.payrollLineItems.payrollCalculationId, c.id));
      const stored = lines.map(l => JSON.stringify(l.basisSnapshot)).sort();
      const fresh = r.lines.map(l => JSON.stringify(JSON.parse(JSON.stringify(l)))).sort();
      // JSONB canonical key order differs from JS insertion order.
      if (hash(canonical(stored.map(l => JSON.parse(l)))) !== hash(canonical(fresh.map(l => JSON.parse(l))))) throw new SettlementError(409, "저장된 계산 구간이 근거와 다릅니다.");
      for (const line of lines) {
        const basis = line.basisSnapshot as Record<string, unknown>;
        for (const key of ["durationMinutes", "hourlyRate", "multiplier", "grossAmount", "includedMinutes", "payableMinutes", "additionalAmount"] as const) if (line[key] !== basis[key]) throw new SettlementError(409, "저장된 구간 금액이 근거와 다릅니다.");
      }
      await tx.update(s.payrollCalculations).set({ status: "FINALIZED" }).where(eq(s.payrollCalculations.id, c.id));
    }
    const [finalization] = await tx.insert(s.payrollFinalizations).values({ id: randomUUID(), payrollPeriodId: periodId, targets: targets.map(c => ({ employeeId: c.employeeId, calculationId: c.id })), revision, createdBy: actor.employeeId }).returning();
    await tx.update(s.payrollPeriods).set({ status: "FINALIZED", finalizedAt: new Date() }).where(eq(s.payrollPeriods.id, periodId));
    await audit(tx, actor, "settlement.finalize", periodId, { targets: finalization.targets, revision });
    return { finalization, replayed: false };
  });
}
const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canonical(x)])) : v;
async function original(tx: Tx, calculationId: string, lock = false) {
  const [c] = await tx.select().from(s.payrollCalculations).where(eq(s.payrollCalculations.id, calculationId));
  if (!c) throw new SettlementError(404, "정산 기록이 없습니다.");
  const [p] = await tx.select().from(s.payrollPeriods).where(eq(s.payrollPeriods.id, c.payrollPeriodId));
  const bounds = monthRange(p.periodStart.slice(0, 7));
  if (p.periodStart !== bounds.from || p.periodEnd !== bounds.to) throw new SettlementError(409, "월 단위 정산만 별도 정정할 수 있습니다.");
  if (lock) {
    await periodLock(tx, p.periodStart.slice(0, 7)); await lockPayrollInputs(tx);
    await tx.select().from(s.employees).where(eq(s.employees.id, c.employeeId)).for("update");
    await tx.select().from(s.payrollPeriods).where(eq(s.payrollPeriods.id, p.id)).for("update");
    await tx.select().from(s.payrollCalculations).where(eq(s.payrollCalculations.id, c.id)).for("update");
  }
  if (c.status !== "FINALIZED" || p.status !== "FINALIZED" || c.totalCalculatedPay === null) throw new SettlementError(409, "확정 원정산만 별도 정정할 수 있습니다.");
  const latest = await latestForPeriod(tx, p.id);
  if (latest.find(v => v.employeeId === c.employeeId)?.id !== c.id) throw new SettlementError(409, "확정 원정산 버전을 선택하세요.");
  return { calculation: c, period: p };
}
async function totals(tx: Tx, calculationId: string) {
  const adjustments = await tx.select().from(s.payrollAdjustments).where(eq(s.payrollAdjustments.payrollCalculationId, calculationId)).orderBy(asc(s.payrollAdjustments.createdAt), asc(s.payrollAdjustments.id));
  return { adjustments, adjustmentTotal: sumAmounts(adjustments.map(a => a.amount)), revision: hash(adjustments), legacy: adjustments.some(a => !a.kind || !a.basisSnapshot) };
}
export async function readAdjustments(db: Db, actor: Principal, calculationId: string) {
  authorize(actor, "ADMIN");
  return db.transaction(async tx => {
    await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`);
    const orig = await original(tx, calculationId);
    const t = await totals(tx, calculationId);
    const people = await tx.select({ id: s.employees.id, name: sql<string>`coalesce(${s.employees.name}, ${s.user.name})` }).from(s.employees).innerJoin(s.user, eq(s.user.id, s.employees.userId));
    return { ...orig, ...t, appliedTotal: sumAmounts([orig.calculation.totalCalculatedPay!, t.adjustmentTotal]), adjustments: t.adjustments.map(a => ({ ...a, actorName: people.find(p => p.id === a.createdBy)?.name ?? a.createdBy })) };
  });
}
export async function createReview(db: Db, actor: Principal, calculationId: string) {
  authorize(actor, "ADMIN");
  return db.transaction(async tx => {
    const orig = await original(tx, calculationId, true);
    const t = await totals(tx, calculationId);
    if (t.legacy) throw new SettlementError(409, "기존 조정 이력의 근거 검증이 필요하여 별도 정정을 보류합니다.");
    const current = await evaluatePayroll(tx, orig.calculation.employeeId, orig.period.periodStart.slice(0, 7));
    const [review] = await tx.insert(s.payrollAdjustmentReviews).values({ id: randomUUID(), payrollCalculationId: calculationId, fingerprint: current.fingerprint, adjustmentRevision: t.revision, originalAmount: orig.calculation.totalCalculatedPay!, adjustmentTotal: t.adjustmentTotal, comparisonAmount: current.result.totalCalculatedPay, difference: difference(current.result.totalCalculatedPay, orig.calculation.totalCalculatedPay!, t.adjustmentTotal), snapshot: { schemaVersion: 1, ...current.basis, fingerprint: current.fingerprint, result: current.result }, createdBy: actor.employeeId }).returning();
    await audit(tx, actor, "settlement.review", review.id, { calculationId, fingerprint: review.fingerprint, revision: t.revision });
    return review;
  });
}
export async function recordAdjustment(db: Db, actor: Principal, calculationId: string, body: unknown) {
  authorize(actor, "ADMIN");
  const v = objectBody(body, ["reviewId", "reason", "revision", "requestKey"]);
  const reviewId = requiredText(v.reviewId, "검토 기록"), reason = requiredText(v.reason, "사유", 2000), revision = requiredText(v.revision, "조회 버전"), requestKey = requiredText(v.requestKey, "요청 키");
  return db.transaction(async tx => {
    const orig = await original(tx, calculationId, true);
    const [existing] = await tx.select().from(s.payrollAdjustments).where(eq(s.payrollAdjustments.requestKey, requestKey));
    if (existing) {
      if (existing.kind === "DIFFERENCE" && existing.payrollCalculationId === calculationId && existing.reviewId === reviewId && existing.reason === reason && existing.revision === revision && existing.createdBy === actor.employeeId) return existing;
      throw new SettlementError(409, "요청 키가 다른 내용에 사용되었습니다.");
    }
    const [review] = await tx.select().from(s.payrollAdjustmentReviews).where(and(eq(s.payrollAdjustmentReviews.id, reviewId), eq(s.payrollAdjustmentReviews.payrollCalculationId, calculationId)));
    if (!review) throw new SettlementError(404, "해당 정산의 검토 기록이 없습니다.");
    const t = await totals(tx, calculationId);
    if (t.legacy || revision !== t.revision || review.adjustmentRevision !== revision) throw new SettlementError(409, "정정 이력이 변경되었습니다. 다시 검토하세요.");
    const current = await evaluatePayroll(tx, orig.calculation.employeeId, orig.period.periodStart.slice(0, 7));
    if (current.fingerprint !== review.fingerprint) throw new SettlementError(409, "계산 입력이 변경되었습니다. 다시 검토하세요.");
    const amount = difference(current.result.totalCalculatedPay, orig.calculation.totalCalculatedPay!, t.adjustmentTotal);
    if (current.result.status !== "CALCULATED" || amount === null || amount === "0" || amount !== review.difference) throw new SettlementError(409, "미확정이거나 차액이 없어 정정을 기록할 수 없습니다.");
    const [adjustment] = await tx.insert(s.payrollAdjustments).values({ id: randomUUID(), payrollCalculationId: calculationId, amount, reason, createdBy: actor.employeeId, kind: "DIFFERENCE", reviewId, requestKey, revision, basisSnapshot: { schemaVersion: 1, fingerprint: review.fingerprint, originalAmount: orig.calculation.totalCalculatedPay, beforeTotal: sumAmounts([orig.calculation.totalCalculatedPay!, t.adjustmentTotal]), afterTotal: current.result.totalCalculatedPay } }).returning();
    await audit(tx, actor, "settlement.adjust", adjustment.id, { calculationId, reviewId, amount, reason, beforeTotal: sumAmounts([orig.calculation.totalCalculatedPay!, t.adjustmentTotal]), afterTotal: current.result.totalCalculatedPay });
    return adjustment;
  });
}
export async function reverseAdjustment(db: Db, actor: Principal, adjustmentId: string, body: unknown) {
  authorize(actor, "ADMIN");
  const v = objectBody(body, ["reason", "revision", "requestKey"]);
  const reason = requiredText(v.reason, "취소 사유", 2000), revision = requiredText(v.revision, "조회 버전"), requestKey = requiredText(v.requestKey, "요청 키");
  return db.transaction(async tx => {
    const [target] = await tx.select().from(s.payrollAdjustments).where(eq(s.payrollAdjustments.id, adjustmentId));
    if (!target) throw new SettlementError(404, "정정 기록이 없습니다.");
    const orig = await original(tx, target.payrollCalculationId, true);
    const [existing] = await tx.select().from(s.payrollAdjustments).where(eq(s.payrollAdjustments.requestKey, requestKey));
    if (existing) {
      if (existing.kind === "REVERSAL" && existing.reversalOf === adjustmentId && existing.reason === reason && existing.revision === revision && existing.createdBy === actor.employeeId) return existing;
      throw new SettlementError(409, "요청 키가 다른 내용에 사용되었습니다.");
    }
    const t = await totals(tx, target.payrollCalculationId);
    if (t.legacy || target.kind !== "DIFFERENCE" || revision !== t.revision || t.adjustments.some(a => a.reversalOf === adjustmentId)) throw new SettlementError(409, "취소 대상이나 정정 이력이 변경되었습니다. 다시 조회하세요.");
    const amount = difference("0", target.amount, "0")!;
    const beforeTotal = sumAmounts([orig.calculation.totalCalculatedPay!, t.adjustmentTotal]);
    const [reversal] = await tx.insert(s.payrollAdjustments).values({ id: randomUUID(), payrollCalculationId: target.payrollCalculationId, amount, reason, createdBy: actor.employeeId, kind: "REVERSAL", reversalOf: adjustmentId, requestKey, revision, basisSnapshot: { schemaVersion: 1, targetId: adjustmentId, beforeTotal, afterTotal: sumAmounts([beforeTotal, amount]) } }).returning();
    await audit(tx, actor, "settlement.reverse", reversal.id, { calculationId: target.payrollCalculationId, adjustmentId, amount, reason, beforeTotal, afterTotal: sumAmounts([beforeTotal, amount]) });
    return reversal;
  });
}
