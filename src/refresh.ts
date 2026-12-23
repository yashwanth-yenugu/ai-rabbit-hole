// The refresh module: autonomous daily curation policy, deep behind a
// small interface. createRefresher(deps) is the test surface — sources,
// curator, store and clock are adapter seams (see types.ts). Production
// wiring is refresh(env); tests wire fakes and exercise failure paths
// without network. Gathering policy (dedupe, caps, partial failure),
// idempotency and status recording live here and nowhere else.
import { workersAiCurator } from "./curator";
import { displayDate, istToday } from "./dates";
import { productionSources } from "./sources";
import { kvStore } from "./store";
import type {
  Candidate, CandidateSource, Curator, DropStore, Env, RefreshStatus,
} from "./types";

export interface RefreshDeps {
  sources: CandidateSource[];
  curator: Curator | null; // null when the AI binding is absent
  store: DropStore;
  clock?: () => Date;
}

export async function gatherCandidates(
  sources: CandidateSource[], now: Date,
): Promise<Candidate[]> {
  const settled = await Promise.allSettled(sources.map((s) => s.gather(now)));
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  const sourceErrors: string[] = [];
  for (const r of settled) {
    if (r.status !== "fulfilled") {
      sourceErrors.push(String((r.reason as Error)?.message || r.reason).slice(0, 120));
      continue;
    }
    for (const c of r.value) {
      if (!c.title || !c.url || seen.has(c.url)) continue;
      seen.add(c.url);
      candidates.push(c);
    }
  }
  if (candidates.length < 12 && sourceErrors.length) {
    throw new Error("only " + candidates.length + " candidates; source errors: " + sourceErrors.join(" | "));
  }
  return candidates.slice(0, 30).map((c) => ({
    ...c,
    signal: c.signal.slice(0, 90),
    description: c.description.slice(0, 150),
  }));
}

export function createRefresher(deps: RefreshDeps): () => Promise<RefreshStatus> {
  const clock = deps.clock ?? (() => new Date());
  return async function runRefresh(): Promise<RefreshStatus> {
    const now = clock();
    const today = istToday(now);
    const status: RefreshStatus = { at: now.toISOString(), date: today, result: "error" };
    try {
      const latest = await deps.store.latest();
      if (latest && latest.isoDate === today) {
        status.result = "already-published";
      } else if (!deps.curator) {
        status.result = "awaiting-ai-binding";
      } else {
        const candidates = await gatherCandidates(deps.sources, now);
        if (candidates.length < 12) {
          throw new Error("only " + candidates.length + " candidates gathered");
        }
        const { finds, model } = await deps.curator.curate(candidates, today);
        await deps.store.publish({
          isoDate: today, date: displayDate(today), finds, model,
          generatedAt: clock().toISOString(),
        });
        status.result = "published";
        status.finds = finds.length;
        status.pick = finds[0].title;
        status.model = model;
      }
    } catch (err) {
      status.result = "error";
      status.error = String((err as Error)?.message || err).slice(0, 300);
    }
    await deps.store.recordStatus(status);
    console.log("rabbit-hole refresh", JSON.stringify(status));
    return status;
  };
}

// Production wiring: real adapters behind the same interface.
export function refresh(env: Env): Promise<RefreshStatus> {
  return createRefresher({
    sources: productionSources,
    curator: env.AI ? workersAiCurator(env.AI) : null,
    store: kvStore(env.RABBIT_HOLE),
  })();
}

export { currentDrop } from "./store";
