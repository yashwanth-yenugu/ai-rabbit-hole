// Weekly trial, fully autonomous: Workers AI picks a find, writes a
// structured demo spec, we validate it, store it in KV, and the page
// renders it with trusted templates. No weekly code change or deploy.
//
// Safety: the AI never supplies code. It fills a small JSON spec
// (one of five demo kinds, plain-text fields, length-capped, no URLs,
// no HTML). render.ts turns the spec into interactive markup with
// everything escaped, so a bad generation can look dull but cannot
// run arbitrary code, load external resources, or navigate the page.
// Invalid specs are rejected and the previous trial stays up.

import { currentDrop } from "./store";
import type { DemoSpec, Env, Find, Trial } from "./types";

const AI_MODELS = [
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/meta/llama-3.1-8b-instruct-fp8",
];
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const ATTEMPT_GATE_MS = 6 * 60 * 60 * 1000; // page-load trigger throttle
const MAX_SPEC_BYTES = 6000;

// First trial: Yashwanth's own pick and verdict. The demo spec below
// is the seed shown until the first AI generation lands in KV; the
// first generation also targets unslop so the page rolls from seed
// to AI-built demo without anyone deploying anything.
export const SEED_TRIAL: Trial = {
  name: "heydamir/unslop",
  url: "https://github.com/heydamir/unslop",
  what: "A skill for coding agents that turns generic AI-looking UI into a designed interface.",
  verdict: "Keep",
  verdictBy: "yashwanth",
  generatedAt: "2026-12-22T00:00:00.000Z",
  seed: true,
  demo: {
    kind: "before-after",
    instruction: "Drag the slider to reveal the redesign. Same content, designed instead of decorated.",
    beforeTitle: "Supercharge Your Workflow Today!",
    beforeBody: "Unlock the power of our revolutionary all-in-one platform and take your productivity to the next level with cutting-edge solutions.",
    beforeCta: "Get Started Free",
    afterTitle: "Ship the work, skip the busywork.",
    afterBody: "One place for tasks, docs and decisions — set up in minutes, no migration project required.",
    afterCta: "Start free",
  },
};

export function isStale(trial: Trial | null, now: Date): boolean {
  if (!trial || trial.seed) return true;
  return now.getTime() - Date.parse(trial.generatedAt) > WEEK_MS;
}

// --- Validation: plain text only, capped, no markup or URLs. ---
const clean = (v: unknown, max: number): string => {
  if (typeof v !== "string") throw new Error("demo field not a string");
  const s = v.trim();
  if (!s || s.length > max) throw new Error("demo field length");
  if (/[<>{}]|https?:\/\/|www\.|javascript:|data:/i.test(s)) {
    throw new Error("demo field contains markup or URL");
  }
  return s;
};
const cleanList = (v: unknown, maxItems: number, maxLen: number): string[] => {
  if (!Array.isArray(v) || v.length < 2 || v.length > maxItems) {
    throw new Error("demo list shape");
  }
  return v.map((x) => clean(x, maxLen));
};

export function validateDemoSpec(raw: unknown): DemoSpec {
  if (JSON.stringify(raw ?? "").length > MAX_SPEC_BYTES) {
    throw new Error("demo spec oversized");
  }
  const d = raw as Record<string, unknown>;
  const instruction = clean(d?.instruction, 160);
  switch (d?.kind) {
    case "before-after":
      return {
        kind: "before-after", instruction,
        beforeTitle: clean(d.beforeTitle, 80), beforeBody: clean(d.beforeBody, 200),
        beforeCta: clean(d.beforeCta, 30), afterTitle: clean(d.afterTitle, 80),
        afterBody: clean(d.afterBody, 200), afterCta: clean(d.afterCta, 30),
      };
    case "playground": {
      const transforms = ["slugify", "word-count", "reverse-words", "title-case", "shout", "reading-time"];
      if (!transforms.includes(d.transform as string)) throw new Error("bad transform");
      return {
        kind: "playground", instruction,
        inputLabel: clean(d.inputLabel, 60), sample: clean(d.sample, 160),
        transform: d.transform as DemoSpec extends { transform: infer T } ? T : never,
        outputLabel: clean(d.outputLabel, 60),
      };
    }
    case "quiz": {
      const options = cleanList(d.options, 4, 90);
      const answer = Number(d.answerIndex);
      if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) {
        throw new Error("bad quiz answer");
      }
      return {
        kind: "quiz", instruction, question: clean(d.question, 180),
        options, answerIndex: answer, explanation: clean(d.explanation, 220),
      };
    }
    case "stepper":
      return {
        kind: "stepper", instruction,
        steps: cleanList(d.steps, 6, 160),
      };
    case "tiers": {
      const tiers = cleanList(d.tiers, 5, 120);
      return { kind: "tiers", instruction, sliderLabel: clean(d.sliderLabel, 60), tiers };
    }
    default:
      throw new Error("unknown demo kind");
  }
}

