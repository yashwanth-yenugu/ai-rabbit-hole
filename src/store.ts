// DropStore adapter: KV behind the DropStore interface. Key naming
// lives here only; callers ask for the latest drop, one day's drop,
// the archive index, or last status.
//
// Keys: drop:latest (newest drop), drop:YYYY-MM-DD (that day's drop,
// written on every publish since launch, so the archive backfills
// itself), drops:index (cached archive summaries), search:index
// (flattened finds for archive search, Day 8), status:last-run
// (latest run, allocation-guard input), status:runs (recent run
// history for /status, newest first, capped).
import { SEED_DATE, SEED_FINDS } from "./seed";
import { displayDate, isValidIsoDate } from "./dates";
import { allocationExhaustedRecently } from "./budget";
import { CATEGORIES } from "./policy";
import type {
  ArchiveEntry, Category, Drop, DropStore, DropSummary, Env, Find,
  FindMeta, RefreshStatus, Trial, TrialStore,
} from "./types";

const INDEX_KEY = "drops:index";
const SEARCH_KEY = "search:index";
const RUNS_KEY = "status:runs";
// Four attempts a day: 30 records is just over a week of mornings —
// enough to see a failure and its recovery, small enough to stay
// one cheap KV value.
export const RUN_HISTORY_CAP = 30;
const DATED_KEY = /^drop:(\d{4}-\d{2}-\d{2})$/;

// KV trust seam (candidate 2): a stored find is validated field
// by field ONCE here, so every consumer (pages, feed, search)
// receives a plainly-typed Find and never re-sanitises. Invalid
// finds are dropped; a drop with none left is absent.
const CATEGORY_SET = new Set<string>(CATEGORIES);
const strField = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.slice(0, max) : null;

export function parseFind(raw: unknown): Find | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  const title = strField(f.title, 300);
  const hook = typeof f.hook === "string" ? f.hook.slice(0, 600) : null;
  const why = typeof f.why === "string" ? f.why.slice(0, 900) : null;
  const tryThis = typeof f.tryThis === "string" ? f.tryThis.slice(0, 600) : null;
  const source = strField(f.source, 120);
  const url = strField(f.url, 600);
  if (!title || hook === null || why === null || tryThis === null ||
      !source || !url || !CATEGORY_SET.has(String(f.category))) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  } catch { return null; }
  const metaRaw = (f.meta && typeof f.meta === "object" ? f.meta : {}) as Record<string, unknown>;
  const meta: FindMeta = {};
  for (const k of ["stars", "likes", "downloads", "points", "comments", "reactions"] as const) {
    const v = metaRaw[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) meta[k] = Math.round(v);
  }
  for (const k of ["language", "license", "task"] as const) {
    const v = strField(metaRaw[k], 60);
    if (v) meta[k] = v;
  }
  const install = strField(f.install, 300);
  return {
    category: f.category as Category,
    ...(f.featured === true ? { featured: true } : {}),
    title, hook, why, tryThis, source, url,
    ...(Object.keys(meta).length ? { meta } : {}),
    ...(install ? { install } : {}),
  };
}

// A stored drop is only served when it plainly is one: a date and
// at least one valid find. `isoDate` is pinned to the key it was
// read from, so a permalink always names the day it serves.
function parseDrop(raw: string | null, isoDate?: string): Drop | null {
  if (!raw) return null;
  try {
    const drop = JSON.parse(raw);
    if (!drop || !Array.isArray(drop.finds)) return null;
    const finds = drop.finds.map(parseFind).filter((f: Find | null): f is Find => f !== null);
    if (!finds.length) return null;
    const iso = isoDate ?? drop.isoDate;
    if (typeof iso !== "string" || !isValidIsoDate(iso)) return null;
    return {
      isoDate: iso,
      date: typeof drop.date === "string" && drop.date ? drop.date : displayDate(iso),
      finds,
      ...(typeof drop.model === "string" ? { model: drop.model.slice(0, 120) } : {}),
      ...(typeof drop.generatedAt === "string" && !Number.isNaN(Date.parse(drop.generatedAt))
        ? { generatedAt: drop.generatedAt } : {}),
      ...(drop.seed === true ? { seed: true } : {}),
    };
  } catch {
    return null; // corrupt entry: treated as absent, never served
  }
}

