// Preview diagnostics behind the curation seam (architecture
// candidate 7, 30 Dec 2026): the local-only dry run used to
// re-implement 76 lines of pipeline in the HTTP layer, forcing
// curator internals public. Now preview is a diagnostic mode of
// the curation module — same selection, same curator, same
// composition checks as production, so diagnostics cannot drift
// from the pipeline they diagnose. index.ts only gates the route
// and serialises the result.
//
// Neuron discipline (24 Dec 2026): previews consume the SAME
// free allocation as production. Default is estimate-only (no AI
// call); a real preview requires explicit confirmRealAi:true.
import { BANNED_FILLER, buildPrompt, compositionIssues, workersAiCurator } from "./curator";
import { isAllocationError, projectedRunEstimate } from "./budget";
import { isValidIsoDate, istToday } from "./dates";
import { selectCandidates } from "./refresh";
import type { Candidate, Env } from "./types";

export interface PreviewBody {
  candidates?: unknown;
  excludeUrls?: unknown;
  isoDate?: unknown;
  confirmRealAi?: unknown;
}

export interface PreviewResult {
  status: number;
  body: Record<string, unknown>;
}

const counts = (items: { source: string }[]) =>
  Object.fromEntries([...new Set(items.map((i) => i.source))]
    .map((src) => [src, items.filter((i) => i.source === src).length]));

function sanitiseCandidates(raw: unknown): Candidate[] {
  const rows = Array.isArray(raw) ? raw.slice(0, 200) : [];
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
  return rows.map((r) => {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    return {
      title: str(o.title, 200), url: str(o.url, 500), source: str(o.source, 100),
      signal: str(o.signal, 90), description: str(o.description, 220),
      ...(str(o.readmeIntro, 600) ? { readmeIntro: str(o.readmeIntro, 600) } : {}),
      ...(str(o.install, 220) ? { install: str(o.install, 220) } : {}),
      // Sanitised in the curator (metaFrom) before anything stores it.
      ...(o.meta && typeof o.meta === "object" ? { meta: o.meta as Candidate["meta"] } : {}),
    };
  }).filter((x) => x.title && x.url && x.source);
}

export async function previewCuration(
  ai: Env["AI"], body: PreviewBody, now: Date = new Date(),
): Promise<PreviewResult> {
  const all = sanitiseCandidates(body.candidates);
  const exclude = new Set(
    (Array.isArray(body.excludeUrls) ? body.excludeUrls : [])
      .filter((u): u is string => typeof u === "string").slice(0, 500),
  );
  // IST day (candidate 6: was UTC date, wrong before 05:30 IST).
  const isoDate = typeof body.isoDate === "string" && isValidIsoDate(body.isoDate)
    ? body.isoDate : istToday(now);
  const candidates = selectCandidates(all, exclude);
  const neuronEstimate = projectedRunEstimate(buildPrompt(candidates, isoDate).length);
  const base = {
    preview: true, published: false, isoDate, neuronEstimate,
    gathered: all.length, excludedUrls: exclude.size,
    selected: candidates.length, selectedBySource: counts(candidates),
  };
  if (body.confirmRealAi !== true) {
    return { status: 200, body: {
      ...base, estimateOnly: true,
      hint: "No AI call made. Re-send with confirmRealAi:true to run a real preview (spends production allocation).",
    } };
  }
  try {
    const { finds, model, review, usage } =
      await workersAiCurator(ai).curate(candidates, isoDate);
    const fillerHits = finds.flatMap((f) =>
      BANNED_FILLER.filter((b) =>
        `${f.hook} ${f.why} ${f.tryThis}`.toLowerCase().includes(b))
        .map((b) => ({ title: f.title, phrase: b })));
    return { status: 200, body: {
      ...base, model, review,
      neuronEstimate: { ...neuronEstimate, actualCalls: usage?.calls ?? [],
        actualEstNeurons: usage?.totalEstNeurons ?? null },
      finds,
      categoryCounts: Object.fromEntries(
        [...new Set(finds.map((f) => f.category))]
          .map((cat) => [cat, finds.filter((f) => f.category === cat).length])),
      sourceCounts: counts(finds),
      compositionIssues: compositionIssues(finds, candidates),
      fillerHits,
    } };
  } catch (err) {
    return { status: 502, body: {
      ...base,
      ...(isAllocationError(err) ? { result: "allocation-exhausted" } : {}),
      error: String((err as Error)?.message || err).slice(0, 500),
    } };
  }
}
