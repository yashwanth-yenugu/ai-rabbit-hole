// Workers AI neuron budget (24 Dec 2026): the site runs on the free
// daily allocation of 10,000 neurons, resetting 00:00 UTC, with no
// paid plan (Yashwanth's choice). Exhaustion that day came from
// repeated preview runs, not one daily pipeline run — so the models
// are ordered cheapest-first, prompts are size-capped, output tokens
// are capped, and a 4006 allocation error aborts the whole run and
// blocks same-day retries instead of burning calls on every cron.
//
// Neuron rates per million tokens (Cloudflare Workers AI pricing,
// verified 2026-12-24). Estimates use chars/4 as the token proxy.
export const DAILY_FREE_NEURONS = 10_000;

export const SCOUT_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
export const LLAMA70_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const REVIEWER_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";

export const NEURON_RATES: Record<string, { input: number; output: number }> = {
  [LLAMA70_MODEL]: { input: 26_668, output: 204_805 },
  [SCOUT_MODEL]: { input: 24_545, output: 77_273 },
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
  const rate = NEURON_RATES[model] ?? NEURON_RATES[SCOUT_MODEL];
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
// worstCase = every cap maxed on the Scout path (curator + one
// repair + reviewer + revision). The 70B fallback path is bounded
// separately in the README table.
export function projectedRunEstimate(promptChars: number) {
  const curator = estimateNeurons(SCOUT_MODEL, promptChars, 3_000);
  const reviewer = estimateNeurons(REVIEWER_MODEL, 6_900, 600);
  const worst = [
    estimateNeurons(SCOUT_MODEL, promptChars, CURATOR_MAX_TOKENS),
    estimateNeurons(SCOUT_MODEL, promptChars + 1_500, CURATOR_MAX_TOKENS),
    estimateNeurons(REVIEWER_MODEL, 6_900, REVIEWER_MAX_TOKENS),
    estimateNeurons(SCOUT_MODEL, promptChars + 5_000, CURATOR_MAX_TOKENS),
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

// The allocation window is the UTC day (resets 00:00 UTC), which is
// not the IST drop date — guard comparisons must use this.
export const allocationDay = (now: Date): string =>
  now.toISOString().slice(0, 10);

export function allocationExhaustedToday(
  status: { result?: string; allocationDate?: string; at?: string } | null | undefined,
  now: Date,
): boolean {
  if (!status || status.result !== "allocation-exhausted") return false;
  const day = status.allocationDate || (status.at || "").slice(0, 10);
  return day === allocationDay(now);
}
