CREATE TABLE "login_failures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"ip" text,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "login_failures_kind_check" CHECK ("login_failures"."kind" in ('login', 'confirmation', 'recovery'))
);
--> statement-breakpoint
CREATE INDEX "login_failures_email_created_at_idx" ON "login_failures" USING btree ("email","created_at");--> statement-breakpoint
CREATE INDEX "login_failures_ip_created_at_idx" ON "login_failures" USING btree ("ip","created_at");