import { sql } from "drizzle-orm";
import { pgTable, text, jsonb, unique, foreignKey, check, index } from "drizzle-orm/pg-core";
import { id, employeeId, instant } from "./common";
import { employees } from "./identity";
import { workSessions } from "./attendance";
import { workPolicies } from "./policy";
import type { CorrectionChange } from "@/modules/attendance/correction-domain";
export const correctionRequests = pgTable("correction_requests", {
  id: id(), employeeId: employeeId(), sessionId: text("session_id").notNull(),
  requestId: text("request_id").notNull(), changes: jsonb("changes").$type<CorrectionChange[]>().notNull(),
  reason: text("reason").notNull(), policyId: text("policy_id").references(() => workPolicies.id),
  approvalPolicy: text("approval_policy").notNull(),
  status: text("status", { enum: ["UNDECIDED", "PENDING", "APPROVED", "REJECTED"] }).notNull(),
  baseFingerprint: text("base_fingerprint").notNull(),
  decidedBy: text("decided_by").references(() => employees.id), decisionReason: text("decision_reason"),
  decidedAt: instant("decided_at"), createdAt: instant("created_at").notNull().defaultNow(),
}, t => [unique("correction_request_key").on(t.employeeId, t.requestId),
  foreignKey({ columns: [t.sessionId, t.employeeId], foreignColumns: [workSessions.id, workSessions.employeeId] }),
  check("correction_request_status", sql`${t.status} in ('UNDECIDED','PENDING','APPROVED','REJECTED')`),
  check("correction_decision", sql`${t.status} not in ('APPROVED','REJECTED') or (${t.decidedAt} is not null and ${t.decidedBy} is not null)`),
]);
export const correctionHistory = pgTable("correction_history", {
  id: id(), requestId: text("request_id").notNull().references(() => correctionRequests.id),
  actorId: text("actor_id").notNull().references(() => employees.id), action: text("action").notNull(),
  reason: text("reason").notNull(), createdAt: instant("created_at").notNull().defaultNow(),
});
export const notifications = pgTable("notifications", {
  id: id(), employeeId: employeeId(), requestId: text("request_id").notNull().references(() => correctionRequests.id),
  kind: text("kind").notNull(), title: text("title").notNull(), readAt: instant("read_at"),
  createdAt: instant("created_at").notNull().defaultNow(),
}, t => [unique("notification_delivery").on(t.employeeId, t.requestId, t.kind), index("notification_recipient").on(t.employeeId, t.createdAt)]);
