// Curator adapter: Workers AI behind the Curator interface.
// Prompt, model fallback, response parsing and validation against the
// candidate set all live here, so refresh.ts only sees finds or an error.
//
// Neuron budget (quality-max, 28 Dec 2026; free 10,000/day, no
// paid plan, ~5,000/day worst-case envelope approved by
// Yashwanth): Gemma 4 26B A4B primary curator over a
// 48-candidate rich prompt; GPT-OSS-120B reasoning-low
// runs ONLY as fallback when Gemma returns empty/invalid output,
// and as second reviewer otherwise. A 4006 allocation error
// aborts immediately (no fallback, no repair, no reviewer) so
// same-day retries cannot triple-spend. See budget.ts.
import type { Candidate, Category, Curator, Env, Find, FindMeta } from "./types";
import { displayDate } from "./dates";
import {
  AllocationExhaustedError, CURATOR_MAX_TOKENS, CURATOR_MODEL,
  FALLBACK_MODEL, PROMPT_BUDGET_CHARS, REVIEWER_MAX_TOKENS,
  REVIEWER2_MAX_TOKENS, REVIEWER2_MODEL, REVIEWER_MODEL, modelExtras,
  estimateNeurons, isAllocationError, type AiCallEstimate,
} from "./budget";

export const CURATOR_MODELS = [CURATOR_MODEL, FALLBACK_MODEL];
const AI_MODELS = CURATOR_MODELS;
// Reviewers: different families from the curator (Mistral, then
// OpenAI GPT-OSS vs Google) so no model grades its own homework.
// (REVIEWER_MODEL / REVIEWER2_MODEL live in budget.ts with rates.)
export const REVIEWER_MODELS = [REVIEWER_MODEL, REVIEWER2_MODEL];
const CATEGORIES: Category[] = ["Skill", "Plugin", "Dev tool", "Model", "Read", "Fun"];

// Dynamic drop size (Yashwanth, 24 Dec 2026: "Why cap to 12? Keep it
// dynamic!"). The count follows candidate quality, not a quota: at
// least MIN so a thin day still reads as a drop, at most MAX so a
// strong day is generous without becoming a directory listing (and
// output stays within the model's token budget). Composition rules
// are proportional shares of whatever count is chosen.
export const MIN_FINDS = 8;
export const MAX_FINDS = 18;
const shareCap = (share: number, n: number) => Math.max(2, Math.ceil(share * n));
export const capsFor = (n: number) => ({
  github: shareCap(0.5, n),      // GitHub at most half the drop
  devTool: shareCap(0.4, n),     // Dev tool at most ~40%
  read: shareCap(0.35, n),       // Read at most ~35%
  model: shareCap(0.25, n),      // Model at most ~25%
});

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

// Prompt-size budget: candidates are serialised slim (no card
// metadata — that is copied deterministically in validate(), the
// model never needs it) with field caps, stepping down trim levels
// and finally dropping tail candidates (selection is interleaved
// across sources, so the mix survives) until the whole prompt fits
// PROMPT_BUDGET_CHARS. Guaranteed by construction, asserted in tests
// with worst-case field lengths.
export interface SlimLevel {
  signal: number; description: number; readmeIntro: number; install: number;
}
export const SLIM_LEVELS: SlimLevel[] = [
  { signal: 60, description: 100, readmeIntro: 180, install: 120 },
  { signal: 40, description: 70, readmeIntro: 100, install: 80 },
  { signal: 30, description: 50, readmeIntro: 60, install: 60 },
];
// Quality-max field caps (28 Dec 2026): with a ~32k-char prompt
// budget the curator sees fuller descriptions and README intros
// instead of stubs; levels still step down until the prompt fits.
export const RICH_SLIM_LEVELS: SlimLevel[] = [
  { signal: 90, description: 220, readmeIntro: 420, install: 160 },
  { signal: 70, description: 160, readmeIntro: 300, install: 140 },
  { signal: 50, description: 110, readmeIntro: 200, install: 120 },
  { signal: 30, description: 70, readmeIntro: 100, install: 80 },
];
function slimCandidates(
  candidates: Candidate[], level: number, levels: SlimLevel[],
): unknown[] {
  const caps = levels[level];
  return candidates.map((c) => ({
    title: c.title.slice(0, 90),
    url: c.url.slice(0, 160),
    source: c.source,
    signal: c.signal.slice(0, caps.signal),
    description: c.description.slice(0, caps.description),
    ...(c.readmeIntro ? { readmeIntro: c.readmeIntro.slice(0, caps.readmeIntro) } : {}),
    ...(c.install ? { install: c.install.slice(0, caps.install) } : {}),
  }));
}

