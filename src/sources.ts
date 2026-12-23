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

const githubSource: CandidateSource = {
  name: "github",
  async gather(now) {
    const since = new Date(now.getTime() - 7 * 864e5).toISOString().slice(0, 10);
    const out: Candidate[] = [];
    for (const topic of ["ai-agents", "mcp", "llm"]) {
      const q = encodeURIComponent(`topic:${topic} created:>=${since} stars:>30`);
      const data = await getJson(
        `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=8`,
      );
      for (const r of asArray(asRecord(data).items)) out.push({
        title: str(r.full_name), url: str(r.html_url), source: "github.com",
        signal: `${num(r.stargazers_count)} stars, created ${str(r.created_at).slice(0, 10)}${r.language ? ", " + str(r.language) : ""}`,
        description: str(r.description),
      });
    }
    return out;
  },
};

const hackerNewsSource: CandidateSource = {
  name: "hacker-news",
  async gather(now) {
    const dayAgo = Math.floor(now.getTime() / 1000) - 36 * 3600;
    const data = await getJson(
      `https://hn.algolia.com/api/v1/search_by_date?query=AI&tags=story&numericFilters=created_at_i>${dayAgo},points>25&hitsPerPage=15`,
    );
    return asArray(asRecord(data).hits).filter((h) => h.url).map((h) => ({
      title: str(h.title), url: str(h.url), source: "news.ycombinator.com",
      signal: `${num(h.points)} points, ${num(h.num_comments)} comments on Hacker News`,
      description: "",
    }));
  },
};

const huggingFaceSource: CandidateSource = {
  name: "hugging-face",
  async gather() {
    const data = await getJson("https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=12");
    return asArray(data).map((m) => ({
      title: str(m.id), url: "https://huggingface.co/" + str(m.id), source: "huggingface.co",
      signal: `trending on Hugging Face${m.pipeline_tag ? ", " + str(m.pipeline_tag) : ""}, ${num(m.likes)} likes, ${num(m.downloads)} downloads`,
      description: "",
    }));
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
    }));
  },
};

export const productionSources: CandidateSource[] = [
  githubSource, hackerNewsSource, huggingFaceSource, devSource,
];
