// Workers AI neuron budget: the site runs on the free daily
// allocation of 10,000 neurons with no paid plan (Yashwanth's
// choice). The first design (24 Dec 2026) squeezed a run to ~199
// neurons typical; on 28 Dec 2026 Yashwanth approved spending up
// to ~5,000/day worst case on quality instead, so the pipeline is
// quality-max within that envelope: a 48-candidate rich prompt,
// two reviewers from different families, and up to two
// review/revision rounds whenever either flags issues. Reasoning
// modes stay off/low: Gemma thinking-on and GPT-OSS medium both
// exceeded a 60s preview cap on the rich prompt (28 Dec 2026) and
// thinking-on did not return within 12 minutes via the API, which
// risks the 15-minute cron wall limit; the rich prompt + reviewers
// captured the quality gain at ~90s total latency in preview.
// Prompts and
// output tokens stay size-capped so the worst case is bounded by
// construction (see README budget table), and a 4006 allocation
// error aborts the whole run and blocks retries for a few hours
// instead of burning calls on every cron. Observed 25 Dec 2026:
// the allocation behaves like a rolling 24-hour window, not a
// 00:00 UTC reset — the previous day's ~12,203-neuron preview burn
// still counted the next morning, then aged out during the day.
// So the guard expires after 3 hours and a later retry may succeed
// the same day; a fresh 4006 re-arms it.
//
// Neuron rates per million tokens (Cloudflare Workers AI pricing,
// verified 2026-12-28). Estimates use chars/4 as the token proxy.
export const DAILY_FREE_NEURONS = 10_000;

// Model choice surveyed 2026-12-28 against the full Workers AI
// text-generation catalogue (27 current models; paid-only and
// deprecated excluded), rates re-verified the same day from the
// catalogue prices ($0.011 per 1,000 neurons): Gemma 4 26B A4B
// curator (9,091/27,273 neurons per M tokens — cheap enough that
// repair, two reviewers, two revision rounds, a full failed retry
// and the weekly trial all fit the ~5,000/day envelope),
// GPT-OSS-120B reasoning-low as fallback curator and
// second reviewer (31,818/68,182; as primary curator its worst
// case cannot fit the envelope with a full retry), Mistral Small
// first reviewer — GLM-4.7-Flash and GPT-OSS-20B reviewers
// hallucinated category rules in preview, and Qwen3.8 27B
// (40,909/290,909) / Llama 3.3 70B (26,668/204,805) output rates
// price a repair+revision pipeline out of the envelope.
export const CURATOR_MODEL = "@cf/google/gemma-4-26b-a4b-it";
export const FALLBACK_MODEL = "@cf/openai/gpt-oss-120b";
export const REVIEWER_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";
// Second reviewer: a third family (OpenAI vs Google curator vs
// Mistral first reviewer) so no model grades its own homework.
// Skipped when the fallback curator ran — GPT-OSS would be
// reviewing itself.
export const REVIEWER2_MODEL = FALLBACK_MODEL;

// Per-model request extras: reasoning off/low for latency (see
// header — thinking-on/medium timed out in preview); quality comes
// from the rich prompt, deeper pool and review rounds instead.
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

// Hard caps that keep the worst day (repair + revision + both
// reviewers + one full failed retry + weekly trial) inside the
// ~5,000-neuron envelope (see README budget table).
export const PROMPT_BUDGET_CHARS = 36_000;
export const CURATOR_MAX_TOKENS = 6_000;
export const REVIEWER_MAX_TOKENS = 2_000;
export const REVIEWER2_MAX_TOKENS = 2_500;
export const TRIAL_MAX_TOKENS = 2_500;
// Reviewer prompt size at caps (draft + 20 unchosen with README
// intros), used by the estimate gate below.
export const REVIEW_PROMPT_CHARS = 14_000;

import type { AiCallEstimate } from "./types";
export type { AiCallEstimate };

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

// Projected cost of a preview/curation run before spending
// anything (the estimate gate): typical = curator + both
// reviewers, clean verdicts, no revision (a revision day adds a
// revision + second review round, ~+450); worstCase = every cap
// maxed on the Gemma path (curator + one repair + two full
// review/revision rounds). A full failed retry and the weekly
// trial on top stay inside ~5,000 (README table); the GPT-OSS
// fallback path is bounded separately there.
export function projectedRunEstimate(promptChars: number) {
  const curator = estimateNeurons(CURATOR_MODEL, promptChars, 2_200);
  const reviewer = estimateNeurons(REVIEWER_MODEL, REVIEW_PROMPT_CHARS, 600);
  const reviewer2 = estimateNeurons(REVIEWER2_MODEL, REVIEW_PROMPT_CHARS, 950);
  const reviewRoundWorst = [
    estimateNeurons(REVIEWER_MODEL, REVIEW_PROMPT_CHARS, REVIEWER_MAX_TOKENS),
    estimateNeurons(REVIEWER2_MODEL, REVIEW_PROMPT_CHARS, REVIEWER2_MAX_TOKENS),
    estimateNeurons(CURATOR_MODEL, promptChars + 9_000, CURATOR_MAX_TOKENS),
  ].reduce((sum, c) => sum + c.estNeurons, 0);
  const worst =
    estimateNeurons(CURATOR_MODEL, promptChars, CURATOR_MAX_TOKENS).estNeurons +
    estimateNeurons(CURATOR_MODEL, promptChars + 2_000, CURATOR_MAX_TOKENS).estNeurons +
    reviewRoundWorst * 2;
  return {
    dailyFreeNeurons: DAILY_FREE_NEURONS,
    promptChars,
    typicalNeurons:
      curator.estNeurons + reviewer.estNeurons + reviewer2.estNeurons,
    worstCaseNeurons: worst,
    // Weekly trial generation, now accounted like every other
    // call (candidate 1): one Gemma call at trial caps typical,
    // plus a GPT-OSS fallback call worst case. Included in the
    // README worst-day table; asserted in tests.
    trialTypicalNeurons:
      estimateNeurons(CURATOR_MODEL, 12_000, 900).estNeurons,
    trialWorstNeurons:
      estimateNeurons(CURATOR_MODEL, 14_000, TRIAL_MAX_TOKENS).estNeurons +
      estimateNeurons(FALLBACK_MODEL, 14_000, TRIAL_MAX_TOKENS).estNeurons,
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
