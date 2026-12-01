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

6. For the demo: `npm run demo:seed` against the demo database, then deploy
   with `DEMO_READONLY=1`.
7. Function region: keep the Vercel function region close to the Neon
   region (both US East by default). Check Settings → Functions.

## Check after deploying

- Dashboard asks for the password (own instance) or shows the demo banner.
- `curl -X POST https://<app>/api/v1/chat/completions -d '{}'` returns
  `missing_api_key` (own instance) or `demo_read_only` (demo).
- One real call with your key appears on the overview within seconds.

Vercel limits (function duration, body size) change; check the current
Vercel docs. With Fluid compute the default and Hobby maximum function
duration was 300 s when this was written, so very long streams are cut off.
