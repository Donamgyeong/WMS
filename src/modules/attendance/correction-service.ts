import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { authorize, type Principal } from "@/modules/identity/domain";
import { parseSettings } from "@/modules/policy/settings";
import { loadInput, type Tx } from "@/modules/worktime/repository";
import { recalculateInTransaction } from "@/modules/worktime/service";
import { dayAfter } from "@/modules/worktime/engine";
import { AttendanceError } from "./domain";
import { parseCorrection, replayCorrections, validateCorrectedEvents } from "./correction-domain";
const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, value]) => [k, canonical(value)])) : v;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(canonical(v))).digest("hex");
async function lock(tx: Tx, employeeId: string) {
  await tx.select().from(s.employees).where(eq(s.employees.id, employeeId)).for("update");
}
async function decisionTime(tx: Tx, sessionId: string) {
  const [last] = await tx.select().from(s.correctionRequests).where(and(eq(s.correctionRequests.sessionId, sessionId), eq(s.correctionRequests.status, "APPROVED"))).orderBy(desc(s.correctionRequests.decidedAt)).limit(1);
  return new Date(Math.max(Date.now(), (last?.decidedAt?.getTime() ?? 0) + 1));
}
async function notify(tx: Tx, employeeId: string, requestId: string, kind: string, title: string) {
  await tx.insert(s.notifications).values({ id: randomUUID(), employeeId, requestId, kind, title }).onConflictDoNothing();
}
async function validate(tx: Tx, source: typeof s.workSessions.$inferSelect, changes: ReturnType<typeof parseCorrection>["changes"], id: string) {
  const input = await loadInput(tx, source, new Date());
  if (input.evidence.corrections.length) throw new AttendanceError(409, "기존 승인 정정의 재생 계약을 먼저 확인해야 합니다.");
  const events = replayCorrections(input.events, [{ id, changes }]);
  const eventValues = (values: typeof events) => values.map(e => [e.id, e.eventType, e.occurredAt.toISOString()]);
  if (hash(eventValues(events)) === hash(eventValues(input.events))) throw new AttendanceError(400, "변경된 기록이 없습니다.");
  validateCorrectedEvents(events, source.workDate);
  const others = await tx.select().from(s.workSessions).where(and(eq(s.workSessions.employeeId, source.employeeId), eq(s.workSessions.calculationVersion, 1), sql`${s.workSessions.id} <> ${source.id}`));
  for (const other of others) {
    const otherInput = await loadInput(tx, other, new Date());
    const start = otherInput.events[0]?.occurredAt ?? other.clockInAt;
    const end = otherInput.events.at(-1)?.eventType === "CLOCK_OUT" ? otherInput.events.at(-1)!.occurredAt : new Date();
    if (start && events[0].occurredAt < end && events.at(-1)!.occurredAt > start) throw new AttendanceError(409, "다른 근무 세션과 시간이 겹칩니다.");
  }
  return { input, fingerprint: hash({ events: input.events, requests: input.evidence.approvedRequests.map(r => r.id) }) };
}
export async function submitCorrection(actor: Principal, value: unknown) {
  authorize(actor);
  const v = parseCorrection(value);
  return getDb().transaction(async tx => {
    await lock(tx, actor.employeeId);
    const [existing] = await tx.select().from(s.correctionRequests).where(and(eq(s.correctionRequests.employeeId, actor.employeeId), eq(s.correctionRequests.requestId, v.requestId)));
    if (existing) {
      if (existing.sessionId !== v.sessionId || existing.reason !== v.reason || hash(existing.changes) !== hash(v.changes)) throw new AttendanceError(409, "요청 ID가 다른 내용에 사용되었습니다.");
      return existing;
    }
    const [source] = await tx.select().from(s.workSessions).where(and(eq(s.workSessions.id, v.sessionId), eq(s.workSessions.employeeId, actor.employeeId), eq(s.workSessions.calculationVersion, 1)));
    if (!source) throw new AttendanceError(404, "본인의 원본 근무 세션을 선택하세요.");
    const [pending] = await tx.select().from(s.correctionRequests).where(and(eq(s.correctionRequests.sessionId, source.id), or(eq(s.correctionRequests.status, "PENDING"), eq(s.correctionRequests.status, "UNDECIDED"))));
    if (pending) throw new AttendanceError(409, "이미 처리 대기 중인 정정이 있습니다.");
    const id = randomUUID();
    const { input, fingerprint } = await validate(tx, source, v.changes, id);
    const policies = input.evidence.assignments.filter(p => p.assignment.effectiveFrom <= source.workDate && (!p.assignment.effectiveTo || p.assignment.effectiveTo > source.workDate) && p.policy.effectiveFrom <= source.workDate && (!p.policy.effectiveTo || p.policy.effectiveTo > source.workDate));
    const policy = policies.length === 1 ? policies[0].policy : null;
    const approval = policy ? parseSettings(policy.settings).correctionApproval : "UNDECIDED";
    const status = approval === "REQUIRED" ? "PENDING" : approval === "NOT_REQUIRED" ? "APPROVED" : "UNDECIDED";
    const [request] = await tx.insert(s.correctionRequests).values({ id, employeeId: actor.employeeId, ...v, policyId: policy?.id, approvalPolicy: approval, baseFingerprint: fingerprint, status, ...(status === "APPROVED" ? { decidedBy: actor.employeeId, decidedAt: await decisionTime(tx, source.id), decisionReason: "정책에 따른 승인 생략" } : {}) }).returning();
    await tx.insert(s.correctionHistory).values({ id: randomUUID(), requestId: id, actorId: actor.employeeId, action: status, reason: v.reason });
    if (status === "APPROVED") {
      await recalculateInTransaction(tx, actor.employeeId, { from: source.workDate, to: dayAfter(source.workDate) });
      await notify(tx, actor.employeeId, id, "APPROVED", "근태 정정이 승인 생략 정책에 따라 반영되었습니다.");
    } else {
      const admins = await tx.select({ id: s.employees.id }).from(s.employees).innerJoin(s.employeeRoles, eq(s.employeeRoles.employeeId, s.employees.id)).where(and(eq(s.employeeRoles.role, "ADMIN"), eq(s.employees.active, true)));
      for (const admin of admins) if (admin.id !== actor.employeeId) await notify(tx, admin.id, id, status, status === "PENDING" ? "근태 정정 승인 요청이 있습니다." : "승인 정책 미정으로 정정 반영이 보류되었습니다.");
    }
    return request;
  });
}
export async function decideCorrection(actor: Principal, value: unknown) {
  authorize(actor, "ADMIN");
  const v = value as { id?: string; decision?: string; reason?: string };
  if (!v || typeof v.id !== "string" || !["APPROVED", "REJECTED"].includes(v.decision ?? "") || typeof v.reason !== "string" || !v.reason!.trim() || v.reason.length > 2000) throw new AttendanceError(400, "처리 결과와 사유를 입력하세요.");
  return getDb().transaction(async tx => {
    const [initial] = await tx.select().from(s.correctionRequests).where(eq(s.correctionRequests.id, v.id!));
    if (!initial) throw new AttendanceError(404, "정정 요청이 없습니다.");
    await lock(tx, initial.employeeId);
    const [request] = await tx.select().from(s.correctionRequests).where(eq(s.correctionRequests.id, initial.id)).for("update");
    if (request.employeeId === actor.employeeId) throw new AttendanceError(403, "본인 정정은 다른 관리자가 처리해야 합니다.");
    if (request.status === v.decision && request.decidedBy === actor.employeeId && request.decisionReason === v.reason!.trim()) return request;
    if (!["PENDING", "UNDECIDED"].includes(request.status)) throw new AttendanceError(409, "이미 처리된 요청입니다.");
    if (v.decision === "APPROVED" && request.approvalPolicy === "UNDECIDED") throw new AttendanceError(409, "신청 당시 승인 정책이 미정입니다. 반려 후 정책 확정 시 다시 신청하세요.");
    const [source] = await tx.select().from(s.workSessions).where(eq(s.workSessions.id, request.sessionId));
    if (v.decision === "APPROVED") {
      const { fingerprint } = await validate(tx, source, request.changes, request.id);
      if (fingerprint !== request.baseFingerprint) throw new AttendanceError(409, "신청 이후 원본이나 승인 정정이 변경되었습니다. 다시 신청하세요.");
    }
    const [saved] = await tx.update(s.correctionRequests).set({ status: v.decision as "APPROVED" | "REJECTED", decidedBy: actor.employeeId, decidedAt: await decisionTime(tx, source.id), decisionReason: v.reason!.trim() }).where(eq(s.correctionRequests.id, request.id)).returning();
    await tx.insert(s.correctionHistory).values({ id: randomUUID(), requestId: request.id, actorId: actor.employeeId, action: saved.status, reason: saved.decisionReason! });
    if (saved.status === "APPROVED") await recalculateInTransaction(tx, request.employeeId, { from: source.workDate, to: dayAfter(source.workDate) });
    await notify(tx, request.employeeId, request.id, saved.status, saved.status === "APPROVED" ? "근태 정정이 승인되어 근로시간에 반영되었습니다. 임금은 관리자 재계산이 필요합니다." : "근태 정정이 반려되었습니다.");
    return saved;
  });
}
export async function correctionInbox(actor: Principal, scope: "employee" | "admin" = "employee", selectedSessionId?: string) {
  authorize(actor, scope === "admin" ? "ADMIN" : undefined);
  const db = getDb();
  const requests = await db.select().from(s.correctionRequests).where(scope === "admin" ? undefined : eq(s.correctionRequests.employeeId, actor.employeeId)).orderBy(desc(s.correctionRequests.createdAt)).limit(200);
  const sessions = scope === "admin" ? [] : await db.select({ id: s.workSessions.id, workDate: s.workSessions.workDate }).from(s.workSessions).where(and(eq(s.workSessions.employeeId, actor.employeeId), eq(s.workSessions.calculationVersion, 1))).orderBy(desc(s.workSessions.workDate)).limit(100);
  if (scope === "employee" && selectedSessionId && !sessions.some(session => session.id === selectedSessionId)) {
    const [selected] = await db.select({ id: s.workSessions.id, workDate: s.workSessions.workDate }).from(s.workSessions).where(and(eq(s.workSessions.id, selectedSessionId), eq(s.workSessions.employeeId, actor.employeeId), eq(s.workSessions.calculationVersion, 1)));
    if (!selected) throw new AttendanceError(404, "본인의 정정 대상 근무 기록을 찾을 수 없습니다.");
    sessions.unshift(selected);
  }
  const events = [];
  for (const session of sessions) {
    const [source] = await db.select().from(s.workSessions).where(eq(s.workSessions.id, session.id));
    const input = await db.transaction(tx => loadInput(tx, source, new Date()));
    events.push({ ...session, events: input.events });
  }
  const history = requests.length ? await db.select().from(s.correctionHistory).where(sql`${s.correctionHistory.requestId} in (${sql.join(requests.map(r => sql`${r.id}`), sql`, `)})`).orderBy(asc(s.correctionHistory.createdAt)) : [];
  const alerts = await db.select().from(s.notifications).where(eq(s.notifications.employeeId, actor.employeeId)).orderBy(desc(s.notifications.createdAt)).limit(100);
  const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(s.notifications).where(and(eq(s.notifications.employeeId, actor.employeeId), sql`${s.notifications.readAt} is null`));
  const personIds = [...new Set(requests.flatMap(r => [r.employeeId, r.decidedBy]).concat(history.map(h => h.actorId)).filter((id): id is string => Boolean(id)))];
  const people = personIds.length ? await db.select({ id: s.employees.id, name: sql<string>`coalesce(${s.employees.name}, ${s.user.name})` }).from(s.employees).innerJoin(s.user, eq(s.user.id, s.employees.userId)).where(inArray(s.employees.id, personIds)) : [];
  const personName = (id: string | null) => people.find(p => p.id === id)?.name ?? "이름 미등록";
  const requestSessions = requests.length ? await db.select({ id: s.workSessions.id, workDate: s.workSessions.workDate }).from(s.workSessions).where(inArray(s.workSessions.id, requests.map(r => r.sessionId))) : [];
  const details = [];
  for (const request of requests) {
    const sourceEvents = await db.select({ id: s.attendanceEvents.id, eventType: s.attendanceEvents.eventType, occurredAt: s.attendanceEvents.occurredAt, beforeRequest: sql<boolean>`${s.attendanceEvents.recordedAt} <= (select created_at from correction_requests where id=${request.id})` }).from(s.attendanceEvents).where(and(eq(s.attendanceEvents.workSessionId, request.sessionId), eq(s.attendanceEvents.verificationStatus, "ACCEPTED"))).orderBy(asc(s.attendanceEvents.occurredAt));
    const originals = sourceEvents.map(({ id, eventType, occurredAt }) => ({ id, eventType, occurredAt }));
    const prior = await db.select().from(s.correctionRequests).where(and(eq(s.correctionRequests.sessionId, request.sessionId), eq(s.correctionRequests.status, "APPROVED"), sql`${s.correctionRequests.id} <> ${request.id} and ${s.correctionRequests.decidedAt} <= ${request.createdAt}`)).orderBy(asc(s.correctionRequests.decidedAt));
    const beforeEvents = replayCorrections(sourceEvents.filter(e => e.beforeRequest).map(e => ({ id: e.id, eventType: e.eventType, occurredAt: e.occurredAt, source: "PC" as const })), prior);
    details.push({ ...request, workDate: requestSessions.find(s => s.id === request.sessionId)?.workDate ?? null, beforeEvents, employeeName: personName(request.employeeId), decidedByName: request.decidedBy ? personName(request.decidedBy) : null, originalEvents: originals });
  }
  return { employeeId: actor.employeeId, canApprove: scope === "admin", requests: details, sessions: events, history: history.map(h => ({ ...h, actorName: personName(h.actorId) })), notifications: alerts, unreadCount: count.n };
}
export async function readNotification(actor: Principal, id: string) {
  authorize(actor);
  await getDb().update(s.notifications).set({ readAt: new Date() }).where(and(eq(s.notifications.id, id), eq(s.notifications.employeeId, actor.employeeId), sql`${s.notifications.readAt} is null`));
  return { ok: true };
}
