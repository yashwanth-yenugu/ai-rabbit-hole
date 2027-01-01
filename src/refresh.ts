// The refresh module: autonomous daily curation policy, deep behind a
// small interface. createRefresher(deps) is the test surface — sources,
// curator, store and clock are adapter seams (see types.ts). Production
// wiring is refresh(env); tests wire fakes and exercise failure paths
// without network. Gathering policy (dedupe, caps, partial failure),
// idempotency and status recording live here and nowhere else.
import { workersAiCurator } from "./curator";
import {
  ALLOCATION_GUARD_MS, allocationDay, allocationExhaustedRecently, isAllocationError,
} from "./budget";
import { displayDate, istToday } from "./dates";
import { productionSources } from "./sources";
import { kvStore } from "./store";
import type {
  ArchiveEntry, Candidate, CandidateSource, Curator, DropStore, Env,
  Find, RefreshStatus,
} from "./types";

export interface RefreshDeps {
  sources: CandidateSource[];
  curator: Curator | null; // null when the AI binding is absent
  store: DropStore;
  clock?: () => Date;
  // How this run was triggered, recorded in the run metadata.
  trigger?: "scheduled" | "manual";
  cron?: string;
}

// --- Candidate selection policy (Day 2: dedupe + source diversity) ---
// Root cause of the 24 Dec all-GitHub repeat drop: candidates were
// taken first-come, so GitHub (gathered first, ~24 repos) filled the
// 30 prompt slots and HN/DEV/HF were truncated away; nothing excluded
// yesterday's URLs, and the 7-day GitHub window re-offered them.

export const normalizeUrl = (url: string): string =>
  url.trim().toLowerCase().replace(/\/+$/, "").replace(/^https?:\/\/(www\.)?/, "");

const STOP = new Set(["the", "a", "an", "for", "and", "with", "your", "you", "ai", "kit", "upgrade", "companion", "plus", "pro", "v2", "v3"]);
const titleTokens = (title: string): Set<string> =>
  new Set(title.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t)));

// Near-duplicate: same GitHub owner with overlapping repo stem
// (main repo vs its companion/upgrade kit), or heavily overlapping
// titles from any sources.
export function isNearDuplicate(a: Candidate, b: Candidate): boolean {
  if (normalizeUrl(a.url) === normalizeUrl(b.url)) return true;
  const gh = (c: Candidate) => c.source === "github.com" ? c.title.split("/") : null;
  const [ga, gb] = [gh(a), gh(b)];
  if (ga && gb && ga[0].toLowerCase() === gb[0].toLowerCase()) {
    const stem = (s: string) => s.toLowerCase().replace(/-(kit|upgrade|companion|plus|pro|v\d+)$/, "");
    if (stem(ga[1] || "") === stem(gb[1] || "")) return true;
    const ta = titleTokens(ga[1] || ""), tb = titleTokens(gb[1] || "");
    if ([...ta].some((t) => tb.has(t))) return true;
  }
  if (a.source === "huggingface.co" && b.source === "huggingface.co")
    return a.title.toLowerCase() === b.title.toLowerCase();
  const ta = titleTokens(a.title), tb = titleTokens(b.title);
  if (!ta.size || !tb.size) return false;
  const shared = [...ta].filter((t) => tb.has(t)).length;
  return shared / Math.min(ta.size, tb.size) >= 0.75 && shared >= 2;
}

// Per-source caps for the candidates shown to the curator, so no
// source can crowd the others out of the prompt. Leftover slots fill
// round-robin from whatever remains. Quality-max pool (28 Dec
// 2026): 48 candidates under QUALITY_PROMPT_CAPS by default; the
// lean caps remain for previews/tests that ask for them.
export const PROMPT_CAPS: Record<string, number> = {
  "github.com": 14, "news.ycombinator.com": 7, "dev.to": 6, "huggingface.co": 6,
};
// Quality-max pool (28 Dec 2026): more candidates per source so the
// curator chooses from a deeper bench; shares stay proportional.
export const QUALITY_PROMPT_CAPS: Record<string, number> = {
  "github.com": 20, "news.ycombinator.com": 12, "dev.to": 10, "huggingface.co": 8,
};
export const CANDIDATE_LIMIT = 48;

