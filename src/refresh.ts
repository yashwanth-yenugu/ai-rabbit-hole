// Autonomous daily curation: gather candidates from public sources,
// curate with Cloudflare Workers AI, validate, store the drop in KV.
// FreeAI was tried first and dropped on 2026-12-23 (timeouts / empty
// content); Workers AI only, two models for resilience.
import { SEED_DATE, SEED_FINDS } from "./seed";
import type { Candidate, Category, Drop, Env, Find, RefreshStatus } from "./types";

const AI_MODELS = [
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/meta/llama-3.1-8b-instruct-fp8",
];
const CATEGORIES: Category[] = ["Skill", "Plugin", "Dev tool", "Model", "Fun"];

function istToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

function displayDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric",
  }).format(new Date(iso + "T12:00:00+05:30"));
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(url, {
    headers: { "user-agent": "futurevest.online rabbit-hole", accept: "application/json", ...headers },
  });
  if (!res.ok) throw new Error(url.split("?")[0] + " -> " + res.status);
  return res.json();
}

export async function gatherCandidates(): Promise<Candidate[]> {
  const since = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const dayAgo = Math.floor(Date.now() / 1000) - 36 * 3600;
  const jobs = [
    (async () => {
      const out: Candidate[] = [];
      for (const topic of ["ai-agents", "mcp", "llm"]) {
        const q = encodeURIComponent(`topic:${topic} created:>=${since} stars:>30`);
        const data = await getJson(`https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=8`);
        for (const r of data.items || []) out.push({
          title: r.full_name, url: r.html_url, source: "github.com",
          signal: `${r.stargazers_count} stars, created ${r.created_at.slice(0, 10)}${r.language ? ", " + r.language : ""}`,
          description: r.description || "",
        });
      }
      return out;
    })(),
    (async () => {
      const data = await getJson(`https://hn.algolia.com/api/v1/search_by_date?query=AI&tags=story&numericFilters=created_at_i>${dayAgo},points>25&hitsPerPage=15`);
      return (data.hits || []).filter((h: any) => h.url).map((h: any) => ({
        title: h.title, url: h.url, source: "news.ycombinator.com",
        signal: `${h.points} points, ${h.num_comments} comments on Hacker News`,
        description: "",
      }));
    })(),
    (async () => {
      const data = await getJson("https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=12");
      return (data || []).map((m: any) => ({
        title: m.id, url: "https://huggingface.co/" + m.id, source: "huggingface.co",
        signal: `trending on Hugging Face${m.pipeline_tag ? ", " + m.pipeline_tag : ""}, ${m.likes || 0} likes, ${m.downloads || 0} downloads`,
        description: "",
      }));
    })(),
    (async () => {
      const data = await getJson("https://dev.to/api/articles?tag=ai&top=2&per_page=12");
      return (data || []).map((a: any) => ({
        title: a.title, url: a.url, source: "dev.to",
        signal: `${a.positive_reactions_count} reactions on DEV`,
        description: a.description || "",
      }));
    })(),
  ];
  const settled = await Promise.allSettled(jobs);
  const seen = new Set();
  const candidates: Candidate[] = [];
  const sourceErrors: string[] = [];
  for (const r of settled) {
    if (r.status !== "fulfilled") {
      sourceErrors.push(String((r.reason as Error)?.message || r.reason).slice(0, 120));
      continue;
    }
    for (const c of r.value) {
      if (!c.title || !c.url || seen.has(c.url)) continue;
      seen.add(c.url);
      candidates.push(c);
    }
  }
  if (candidates.length < 12 && sourceErrors.length) {
    throw new Error("only " + candidates.length + " candidates; source errors: " + sourceErrors.join(" | "));
  }
  return candidates.slice(0, 30).map((c) => ({
    ...c,
    signal: c.signal.slice(0, 90),
    description: c.description.slice(0, 150),
  }));
}

