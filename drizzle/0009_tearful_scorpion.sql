CREATE TABLE "correction_history" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "correction_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"employee_id" text NOT NULL,
	"session_id" text NOT NULL,
	"request_id" text NOT NULL,
	"changes" jsonb NOT NULL,
	"reason" text NOT NULL,
	"policy_id" text,
	"approval_policy" text NOT NULL,
	"status" text NOT NULL,
	"base_fingerprint" text NOT NULL,
	"decided_by" text,
	"decision_reason" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "correction_request_key" UNIQUE("employee_id","request_id"),
	CONSTRAINT "correction_request_status" CHECK ("correction_requests"."status" in ('UNDECIDED','PENDING','APPROVED','REJECTED')),
	CONSTRAINT "correction_decision" CHECK ("correction_requests"."status" not in ('APPROVED','REJECTED') or ("correction_requests"."decided_at" is not null and "correction_requests"."decided_by" is not null))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"employee_id" text NOT NULL,
	"request_id" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_delivery" UNIQUE("employee_id","request_id","kind")
);
--> statement-breakpoint
ALTER TABLE "correction_history" ADD CONSTRAINT "correction_history_request_id_correction_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."correction_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_history" ADD CONSTRAINT "correction_history_actor_id_employees_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_policy_id_work_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."work_policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_decided_by_employees_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_session_id_employee_id_work_sessions_id_employee_id_fk" FOREIGN KEY ("session_id","employee_id") REFERENCES "public"."work_sessions"("id","employee_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_request_id_correction_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."correction_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_recipient" ON "notifications" USING btree ("employee_id","created_at");
--> statement-breakpoint
CREATE FUNCTION guard_correction_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status IN ('APPROVED','REJECTED') THEN
    RAISE EXCEPTION 'correction request is immutable after decision';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','decided_by','decision_reason','decided_at']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','decided_by','decision_reason','decided_at']) THEN
    RAISE EXCEPTION 'correction request input is immutable';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER correction_request_guard BEFORE UPDATE OR DELETE ON correction_requests FOR EACH ROW EXECUTE FUNCTION guard_correction_request();
--> statement-breakpoint
CREATE FUNCTION guard_correction_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'correction history is append-only'; END $$;
--> statement-breakpoint
CREATE TRIGGER correction_history_guard BEFORE UPDATE OR DELETE ON correction_history FOR EACH ROW EXECUTE FUNCTION guard_correction_history();
