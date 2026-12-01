ALTER TYPE "public"."request_status" ADD VALUE 'blocked_secret';--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "rag_findings" jsonb;