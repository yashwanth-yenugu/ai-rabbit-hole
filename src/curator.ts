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
const CATEGORIES: Category[] = ["Skill", "Plugin", "Dev tool", "Model", "Read", "Fun"];

// Banned filler: generic padding the model defaults to. Enforced in
// the prompt and again in validate() so it cannot reach the page.
export const BANNED_FILLER = [
  "which can be useful for developers",
  "it provides a comprehensive",
  "exploring its features and tools",
  "a wide range of",
  "powerful tool",
  "seamlessly integrate",
  "in today's fast-paced",
  "take your",
  "to the next level",
  "game-changer",
  "game changer",
  "revolutionary",
  "cutting-edge",
  "whether you're",
  "whether you are",
  "provides a convenient way",
  "a convenient way to",
  "is also easy to",
  "is also highly customizable",
  "highly customizable",
  "easy to set up",
  "easy to use",
  "unique solution",
  "flexible and secure",
  "making it a",
  "allows developers to",
  "worth exploring",
  "interesting example of",
  "interesting application of",
  "raises important questions",
  "highlighting the need",
  "highlighting the potential",
  "potential for ai to",
  "potential applications",
  "is notable for",
  "highlights the potential",
  "highlights the importance",
  "designed to provide",
  "provides valuable resources",
  "efficient solution",
];

function buildPrompt(candidates: Candidate[], isoDate: string): string {
  return [
    `You curate "The AI Rabbit Hole", a personal engineering lab page: a daily drop of new, innovative and fun things in AI that one full-stack developer is experimenting with in public. Today is ${displayDate(isoDate)}.`,
    "From the candidates below, pick the 12 most interesting and varied. This is not a tools list: mix things to try with interesting news and articles to read. Skip listicles, marketing, duplicates and anything whose appeal you cannot explain from the candidate data alone.",
    "Composition quotas (hard rules): at most 6 finds from github.com; at most 5 categorised Dev tool; at most 4 categorised Read; at most 3 categorised Model; at least 2 categorised Read when article candidates exist; at least 2 from news.ycombinator.com, at least 1 from dev.to and at least 1 from huggingface.co when candidates from those sources are present.",
    "",
    "Category definitions — apply them strictly:",
    "- Skill: a reusable agent skill, prompt pack, or instruction set an AI agent loads (e.g. a SKILL.md collection).",
    "- Plugin: an extension that plugs into an existing host (editor, agent harness, MCP server for a named host).",
    "- Dev tool: a standalone CLI, app, library, framework, SDK or platform a developer runs or builds with.",
    "- Model: ONLY an actual model release — downloadable weights, checkpoints, a quantised/fine-tuned variant, or a new model architecture. A Hugging Face model page usually qualifies. NEVER Model for: 3D modeling tools, IAM/RBAC or auth systems, screen annotation apps, reverse-engineering tools, or anything that merely uses a model.",
    "- Read: news, an article, essay, announcement or discussion worth reading (Hacker News stories and DEV posts are usually Read, unless the link is itself a repo/tool release).",
    "- Fun: a playful demo, game, toy or curiosity with no serious workflow claim.",
    "Few-shot category examples:",
    '- "acme/llama-3-8b-quantised-gguf" (weights download) -> Model',
    '- "acme/meshforge" (3D modeling in the browser) -> Dev tool, not Model',
    '- "acme/agent-rbac" (IAM permissions for agents) -> Dev tool, not Model',
    '- "acme/screen-mark" (annotate screenshots) -> Dev tool, not Model',
    '- "acme/reverse-mcp" (reverse-engineering via MCP) -> Dev tool, not Model',
    '- "acme/claude-skills-pack" (SKILL.md files) -> Skill',
    '- "acme/vscode-agent-bridge" (editor extension) -> Plugin',
    '- "OpenAI ships a new agent runtime" (news story) -> Read',
    '- "Why local LLMs changed my workflow" (DEV essay) -> Read, not Dev tool',
    "",
    "For each find, first write categoryReason: one private sentence naming the evidence for the category (e.g. 'releases GGUF weights' or 'a CLI, no weights'). It is internal only and never shown. Then output the category it justifies.",
    "",
    "Writing rules:",
    "- Dry editorial voice. Name the accurate noun: say CLI, app, platform, framework, SDK, extension or model as appropriate; never default to 'library' for a CLI, app or platform.",
    `- Banned filler phrases, never use them or close variants: ${BANNED_FILLER.map((b) => '"' + b + '"').join(", ")}.`,
    "- hook: one sentence saying what it concretely is. why: one or two sentences grounded in the signal/readmeIntro. No invented star counts, dates, features or claims beyond the candidate data.",
    "- tryThis: one concrete first step; for a Read, the specific claim or section to look for, not an install command. When the candidate has an install field, base tryThis on that exact command/snippet. When it has readmeIntro, ground the step in what the README actually says. Never write vague steps like exploring features.",
    "Rules: use ONLY the candidates given, with their exact title and url.",
    `Return ONLY valid JSON, no markdown fences, in this shape: {"finds":[{"categoryReason":"private evidence sentence","category":"one of ${CATEGORIES.join(", ")}","featured":true,"title":"exact candidate title","hook":"one sentence, what it is","why":"one or two sentences, why it matters, grounded in the signal","tryThis":"one concrete thing to try","source":"candidate source","url":"exact candidate url"}]}`,
    "Exactly 12 finds. The first is the pick of the drop with featured true; the rest featured false.",
    "",
    "Candidates:",
    JSON.stringify(candidates),
  ].join("\n");
}

