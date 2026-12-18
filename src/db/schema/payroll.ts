import { sql } from "drizzle-orm";
import { pgSchema, text, integer, date, jsonb, check, unique, foreignKey } from "drizzle-orm/pg-core";
import { employees } from "./identity";
import { workSegments } from "./attendance";
import { id, employeeId, effective, instant, minutes, money, version } from "./common";
export const payroll = pgSchema("payroll");
export const compensationContracts = payroll.table("compensation_contracts",{id:id(),employeeId:employeeId(),hourlyRate:money("hourly_rate"),baseSalary:money("base_salary"),overtimeHourlyRate:money("overtime_hourly_rate"),monthlyStandardHours:money("monthly_standard_hours"),weeklyScheduledMinutes:integer("weekly_scheduled_minutes"),...effective(),includedOvertimeMinutes:integer("included_overtime_minutes").notNull().default(960),fixedOvertimeAllowance:money("fixed_overtime_allowance"),allocationPolicy:text("allocation_policy").notNull().default("UNDECIDED"),allowanceComparisonPolicy:text("allowance_comparison_policy").notNull().default("UNDECIDED")},t=>[check("contract_rate_positive",sql`${t.hourlyRate} IS NULL OR ${t.hourlyRate}>0`),check("contract_salary_values",sql`(${t.baseSalary} IS NULL OR ${t.baseSalary}>0) AND (${t.overtimeHourlyRate} IS NULL OR ${t.overtimeHourlyRate}>0)`),unique("contract_employee_key").on(t.id,t.employeeId),check("contract_work_values",sql`(${t.monthlyStandardHours} IS NULL OR ${t.monthlyStandardHours}>0) AND (${t.weeklyScheduledMinutes} IS NULL OR ${t.weeklyScheduledMinutes} BETWEEN 1 AND 2400)`),check("contract_values",sql`${t.includedOvertimeMinutes}>=0 AND (${t.fixedOvertimeAllowance} IS NULL OR ${t.fixedOvertimeAllowance}>=0)`)]);
export const payrollPeriods = payroll.table("payroll_periods",{id:id(),periodStart:date("period_start").notNull(),periodEnd:date("period_end").notNull(),status:text("status",{enum:["OPEN","CALCULATED","FINALIZED"]}).notNull().default("OPEN"),finalizedAt:instant("finalized_at")},t=>[unique("period_dates").on(t.periodStart,t.periodEnd),check("period_interval",sql`${t.periodStart}<${t.periodEnd}`),check("period_finalized_at",sql`(${t.status}='FINALIZED')=(${t.finalizedAt} IS NOT NULL)`)]);
export const payrollCalculations = payroll.table("payroll_calculations",{id:id(),payrollPeriodId:text("payroll_period_id").notNull().references(()=>payrollPeriods.id),employeeId:employeeId(),contractId:text("contract_id"),regularMinutes:minutes("regular_minutes"),overtimeMinutes:minutes("overtime_minutes"),nightOvertimeMinutes:minutes("night_overtime_minutes"),includedOvertimeMinutes:minutes("included_overtime_minutes"),payableOvertimeMinutes:minutes("payable_overtime_minutes"),regularPay:money("regular_pay"),fixedAllowancePay:money("fixed_allowance_pay").default("0"),additionalOvertimePay:money("additional_overtime_pay"),totalCalculatedPay:money("total_calculated_pay"),calculationVersion:version(),status:text("status",{enum:["UNRESOLVED","CALCULATED","FINALIZED"]}).notNull().default("UNRESOLVED"),unresolvedReasons:jsonb("unresolved_reasons").$type<string[]>().notNull(),inputSnapshot:jsonb("input_snapshot").notNull()},t=>[foreignKey({columns:[t.contractId,t.employeeId],foreignColumns:[compensationContracts.id,compensationContracts.employeeId]}),unique("payroll_employee_version").on(t.payrollPeriodId,t.employeeId,t.calculationVersion),check("calculation_values",sql`${t.calculationVersion}>0 AND ${t.regularMinutes}>=0 AND ${t.overtimeMinutes}>=0 AND ${t.nightOvertimeMinutes} BETWEEN 0 AND ${t.overtimeMinutes} AND ${t.includedOvertimeMinutes} BETWEEN 0 AND ${t.overtimeMinutes} AND (${t.payableOvertimeMinutes} IS NULL OR ${t.payableOvertimeMinutes}=${t.overtimeMinutes}-${t.includedOvertimeMinutes}) AND ${t.regularPay}>=0 AND (${t.additionalOvertimePay} IS NULL OR ${t.additionalOvertimePay}>=0) AND (${t.totalCalculatedPay} IS NULL OR ${t.totalCalculatedPay}=${t.regularPay}+${t.additionalOvertimePay}+${t.fixedAllowancePay})`),check("unresolved_amounts",sql`(${t.status}='UNRESOLVED' AND ${t.additionalOvertimePay} IS NULL AND ${t.totalCalculatedPay} IS NULL) OR (${t.status}<>'UNRESOLVED' AND ${t.additionalOvertimePay} IS NOT NULL AND ${t.totalCalculatedPay} IS NOT NULL AND ${t.contractId} IS NOT NULL AND ${t.regularMinutes} IS NOT NULL AND ${t.overtimeMinutes} IS NOT NULL AND ${t.nightOvertimeMinutes} IS NOT NULL AND ${t.includedOvertimeMinutes} IS NOT NULL AND ${t.regularPay} IS NOT NULL AND ${t.fixedAllowancePay} IS NOT NULL AND ${t.payableOvertimeMinutes} IS NOT NULL AND ${t.unresolvedReasons}='[]'::jsonb)`)]);
export const payrollLineItems = payroll.table("payroll_line_items",{id:id(),payrollCalculationId:text("payroll_calculation_id").notNull().references(()=>payrollCalculations.id),workSegmentId:text("work_segment_id").references(()=>workSegments.id),durationMinutes:minutes("duration_minutes").notNull(),hourlyRate:money("hourly_rate"),multiplier:money("multiplier"),grossAmount:money("gross_amount"),includedMinutes:minutes("included_minutes"),payableMinutes:minutes("payable_minutes"),additionalAmount:money("additional_amount"),basisSnapshot:jsonb("basis_snapshot").notNull()},t=>[check("line_values",sql`${t.durationMinutes}>0 AND ${t.hourlyRate}>0 AND (${t.multiplier} IS NULL OR ${t.multiplier}>0) AND (${t.grossAmount} IS NULL OR ${t.grossAmount}>=0) AND (${t.includedMinutes} IS NULL OR ${t.includedMinutes} BETWEEN 0 AND ${t.durationMinutes}) AND (${t.payableMinutes} IS NULL OR ${t.payableMinutes} BETWEEN 0 AND ${t.durationMinutes}) AND (${t.additionalAmount} IS NULL OR ${t.additionalAmount}>=0)`)]);
export const payrollFinalizations = payroll.table("payroll_finalizations", {
  id: id(), payrollPeriodId: text("payroll_period_id").notNull().references(() => payrollPeriods.id),
  targets: jsonb("targets").$type<{ employeeId: string; calculationId: string }[]>().notNull(),
  revision: text("revision").notNull(), createdBy: text("created_by").notNull().references(() => employees.id),
  createdAt: instant("created_at").notNull().defaultNow(),
}, t => [unique("finalization_period").on(t.payrollPeriodId)]);
export const payrollAdjustmentReviews = payroll.table("payroll_adjustment_reviews", {
  id: id(), payrollCalculationId: text("payroll_calculation_id").notNull().references(() => payrollCalculations.id),
  fingerprint: text("fingerprint").notNull(), adjustmentRevision: text("adjustment_revision").notNull(),
  originalAmount: money("original_amount").notNull(), adjustmentTotal: money("adjustment_total").notNull(),
  comparisonAmount: money("comparison_amount"), difference: money("difference"),
  snapshot: jsonb("snapshot").notNull(), createdBy: text("created_by").notNull().references(() => employees.id),
  createdAt: instant("created_at").notNull().defaultNow(),
});
export const payrollAdjustments = payroll.table("payroll_adjustments", {
  id: id(), payrollCalculationId: text("payroll_calculation_id").notNull().references(() => payrollCalculations.id),
  amount: money("amount").notNull(), reason: text("reason").notNull(),
  createdBy: text("created_by").notNull().references(() => employees.id), createdAt: instant("created_at").notNull().defaultNow(),
  // Nullable additions preserve legacy records without inventing provenance.
  kind: text("kind", { enum: ["DIFFERENCE", "REVERSAL"] }),
  reviewId: text("review_id").references(() => payrollAdjustmentReviews.id),
  reversalOf: text("reversal_of"), requestKey: text("request_key"), revision: text("revision"),
  basisSnapshot: jsonb("basis_snapshot"),
}, t => [unique("adjustment_review_once").on(t.reviewId), unique("adjustment_reversal_once").on(t.reversalOf), unique("adjustment_request_once").on(t.requestKey),
  foreignKey({ columns: [t.reversalOf], foreignColumns: [t.id] }),
  check("adjustment_new_shape", sql`${t.kind} IS NULL OR (${t.requestKey} IS NOT NULL AND ${t.revision} IS NOT NULL AND ${t.basisSnapshot} IS NOT NULL AND length(trim(${t.reason}))>0 AND ${t.amount}<>0 AND ((${t.kind}='DIFFERENCE' AND ${t.reviewId} IS NOT NULL AND ${t.reversalOf} IS NULL) OR (${t.kind}='REVERSAL' AND ${t.reviewId} IS NULL AND ${t.reversalOf} IS NOT NULL)))`),
]);
export const auditLogs = payroll.table("audit_logs",{id:id(),actorId:text("actor_id").notNull().references(()=>employees.id),action:text("action").notNull(),targetType:text("target_type").notNull(),targetId:text("target_id").notNull(),metadata:jsonb("metadata").notNull(),occurredAt:instant("occurred_at").notNull().defaultNow()});

// Immutable source archive for the one-time contract/rate migration.
export const compensationMigrationArchives = payroll.table("compensation_migration_archives", {
  id: id(), snapshot: jsonb("snapshot").notNull(), createdAt: instant("created_at").notNull().defaultNow(),
});

export const payrollBatchItems = payroll.table("batch_items", {
  id: id(), month: text("month").notNull(), employeeId: employeeId(),
  actorId: text("actor_id").notNull().references(() => employees.id),
  status: text("status").notNull(), detail: text("detail").notNull(),
}, t => [unique("batch_month_employee").on(t.month, t.employeeId)]);
