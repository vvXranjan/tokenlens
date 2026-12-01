import { asMessages, messageText } from "./messages";

/**
 * Likely secrets pasted into prompts (the data-exposure kind of "token
 * leak"). Only the kind and location are reported, never the match, so
 * the finding itself is safe to store.
 */
export type SecretKind =
  | "openai_key"
  | "anthropic_key"
  | "aws_access_key"
  | "github_token"
  | "slack_token"
  | "google_api_key"
  | "stripe_secret_key"
  | "private_key"
  | "jwt"
  | "db_url_with_password"
  | "password_assignment";

const PATTERNS: [SecretKind, RegExp][] = [
  ["anthropic_key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["openai_key", /\bsk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/],
  ["aws_access_key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["github_token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ["slack_token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["google_api_key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["stripe_secret_key", /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ["private_key", /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["db_url_with_password", /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:/@]+:[^\s@/]{3,}@/i],
  ["password_assignment", /\b(?:password|passwd|pwd|secret|api_key|apikey)\s*[:=]\s*["']?[^\s"']{8,}/i],
];

export type SecretWhere = "system" | "user" | "assistant" | "tool_output" | "tools";

export interface SecretFinding {
  kind: SecretKind;
  where: SecretWhere;
  count: number;
}

export function secretKinds(text: string): SecretKind[] {
  return PATTERNS.filter(([, re]) => re.test(text)).map(([k]) => k);
}

/** Scans every message and the tool definitions. Kinds and locations only. */
export function detectSecrets(body: Record<string, unknown>): SecretFinding[] {
  const counts = new Map<string, SecretFinding>();
  const add = (where: SecretWhere, text: string) => {
    for (const kind of secretKinds(text)) {
      const key = `${kind}:${where}`;
      const f = counts.get(key) ?? { kind, where, count: 0 };
      f.count++;
      counts.set(key, f);
    }
  };
  const tools = body.tools ?? body.functions;
  if (Array.isArray(tools)) add("tools", JSON.stringify(tools));
  for (const m of asMessages(body.messages)) {
    const text = [messageText(m.content), ...(m.tool_calls ?? []).map((c) => c.function?.arguments ?? "")].join("\n");
    const where: SecretWhere =
      m.role === "system" || m.role === "developer"
        ? "system"
        : m.role === "tool" || m.role === "function"
          ? "tool_output"
          : m.role === "assistant"
            ? "assistant"
            : "user";
    add(where, text);
  }
  return [...counts.values()];
}
