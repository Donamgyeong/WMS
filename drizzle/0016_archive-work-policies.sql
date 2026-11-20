ALTER TABLE "work_policies" ADD COLUMN "archived_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "work_policies" DROP CONSTRAINT "work_policies_no_overlap";
--> statement-breakpoint
ALTER TABLE "work_policies" ADD CONSTRAINT "work_policies_no_overlap"
  EXCLUDE USING gist ("name" WITH =, daterange("effective_from", "effective_to", '[)') WITH &&)
  WHERE ("archived_at" IS NULL);
