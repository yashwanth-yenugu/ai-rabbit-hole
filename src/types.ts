// Shared types. Env mirrors the bindings in cloudflare.config.ts
// (RABBIT_HOLE KV namespace, AI Workers AI binding); keep in sync.

export interface Env {
  RABBIT_HOLE: KVNamespace;
  AI: Ai;
  // Local-only dry-run gate for POST /__preview/curate. Set ONLY in
  // .dev.vars (gitignored) for `cf dev`; never in cloudflare.config.ts,
  // so production always 404s the preview route.
  PREVIEW_CURATE?: string;
}

export type Category = "Skill" | "Plugin" | "Dev tool" | "Model" | "Read" | "Fun";

// Card metadata (Day 3): facts reported by the source itself at
// gather time — never written by the curator model, so a star count
// or licence on a card is the source's own number, as of the drop
// date. Every field is optional; a card shows only what its source
// actually reported.
export interface FindMeta {
  stars?: number;      // GitHub stargazers
  language?: string;   // GitHub primary language
  license?: string;    // SPDX id (GitHub) or license tag (Hugging Face)
  likes?: number;      // Hugging Face likes
  downloads?: number;  // Hugging Face downloads
  task?: string;       // Hugging Face pipeline tag
  points?: number;     // Hacker News points
  comments?: number;   // Hacker News comments
  reactions?: number;  // DEV reactions
}

export interface Find {
  category: Category;
  featured?: boolean;
  title: string;
  hook: string;
  why: string;
  tryThis: string;
  source: string;
  url: string;
  meta?: FindMeta;
  // Exact install command from the candidate's README, for the
  // one-click copy button. Absent when the README gave none —
  // never invented.
  install?: string;
}

export interface Drop {
  isoDate: string;
  date: string;
  finds: Find[];
  model?: string;
  generatedAt?: string;
  seed?: boolean;
}

export interface Candidate {
  title: string;
  url: string;
  source: string;
  signal: string;
  description: string;
  // Optional grounding for the curator prompt, fetched from the
  // candidate's own README/model card. Truncated; absent on failure.
  readmeIntro?: string;
  install?: string;
  meta?: FindMeta;
}

// One row of the public archive index (/drops): enough to choose a
// day without fetching the whole drop. `featured` is the drop's
// "Start here" find title, when it has one.
export interface DropSummary {
  isoDate: string;
  date: string;
  finds: number;
  featured?: string;
}

// One published find flattened with its drop's date (Day 8): the
// archive search index is a list of these, so searching every drop
// ever published is one KV read instead of one read per day.
export interface ArchiveEntry {
  isoDate: string;
  date: string;
  find: Find;
}

export type RefreshResult =
  | "published"
  | "already-published"
  | "allocation-exhausted"
  | "awaiting-ai-binding"
  | "error";

// Structured run metadata (Day 6). One record per scheduled attempt,
// retained as a short history (see store.ts) and shown, sanitised,
// on the public /status page. `at`/`date`/`result` keep their
// original meaning for the allocation guard and /health consumers:
// on a guard skip `at` stays the original exhaustion time (so the
// guard never re-arms) while `startedAt` records when the skipped
// attempt actually happened.
export interface RefreshStatus {
  at: string;
  date: string; // IST day the run was for
  result: RefreshResult;
  runId?: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  trigger?: "scheduled" | "manual";
  cron?: string; // cron expression that fired, when scheduled
  // Stage the run reached (or failed in): gather -> curate -> publish.
  stage?: "check" | "gather" | "curate" | "publish";
  // True when the allocation guard skipped the attempt without
  // gathering or AI calls; guardExpiresAt says when a retry may run.
  skipped?: boolean;
  guardExpiresAt?: string;
  candidatesGathered?: number;
  candidatesSelected?: number;
  sourcesFailed?: number;
  aiCalls?: number;
  finds?: number;
  pick?: string;
  model?: string;
  review?: string; // reviewer verdict summary, status only, never rendered
  failover?: string; // why an earlier curator model/attempt failed, /health only
  error?: string; // raw detail for /health only, never on /status
  // The drop left serving after this run, so a failed morning still
  // records exactly what stayed live.
  serving?: { isoDate: string; finds: number };
  // UTC day the free Workers AI allocation was exhausted (4006),
  // informational; the guard itself expires 3h after `at`.
  allocationDate?: string;
  // Estimated neurons the run spent (chars/4 x published rates).
  estNeurons?: number;
}

// --- Adapter seams for the refresh module (see refresh.ts) ---
// The interface is the test surface: production wires real adapters
// (public APIs, Workers AI, KV); tests wire fakes.

export interface CandidateSource {
  name: string;
  gather(now: Date): Promise<Candidate[]>;
}

