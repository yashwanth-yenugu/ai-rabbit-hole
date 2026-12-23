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
];

function buildPrompt(candidates: Candidate[], isoDate: string): string {
  return [
    `You curate "The AI Rabbit Hole", a personal engineering lab page: a daily drop of new, innovative and fun things in AI that one full-stack developer is experimenting with in public. Today is ${displayDate(isoDate)}.`,
    "From the candidates below, pick the 12 most interesting and varied. Prefer things a developer can actually try. Skip listicles, marketing, duplicates and anything whose appeal you cannot explain from the candidate data alone.",
    "",
    "Category definitions — apply them strictly:",
    "- Skill: a reusable agent skill, prompt pack, or instruction set an AI agent loads (e.g. a SKILL.md collection).",
    "- Plugin: an extension that plugs into an existing host (editor, agent harness, MCP server for a named host).",
    "- Dev tool: a standalone CLI, app, library, framework, SDK or platform a developer runs or builds with.",
    "- Model: ONLY an actual model release — downloadable weights, checkpoints, a quantised/fine-tuned variant, or a new model architecture. A Hugging Face model page usually qualifies. NEVER Model for: 3D modeling tools, IAM/RBAC or auth systems, screen annotation apps, reverse-engineering tools, or anything that merely uses a model.",
    "- Fun: a playful demo, game, toy or curiosity with no serious workflow claim.",
    "Few-shot category examples:",
    '- "acme/llama-3-8b-quantised-gguf" (weights download) -> Model',
    '- "acme/meshforge" (3D modeling in the browser) -> Dev tool, not Model',
    '- "acme/agent-rbac" (IAM permissions for agents) -> Dev tool, not Model',
    '- "acme/screen-mark" (annotate screenshots) -> Dev tool, not Model',
    '- "acme/reverse-mcp" (reverse-engineering via MCP) -> Dev tool, not Model',
    '- "acme/claude-skills-pack" (SKILL.md files) -> Skill',
    '- "acme/vscode-agent-bridge" (editor extension) -> Plugin',
    "",
    "For each find, first write categoryReason: one private sentence naming the evidence for the category (e.g. 'releases GGUF weights' or 'a CLI, no weights'). It is internal only and never shown. Then output the category it justifies.",
    "",
    "Writing rules:",
    "- Dry editorial voice. Name the accurate noun: say CLI, app, platform, framework, SDK, extension or model as appropriate; never default to 'library' for a CLI, app or platform.",
    `- Banned filler phrases, never use them or close variants: ${BANNED_FILLER.map((b) => '"' + b + '"').join(", ")}.`,
    "- hook: one sentence saying what it concretely is. why: one or two sentences grounded in the signal/readmeIntro. No invented star counts, dates, features or claims beyond the candidate data.",
    "- tryThis: one concrete first step. When the candidate has an install field, base tryThis on that exact command/snippet. When it has readmeIntro, ground the step in what the README actually says. Never write vague steps like exploring features.",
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
    const hook = cleanFiller(String(f.hook || ""));
    const why = cleanFiller(String(f.why || ""));
    const tryThis = cleanFiller(String(f.tryThis || ""));
    if (!hook || !why || !tryThis) continue;
    finds.push({
      category: guardCategory(f.category as Category, cand),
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