export interface PromptOptions {
  budgetChars?: number;
  slimLevels?: SlimLevel[];
}
function buildPrompt(
  candidates: Candidate[], isoDate: string, opts: PromptOptions = {},
): string {
  const budgetChars = opts.budgetChars ?? PROMPT_BUDGET_CHARS;
  const levels = opts.slimLevels ?? RICH_SLIM_LEVELS;
  const render = (shown: Candidate[], level: number): string => [

    `You curate "The AI Rabbit Hole", a personal engineering lab page: a daily drop of new, innovative and fun things in AI that one full-stack developer is experimenting with in public. Today is ${displayDate(isoDate)}.`,
    "From the candidates below, select every candidate that genuinely earns a slot — the count is dynamic, not a quota. A strong day might carry 15-18 finds, a thin day 8-10. Include a candidate only when you can write a concrete hook, why and tryThis for it from the candidate data alone; do not pad the list to reach a number, and do not truncate strong candidates to hit one either. This is not a tools list: mix things to try with interesting news and articles to read. Skip listicles, marketing and duplicates.",
    `Composition quotas (hard rules, as shares of however many finds you select, ${MIN_FINDS}-${MAX_FINDS} total): at most half from github.com; at most 40% categorised Dev tool; between 15% and 35% categorised Read (at least 2 when article candidates exist); at most 25% categorised Model; at least 2 from news.ycombinator.com, at least 1 from dev.to and at least 1 from huggingface.co when candidates from those sources are present.`,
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
    `Between ${MIN_FINDS} and ${MAX_FINDS} finds — however many earn their slot. Order strongest first: the first is the pick of the drop with featured true; the rest featured false.`,
    "",
    "Candidates:",
    JSON.stringify(slimCandidates(shown, level, levels)),
  ].join("\n");
  for (let level = 0; level < levels.length; level++) {
    const prompt = render(candidates, level);
    if (prompt.length <= budgetChars) return prompt;
  }
  // Last resort: tightest trim, drop tail candidates (never below
  // 18 shown — still enough for a full dynamic drop).
  let shown = candidates;
  let prompt = render(shown, levels.length - 1);
  while (prompt.length > budgetChars && shown.length > 18) {
    shown = shown.slice(0, -1);
    prompt = render(shown, levels.length - 1);
  }
  return prompt;
}

export { buildPrompt };

