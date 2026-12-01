import { after } from "next/server";
import { createChatCompletionsHandler } from "../../../../../src/proxy/handler";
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
  logError: (message, error) =>
    console.error(`[tokenlens] ${message}:`, error instanceof Error ? error.message : error),
});
