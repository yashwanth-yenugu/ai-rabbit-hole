// Curator adapter: Workers AI behind the Curator interface.
// Prompt, model fallback, response parsing and validation against the
// candidate set all live here, so refresh.ts only sees finds or an error.
// Two models for resilience: if the first returns empty or invalid
// output, the second gets the same prompt.
import type { Candidate, Category, Curator, Env, Find } from "./types";
import { displayDate } from "./dates";

const AI_MODELS = [
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/meta/llama-3.1-8b-instruct-fp8",
];
const CATEGORIES: Category[] = ["Skill", "Plugin", "Dev tool", "Model", "Fun"];

function buildPrompt(candidates: Candidate[], isoDate: string): string {
  return [
    `You curate "The AI Rabbit Hole", a daily page of new, innovative and fun things in AI for a full-stack developer who loves agent skills, plugins, dev tools and models. Today is ${displayDate(isoDate)}.`,
    "From the candidates below, pick the 12 most interesting and varied. Prefer things a developer can actually try. Skip listicles, marketing, duplicates and anything whose appeal you cannot explain from the candidate data alone.",
    "Rules: use ONLY the candidates given, with their exact title and url. Do not invent star counts, dates, features or claims beyond the signal and description provided. Write in a dry editorial voice, no hype words like revolutionary or game-changing.",
    `Return ONLY valid JSON, no markdown fences, in this shape: {"finds":[{"category":"one of ${CATEGORIES.join(", ")}","featured":true,"title":"exact candidate title","hook":"one sentence, what it is","why":"one or two sentences, why it matters, grounded in the signal","tryThis":"one concrete thing to try","source":"candidate source","url":"exact candidate url"}]}`,
    "Exactly 12 finds. The first is the pick of the drop with featured true; the rest featured false.",
    "",
    "Candidates:",
    JSON.stringify(candidates),
  ].join("\n");
}

function parseResponse(out: unknown): unknown {
  // Workers AI may return response as a string or an already-parsed object.
  const resp = typeof out === "string" ? out : (out as { response?: unknown })?.response;
  if (resp && typeof resp === "object") return resp;
  const text = String(resp || "");
  if (!text.trim()) throw new Error("empty content");
  const jsonText = text.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "").trim();
  return JSON.parse(jsonText.slice(jsonText.indexOf("{"), jsonText.lastIndexOf("}") + 1));
}

function validate(parsed: unknown, candidates: Candidate[]): Find[] {
  const allowed = new Map(candidates.map((c) => [c.url, c]));
  const finds: Find[] = [];
  const rawFinds = (parsed as { finds?: unknown[] })?.finds || [];
  for (const raw of rawFinds) {
    const f = raw as Record<string, unknown>;
    const cand = allowed.get(f.url as string);
    if (!cand) continue;
    if (!CATEGORIES.includes(f.category as Category)) continue;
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
  return finds;
}

export function workersAiCurator(ai: Env["AI"]): Curator {
  return {
    async curate(candidates, isoDate) {
      const prompt = buildPrompt(candidates, isoDate);
      const failures: string[] = [];
      for (const model of AI_MODELS) {
        try {
          const out: unknown = await ai.run(model as "@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
            messages: [{ role: "user", content: prompt }],
            max_tokens: 4000,
          });
          return { finds: validate(parseResponse(out), candidates), model };
        } catch (err) {
          failures.push(model + ": " + String((err as Error)?.message || err).slice(0, 200));
        }
      }
      throw new Error("curation failed: " + failures.join(" | "));
    },
  };
}