export function selectCandidates(
  all: Candidate[], excludeUrls: Set<string>, limit = CANDIDATE_LIMIT,
  caps: Record<string, number> = QUALITY_PROMPT_CAPS,
): Candidate[] {
  const excluded = new Set([...excludeUrls].map(normalizeUrl));
  const kept: Candidate[] = [];
  for (const c of all) {
    if (!c.title || !c.url) continue;
    if (excluded.has(normalizeUrl(c.url))) continue; // cross-day dedupe
    if (kept.some((k) => isNearDuplicate(k, c))) continue; // clustering
    kept.push(c);
  }
  const bySource = new Map<string, Candidate[]>();
  for (const c of kept) {
    const list = bySource.get(c.source) || [];
    list.push(c); bySource.set(c.source, list);
  }
  const selected: Candidate[] = [];
  const take = (c: Candidate) => { if (selected.length < limit) selected.push(c); };
  // Round-robin across sources (interleaved, so even a lazy curator
  // picking top-down gets a mix), respecting per-source caps first.
  let progressed = true;
  const idx = new Map<string, number>();
  while (progressed && selected.length < limit) {
    progressed = false;
    for (const [source, list] of bySource) {
      const i = idx.get(source) || 0;
      if (i >= list.length || i >= (caps[source] ?? limit)) continue;
      idx.set(source, i + 1); take(list[i]); progressed = true;
      if (selected.length >= limit) break;
    }
  }
  // Thin day: fill remaining slots past the caps rather than starve.
  if (selected.length < Math.min(12, kept.length)) {
    for (const c of kept) if (!selected.includes(c)) take(c);
  }
  return selected;
}

// Cross-day dedupe windows (widened 1 Jan 2027: the 7-day window
// let Bndrwe/bob repeat as Start-here on 23/24 Dec and again 1 Jan,
// and skyphone/artex-arsenal-kit repeated the same span). A find
// never repeats within 30 days; a Start-here pick never repeats
// within 90 days — it may reappear as an ordinary find after 30,
// but the featured slot is demoted deterministically below. The
// candidate pool (~86 gathered, 48 selected) is mostly fresh
// (GitHub 14-day window, HN 48h), so 30 days does not starve it;
// if a thin morning still cannot field 12 candidates, exclusion
// relaxes oldest-first rather than failing the drop.
export const DEDUPE_DAYS = 30;
export const FEATURED_DEDUPE_DAYS = 90;
const MIN_CANDIDATES = 12;

export interface PublishHistory {
  // Normalised URL -> most recent IST date it was published,
  // within DEDUPE_DAYS before today.
  recent: Map<string, string>;
  // Normalised URLs featured (Start-here) within
  // FEATURED_DEDUPE_DAYS before today.
  featured: Set<string>;
}

const ageDays = (todayIso: string, isoDate: string): number =>
  Math.round((Date.parse(todayIso + "T12:00:00Z") -
    Date.parse(isoDate + "T12:00:00Z")) / 864e5);

export function historyFromEntries(
  entries: ArchiveEntry[], todayIso: string,
): PublishHistory {
  const recent = new Map<string, string>();
  const featured = new Set<string>();
  for (const e of entries) {
    const age = ageDays(todayIso, e.isoDate);
    if (age <= 0) continue; // today/future never excludes itself
    const url = normalizeUrl(e.find.url);
    if (age <= DEDUPE_DAYS) {
      const prev = recent.get(url);
      if (!prev || e.isoDate > prev) recent.set(url, e.isoDate);
    }
    if (e.find.featured && age <= FEATURED_DEDUPE_DAYS) featured.add(url);
  }
  return { recent, featured };
}

// Selection with graceful relaxation: full 30-day exclusion first;
// only if that leaves fewer than MIN_CANDIDATES does the window
// shrink (oldest repeats readmitted first), so a thin pool degrades
// to fresher repeats instead of no drop.
export function selectWithRelaxation(
  all: Candidate[], history: PublishHistory, todayIso: string,
): Candidate[] {
  let best: Candidate[] = [];
  for (const window of [DEDUPE_DAYS, 21, 14, 7, 0]) {
    const exclude = new Set<string>();
    for (const [url, isoDate] of history.recent)
      if (ageDays(todayIso, isoDate) <= window) exclude.add(url);
    const selected = selectCandidates(all, exclude);
    if (selected.length > best.length) best = selected;
    if (selected.length >= MIN_CANDIDATES) return selected;
  }
  return best;
}

// Featured-repeat guard: if the curator's pick was Start-here
// within FEATURED_DEDUPE_DAYS, the strongest non-repeat find takes
// the slot; the repeat stays as an ordinary find. Only when every
// find is a repeat pick does the original order stand.
export function demoteRepeatFeatured(
  finds: Find[], featured: Set<string>,
): Find[] {
  if (!finds.length || !featured.has(normalizeUrl(finds[0].url)))
    return finds;
  const i = finds.findIndex((f) => !featured.has(normalizeUrl(f.url)));
  if (i <= 0) return finds;
  const out = [finds[i], ...finds.slice(0, i), ...finds.slice(i + 1)];
  out.forEach((f, j) => { f.featured = j === 0; });
  return out;
}

interface GatherResult {
  candidates: Candidate[];
  gathered: number; // before dedupe/selection caps
  sourcesFailed: number;
  sourceErrors: string[]; // raw detail for status.error, never rendered
}