// One accounted Workers AI call (see ai.ts). Lives in types so
// neither curator nor trial imports budget just for the shape.
export interface AiCallEstimate {
  role: string;
  model: string;
  promptChars: number;
  estInputTokens: number;
  estOutputTokens: number;
  estNeurons: number;
}

export interface Curator {
  curate(candidates: Candidate[], isoDate: string): Promise<{
    finds: Find[]; model: string; review?: string; failover?: string;
    usage?: { calls: AiCallEstimate[]; totalEstNeurons: number };
  }>;
}

export interface DropStore {
  latest(): Promise<Drop | null>;
  // The drop published on one IST day, for its /drops/YYYY-MM-DD
  // permalink. Null for a malformed date or a day with no drop.
  byDate(isoDate: string): Promise<Drop | null>;
  // Every published drop as an archive summary, newest first.
  archive(): Promise<DropSummary[]>;
  // The newest `limit` published drops in full, newest first —
  // the Atom feed's source. Corrupt/absent days are skipped, and
  // the seed fallback is never included (it is not published).
  recent(limit: number): Promise<Drop[]>;
  // Every published find as a search entry, newest drop first.
  // Cached in KV and reconciled against the archive day set, like
  // the archive index; the seed fallback is never included.
  searchIndex(): Promise<ArchiveEntry[]>;
  // Archive summaries + search entries from ONE reconciliation
  // pass (the /drops page needs both; reading them separately
  // reconciled the archive twice).
  archiveSearch(): Promise<{ summaries: DropSummary[]; entries: ArchiveEntry[] }>;
  // URLs published in the `days` drops before `todayIso` (cross-day
  // dedupe: a find never repeats within a week).
  recentUrls(todayIso: string, days: number): Promise<Set<string>>;
  publish(drop: Drop): Promise<void>;
  recordStatus(status: RefreshStatus): Promise<void>;
  lastStatus(): Promise<RefreshStatus | null>;
  // Recent runs, newest first (capped in the adapter). Falls back
  // to the single last-run record for history recorded before
  // Day 6, so /status is never blank while a last run exists.
  runHistory(): Promise<RefreshStatus[]>;
}

// --- Weekly trial (see trial.ts) ---
// DemoSpec is structured data from Workers AI, validated in trial.ts
// and rendered by trusted templates in render.ts. Never raw code.
export type DemoSpec =
  | { kind: "before-after"; instruction: string; beforeKicker?: string; beforeTitle: string; beforeBody: string; beforeCta: string; afterKicker?: string; afterTitle: string; afterBody: string; afterCta: string }
  | { kind: "playground"; instruction: string; inputLabel: string; sample: string; transform: "slugify" | "word-count" | "reverse-words" | "title-case" | "shout" | "reading-time"; outputLabel: string }
  | { kind: "quiz"; instruction: string; question: string; options: string[]; answerIndex: number; explanation: string }
  | { kind: "stepper"; instruction: string; steps: string[] }
  | { kind: "tiers"; instruction: string; sliderLabel: string; tiers: string[] };

export interface Trial {
  name: string;
  url: string;
  what: string;
  verdict: string;
  verdictBy: "yashwanth" | "workers-ai";
  verdictWhy?: string;
  // Absent until Workers AI generates one. Never hand-written:
  // no seed/example demo exists anywhere (Yashwanth, 25 Dec 2026).
  demo?: DemoSpec;
  generatedAt: string;
  // IST Monday (YYYY-MM-DD) of the week this trial belongs to.
  // Rotation is week-based, not age-based: a trial from last week
  // is stale on Monday however recently it was generated. Absent
  // on trials stored before 28 Dec 2026 — those count as stale
  // once, so they rotate under the week rule instead of lingering.
  weekOf?: string;
  model?: string;
  seed?: boolean;
  promptVersion?: number;
  // Set on read when a generated demo is past its prompt version /
  // week and regeneration is pending. It keeps serving meanwhile.
  stale?: boolean;
  // Honesty label: whether generation followed the tool's own
  // published instructions (fetched README/SKILL.md) or only its
  // listing. The tool itself is never run by the Worker.
  instructionsSource?: "tool-instructions" | "listing-only";
  // Neuron accounting for the generation that produced this
  // trial (candidate 1: trial spend counts in the daily budget).
  estNeurons?: number;
  aiCalls?: number;
}

// Trial persistence seam (candidate 3): KV keys for the trial,
// its attempt gate and its status live behind this interface in
// store.ts; trial.ts never touches raw KV or status keys.
export interface TrialStore {
  read(): Promise<Trial | null>;
  save(trial: Trial, istDate: string): Promise<void>;
  recordStatus(status: Record<string, unknown>): Promise<void>;
  // True while a 4006 recorded by either the daily refresh or a
  // trial attempt is inside the allocation guard window.
  allocationGuarded(now: Date): Promise<boolean>;
  lastAttempt(): Promise<{ at: string; version: number } | null>;
  recordAttempt(at: Date, version: number): Promise<void>;
}
