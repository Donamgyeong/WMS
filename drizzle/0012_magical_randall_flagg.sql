CREATE TABLE "payroll"."payroll_adjustment_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"payroll_calculation_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"adjustment_revision" text NOT NULL,
	"original_amount" numeric NOT NULL,
	"adjustment_total" numeric NOT NULL,
	"comparison_amount" numeric,
	"difference" numeric,
	"snapshot" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll"."payroll_finalizations" (
	"id" text PRIMARY KEY NOT NULL,
	"payroll_period_id" text NOT NULL,
	"targets" jsonb NOT NULL,
	"revision" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finalization_period" UNIQUE("payroll_period_id")
);
--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD COLUMN "review_id" text;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD COLUMN "reversal_of" text;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD COLUMN "request_key" text;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD COLUMN "revision" text;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD COLUMN "basis_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustment_reviews" ADD CONSTRAINT "payroll_adjustment_reviews_payroll_calculation_id_payroll_calculations_id_fk" FOREIGN KEY ("payroll_calculation_id") REFERENCES "payroll"."payroll_calculations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustment_reviews" ADD CONSTRAINT "payroll_adjustment_reviews_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_finalizations" ADD CONSTRAINT "payroll_finalizations_payroll_period_id_payroll_periods_id_fk" FOREIGN KEY ("payroll_period_id") REFERENCES "payroll"."payroll_periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_finalizations" ADD CONSTRAINT "payroll_finalizations_created_by_employees_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_review_id_payroll_adjustment_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "payroll"."payroll_adjustment_reviews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_reversal_of_payroll_adjustments_id_fk" FOREIGN KEY ("reversal_of") REFERENCES "payroll"."payroll_adjustments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD CONSTRAINT "adjustment_review_once" UNIQUE("review_id");--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD CONSTRAINT "adjustment_reversal_once" UNIQUE("reversal_of");--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD CONSTRAINT "adjustment_request_once" UNIQUE("request_key");--> statement-breakpoint
ALTER TABLE "payroll"."payroll_adjustments" ADD CONSTRAINT "adjustment_new_shape" CHECK ("payroll"."payroll_adjustments"."kind" IS NULL OR ("payroll"."payroll_adjustments"."request_key" IS NOT NULL AND "payroll"."payroll_adjustments"."revision" IS NOT NULL AND "payroll"."payroll_adjustments"."basis_snapshot" IS NOT NULL AND length(trim("payroll"."payroll_adjustments"."reason"))>0 AND "payroll"."payroll_adjustments"."amount"<>0 AND (("payroll"."payroll_adjustments"."kind"='DIFFERENCE' AND "payroll"."payroll_adjustments"."review_id" IS NOT NULL AND "payroll"."payroll_adjustments"."reversal_of" IS NULL) OR ("payroll"."payroll_adjustments"."kind"='REVERSAL' AND "payroll"."payroll_adjustments"."review_id" IS NULL AND "payroll"."payroll_adjustments"."reversal_of" IS NOT NULL))));--> statement-breakpoint
CREATE TRIGGER preserve_finalizations BEFORE UPDATE OR DELETE ON payroll.payroll_finalizations FOR EACH ROW EXECUTE FUNCTION reject_record_mutation();
--> statement-breakpoint
CREATE TRIGGER preserve_adjustment_reviews BEFORE UPDATE OR DELETE ON payroll.payroll_adjustment_reviews FOR EACH ROW EXECUTE FUNCTION reject_record_mutation();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION protect_payroll_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status='FINALIZED' THEN RAISE EXCEPTION 'finalized period is immutable' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND NEW.status='FINALIZED' THEN
  IF NOT EXISTS (SELECT 1 FROM payroll.payroll_calculations WHERE payroll_period_id=OLD.id)
   OR EXISTS (
    SELECT 1 FROM payroll.payroll_calculations c WHERE c.payroll_period_id=OLD.id
     AND NOT EXISTS (SELECT 1 FROM payroll.payroll_calculations newer WHERE newer.payroll_period_id=c.payroll_period_id AND newer.employee_id=c.employee_id AND newer.calculation_version>c.calculation_version)
     AND c.status<>'FINALIZED'
   ) THEN RAISE EXCEPTION 'period requires latest finalized calculations' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION validate_finalization_manifest() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE period_status text; target_count integer; matched_count integer;
