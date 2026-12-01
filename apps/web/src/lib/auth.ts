import { createHash, timingSafeEqual } from "node:crypto";

export type AuthResult = { ok: true; user: string } | { ok: false; reason: "missing" | "wrong" | "not_configured" };

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * HTTP Basic auth for the dashboard. Any username works; the password
 * must equal DASHBOARD_PASSWORD (compared in constant time). Without a
 * password the dashboard is open in development and closed in production.
 */
export function checkBasicAuth(
  header: string | null,
  password: string | undefined,
  nodeEnv: string | undefined,
  demoReadOnly = false,
): AuthResult {
  // A read-only demo is public on purpose; writes are refused elsewhere.
  if (demoReadOnly) return { ok: true, user: "demo-viewer" };
  if (!password) {
    return nodeEnv === "production" ? { ok: false, reason: "not_configured" } : { ok: true, user: "local" };
  }
  const match = header?.match(/^Basic\s+(.+)$/i);
  if (!match) return { ok: false, reason: "missing" };
  let decoded: string;
  try {
    decoded = Buffer.from(match[1]!, "base64").toString("utf8");
  } catch {
    return { ok: false, reason: "wrong" };
  }
  const sep = decoded.indexOf(":");
  if (sep < 0) return { ok: false, reason: "wrong" };
  const user = decoded.slice(0, sep) || "admin";
  const given = decoded.slice(sep + 1);
  return timingSafeEqual(digest(given), digest(password)) ? { ok: true, user } : { ok: false, reason: "wrong" };
}

/** DEMO_READONLY=1: public, read-only dashboard over seeded demo data. */
export function isDemoReadOnly(env: Record<string, string | undefined> = process.env): boolean {
  return env.DEMO_READONLY === "1" || env.DEMO_READONLY === "true";
}