export { buildPrompt };

function parseResponse(out: unknown): unknown {
  // Workers AI may return response as a string or an already-parsed object.
  const resp = typeof out === "string" ? out : (out as { response?: unknown })?.response;
  if (resp && typeof resp === "object") return resp;
  const text = String(resp || "");
  if (!text.trim()) throw new Error("empty content");
  const jsonText = text.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "").trim();
  return JSON.parse(jsonText.slice(jsonText.indexOf("{"), jsonText.lastIndexOf("}") + 1));
}

// Strip sentences containing banned filler; returns "" if nothing
// usable remains, so the caller can drop that find.
function cleanFiller(text: string): string {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter(
    (sent) => !BANNED_FILLER.some((b) => sent.toLowerCase().includes(b)),
  );
  return kept.join(" ").trim();
}

// Deterministic Model guard: a find may only stay Model when the
// candidate itself evidences a model release (Hugging Face page, or
// weights/checkpoint/quantisation language). Mis-tags become Dev tool.
const MODEL_EVIDENCE = /weights|checkpoint|fine-?tun|quantis|quantiz|gguf|safetensors|model architecture|pretrained|pre-trained/i;
function guardCategory(category: Category, cand: Candidate): Category {
  // Articles are Reads: DEV posts always; HN stories unless the link
  // is itself a GitHub repo (a tool release discussed on HN).
  if (cand.source === "huggingface.co") return "Model"; // source lists models only
  if (cand.source === "dev.to") return "Read";
  // A GitHub repo is a thing to try, never a Read.
  if (cand.source === "github.com" && category === "Read") return "Dev tool";
  if (cand.source === "news.ycombinator.com" && !/github\.com/.test(cand.url)) return "Read";
  if (category !== "Model") return category;
  const text = `${cand.title} ${cand.description} ${cand.readmeIntro || ""} ${cand.signal}`;
  if (cand.source === "huggingface.co" || MODEL_EVIDENCE.test(text)) return category;
  return "Dev tool";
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
    // categoryReason is internal reasoning: read for nothing, store
    // nothing — it is deliberately not copied into the Find shape.
    // Filler-stripped copy falls back to grounded candidate text
    // rather than dropping the find or publishing broken grammar.
    const hook = cleanFiller(String(f.hook || "")) || cand.description || cand.title;
    const why = cleanFiller(String(f.why || "")) ||
      cleanFiller(cand.description) || cand.signal;
    const tryThis = cleanFiller(String(f.tryThis || "")) ||
      (cand.install ? `Run \`${cand.install}\`.` : "Open the link and read the first section.");
    if (!hook || !why || !tryThis) continue;
    const category = guardCategory(f.category as Category, cand);
    // Composition caps enforced in code, not just the prompt.
    if (cand.source === "github.com" &&
        finds.filter((x) => x.source === "github.com").length >= 6 &&
        candidates.some((c) => c.source !== "github.com")) continue;
    if (category === "Dev tool" &&
        finds.filter((x) => x.category === "Dev tool").length >= 5) continue;
    // Balance caps the other way too: the 24 Dec preview swung to
    // 7 Read / 4 Model / 1 Dev tool, which is a reading list, not a lab.
    if (category === "Read" &&
        finds.filter((x) => x.category === "Read").length >= 4 &&
        candidates.some((c) => c.source === "github.com")) continue;
    if (category === "Model" &&
        finds.filter((x) => x.category === "Model").length >= 3) continue;
    if (finds.some((x) => x.url === cand.url)) continue;
    finds.push({
      category,
      featured: finds.length === 0,
      title: cand.title,
      hook: hook.slice(0, 240),
      why: why.slice(0, 420),
      tryThis: tryThis.slice(0, 240),
      source: cand.source,
      url: cand.url,
    });
    if (finds.length === 12) break;
  }
  if (finds.length < 8) throw new Error("curated only " + finds.length + " valid finds");
  return finds;
}

