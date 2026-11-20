-- Line amounts that do not terminate as decimals (e.g. 158875/3) are kept as exact fractions in basis_snapshot;
-- monthly components are rounded once. Such lines may finalize with NULL gross/additional amounts.
-- Missing rates, multipliers, minutes, or a missing exact amount still block finalization.
CREATE OR REPLACE FUNCTION validate_finalized_lines() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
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