async function gatherCandidates(
  sources: CandidateSource[], now: Date, history: PublishHistory,
  todayIso: string,
): Promise<GatherResult> {
  const settled = await Promise.allSettled(sources.map((s) => s.gather(now)));
  const all: Candidate[] = [];
  const sourceErrors: string[] = [];
  for (const r of settled) {
    if (r.status !== "fulfilled") {
      sourceErrors.push(String((r.reason as Error)?.message || r.reason).slice(0, 120));
      continue;
    }
    all.push(...r.value);
  }
  const candidates = selectWithRelaxation(all, history, todayIso);
  // No throw here: the caller records the counts in the run record
  // first, then fails the run — a gather failure still shows how
  // far it got on /status.
  return {
    gathered: all.length,
    sourcesFailed: sourceErrors.length,
    sourceErrors,
    candidates: candidates.map((c) => ({
      ...c,
      signal: c.signal.slice(0, 90),
      description: c.description.slice(0, 220),
    })),
  };
}

export function createRefresher(deps: RefreshDeps): () => Promise<RefreshStatus> {
  const clock = deps.clock ?? (() => new Date());
  return async function runRefresh(): Promise<RefreshStatus> {
    const now = clock();
    const today = istToday(now);
    // Structured run record (Day 6): every attempt — publish, skip,
    // failure — records when it ran, what stage it reached and what
    // stayed serving, so /status never has to infer a skip from a
    // stale timestamp.
    const status: RefreshStatus = {
      at: now.toISOString(), date: today, result: "error",
      runId: crypto.randomUUID(),
      startedAt: now.toISOString(),
      trigger: deps.trigger ?? "manual",
      ...(deps.cron ? { cron: deps.cron } : {}),
      stage: "check",
    };
    try {
      const latest = await deps.store.latest();
      if (latest) {
        status.serving = { isoDate: latest.isoDate, finds: latest.finds.length };
      }
      // 4006 guard: if the free allocation was exhausted within the
      // last 3 hours, skip without gathering or AI calls. The window
      // is rolling (~24h), so a later retry the same day can succeed
      // once the old burn ages out; preserve the original exhaustion
      // timestamp so skipped retries don't re-arm the guard.
      const last = await deps.store.lastStatus().catch(() => null);
      if (latest && latest.isoDate === today) {
        status.result = "already-published";
      } else if (allocationExhaustedRecently(last, now)) {
        status.result = "allocation-exhausted";
        status.skipped = true;
        status.allocationDate = last?.allocationDate || allocationDay(now);
        if (last?.at) {
          status.at = last.at;
          status.guardExpiresAt =
            new Date(Date.parse(last.at) + ALLOCATION_GUARD_MS).toISOString();
        }
        status.error = last?.error ||
          "daily free Workers AI allocation exhausted; retrying later";
      } else if (!deps.curator) {
        status.result = "awaiting-ai-binding";
      } else {
        status.stage = "gather";
        const history = historyFromEntries(
          await deps.store.searchIndex().catch(() => []), today);
        const gathered = await gatherCandidates(deps.sources, now, history, today);
        status.candidatesGathered = gathered.gathered;
        status.candidatesSelected = gathered.candidates.length;
        status.sourcesFailed = gathered.sourcesFailed;
        if (gathered.candidates.length < MIN_CANDIDATES) {
          throw new Error("only " + gathered.candidates.length + " candidates" +
            (gathered.sourceErrors.length
              ? "; source errors: " + gathered.sourceErrors.join(" | ")
              : " gathered"));
        }
        status.stage = "curate";
        const curated =
          await deps.curator.curate(gathered.candidates, today);
        const { model, review, failover, usage } = curated;
        const finds = demoteRepeatFeatured(curated.finds, history.featured);
        if (failover) status.failover = failover;
        if (usage) {
          status.estNeurons = usage.totalEstNeurons;
          status.aiCalls = usage.calls.length;
        }
        status.stage = "publish";
        await deps.store.publish({
          isoDate: today, date: displayDate(today), finds, model,
          generatedAt: clock().toISOString(),
        });
        status.result = "published";
        status.finds = finds.length;
        status.pick = finds[0].title;
        status.model = model;
        status.serving = { isoDate: today, finds: finds.length };
        if (review) status.review = review;
      }
    } catch (err) {
      status.error = String((err as Error)?.message || err).slice(0, 300);
      if (isAllocationError(err)) {
        status.result = "allocation-exhausted";
        status.allocationDate = allocationDay(now);
        status.guardExpiresAt =
          new Date(now.getTime() + ALLOCATION_GUARD_MS).toISOString();
      } else {
        status.result = "error";
      }
    }
    const finished = clock();
    status.finishedAt = finished.toISOString();
    status.durationMs = Math.max(0, finished.getTime() - now.getTime());
    await deps.store.recordStatus(status);
    console.log("rabbit-hole refresh", JSON.stringify(status));
    return status;
  };
}

// Production wiring: real adapters behind the same interface.
export function refresh(env: Env, cron?: string): Promise<RefreshStatus> {
  return createRefresher({
    sources: productionSources,
    curator: env.AI ? workersAiCurator(env.AI) : null,
    store: kvStore(env.RABBIT_HOLE),
    trigger: "scheduled",
    ...(cron ? { cron } : {}),
  })();
}
