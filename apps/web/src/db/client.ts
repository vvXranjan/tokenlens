import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

let pool: Pool | undefined;

export function getDb() {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set");
    }
    // pg ignores channel_binding=require in the URL; this flag makes it use
    // SCRAM-SHA-256-PLUS when the server offers it (Neon does).
    pool = new Pool({ connectionString, enableChannelBinding: true });
  }
  return drizzle(pool, { schema });
}

/** Closes the pool; for scripts, not for request handlers. */
export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
}
