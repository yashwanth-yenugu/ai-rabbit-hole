// Archive search (Day 8): keyword + category/source filtering over
// every published find. Pure and synchronous — the store hands it
// the flattened archive entries (one KV read, see store.ts) and it
// returns the hits plus the facet lists the search form renders.
// Matching is deliberately plain: every whitespace-separated term
// must appear somewhere in the find's own words (title, hook, why,
// try-it, category, source, drop date). No stemming, no ranking
// magic a visitor cannot predict; newest drop first, and within a
// day the drop's own order (Start-here pick first).
import type { ArchiveEntry } from "./types";

export interface ArchiveQuery {
  q: string;
  category: string;
  source: string;
}

export interface ArchiveSearch {
  // The query as applied: unknown category/source values are
  // dropped to "" (all), so a hand-edited URL can never filter to
  // a facet that does not exist and look like an empty archive.
  query: ArchiveQuery;
  active: boolean;
  total: number;
  hits: ArchiveEntry[];
  categories: { name: string; count: number }[];
  sources: { name: string; count: number }[];
}

// A results page is for choosing, not scrolling forever: cap the
// cards rendered and say how many matched in total.
export const SEARCH_RESULT_CAP = 60;

import { CATEGORIES } from "./policy";
const CATEGORY_ORDER: readonly string[] = CATEGORIES;

function facets(entries: ArchiveEntry[], pick: (e: ArchiveEntry) => string) {
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(pick(e), (counts.get(pick(e)) ?? 0) + 1);
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => {
      const rank = (n: string) => {
        const i = CATEGORY_ORDER.indexOf(n);
        return i === -1 ? CATEGORY_ORDER.length : i;
      };
      return rank(a.name) - rank(b.name) || a.name.localeCompare(b.name);
    });
}

export function searchArchive(entries: ArchiveEntry[], raw: ArchiveQuery): ArchiveSearch {
  const categories = facets(entries, (e) => e.find.category);
  const sources = facets(entries, (e) => e.find.source);
  const query: ArchiveQuery = {
    q: raw.q.trim().slice(0, 80),
    category: categories.some((c) => c.name === raw.category) ? raw.category : "",
    source: sources.some((s) => s.name === raw.source) ? raw.source : "",
  };
  const terms = query.q.toLowerCase().split(/\s+/).filter(Boolean);
  const active = terms.length > 0 || query.category !== "" || query.source !== "";
  const matched = !active ? [] : entries.filter((e) => {
    if (query.category && e.find.category !== query.category) return false;
    if (query.source && e.find.source !== query.source) return false;
    if (!terms.length) return true;
    const haystack = [
      e.find.title, e.find.hook, e.find.why, e.find.tryThis,
      e.find.category, e.find.source, e.date, e.isoDate,
    ].join(" ").toLowerCase();
    return terms.every((t) => haystack.includes(t));
  });
  // Entries arrive newest-first from the store; sort anyway so the
  // order is this module's promise, not the caller's habit. The
  // sort is stable, so within a day the drop's order survives.
  matched.sort((a, b) => b.isoDate.localeCompare(a.isoDate));
  return {
    query,
    active,
    total: matched.length,
    hits: matched.slice(0, SEARCH_RESULT_CAP),
    categories,
    sources,
  };
}
