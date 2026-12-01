CREATE TYPE "public"."approval_status" AS ENUM('pending', 'approved', 'denied');--> statement-breakpoint
CREATE TYPE "public"."budget_period" AS ENUM('total', 'daily', 'monthly');--> statement-breakpoint
ALTER TYPE "public"."incident_type" ADD VALUE 'approval_required';--> statement-breakpoint
ALTER TYPE "public"."request_status" ADD VALUE 'blocked_approval';--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"status" "approval_status" DEFAULT 'pending' NOT NULL,
	"spent_micro_usd" bigint NOT NULL,
	"threshold_micro_usd" bigint NOT NULL,
	"decided_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "guardrail_policies" (
	"agent_name" text PRIMARY KEY NOT NULL,
	"max_steps_per_run" integer,
	"run_budget_micro_usd" bigint,
	"tool_allowlist" text[],
	"tool_denylist" text[],
	"approval_threshold_micro_usd" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "budgets" ADD COLUMN "period" "budget_period" DEFAULT 'total' NOT NULL;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "prompt_findings" jsonb;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approvals_run" ON "approvals" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "idx_approvals_status_created" ON "approvals" USING btree ("status","created_at");