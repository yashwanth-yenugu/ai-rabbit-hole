# futurevest-rabbit-hole

Public edition of The AI Rabbit Hole and Yashwanth's skills showcase,
served at https://futurevest.online (www redirects to the apex).
Editorial layout, serif headline, mono labels, hairline rules, one
rust accent. The masthead byline, LinkedIn links, builder showcase,
trial panel and footer are permanent page furniture; the showcase
exists to bring in recruiter leads.

## Stack

- **TypeScript + [Hono](https://hono.dev)** on Cloudflare Workers —
  the framework Cloudflare's Workers guides recommend for page/API
  Workers. No build framework beyond the `cf` CLI's bundling.
- **`cf` CLI** (Cloudflare's recommended default) with typed
  `cloudflare.config.ts`. `wrangler.jsonc` is kept in sync because
  `cf build`/`cf dev` delegate bundling to Wrangler for this project;
  if you change bindings, routes or crons, change both files.
- **Workers AI** for curation, **KV** for the daily drop,
  **Cron Triggers** for scheduling. No API keys or secrets in the
  Worker itself; Workers AI runs through the `AI` binding on the
  free daily allowance.

## How it works

Cron Triggers fire at 08:50, 09:50 and 10:20 IST (03:20, 04:20 and
04:50 UTC; the later two are idempotent retries). The scheduled
handler gathers candidates from public sources (GitHub search for
new ai-agents/mcp/llm repos, Hacker News, Hugging Face trending
models, DEV), curates 12 finds with Workers AI
(`@cf/meta/llama-3.3-70b-instruct-fp8-fast`, falling back to the 8B
model), validates that every published URL came from the candidates,
and stores the drop in the `RABBIT_HOLE` KV namespace
(`drop:latest`, dated archives, `status:last-run`). The page serves
the KV drop; the seed drop in `src/seed.ts` is only a fallback so
the page never goes blank. `/health` reports the drop and last run.

FreeAI was tried first for curation and dropped on 2026-12-23: its
free routes timed out or returned empty content, and its token
secret was deleted from the Worker. The earlier Muse publishing
cron was also removed; the Worker is fully autonomous.

Routes: `/` (page), `/api/finds` (JSON), `/health` (JSON),
www -> apex 301.

## Layout

```
src/index.ts     Hono app: routes + scheduled handler
src/refresh.ts   candidate gathering, Workers AI curation, KV publish
src/render.ts    server-rendered HTML page
src/seed.ts      fallback seed drop
src/types.ts     Env bindings and shared types
scripts/test-local.mjs   full-chain local test (mocked KV/AI)
cloudflare.config.ts     cf configuration (source of truth)
wrangler.jsonc           kept in sync for the Wrangler bundler
```

## Local development (your own machine)

Requires Node.js 22+.

```bash
git clone <repo-url>
cd futurevest-rabbit-hole
npm install
npm run dev        # cf dev: local server, KV simulated locally,
                   # AI binding talks to real Workers AI
```

Then open the printed local URL. To test the cron handler locally,
trigger it manually (scheduled events do not fire on their own in
local dev):

```bash
curl "http://localhost:8787/cdn-cgi/local/scheduled"
```

(Port may differ; use the one `cf dev` prints. The Local Explorer
at `/cdn-cgi/local/explorer` can also trigger Cron handlers and
inspect local KV.) Note the local run writes to local KV only, but
the AI binding is remote, so curation uses real Workers AI.

Before committing:

```bash
npm run typecheck  # tsc --noEmit
npm test           # full scheduled chain: mocked KV/AI, real
                   # candidate gathering from the public sources
npm run build      # cf build
```

Do not deploy curation changes without `npm test` passing.

## CI/CD — no direct deploys

**Never deploy directly to Cloudflare** (`cf deploy` from a laptop,
dashboard edits, script API uploads). All deploys go through
GitHub Actions (`.github/workflows/deploy.yml`):

- **Pull request:** `npm ci`, typecheck, test. No deploy.
- **Push to `main`** (or manual *Run workflow* on `main`): checks,
  then `cf deploy` to production.

So the flow is: branch -> PR (checks) -> merge to `main` -> live.

### One-time setup

1. Create the GitHub repository and push this project to it.
2. Create a Cloudflare API token: Cloudflare dashboard ->
   *My Profile -> API Tokens -> Create Token*. Use the
   **"Edit Cloudflare Workers"** template (Workers Scripts edit,
   Workers KV Storage edit, account/zone read as the template
   sets), scoped to your account and the `futurevest.online`
   zone. Copy the token once; it is shown only at creation.
3. In the GitHub repo: *Settings -> Secrets and variables ->
   Actions -> New repository secret*, add:
   - `CLOUDFLARE_API_TOKEN` — the token from step 2.
   - `CLOUDFLARE_ACCOUNT_ID` — your account ID, shown in the
     Cloudflare dashboard URL / account home page.
4. Push to `main` (or run the workflow manually) and watch the
   Actions tab. Verify https://futurevest.online/health after.

Secret values live only in GitHub Actions secrets and Cloudflare.
Never commit them, paste them in chat, or put them in `.env` files
that leave your machine (`.gitignore` already excludes `.env` and
`.dev.vars`).

## Notes

- Email Routing records on the `futurevest.online` zone (MX, SPF,
  DKIM, DMARC) must stay untouched; `hello@futurevest.online`
  forwards through the catch-all rule.
- Observability (Workers Logs + Traces) is enabled in both config
  files.
- The old `scripts/publish.py` direct-deploy path was deleted when
  CI/CD landed; git history is the deploy log now.
