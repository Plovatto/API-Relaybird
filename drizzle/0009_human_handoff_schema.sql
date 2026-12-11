CREATE TABLE "exports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"requested_by" uuid,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"storage_key" text,
	"size_bytes" bigint,
	"row_count" integer,
	"error_code" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exports_kind_check" CHECK ("exports"."kind" in ('conversations')),
	CONSTRAINT "exports_status_check" CHECK ("exports"."status" in ('queued', 'running', 'ready', 'failed')),
	CONSTRAINT "exports_error_code_check" CHECK ("exports"."error_code" is null or "exports"."error_code" in ('EXPORT_TOO_LARGE', 'PROCESSING_FAILED')),
	CONSTRAINT "exports_period_check" CHECK ("exports"."period_to" >= "exports"."period_from")
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "display_name" text;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "presence" text DEFAULT 'online' NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "last_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "visitor_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_requested_by_memberships_id_fk" FOREIGN KEY ("requested_by") REFERENCES "memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exports_organization_id_created_at_idx" ON "exports" USING btree ("organization_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "conversations_assigned_to_idx" ON "conversations" USING btree ("assigned_to") WHERE "conversations"."status" = 'assigned';--> statement-breakpoint
CREATE INDEX "conversations_organization_id_created_at_idx" ON "conversations" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "conversations_status_last_message_at_open_idx" ON "conversations" USING btree ("status","last_message_at") WHERE "conversations"."status" <> 'closed';--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_display_name_check" CHECK ("memberships"."display_name" is null or char_length("memberships"."display_name") between 1 and 40);--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_presence_check" CHECK ("memberships"."presence" in ('online', 'away'));--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('auth.login', 'auth.login_failed', 'invite.created', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed', 'member.left', 'org.ownership_transferred', 'document.created', 'document.replaced', 'document.deleted', 'assistant.updated', 'widget.updated', 'widget.key_rotated', 'conversations.exported'));