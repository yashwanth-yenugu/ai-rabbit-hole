// Candidate source adapters: one per public source, each behind the
// CandidateSource interface. Gathering policy (dedupe, caps, partial
// failure) lives in refresh.ts, not here.
import type { Candidate, CandidateSource } from "./types";

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: { "user-agent": "futurevest.online rabbit-hole", accept: "application/json" },
  });
  if (!res.ok) throw new Error(url.split("?")[0] + " -> " + res.status);
  return res.json();
}

export const githubSource: CandidateSource = {
  name: "github",
  async gather(now) {
    const since = new Date(now.getTime() - 7 * 864e5).toISOString().slice(0, 10);
    const out: Candidate[] = [];
    for (const topic of ["ai-agents", "mcp", "llm"]) {
      const q = encodeURIComponent(`topic:${topic} created:>=${since} stars:>30`);
      const data = await getJson(
        `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=8`,
      );
      for (const r of data.items || []) out.push({
        title: r.full_name, url: r.html_url, source: "github.com",
        signal: `${r.stargazers_count} stars, created ${r.created_at.slice(0, 10)}${r.language ? ", " + r.language : ""}`,
        description: r.description || "",
      });
    }
    return out;
  },
};

export const hackerNewsSource: CandidateSource = {
  name: "hacker-news",
  async gather(now) {
    const dayAgo = Math.floor(now.getTime() / 1000) - 36 * 3600;
    const data = await getJson(
      `https://hn.algolia.com/api/v1/search_by_date?query=AI&tags=story&numericFilters=created_at_i>${dayAgo},points>25&hitsPerPage=15`,
    );
    return (data.hits || []).filter((h: any) => h.url).map((h: any) => ({
      title: h.title, url: h.url, source: "news.ycombinator.com",
      signal: `${h.points} points, ${h.num_comments} comments on Hacker News`,
      description: "",
    }));
  },
};

export const huggingFaceSource: CandidateSource = {
  name: "hugging-face",
  async gather() {
    const data = await getJson("https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=12");
    return (data || []).map((m: any) => ({
      title: m.id, url: "https://huggingface.co/" + m.id, source: "huggingface.co",
      signal: `trending on Hugging Face${m.pipeline_tag ? ", " + m.pipeline_tag : ""}, ${m.likes || 0} likes, ${m.downloads || 0} downloads`,
      description: "",
    }));
  },
};

export const devSource: CandidateSource = {
  name: "dev",
  async gather() {
    const data = await getJson("https://dev.to/api/articles?tag=ai&top=2&per_page=12");
    return (data || []).map((a: any) => ({
      title: a.title, url: a.url, source: "dev.to",
      signal: `${a.positive_reactions_count} reactions on DEV`,
      description: a.description || "",
    }));
  },
};

export const productionSources: CandidateSource[] = [
  githubSource, hackerNewsSource, huggingFaceSource, devSource,
];
