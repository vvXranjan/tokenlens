// Copies offline experiment results (repo-root results/*.json) into
// public/results so the dashboard can load them. Runs before dev and build.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, "..", "..", "..", "results");
const to = join(here, "..", "public", "results");
mkdirSync(to, { recursive: true });
const files = existsSync(from) ? readdirSync(from).filter((f) => f.endsWith(".json")) : [];
for (const f of files) copyFileSync(join(from, f), join(to, f));
console.log(`[tokenlens] synced ${files.length} result file(s) to public/results`);
