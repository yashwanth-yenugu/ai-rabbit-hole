// Shared types. Env mirrors the bindings in cloudflare.config.ts
// (RABBIT_HOLE KV namespace, AI Workers AI binding); keep in sync.

export interface Env {
  RABBIT_HOLE: KVNamespace;
  AI: Ai;
}

export type Category = "Skill" | "Plugin" | "Dev tool" | "Model" | "Fun";

export interface Find {
  category: Category;
  featured?: boolean;
  title: string;
  hook: string;
  why: string;
  tryThis: string;
  source: string;
  url: string;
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
}

export interface RefreshStatus {
  at: string;
  date: string;
  result: string;
  finds?: number;
  pick?: string;
  model?: string;
  error?: string;
}

// --- Adapter seams for the refresh module (see refresh.ts) ---
// The interface is the test surface: production wires real adapters
// (public APIs, Workers AI, KV); tests wire fakes.

export interface CandidateSource {
  name: string;
  gather(now: Date): Promise<Candidate[]>;
}

export interface Curator {
  curate(candidates: Candidate[], isoDate: string): Promise<{ finds: Find[]; model: string }>;
}

export interface DropStore {
  latest(): Promise<Drop | null>;
  publish(drop: Drop): Promise<void>;
  recordStatus(status: RefreshStatus): Promise<void>;
  lastStatus(): Promise<RefreshStatus | null>;
}
