CREATE INDEX "idx_runs_started_at" ON "runs" USING btree ("started_at");--> statement-breakpoint
ALTER TABLE "budgets" DROP COLUMN "spent_micro_usd";