CREATE TYPE "public"."budget_scope" AS ENUM('run', 'agent');--> statement-breakpoint
CREATE TYPE "public"."incident_type" AS ENUM('loop_detected', 'budget_exceeded', 'step_limit_exceeded', 'tool_denied', 'secret_detected');--> statement-breakpoint
CREATE TYPE "public"."request_status" AS ENUM('ok', 'error', 'blocked_budget', 'blocked_step_limit', 'blocked_tool_denied', 'blocked_loop');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('active', 'completed', 'stopped_budget', 'stopped_loop', 'stopped_error');--> statement-breakpoint
CREATE TYPE "public"."segment_type" AS ENUM('system', 'tool_schema', 'history', 'rag_chunk', 'tool_output', 'retry_error', 'reasoning');--> statement-breakpoint
CREATE TYPE "public"."tool_call_status" AS ENUM('ok', 'error');--> statement-breakpoint
CREATE TABLE "budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" "budget_scope" NOT NULL,
	"run_id" uuid,
	"agent_name" text,
	"limit_micro_usd" bigint NOT NULL,
	"spent_micro_usd" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_budgets_scope_key" CHECK (("budgets"."scope" = 'run' AND "budgets"."run_id" IS NOT NULL AND "budgets"."agent_name" IS NULL) OR ("budgets"."scope" = 'agent' AND "budgets"."agent_name" IS NOT NULL AND "budgets"."run_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"type" "incident_type" NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"agent_name" text NOT NULL,
	"step_id" text,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" "request_status" DEFAULT 'ok' NOT NULL,
	"http_status" integer,
	"error_message" text,
	"prompt_hash" text NOT NULL,
	"prompt_text" text,
	"provider_input_tokens" integer,
	"provider_output_tokens" integer,
	"provider_cached_input_tokens" integer,
	"provider_reasoning_tokens" integer,
	"estimated_input_tokens" integer,
	"estimated_output_tokens" integer,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"latency_ms" integer,
	"time_to_first_token_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"external_run_id" text,
	"agent_name" text NOT NULL,
	"status" "run_status" DEFAULT 'active' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "token_segments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"segment_type" "segment_type" NOT NULL,
	"position" integer NOT NULL,
	"estimated_token_count" integer NOT NULL,
	"content_hash" text,
	"segment_text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"normalized_args_hash" text NOT NULL,
	"result_hash" text,
	"status" "tool_call_status" DEFAULT 'ok' NOT NULL,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "token_segments" ADD CONSTRAINT "token_segments_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_calls" ADD CONSTRAINT "tool_calls_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_budgets_run" ON "budgets" USING btree ("run_id") WHERE "budgets"."scope" = 'run';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_budgets_agent" ON "budgets" USING btree ("agent_name") WHERE "budgets"."scope" = 'agent';--> statement-breakpoint
CREATE INDEX "idx_incidents_run_id" ON "incidents" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "idx_incidents_type_created" ON "incidents" USING btree ("type","created_at");--> statement-breakpoint
CREATE INDEX "idx_requests_run_id" ON "requests" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "idx_requests_agent_created" ON "requests" USING btree ("agent_name","created_at");--> statement-breakpoint
CREATE INDEX "idx_requests_created_at" ON "requests" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_runs_agent_name" ON "runs" USING btree ("agent_name");--> statement-breakpoint
CREATE INDEX "idx_token_segments_request_id" ON "token_segments" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "idx_token_segments_segment_type" ON "token_segments" USING btree ("segment_type");--> statement-breakpoint
CREATE INDEX "idx_tool_calls_run_created" ON "tool_calls" USING btree ("run_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_tool_calls_run_tool_args" ON "tool_calls" USING btree ("run_id","tool_name","normalized_args_hash");