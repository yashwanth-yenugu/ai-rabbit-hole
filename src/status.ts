// Public pipeline status (Day 6): turns the structured run records
// in KV into the sanitised view served at /status and /api/status.
// Raw error strings and the reviewer verdict stay in /health (the
// owner's debugging surface); the public page gets plain-language
// outcomes only, derived from the result/stage, never copied text.
import { displayDate, istToday } from "./dates";
import type { Drop, DropSummary, RefreshStatus, Trial } from "./types";

// Scheduled attempts in IST (cloudflare.config.ts holds the UTC
// cron expressions; keep the two in sync). India has no DST, so a
// fixed +05:30 offset is exact.
export const SCHEDULE_IST = ["08:50", "09:50", "10:20", "12:30"] as const;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// The next scheduled attempt strictly after `now`.
export function nextScheduledRun(now: Date): Date {
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  for (let day = 0; day < 2; day++) {
    for (const time of SCHEDULE_IST) {
      const [h, m] = time.split(":").map(Number);
      const candidateIst = Date.UTC(
        istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate() + day, h, m,
      );
      const candidate = new Date(candidateIst - IST_OFFSET_MS);
      if (candidate.getTime() > now.getTime()) return candidate;
    }
  }
  throw new Error("unreachable: no scheduled run in two days");
}

const istFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

// "27 Dec 2026, 10:20 IST" — every public run time is IST, labelled.
export function formatIst(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return Number.isNaN(d.getTime()) ? "unknown time" : `${istFormat.format(d)} IST`;
}

