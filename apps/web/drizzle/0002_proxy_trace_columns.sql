ALTER TABLE "requests" ADD COLUMN "priced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_runs_external_run_id" ON "runs" USING btree ("external_run_id");