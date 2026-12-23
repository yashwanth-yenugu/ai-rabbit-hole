// Local full-chain test: mocked KV + Workers AI, real candidate
// gathering from the public sources. Run via `npm test` (tsx loads
// the TypeScript Worker directly). Must pass before any deploy.
import worker from "../src/index.ts";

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
console.log("ALL LOCAL TESTS PASSED");