function parseResponse(out: unknown): unknown {
  // Workers AI may return response as a string or an already-parsed object.
  const o = out as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
  const resp = typeof out === "string" ? out
    : o?.choices?.[0]?.message?.content ?? o?.response;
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

// Card metadata and the install command are copied from the
// candidate (source-reported facts), never taken from the model's
// output. Sanitised here because candidates can also arrive via
// the local preview route: only finite non-negative counts and
// short plain strings survive.
export function metaFrom(cand: Candidate): { meta?: FindMeta; install?: string } {
  const m = (cand.meta && typeof cand.meta === "object" ? cand.meta : {}) as Record<string, unknown>;
  const count = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
  const label = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : undefined;
  const meta: FindMeta = {};
  for (const k of ["stars", "likes", "downloads", "points", "comments", "reactions"] as const) {
    const v = count(m[k]); if (v !== undefined) meta[k] = v;
  }
  for (const k of ["language", "license", "task"] as const) {
    const v = label(m[k]); if (v !== undefined) meta[k] = v;
  }
  const install = typeof cand.install === "string" && cand.install.trim()
    ? cand.install.trim().slice(0, 220) : undefined;
  return {
    ...(Object.keys(meta).length ? { meta } : {}),
    ...(install ? { install } : {}),
  };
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
      ...metaFrom(cand),
    });
    if (finds.length === MAX_FINDS) break;
  }
  // Proportional caps enforced in code, not just the prompt: trim
  // the weakest (latest) finds contributing to a violated share,
  // never below MIN_FINDS and never a sole source/category minimum.
  const count = (pred: (f: Find) => boolean) => finds.filter(pred).length;
  const protectedFind = (f: Find) =>
    f.featured ||
    (f.source === "news.ycombinator.com" && count((x) => x.source === f.source) <= 2) ||
    (f.source === "dev.to" && count((x) => x.source === f.source) <= 1) ||
    (f.source === "huggingface.co" && count((x) => x.source === f.source) <= 1) ||
    (f.category === "Read" && count((x) => x.category === "Read") <= 2);
  let trimmed = true;
  while (trimmed && finds.length > MIN_FINDS) {
    trimmed = false;
    const caps = capsFor(finds.length);
    const violations: ((f: Find) => boolean)[] = [];
    if (count((f) => f.source === "github.com") > caps.github &&
        candidates.some((c) => c.source !== "github.com"))
      violations.push((f) => f.source === "github.com");
    if (count((f) => f.category === "Dev tool") > caps.devTool)
      violations.push((f) => f.category === "Dev tool");
    if (count((f) => f.category === "Read") > caps.read &&
        candidates.some((c) => c.source === "github.com"))
      violations.push((f) => f.category === "Read");
    if (count((f) => f.category === "Model") > caps.model)
      violations.push((f) => f.category === "Model");
    for (const violates of violations) {
      for (let i = finds.length - 1; i > 0; i--) {
        if (violates(finds[i]) && !protectedFind(finds[i])) {
          finds.splice(i, 1); trimmed = true; break;
        }
      }
      if (trimmed) break;
    }
  }
  finds.forEach((f, i) => { f.featured = i === 0; });
  if (finds.length < MIN_FINDS)
    throw new Error("curated only " + finds.length + " valid finds");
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
  const caps = capsFor(finds.length);
  if (finds.length < MIN_FINDS || finds.length > MAX_FINDS)
    issues.push(`between ${MIN_FINDS} and ${MAX_FINDS} finds (have ${finds.length})`);
  if (have("github.com") > caps.github)
    issues.push(`at most half the finds from github.com (max ${caps.github} of ${finds.length})`);
  if (finds.filter((f) => f.category === "Dev tool").length > caps.devTool)
    issues.push(`at most 40% categorised Dev tool (max ${caps.devTool} of ${finds.length})`);
  if (finds.filter((f) => f.category === "Read").length > caps.read)
    issues.push(`at most 35% categorised Read (max ${caps.read} of ${finds.length})`);
  if (finds.filter((f) => f.category === "Model").length > caps.model)
    issues.push(`at most 25% categorised Model (max ${caps.model} of ${finds.length})`);
  return issues;
}

// Deterministic backfill: only up to the MIN_FINDS floor, never
// padding a quality-sized set toward a quota. Grounded copy
// (description/signal/install), proportional caps respected,
// missing sources preferred.
export function backfillFinds(finds: Find[], candidates: Candidate[]): Find[] {
  if (finds.length >= MIN_FINDS) return finds;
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
  const caps = capsFor(MIN_FINDS);
  const capOk = (c: Candidate, cat: Category) =>
    !(c.source === "github.com" && out.filter((f) => f.source === "github.com").length >= caps.github) &&
    !(cat === "Dev tool" && out.filter((f) => f.category === "Dev tool").length >= caps.devTool) &&
    !(cat === "Read" && out.filter((f) => f.category === "Read").length >= caps.read) &&
    !(cat === "Model" && out.filter((f) => f.category === "Model").length >= caps.model);
  // Prefer sources/categories the set is missing, then candidate order.
  const rank = (c: Candidate) => {
    const missingSource = out.some((f) => f.source === c.source) ? 1 : 0;
    return missingSource;
  };
  const pool = candidates.filter((c) => !chosen.has(c.url))
    .sort((a, b) => rank(a) - rank(b));
  for (const relax of [false, true]) for (const c of pool) {
    if (out.length >= MIN_FINDS) break;
    if (out.some((f) => f.url === c.url)) continue;
    const category = guess(c);
    // Second pass relaxes category caps (never the GitHub source
    // cap) so a cap-saturated set still reaches the floor.
    if (!relax && !capOk(c, category)) continue;
    if (relax && c.source === "github.com" &&
        out.filter((f) => f.source === "github.com").length >= caps.github &&
        pool.some((x) => x.source !== "github.com" && !out.some((f) => f.url === x.url))) continue;
    out.push({
      category, featured: false, title: c.title,
      hook: (cleanFiller(c.description) || c.title).slice(0, 240),
      why: (cleanFiller(c.readmeIntro || "") || c.signal).slice(0, 420),
      tryThis: (c.install ? `Run \`${c.install}\`.` : "Open the link and read the first section.").slice(0, 240),
      source: c.source, url: c.url,
      ...metaFrom(c),
    });
  }
  return out;
}


