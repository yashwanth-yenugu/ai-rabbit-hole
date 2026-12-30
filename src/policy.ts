// Single-source curation composition policy (architecture
// candidate 4, 30 Dec 2026). Quotas used to be restated five
// times — curator prompt, validate() caps (conditional),
// compositionIssues() caps (unconditional), backfill, review
// prompt — and had already diverged: on a thin day repair could
// chase a composition validate() would never enforce. Every
// consumer now derives from COMPOSITION, including the prompt
// text, so prompt-vs-code divergence is impossible by
// construction.
import type { Candidate, Category, Find } from "./types";

export const CATEGORIES: Category[] = [
  "Skill", "Plugin", "Dev tool", "Model", "Read", "Fun",
];

// Dynamic drop size (Yashwanth, 24 Dec 2026: "Why cap to 12?
// Keep it dynamic!"). The count follows candidate quality: at
// least MIN so a thin day still reads as a drop, at most MAX so
// a strong day is generous without becoming a directory listing.
export const COMPOSITION = {
  minFinds: 8,
  maxFinds: 18,
  // Proportional caps as shares of the chosen count.
  shares: { github: 0.5, devTool: 0.4, read: 0.35, model: 0.25 },
  readMinShare: 0.15,
  // Source/category minimums, applied only when candidates exist.
  minimums: [
    { source: "news.ycombinator.com", need: 2 },
    { source: "dev.to", need: 1 },
    { source: "huggingface.co", need: 1 },
  ] as readonly { source: string; need: number }[],
  readMinimum: 2,
} as const;

export const MIN_FINDS = COMPOSITION.minFinds;
export const MAX_FINDS = COMPOSITION.maxFinds;

const shareCap = (share: number, n: number) => Math.max(2, Math.ceil(share * n));
export const capsFor = (n: number) => ({
  github: shareCap(COMPOSITION.shares.github, n),
  devTool: shareCap(COMPOSITION.shares.devTool, n),
  read: shareCap(COMPOSITION.shares.read, n),
  model: shareCap(COMPOSITION.shares.model, n),
});

// Which caps are actually enforceable for this candidate pool.
// A cap only binds when the pool offers an alternative: with no
// non-GitHub candidates a GitHub-heavy drop is unavoidable, and
// with no GitHub candidates Read cannot be trimmed toward tools.
// validate() always knew this; compositionIssues() did not —
// that divergence is the bug this module removes.
export function enforceableCaps(candidates: Candidate[]) {
  return {
    github: candidates.some((c) => c.source !== "github.com"),
    read: candidates.some((c) => c.source === "github.com"),
    devTool: true,
    model: true,
  };
}

// The quota sentence shared by curator, repair and review
// prompts — one wording, derived from the numbers above.
export function compositionPromptText(): string {
  const pct = (share: number) => `${Math.round(share * 100)}%`;
  const mins = COMPOSITION.minimums
    .map((m) => `at least ${m.need} from ${m.source}`).join(", ");
  return `at most half from github.com; at most ${pct(COMPOSITION.shares.devTool)} categorised Dev tool; ` +
    `between ${pct(COMPOSITION.readMinShare)} and ${pct(COMPOSITION.shares.read)} categorised Read ` +
    `(at least ${COMPOSITION.readMinimum} when article candidates exist); ` +
    `at most ${pct(COMPOSITION.shares.model)} categorised Model; ${mins} ` +
    `when candidates from those sources are present`;
}

// Composition problems with a candidate set, checked against
// what candidates actually exist so a thin day still publishes
// (>= MIN fallback in validate). Repair prompts name these.
export function compositionIssues(finds: Find[], candidates: Candidate[]): string[] {
  const issues: string[] = [];
  const avail = (src: string) => candidates.filter((c) => c.source === src).length;
  const have = (src: string) => finds.filter((f) => f.source === src).length;
  for (const m of COMPOSITION.minimums) {
    if (avail(m.source) >= m.need && have(m.source) < m.need)
      issues.push(`need at least ${m.need} find${m.need === 1 ? "" : "s"} from ${m.source}`);
  }
  const articles = avail("news.ycombinator.com") + avail("dev.to");
  if (articles >= COMPOSITION.readMinimum &&
      finds.filter((f) => f.category === "Read").length < COMPOSITION.readMinimum)
    issues.push(`need at least ${COMPOSITION.readMinimum} finds categorised Read (news/articles)`);
  const caps = capsFor(finds.length);
  const enforce = enforceableCaps(candidates);
  if (finds.length < MIN_FINDS || finds.length > MAX_FINDS)
    issues.push(`between ${MIN_FINDS} and ${MAX_FINDS} finds (have ${finds.length})`);
  if (enforce.github && have("github.com") > caps.github)
    issues.push(`at most half the finds from github.com (max ${caps.github} of ${finds.length})`);
  if (finds.filter((f) => f.category === "Dev tool").length > caps.devTool)
    issues.push(`at most 40% categorised Dev tool (max ${caps.devTool} of ${finds.length})`);
  if (enforce.read && finds.filter((f) => f.category === "Read").length > caps.read)
    issues.push(`at most 35% categorised Read (max ${caps.read} of ${finds.length})`);
  if (finds.filter((f) => f.category === "Model").length > caps.model)
    issues.push(`at most 25% categorised Model (max ${caps.model} of ${finds.length})`);
  return issues;
}
