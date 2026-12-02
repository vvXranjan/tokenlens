import {
  type CachedCompletion,
  detectSecrets,
  estimateTokens,
  evaluateRag,
  extractChunks,
  analyzePromptPrefix,
  cachedCompletionBody,
  cachedCompletionStream,
  isCacheableCompletion,
  semanticCacheEligibility,
  type GuardrailCode,
  type GuardrailDecision,
  detectLoop,
  offeredToolNames,
  segmentPrompt,
  stepsFromMessages,
  type LoopVerdict,
} from "@tokenlens/core";
import { normalizedArgsHash, promptHash, sha256Hex } from "./hash";
import { computeCost, type ModelPrice } from "./pricing";
import {
  CompletionObserver,
  eventData,
  isUsageOnlyChunk,
  splitSseEvents,
} from "./sse";
import type { TraceRecord } from "./trace";

export interface ProxyDeps {
  fetch: typeof fetch;
  /** e.g. https://api.openai.com/v1 (no trailing slash needed). */
  upstreamBaseUrl: string;
  writeTrace: (record: TraceRecord) => Promise<void>;
  /** Runs a task after the response; in Next.js this is `after()`. */
  schedule: (task: () => Promise<void>) => void;
  now: () => number;
  logError: (message: string, error?: unknown) => void;
  pricing?: Record<string, ModelPrice>;
  /**
   * enforce: block a looping run before it reaches the provider.
   * monitor (default): record the incident but let the call through.
   * off: skip the check. A caller can switch between monitor and enforce
   * for its own calls with the X-TokenLens-Loop-Guard header; "off" set by
   * the operator cannot be overridden.
   */
  loopGuard?: LoopGuardMode;
  /**
   * Spend caps, step limits, tool lists and approvals. Omit to disable.
   * Returns the decision and the run's current approval state.
   */
  guardrails?: (input: {
    agentName: string;
    externalRunId: string | null;
    offeredTools: string[];
  }) => Promise<GuardrailDecision & { approvalState: "none" | "pending" | "approved" | "denied" }>;
  /** What to do if guardrails cannot be checked (e.g. DB down). Default open. */
  guardrailsFailMode?: "open" | "closed";
  /**
   * Opt-in semantic cache. Only used when this is set AND the request sends
   * 'X-TokenLens-Semantic-Cache: on'. The threshold should come from the
   * Cache lab experiment; there is deliberately no default.
   */
  /**
   * Likely secrets (API keys, private keys, passwords) in the prompt.
   * flag (default): record an incident, forward the call. block: refuse
   * the call. off: skip. X-TokenLens-Secret-Guard can only lower it.
   */
  secretGuard?: SecretGuardMode;
  semanticCache?: {
    threshold: number;
    /** Returns the vector plus the embedding call's own usage, so it can be costed. */
    embed: (text: string, authorization: string) => Promise<{ embedding: number[]; model: string; tokens: number | null }>;
    lookup: (
      partitionHash: string,
      embedding: number[],
    ) => Promise<{ id: string; similarity: number; entry: CachedCompletion } | null>;
    recordHit?: (id: string) => Promise<void>;
    save: (partitionHash: string, embedding: number[], entry: CachedCompletion) => Promise<void>;
  };
}

const GUARDRAIL_OUTCOME: Record<
  GuardrailCode,
  { httpStatus: number; status: TraceRecord["status"]; incident: NonNullable<TraceRecord["incident"]>["type"] | null }
> = {
  tool_denied: { httpStatus: 403, status: "blocked_tool_denied", incident: "tool_denied" },
  step_limit_exceeded: { httpStatus: 403, status: "blocked_step_limit", incident: "step_limit_exceeded" },
  // 402 and 403 are not retried by the OpenAI SDKs, so a blocked agent stops.
  budget_exceeded: { httpStatus: 402, status: "blocked_budget", incident: "budget_exceeded" },
  approval_required: { httpStatus: 403, status: "blocked_approval", incident: "approval_required" },
  approval_denied: { httpStatus: 403, status: "blocked_approval", incident: null },
};