export { validate };

// Composition minimums, checked against what candidates actually
// exist so a thin day still publishes (>=8 fallback in validate).
export function compositionIssues(finds: Find[], candidates: Candidate[]): string[] {
  const issues: string[] = [];
  const avail = (src: string) => candidates.filter((c) => c.source === src).length;
  const have = (src: string) => finds.filter((f) => f.source === src).length;
  if (avail("news.ycombinator.com") >= 2 && have("news.ycombinator.com") < 2)
    issues.push("need at least 2 finds from news.ycombinator.com");
  if (avail("dev.to") >= 1 && have("dev.to") < 1)
    issues.push("need at least 1 find from dev.to");
  if (avail("huggingface.co") >= 1 && have("huggingface.co") < 1)
    issues.push("need at least 1 find from huggingface.co");
  const articles = avail("news.ycombinator.com") + avail("dev.to");
  if (articles >= 2 && finds.filter((f) => f.category === "Read").length < 2)
    issues.push("need at least 2 finds categorised Read (news/articles)");
  if (have("github.com") > 6) issues.push("at most 6 finds from github.com");
  if (finds.filter((f) => f.category === "Dev tool").length > 5)
    issues.push("at most 5 finds categorised Dev tool");
  if (finds.filter((f) => f.category === "Read").length > 4)
    issues.push("at most 4 finds categorised Read");
  if (finds.filter((f) => f.category === "Model").length > 3)
    issues.push("at most 3 finds categorised Model");
  return issues;
}

