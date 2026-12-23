// Local tests, run via `npm test` (tsx loads the TypeScript Worker
// directly). Two layers: interface tests with fake adapters for the
// failure paths, then the full scheduled chain with mocked KV/AI and
// real candidate gathering. CI runs this before every deploy.
import worker from "../src/index.ts";

// --- Interface tests: createRefresher with fake adapters (no network) ---
// The interface is the test surface: failure paths that used to need a
// production cron run are exercised here through fakes.
import { createRefresher } from "../src/refresh.ts";
import { workersAiCurator } from "../src/curator.ts";

const assertEq = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } };
const fakeCandidates = (n, prefix = "c") => Array.from({ length: n }, (_, i) => ({
  title: `${prefix}${i}`, url: `https://example.com/${prefix}${i}`,
  source: "example.com", signal: "s", description: "d",
}));
const fakeStore = () => {
  let drop = null, status = null;
  return {
    latest: async () => drop,
    publish: async (d) => { drop = d; },
    recordStatus: async (s) => { status = s; },
    lastStatus: async () => status,
    get drop() { return drop; },
  };
};
const okCurator = {
  curate: async (candidates) => ({
    model: "fake-model",
    finds: candidates.slice(0, 12).map((c, i) => ({
      category: "Dev tool", featured: i === 0, title: c.title,
      hook: "h", why: "w", tryThis: "t", source: c.source, url: c.url,
    })),
  }),
};
const fixedClock = () => new Date("2026-12-24T04:00:00Z"); // 09:30 IST

// Partial source failure still publishes.
{
  const store = fakeStore();
  const run = createRefresher({
    sources: [
      { name: "down", gather: async () => { throw new Error("boom"); } },
      { name: "up", gather: async () => fakeCandidates(15) },
    ],
    curator: okCurator, store, clock: fixedClock,
  });
  const st = await run();
  assertEq(st.result === "published" && store.drop.finds.length === 12, "partial source failure publishes");
  // Idempotency: second run same IST day does nothing.
  const st2 = await run();
  assertEq(st2.result === "already-published", "idempotent second run");
}
// All sources down: error status, nothing published.
{
  const store = fakeStore();
  const run = createRefresher({
    sources: [{ name: "down", gather: async () => { throw new Error("boom"); } }],
    curator: okCurator, store, clock: fixedClock,
  });
  const st = await run();
  assertEq(st.result === "error" && st.error.includes("source errors"), "all sources down errors with detail");
  assertEq(store.drop === null, "nothing published on failure");
}
// Workers AI curator: first model empty, second model answers; invalid
// finds (unknown URL, bad category) are filtered by validation.
{
  const candidates = fakeCandidates(15);
  let calls = 0;
  const ai = {
    run: async () => {
      calls++;
      if (calls === 1) return { response: "" };
      const finds = candidates.slice(0, 12).map((c) => ({
        category: "Model", title: c.title, hook: "h", why: "w",
        tryThis: "t", source: c.source, url: c.url,
      }));
      finds.push({ category: "Model", title: "invented", hook: "h", why: "w", tryThis: "t", source: "x", url: "https://invented.example/" });
      finds.push({ category: "Nope", title: candidates[0].title, hook: "h", why: "w", tryThis: "t", source: "x", url: candidates[0].url });
      return { response: { finds } };
    },
  };
  const { finds, model } = await workersAiCurator(ai).curate(candidates, "2026-12-24");
  assertEq(calls === 2 && model.includes("8b"), "AI fallback to second model");
  assertEq(finds.length === 12 && finds[0].featured, "validation filters invented finds");
}
console.log("INTERFACE TESTS PASSED");



const kv = new Map();
const env = {
  RABBIT_HOLE: {
    get: async (k) => kv.get(k) ?? null,
    put: async (k, v) => { kv.set(k, v); },
  },
  AI: {
    run: async (model, input) => {
      console.log("Workers AI mock called:", model, "prompt chars:", input.messages[0].content.length);
      // Echo back a valid drop built from the first candidates in the prompt
      const prompt = input.messages[0].content;
      const candidates = JSON.parse(prompt.slice(prompt.indexOf("Candidates:\n") + 12));
      console.log("candidates in prompt:", candidates.length);
      const finds = candidates.slice(0, 12).map((c, i) => ({
        category: "Dev tool", featured: i === 0, title: c.title,
        hook: "Local test hook.", why: "Local test why.", tryThis: "Local test try.",
        source: c.source, url: c.url,
      }));
      return { response: { finds } }; // object form, as Workers AI actually returns
    },
  },
};

let waited;
const ctx = { waitUntil: (p) => { waited = p; } };
const t0 = Date.now();
await worker.scheduled({}, env, ctx);
await waited;
console.log("scheduled run ms:", Date.now() - t0);
console.log("status:", kv.get("status:last-run"));
const drop = JSON.parse(kv.get("drop:latest") || "null");
console.log("drop date:", drop?.date, "finds:", drop?.finds?.length, "model:", drop?.model);
console.log("pick:", drop?.finds?.[0]?.title);

const res = await worker.fetch(new Request("https://futurevest.online/health"), env);
console.log("health:", await res.text());
const home = await worker.fetch(new Request("https://futurevest.online/"), env);
const html = await home.text();
console.log("home status:", home.status, "bytes:", html.length, "linkedin:", html.includes("linkedin.com/in/yashwanth-reddy-yenugu"));

// Assertions: fail loudly (non-zero exit) so CI catches regressions.
const assert = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } };
const status = JSON.parse(kv.get("status:last-run"));
assert(status.result === "published", "scheduled run published, got " + status.result);
assert(drop?.finds?.length === 12, "12 finds published");
const www = await worker.fetch(new Request("https://www.futurevest.online/api/finds?x=1"), env);
assert(www.status === 301 && www.headers.get("location") === "https://futurevest.online/api/finds?x=1", "www -> apex 301");
const missing = await worker.fetch(new Request("https://futurevest.online/nope"), env);
assert(missing.status === 404, "unknown path 404");
// Public-page contract: trial shown WITH demo, filter present,
// identity in the hero (name in <h1> exactly once in visible markup).
assert(html.includes("Trial of the week"), "trial section present");
assert(html.includes('id="demo-slider"') && html.includes('id="demo-after"'), "interactive unslop demo rendered");
assert(html.includes("heydamir/unslop"), "trial names the skill");
assert(html.includes('data-filter="All"') && html.includes('id="showing"'), "category filter rendered");
assert((html.match(/<h1>Yashwanth Reddy<\/h1>/g) || []).length === 1, "identity hero exactly once");
assert(html.includes("How this site works"), "how-it-works section present");
console.log("ALL LOCAL TESTS PASSED");
