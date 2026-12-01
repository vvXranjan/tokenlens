import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/db/schema";
import { setDbForTesting } from "../../src/db/client";

const migrationsDir = fileURLToPath(new URL("../../drizzle/", import.meta.url));

/** All migration statements in order, exactly as drizzle-kit would apply them. */
export function migrationStatements(): string[] {
  return readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .flatMap((f) => readFileSync(migrationsDir + f, "utf8").split("--> statement-breakpoint"))
    .filter((s) => s.trim().length > 0);
}

/**
 * A fresh in-process Postgres (with pgvector) with every real migration
 * applied, wired in as getDb().
 */
export async function freshDb() {
  const pg = new PGlite({ extensions: { vector } });
  for (const stmt of migrationStatements()) await pg.exec(stmt);
  const db = drizzle(pg, { schema });
  setDbForTesting(db);
  return { pg, db };
}