function summaryOf(drop: Drop): DropSummary {
  const featured = drop.finds.find((f) => f.featured)?.title ?? drop.finds[0]?.title;
  return {
    isoDate: drop.isoDate,
    date: drop.date,
    finds: drop.finds.length,
    ...(featured ? { featured } : {}),
  };
}

const byNewest = (a: DropSummary, b: DropSummary) => b.isoDate.localeCompare(a.isoDate);

// A stored run record is only served when it plainly is one: the
// guard and /status both read these, so KV content is validated
// field by field rather than trusted (same rule as drops).
const RESULTS = new Set([
  "published", "already-published", "allocation-exhausted",
  "awaiting-ai-binding", "error",
]);
const STAGES = new Set(["check", "gather", "curate", "publish"]);
const isTime = (v: unknown): v is string =>
  typeof v === "string" && !Number.isNaN(Date.parse(v));
const isCount = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

export function parseRun(raw: unknown): RefreshStatus | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isTime(r.at) || !isValidIsoDate(String(r.date)) ||
      typeof r.result !== "string" || !RESULTS.has(r.result)) return null;
  const run: RefreshStatus = {
    at: r.at, date: r.date as string,
    result: r.result as RefreshStatus["result"],
  };
  const str = (
    key: "runId" | "cron" | "pick" | "model" | "review" | "error" | "allocationDate",
    max: number,
  ) => {
    if (typeof r[key] === "string" && r[key]) run[key] = r[key].slice(0, max);
  };
  const num = (
    key: "durationMs" | "candidatesGathered" | "candidatesSelected" |
      "sourcesFailed" | "aiCalls" | "finds" | "estNeurons",
  ) => {
    if (isCount(r[key])) run[key] = r[key];
  };
  const time = (key: "startedAt" | "finishedAt" | "guardExpiresAt") => {
    if (isTime(r[key])) run[key] = r[key];
  };
  str("runId", 64); str("cron", 40); str("pick", 200); str("model", 120);
  str("review", 300); str("error", 300); str("allocationDate", 10);
  time("startedAt"); time("finishedAt"); time("guardExpiresAt");
  num("durationMs"); num("candidatesGathered"); num("candidatesSelected");
  num("sourcesFailed"); num("aiCalls"); num("finds"); num("estNeurons");
  if (r.trigger === "scheduled" || r.trigger === "manual") run.trigger = r.trigger;
  if (typeof r.stage === "string" && STAGES.has(r.stage)) {
    run.stage = r.stage as RefreshStatus["stage"];
  }
  if (r.skipped === true) run.skipped = true;
  const serving = r.serving as Record<string, unknown> | undefined;
  if (serving && isValidIsoDate(String(serving.isoDate)) && isCount(serving.finds)) {
    run.serving = { isoDate: serving.isoDate as string, finds: serving.finds };
  }
  return run;
}

function parseRuns(raw: string | null): RefreshStatus[] {
  if (!raw) return [];
  try {
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) return [];
    return rows.map(parseRun).filter((r): r is RefreshStatus => r !== null)
      .slice(0, RUN_HISTORY_CAP);
  } catch {
    return []; // corrupt history: rebuilt from the next recorded run
  }
}

function parseIndex(raw: string | null): DropSummary[] | null {
  if (!raw) return null;
  try {
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) return null;
    const summaries = rows.filter((r): r is DropSummary =>
      r && isValidIsoDate(r.isoDate) && typeof r.date === "string" &&
      Number.isInteger(r.finds) && r.finds > 0 &&
      (r.featured === undefined || typeof r.featured === "string"));
    return summaries.sort(byNewest);
  } catch {
    return null;
  }
}


