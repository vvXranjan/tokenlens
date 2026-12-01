import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";
import { migrationUrl } from "./src/db/migration-url";

// drizzle-kit does not read .env.local on its own (Next.js does). Variables
// already set in the shell or CI take precedence over the file.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: migrationUrl(process.env),
  },
});