async function curate(env: Env, candidates: Candidate[], isoDate: string): Promise<{ finds: Find[]; model: string }> {
  const prompt = [
    `You curate "The AI Rabbit Hole", a daily page of new, innovative and fun things in AI for a full-stack developer who loves agent skills, plugins, dev tools and models. Today is ${displayDate(isoDate)}.`,
    "From the candidates below, pick the 12 most interesting and varied. Prefer things a developer can actually try. Skip listicles, marketing, duplicates and anything whose appeal you cannot explain from the candidate data alone.",
    "Rules: use ONLY the candidates given, with their exact title and url. Do not invent star counts, dates, features or claims beyond the signal and description provided. Write in a dry editorial voice, no hype words like revolutionary or game-changing.",
    `Return ONLY valid JSON, no markdown fences, in this shape: {"finds":[{"category":"one of ${CATEGORIES.join(", ")}","featured":true,"title":"exact candidate title","hook":"one sentence, what it is","why":"one or two sentences, why it matters, grounded in the signal","tryThis":"one concrete thing to try","source":"candidate source","url":"exact candidate url"}]}`,
    "Exactly 12 finds. The first is the pick of the drop with featured true; the rest featured false.",
    "",
    "Candidates:",
    JSON.stringify(candidates),
  ].join("\n");

  // Workers AI only. FreeAI was tried first and dropped on 2026-12-23:
  // its free routes timed out (524) or burned the output budget reasoning
  // and returned empty content. Two Workers AI models for resilience.
  let parsed: any = null;
  let usedModel: string = AI_MODELS[0];
  const failures: string[] = [];
  for (const aiModel of AI_MODELS) {
    try {
      const out: any = await env.AI.run(aiModel as "@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
        messages: [{ role: "user", content: prompt }],
        max_tokens: 4000,
      });
      // Workers AI may return response as a string or an already-parsed object.
      const resp = typeof out === "string" ? out : out.response;
      if (resp && typeof resp === "object") {
        parsed = resp;
      } else {
        const text = String(resp || "");
        if (!text.trim()) throw new Error("empty content");
        const jsonText = text.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "").trim();
        parsed = JSON.parse(jsonText.slice(jsonText.indexOf("{"), jsonText.lastIndexOf("}") + 1));
      }
      usedModel = aiModel;
      break;
    } catch (err) {
      failures.push(aiModel + ": " + String((err as Error)?.message || err).slice(0, 200));
    }
  }
  if (!parsed) throw new Error("curation failed: " + failures.join(" | "));

  const allowed = new Map(candidates.map((c) => [c.url, c]));
  const finds: Find[] = [];
  for (const f of parsed.finds || []) {
    const cand = allowed.get(f.url);
    if (!cand) continue;
    if (!CATEGORIES.includes(f.category)) continue;
    if (!f.hook || !f.why || !f.tryThis) continue;
    finds.push({
      category: f.category as Category,
      featured: finds.length === 0,
      title: cand.title,
      hook: String(f.hook).slice(0, 240),
      why: String(f.why).slice(0, 420),
      tryThis: String(f.tryThis).slice(0, 240),
      source: cand.source,
      url: cand.url,
    });
    if (finds.length === 12) break;
  }
  if (finds.length < 8) throw new Error("curated only " + finds.length + " valid finds");
  return { finds, model: usedModel };
}

export async function refresh(env: Env): Promise<RefreshStatus> {
  const today = istToday();
  const status: RefreshStatus = { at: new Date().toISOString(), date: today, result: "error" };
  try {
    const latestRaw = await env.RABBIT_HOLE.get("drop:latest");
    const latest = latestRaw ? JSON.parse(latestRaw) : null;
    if (latest && latest.isoDate === today) {
      status.result = "already-published";
    } else if (!env.AI) {
      status.result = "awaiting-ai-binding";
    } else {
      const candidates = await gatherCandidates();
      if (candidates.length < 12) throw new Error("only " + candidates.length + " candidates gathered");
      const { finds, model } = await curate(env, candidates, today);
      const drop = { isoDate: today, date: displayDate(today), finds, model, generatedAt: new Date().toISOString() };
      await env.RABBIT_HOLE.put("drop:latest", JSON.stringify(drop));
      await env.RABBIT_HOLE.put("drop:" + today, JSON.stringify(drop));
      status.result = "published";
      status.finds = finds.length;
      status.pick = finds[0].title;
      status.model = model;
    }
  } catch (err) {
    status.result = "error";
    status.error = String((err as Error)?.message || err).slice(0, 300);
  }
  await env.RABBIT_HOLE.put("status:last-run", JSON.stringify(status));
  console.log("rabbit-hole refresh", JSON.stringify(status));
  return status;
}

export async function currentDrop(env: Env): Promise<Drop> {
  try {
    const raw = env.RABBIT_HOLE && await env.RABBIT_HOLE.get("drop:latest", { cacheTtl: 60 });
    if (raw) {
      const drop = JSON.parse(raw);
      if (drop && drop.date && Array.isArray(drop.finds) && drop.finds.length) return drop;
    }
  } catch (err) { console.log("kv read failed", String(err)); }
  return { isoDate: "2026-12-22", date: SEED_DATE, finds: SEED_FINDS, seed: true };
}
