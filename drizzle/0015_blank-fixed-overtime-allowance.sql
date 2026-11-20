-- Accept an explicit zero interpretation for legacy contracts with an empty allowance.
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
    NEW.contract_id IS NULL
    OR (allowance IS NULL AND NOT coalesce(
      NEW.input_snapshot->>'engineVersion'='payroll-v2-contract-rate'
      AND NEW.input_snapshot->>'fixedAllowance'='0'
      AND NEW.fixed_allowance_pay=0, false))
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
