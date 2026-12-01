import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migrationPath = fileURLToPath(
  new URL("../../drizzle/0000_init_schema.sql", import.meta.url),
);
const sql = readFileSync(migrationPath, "utf8");

describe("0000_init_schema.sql", () => {
  it("creates all six tables", () => {
    for (const table of [
      "runs",
      "requests",
      "token_segments",
      "tool_calls",
      "incidents",
      "budgets",
    ]) {
      expect(sql).toContain(`CREATE TABLE "${table}"`);
    }
  });

  it("stores money as bigint, never as a float", () => {
    expect(sql).toMatch(/"cost_micro_usd" bigint/);
    expect(sql).toMatch(/"limit_micro_usd" bigint/);
    expect(sql).not.toMatch(/real|double precision|numeric/i);
  });

  it("enforces exactly one scope key on budgets via CHECK", () => {
    expect(sql).toContain('CONSTRAINT "chk_budgets_scope_key" CHECK');
  });

  it("has partial unique indexes so each run or agent gets at most one budget", () => {
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX "uq_budgets_run" ON "budgets".*WHERE "budgets"\."scope" = 'run'/,
    );
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX "uq_budgets_agent" ON "budgets".*WHERE "budgets"\."scope" = 'agent'/,
    );
  });

  it("indexes requests for cost-by-run, cost-by-agent, and cost-by-time", () => {
    expect(sql).toContain(
      'CREATE INDEX "idx_requests_run_id" ON "requests" USING btree ("run_id")',
    );
    expect(sql).toContain(
      'CREATE INDEX "idx_requests_agent_created" ON "requests" USING btree ("agent_name","created_at")',
    );
    expect(sql).toContain(
      'CREATE INDEX "idx_requests_created_at" ON "requests" USING btree ("created_at")',
    );
  });

  it("indexes tool_calls for sliding-window loop detection within a run", () => {
    expect(sql).toContain(
      'CREATE INDEX "idx_tool_calls_run_created" ON "tool_calls" USING btree ("run_id","created_at")',
    );
    expect(sql).toContain(
      'CREATE INDEX "idx_tool_calls_run_tool_args" ON "tool_calls" USING btree ("run_id","tool_name","normalized_args_hash")',
    );
  });

  it("cascades deletes from runs and requests to their child rows", () => {
    const cascades = [...sql.matchAll(/ON DELETE (\w+)/g)].map((m) => m[1]);
    expect(cascades.length).toBeGreaterThan(0);
    expect(cascades.every((action) => action === "cascade")).toBe(true);
  });
});

describe("0001_runs_started_at_drop_spent.sql", () => {
  const sql1 = readFileSync(
    fileURLToPath(
      new URL("../../drizzle/0001_runs_started_at_drop_spent.sql", import.meta.url),
    ),
    "utf8",
  );

  it("indexes runs.started_at for recent-runs queries", () => {
    expect(sql1).toContain(
      'CREATE INDEX "idx_runs_started_at" ON "runs" USING btree ("started_at")',
    );
  });

  it("drops the denormalized spend counter from budgets", () => {
    expect(sql1).toContain('ALTER TABLE "budgets" DROP COLUMN "spent_micro_usd"');
  });
});

describe("0002_proxy_trace_columns.sql", () => {
  const sql2 = readFileSync(
    fileURLToPath(new URL("../../drizzle/0002_proxy_trace_columns.sql", import.meta.url)),
    "utf8",
  );

  it("adds requests.priced defaulting to false", () => {
    expect(sql2).toContain('ALTER TABLE "requests" ADD COLUMN "priced" boolean DEFAULT false NOT NULL');
  });

  it("makes external_run_id unique so the proxy can upsert runs by X-Run-Id", () => {
    expect(sql2).toContain('CREATE UNIQUE INDEX "uq_runs_external_run_id" ON "runs"');
  });
});