// --- Reviewer agent (Yashwanth, 24 Dec 2026) ---
// A second Workers AI call edits the curator's draft like a human
// editor, then the curator revises once. One loop only (cron time/
// cost); deterministic validation still has final say; any reviewer
// failure publishes the curator draft unchanged.
export interface ReviewFeedback {
  verdict: string;
  issues: { title: string; issue: string }[];
  dropIssues: string[];
}

export interface ReviewPromptOptions {
  unchosen?: number;       // swap candidates shown to the editor
  descriptionChars?: number;
  readmeChars?: number;    // 0 = omit README intro (lean prompt)
}
export function buildReviewPrompt(
  finds: Find[], candidates: Candidate[], opts: ReviewPromptOptions = {},
): string {
  const unchosen = opts.unchosen ?? 12;
  const descriptionChars = opts.descriptionChars ?? 80;
  const readmeChars = opts.readmeChars ?? 0;
  return [
    "You are the editor reviewing tomorrow's draft drop for a personal engineering lab page. Be specific and unsparing; do not rewrite, only flag.",
    "Check: (1) category correctness — Model ONLY for actual weights/checkpoints/architecture (never 3D modeling, IAM/RBAC, annotation apps, reverse-engineering); Read for news/articles, never for a GitHub repo; (2) filler or repetitive phrasing across finds; (3) accurate nouns (CLI/app/platform, not default 'library'); (4) composition/diversity — source and category shares, at least 2 Reads; (5) weak or padded picks that do not earn their slot; (6) overlap or near-duplicates within the drop; (7) whether the count fits the quality — too many weak finds, or strong candidates left out.",
    `Count must stay ${MIN_FINDS}-${MAX_FINDS}; shares: GitHub at most half, Dev tool at most 40%, Read 15-35%, Model at most 25%.`,
    'Return ONLY valid JSON: {"verdict":"one sentence overall","issues":[{"title":"exact find title","issue":"what is wrong and the fix"}],"dropIssues":["drop-level problem"]}. Empty arrays if clean.',
    "",
    "Draft finds:",
    // Slim: no meta/install/url — the editor judges copy, category
    // and composition, and every prompt char costs neurons.
    JSON.stringify(finds.map((f) => ({
      category: f.category, title: f.title, hook: f.hook, why: f.why,
      tryThis: f.tryThis, source: f.source,
    }))),
    "",
    "Candidates not chosen (possible swaps):",
    JSON.stringify(candidates.filter((c) => !finds.some((f) => f.url === c.url))
      .slice(0, unchosen)
      .map((c) => ({
        title: c.title, source: c.source,
        description: c.description.slice(0, descriptionChars),
        ...(readmeChars && c.readmeIntro
          ? { readmeIntro: c.readmeIntro.slice(0, readmeChars) } : {}),
      }))),
  ].join("\n");
}

export function parseReview(out: unknown): ReviewFeedback {
  const parsed = parseResponse(out) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 300) : "");
  const issues = (Array.isArray(parsed.issues) ? parsed.issues : [])
    .map((i) => {
      const o = (i && typeof i === "object" ? i : {}) as Record<string, unknown>;
      return { title: str(o.title), issue: str(o.issue) };
    })
    .filter((i) => i.issue)
    .slice(0, 20);
  const dropIssues = (Array.isArray(parsed.dropIssues) ? parsed.dropIssues : [])
    .map(str).filter(Boolean).slice(0, 10);
  return { verdict: str(parsed.verdict) || "no verdict", issues, dropIssues };
}

