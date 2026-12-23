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
