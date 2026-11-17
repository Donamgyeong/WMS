-- Missing rates are allowed for unresolved results, never for finalized line items.
CREATE OR REPLACE FUNCTION validate_finalized_lines() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='FINALIZED' AND EXISTS (
   SELECT 1 FROM payroll.payroll_line_items WHERE payroll_calculation_id=NEW.id
   AND (hourly_rate IS NULL OR multiplier IS NULL OR gross_amount IS NULL OR included_minutes IS NULL
     OR payable_minutes IS NULL OR additional_amount IS NULL
     OR included_minutes+payable_minutes<>duration_minutes)
 ) THEN RAISE EXCEPTION 'unresolved payroll lines cannot be finalized' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
