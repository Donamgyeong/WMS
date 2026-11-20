CREATE TABLE "payroll"."compensation_migration_archives" (
	"id" text PRIMARY KEY NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Lock source tables before archiving and slicing; Drizzle runs this migration atomically.
LOCK TABLE payroll.compensation_contracts, payroll.hourly_rate_histories IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO payroll.compensation_migration_archives(id, snapshot)
SELECT '0013-contract-hourly-rate', jsonb_build_object(
  'rates', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM payroll.hourly_rate_histories r), '[]'::jsonb),
  'contracts', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM payroll.compensation_contracts c), '[]'::jsonb)
);
--> statement-breakpoint
ALTER TABLE payroll.compensation_contracts ADD COLUMN hourly_rate numeric;
--> statement-breakpoint
ALTER TABLE payroll.compensation_contracts ADD CONSTRAINT contract_rate_positive CHECK (hourly_rate IS NULL OR hourly_rate > 0);
--> statement-breakpoint
-- Every original contract keeps its ID on its first slice. Source JSON and all
-- saved/finalized calculations remain unchanged, including their original IDs.
CREATE TEMP TABLE contract_rate_slices ON COMMIT DROP AS
WITH boundaries AS (
 SELECT c.id, c.effective_from AS day FROM payroll.compensation_contracts c
 UNION
 SELECT c.id, r.effective_from FROM payroll.compensation_contracts c JOIN payroll.hourly_rate_histories r USING(employee_id)
 WHERE r.effective_from > c.effective_from AND (c.effective_to IS NULL OR r.effective_from < c.effective_to)
 UNION
 SELECT c.id, r.effective_to FROM payroll.compensation_contracts c JOIN payroll.hourly_rate_histories r USING(employee_id)
 WHERE r.effective_to > c.effective_from AND (c.effective_to IS NULL OR r.effective_to < c.effective_to)
), slices AS (
 SELECT id, day, lead(day) OVER (PARTITION BY id ORDER BY day) AS next_day FROM boundaries
)
SELECT c.id AS original_id, c.employee_id, b.day AS effective_from,
 coalesce(b.next_day, c.effective_to) AS effective_to, r.hourly_rate,
 c.included_overtime_minutes, c.fixed_overtime_allowance, c.allocation_policy, c.allowance_comparison_policy,
 row_number() OVER (PARTITION BY c.id ORDER BY b.day) AS slice_number
FROM slices b JOIN payroll.compensation_contracts c ON c.id=b.id
LEFT JOIN payroll.hourly_rate_histories r ON r.employee_id=c.employee_id
 AND r.effective_from<=b.day AND (r.effective_to IS NULL OR r.effective_to>b.day);
--> statement-breakpoint
UPDATE payroll.compensation_contracts c SET effective_to=b.effective_to, hourly_rate=b.hourly_rate
FROM contract_rate_slices b WHERE c.id=b.original_id AND b.slice_number=1;
--> statement-breakpoint
INSERT INTO payroll.compensation_contracts(id,employee_id,effective_from,effective_to,hourly_rate,included_overtime_minutes,fixed_overtime_allowance,allocation_policy,allowance_comparison_policy)
SELECT gen_random_uuid()::text,employee_id,effective_from,effective_to,hourly_rate,included_overtime_minutes,fixed_overtime_allowance,allocation_policy,allowance_comparison_policy
FROM contract_rate_slices WHERE slice_number>1;
--> statement-breakpoint
DROP TABLE payroll.hourly_rate_histories;
--> statement-breakpoint
CREATE FUNCTION protect_compensation_archive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'compensation migration archive is immutable' USING ERRCODE='23514'; END $$;
--> statement-breakpoint
CREATE TRIGGER compensation_archive_immutable BEFORE UPDATE OR DELETE ON payroll.compensation_migration_archives
FOR EACH ROW EXECUTE FUNCTION protect_compensation_archive();
--> statement-breakpoint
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
  IF NEW.input_snapshot->>'engineVersion' IN ('payroll-v1','payroll-v2-contract-rate') THEN
   settings := NEW.input_snapshot->'settings';
   IF NEW.status<>'UNRESOLVED' AND (
    NEW.contract_id IS NULL OR allowance IS NULL
    OR (NEW.input_snapshot->>'engineVersion'='payroll-v2-contract-rate' AND NOT EXISTS (SELECT 1 FROM payroll.compensation_contracts WHERE id=NEW.contract_id AND hourly_rate>0))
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
