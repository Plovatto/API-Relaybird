CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"title" text NOT NULL,
	"source_type" text NOT NULL,
	"source_url" text,
	"storage_key" text,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"content_hash" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"error_code" text,
	"progress" integer DEFAULT 0 NOT NULL,
	"chunk_count" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_title_check" CHECK (char_length("documents"."title") between 1 and 200),
	CONSTRAINT "documents_source_type_check" CHECK ("documents"."source_type" in ('pdf', 'docx', 'txt', 'md', 'url', 'csv', 'faq')),
	CONSTRAINT "documents_status_check" CHECK ("documents"."status" in ('queued', 'processing', 'ready', 'failed')),
	CONSTRAINT "documents_error_code_check" CHECK ("documents"."error_code" is null or "documents"."error_code" in ('DOCUMENT_NO_TEXT', 'DOCUMENT_ENCRYPTED', 'DOCUMENT_TOO_LARGE', 'URL_BLOCKED', 'URL_UNREACHABLE', 'PLAN_LIMIT_REACHED', 'PROCESSING_FAILED')),
	CONSTRAINT "documents_progress_check" CHECK ("documents"."progress" between 0 and 100),
	CONSTRAINT "documents_size_bytes_check" CHECK ("documents"."size_bytes" >= 0),
	CONSTRAINT "documents_chunk_count_check" CHECK ("documents"."chunk_count" >= 0),
	CONSTRAINT "documents_version_check" CHECK ("documents"."version" >= 0 and "documents"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "faq_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "faq_entries_question_check" CHECK (char_length("faq_entries"."question") between 1 and 300),
	CONSTRAINT "faq_entries_answer_check" CHECK (char_length("faq_entries"."answer") between 1 and 3000)
);
--> statement-breakpoint
CREATE TABLE "chunks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"document_version" integer NOT NULL,
	"position" integer NOT NULL,
	"content" text NOT NULL,
	"token_count" integer NOT NULL,
	"embedding" vector(768) NOT NULL,
	"search_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED
);
--> statement-breakpoint
CREATE TABLE "kb_versions" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_usage" (
	"day" date PRIMARY KEY NOT NULL,
	"llm_calls" integer DEFAULT 0 NOT NULL,
	"embed_calls" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faq_entries" ADD CONSTRAINT "faq_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faq_entries" ADD CONSTRAINT "faq_entries_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_versions" ADD CONSTRAINT "kb_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "documents_organization_id_created_at_idx" ON "documents" USING btree ("organization_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "documents_organization_id_content_hash_idx" ON "documents" USING btree ("organization_id","content_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_organization_id_faq_idx" ON "documents" USING btree ("organization_id") WHERE "documents"."source_type" = 'faq';--> statement-breakpoint
CREATE INDEX "faq_entries_document_id_idx" ON "faq_entries" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "chunks_embedding_hnsw_idx" ON "chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "chunks_search_tsv_idx" ON "chunks" USING gin ("search_tsv");--> statement-breakpoint
CREATE INDEX "chunks_organization_id_document_id_idx" ON "chunks" USING btree ("organization_id","document_id");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('auth.login', 'auth.login_failed', 'invite.created', 'invite.revoked', 'invite.accepted', 'member.role_changed', 'member.removed', 'member.left', 'org.ownership_transferred', 'document.created', 'document.replaced', 'document.deleted'));