function buildPrompt(finds: Find[], previousName: string, firstRun: boolean): string {
  const pool = firstRun
    ? [{ title: SEED_TRIAL.name, hook: SEED_TRIAL.what, why: "First weekly trial.", url: SEED_TRIAL.url }]
    : finds.filter((f) => f.title !== previousName)
        .map((f) => ({ title: f.title, hook: f.hook, why: f.why, url: f.url }));
  return [
    "You build the weekly trial demo for futurevest.online, a public page read by developers and recruiters.",
    firstRun
      ? "This week's trial is fixed: heydamir/unslop. Build its demo."
      : "Pick ONE find below as this week's trial — the one a visitor can best understand by playing with a tiny interactive demo. Do not pick " + previousName + ".",
    "Design a genuinely interactive mini-demo that shows what the tool does, not a description of it. Choose the demo kind that fits:",
    '- "before-after": slider reveals an after panel. Fields: beforeTitle, beforeBody, beforeCta, afterTitle, afterBody, afterCta. Best for design/UI tools.',
    '- "playground": visitor types text, it transforms live. Fields: inputLabel, sample, transform (one of slugify, word-count, reverse-words, title-case, shout, reading-time), outputLabel. Best for text/dev tools.',
    '- "quiz": one question, 3-4 options, answerIndex, explanation. Best for models/concepts.',
    '- "stepper": 3-6 steps visitor clicks through showing a workflow. Field: steps (array). Best for agents/workflows.',
    '- "tiers": slider across 3-5 tiers showing how output/scale changes. Fields: sliderLabel, tiers (array). Best for models/pricing/scale.',
    "Rules: plain text only in every field. No HTML, no URLs, no markdown, no invented claims beyond the find data. instruction tells the visitor exactly what to do in one sentence.",
    "Demo copy must be a concrete worked example, never labels describing itself: for before-after, write an actual product hero (specific headline, body and CTA a real landing page would use), not phrases like 'Generic UI' or 'Designed UI'. verdictWhy is one full sentence starting with a capital letter.",
    'Return ONLY valid JSON, no fences: {"name":"exact find title","what":"one line, what it does","verdict":"Try it" or "Watch it" or "Skip it","verdictWhy":"one sentence why","demo":{"kind":"...","instruction":"...", ...kind fields}}',
    "",
    "Finds:",
    JSON.stringify(pool),
  ].join("\n");
}

function parseResponse(out: unknown): Record<string, unknown> {
  const resp = typeof out === "string" ? out : (out as { response?: unknown })?.response;
  if (resp && typeof resp === "object") return resp as Record<string, unknown>;
  const text = String(resp || "");
  if (!text.trim()) throw new Error("empty content");
  const jsonText = text.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "").trim();
  return JSON.parse(jsonText.slice(jsonText.indexOf("{"), jsonText.lastIndexOf("}") + 1));
}

export interface TrialDeps {
  ai: Env["AI"] | null;
  kv: Env["RABBIT_HOLE"];
  finds: () => Promise<Find[]>;
  clock?: () => Date;
}

