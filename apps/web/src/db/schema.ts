import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

export const runStatus = pgEnum("run_status", [
  "active",
  "completed",
  "stopped_budget",
  "stopped_loop",
  "stopped_error",
]);

export const requestStatus = pgEnum("request_status", [
  "ok",
  "error",
  "blocked_budget",
  "blocked_step_limit",
  "blocked_tool_denied",
  "blocked_loop",
  "blocked_approval",
  "blocked_secret",
]);

// Mirrors the waste-report segment types in docs/HANDOFF.md §4.2.
export const segmentType = pgEnum("segment_type", [
  "system",
  "tool_schema",
  "history",
  "rag_chunk",
  "tool_output",
  "retry_error",
  "reasoning",
]);

export const toolCallStatus = pgEnum("tool_call_status", ["ok", "error"]);

export const incidentType = pgEnum("incident_type", [
  "loop_detected",
  "budget_exceeded",
  "step_limit_exceeded",
  "tool_denied",
  "secret_detected",
  "approval_required",
]);

export const budgetScope = pgEnum("budget_scope", ["run", "agent"]);
// Agent budgets reset at the start of each UTC day or month; run budgets
// are always "total".
export const budgetPeriod = pgEnum("budget_period", ["total", "daily", "monthly"]);
export const approvalStatus = pgEnum("approval_status", ["pending", "approved", "denied"]);

export const runs = pgTable(
  "runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    externalRunId: text("external_run_id"),
    agentName: text("agent_name").notNull(),
    status: runStatus("status").notNull().default("active"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_runs_agent_name").on(table.agentName),
    index("idx_runs_started_at").on(table.startedAt),
    // Lets the proxy upsert a run by the caller's X-Run-Id. Postgres allows
    // many NULLs in a unique index, so header-less runs are unaffected.
    uniqueIndex("uq_runs_external_run_id").on(table.externalRunId),
  ],
);

export const requests = pgTable(
  "requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    // Denormalized from the run so per-agent dashboard queries skip the join.
    agentName: text("agent_name").notNull(),
    stepId: text("step_id"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    status: requestStatus("status").notNull().default("ok"),
    httpStatus: integer("http_status"),
    errorMessage: text("error_message"),

    // Privacy by default: the hash is always stored, the text is opt-in.
    promptHash: text("prompt_hash").notNull(),
    promptText: text("prompt_text"),

    // Ground truth from the provider's own `usage` field.
    providerInputTokens: integer("provider_input_tokens"),
    providerOutputTokens: integer("provider_output_tokens"),
    providerCachedInputTokens: integer("provider_cached_input_tokens"),
    providerReasoningTokens: integer("provider_reasoning_tokens"),

    // Our tokenizer's estimate; only load-bearing where the provider
    // doesn't report usage. Never merged into the provider_* columns.
    estimatedInputTokens: integer("estimated_input_tokens"),
    estimatedOutputTokens: integer("estimated_output_tokens"),

    costMicroUsd: bigint("cost_micro_usd", { mode: "number" })
      .notNull()
      .default(0),
    // False when the model has no verified price in src/proxy/pricing.ts or
    // the provider sent no usage; cost_micro_usd is then 0, not a real cost.
    priced: boolean("priced").notNull().default(false),

    // Prompt-cache findings for this call (kinds and hashes only, no text).
    promptFindings: jsonb("prompt_findings"),
    // Semantic cache outcome for this call: hit/miss/skipped (+ similarity).
    semanticCache: jsonb("semantic_cache"),
    // RAG check for this call: per-chunk used/unused and PASS/FLAG counts (no text).
    ragFindings: jsonb("rag_findings"),

    latencyMs: integer("latency_ms"),
    timeToFirstTokenMs: integer("time_to_first_token_ms"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_requests_run_id").on(table.runId),
    index("idx_requests_agent_created").on(table.agentName, table.createdAt),
    index("idx_requests_created_at").on(table.createdAt),
  ],
);

export const tokenSegments = pgTable(
  "token_segments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => requests.id, { onDelete: "cascade" }),
    segmentType: segmentType("segment_type").notNull(),
    // Ordinal position within the prompt, so the cache analyzer can tell
    // reordered/dynamic-before-static segments apart without storing text.
    position: integer("position").notNull(),
    estimatedTokenCount: integer("estimated_token_count").notNull(),
    contentHash: text("content_hash"),
    segmentText: text("segment_text"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_token_segments_request_id").on(table.requestId),
    index("idx_token_segments_segment_type").on(table.segmentType),
  ],
);

export const toolCalls = pgTable(
  "tool_calls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // Denormalized: loop detection scans recent calls across a whole run,
    // not within a single request.
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    requestId: uuid("request_id")
      .notNull()
      .references(() => requests.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    normalizedArgsHash: text("normalized_args_hash").notNull(),
    resultHash: text("result_hash"),
    status: toolCallStatus("status").notNull().default("ok"),
    latencyMs: integer("latency_ms"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_tool_calls_run_created").on(table.runId, table.createdAt),
    index("idx_tool_calls_run_tool_args").on(
      table.runId,
      table.toolName,
      table.normalizedArgsHash,
    ),
  ],
);

export const incidents = pgTable(
  "incidents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    type: incidentType("type").notNull(),
    detail: jsonb("detail").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_incidents_run_id").on(table.runId),
    index("idx_incidents_type_created").on(table.type, table.createdAt),
  ],
);

export const budgets = pgTable(
  "budgets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scope: budgetScope("scope").notNull(),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "cascade" }),
    agentName: text("agent_name"),
    limitMicroUsd: bigint("limit_micro_usd", { mode: "number" }).notNull(),
    period: budgetPeriod("period").notNull().default("total"),
    // No spent counter here on purpose: live spend is a Redis counter (hot
    // path) and requests.cost_micro_usd is the source of truth. See
    // src/db/reconcile.ts.
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "chk_budgets_scope_key",
      sql`(${table.scope} = 'run' AND ${table.runId} IS NOT NULL AND ${table.agentName} IS NULL) OR (${table.scope} = 'agent' AND ${table.agentName} IS NOT NULL AND ${table.runId} IS NULL)`,
    ),
    uniqueIndex("uq_budgets_run")
      .on(table.runId)
      .where(sql`${table.scope} = 'run'`),
    uniqueIndex("uq_budgets_agent")
      .on(table.agentName)
      .where(sql`${table.scope} = 'agent'`),
  ],
);

