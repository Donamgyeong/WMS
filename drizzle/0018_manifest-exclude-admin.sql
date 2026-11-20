-- Administrators are not payroll targets: their (unfinalized) calculations must not count toward the manifest.
CREATE OR REPLACE FUNCTION validate_finalization_manifest() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE period_status text; target_count integer; matched_count integer;
BEGIN
 SELECT status INTO period_status FROM payroll.payroll_periods WHERE id=NEW.payroll_period_id FOR UPDATE;
 IF period_status='FINALIZED' OR jsonb_typeof(NEW.targets)<>'array' OR jsonb_array_length(NEW.targets)=0 THEN
  RAISE EXCEPTION 'invalid finalization manifest' USING ERRCODE='23514';
 END IF;
 SELECT count(*) INTO target_count FROM payroll.payroll_calculations c WHERE c.payroll_period_id=NEW.payroll_period_id
  AND NOT EXISTS(SELECT 1 FROM employee_roles r WHERE r.employee_id=c.employee_id AND r.role='ADMIN')
  AND NOT EXISTS(SELECT 1 FROM payroll.payroll_calculations n WHERE n.payroll_period_id=c.payroll_period_id AND n.employee_id=c.employee_id AND n.calculation_version>c.calculation_version);
 SELECT count(DISTINCT c.id) INTO matched_count FROM payroll.payroll_calculations c
  JOIN jsonb_array_elements(NEW.targets) t ON t->>'calculationId'=c.id AND t->>'employeeId'=c.employee_id
  WHERE c.payroll_period_id=NEW.payroll_period_id AND c.status='FINALIZED'
   AND NOT EXISTS(SELECT 1 FROM employee_roles r WHERE r.employee_id=c.employee_id AND r.role='ADMIN')
   AND NOT EXISTS(SELECT 1 FROM payroll.payroll_calculations n WHERE n.payroll_period_id=c.payroll_period_id AND n.employee_id=c.employee_id AND n.calculation_version>c.calculation_version);
 IF target_count<>matched_count OR matched_count<>jsonb_array_length(NEW.targets) THEN
  RAISE EXCEPTION 'incomplete finalization manifest' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION protect_payroll_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status='FINALIZED' THEN RAISE EXCEPTION 'finalized period is immutable' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND NEW.status='FINALIZED' THEN
  IF NOT EXISTS (SELECT 1 FROM payroll.payroll_calculations c WHERE c.payroll_period_id=OLD.id
    AND NOT EXISTS (SELECT 1 FROM employee_roles r WHERE r.employee_id=c.employee_id AND r.role='ADMIN'))
   OR EXISTS (
    SELECT 1 FROM payroll.payroll_calculations c WHERE c.payroll_period_id=OLD.id
     AND NOT EXISTS (SELECT 1 FROM employee_roles r WHERE r.employee_id=c.employee_id AND r.role='ADMIN')
     AND NOT EXISTS (SELECT 1 FROM payroll.payroll_calculations newer WHERE newer.payroll_period_id=c.payroll_period_id AND newer.employee_id=c.employee_id AND newer.calculation_version>c.calculation_version)
     AND c.status<>'FINALIZED'
   ) THEN RAISE EXCEPTION 'period requires latest finalized calculations' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
