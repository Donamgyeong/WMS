-- payroll-v4-work-policy(근로 정책 문서 반영: 기본 시급 파생·포함 연장 안 가산·주 40시간 연장) 계산을 v3와 같은 저장·확정 규칙으로 허용한다.
-- v1·v2·v3 규칙과 이미 저장된 계산은 그대로 유지한다.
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
  settings := NEW.input_snapshot->'settings';
  IF NEW.input_snapshot->>'engineVersion' IN ('payroll-v3-base-salary','payroll-v4-work-policy') THEN
   IF NEW.status<>'UNRESOLVED' AND (
    NEW.contract_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM payroll.compensation_contracts WHERE id=NEW.contract_id AND base_salary>0)
    OR (NEW.input_snapshot->>'engineVersion'='payroll-v4-work-policy' AND NOT EXISTS (SELECT 1 FROM payroll.compensation_contracts WHERE id=NEW.contract_id AND (monthly_standard_hours>0 OR overtime_hourly_rate>0)))
    OR NEW.fixed_allowance_pay IS DISTINCT FROM 0
    OR NOT coalesce(settings->>'rounding' IN ('FLOOR','HALF_UP','CEIL'),false)
    OR NOT coalesce(settings->>'monthAttribution' IN ('WORK_DATE','ACTUAL_TIME'),false)
   ) THEN RAISE EXCEPTION 'explicit payroll settings required' USING ERRCODE='23514'; END IF;
  ELSIF NEW.input_snapshot->>'engineVersion' IN ('payroll-v1','payroll-v2-contract-rate') THEN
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
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION validate_finalized_lines() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='FINALIZED' AND NEW.input_snapshot->>'engineVersion' IN ('payroll-v3-base-salary','payroll-v4-work-policy') THEN
  -- 월급제 구간은 기본급 포함·추가 지급 시간 배분만 필수이며, 포함된 구간은 단가·금액이 없을 수 있다.
  IF EXISTS (
    SELECT 1 FROM payroll.payroll_line_items WHERE payroll_calculation_id=NEW.id
    AND (included_minutes IS NULL OR payable_minutes IS NULL OR included_minutes+payable_minutes<>duration_minutes
      OR (payable_minutes>0 AND additional_amount IS NULL AND (jsonb_typeof(basis_snapshot->'exactAmount') IS DISTINCT FROM 'object')))
  ) THEN RAISE EXCEPTION 'unresolved payroll lines cannot be finalized' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.status='FINALIZED' AND EXISTS (
   SELECT 1 FROM payroll.payroll_line_items WHERE payroll_calculation_id=NEW.id
   AND (hourly_rate IS NULL OR multiplier IS NULL OR included_minutes IS NULL
     OR payable_minutes IS NULL
     OR ((gross_amount IS NULL OR additional_amount IS NULL)
       AND (jsonb_typeof(basis_snapshot->'exactAmount') IS DISTINCT FROM 'object'
         OR basis_snapshot->'exactAmount'->>'numerator' IS NULL
         OR basis_snapshot->'exactAmount'->>'denominator' IS NULL))
     OR included_minutes+payable_minutes<>duration_minutes)
 ) THEN RAISE EXCEPTION 'unresolved payroll lines cannot be finalized' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
