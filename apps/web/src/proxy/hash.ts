import { createHash } from "node:crypto";

/** JSON with object keys sorted at every level, so equal values hash equally. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortKeys(v);
    }
    return out;
  }
  return value;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * Hash of what the model was asked: model, messages and tool schemas.
 * Tools are included because resent schemas are part of the prompt cost.
 */
export function promptHash(body: Record<string, unknown>): string {
  return sha256Hex(
    canonicalJson({ model: body.model, messages: body.messages, tools: body.tools }),
  );
}

/**
 * Hash of tool-call arguments after normalization, so {"a":1,"b":2} and
 * { "b": 2, "a": 1 } match. Arguments that are not valid JSON are hashed
 * as trimmed text.
 */
export function normalizedArgsHash(args: string): string {
  try {
    return sha256Hex(canonicalJson(JSON.parse(args)));
  } catch {
    return sha256Hex(args.trim());
  }
}