BEGIN
 SELECT status INTO period_status FROM payroll.payroll_periods WHERE id=NEW.payroll_period_id FOR UPDATE;
 IF period_status='FINALIZED' OR jsonb_typeof(NEW.targets)<>'array' OR jsonb_array_length(NEW.targets)=0 THEN
  RAISE EXCEPTION 'invalid finalization manifest' USING ERRCODE='23514';
 END IF;
 SELECT count(*) INTO target_count FROM payroll.payroll_calculations c WHERE c.payroll_period_id=NEW.payroll_period_id
  AND NOT EXISTS(SELECT 1 FROM payroll.payroll_calculations n WHERE n.payroll_period_id=c.payroll_period_id AND n.employee_id=c.employee_id AND n.calculation_version>c.calculation_version);
 SELECT count(DISTINCT c.id) INTO matched_count FROM payroll.payroll_calculations c
  JOIN jsonb_array_elements(NEW.targets) t ON t->>'calculationId'=c.id AND t->>'employeeId'=c.employee_id
  WHERE c.payroll_period_id=NEW.payroll_period_id AND c.status='FINALIZED'
   AND NOT EXISTS(SELECT 1 FROM payroll.payroll_calculations n WHERE n.payroll_period_id=c.payroll_period_id AND n.employee_id=c.employee_id AND n.calculation_version>c.calculation_version);
 IF target_count<>matched_count OR matched_count<>jsonb_array_length(NEW.targets) THEN
  RAISE EXCEPTION 'incomplete finalization manifest' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER finalization_manifest_guard BEFORE INSERT ON payroll.payroll_finalizations FOR EACH ROW EXECUTE FUNCTION validate_finalization_manifest();
--> statement-breakpoint
CREATE FUNCTION validate_adjustment_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE original payroll.payroll_calculations; period_status text; total numeric;
BEGIN
 SELECT * INTO original FROM payroll.payroll_calculations WHERE id=NEW.payroll_calculation_id FOR UPDATE;
 SELECT status INTO period_status FROM payroll.payroll_periods WHERE id=original.payroll_period_id;
 SELECT coalesce(sum(amount),0) INTO total FROM payroll.payroll_adjustments WHERE payroll_calculation_id=original.id;
 IF original.status<>'FINALIZED' OR period_status<>'FINALIZED' OR NEW.original_amount IS DISTINCT FROM original.total_calculated_pay
  OR NEW.adjustment_total<>total OR NEW.difference IS DISTINCT FROM (NEW.comparison_amount-NEW.original_amount-NEW.adjustment_total)
  OR EXISTS(SELECT 1 FROM payroll.payroll_calculations n WHERE n.payroll_period_id=original.payroll_period_id AND n.employee_id=original.employee_id AND n.calculation_version>original.calculation_version)
 THEN RAISE EXCEPTION 'invalid adjustment review' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER adjustment_review_guard BEFORE INSERT ON payroll.payroll_adjustment_reviews FOR EACH ROW EXECUTE FUNCTION validate_adjustment_review();
--> statement-breakpoint
CREATE FUNCTION validate_payroll_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE original payroll.payroll_calculations; review payroll.payroll_adjustment_reviews; target payroll.payroll_adjustments; period_status text; total numeric;
BEGIN
 -- Keep the legacy import shape supported; application writes always use the new typed shape.
 IF NEW.kind IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO original FROM payroll.payroll_calculations WHERE id=NEW.payroll_calculation_id FOR UPDATE;
 SELECT status INTO period_status FROM payroll.payroll_periods WHERE id=original.payroll_period_id;
 IF original.status<>'FINALIZED' OR period_status<>'FINALIZED' OR NEW.kind NOT IN ('DIFFERENCE','REVERSAL') THEN
  RAISE EXCEPTION 'adjustment requires finalized original' USING ERRCODE='23514'; END IF;
 IF NEW.kind='DIFFERENCE' THEN
  SELECT * INTO review FROM payroll.payroll_adjustment_reviews WHERE id=NEW.review_id;
  SELECT coalesce(sum(amount),0) INTO total FROM payroll.payroll_adjustments WHERE payroll_calculation_id=original.id;
  IF review.id IS NULL OR review.payroll_calculation_id<>original.id OR review.difference IS NULL OR NEW.amount<>review.difference
    OR NEW.revision<>review.adjustment_revision OR total<>review.adjustment_total OR review.snapshot->'result'->>'status'<>'CALCULATED'
  THEN RAISE EXCEPTION 'invalid adjustment difference' USING ERRCODE='23514'; END IF;
 ELSE
  SELECT * INTO target FROM payroll.payroll_adjustments WHERE id=NEW.reversal_of;
  IF target.id IS NULL OR target.payroll_calculation_id<>original.id OR target.kind IS DISTINCT FROM 'DIFFERENCE' OR NEW.amount<>-target.amount
  THEN RAISE EXCEPTION 'invalid adjustment reversal' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER adjustment_guard BEFORE INSERT ON payroll.payroll_adjustments FOR EACH ROW EXECUTE FUNCTION validate_payroll_adjustment();
--> statement-breakpoint
CREATE INDEX adjustment_reviews_original_idx ON payroll.payroll_adjustment_reviews(payroll_calculation_id);
--> statement-breakpoint
REVOKE ALL ON payroll.payroll_finalizations, payroll.payroll_adjustment_reviews FROM PUBLIC;
