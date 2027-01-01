// Public read-only JSON API (1 Jan 2027): the same drops the site
// renders, as clean versioned JSON for other tools and agents.
// One serializer feeds /api/latest.json, /api/drops/:date.json and
// the MCP tools (mcp.ts), so every machine surface agrees with the
// page — including the fallback: latest is whatever currentDrop()
// serves, yesterday's drop included, never a blank or invented one.
import type { ArchiveEntry, Drop, Find } from "./types";

export const API_VERSION = 1;

export interface ApiItem {
  title: string;
  url: string;
  source: string;
  category: string;
  featured: boolean;
  summary: string; // the card hook: one line on what it is
  why: string; // why it earned a slot today
  try_it: string;
  install_command: string | null; // exact command, or null — never invented
  metadata: Record<string, string | number>;
}

export interface ApiDrop {
  version: number;
  date: string; // ISO day the drop is for (IST)
  date_label: string;
  count: number;
  start_here: ApiItem | null;
  items: ApiItem[];
}

export function serializeItem(find: Find): ApiItem {
  return {
    title: find.title,
    url: find.url,
    source: find.source,
    category: find.category,
    featured: Boolean(find.featured),
    summary: find.hook,
    why: find.why,
    try_it: find.tryThis,
    install_command: find.install ?? null,
    metadata: { ...(find.meta ?? {}) },
  };
}

export function serializeDrop(drop: Drop): ApiDrop {
  const items = drop.finds.map(serializeItem);
  return {
    version: API_VERSION,
    date: drop.isoDate,
    date_label: drop.date,
    count: items.length,
    start_here: items.find((i) => i.featured) ?? items[0] ?? null,
    items,
  };
}

// One search hit: the item plus the drop it came from, so an agent
// can cite the day and fetch the full drop by date.
export interface ApiSearchHit extends ApiItem {
  drop_date: string;
}

export function serializeHit(entry: ArchiveEntry): ApiSearchHit {
  return { ...serializeItem(entry.find), drop_date: entry.isoDate };
}