export type LoopGuardMode = "enforce" | "monitor" | "off";
export type SecretGuardMode = "block" | "flag" | "off";
const SECRET_LEVEL: Record<SecretGuardMode, number> = { off: 0, flag: 1, block: 2 };

function secretMode(configured: SecretGuardMode, header: string | null): SecretGuardMode {
  const requested = header?.trim().toLowerCase();
  if (requested === "off" || requested === "flag" || requested === "block") {
    return SECRET_LEVEL[requested] < SECRET_LEVEL[configured] ? requested : configured;
  }
  return configured;
}

/**
 * The operator's "off" always wins. Otherwise the caller may pick monitor or
 * enforce for its own calls (blocking only affects the caller itself), or
 * lower the guard to off.
 */
function guardMode(configured: LoopGuardMode, header: string | null): LoopGuardMode {
  const requested = header?.trim().toLowerCase();
  if (configured === "off") return "off";
  if (requested === "off" || requested === "monitor" || requested === "enforce") return requested;
  return configured;
}

function loopIncident(verdict: LoopVerdict, mode: LoopGuardMode) {
  return {
    type: "loop_detected" as const,
    detail: {
      mode,
      score: verdict.score,
      reason: verdict.reason,
      signals: verdict.signals.filter((s) => s.ratio > 0),
    },
  };
}

// Headers copied to the provider. Everything else (cookies, X-Run-Id, ...)
// stays with TokenLens.
const FORWARDED_HEADERS = ["authorization", "openai-organization", "openai-project"];
const MAX_ERROR_MESSAGE = 500;

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json(
    { error: { message, type: "tokenlens_error", code } },
    { status },
  );
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function upstreamErrorMessage(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.message === "string") {
      return parsed.error.message.slice(0, MAX_ERROR_MESSAGE);
    }
  } catch {
    // Not JSON; fall through.
  }
  return text.slice(0, MAX_ERROR_MESSAGE);
}

