// Single Workers AI adapter (architecture candidate 1, 30 Dec
// 2026): every AI call in the Worker goes through here — model
// extras, response parsing (string / object / OpenAI-choices
// shapes), 4006 allocation abort, and neuron accounting. Before
// this, curator and trial each carried a copy of parseResponse
// and the trial called ai.run directly with NO neuron accounting,
// so weekly trial spend was invisible to the ~5,000/day budget.
// Callers keep their prompt, validation and retry policy; this
// module owns the call itself. Model IDs and their public labels
// also live here (rates/caps stay in budget.ts), so a model swap
// lands in one place and status.ts never hardcodes model names.
import {
  AllocationExhaustedError, estimateNeurons, isAllocationError, modelExtras,
} from "./budget";
import type { AiCallEstimate, Env } from "./types";

export type { AiCallEstimate };

// The provider answered but the content was empty/non-JSON. Kept
// distinct from a provider error (ai.run itself threw — capacity,
// network) because callers treat them differently: invalid output
// falls through to the next model, a provider error may retry.
export class InvalidAiOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidAiOutputError";
  }
}

// Parse a Workers AI response into the JSON value the model
// returned. Throws on empty/non-JSON output so callers can fall
// back to the next model.
export function parseAiResponse(out: unknown): unknown {
  const o = out as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
  const resp = typeof out === "string" ? out
    : o?.choices?.[0]?.message?.content ?? o?.response;
  if (resp && typeof resp === "object") return resp;
  const text = String(resp || "");
  if (!text.trim()) throw new Error("empty content");
  const jsonText = text.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "").trim();
  return JSON.parse(jsonText.slice(jsonText.indexOf("{"), jsonText.lastIndexOf("}") + 1));
}

export interface AiRunner {
  // One accounted AI call. Returns the parsed JSON value; every
  // call (successful or not) is recorded in `calls` when it
  // reached the provider, and a 4006 becomes an
  // AllocationExhaustedError no fallback may swallow.
  run(role: string, model: string, prompt: string, maxTokens: number): Promise<unknown>;
  readonly calls: AiCallEstimate[];
  totalEstNeurons(): number;
}

export function createAiRunner(ai: Env["AI"]): AiRunner {
  const calls: AiCallEstimate[] = [];
  return {
    calls,
    totalEstNeurons: () => calls.reduce((s, c) => s + c.estNeurons, 0),
    async run(role, model, prompt, maxTokens) {
      let out: unknown;
      try {
        out = await ai.run(model as "@cf/google/gemma-4-26b-a4b-it", {
          messages: [{ role: "user", content: prompt }],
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
      // Prefer the provider's own usage (thinking/reasoning tokens
      // never appear in visible output, so chars/4 would
      // undercount); fall back to the chars/4 estimate.
      const est = estimateNeurons(model, prompt.length, Math.ceil(outputChars / 4));
      if (typeof o?.usage?.neurons === "number") {
        est.estNeurons = Math.round(o.usage.neurons);
        if (o.usage.prompt_tokens) est.estInputTokens = o.usage.prompt_tokens;
        if (o.usage.completion_tokens) est.estOutputTokens = o.usage.completion_tokens;
      }
      calls.push({ ...est, role });
      try {
        return parseAiResponse(out);
      } catch (err) {
        throw new InvalidAiOutputError(
          String((err as Error)?.message || err).slice(0, 200));
      }
    },
  };
}

// Public model labels for /status. Historical models stay listed
// so old run records still render a friendly name.
const MODEL_LABELS: Record<string, string> = {
  "@cf/google/gemma-4-26b-a4b-it": "Gemma 4 26B A4B",
  "@cf/openai/gpt-oss-120b": "GPT-OSS-120B",
  "@cf/meta/llama-4-scout-17b-16e-instruct": "Llama 4 Scout 17B",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": "Llama 3.3 70B",
  "@cf/mistralai/mistral-small-3.1-24b-instruct": "Mistral Small 3.1",
};
export const modelLabel = (model: string): string =>
  MODEL_LABELS[model] ?? model.replace(/^@cf\//, "");
