CREATE TABLE "assistant_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"tone" text NOT NULL,
	"welcome" jsonb NOT NULL,
	"fallback" jsonb NOT NULL,
	"similarity_threshold" numeric(3, 2) NOT NULL,
	"handoff_enabled" boolean NOT NULL,
	"extra_instructions" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_settings_name_check" CHECK (char_length("assistant_settings"."name") between 1 and 40),
	CONSTRAINT "assistant_settings_tone_check" CHECK ("assistant_settings"."tone" in ('friendly', 'neutral', 'formal')),
	CONSTRAINT "assistant_settings_similarity_threshold_check" CHECK ("assistant_settings"."similarity_threshold" between 0.5 and 0.9),
	CONSTRAINT "assistant_settings_extra_instructions_check" CHECK (char_length("assistant_settings"."extra_instructions") <= 500)
);
--> statement-breakpoint
CREATE TABLE "answer_cache" (
	"organization_id" uuid NOT NULL,
	"question_hash" text NOT NULL,
	"kb_version" integer NOT NULL,
	"answer" text NOT NULL,
	"citations" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "answer_cache_organization_id_question_hash_kb_version_pk" PRIMARY KEY("organization_id","question_hash","kb_version")
);
--> statement-breakpoint
CREATE TABLE "usage_counters" (
	"organization_id" uuid NOT NULL,
	"period" text NOT NULL,
	"ai_messages" integer DEFAULT 0 NOT NULL,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_counters_organization_id_period_pk" PRIMARY KEY("organization_id","period"),
	CONSTRAINT "usage_counters_period_check" CHECK ("usage_counters"."period" ~ '^\d{4}-\d{2}$'),
	CONSTRAINT "usage_counters_counts_check" CHECK ("usage_counters"."ai_messages" >= 0 and "usage_counters"."tokens_in" >= 0 and "usage_counters"."tokens_out" >= 0)
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_cache" ADD CONSTRAINT "answer_cache_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_counters" ADD CONSTRAINT "usage_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "answer_cache_expires_at_idx" ON "answer_cache" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('auth.login', 'auth.login_failed', 'invite.created', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed', 'member.left', 'org.ownership_transferred', 'document.created', 'document.replaced', 'document.deleted', 'assistant.updated'));