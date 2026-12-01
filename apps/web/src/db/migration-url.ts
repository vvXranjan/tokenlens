// Migrations want a direct connection; the app uses the pooled DATABASE_URL.
// `||` rather than `??` so a blank line in an env file also falls back.
export function migrationUrl(env: Record<string, string | undefined>): string {
  return env.DATABASE_URL_UNPOOLED || env.DATABASE_URL || "";
}
