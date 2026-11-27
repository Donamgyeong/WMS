ALTER TABLE "leave_records" ADD COLUMN "source" text DEFAULT 'LEGACY' NOT NULL;--> statement-breakpoint
ALTER TABLE "leave_records" ADD COLUMN "group_id" text;--> statement-breakpoint
ALTER TABLE "leave_records" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "leave_records" ADD CONSTRAINT "leave_manual_type" CHECK ("leave_records"."source"<>'MANUAL' OR "leave_records"."leave_type" IN ('ANNUAL','HALF_DAY','QUARTER_DAY','UNPAID_LEAVE'));--> statement-breakpoint
ALTER TABLE "leave_records" ADD CONSTRAINT "leave_manual_part" CHECK ("leave_records"."source"<>'MANUAL' OR "leave_records"."leave_type" NOT IN ('HALF_DAY','QUARTER_DAY') OR "leave_records"."leave_part" IS NOT NULL);--> statement-breakpoint
UPDATE "leave_records" SET "source"='DAOFFICE' WHERE "external_leave_id" IS NOT NULL;