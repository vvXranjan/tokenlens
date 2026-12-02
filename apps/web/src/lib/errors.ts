/**
 * One-line description of an error for logs. Drizzle wraps driver errors
 * ("Failed query: ...") and keeps the real reason in `cause`; include it,
 * and drop the parameter list. Messages only: no stacks, no request bodies.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const first = error.message.split("\nparams:")[0]!;
  const cause = error.cause instanceof Error ? error.cause : null;
  const code = cause && "code" in cause ? ` ${String((cause as { code?: unknown }).code)}` : "";
  return cause ? `${first.slice(0, 120)}… (cause:${code} ${cause.message})` : first;
}