export function createChatCompletionsHandler(deps: ProxyDeps) {
  const base = deps.upstreamBaseUrl.replace(/\/+$/, "");

  return async function POST(request: Request): Promise<Response> {
    const authorization = request.headers.get("authorization");
    if (!authorization || !/^Bearer\s+\S+/i.test(authorization)) {
      return errorResponse(
        401,
        "missing_api_key",
        "Send your provider API key as 'Authorization: Bearer <key>'. TokenLens forwards it and never stores it.",
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse(400, "invalid_json", "Request body must be valid JSON.");
    }
    if (!isRecord(body)) {
      return errorResponse(400, "invalid_body", "Request body must be a JSON object.");
    }

    const meta = {
      externalRunId: request.headers.get("x-run-id"),
      agentName: request.headers.get("x-agent-name") ?? "unknown",
      stepId: request.headers.get("x-step-id"),
    };
    const requestedModel = typeof body.model === "string" ? body.model : "unknown";
    const hash = promptHash(body);
    const streaming = body.stream === true;
    const streamOptions = isRecord(body.stream_options) ? body.stream_options : {};
    const clientWantsUsage = streamOptions.include_usage === true;

    // Ask the provider for usage on streams; we strip that extra chunk again
    // if the client did not ask for it.
    const upstreamBody = streaming
      ? { ...body, stream_options: { ...streamOptions, include_usage: true } }
      : body;

    const headers = new Headers({ "content-type": "application/json" });
    for (const name of FORWARDED_HEADERS) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }

    const startedAt = deps.now();
    const observer = new CompletionObserver();

    const mode = guardMode(deps.loopGuard ?? "monitor", request.headers.get("x-tokenlens-loop-guard"));
    const verdict =
      mode === "off"
        ? null
        : detectLoop(stepsFromMessages(body.messages, normalizedArgsHash, sha256Hex));
    const incident = verdict?.tripped ? loopIncident(verdict, mode) : undefined;
    const sMode = secretMode(deps.secretGuard ?? "flag", request.headers.get("x-tokenlens-secret-guard"));
    const secrets = sMode === "off" ? [] : detectSecrets(body);
    const secretIncident: TraceRecord["incident"] =
      secrets.length > 0 ? { type: "secret_detected", detail: { mode: sMode, findings: secrets } } : undefined;
    const ragChunks = extractChunks(body);
    let cacheOutcome: TraceRecord["semanticCache"];
    // Cost of the semantic-cache embedding call, added to this request's cost.
    let lookupCost: { costMicroUsd: number; priced: boolean } | null = null;
    let saveToCache: (() => Promise<void>) | null = null;

    const ragFindingsFor = (status: TraceRecord["status"]): TraceRecord["ragFindings"] => {
      if (ragChunks.length === 0 || status !== "ok" || observer.content.trim().length === 0) return undefined;
      const report = evaluateRag(ragChunks, observer.content);
      return {
        version: 1,
        ...report,
        chunks: report.chunks.map((c) => ({
          ...c,
          estimatedTokens: estimateTokens(ragChunks[c.index]!.text),
          contentHash: sha256Hex(ragChunks[c.index]!.text),
        })),
      };
    };

    const record = (
      extra: Pick<TraceRecord, "status" | "httpStatus" | "errorMessage"> &
        Partial<Pick<TraceRecord, "stopRun">>,
    ): TraceRecord => {
      const model = observer.model ?? requestedModel;
      const chatCost = computeCost(model, observer.usage, deps.pricing);
      const cost = lookupCost
        ? { costMicroUsd: chatCost.costMicroUsd + lookupCost.costMicroUsd, priced: chatCost.priced && lookupCost.priced }
        : chatCost;
      return {
        ...meta,
        ...extra,
        provider: "openai",
        model,
        promptHash: hash,
        usage: observer.usage,
        costMicroUsd: cost.costMicroUsd,
        priced: cost.priced,
        latencyMs: deps.now() - startedAt,
        timeToFirstTokenMs:
          observer.firstChunkAt === undefined ? null : observer.firstChunkAt - startedAt,
        toolCalls: observer.toolCalls().map((t) => ({
          toolName: t.name,
          normalizedArgsHash: normalizedArgsHash(t.arguments),
        })),
        segments: segmentPrompt(body).map((seg) => ({
          type: seg.type,
          position: seg.position,
          estimatedTokenCount: seg.estimatedTokens,
          contentHash: sha256Hex(seg.text),
        })),
        incident,
        extraIncidents: secretIncident ? [secretIncident] : undefined,
        ragFindings: ragFindingsFor(extra.status),
        promptFindings: { ...analyzePromptPrefix(body, sha256Hex) },
        semanticCache: cacheOutcome,
      };
    };

    // Trace writes never block or break the response.
    const scheduleTrace = (build: () => Promise<TraceRecord> | TraceRecord) => {
      deps.schedule(async () => {
        let built: TraceRecord | null = null;
        try {
          built = await build();
          await deps.writeTrace(built);
        } catch (error) {
          deps.logError("trace write failed", error);
        }
        if (built?.status === "ok" && built.errorMessage === null && saveToCache) {
          try {
            await saveToCache();
          } catch (error) {
            deps.logError("semantic cache save failed", error);
          }
        }
      });
    };

    if (incident && mode === "enforce") {
      scheduleTrace(() =>
        record({
          status: "blocked_loop",
          httpStatus: 422,
          errorMessage: `loop detected (${verdict?.reason})`,
          stopRun: "stopped_loop",
        }),
      );
      return Response.json(
        {
          error: {
            message:
              "TokenLens stopped this run: the agent is repeating itself. The call was not sent to the provider. Change the approach, or send 'X-TokenLens-Loop-Guard: monitor' to continue anyway.",
            type: "tokenlens_error",
            code: "loop_detected",
            loop: incident.detail,
          },
        },
        { status: 422 },
      );
    }

    if (secretIncident && sMode === "block") {
      scheduleTrace(() => ({
        ...record({ status: "blocked_secret", httpStatus: 422, errorMessage: "likely secret in prompt" }),
        incident: secretIncident,
        extraIncidents: undefined,
      }));
      return Response.json(
        {
          error: {
            message:
              "TokenLens blocked this call: the prompt looks like it contains a secret (API key, private key or password). Remove it and retry.",
            type: "tokenlens_error",
            code: "secret_detected",
            secrets: secrets.map(({ kind, where }) => ({ kind, where })),
          },
        },
        { status: 422 },
      );
    }

    if (deps.guardrails) {
      let decision: Awaited<ReturnType<NonNullable<ProxyDeps["guardrails"]>>> | null = null;
      try {
        decision = await deps.guardrails({
          agentName: meta.agentName,
          externalRunId: meta.externalRunId,
          offeredTools: offeredToolNames(body),
        });
      } catch (error) {
        deps.logError("guardrail check failed", error);
        if (deps.guardrailsFailMode === "closed") {
          return errorResponse(503, "guardrails_unavailable", "Guardrails could not be checked, so the call was not sent.");
        }
      }
      if (decision && !decision.allow) {
        const outcome = GUARDRAIL_OUTCOME[decision.code];
        // Record an approval incident only the first time, not on every retry.
        const firstApproval = decision.code === "approval_required" && decision.approvalState === "none";
        const incidentType =
          outcome.incident === "approval_required" && !firstApproval ? null : outcome.incident;
        scheduleTrace(() => ({
          ...record({
            status: outcome.status,
            httpStatus: outcome.httpStatus,
            errorMessage: decision.message,
            stopRun:
              decision.code === "budget_exceeded" && decision.detail.scope === "run" ? "stopped_budget" : undefined,
          }),
          incident: incidentType ? { type: incidentType, detail: { code: decision.code, ...decision.detail } } : incident,
          requestApproval:
            decision.code === "approval_required"
              ? {
                  spentMicroUsd: Number(decision.detail.spentMicroUsd ?? 0),
                  thresholdMicroUsd: Number(decision.detail.thresholdMicroUsd ?? 0),
                }
              : undefined,
        }));
        return Response.json(
          {
            error: {
              message: decision.message,
              type: "tokenlens_error",
              code: decision.code,
              guardrail: decision.detail,
            },
          },
          { status: outcome.httpStatus },
        );
      }
    }

    const wantsCache = request.headers.get("x-tokenlens-semantic-cache")?.trim().toLowerCase() === "on";
    if (deps.semanticCache && wantsCache) {
      const cache = deps.semanticCache;
      const eligibility = semanticCacheEligibility(body);
      if (!eligibility.eligible) {
        cacheOutcome = { status: "skipped", reason: eligibility.reason };
      } else {
        const partitionHash = sha256Hex(eligibility.partitionInput);
        try {
          const embedded = await cache.embed(eligibility.queryText, authorization);
          const embedding = embedded.embedding;
          lookupCost =
            embedded.tokens === null
              ? { costMicroUsd: 0, priced: false }
              : computeCost(embedded.model, { prompt_tokens: embedded.tokens }, deps.pricing);
          const match = await cache.lookup(partitionHash, embedding);
          if (match && match.similarity >= cache.threshold) {
            cacheOutcome = { status: "hit", similarity: match.similarity, entryId: match.id, embeddingTokens: embedded.tokens };
            scheduleTrace(() => ({
              ...record({ status: "ok", httpStatus: 200, errorMessage: null }),
              model: match.entry.model,
              // The chat call was skipped; the only cost is the embedding lookup.
              costMicroUsd: lookupCost?.costMicroUsd ?? 0,
              priced: lookupCost?.priced ?? false,
            }));
            if (cache.recordHit) {
              const recordHit = cache.recordHit;
              deps.schedule(() => recordHit(match.id).catch((e) => deps.logError("semantic cache hit count failed", e)));
            }
            const id = `tokenlens-cache-${match.id}`;
            const created = Math.floor(deps.now() / 1000);
            const headers = { "x-tokenlens-cache": "hit", "x-tokenlens-cache-similarity": match.similarity.toFixed(4) };
            return streaming
              ? new Response(cachedCompletionStream(match.entry, id, created, clientWantsUsage), {
                  headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", ...headers },
                })
              : Response.json(cachedCompletionBody(match.entry, id, created), { headers });
          }
          cacheOutcome = { status: "miss", similarity: match?.similarity ?? null, embeddingTokens: embedded.tokens };
          saveToCache = async () => {
            const completion = {
              content: observer.content,
              finishReason: observer.finishReason,
              toolCalls: observer.toolCalls().length,
            };
            if (!isCacheableCompletion(completion)) return;
            await cache.save(partitionHash, embedding, {
              model: observer.model ?? requestedModel,
              content: completion.content,
              finishReason: completion.finishReason ?? "stop",
            });
          };
        } catch (error) {
          deps.logError("semantic cache lookup failed", error);
          cacheOutcome = { status: "skipped", reason: "cache unavailable" };
        }
      }
    }
    const cacheHeaders: Record<string, string> = cacheOutcome ? { "x-tokenlens-cache": cacheOutcome.status } : {};

    let upstream: Response;
    try {
      upstream = await deps.fetch(`${base}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(upstreamBody),
        signal: request.signal,
      });
    } catch (error) {
      scheduleTrace(() =>
        record({ status: "error", httpStatus: null, errorMessage: "upstream unreachable" }),
      );
      deps.logError("upstream fetch failed", error);
      return errorResponse(502, "upstream_unreachable", "Could not reach the provider.");
    }

    const contentType = upstream.headers.get("content-type") ?? "application/json";

    if (!upstream.ok || !streaming || !upstream.body) {
      const text = await upstream.text();
      if (upstream.ok) {
        try {
          observer.observeBody(JSON.parse(text));
        } catch {
          // Provider sent non-JSON; usage stays unknown.
        }
      }
      scheduleTrace(() =>
        record(
          upstream.ok
            ? { status: "ok", httpStatus: upstream.status, errorMessage: null }
            : {
                status: "error",
                httpStatus: upstream.status,
                errorMessage: upstreamErrorMessage(text),
              },
        ),
      );
      return new Response(text, {
        status: upstream.status,
        headers: { "content-type": contentType, ...cacheHeaders },
      });
    }

    // Streaming: forward each SSE event as received, observe it on the way.
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let buffer = "";
    let finish!: (outcome: string | null) => void;
    const finished = new Promise<string | null>((resolve) => {
      finish = resolve;
    });

    const forwardEvent = (raw: string): string | null => {
      const data = eventData(raw);
      if (data === null || data === "[DONE]") return raw;
      let chunk: unknown;
      try {
        chunk = JSON.parse(data);
      } catch {
        return raw;
      }
      observer.observeChunk(chunk, deps.now());
      return !clientWantsUsage && isUsageOnlyChunk(chunk) ? null : raw;
    };

    const stream = new ReadableStream<Uint8Array>({
      // Keep reading until at least one event is enqueued: a pull that
      // enqueues nothing is not called again, which would stall the stream.
      async pull(controller) {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) {
              buffer += decoder.decode();
              if (buffer.length > 0) {
                const out = forwardEvent(buffer);
                if (out !== null) controller.enqueue(encoder.encode(out));
                buffer = "";
              }
              controller.close();
              finish(null);
              return;
            }
            buffer += decoder.decode(value, { stream: true });
            const { events, rest } = splitSseEvents(buffer);
            buffer = rest;
            let enqueued = false;
            for (const raw of events) {
              const out = forwardEvent(raw);
              if (out !== null) {
                controller.enqueue(encoder.encode(out));
                enqueued = true;
              }
            }
            if (enqueued) return;
          }
        } catch (error) {
          finish("upstream stream failed");
          controller.error(error);
        }
      },
      async cancel(reason) {
        finish("client disconnected");
        await reader.cancel(reason);
      },
    });

    scheduleTrace(async () => {
      const failure = await finished;
      if (failure === null && observer.usage === undefined) {
        return record({
          status: "ok",
          httpStatus: upstream.status,
          errorMessage: "provider sent no usage; cost unknown",
        });
      }
      return record(
        failure === null
          ? { status: "ok", httpStatus: upstream.status, errorMessage: null }
          : { status: "error", httpStatus: upstream.status, errorMessage: failure },
      );
    });

    return new Response(stream, {
      status: upstream.status,
      headers: {
        "content-type": contentType,
        "cache-control": "no-cache, no-transform",
        ...cacheHeaders,
      },
    });
  };
}
