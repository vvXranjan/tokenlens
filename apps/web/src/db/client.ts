import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

let pool: Pool | undefined;
let testDb: ReturnType<typeof drizzle<typeof schema>> | undefined;

/** Tests only: route getDb() to an in-process database (pglite). */
export function setDbForTesting(db: unknown): void {
  testDb = db as typeof testDb;
}

export function getDb() {
  if (testDb) return testDb;
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set");
    }
    // pg ignores channel_binding=require in the URL; this flag makes it use
    // SCRAM-SHA-256-PLUS when the server offers it (Neon does).
    // DATABASE_POOL_MAX caps connections per instance (pg's default is 10).
    // Small values suit serverless; the e2e suite uses 1.
    const max = Number(process.env.DATABASE_POOL_MAX) || undefined;
    pool = new Pool({ connectionString, enableChannelBinding: true, max });
  }
  return drizzle(pool, { schema });
}

/** Closes the pool; for scripts, not for request handlers. */
export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
}
