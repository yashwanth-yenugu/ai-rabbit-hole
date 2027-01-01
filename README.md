# futurevest-rabbit-hole

Public site for Yashwanth's side-project lab, served at
https://futurevest.online (www redirects to the apex). Its audience
is developers browsing the day's AI finds, who need scannable,
clickable, filterable cards, plus anyone curious who runs this
personal engineering lab. Copy is framed strictly as a personal
experiment — no freelance, client or job-seeking framing. Identity appears once (the
hero); the weekly trial is shown with a real interactive demo,
never as a bare verdict, and there is no favourites/notes/internal
language. Contemporary
product design: Inter, soft cards, one blue accent, category dots,
working client-side category filter.

## Stack

- **TypeScript + [Hono](https://hono.dev)** on Cloudflare Workers —
  the framework Cloudflare's Workers guides recommend for page/API
  Workers. No build framework beyond the `cf` CLI's bundling.
- **`cf` CLI** (Cloudflare's recommended default) with typed
  `cloudflare.config.ts` — the single config file. There is no
  `wrangler.jsonc`: verified 2026-12-23 that `cf build` and
  `cf dev` work without it. The `wrangler` devDependency stays
  only because `cf` uses it as its build/dev engine; it is not
  a second config to keep in sync. The site is served only via
  futurevest.online (`workersDev: false`).
- **Workers AI** for curation, **KV** for the daily drop,
  **Cron Triggers** for scheduling. No API keys or secrets in the
  Worker itself; Workers AI runs through the `AI` binding on the
  free daily allowance.

## How it works

Cron Triggers fire at 08:50, 09:50, 10:20 and 12:30 IST (03:20,
04:20, 04:50 and 07:00 UTC; the later ones are idempotent retries,
the 12:30 one a late catch-up for allocation-exhausted mornings). The scheduled
handler gathers candidates from public sources (GitHub search for
new ai-agents/mcp/llm repos, Hacker News, Hugging Face trending
models, DEV), curates a dynamic number of finds (8-18, however many
candidates earn a slot — no fixed quota) with Workers AI
(Gemma 4 26B A4B primary over a 48-candidate rich prompt;
GPT-OSS-120B runs only as fallback when Gemma returns invalid
output — see the neuron budget below), then two reviewer models
from different families (Mistral Small, then GPT-OSS-120B) edit
the draft and the curator revises — up to two review/revision
rounds, only when a reviewer actually flags issues — before
validation has final say, validates that every published URL came from the candidates,
and stores the drop in the `RABBIT_HOLE` KV namespace
(`drop:latest`, dated archives, `status:last-run`, `status:runs`). The page serves
the KV drop; the seed drop in `src/seed.ts` is only a fallback so
the page never goes blank. `/health` reports the drop and last run.
Cross-day dedupe: a find never repeats within 30 days of being
published, and a Start-here pick never repeats within 90 days
(it can return as an ordinary find after 30; the featured slot is
demoted deterministically in `src/refresh.ts`). If a thin morning
cannot field 12 candidates under full exclusion, the window
relaxes oldest-first rather than failing the drop.

The Worker is fully autonomous: no agent, CMS or manual publish
step. If a run fails, the previous drop stays up and `/health`
reports the error in `lastRun`.

Each card carries a source badge and the metadata its source
reported at gather time — GitHub stars/language/licence, Hugging
Face likes/downloads/task/licence, Hacker News points/comments,
DEV reactions — plus the drop date. Metadata and the install
command (taken from the candidate's README, with a one-click copy
button) are copied deterministically from the candidate during
validation, never written by the curator model, so counts are the
source's own numbers as of the drop date.

**Weekly trial demo — also autonomous.** Nobody builds or deploys
the trial section weekly. After each daily refresh, the scheduled
handler checks the stored trial in KV (`trial:latest`); if it is
missing or over a week old, Workers AI picks a find from the
current drop and generates an interactive demo as a structured
JSON spec (one of five kinds: before-after slider, text playground,
quiz, workflow stepper, tier slider). The spec is validated —
plain text only, length-capped, no HTML/URLs — then stored in KV;
the page renders it with trusted templates, so AI output is words,
never code. Prompt v4 (roadmap Day 4) sharpens the before-after
After pane: an audience kicker, a concrete detail (number or
timeframe), zero buzzwords and a specific CTA, all enforced in
validation so a thin generation retries on the fallback model
instead of publishing; the demo is always labelled as generated
by Workers AI following the tool's own published instructions,
with the tool itself not run. A failed/invalid generation keeps
the previous generated demo and logs `trial:status`. There is no
hand-written demo, not even as a fallback: before the first
generation lands, the trial section shows the tool info with a
plain "demo will appear here" state, and a stale generated demo
keeps serving while regeneration is pending. Page loads also trigger generation in the
background when stale, gated by a KV attempt timestamp so it
cannot loop. First trial was heydamir/unslop (Yashwanth's pick and
verdict); later verdicts are labelled as the AI pipeline's.

**Daily archive (roadmap Day 5).** Every publish writes both
`drop:latest` and the dated `drop:YYYY-MM-DD`, so each day's drop
stays reachable at its permalink `/drops/YYYY-MM-DD`, indexed
newest-first at `/drops` with older/newer navigation between days.
Summaries for the index (date, find count, Start-here pick) are
cached in `drops:index`, maintained on publish and reconciled
against the dated keys on read — drops published before the
archive existed backfill themselves, and a manually restored
`drop:latest` still resolves at its permalink. A day with no drop
(morning run failed, previous drop stayed up) 404s with that
explanation; permalinks cache for a day since a past drop never
changes. The seed fallback is not a published drop and is not
archived.

**Public pipeline status (roadmap Day 6).** Every scheduled
attempt — publish, idempotent retry, allocation-guard skip,
failure — records a structured run record in KV (`status:last-run`
for the latest, `status:runs` for the most recent 30, newest
first): start/finish times and duration, trigger and cron
expression, stage reached (check/gather/curate/publish),
candidates gathered/selected, failed sources, AI calls and
estimated neurons, and the drop left serving afterwards. A guard
skip keeps `at` at the original exhaustion time (so the guard
never re-arms) while `startedAt` records the skipped attempt and
`guardExpiresAt` when a retry may run. `/status` renders the
sanitised view — whether today's drop is live (derived from the
serving drop's date, never the last result alone), what stays
live if not, the next scheduled attempt, archive size, trial
state and the recent runs in plain language — and `/api/status`
returns the same as JSON. Raw error strings and the reviewer
verdict stay in `/health` only; they never reach the public page.
Runs from before Day 6 were not retained beyond the single
last-run record, which `/status` shows until new runs accumulate.

**Atom feed (roadmap Day 7).** `/feed.xml` serves the newest 20
published drops as Atom, one entry per morning (not one per find,
so readers are not flooded), each entry linking to that day's
permalink and carrying every find's summary, category and install
command. Entry times come from the drop's stored generation time;
older drops without one are dated to their IST day. The seed
fallback never appears. Every page autodiscovers the feed in its
`<head>` and links it in the footer; conditional requests
(`If-None-Match`) get a 304 until the next drop lands.

**Saved finds + archive search (roadmap Day 8).** Every find card
has a Save toggle; saves live in the visitor's `localStorage`
(`futurevest:bookmarks:v1`, newest first, deduped by URL, capped
at 200) and are listed on `/saved` with a remove control and a
link back to the drop each came from. Nothing about a save is
stored or read server-side, and the button ships hidden until
JavaScript reveals it, so no-JS visitors never see a dead
control. The archive index carries a search form — keyword (every
term must match the find's title/hook/why/try-it/category/source/
drop date) plus category and source filters with counts — as a
plain GET, so result links are shareable and work without
JavaScript; results render as the usual cards (newest first,
capped at 60 rendered with the true total stated), each naming
its drop. Search reads one flattened KV index (`search:index`,
maintained on publish once warm, reconciled against the archive
day set and rebuilt from the drops on mismatch), so it stays one
KV read however many mornings accumulate.

**JSON API + remote MCP (1 Jan 2027).** The drops as clean,
versioned JSON for other tools and agents: `GET /api/latest.json`
(the currently served drop — same fallback as the page, so a
failed morning serves yesterday's drop here too) and
`GET /api/drops/YYYY-MM-DD.json` (404 JSON for absent days), both
CORS-open and edge-cached, shaped
`{version, date, count, start_here, items[]}` with each item's
title, url, source, category, summary, why, try_it,
install_command (null when none — never invented) and metadata.
`POST /mcp` is a stateless, read-only remote MCP endpoint
(Streamable HTTP / JSON-RPC 2.0; other methods 405) with three
tools — `get_latest_drop`, `get_drop_by_date`, `search_drops`
(keyword + optional category/source, limit capped at 50) — over
the same serializer and search index. Public data, no auth;
inputs are validated and bounded before they touch KV. The
footer carries a one-line connect note with a copyable client
config: `{"mcpServers":{"futurevest":{"url":"https://futurevest.online/mcp"}}}`.

Routes: `/` (page), `/drops` (archive index + search),
`/drops/YYYY-MM-DD` (drop permalink), `/saved` (saved finds,
browser-local), `/status` (pipeline status), `/feed.xml` (Atom),
`/og.png` (1200x630 social card image; every page's `og:image` /
`twitter:image`), `/api/latest.json`, `/api/drops/YYYY-MM-DD.json`,
`/mcp` (read-only MCP), `/api/finds` (JSON), `/api/status` (JSON),
`/health` (JSON), www -> apex 301.

## Workers AI neuron budget (free allocation, no paid plan)

The site runs on the free Workers AI allocation: **10,000 neurons
per day**. The first design (24 Dec 2026) squeezed a run to ~199
neurons typical; on 28 Dec 2026 Yashwanth approved spending up
to **~5,000/day worst case** on quality instead. The pipeline is
now quality-max inside that envelope: a 48-candidate pool
(per-source caps 20 GitHub / 12 HN / 10 DEV / 8 HF), a rich
36,000-char prompt budget with fuller descriptions and README
intros (more repos enriched, longer intros), two reviewers from
different families seeing the draft plus 20 unchosen candidates
with README intros, and up to two review/revision rounds.
Reasoning modes stay off/low — Gemma thinking-on and GPT-OSS
reasoning-medium both exceeded a 60s preview cap on the rich
prompt and thinking-on did not return within 12 minutes via the
API, risking the 15-minute cron wall limit; the rich prompt +
reviewers captured the quality gain at ~90s total preview
latency. Rates below are neurons per million tokens (Cloudflare
pricing, re-verified 2026-12-28 from catalogue prices at $0.011
per 1,000 neurons); estimates use chars/4 ≈ tokens, and status
records the provider's actual `usage.neurons` when returned.
`src/budget.ts` holds the rates and caps; every AI call goes
through the single adapter in `src/ai.ts`, which accounts
neurons for curator, reviewers, preview **and the weekly trial**
(trial spend was invisible before 30 Dec 2026).

| Model | Role | Input | Output |
|---|---|---:|---:|
| Gemma 4 26B A4B | curator + trial primary (thinking off) | 9,091 | 27,273 |
| GPT-OSS-120B | fallback curator (invalid Gemma output only) + second reviewer (reasoning low) | 31,818 | 68,182 |
| Mistral Small 3.1 24B | first reviewer (different family) | 31,876 | 50,488 |

Model choice surveyed 28 Dec 2026 against all 27 current Workers
AI text-generation models (paid-only and deprecated excluded):
Gemma 4 is cheap enough that repair, two reviewers, two revision
rounds, a full failed retry and the weekly trial all fit the
~5,000 envelope; GPT-OSS-120B as primary curator cannot fit it
with a full retry, Qwen3.8 27B (40,909/290,909) and Llama 3.3
70B (26,668/204,805) output rates price a repair+revision
pipeline out, and GLM-4.7-Flash / GPT-OSS-20B reviewers
hallucinated category rules in preview. A/B preview on the same
real candidate pool (28 Dec 2026): lean (30 candidates, 14k
prompt, one reviewer) 255 actual neurons, 10 finds, generic
model copy ("trending on Hugging Face", truncated install
command); quality (42 candidates, 26k prompt, two reviewers,
revision) 503 actual neurons, 10 finds, 0 composition issues, 0
filler, concrete grounded copy (benchmark figures, full install
commands, context-window details), and the second reviewer caught
an unrelated install command the first missed. Production runs a
slightly deeper 48-candidate / 36k-budget version of the
previewed quality set. Per-call estimates (curator prompt capped
at 36,000 chars, output capped at 6,000 tokens; reviewer prompts
~14,000 chars at caps, outputs capped at 2,000 / 2,500):

| Call | Typical | At caps |
|---|---:|---:|
| Curator (Gemma 4) | ~126 | ~245 |
| Reviewer 1 (Mistral Small) | ~142 | ~213 |
| Reviewer 2 (GPT-OSS-120B, reasoning low) | ~176 | ~282 |
| Revision (Gemma 4, per round, only if flagged) | ~130 | ~266 |
| Repair (Gemma 4, at most one, composition only) | ~130 | ~250 |
| GPT-OSS-120B fallback curator (invalid Gemma output only) | ~381 | ~695 |
| Weekly trial (Gemma 4) | ~45 | ~89 |

Daily totals vs the 10,000 allocation:

- **Typical clean day** (curator + both reviewers, no revision):
  **~460 neurons (5%)**.
- **Typical revision day** (one revision + second review round):
  **~900 (9%)**; a second revision lands ~1,050.
- **Worst single run** (every cap maxed, repair + two full
  review/revision rounds): **~2,017 (20%)**.
- **Worst day** (worst run + one full failed retry + weekly trial
  on both models at caps): **~4,365 (44%)** — inside the ~5,000
  envelope Yashwanth approved, and cron retries after a
  successful publish are idempotent no-ops.
- **Pathological fallback day** (Gemma invalid, GPT-OSS curator
  with repair + Mistral review + revision, plus trial): ~2,600;
  only a second consecutive full fallback retry would pass 5,000,
  still well inside the 10,000 free allocation (no paid plan, so
  no bill either way).

Guards that keep it there: prompt-size budget enforced in
`buildPrompt` (rich candidate fields stepping down trim levels,
no card metadata in the prompt), output-token caps per role, at
most one repair pass, revision rounds only on flagged issues,
second reviewer skipped when the fallback curator ran (GPT-OSS
reviewing itself), and a **4006 guard**: any allocation error
aborts the run immediately (no fallback spend), records
`status:last-run` as `allocation-exhausted`, and cron retries /
trial triggers check that status and skip without AI calls for
**3 hours**. The allocation behaves like a rolling 24-hour
window, not a 00:00 UTC reset (observed 25 Dec 2026: the
previous day's ~12,203-neuron preview burn still counted the next
morning, then aged out during the day), so after the guard
expires a same-day retry — the 12:30 IST trigger exists for this
— can succeed; a fresh 4006 re-arms the guard. The previous drop
stays live meanwhile. `/health` reports the last run including
its neuron spend (provider-reported when available).

**Preview discipline:** preview runs call real Workers AI and
consume the *same* production allocation. Default local testing is
`npm test` (mocked AI). The preview route (below) returns a neuron
estimate with **no AI call** unless the body explicitly sets
`confirmRealAi: true` — and never run real previews in a loop.

## Layout

```
src/index.ts     Hono app: thin routes + scheduled handler
src/refresh.ts   refresh module: gathering policy, idempotency, status;
                 createRefresher(deps) is the test surface
src/sources.ts   candidate source adapters (GitHub, HN, HF, DEV)
src/curator.ts   curator: prompt, fallback, validation, review loop
src/policy.ts    single-source composition policy (quotas, caps,
                 minimums) — prompt text and checks derive from it
src/ai.ts        single Workers AI adapter: call, parse, 4006
                 abort, neuron accounting, model labels
src/budget.ts    neuron rates/caps, allocation-exhausted (4006) guard
src/preview.ts   local preview diagnostics behind the curation seam
src/store.ts     KV adapters (drop store + trial store): key naming,
                 find validation at parse, one reconciled-cache
                 mechanism for archive/search indexes
src/dates.ts     IST calendar: offset, schedule, week, formatting
src/status.ts    public pipeline status: sanitised run view, honest
                 headline derivation
src/feed.ts      Atom feed builder: one entry per published drop,
                 XML escaping, safe links, ETag
src/og-image.ts  social card tile (1200x630 PNG) embedded as base64,
                 served at /og.png; no static-assets pipeline
src/search.ts    archive search: keyword + category/source filters
                 over flattened published finds, facet counts
src/api.ts       public JSON serializer (versioned drop shape)
                 shared by the API routes and MCP tools
src/mcp.ts       stateless read-only MCP handler: JSON-RPC
                 lifecycle, three tools, strict validation
src/bookmarks.ts saved-finds slice: button markup, styles, client
                 behaviour; pure row logic tested and embedded
src/render.ts    server-rendered public pages sharing one shell,
                 filterable find cards, trial demo templates
src/trial.ts     weekly trial service (createTrialService): rotation,
                 attempt gate, allocation guard, demo validation
src/seed.ts      fallback seed drop
src/types.ts     Env bindings, shared types, adapter interfaces
scripts/test-local.mjs   full-chain local test (mocked KV/AI)
cloudflare.config.ts     cf configuration (source of truth)
```

## Local development (your own machine)

Requires Node.js 22+.

```bash
git clone https://github.com/yashwanth-yenugu/ai-rabbit-hole.git
cd ai-rabbit-hole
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

To dry-run curation against real Workers AI without publishing
(e.g. to prove a rule change today instead of waiting for tomorrow's
cron), put `PREVIEW_CURATE=1` in `.dev.vars` (gitignored, local
only — never add it to `cloudflare.config.ts`), start `cf dev`, and
`POST /__preview/curate` with `{candidates, excludeUrls, isoDate}`
JSON. **By default this makes no AI call**: it returns the neuron
estimate for the run (typical + worst case vs the 10,000/day free
allocation) with a warning that previews consume production
allocation. Only with explicit `confirmRealAi: true` in the body
does it run the production selection + curator and return the
would-be finds with composition stats and per-call neuron
estimates; it writes nothing to KV either way. Without the flag the
route 404s, as it does in production. Prefer `npm test` (mocked
AI) for routine checks.

Before committing:

```bash
npm run typecheck  # tsc --noEmit
npm test           # interface tests with fakes (source failure, AI
                   # fallback, idempotency) + full scheduled chain
                   # with mocked KV/AI and real candidate gathering
npm run build      # cf build
```

Do not deploy curation changes without `npm test` passing.

## CI/CD — no direct deploys

**Never deploy directly to Cloudflare** (`cf deploy` from a laptop,
dashboard edits, script API uploads). Deploys go through
**Cloudflare Workers Builds**, connected to this GitHub repository:

- **Push to `main`:** Cloudflare builds the repo, runs
  `npm run typecheck && npm test`, then deploys with
  `npx cf deploy --force`.
- Build settings live in the Cloudflare dashboard under the Worker's
  *Settings -> Builds* (production branch `main`, root directory `/`).

So the flow is: change -> push/merge to `main` -> Cloudflare builds
-> live. Verify https://futurevest.online/health after a deploy.

No API keys or secrets are needed in GitHub: Workers Builds uses
Cloudflare's own GitHub connection and build token.
(Workers Builds connected 2026-12-23.)

## Notes

- Email Routing records on the `futurevest.online` zone (MX, SPF,
  DKIM, DMARC) must stay untouched; `hello@futurevest.online`
  forwards through the catch-all rule.
- Observability (Workers Logs + Traces) is enabled in
  `cloudflare.config.ts`, the single config file.
- No `wrangler.jsonc`: `cf build`/`cf dev` were verified to work
  without it (2026-12-23). `wrangler` remains a devDependency
  because `cf` delegates bundling/dev-server to it — removing the
  package breaks `cf build` ("No Cloudflare dev server is
  installed"), removing the config file does not.

## Troubleshooting

- **Site shows yesterday's drop:** check `/status` for the plain
  version (what is serving, last attempt, next retry) or `/health`
  for the raw record. `lastRun` records the latest cron result and
  error. The 09:50, 10:20 and 12:30 IST retries usually recover a
  failed 08:50 run on their own.
- **Build failed after a push:** open the Worker's *Settings ->
  Builds* in the Cloudflare dashboard for logs. The usual causes
  are a typecheck error or `npm test` failing to gather candidates
  (a public source API rate-limiting the build runner); re-run the
  build or push a fix.
- **Local cron test gathers 0 candidates:** some networks/proxies
  break workerd's outbound TLS in local dev. `npm test` gathers
  through Node instead and is the reliable local check.