// Generate + validate + store a fresh trial. Throws on any failure;
// callers keep serving the previous trial.
export async function generateTrial(deps: TrialDeps): Promise<Trial> {
  if (!deps.ai) throw new Error("AI binding absent");
  const now = (deps.clock ?? (() => new Date()))();
  const previous = await readTrial(deps.kv);
  const firstRun = !previous || Boolean(previous.seed);
  const finds = await deps.finds();
  const prompt = buildPrompt(finds, previous?.name ?? "", firstRun);
  const failures: string[] = [];
  for (const model of AI_MODELS) {
    try {
      const out: unknown = await deps.ai.run(
        model as "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        { messages: [{ role: "user", content: prompt }], max_tokens: 1500 },
      );
      const parsed = parseResponse(out);
      const demo = validateDemoSpec(parsed.demo);
      // Name/url/what come from our data, never from the model.
      const match = firstRun
        ? { title: SEED_TRIAL.name, url: SEED_TRIAL.url }
        : finds.find((f) => f.title === parsed.name);
      if (!match) throw new Error("model picked unknown find");
      const verdicts = ["Try it", "Watch it", "Skip it"];
      const trial: Trial = {
        name: match.title,
        url: match.url,
        what: clean(parsed.what, 180),
        verdict: firstRun ? SEED_TRIAL.verdict
          : verdicts.includes(parsed.verdict as string) ? String(parsed.verdict) : "Try it",
        verdictBy: firstRun ? "yashwanth" : "workers-ai",
        verdictWhy: clean(parsed.verdictWhy, 220),
        demo,
        generatedAt: now.toISOString(),
        model,
      };
      await deps.kv.put("trial:latest", JSON.stringify(trial));
      await deps.kv.put("trial:" + now.toISOString().slice(0, 10), JSON.stringify(trial));
      await deps.kv.put("trial:status", JSON.stringify({
        at: now.toISOString(), result: "generated", name: trial.name, model,
      }));
      console.log("rabbit-hole trial", JSON.stringify({ result: "generated", name: trial.name, model }));
      return trial;
    } catch (err) {
      failures.push(model + ": " + String((err as Error)?.message || err).slice(0, 200));
    }
  }
  throw new Error("trial generation failed: " + failures.join(" | "));
}

export async function readTrial(kv: Env["RABBIT_HOLE"]): Promise<Trial | null> {
  try {
    const raw = kv && (await kv.get("trial:latest", { cacheTtl: 60 }));
    if (!raw) return null;
    const t = JSON.parse(raw) as Trial;
    // Re-validate on read: KV content is never trusted blindly.
    t.demo = validateDemoSpec(t.demo);
    return t.name && t.url ? t : null;
  } catch {
    return null;
  }
}

export async function currentTrial(env: Env): Promise<Trial> {
  return (await readTrial(env.RABBIT_HOLE)) ?? SEED_TRIAL;
}

// Self-healing: generate when missing/stale. A KV attempt timestamp
// gates retries so page loads cannot burn AI calls in a loop; the
// daily cron passes force to retry a failed week promptly.
export async function maybeRefreshTrial(
  env: Env, opts: { force?: boolean } = {},
): Promise<string> {
  const now = new Date();
  const trial = await readTrial(env.RABBIT_HOLE);
  if (!isStale(trial, now)) return "fresh";
  if (!opts.force) {
    const last = await env.RABBIT_HOLE.get("trial:attempt");
    if (last && now.getTime() - Date.parse(last) < ATTEMPT_GATE_MS) return "gated";
  }
  await env.RABBIT_HOLE.put("trial:attempt", now.toISOString());
  try {
    await generateTrial({
      ai: env.AI ?? null,
      kv: env.RABBIT_HOLE,
      finds: async () => (await currentDrop(env)).finds,
    });
    return "generated";
  } catch (err) {
    const error = String((err as Error)?.message || err).slice(0, 300);
    await env.RABBIT_HOLE.put("trial:status", JSON.stringify({
      at: now.toISOString(), result: "error", error,
    }));
    console.log("rabbit-hole trial", JSON.stringify({ result: "error", error }));
    return "error";
  }
}
