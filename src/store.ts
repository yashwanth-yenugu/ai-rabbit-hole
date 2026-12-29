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
import type { ArchiveEntry, Drop, DropStore, DropSummary, Env, RefreshStatus } from "./types";

const INDEX_KEY = "drops:index";
const SEARCH_KEY = "search:index";
const RUNS_KEY = "status:runs";
// Four attempts a day: 30 records is just over a week of mornings —
// enough to see a failure and its recovery, small enough to stay
// one cheap KV value.
export const RUN_HISTORY_CAP = 30;
const DATED_KEY = /^drop:(\d{4}-\d{2}-\d{2})$/;

// A stored drop is only served when it plainly is one: a date and a
// non-empty finds list. `isoDate` is pinned to the key it was read
// from, so a permalink always names the day it serves.
function parseDrop(raw: string | null, isoDate?: string): Drop | null {
  if (!raw) return null;
  try {
    const drop = JSON.parse(raw);
    if (!drop || !Array.isArray(drop.finds) || !drop.finds.length) return null;
    const iso = isoDate ?? drop.isoDate;
    if (typeof iso !== "string" || !isValidIsoDate(iso)) return null;
    return {
      ...drop,
      isoDate: iso,
      date: typeof drop.date === "string" && drop.date ? drop.date : displayDate(iso),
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
    const entries = rows.filter((r): r is ArchiveEntry =>
      r && isValidIsoDate(r.isoDate) && typeof r.date === "string" &&
      r.find && typeof r.find.title === "string" && r.find.title &&
      typeof r.find.url === "string" && r.find.url &&
      typeof r.find.category === "string" && r.find.category &&
      typeof r.find.source === "string" && r.find.source &&
      typeof r.find.hook === "string" && typeof r.find.why === "string" &&
      typeof r.find.tryThis === "string");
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

  async function archive(): Promise<DropSummary[]> {
    if (!kv) return [];
    const [dated, cached, newest] = await Promise.all([
      datedIsoDates().catch(() => null),
      kv.get(INDEX_KEY).then(parseIndex).catch(() => null),
      latest().catch(() => null),
    ]);
    // The cached index is trusted only while it names exactly the
    // days KV holds (dated keys plus a latest-only restore); any
    // drift — first run, a manual restore, a corrupt cache —
    // rebuilds it from the drops and re-caches it.
    if (dated && cached) {
      const expected = new Set(dated);
      if (newest) expected.add(newest.isoDate);
      if (cached.length === expected.size &&
          cached.every((s) => expected.has(s.isoDate))) {
        return cached;
      }
    }
    if (!dated) return cached ?? (newest ? [summaryOf(newest)] : []);
    const summaries = await buildArchive(dated, newest);
    await writeIndex(summaries);
    return summaries;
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

    // Archive search source: the cached flattened index, trusted
    // only while it names exactly the archive's days (same
    // reconciliation as drops:index). A mismatch — first search
    // after Day 8, a manual restore, a corrupt cache — rebuilds
    // it from the drops themselves and re-caches it. Publish
    // maintains a warm cache in place, so rebuilds stay rare.
    async searchIndex() {
      if (!kv) return [];
      const [summaries, cached] = await Promise.all([
        archive(),
        kv.get(SEARCH_KEY).then(parseSearchIndex).catch(() => null),
      ]);
      if (!summaries.length) return [];
      if (cached) {
        const days = new Set(cached.map((e) => e.isoDate));
        if (days.size === summaries.length &&
            summaries.every((s) => days.has(s.isoDate))) {
          return cached;
        }
      }
      const drops = await Promise.all(
        summaries.map((s) => byDate(s.isoDate).catch(() => null)),
      );
      const entries = drops
        .filter((d): d is Drop => d !== null)
        .flatMap(entriesOf);
      try {
        await kv.put(SEARCH_KEY, JSON.stringify(entries));
      } catch { /* cache only: search rebuilds from drops */ }
      return entries;
    },

    async recentUrls(todayIso, days) {
      const urls = new Set<string>();
      const base = new Date(todayIso + "T12:00:00Z").getTime();
      const keys = Array.from({ length: days }, (_, i) =>
        "drop:" + new Date(base - (i + 1) * 864e5).toISOString().slice(0, 10));
      const raws = await Promise.all(keys.map((k) => kv.get(k).catch(() => null)));
      for (const raw of raws) {
        if (!raw) continue;
        try {
          const drop = JSON.parse(raw);
          for (const f of drop.finds || []) if (f.url) urls.add(f.url);
        } catch { /* corrupt archive entry: ignore, dedupe is best-effort */ }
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

export async function currentDrop(env: Env): Promise<Drop> {
  try {
    const drop = await kvStore(env.RABBIT_HOLE).latest();
    if (drop) return drop;
  } catch (err) { console.log("kv read failed", String(err)); }
  return { isoDate: "2026-12-22", date: SEED_DATE, finds: SEED_FINDS, seed: true };
}