export function workersAiCurator(ai: Env["AI"]): Curator {
  return {
    async curate(candidates, isoDate) {
      const prompt = buildPrompt(candidates, isoDate);
      const failures: string[] = [];
      const calls: AiCallEstimate[] = [];
      // Single AI-call seam: records the neuron estimate and turns a
      // 4006 allocation error into an immediate abort that no
      // fallback/repair/reviewer catch may swallow.
      const runAi = async (
        role: string, model: string, content: string, maxTokens: number,
      ): Promise<unknown> => {
        let out: unknown;
        try {
          out = await ai.run(model as "@cf/google/gemma-4-26b-a4b-it", {
            messages: [{ role: "user", content }],
            max_tokens: maxTokens,
            ...modelExtras(model),
          });
        } catch (err) {
          if (isAllocationError(err)) {
            throw new AllocationExhaustedError(
              String((err as Error)?.message || err).slice(0, 300));
          }
          throw err;
        }
        const o = out as {
          response?: unknown;
          choices?: { message?: { content?: unknown } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number; neurons?: number };
        };
        const resp = typeof out === "string" ? out
          : o?.choices?.[0]?.message?.content ?? o?.response;
        const outputChars = typeof resp === "string" ? resp.length
          : JSON.stringify(resp ?? "").length;
        // Prefer the provider's own usage (thinking/reasoning
        // tokens never appear in the visible output, so chars/4
        // would undercount a thinking-on pipeline); fall back to
        // the chars/4 estimate when usage is absent.
        const est = estimateNeurons(
          model, content.length, Math.ceil(outputChars / 4));
        if (typeof o?.usage?.neurons === "number") {
          est.estNeurons = Math.round(o.usage.neurons);
          if (o.usage.prompt_tokens) est.estInputTokens = o.usage.prompt_tokens;
          if (o.usage.completion_tokens) est.estOutputTokens = o.usage.completion_tokens;
        }
        calls.push({ ...est, role });
        return out;
      };
      for (const model of AI_MODELS) {
        const call = async (content: string): Promise<Find[]> => {
          const out = await runAi("curator", model, content, CURATOR_MAX_TOKENS);
          return validate(parseResponse(out), candidates);
        };
        try {
          // Empty/invalid output falls through to the next model
          // (fallback only on invalid Gemma output); the repair pass is
          // only for usable-but-unbalanced sets.
          let finds: Find[] | null = await call(prompt);
          // At most ONE repair pass (neuron budget), only for
          // composition problems — never to chase a count. Keep
          // whichever attempt has fewer issues; ties keep larger.
          const score = (f: Find[]) =>
            compositionIssues(f, candidates).length * 100 - f.length;
          const issues = compositionIssues(finds, candidates);
          if (issues.length) {
            const repair = prompt + "\n\nYour previous selection broke these rules: " +
              issues.join("; ") +
              ". Already chosen (keep the good ones, replace the rest): " +
              finds.map((f) => `${f.title} [${f.category}, ${f.source}]`).join(", ") +
              `. Return a corrected set of ${MIN_FINDS}-${MAX_FINDS} distinct finds — however many earn their slot, no padding — obeying every quota: ` +
              "at most half github.com, at most 40% Dev tool, 15-35% Read, at most 25% Model, " +
              "at least 2 news.ycombinator.com, at least 1 dev.to, at least 1 huggingface.co, at least 2 Read.";
            try {
              const repaired = await call(repair);
              if (score(repaired) < score(finds)) finds = repaired;
            } catch (err) {
              if (isAllocationError(err)) throw err;
              /* keep best usable attempt */
            }
          }
          if (finds && finds.length >= MIN_FINDS) {
            // Two reviewers from different families (Mistral, then
            // GPT-OSS-120B reasoning-low), each seeing the draft
            // plus 20 unchosen candidates with README intros so
            // swap suggestions are grounded. Revision ONLY when a
            // reviewer actually flags issues — clean verdicts cost
            // no revision call, and a forced rewrite of a clean
            // draft would risk degrading it. The second reviewer
            // is skipped when the fallback curator ran (GPT-OSS
            // reviewing itself). Graceful degradation to the
            // curator draft on any reviewer/revision failure
            // (except 4006, which aborts).
            const reviewers = model === REVIEWER2_MODEL
              ? [{ role: "reviewer", model: REVIEWER_MODEL, maxTokens: REVIEWER_MAX_TOKENS }]
              : [
                  { role: "reviewer", model: REVIEWER_MODEL, maxTokens: REVIEWER_MAX_TOKENS },
                  { role: "reviewer2", model: REVIEWER2_MODEL, maxTokens: REVIEWER2_MAX_TOKENS },
                ];
            const reviewNotes: string[] = [];
            // Up to two review/revision rounds: round 2 re-reviews
            // the revised set so revision-introduced errors get
            // caught too. Stops early on clean verdicts, a
            // rejected revision or a revision failure.
            for (let round = 1; round <= 2; round++) {
              const feedbacks: (ReviewFeedback & { model: string })[] = [];
              for (const rev of reviewers) {
                try {
                  const reviewOut = await runAi(
                    rev.role, rev.model,
                    buildReviewPrompt(finds, candidates, {
                      unchosen: 20, descriptionChars: 160, readmeChars: 200,
                    }),
                    rev.maxTokens);
                  const feedback = parseReview(reviewOut);
                  feedbacks.push({ ...feedback, model: rev.model });
                  const n = feedback.issues.length + feedback.dropIssues.length;
                  reviewNotes.push(
                    `r${round} ${rev.role} ${rev.model}: ${n ? feedback.verdict + ` (${n} issues)` : "clean — " + feedback.verdict}`);
                } catch (err) {
                  if (isAllocationError(err)) throw err;
                  reviewNotes.push(
                    `r${round} ${rev.role} failed: ` +
                    String((err as Error)?.message || err).slice(0, 80));
                }
              }
              const issueCount = feedbacks.reduce(
                (sum, f) => sum + f.issues.length + f.dropIssues.length, 0);
              if (!issueCount) break;
              let revisedApplied = false;
              try {
                const revise = prompt +
                  "\n\nYour draft was reviewed by editors. Draft: " +
                  JSON.stringify(finds.map((f) => ({
                    category: f.category, title: f.title, hook: f.hook,
                    why: f.why, tryThis: f.tryThis, source: f.source, url: f.url,
                  }))) +
                  "\nEditor verdicts: " + feedbacks.map((f) => f.verdict).join(" | ") +
                  "\nPer-find issues: " + feedbacks.flatMap((f) => f.issues)
                    .map((i) => `${i.title}: ${i.issue}`).join("; ") +
                  "\nDrop-level issues: " + feedbacks.flatMap((f) => f.dropIssues).join("; ") +
                  `\nReturn the full revised set (${MIN_FINDS}-${MAX_FINDS} finds, dynamic count): swap, drop, rewrite or re-tag to address every issue; keep what the editors did not flag.`;
                const revised = await call(revise);
                if (compositionIssues(revised, candidates).length <=
                    compositionIssues(finds, candidates).length) {
                  reviewNotes.push(
                    `r${round} revised ${finds.length}->${revised.length} finds`);
                  finds = revised;
                  revisedApplied = true;
                } else {
                  reviewNotes.push(
                    `r${round} revision rejected by validation, draft kept`);
                }
              } catch (err) {
                if (isAllocationError(err)) throw err;
                reviewNotes.push(
                  `r${round} revision failed, draft kept: ` +
                  String((err as Error)?.message || err).slice(0, 80));
              }
              if (!revisedApplied) break;
            }
            const review = reviewNotes.join(" | ") || "reviewer skipped";
            return {
              finds: backfillFinds(finds, candidates), model,
              review: review.slice(0, 800),
              usage: {
                calls,
                totalEstNeurons: calls.reduce((s, c) => s + c.estNeurons, 0),
              },
            };
          }
          throw new Error("no usable curation");
        } catch (err) {
          if (isAllocationError(err)) throw err;
          failures.push(model + ": " + String((err as Error)?.message || err).slice(0, 200));
        }
      }
      throw new Error("curation failed: " + failures.join(" | "));
    },
  };
}