// Search index (Day 8): every published find flattened with its
// drop date, cached as one KV value so archive search stays one
// read however many mornings accumulate. Validated entry by entry
// like everything else read from KV; a malformed index is rebuilt
// from the drops, never served.
function entriesOf(drop: Drop): ArchiveEntry[] {
  return drop.finds.map((find) => ({ isoDate: drop.isoDate, date: drop.date, find }));
}

function parseSearchIndex(raw: string | null): ArchiveEntry[] | null {
  if (!raw) return null;
  try {
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) return null;
    const entries: ArchiveEntry[] = [];
    for (const r of rows) {
      if (!r || !isValidIsoDate(r.isoDate) || typeof r.date !== "string") continue;
      const find = parseFind(r.find);
      if (find) entries.push({ isoDate: r.isoDate, date: r.date, find });
    }
    return entries.sort((a, b) => b.isoDate.localeCompare(a.isoDate));
  } catch {
    return null;
  }
}

export function kvStore(kv: Env["RABBIT_HOLE"]): DropStore {
  async function latest(): Promise<Drop | null> {
    if (!kv) return null;
    return parseDrop(await kv.get("drop:latest", { cacheTtl: 60 }));
  }

  async function lastStatus(): Promise<RefreshStatus | null> {
    const raw = kv && (await kv.get("status:last-run"));
    if (!raw) return null;
    try { return parseRun(JSON.parse(raw)); } catch { return null; }
  }

  // Every dated drop key in KV, following list pagination.
  async function datedIsoDates(): Promise<string[]> {
    const dates: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await kv.list({ prefix: "drop:", cursor });
      for (const key of page.keys) {
        const m = DATED_KEY.exec(key.name);
        if (m && isValidIsoDate(m[1])) dates.push(m[1]);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return dates;
  }

  // Rebuild summaries from the drops themselves. The latest drop is
  // included even if its dated key is missing (e.g. a manual KV
  // restore of drop:latest), so its permalink still resolves.
  async function buildArchive(dated: string[], latestDrop: Drop | null): Promise<DropSummary[]> {
    const raws = await Promise.all(
      dated.map((iso) => kv.get("drop:" + iso).catch(() => null)),
    );
    const summaries = raws
      .map((raw, i) => parseDrop(raw, dated[i]))
      .filter((d): d is Drop => d !== null)
      .map(summaryOf);
    if (latestDrop && !summaries.some((s) => s.isoDate === latestDrop.isoDate)) {
      summaries.push(summaryOf(latestDrop));
    }
    return summaries.sort(byNewest);
  }

  async function writeIndex(summaries: DropSummary[]): Promise<void> {
    try {
      await kv.put(INDEX_KEY, JSON.stringify(summaries));
    } catch { /* cache only: the archive rebuilds from drops */ }
  }

  async function byDate(isoDate: string): Promise<Drop | null> {
    if (!kv || !isValidIsoDate(isoDate)) return null;
    const dated = parseDrop(await kv.get("drop:" + isoDate, { cacheTtl: 3600 }), isoDate);
    if (dated) return dated;
    const newest = await latest();
    return newest && newest.isoDate === isoDate ? newest : null;
  }

  // ONE reconciled-cache mechanism for both derived indexes
  // (candidate 2): a cached derivation is trusted only while it
  // names exactly the expected day set; any drift rebuilds from
  // the drops and re-caches. Archive summaries and search entries
  // differ only in their derivation.
  async function reconciled<T>(
    key: string,
    parse: (raw: string | null) => T[] | null,
    daysOf: (rows: T[]) => Set<string>,
    expected: Set<string> | null,
    rebuild: () => Promise<T[]>,
  ): Promise<T[] | null> {
    const cached = await kv.get(key).then(parse).catch(() => null);
    if (cached && expected) {
      const days = daysOf(cached);
      if (days.size === expected.size && [...expected].every((d) => days.has(d))) {
        return cached;
      }
    }
    if (!expected) return cached;
    const rows = await rebuild();
    try { await kv.put(key, JSON.stringify(rows)); }
    catch { /* cache only: rebuilds from drops */ }
    return rows;
  }

  async function archive(): Promise<DropSummary[]> {
    if (!kv) return [];
    const [dated, newest] = await Promise.all([
      datedIsoDates().catch(() => null),
      latest().catch(() => null),
    ]);
    const expected = dated ? new Set(dated) : null;
    if (expected && newest) expected.add(newest.isoDate);
    const rows = await reconciled(
      INDEX_KEY, parseIndex,
      (r) => new Set(r.map((x) => x.isoDate)), expected,
      () => buildArchive(dated ?? [], newest),
    );
    return rows ?? (newest ? [summaryOf(newest)] : []);
  }

  // Archive + search in one pass: summaries reconciled once,
  // then entries reconciled against that same day set.
  async function archiveSearch(): Promise<{ summaries: DropSummary[]; entries: ArchiveEntry[] }> {
    if (!kv) return { summaries: [], entries: [] };
    const summaries = await archive();
    if (!summaries.length) return { summaries, entries: [] };
    const entries = await reconciled(
      SEARCH_KEY, parseSearchIndex,
      (r) => new Set(r.map((x) => x.isoDate)),
      new Set(summaries.map((x) => x.isoDate)),
      async () => {
        const drops = await Promise.all(
          summaries.map((x) => byDate(x.isoDate).catch(() => null)),
        );
        return drops.filter((d): d is Drop => d !== null).flatMap(entriesOf);
      },
    );
    return { summaries, entries: entries ?? [] };
  }

  return {
    latest,
    byDate,
    archive,

    // Feed source (Day 7): full drops for the newest archive days.
    async recent(limit) {
      if (!kv || limit <= 0) return [];
      const summaries = await archive();
      const drops = await Promise.all(
        summaries.slice(0, limit).map((s) => byDate(s.isoDate).catch(() => null)),
      );
      return drops.filter((d): d is Drop => d !== null);
    },

    archiveSearch,

    // Archive search source (delegates to the one-pass form).
    async searchIndex() {
      return (await archiveSearch()).entries;
    },

    async recentUrls(todayIso, days) {
      const urls = new Set<string>();
      const base = new Date(todayIso + "T12:00:00Z").getTime();
      const keys = Array.from({ length: days }, (_, i) =>
        "drop:" + new Date(base - (i + 1) * 864e5).toISOString().slice(0, 10));
      const raws = await Promise.all(keys.map((k) => kv.get(k).catch(() => null)));
      for (const raw of raws) {
        const drop = parseDrop(raw);
        if (drop) for (const f of drop.finds) urls.add(f.url);
      }
      return urls;
    },

    async publish(drop) {
      await kv.put("drop:latest", JSON.stringify(drop));
      await kv.put("drop:" + drop.isoDate, JSON.stringify(drop));
      // Keep the archive index current. With no usable cache yet,
      // build it from every dated drop (this backfills drops
      // published before the archive existed); the just-published
      // summary is merged in explicitly because KV list can lag a
      // fresh put.
      const cached = await kv.get(INDEX_KEY).then(parseIndex).catch(() => null);
      const summaries = cached ?? await buildArchive(
        await datedIsoDates().catch(() => []), drop,
      );
      const merged = summaries.filter((s) => s.isoDate !== drop.isoDate);
      merged.push(summaryOf(drop));
      await writeIndex(merged.sort(byNewest));
      // Keep a warm search index current in place. With no usable
      // cache yet, leave it absent: the first archive search
      // rebuilds it from every dated drop (backfill), and publish
      // maintains it from then on.
      try {
        const search = parseSearchIndex(await kv.get(SEARCH_KEY));
        if (search) {
          const kept = search.filter((e) => e.isoDate !== drop.isoDate);
          kept.push(...entriesOf(drop));
          kept.sort((a, b) => b.isoDate.localeCompare(a.isoDate));
          await kv.put(SEARCH_KEY, JSON.stringify(kept));
        }
      } catch { /* cache only: search reconciles on read */ }
    },

    async recordStatus(status) {
      // Last-run first: it is the allocation guard's input, so it
      // must land even if the history write fails.
      await kv.put("status:last-run", JSON.stringify(status));
      try {
        const previous = parseRuns(await kv.get(RUNS_KEY));
        // Dedupe by runId (falling back to start+result for legacy
        // records) so a retried record never double-lists a run.
        const key = (r: RefreshStatus) =>
          r.runId ?? `${r.startedAt ?? r.at}:${r.result}`;
        const runs = [status, ...previous.filter((r) => key(r) !== key(status))]
          .slice(0, RUN_HISTORY_CAP);
        await kv.put(RUNS_KEY, JSON.stringify(runs));
      } catch (err) {
        // History is display state; losing one append must not fail
        // a run that already published. Logged for Workers Logs.
        console.log("run history write failed", String(err));
      }
    },

    lastStatus,

    async runHistory() {
      if (!kv) return [];
      const runs = parseRuns(await kv.get(RUNS_KEY).catch(() => null));
      if (runs.length) return runs;
      // Pre-Day-6 history was never retained; the single last-run
      // record is all that exists, and /status says so.
      const last = await lastStatus().catch(() => null);
      return last ? [last] : [];
    },
  };
}

// Trial persistence (candidate 3): trial:* keys and the shared
// allocation-guard read live here; trial.ts works through the
// TrialStore seam with an injected clock/fetcher/AI runner.
export function kvTrialStore(kv: Env["RABBIT_HOLE"]): TrialStore {
  return {
    async read() {
      try {
        const raw = kv && (await kv.get("trial:latest", { cacheTtl: 60 }));
        if (!raw) return null;
        const t = JSON.parse(raw) as Trial;
        return t && t.name && t.url ? t : null;
      } catch { return null; }
    },
    async save(trial, istDate) {
      await kv.put("trial:latest", JSON.stringify(trial));
      // Archive key by IST day (candidate 6: was UTC date).
      await kv.put("trial:" + istDate, JSON.stringify(trial));
    },
    async recordStatus(status) {
      await kv.put("trial:status", JSON.stringify(status));
    },
    async allocationGuarded(now) {
      // One guard read for both writers: a 4006 recorded by the
      // daily refresh OR a trial attempt blocks trial AI calls.
      for (const key of ["status:last-run", "trial:status"]) {
        try {
          const raw = await kv.get(key);
          if (raw && allocationExhaustedRecently(JSON.parse(raw), now)) return true;
        } catch { /* unreadable status: fall through to attempt gate */ }
      }
      return false;
    },
    async lastAttempt() {
      const raw = await kv.get("trial:attempt").catch(() => null);
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw);
        return { at: String(parsed.at ?? ""), version: Number(parsed.version ?? 1) };
      } catch {
        return { at: raw, version: 1 }; // legacy plain timestamp
      }
    },
    async recordAttempt(at, version) {
      await kv.put("trial:attempt",
        JSON.stringify({ at: at.toISOString(), version }));
    },
  };
}

export async function currentDrop(env: Env): Promise<Drop> {
  try {
    const drop = await kvStore(env.RABBIT_HOLE).latest();
    if (drop) return drop;
  } catch (err) { console.log("kv read failed", String(err)); }
  return { isoDate: "2026-12-22", date: SEED_DATE, finds: SEED_FINDS, seed: true };
}
