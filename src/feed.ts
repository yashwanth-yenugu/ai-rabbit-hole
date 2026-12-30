// Atom feed (Day 7): one entry per published daily drop, newest
// first, so a feed reader gets one item each morning instead of a
// flood of individual finds. Built only from stored drops — the
// seed fallback is not a published drop and never appears here.
// Every field is escaped for XML; the curator supplies words, and
// a stored find can never break (or inject into) the feed.
import type { Drop, Find } from "./types";
import { istDayStart } from "./dates";

// Twenty mornings is about three weeks of drops: enough for a
// reader catching up, small enough to stay one cheap KV read set.
export const FEED_LIMIT = 20;

const SITE = "https://futurevest.online";
export const FEED_URL = `${SITE}/feed.xml`;

// KV content is not trusted to be well-typed (same rule as the
// store's parsers): only real strings render, anything else is "".
const text = (v: unknown): string => (typeof v === "string" ? v : "");

// XML 1.0 forbids most control characters outright — one in a
// stored title would make the whole feed unparseable — and lone
// surrogates are not valid Unicode. Strip/replace before escaping.
const xml = (v: unknown): string =>
  text(v)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

// Only plain web links reach the feed. Anything else (a javascript:
// URL smuggled into KV, a relative path, junk) renders as text.
function safeUrl(v: unknown): string | null {
  try {
    const url = new URL(text(v));
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

// Entry time: the drop's real generation time when stored. Older
// drops predate that field; for those the IST day itself is all
// that is known, so midnight IST stands for the date — never an
// invented publish time.
function entryTime(drop: Drop): string {
  const generated = text(drop.generatedAt);
  if (generated && !Number.isNaN(Date.parse(generated))) {
    return new Date(generated).toISOString();
  }
  return istDayStart(drop.isoDate);
}

function findHtml(f: Find): string {
  const title = text(f.title);
  const url = safeUrl(f.url);
  const heading = url
    ? `<a href="${xml(url)}">${xml(title)}</a>`
    : xml(title);
  const meta = [text(f.category), text(f.source)].filter(Boolean).join(" · ");
  const parts = [
    `<p><strong>${heading}</strong>${f.featured ? " — start here" : ""}${meta ? ` (${xml(meta)})` : ""}</p>`,
  ];
  if (text(f.hook)) parts.push(`<p>${xml(f.hook)}</p>`);
  if (text(f.why)) parts.push(`<p>${xml(f.why)}</p>`);
  if (text(f.tryThis)) parts.push(`<p>Try it: ${xml(f.tryThis)}</p>`);
  if (text(f.install)) parts.push(`<p><code>${xml(f.install)}</code></p>`);
  return parts.join("");
}

function entry(drop: Drop): string {
  const permalink = `${SITE}/drops/${drop.isoDate}`;
  const finds = drop.finds; // validated at the store seam (candidate 2)
  const featured = finds.find((f) => f.featured) ?? finds[0];
  const categories = [...new Set(finds.map((f) => text(f.category)).filter(Boolean))];
  const summary = [
    `${finds.length} AI ${finds.length === 1 ? "find" : "finds"} for ${text(drop.date) || drop.isoDate}.`,
    featured ? `Start here: ${text(featured.title)}.` : "",
    categories.length ? `Categories: ${categories.join(", ")}.` : "",
  ].filter(Boolean).join(" ");
  const when = entryTime(drop);
  return `  <entry>
    <title>${xml(`AI finds — ${text(drop.date) || drop.isoDate}`)}</title>
    <id>${permalink}</id>
    <link rel="alternate" type="text/html" href="${permalink}"/>
    <published>${when}</published>
    <updated>${when}</updated>
    <summary>${xml(summary)}</summary>
${categories.map((c) => `    <category term="${xml(c)}"/>`).join("\n")}
    <content type="html">${xml(
      `<p>${xml(summary)}</p>` +
      finds.map(findHtml).join("") +
      `<p><a href="${permalink}">Read this drop on Future Vest</a></p>`,
    )}</content>
  </entry>`;
}

export function atomFeed(drops: Drop[], now: Date = new Date()): string {
  const seen = new Set<string>();
  const entries = [...drops]
    .filter((d) => d && !d.seed && typeof d.isoDate === "string" && !seen.has(d.isoDate) && seen.add(d.isoDate))
    .sort((a, b) => b.isoDate.localeCompare(a.isoDate))
    .slice(0, FEED_LIMIT);
  // Feed-level <updated> is the newest entry's time; with no drops
  // yet it is simply now, and the feed is still valid and empty.
  const updated = entries.length ? entryTime(entries[0]) : now.toISOString();
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Future Vest — The AI Rabbit Hole</title>
  <subtitle>A daily drop of AI skills, plugins, dev tools and models from Yashwanth Reddy's personal engineering lab, gathered, curated and published automatically every morning.</subtitle>
  <id>${FEED_URL}</id>
  <link rel="self" type="application/atom+xml" href="${FEED_URL}"/>
  <link rel="alternate" type="text/html" href="${SITE}/"/>
  <updated>${updated}</updated>
  <author><name>Yashwanth Reddy</name><uri>${SITE}/</uri></author>
${entries.map(entry).join("\n")}
</feed>
`;
}

// Weak ETag over the exact bytes served, so a reader polling
// hourly gets a 304 until the next morning's drop lands.
export function feedEtag(body: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) {
    hash ^= body.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `W/"${body.length}-${(hash >>> 0).toString(16)}"`;
}
