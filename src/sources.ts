// Candidate source adapters: one per public source, each behind the
// CandidateSource interface. Gathering policy (dedupe, caps, partial
// failure) lives in refresh.ts, not here.
import type { Candidate, CandidateSource } from "./types";

type JsonRecord = Record<string, unknown>;
const asRecord = (v: unknown): JsonRecord =>
  v && typeof v === "object" ? (v as JsonRecord) : {};
const asArray = (v: unknown): JsonRecord[] =>
  Array.isArray(v) ? v.map(asRecord) : [];
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { "user-agent": "futurevest.online rabbit-hole", accept: "application/json" },
  });
  if (!res.ok) throw new Error(url.split("?")[0] + " -> " + res.status);
  return res.json();
}

// README grounding: intro paragraph + first install/quickstart
// snippet, so the curator's "Try it" line can be concrete instead
// of invented. Best-effort with a short timeout; a failed fetch
// leaves the candidate usable without it.
const INSTALL_LINE = /^\s*(\$\s*)?(npm|pnpm|yarn|bun|npx|pip|pipx|uv|cargo|brew|go install|docker|git clone|curl)\b/;

export function extractReadme(md: string): { readmeIntro?: string; install?: string } {
  const lines = md.split("\n");
  const intro: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (line.trim().startsWith("```")) { inFence = !inFence; continue; }
    if (inFence) continue;
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith("![") || t.startsWith("[![") ||
        t.startsWith("<") || t.startsWith("|") || t.startsWith(">") ||
        /^[-=*_]{3,}$/.test(t)) continue;
    intro.push(t.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, ""));
    if (intro.join(" ").length > 520) break;
  }
  let install: string | undefined;
  const blocks = md.match(/```[^\n]*\n([\s\S]*?)```/g) || [];
  for (const block of blocks) {
    const body = block.replace(/```[^\n]*\n/, "").replace(/```\s*$/, "");
    const cmd = body.split("\n").map((l) => l.trim()).filter((l) => INSTALL_LINE.test(l));
    if (cmd.length) { install = cmd.slice(0, 3).join(" && ").slice(0, 220); break; }
  }
  if (!install) {
    const line = lines.map((l) => l.trim()).find((l) => INSTALL_LINE.test(l));
    if (line) install = line.replace(/^\$\s*/, "").slice(0, 220);
  }
  return {
    ...(intro.length ? { readmeIntro: intro.join(" ").slice(0, 600) } : {}),
    ...(install ? { install } : {}),
  };
}

async function enrich(candidates: Candidate[], readmeUrl: (c: Candidate) => string, limit: number): Promise<Candidate[]> {
  await Promise.allSettled(candidates.slice(0, limit).map(async (c) => {
    const res = await fetch(readmeUrl(c), {
      headers: { "user-agent": "futurevest.online rabbit-hole" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return;
    Object.assign(c, extractReadme((await res.text()).slice(0, 60000)));
  }));
  return candidates;
}

const githubSource: CandidateSource = {
  name: "github",
  async gather(now) {
    const since = new Date(now.getTime() - 14 * 864e5).toISOString().slice(0, 10);
    const out: Candidate[] = [];
    for (const topic of ["ai-agents", "mcp", "llm", "claude-code", "ai-tools"]) {
      const q = encodeURIComponent(`topic:${topic} created:>=${since} stars:>20`);
      const data = await getJson(
        `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=12`,
      );
      for (const r of asArray(asRecord(data).items)) {
        const license = str(asRecord(r.license).spdx_id);
        out.push({
          title: str(r.full_name), url: str(r.html_url), source: "github.com",
          signal: `${num(r.stargazers_count)} stars, created ${str(r.created_at).slice(0, 10)}${r.language ? ", " + str(r.language) : ""}`,
          description: str(r.description),
          meta: {
            stars: num(r.stargazers_count),
            ...(r.language ? { language: str(r.language) } : {}),
            // NOASSERTION means GitHub could not identify the
            // licence; showing it would mislead, so omit it.
            ...(license && license !== "NOASSERTION" ? { license } : {}),
          },
        });
      }
    }
    const seen = new Set<string>();
    const deduped = out.filter((c) => !seen.has(c.url) && seen.add(c.url));
    const spread = deduped.filter((_, i) => i % Math.ceil(deduped.length / 24 || 1) === 0).slice(0, 24);
    await enrich(spread, (c) => `https://raw.githubusercontent.com/${c.title}/HEAD/README.md`, 24);
    return deduped;
  },
};

const hackerNewsSource: CandidateSource = {
  name: "hacker-news",
  async gather(now) {
    const dayAgo = Math.floor(now.getTime() / 1000) - 48 * 3600;
    const data = await getJson(
      `https://hn.algolia.com/api/v1/search_by_date?query=AI&tags=story&numericFilters=created_at_i>${dayAgo},points>15&hitsPerPage=20`,
    );
    return asArray(asRecord(data).hits).filter((h) => h.url).map((h) => ({
      title: str(h.title), url: str(h.url), source: "news.ycombinator.com",
      signal: `${num(h.points)} points, ${num(h.num_comments)} comments on Hacker News`,
      description: "",
      meta: { points: num(h.points), comments: num(h.num_comments) },
    }));
  },
};

const huggingFaceSource: CandidateSource = {
  name: "hugging-face",
  async gather() {
    const data = await getJson("https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=12");
    const models = asArray(data).map((m) => {
      const licenseTag = (Array.isArray(m.tags) ? m.tags : [])
        .find((t): t is string => typeof t === "string" && t.startsWith("license:"));
      return {
        title: str(m.id), url: "https://huggingface.co/" + str(m.id), source: "huggingface.co",
        signal: `trending on Hugging Face${m.pipeline_tag ? ", " + str(m.pipeline_tag) : ""}, ${num(m.likes)} likes, ${num(m.downloads)} downloads`,
        description: "",
        meta: {
          likes: num(m.likes), downloads: num(m.downloads),
          ...(m.pipeline_tag ? { task: str(m.pipeline_tag) } : {}),
          ...(licenseTag ? { license: licenseTag.slice("license:".length) } : {}),
        },
      };
    });
    return enrich(models, (c) => `https://huggingface.co/${c.title}/raw/main/README.md`, 12);
  },
};

const devSource: CandidateSource = {
  name: "dev",
  async gather() {
    const data = await getJson("https://dev.to/api/articles?tag=ai&top=2&per_page=12");
    return asArray(data).map((a) => ({
      title: str(a.title), url: str(a.url), source: "dev.to",
      signal: `${num(a.positive_reactions_count)} reactions on DEV`,
      description: str(a.description),
      meta: { reactions: num(a.positive_reactions_count) },
    }));
  },
};

export const productionSources: CandidateSource[] = [
  githubSource, hackerNewsSource, huggingFaceSource, devSource,
];
