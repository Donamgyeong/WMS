ALTER TABLE "payroll"."payroll_calculations" DROP CONSTRAINT "calculation_values";--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" DROP CONSTRAINT "unresolved_amounts";--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" ALTER COLUMN "contract_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" ALTER COLUMN "regular_minutes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" ALTER COLUMN "overtime_minutes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" ALTER COLUMN "night_overtime_minutes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" ALTER COLUMN "included_overtime_minutes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" ALTER COLUMN "regular_pay" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_line_items" ALTER COLUMN "hourly_rate" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "work_policies" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" ADD COLUMN "fixed_allowance_pay" numeric DEFAULT '0';--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" ADD CONSTRAINT "calculation_values" CHECK ("payroll"."payroll_calculations"."calculation_version">0 AND "payroll"."payroll_calculations"."regular_minutes">=0 AND "payroll"."payroll_calculations"."overtime_minutes">=0 AND "payroll"."payroll_calculations"."night_overtime_minutes" BETWEEN 0 AND "payroll"."payroll_calculations"."overtime_minutes" AND "payroll"."payroll_calculations"."included_overtime_minutes" BETWEEN 0 AND "payroll"."payroll_calculations"."overtime_minutes" AND ("payroll"."payroll_calculations"."payable_overtime_minutes" IS NULL OR "payroll"."payroll_calculations"."payable_overtime_minutes"="payroll"."payroll_calculations"."overtime_minutes"-"payroll"."payroll_calculations"."included_overtime_minutes") AND "payroll"."payroll_calculations"."regular_pay">=0 AND ("payroll"."payroll_calculations"."additional_overtime_pay" IS NULL OR "payroll"."payroll_calculations"."additional_overtime_pay">=0) AND ("payroll"."payroll_calculations"."total_calculated_pay" IS NULL OR "payroll"."payroll_calculations"."total_calculated_pay"="payroll"."payroll_calculations"."regular_pay"+"payroll"."payroll_calculations"."additional_overtime_pay"+"payroll"."payroll_calculations"."fixed_allowance_pay"));--> statement-breakpoint
ALTER TABLE "payroll"."payroll_calculations" ADD CONSTRAINT "unresolved_amounts" CHECK (("payroll"."payroll_calculations"."status"='UNRESOLVED' AND "payroll"."payroll_calculations"."additional_overtime_pay" IS NULL AND "payroll"."payroll_calculations"."total_calculated_pay" IS NULL) OR ("payroll"."payroll_calculations"."status"<>'UNRESOLVED' AND "payroll"."payroll_calculations"."additional_overtime_pay" IS NOT NULL AND "payroll"."payroll_calculations"."total_calculated_pay" IS NOT NULL AND "payroll"."payroll_calculations"."contract_id" IS NOT NULL AND "payroll"."payroll_calculations"."regular_minutes" IS NOT NULL AND "payroll"."payroll_calculations"."overtime_minutes" IS NOT NULL AND "payroll"."payroll_calculations"."night_overtime_minutes" IS NOT NULL AND "payroll"."payroll_calculations"."included_overtime_minutes" IS NOT NULL AND "payroll"."payroll_calculations"."regular_pay" IS NOT NULL AND "payroll"."payroll_calculations"."fixed_allowance_pay" IS NOT NULL AND "payroll"."payroll_calculations"."payable_overtime_minutes" IS NOT NULL AND "payroll"."payroll_calculations"."unresolved_reasons"='[]'::jsonb));--> statement-breakpoint
-- New engine snapshots use explicit versioned settings; legacy snapshots retain the old guards.
CREATE OR REPLACE FUNCTION protect_payroll_calculation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE period_status text; contract_policy text; comparison_policy text; allowance numeric; settings jsonb;
BEGIN
 IF TG_OP<>'INSERT' AND OLD.status='FINALIZED' THEN
  RAISE EXCEPTION 'finalized calculation is immutable' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' AND NEW.payroll_period_id<>OLD.payroll_period_id THEN
  RAISE EXCEPTION 'calculation period cannot change' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN
  SELECT status INTO period_status FROM payroll.payroll_periods WHERE id=OLD.payroll_period_id FOR UPDATE;
 ELSE
  SELECT status INTO period_status FROM payroll.payroll_periods WHERE id=NEW.payroll_period_id FOR UPDATE;
 END IF;
 IF period_status='FINALIZED' THEN RAISE EXCEPTION 'period is finalized' USING ERRCODE='23514'; END IF;
 IF TG_OP<>'DELETE' THEN
  SELECT allocation_policy,allowance_comparison_policy,fixed_overtime_allowance INTO contract_policy,comparison_policy,allowance FROM payroll.compensation_contracts WHERE id=NEW.contract_id FOR SHARE;
  IF NEW.input_snapshot->>'engineVersion'='payroll-v1' THEN
   settings := NEW.input_snapshot->'settings';
   IF NEW.status<>'UNRESOLVED' AND (
    NEW.contract_id IS NULL OR allowance IS NULL
    OR NOT coalesce(settings->>'allocation' IN ('CHRONOLOGICAL','GENERAL_FIRST','NIGHT_FIRST'),false)
    OR NOT coalesce(settings->>'allowanceComparison'='ENSURE_STATUTORY',false)
    OR NOT coalesce(settings->>'rounding' IN ('FLOOR','HALF_UP','CEIL'),false)
    OR NOT coalesce(settings->>'monthAttribution' IN ('WORK_DATE','ACTUAL_TIME'),false)
   ) THEN RAISE EXCEPTION 'explicit payroll settings required' USING ERRCODE='23514'; END IF;
  ELSIF (contract_policy='UNDECIDED' OR comparison_policy='UNDECIDED' OR allowance IS NULL) AND (NEW.status<>'UNRESOLVED' OR NEW.additional_overtime_pay IS NOT NULL OR NEW.total_calculated_pay IS NOT NULL) THEN
   RAISE EXCEPTION 'contract policy is unresolved' USING ERRCODE='23514';
  END IF;
  IF NEW.status='FINALIZED' AND NOT EXISTS (SELECT 1 FROM payroll.payroll_line_items WHERE payroll_calculation_id=NEW.id)
  THEN RAISE EXCEPTION 'finalization requires line items' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
--> statement-breakpoint
ALTER TABLE payroll.payroll_calculations ADD CONSTRAINT fixed_allowance_nonnegative CHECK (fixed_allowance_pay IS NULL OR fixed_allowance_pay>=0);
