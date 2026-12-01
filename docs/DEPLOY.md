# Deploying TokenLens to Vercel

Two kinds of deployment:

- **Your own instance**: the proxy and dashboard for your agents. Set a
  dashboard password.
- **Public demo**: a read-only dashboard over seeded demo data
  (`DEMO_READONLY=1`). No password, settings and the proxy are disabled, so
  it costs nothing and nobody can write to it. Use a separate Neon branch or
  project for it.

## Steps

1. Push the repo to GitHub.
2. In Vercel: **Add New Project** → import the repo.
   - **Root Directory**: `apps/web` (Vercel detects Next.js and installs the
     npm workspace from the repo root).
   - Leave build and install commands at their defaults.
3. Environment variables (Project → Settings → Environment Variables):

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | Neon **pooled** connection string |
   | `DATABASE_URL_UNPOOLED` | Neon direct connection string (migrations only) |
   | `DASHBOARD_PASSWORD` | a long random password (own instance) |
   | `DEMO_READONLY` | `1` for the public demo only |
| `DEMO_URL` | optional, own instance: the demo's URL, linked from `/about` |
| `DATABASE_POOL_MAX` | optional: connections per function instance (default 10) |
   | `OPENAI_BASE_URL` | provider base URL if not OpenAI, e.g. `https://api.groq.com/openai/v1` |
   | `LOOP_GUARD`, `SECRET_GUARD`, `GUARDRAILS_FAIL_MODE` | optional, see `.env.example` |
   | `SEMANTIC_CACHE_THRESHOLD` | optional; only after running the Cache lab experiment |

4. **Turn off Vercel's own login**: Project → Settings → Deployment
   Protection → Vercel Authentication → Disabled. Otherwise every API call
   gets `401 Protected deployment` (your browser only gets through because
   you are signed in to Vercel). TokenLens protects itself: the dashboard
   with `DASHBOARD_PASSWORD`, the API with the caller's provider key.
5. Run migrations against that database from your machine (Vercel builds do
   not run them):

   ```bash
   cd apps/web && npm run db:migrate
   ```

6. For the demo, see "Public demo for recruiters" below.
7. Function region: keep the Vercel function region close to the Neon
   region (both US East by default). Check Settings → Functions.

## Public demo for recruiters

A second Vercel project from the same repo, over its own database, with no
password and nothing writable. About 10 minutes.

1. **Neon**: in your project, Branches → **Create branch** named `demo`
   (from `main`, or empty). Copy its pooled and direct connection strings.
   Never paste them into chat or screenshots.
2. **Migrate it and fill it with real data** from your Mac. Shell
   variables win over `.env.local`, so your main database is not touched:

   ```bash
   cd apps/web
   read -s DEMO_DB && export DEMO_DB          # paste the pooled URL, Enter
   read -s DEMO_DB_DIRECT && export DEMO_DB_DIRECT   # paste the direct URL, Enter
   DATABASE_URL_UNPOOLED="$DEMO_DB_DIRECT" npm run db:migrate
   DATABASE_URL="$DEMO_DB" npm run dev        # local TokenLens writing to the demo database
   ```

   In a second terminal, run the agent benchmark through it
   (`bench/agents/README.md`), then `DATABASE_URL="$DEMO_DB" npm run
   bench:report -- --tag b1`. The demo then shows real smolagents runs on
   Groq with real costs. Optional: `DATABASE_URL="$DEMO_DB" npm run
   demo:seed` adds a few synthetic `demo-*` runs (estimated usage).

3. **Vercel**: Add New Project → import the same repo again → name it e.g.
   `tokenlens-demo` → Root Directory `apps/web`. Environment variables:
   `DATABASE_URL` = demo pooled URL, `DEMO_READONLY` = `1`. No password, no
   provider settings.
4. Deployment Protection → Vercel Authentication → **Disabled** (same as
   above), or recruiters get a Vercel login page.
5. Check it: `BASE_URL=https://tokenlens-demo.vercel.app npm run smoke:live -w apps/web`
6. Optional: on your own instance set `DEMO_URL` to the demo link, so its
   `/about` page links there.

Put the demo's `/about` URL on the resume: it explains the project first,
then links to the dashboard.

## Check after deploying

- Dashboard asks for the password (own instance) or shows the demo banner.
- `curl -X POST https://<app>/api/v1/chat/completions -d '{}'` returns
  `missing_api_key` (own instance) or `demo_read_only` (demo).
- One real call with your key appears on the overview within seconds.

Or run all of these at once from your Mac (the key stays out of shell history):

```bash
read -s SMOKE_API_KEY && export SMOKE_API_KEY    # your Groq key, Enter
read -s DASHBOARD_PASSWORD && export DASHBOARD_PASSWORD
BASE_URL=https://<app>.vercel.app npm run smoke:live -w apps/web
```

It prints PASS or FAIL per check. With a key it sends one tiny real call
and one looping call that the loop guard blocks before the provider.

Vercel limits (function duration, body size) change; check the current
Vercel docs. With Fluid compute the default and Hobby maximum function
duration was 300 s when this was written, so very long streams are cut off.