// Deterministic backfill: the model stochastically returns 9-11
// usable finds after caps (24 Dec previews). Top up to exactly 12
// from unchosen candidates with grounded copy (description/signal/
// install), respecting every cap and preferring missing sources.
export function backfillFinds(finds: Find[], candidates: Candidate[]): Find[] {
  if (finds.length >= 12) return finds;
  const out = [...finds];
  const chosen = new Set(out.map((f) => f.url));
  const guess = (c: Candidate): Category => {
    if (c.source === "huggingface.co") return "Model";
    if (c.source === "dev.to" || c.source === "news.ycombinator.com") return "Read";
    const t = `${c.title} ${c.description}`.toLowerCase();
    if (/skill/.test(t)) return "Skill";
    if (/extension|plugin|mcp server/.test(t)) return "Plugin";
    return "Dev tool";
  };
  const capOk = (c: Candidate, cat: Category) =>
    !(c.source === "github.com" && out.filter((f) => f.source === "github.com").length >= 6) &&
    !(cat === "Dev tool" && out.filter((f) => f.category === "Dev tool").length >= 5) &&
    !(cat === "Read" && out.filter((f) => f.category === "Read").length >= 4) &&
    !(cat === "Model" && out.filter((f) => f.category === "Model").length >= 3);
  // Prefer sources/categories the set is missing, then candidate order.
  const rank = (c: Candidate) => {
    const missingSource = out.some((f) => f.source === c.source) ? 1 : 0;
    return missingSource;
  };
  const pool = candidates.filter((c) => !chosen.has(c.url))
    .sort((a, b) => rank(a) - rank(b));
  for (const relax of [false, true]) for (const c of pool) {
    if (out.length >= 12) break;
    if (out.some((f) => f.url === c.url)) continue;
    const category = guess(c);
    // Second pass relaxes category caps (never the GitHub source cap)
    // so a cap-saturated set still reaches exactly 12.
    if (!relax && !capOk(c, category)) continue;
    if (relax && c.source === "github.com" &&
        out.filter((f) => f.source === "github.com").length >= 6 &&
        pool.some((x) => x.source !== "github.com" && !out.some((f) => f.url === x.url))) continue;
    out.push({
      category, featured: false, title: c.title,
      hook: (cleanFiller(c.description) || c.title).slice(0, 240),
      why: (cleanFiller(c.readmeIntro || "") || c.signal).slice(0, 420),
      tryThis: (c.install ? `Run \`${c.install}\`.` : "Open the link and read the first section.").slice(0, 240),
      source: c.source, url: c.url,
    });
  }
  return out;
}

export function workersAiCurator(ai: Env["AI"]): Curator {
  return {
    async curate(candidates, isoDate) {
      const prompt = buildPrompt(candidates, isoDate);
      const failures: string[] = [];
      for (const model of AI_MODELS) {
        const call = async (content: string): Promise<Find[]> => {
          const out: unknown = await ai.run(model as "@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
            messages: [{ role: "user", content }],
            max_tokens: 4000,
          });
          return validate(parseResponse(out), candidates);
        };
        try {
          // Empty/invalid output falls through to the next model;
          // the repair pass is only for usable-but-unbalanced sets.
          let finds: Find[] | null = await call(prompt);
          // Repair passes: validation caps can shrink a set below 12
          // (24 Dec preview returned 9), and minimums can be missed.
          // Name exactly what is wrong; keep whichever attempt scores
          // best (fewest issues, then most finds).
          // Exactly 12 first, then fewest composition issues.
          const score = (f: Find[]) =>
            Math.abs(12 - f.length) * 100 + compositionIssues(f, candidates).length;
          for (let attempt = 0; attempt < 2; attempt++) {
            const issues = compositionIssues(finds, candidates);
            if (!issues.length && finds.length >= 12) break;
            const problems = [
              ...(finds.length < 12
                ? [`only ${finds.length} valid finds survived validation; exactly 12 are required`]
                : []),
              ...issues,
            ];
            const repair = prompt + "\n\nYour previous selection broke these rules: " +
              problems.join("; ") +
              ". Already chosen (keep the good ones, replace the rest): " +
              finds.map((f) => `${f.title} [${f.category}, ${f.source}]`).join(", ") +
              ". Return a corrected set of exactly 12 distinct finds obeying every quota: " +
              "at most 6 github.com, at most 5 Dev tool, at most 4 Read, at most 3 Model, " +
              "at least 2 news.ycombinator.com, at least 1 dev.to, at least 1 huggingface.co, at least 2 Read.";
            try {
              const repaired = await call(repair);
              if (score(repaired) < score(finds)) finds = repaired;
              else break;
            } catch { break; /* keep best usable attempt */ }
          }
          if (finds && finds.length >= 8)
            return { finds: backfillFinds(finds, candidates), model };
          throw new Error("no usable curation");
        } catch (err) {
          failures.push(model + ": " + String((err as Error)?.message || err).slice(0, 200));
        }
      }
      throw new Error("curation failed: " + failures.join(" | "));
    },
  };
}
