import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/db/schema";
import { setDbForTesting } from "../../src/db/client";

const migrationsDir = fileURLToPath(new URL("../../drizzle/", import.meta.url));

/**
 * A fresh in-process Postgres with the real migrations applied, wired in
 * as getDb(). pgvector is not available in pglite, so the semantic-cache
 * table is skipped; its SQL is checked separately with toSQL().
 */
export async function freshDb() {
  const pg = new PGlite();
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of readFileSync(migrationsDir + file, "utf8").split("--> statement-breakpoint")) {
      if (stmt.trim() && !/\bvector\b|semantic_cache_entries/.test(stmt)) await pg.exec(stmt);
    }
  }
  const db = drizzle(pg, { schema });
  setDbForTesting(db);
  return { pg, db };
}
