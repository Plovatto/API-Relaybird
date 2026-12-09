CREATE TABLE "widget_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"public_key" text NOT NULL,
	"color" text DEFAULT '#2563eb' NOT NULL,
	"position" text DEFAULT 'right' NOT NULL,
	"launcher_label" text,
	"allowed_domains" text[] DEFAULT '{}' NOT NULL,
	"test_mode" boolean DEFAULT false NOT NULL,
	"hide_badge" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "widget_settings_public_key_unique" UNIQUE("public_key"),
	CONSTRAINT "widget_settings_color_check" CHECK ("widget_settings"."color" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "widget_settings_position_check" CHECK ("widget_settings"."position" in ('right', 'left')),
	CONSTRAINT "widget_settings_launcher_label_check" CHECK ("widget_settings"."launcher_label" is null or char_length("widget_settings"."launcher_label") between 1 and 30)
);
--> statement-breakpoint
CREATE TABLE "visitors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"locale" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_origin" text,
	"name" text,
	"email" text,
	"consent_at" timestamp with time zone,
	CONSTRAINT "visitors_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "visitors_locale_check" CHECK ("visitors"."locale" in ('pt', 'en')),
	CONSTRAINT "visitors_email_consent_check" CHECK ("visitors"."email" is null or "visitors"."consent_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"visitor_id" uuid NOT NULL,
	"status" text NOT NULL,
	"locale" text NOT NULL,
	"assigned_to" uuid,
	"handoff_reason" text,
	"handoff_at" timestamp with time zone,
	"assigned_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"page_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_status_check" CHECK ("conversations"."status" in ('ai', 'waiting', 'assigned', 'closed')),
	CONSTRAINT "conversations_locale_check" CHECK ("conversations"."locale" in ('pt', 'en')),
	CONSTRAINT "conversations_handoff_reason_check" CHECK ("conversations"."handoff_reason" is null or "conversations"."handoff_reason" in ('visitor_request', 'expression', 'two_fallbacks', 'quota', 'ai_unavailable')),
	CONSTRAINT "conversations_closed_by_check" CHECK ("conversations"."closed_by" is null or "conversations"."closed_by" in ('visitor', 'agent', 'system')),
	CONSTRAINT "conversations_page_url_check" CHECK ("conversations"."page_url" is null or char_length("conversations"."page_url") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"author_type" text NOT NULL,
	"author_membership_id" uuid,
	"is_internal_note" boolean DEFAULT false NOT NULL,
	"content" text NOT NULL,
	"status" text DEFAULT 'final' NOT NULL,
	"feedback" text,
	"outcome" text,
	"client_id" text,
	"tokens_in" integer,
	"tokens_out" integer,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_conversation_id_client_id_unique" UNIQUE("conversation_id","client_id"),
	CONSTRAINT "messages_author_type_check" CHECK ("messages"."author_type" in ('visitor', 'ai', 'agent', 'system')),
	CONSTRAINT "messages_status_check" CHECK ("messages"."status" in ('streaming', 'final')),
	CONSTRAINT "messages_feedback_check" CHECK ("messages"."feedback" is null or "messages"."feedback" in ('helpful', 'not_helpful')),
	CONSTRAINT "messages_outcome_check" CHECK ("messages"."outcome" is null or "messages"."outcome" in ('answered', 'cached', 'no_match', 'fallback', 'quota_exceeded', 'ai_unavailable', 'handoff_requested'))
);
--> statement-breakpoint
CREATE TABLE "citations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"chunk_id" uuid,
	"document_id" uuid,
	"document_title" text NOT NULL,
	"source_url" text,
	"ordinal" integer NOT NULL,
	"snippet" text NOT NULL,
	"score" double precision NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unanswered_questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"normalized_text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "widget_settings" ADD CONSTRAINT "widget_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitors" ADD CONSTRAINT "visitors_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_visitor_id_visitors_id_fk" FOREIGN KEY ("visitor_id") REFERENCES "visitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_assigned_to_memberships_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_membership_id_memberships_id_fk" FOREIGN KEY ("author_membership_id") REFERENCES "memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "chunks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unanswered_questions" ADD CONSTRAINT "unanswered_questions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unanswered_questions" ADD CONSTRAINT "unanswered_questions_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visitors_organization_id_last_seen_at_idx" ON "visitors" USING btree ("organization_id","last_seen_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "conversations_organization_id_status_last_message_at_idx" ON "conversations" USING btree ("organization_id","status","last_message_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_visitor_id_open_idx" ON "conversations" USING btree ("visitor_id") WHERE "conversations"."status" <> 'closed';--> statement-breakpoint
CREATE INDEX "messages_conversation_id_created_at_idx" ON "messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "citations_message_id_idx" ON "citations" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "citations_document_id_idx" ON "citations" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "unanswered_questions_organization_id_normalized_text_idx" ON "unanswered_questions" USING btree ("organization_id","normalized_text");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('auth.login', 'auth.login_failed', 'invite.created', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed', 'member.left', 'org.ownership_transferred', 'document.created', 'document.replaced', 'document.deleted', 'assistant.updated', 'widget.updated', 'widget.key_rotated'));