/**
 * Guardrails per agent. The row with agent_name '*' is the default; an
 * agent's own row overrides it field by field (null = use the default).
 */
export const guardrailPolicies = pgTable("guardrail_policies", {
  agentName: text("agent_name").primaryKey(),
  maxStepsPerRun: integer("max_steps_per_run"),
  runBudgetMicroUsd: bigint("run_budget_micro_usd", { mode: "number" }),
  toolAllowlist: text("tool_allowlist").array(),
  toolDenylist: text("tool_denylist").array(),
  approvalThresholdMicroUsd: bigint("approval_threshold_micro_usd", { mode: "number" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Human approval for a run that crossed its approval threshold. */
export const approvals = pgTable(
  "approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    status: approvalStatus("status").notNull().default("pending"),
    spentMicroUsd: bigint("spent_micro_usd", { mode: "number" }).notNull(),
    thresholdMicroUsd: bigint("threshold_micro_usd", { mode: "number" }).notNull(),
    decidedBy: text("decided_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    // One approval per run: a decision covers the rest of the run.
    uniqueIndex("uq_approvals_run").on(table.runId),
    index("idx_approvals_status_created").on(table.status, table.createdAt),
  ],
);

// Must match the embedding model's output size (text-embedding-3-small: 1536).
export const SEMANTIC_CACHE_DIMENSIONS = 1536;

/**
 * Opt-in semantic cache. Stores the answer and the query's embedding,
 * never the query text. A lookup only compares entries with the same
 * partition_hash (model + earlier conversation + sampling settings).
 */
export const semanticCacheEntries = pgTable(
  "semantic_cache_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    partitionHash: text("partition_hash").notNull(),
    embedding: vector("embedding", { dimensions: SEMANTIC_CACHE_DIMENSIONS }).notNull(),
    model: text("model").notNull(),
    content: text("content").notNull(),
    finishReason: text("finish_reason").notNull(),
    hits: integer("hits").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("idx_semantic_cache_partition").on(table.partitionHash, table.expiresAt)],
);

