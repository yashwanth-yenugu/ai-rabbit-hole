// Workers AI neuron budget (24 Dec 2026): the site runs on the free
// daily allocation of 10,000 neurons with no
// paid plan (Yashwanth's choice). Exhaustion that day came from
// repeated preview runs, not one daily pipeline run — so the models
// are ordered cheapest-first, prompts are size-capped, output tokens
// are capped, and a 4006 allocation error aborts the whole run and
// blocks retries for a few hours instead of burning calls on every
// cron. Observed 25 Dec 2026: the allocation behaves like a rolling
// 24-hour window, not a 00:00 UTC reset — the previous day's
// ~12,203-neuron preview burn still counted the next morning, then
// aged out during the day. So the guard expires after 3 hours and a
// later retry may succeed the same day; a fresh 4006 re-arms it.
//
// Neuron rates per million tokens (Cloudflare Workers AI pricing,
// verified 2026-12-28). Estimates use chars/4 as the token proxy.
export const DAILY_FREE_NEURONS = 10_000;

// Model choice surveyed 2026-12-28 against the full Workers AI
// text-generation catalogue (27 current models; paid-only and
// deprecated excluded): Gemma 4 26B A4B is the cheapest strong
// curator (9,091/27,273 neurons per M tokens, thinking off),
// GPT-OSS-120B the fallback (newer and far cheaper output than the
// old Llama 3.3 70B), Mistral Small stays reviewer — GLM-4.7-Flash
// and GPT-OSS-20B reviewers hallucinated category rules in preview.
export const CURATOR_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export const FALLBACK_MODEL = "@cf/openai/gpt-oss-120b";
export const REVIEWER_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";

// Per-model request extras: thinking/reasoning off (or lowest) so
// output tokens are spent on the answer, not hidden reasoning.
export const modelExtras = (model: string): Record<string, unknown> =>
  model === CURATOR_MODEL
    ? { chat_template_kwargs: { enable_thinking: false } }
    : model === FALLBACK_MODEL
      ? { reasoning_effort: "low" }
      : {};

export const NEURON_RATES: Record<string, { input: number; output: number }> = {
  [CURATOR_MODEL]: { input: 9_091, output: 27_273 },
  [FALLBACK_MODEL]: { input: 31_818, output: 68_182 },
  [REVIEWER_MODEL]: { input: 31_876, output: 50_488 },
  "@cf/mistralai/mistral-7b-instruct-v0.2-lora": { input: 10_000, output: 17_300 },
};

// Hard caps that keep one pipeline run comfortably inside the free
// allocation even on the pathological path (see README budget table).
export const PROMPT_BUDGET_CHARS = 14_000;
export const CURATOR_MAX_TOKENS = 4_500;
export const REVIEWER_MAX_TOKENS = 1_200;
export const TRIAL_MAX_TOKENS = 1_500;

export interface AiCallEstimate {
  role: string;
  model: string;
  promptChars: number;
  estInputTokens: number;
  estOutputTokens: number;
  estNeurons: number;
}

export function estimateNeurons(
  model: string, promptChars: number, outputTokens: number,
): AiCallEstimate & { role: string } {
  const rate = NEURON_RATES[model] ?? NEURON_RATES[CURATOR_MODEL];
  const estInputTokens = Math.ceil(promptChars / 4);
  return {
    role: "",
    model,
    promptChars,
    estInputTokens,
    estOutputTokens: outputTokens,
    estNeurons: Math.round(
      (estInputTokens * rate.input + outputTokens * rate.output) / 1_000_000,
    ),
  };
}

// Projected cost of a preview/curation run before spending anything:
// typical = curator + reviewer (clean verdict, no revision);
// worstCase = every cap maxed on the Gemma path (curator + one
// repair + reviewer + revision). The fallback path is bounded
// separately in the README table.
export function projectedRunEstimate(promptChars: number) {
  const curator = estimateNeurons(CURATOR_MODEL, promptChars, 3_000);
  const reviewer = estimateNeurons(REVIEWER_MODEL, 6_900, 600);
  const worst = [
    estimateNeurons(CURATOR_MODEL, promptChars, CURATOR_MAX_TOKENS),
    estimateNeurons(CURATOR_MODEL, promptChars + 1_500, CURATOR_MAX_TOKENS),
    estimateNeurons(REVIEWER_MODEL, 6_900, REVIEWER_MAX_TOKENS),
    estimateNeurons(CURATOR_MODEL, promptChars + 5_000, CURATOR_MAX_TOKENS),
  ].reduce((sum, c) => sum + c.estNeurons, 0);
  return {
    dailyFreeNeurons: DAILY_FREE_NEURONS,
    promptChars,
    typicalNeurons: curator.estNeurons + reviewer.estNeurons,
    worstCaseNeurons: worst,
    warning:
      "Preview runs call real Workers AI and consume the same " +
      "10,000-neuron daily free allocation as production (resets " +
      "00:00 UTC). Prefer npm test (mocked AI); run a real preview " +
      "only explicitly, and never in a loop.",
  };
}

// --- Allocation-exhausted guard (error 4006) ---
export class AllocationExhaustedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AllocationExhaustedError";
  }
}

export function isAllocationError(err: unknown): boolean {
  if (err instanceof AllocationExhaustedError) return true;
  const msg = String((err as Error)?.message || err || "");
  return /\b4006\b/.test(msg) || /daily free allocation/i.test(msg);
}

// UTC day label kept in status for information only; the guard
// itself is timestamp-based (rolling window, see header).
export const allocationDay = (now: Date): string =>
  now.toISOString().slice(0, 10);

export const ALLOCATION_GUARD_MS = 3 * 60 * 60 * 1000;

// True while the last 4006 is younger than ALLOCATION_GUARD_MS.
// Callers that skip because of the guard must preserve the original
// exhaustion timestamp in the status they record, or each skipped
// retry would re-arm the guard and it would never expire.
export function allocationExhaustedRecently(
  status: { result?: string; allocationDate?: string; at?: string } | null | undefined,
  now: Date,
): boolean {
  if (!status || status.result !== "allocation-exhausted") return false;
  const at = status.at ? Date.parse(status.at) : NaN;
  if (Number.isFinite(at)) return now.getTime() - at < ALLOCATION_GUARD_MS;
  // Legacy status without a timestamp: fall back to UTC-day match.
  const day = status.allocationDate || "";
  return day === allocationDay(now);
}
