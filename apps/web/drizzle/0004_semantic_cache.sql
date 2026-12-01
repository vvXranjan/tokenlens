CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "semantic_cache_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partition_hash" text NOT NULL,
	"embedding" vector(1536) NOT NULL,
	"model" text NOT NULL,
	"content" text NOT NULL,
	"finish_reason" text NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "semantic_cache" jsonb;--> statement-breakpoint
CREATE INDEX "idx_semantic_cache_partition" ON "semantic_cache_entries" USING btree ("partition_hash","expires_at");