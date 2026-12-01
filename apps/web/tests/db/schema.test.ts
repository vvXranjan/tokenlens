import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../../src/db/schema";

describe("runs", () => {
  it("has the expected columns", () => {
    expect(Object.keys(getTableColumns(schema.runs))).toEqual([
      "id",
      "externalRunId",
      "agentName",
      "status",
      "startedAt",
      "endedAt",
    ]);
  });

  it("requires agentName but not externalRunId or endedAt", () => {
    const columns = getTableColumns(schema.runs);
    expect(columns.agentName.notNull).toBe(true);
    expect(columns.externalRunId.notNull).toBe(false);
    expect(columns.endedAt.notNull).toBe(false);
  });
});

describe("requests", () => {
  it("keeps provider usage columns separate from our tokenizer estimates", () => {
    const columns = getTableColumns(schema.requests);

    for (const name of [
      "providerInputTokens",
      "providerOutputTokens",
      "providerCachedInputTokens",
      "providerReasoningTokens",
    ] as const) {
      expect(columns).toHaveProperty(name);
    }
    for (const name of ["estimatedInputTokens", "estimatedOutputTokens"] as const) {
      expect(columns).toHaveProperty(name);
    }

    const providerColumns = new Set([
      "providerInputTokens",
      "providerOutputTokens",
      "providerCachedInputTokens",
      "providerReasoningTokens",
    ]);
    const estimatedColumns = new Set([
      "estimatedInputTokens",
      "estimatedOutputTokens",
    ]);
    expect(providerColumns.size + estimatedColumns.size).toBe(
      new Set([...providerColumns, ...estimatedColumns]).size,
    );
  });

  it("always stores a prompt hash but only stores prompt text opt-in", () => {
    const columns = getTableColumns(schema.requests);
    expect(columns.promptHash.notNull).toBe(true);
    expect(columns.promptText.notNull).toBe(false);
  });

  it("never has an API key column", () => {
    const columnNames = Object.keys(getTableColumns(schema.requests)).map((n) =>
      n.toLowerCase(),
    );
    expect(columnNames.some((n) => n.includes("key"))).toBe(false);
  });

  it("stores cost as a non-null integer micro-dollar amount", () => {
    const columns = getTableColumns(schema.requests);
    expect(columns.costMicroUsd.notNull).toBe(true);
    expect(columns.costMicroUsd.dataType).toBe("number");
    expect(columns.costMicroUsd.columnType).toBe("PgBigInt53");
  });

  it("denormalizes agentName so dashboard queries can skip the join to runs", () => {
    const columns = getTableColumns(schema.requests);
    expect(columns.agentName.notNull).toBe(true);
  });
});

describe("token_segments", () => {
  it("covers exactly the waste-report segment types from docs/HANDOFF.md", () => {
    expect(schema.segmentType.enumValues).toEqual([
      "system",
      "tool_schema",
      "history",
      "rag_chunk",
      "tool_output",
      "retry_error",
      "reasoning",
    ]);
  });

  it("requires a position and an estimated token count per segment", () => {
    const columns = getTableColumns(schema.tokenSegments);
    expect(columns.position.notNull).toBe(true);
    expect(columns.estimatedTokenCount.notNull).toBe(true);
    expect(columns.segmentText.notNull).toBe(false);
  });
});

describe("tool_calls", () => {
  it("stores the tool name and a hash of normalized args for loop matching", () => {
    const columns = getTableColumns(schema.toolCalls);
    expect(columns.toolName.notNull).toBe(true);
    expect(columns.normalizedArgsHash.notNull).toBe(true);
  });

  it("denormalizes runId for cross-request loop detection scans", () => {
    const columns = getTableColumns(schema.toolCalls);
    expect(columns.runId.notNull).toBe(true);
    expect(columns.requestId.notNull).toBe(true);
  });
});

describe("incidents", () => {
  it("covers the guardrail, loop, and secret-detection cases from docs/HANDOFF.md", () => {
    expect(schema.incidentType.enumValues).toEqual([
      "loop_detected",
      "budget_exceeded",
      "step_limit_exceeded",
      "tool_denied",
      "secret_detected",
      "approval_required",
    ]);
  });
});

describe("guardrail tables", () => {
  it("keys policies by agent name, with nullable fields that fall back to '*'", () => {
    const c = getTableColumns(schema.guardrailPolicies);
    expect(c.agentName.primary).toBe(true);
    expect(c.maxStepsPerRun.notNull).toBe(false);
    expect(c.toolDenylist.notNull).toBe(false);
  });

  it("stores approval money as integer micro-USD", () => {
    const c = getTableColumns(schema.approvals);
    expect(c.spentMicroUsd.columnType).toBe("PgBigInt53");
    expect(schema.approvalStatus.enumValues).toEqual(["pending", "approved", "denied"]);
  });
});

describe("budgets", () => {
  it("allows either scope key column to be null at the column level (CHECK enforces exactly one)", () => {
    const columns = getTableColumns(schema.budgets);
    expect(columns.runId.notNull).toBe(false);
    expect(columns.agentName.notNull).toBe(false);
    expect(schema.budgetScope.enumValues).toEqual(["run", "agent"]);
  });

  it("stores the limit as a non-null integer micro-dollar amount", () => {
    const columns = getTableColumns(schema.budgets);
    expect(columns.limitMicroUsd.notNull).toBe(true);
    expect(columns.limitMicroUsd.columnType).toBe("PgBigInt53");
  });

  it("has no spent counter: Redis is the hot counter, requests is the source of truth", () => {
    expect(getTableColumns(schema.budgets)).not.toHaveProperty("spentMicroUsd");
  });
});
