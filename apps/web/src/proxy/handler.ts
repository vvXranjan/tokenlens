import { normalizedArgsHash, promptHash } from "./hash";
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

    const record = (
      extra: Pick<TraceRecord, "status" | "httpStatus" | "errorMessage">,
    ): TraceRecord => {
      const model = observer.model ?? requestedModel;
      const cost = computeCost(model, observer.usage, deps.pricing);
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
      };
    };

    // Trace writes never block or break the response.
    const scheduleTrace = (build: () => Promise<TraceRecord> | TraceRecord) => {
      deps.schedule(async () => {
        try {
          await deps.writeTrace(await build());
        } catch (error) {
          deps.logError("trace write failed", error);
        }
      });
    };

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
        headers: { "content-type": contentType },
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
      },
    });
  };
}