const MODEL_LABELS: Record<string, string> = {
  "@cf/google/gemma-4-26b-a4b-it": "Gemma 4 26B A4B",
  "@cf/openai/gpt-oss-120b": "GPT-OSS-120B",
  "@cf/meta/llama-4-scout-17b-16e-instruct": "Llama 4 Scout 17B",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": "Llama 3.3 70B",
  "@cf/mistralai/mistral-small-3.1-24b-instruct": "Mistral Small 3.1",
};
export const modelLabel = (model: string): string =>
  MODEL_LABELS[model] ?? model.replace(/^@cf\//, "");

export const RESULT_LABELS: Record<RefreshStatus["result"], string> = {
  "published": "Published",
  "already-published": "Already published",
  "allocation-exhausted": "AI allocation exhausted",
  "awaiting-ai-binding": "Waiting for AI binding",
  "error": "Run failed",
};

// Plain-language detail for one run. Built only from structured
// fields; `error` and `review` are deliberately never read here.
export function runDetail(run: RefreshStatus): string {
  switch (run.result) {
    case "published": {
      const parts = [
        `${run.finds ?? run.serving?.finds ?? "?"} finds published`,
        run.candidatesSelected !== undefined
          ? `from ${run.candidatesSelected} candidates considered` : "",
        run.model ? `curated by ${modelLabel(run.model)}` : "",
        run.estNeurons !== undefined ? `~${run.estNeurons} neurons (est.)` : "",
      ].filter(Boolean);
      return parts.join(" · ");
    }
    case "already-published":
      return `That day's drop was already live${run.serving ? ` (${run.serving.finds} finds)` : ""}; no AI call made.`;
    case "allocation-exhausted":
      return run.skipped
        ? `Skipped without AI calls while the free daily allocation recovers${run.guardExpiresAt ? `; a retry may run after ${formatIst(run.guardExpiresAt)}` : ""}. The previous drop stayed live.`
        : "The free daily Workers AI allocation ran out mid-run. The previous drop stayed live and later retries are scheduled.";
    case "awaiting-ai-binding":
      return "The Workers AI binding was unavailable, so nothing was gathered or published.";
    case "error": {
      const stage = run.stage === "gather" ? "while gathering candidates"
        : run.stage === "curate" ? "while curating with Workers AI"
        : run.stage === "publish" ? "while publishing the drop"
        : "before publishing";
      const sources = run.sourcesFailed
        ? ` (${run.sourcesFailed} source${run.sourcesFailed === 1 ? "" : "s"} unreachable)` : "";
      return `Failed ${stage}${sources}. The previous drop stayed live and later retries are scheduled.`;
    }
  }
}

// The sanitised run shape /api/status returns and /status renders.
export interface PublicRun {
  at: string; // when the attempt started (startedAt, else legacy `at`)
  date: string;
  result: RefreshStatus["result"];
  label: string;
  detail: string;
  finds?: number;
  pick?: string;
  model?: string;
  estNeurons?: number;
  candidatesSelected?: number;
  durationMs?: number;
  skipped?: boolean;
  guardExpiresAt?: string;
  serving?: { isoDate: string; finds: number };
}

export function publicRun(run: RefreshStatus): PublicRun {
  return {
    at: run.startedAt ?? run.at,
    date: run.date,
    result: run.result,
    label: RESULT_LABELS[run.result] ?? run.result,
    detail: runDetail(run),
    ...(run.finds !== undefined ? { finds: run.finds } : {}),
    ...(run.pick ? { pick: run.pick } : {}),
    ...(run.model ? { model: modelLabel(run.model) } : {}),
    ...(run.estNeurons !== undefined ? { estNeurons: run.estNeurons } : {}),
    ...(run.candidatesSelected !== undefined
      ? { candidatesSelected: run.candidatesSelected } : {}),
    ...(run.durationMs !== undefined ? { durationMs: run.durationMs } : {}),
    ...(run.skipped ? { skipped: true } : {}),
    ...(run.guardExpiresAt ? { guardExpiresAt: run.guardExpiresAt } : {}),
    ...(run.serving ? { serving: run.serving } : {}),
  };
}

export interface PipelineStatus {
  state: "live-today" | "serving-latest" | "not-published-yet";
  headline: string;
  summary: string;
  serving: { isoDate: string; date: string; finds: number; seed: boolean; isToday: boolean };
  nextRunAt: string;
  scheduleIst: readonly string[];
  archiveDrops: number;
  trial: { name: string; generatedAt: string; demo: string | null; stale: boolean };
  runs: PublicRun[];
}

// Derive the whole public view from what is actually stored. The
// headline follows the serving drop's date against today (IST) —
// the same honesty rule as the home page label — never the last
// run's result alone: a failed retry after a successful publish
// still means today's drop is live.
export function pipelineStatus(opts: {
  drop: Drop;
  archive: DropSummary[];
  runs: RefreshStatus[];
  trial: Trial;
  now?: Date;
}): PipelineStatus {
  const now = opts.now ?? new Date();
  const today = istToday(now);
  const isToday = opts.drop.isoDate === today && !opts.drop.seed;
  const next = nextScheduledRun(now);
  const last = opts.runs[0];
  const state = isToday ? "live-today"
    : opts.drop.seed ? "not-published-yet" : "serving-latest";
  const headline = state === "live-today" ? "Today's drop is live"
    : state === "serving-latest" ? "Serving the latest drop"
    : "No drop published yet";
  const findCount = `${opts.drop.finds.length} find${opts.drop.finds.length === 1 ? "" : "s"}`;
  const summary = state === "live-today"
    ? `${opts.drop.date}'s drop (${findCount}) published this morning. The next scheduled check is ${formatIst(next)}; it does nothing if the drop is already live.`
    : state === "serving-latest"
      ? `Today's drop (${displayDate(today)}) has not published yet, so ${opts.drop.date}'s drop (${findCount}) stays live — the page never goes blank.${last ? ` Last attempt: ${RESULT_LABELS[last.result] ?? last.result}.` : ""} Next scheduled attempt: ${formatIst(next)}.`
      : `The first drop has not published yet. Next scheduled attempt: ${formatIst(next)}.`;
  return {
    state,
    headline,
    summary,
    serving: {
      isoDate: opts.drop.isoDate, date: opts.drop.date,
      finds: opts.drop.finds.length, seed: Boolean(opts.drop.seed), isToday,
    },
    nextRunAt: next.toISOString(),
    scheduleIst: SCHEDULE_IST,
    archiveDrops: opts.archive.length,
    trial: {
      name: opts.trial.name,
      generatedAt: opts.trial.generatedAt,
      demo: opts.trial.demo?.kind ?? null,
      stale: Boolean(opts.trial.stale),
    },
    runs: opts.runs.map(publicRun),
  };
}
