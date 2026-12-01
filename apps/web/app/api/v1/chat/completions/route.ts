import { after } from "next/server";
import { createChatCompletionsHandler, type LoopGuardMode } from "../../../../../src/proxy/handler";
import { checkGuardrails } from "../../../../../src/guardrails/load";
import { writeTrace } from "../../../../../src/proxy/trace";

// pg needs the Node.js runtime. 300s is the Hobby maximum on Vercel Fluid
// compute (Pro can go higher); long agent streams past this get cut off.
export const runtime = "nodejs";
export const maxDuration = 300;

export const POST = createChatCompletionsHandler({
  fetch: (input, init) => fetch(input, init),
  upstreamBaseUrl: process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
  writeTrace,
  schedule: (task) => after(task),
  now: () => Date.now(),
  guardrails: (input) => checkGuardrails(input),
  guardrailsFailMode: process.env.GUARDRAILS_FAIL_MODE === "closed" ? "closed" : "open",
  loopGuard: (["enforce", "monitor", "off"] as const).includes(process.env.LOOP_GUARD as LoopGuardMode)
    ? (process.env.LOOP_GUARD as LoopGuardMode)
    : "enforce",
  logError: (message, error) =>
    console.error(`[tokenlens] ${message}:`, error instanceof Error ? error.message : error),
});
