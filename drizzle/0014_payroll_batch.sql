CREATE TABLE "payroll"."batch_items" (
	"id" text PRIMARY KEY NOT NULL,
	"month" text NOT NULL,
	"employee_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"status" text NOT NULL,
	"detail" text NOT NULL,
	CONSTRAINT "batch_month_employee" UNIQUE("month","employee_id")
);
--> statement-breakpoint
ALTER TABLE "payroll"."batch_items" ADD CONSTRAINT "batch_items_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll"."batch_items" ADD CONSTRAINT "batch_items_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;