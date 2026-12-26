// DropStore adapter: KV behind the DropStore interface. Key naming
// lives here only; callers ask for the latest drop, one day's drop,
// the archive index, or last status.
//
// Keys: drop:latest (newest drop), drop:YYYY-MM-DD (that day's drop,
// written on every publish since launch, so the archive backfills
// itself), drops:index (cached archive summaries), status:last-run.
import { SEED_DATE, SEED_FINDS } from "./seed";
import { displayDate, isValidIsoDate } from "./dates";
import type { Drop, DropStore, DropSummary, Env, RefreshStatus } from "./types";

const INDEX_KEY = "drops:index";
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

export function kvStore(kv: Env["RABBIT_HOLE"]): DropStore {
  async function latest(): Promise<Drop | null> {
    if (!kv) return null;
    return parseDrop(await kv.get("drop:latest", { cacheTtl: 60 }));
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

  return {
    latest,

    async byDate(isoDate) {
      if (!kv || !isValidIsoDate(isoDate)) return null;
      const dated = parseDrop(await kv.get("drop:" + isoDate, { cacheTtl: 3600 }), isoDate);
      if (dated) return dated;
      const newest = await latest();
      return newest && newest.isoDate === isoDate ? newest : null;
    },

    async archive() {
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
    },

    async recordStatus(status) {
      await kv.put("status:last-run", JSON.stringify(status));
    },

    async lastStatus() {
      const raw = kv && (await kv.get("status:last-run"));
      return raw ? (JSON.parse(raw) as RefreshStatus) : null;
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
