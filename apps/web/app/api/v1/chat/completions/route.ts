import { after } from "next/server";
import {
  createChatCompletionsHandler,
  type LoopGuardMode,
  type SecretGuardMode,
} from "../../../../../src/proxy/handler";
import { isDemoReadOnly } from "../../../../../src/lib/auth";
import { checkGuardrails } from "../../../../../src/guardrails/load";
import { writeTrace } from "../../../../../src/proxy/trace";
import { embedWithCallerKey, lookupNearest, recordHit, saveEntry } from "../../../../../src/semantic-cache/store";

const upstreamBaseUrl = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
// Set from the Cache lab result. Unset (or invalid) = semantic cache off.
const cacheThreshold = Number(process.env.SEMANTIC_CACHE_THRESHOLD);
const cacheTtlHours = Number(process.env.SEMANTIC_CACHE_TTL_HOURS) || 24;

// pg needs the Node.js runtime. 300s is the Hobby maximum on Vercel Fluid
// compute (Pro can go higher); long agent streams past this get cut off.
export const runtime = "nodejs";
export const maxDuration = 300;

const handler = createChatCompletionsHandler({
  fetch: (input, init) => fetch(input, init),
  upstreamBaseUrl,
  semanticCache:
    cacheThreshold > 0 && cacheThreshold <= 1
      ? {
          threshold: cacheThreshold,
          embed: (text, authorization) =>
            embedWithCallerKey(text, authorization, {
              baseUrl: upstreamBaseUrl,
              model: process.env.SEMANTIC_CACHE_EMBEDDING_MODEL ?? "text-embedding-3-small",
              timeoutMs: 3000,
            }),
          lookup: lookupNearest,
          recordHit,
          save: (partition, embedding, entry) => saveEntry(partition, embedding, entry, cacheTtlHours),
        }
      : undefined,
  writeTrace,
  schedule: (task) => after(task),
  now: () => Date.now(),
  guardrails: (input) => checkGuardrails(input),
  secretGuard: (["block", "flag", "off"] as const).includes(process.env.SECRET_GUARD as SecretGuardMode)
    ? (process.env.SECRET_GUARD as SecretGuardMode)
    : "flag",
  guardrailsFailMode: process.env.GUARDRAILS_FAIL_MODE === "closed" ? "closed" : "open",
  loopGuard: (["enforce", "monitor", "off"] as const).includes(process.env.LOOP_GUARD as LoopGuardMode)
    ? (process.env.LOOP_GUARD as LoopGuardMode)
    : "enforce",
  logError: (message, error) => console.error(`[tokenlens] ${message}:`, describeError(error)),
});

// Drizzle wraps driver errors ("Failed query: ...") and keeps the real
// reason in `cause`; log both so failures are diagnosable. Messages only,
// never stacks or request bodies.
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? ` (cause: ${error.cause.message})` : "";
  return `${error.message.split("\nparams:")[0]}${cause}`;
}

export async function POST(request: Request): Promise<Response> {
  if (isDemoReadOnly()) {
    return Response.json(
      {
        error: {
          message: "This TokenLens deployment is a read-only demo. Run your own instance to proxy calls.",
          type: "tokenlens_error",
          code: "demo_read_only",
        },
      },
      { status: 403 },
    );
  }
  return handler(request);
}

