// Local tests, run via `npm test` (tsx loads the TypeScript Worker
// directly). Two layers: interface tests with fake adapters for the
// failure paths, then the full scheduled chain with mocked KV/AI and
// real candidate gathering. CI runs this before every deploy.
import worker from "../src/index.ts";

// --- Interface tests: createRefresher with fake adapters (no network) ---
// The interface is the test surface: failure paths that used to need a
// production cron run are exercised here through fakes.
import { createRefresher } from "../src/refresh.ts";
import { workersAiCurator, buildPrompt, validate, BANNED_FILLER } from "../src/curator.ts";
import { extractReadme } from "../src/sources.ts";

const assertEq = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } };
const fakeCandidates = (n, prefix = "c") => Array.from({ length: n }, (_, i) => ({
  title: `${prefix}${i}`, url: `https://example.com/${prefix}${i}`,
  source: "example.com", signal: "s", description: "d",
}));
const fakeStore = () => {
  let drop = null, status = null;
  const runs = [];
  return {
    latest: async () => drop,
    byDate: async (iso) => (drop && drop.isoDate === iso ? drop : null),
    archive: async () => (drop
      ? [{ isoDate: drop.isoDate, date: drop.date, finds: drop.finds.length }]
      : []),
    recent: async (limit) => (drop ? [drop].slice(0, limit) : []),
    searchIndex: async () => (drop ? drop.finds.map((find) => ({ isoDate: drop.isoDate, date: drop.date, find })) : []),
    publish: async (d) => { drop = d; },
    recordStatus: async (s) => { status = s; runs.unshift(s); },
    lastStatus: async () => status,
    runHistory: async () => runs,
    get drop() { return drop; },
    get runs() { return runs; },
  };
};
const okCurator = {
  curate: async (candidates) => ({
    model: "fake-model",
    review: "Clean.",
    usage: { calls: [{ role: "curator" }, { role: "reviewer" }], totalEstNeurons: 403 },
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
    run: async (model, input) => {
      if (input.messages[0].content.includes("You are the editor reviewing"))
        return { response: { verdict: "Clean.", issues: [], dropIssues: [] } };
      calls++;
      if (calls === 1) return { response: "" };
      const finds = candidates.slice(0, 12).map((c, i) => ({
        category: ["Model", "Skill", "Plugin", "Fun"][i % 4], title: c.title, hook: "h", why: "w",
        tryThis: "t", source: c.source, url: c.url,
      }));
      finds.push({ category: "Model", title: "invented", hook: "h", why: "w", tryThis: "t", source: "x", url: "https://invented.example/" });
      finds.push({ category: "Nope", title: candidates[0].title, hook: "h", why: "w", tryThis: "t", source: "x", url: candidates[0].url });
      return { response: { finds } };
    },
  };
  const { finds, model } = await workersAiCurator(ai).curate(candidates, "2026-12-24");
  assertEq(calls === 2 && model.includes("gpt-oss-120b"), "fallback only after invalid Gemma output");
  assertEq(finds.length >= 8 && finds.length <= 18 && finds[0].featured, "validation filters invented finds");
}
// Provider-error retry (30 Dec 2026): Gemma failed before
// inference in production two mornings running (0 tokens) while
// the same prompt succeeded via REST — capacity, not invalid
// output. One retry on provider error; invalid output still falls
// straight through (asserted above); failover reason is recorded.
{
  const candidates = fakeCandidates(15);
  const finds = candidates.slice(0, 10).map((c, i) => ({
    category: ["Skill", "Plugin", "Fun", "Dev tool"][i % 4], title: c.title,
    hook: "h", why: "w", tryThis: "t", source: c.source, url: c.url }));
  let gemmaCalls = 0;
  const ai = { run: async (model, input) => {
    if (input.messages[0].content.includes("You are the editor reviewing"))
      return { response: { verdict: "Clean.", issues: [], dropIssues: [] } };
    if (model.includes("gemma-4")) {
      gemmaCalls++;
      if (gemmaCalls === 1) throw new Error("503 capacity unavailable");
    }
    return { response: { finds } };
  } };
  const out = await workersAiCurator(ai, { retryDelayMs: 0 }).curate(candidates, "2026-12-30");
  assertEq(out.model.includes("gemma-4") && gemmaCalls === 2,
    "provider error retries primary once before fallback");
  assertEq(out.failover && out.failover.includes("503 capacity"),
    "failover reason recorded after retry success");
  // Both attempts fail: fallback curates, reason still recorded.
  const ai2 = { run: async (model, input) => {
    if (input.messages[0].content.includes("You are the editor reviewing"))
      return { response: { verdict: "Clean.", issues: [], dropIssues: [] } };
    if (model.includes("gemma-4")) throw new Error("503 capacity unavailable");
    return { response: { finds } };
  } };
  const out2 = await workersAiCurator(ai2, { retryDelayMs: 0 }).curate(candidates, "2026-12-30");
  assertEq(out2.model.includes("gpt-oss-120b") && out2.failover.includes("attempt 1"),
    "double provider failure falls back with reason recorded");
}
// Gemma/GPT-OSS OpenAI-style choices response parses (thinking-off
// extras are sent per model — thinking-on timed out in preview,
// quality-max via rich prompt + review rounds, 28 Dec 2026).
{
  const candidates = fakeCandidates(15);
  let seenExtras = null;
  const ai = { run: async (model, input) => {
    if (input.messages[0].content.includes("You are the editor reviewing"))
      return { response: { verdict: "Clean.", issues: [], dropIssues: [] } };
    seenExtras = input.chat_template_kwargs;
    const finds = candidates.slice(0, 10).map((c, i) => ({
      category: ["Skill", "Plugin", "Fun", "Dev tool"][i % 4], title: c.title,
      hook: "h", why: "w", tryThis: "t", source: c.source, url: c.url }));
    return { choices: [{ message: { content: JSON.stringify({ finds }) } }] };
  } };
  const { finds, model } = await workersAiCurator(ai).curate(candidates, "2026-12-28");
  assertEq(model.includes("gemma-4") && finds.length >= 8, "choices-format gemma response parses");
  assertEq(seenExtras && seenExtras.enable_thinking === false, "gemma thinking disabled (latency)");
}
// --- Weekly trial pipeline: generation, validation, staleness ---
import { generateTrial, validateDemoSpec, validateVerdictWhy, isStale, istWeekStart, FIRST_TRIAL, readTrial, currentTrial, fetchToolInstructions } from "../src/trial.ts";
{
  // Malicious / oversized / malformed specs are rejected.
  const bad = [
    { kind: "before-after", instruction: "x", beforeTitle: "<script>alert(1)</script>", beforeBody: "b", beforeCta: "c", afterTitle: "a", afterBody: "b", afterCta: "c" },
    { kind: "playground", instruction: "x", inputLabel: "i", sample: "see https://evil.example", transform: "slugify", outputLabel: "o" },
    { kind: "quiz", instruction: "x", question: "q", options: ["a", "b"], answerIndex: 5, explanation: "e" },
    { kind: "stepper", instruction: "x".repeat(7000), steps: ["a", "b"] },
    { kind: "eval-this", instruction: "x" },
  ];
  for (const spec of bad) {
    let threw = false;
    try { validateDemoSpec(spec); } catch { threw = true; }
    assertEq(threw, "rejects bad demo spec: " + spec.kind);
  }
  // Staleness: seed/missing/fresh/old.
  assertEq(isStale(null, new Date()), "missing trial stale");
  assertEq(isStale(FIRST_TRIAL, new Date()), "seed trial stale (triggers first AI demo)");
  assertEq(!isStale({ ...FIRST_TRIAL, seed: false, weekOf: istWeekStart(new Date()), generatedAt: new Date().toISOString() }, new Date()), "fresh trial not stale");
  assertEq(isStale({ ...FIRST_TRIAL, seed: false, weekOf: "2026-11-30", generatedAt: "2026-12-01T00:00:00Z" }, new Date("2026-12-23T00:00:00Z")), "old trial stale");
  // Week-based rotation (28 Dec 2026 regression): a demo generated
  // Sunday is stale Monday, however young; legacy trials without
  // weekOf rotate once even if generated today.
  assertEq(istWeekStart(new Date("2026-12-28T04:20:24Z")) === "2026-12-28", "Monday IST week start");
  assertEq(istWeekStart(new Date("2026-12-27T10:00:00Z")) === "2026-12-21", "Sunday belongs to previous week");
  assertEq(isStale({ ...FIRST_TRIAL, seed: false, weekOf: "2026-12-21", generatedAt: "2026-12-27T10:00:00Z" }, new Date("2026-12-28T04:00:00Z")), "last week's trial stale on Monday");
  assertEq(!isStale({ ...FIRST_TRIAL, seed: false, weekOf: "2026-12-28", generatedAt: "2026-12-28T04:20:24Z" }, new Date("2026-12-28T17:29:00Z")), "this week's trial fresh");
  assertEq(isStale({ ...FIRST_TRIAL, seed: false, generatedAt: "2026-12-28T04:20:24Z" }, new Date("2026-12-28T17:29:00Z")), "legacy trial without weekOf rotates once");
  // Prompt-version bump makes a fresh-but-old-prompt demo stale.
  assertEq(isStale({ ...FIRST_TRIAL, seed: false, promptVersion: 1, generatedAt: new Date().toISOString() }, new Date()), "old prompt-version trial stale");
  // Serving: stale generated demo keeps serving (never seed once a
  // generated demo exists); seed only when KV empty/seed-only. The
  // stale spec below fails v4 quality gates but must still serve.
  const staleDemo = { kind: "before-after", instruction: "Drag the slider.",
    beforeTitle: "Unlock Revolutionary Invoicing", beforeBody: "Sup",
    beforeCta: "Try Now", afterTitle: "Simplified Invoicing for Freelancers",
    afterBody: "Thin.", afterCta: "Try Now" };
  const staleTrial = { ...FIRST_TRIAL, seed: false, promptVersion: 3,
    generatedAt: "2026-12-23T16:51:59.123Z", demo: staleDemo };
  const kvWith = (v) => ({ RABBIT_HOLE: { get: async () => v } });
  const servedStale = await currentTrial(kvWith(JSON.stringify(staleTrial)));
  assertEq(!servedStale.seed && servedStale.stale === true
    && servedStale.demo.afterTitle === "Simplified Invoicing for Freelancers",
    "stale v3 generated demo served, not seed");
  const servedSeed = await currentTrial(kvWith(null));
  assertEq(servedSeed.seed === true, "seed only when KV empty");
  const servedSeedOnly = await currentTrial(kvWith(JSON.stringify(FIRST_TRIAL)));
  assertEq(servedSeedOnly.seed === true, "seed when KV holds only seed");
  // Self-describing demo copy is rejected (the v1 "Generic UI" failure).
  let bannedThrew = false;
  try { validateDemoSpec({ kind: "before-after", instruction: "Drag.", beforeTitle: "Generic UI", beforeBody: "default AI-generated interface for everyone everywhere today", beforeCta: "original design", afterTitle: "Designed UI", afterBody: "transformed interface with improved design for everyone", afterCta: "new design" }); } catch { bannedThrew = true; }
  assertEq(bannedThrew, "rejects self-describing demo copy");
  // Day 4: sharper After pane enforced in validation. The exact
  // thin copy v3 published live must now be rejected, as must a
  // buzzword After, a vague CTA, and filler verdictWhy; the seed
  // demo (served while v4 regenerates) must pass its own gates.
  const rejects = (spec) => { try { validateDemoSpec(spec); return false; } catch { return true; } };
  assertEq(rejects({ kind: "before-after", instruction: "Drag the slider to see the transformation of the landing page hero for InvoicePro, an invoicing tool for freelancers", beforeTitle: "Unlock Revolutionary Invoicing", beforeBody: "Supercharge your workflow with cutting-edge technology", beforeCta: "Get Started", afterTitle: "Simplified Invoicing for Freelancers", afterBody: "Create and send invoices in minutes with automated tracking", afterCta: "Try Now" }),
    "rejects the thin v3 After pane that shipped live");
  const sharp = { kind: "before-after", instruction: "Drag the slider to compare both heroes.", beforeKicker: "New and improved, apparently", beforeTitle: "Supercharge Your Invoicing Today!", beforeBody: "Unlock the revolutionary all-in-one platform that takes your billing to the next level, seamlessly.", beforeCta: "Get Started Free", afterKicker: "For freelancers who bill monthly", afterTitle: "Send the invoice, get paid Friday.", afterBody: "Draft, send and track one invoice in two minutes, with a reminder before it is due.", afterCta: "Send your first invoice" };
  assertEq(!rejects(sharp), "accepts a sharp After pane with audience kicker and concrete detail");
  assertEq(rejects({ ...sharp, afterBody: "Our powerful, seamless platform helps every freelancer send invoices and track payments with total confidence every single month." }),
    "rejects buzzwords in the After pane");
  assertEq(rejects({ ...sharp, afterCta: "Try Now" }), "rejects a vague After CTA");
  assertEq(rejects({ ...sharp, afterBody: "Draft, send and track invoices for clients, with reminders, records and reports kept together in one calm place." }),
    "rejects an After body with no concrete detail");
  assertEq(rejects({ ...sharp, afterKicker: "Billing, but better" }), "rejects an After kicker that names no audience");
  assertEq(FIRST_TRIAL.demo === undefined, "no hand-written demo exists, not even as fallback");
  const verdictRejects = (v) => { try { validateVerdictWhy(v); return false; } catch { return true; } };
  assertEq(verdictRejects("It helps to create a deliberate and crafted design for a product's UI"),
    "rejects filler verdictWhy (the v3 live line)");
  assertEq(!verdictRejects("Drag the slider and the redesign explains itself in seconds."),
    "accepts a concrete verdictWhy sentence");
  assertEq(rejects({ kind: "quiz", instruction: "Pick one.", question: "What does it do?", options: ["A", "A", "B"], answerIndex: 0, explanation: "Because the tool transforms the input directly for you." }),
    "rejects duplicate quiz options");
  assertEq(rejects({ kind: "stepper", instruction: "Click through.", steps: ["Install the tool", "Install the tool", "Run it"] }),
    "rejects duplicate stepper steps");

  // Generation with fake AI + KV: first run targets unslop, stores spec.
  const kvMap = new Map();
  const fakeKv = { get: async (k) => kvMap.get(k) ?? null, put: async (k, v) => kvMap.set(k, v) };
  const fakeAi = { run: async () => ({ response: { name: "heydamir/unslop", what: "Turns AI-looking UI into designed UI.", verdict: "Keep", verdictWhy: "Drag the slider and the redesign explains itself in seconds.", demo: { kind: "before-after", instruction: "Drag the slider.", beforeTitle: "Supercharge Your Workflow Today!", beforeBody: "Unlock the revolutionary all-in-one platform that takes your productivity to the next level, seamlessly.", beforeCta: "Get Started Free", afterTitle: "Ship the work, skip the busywork.", afterBody: "Tasks, docs and decisions in one place for small teams — set up in minutes, no migration required.", afterCta: "Start free" } } }) };
  let promptSeen = "";
  const fakeAi2 = { run: async (_m, input) => { promptSeen = input.messages[0].content; return fakeAi.run(); } };
  const fakeFetcher = async (url) => url.includes("SKILL.md")
    ? { ok: true, text: async () => "# unslop skill\nFind the slop first: purple gradients, glows, emoji labels, shouty copy. Then fix pass by pass like a designer redline. ".repeat(4) }
    : { ok: false, text: async () => "" };
  const trial = await generateTrial({ ai: fakeAi2, kv: fakeKv, finds: async () => [], fetcher: fakeFetcher });
  assertEq(promptSeen.includes("tool's OWN published instructions") && promptSeen.includes("purple gradients"), "generation prompt includes fetched tool instructions");
  assertEq(promptSeen.includes("afterKicker names the audience") && promptSeen.includes("never Try Now")
    && promptSeen.includes("not a claim about the trial tool"),
    "v4 prompt demands sharper After pane (kicker, concrete detail, specific CTA)");
  assertEq(trial.instructionsSource === "tool-instructions", "trial labelled as following tool instructions");
  assertEq((await fetchToolInstructions("https://github.com/x/y", async () => { throw new Error("down"); })) === "", "instruction fetch failure falls back empty");
  assertEq(trial.name === "heydamir/unslop" && trial.verdictBy === "yashwanth", "first trial is unslop with his verdict");
  const stored = await readTrial(fakeKv);
  assertEq(stored && stored.demo.kind === "before-after", "trial stored and re-validated from KV");
  // AI returning garbage keeps previous trial (generate throws).
  const badAi = { run: async () => ({ response: { name: "x", what: "w", verdictWhy: "v", demo: { kind: "nope", instruction: "i" } } }) };
  let threw = false;
  try { await generateTrial({ ai: badAi, kv: fakeKv, finds: async () => [{ title: "x", url: "https://example.com", hook: "h", why: "w" }] }); } catch { threw = true; }
  assertEq(threw, "garbage generation throws");
  assertEq((await readTrial(fakeKv)).name === "heydamir/unslop", "previous trial survives failed generation");
  // New week (and legacy no-weekOf): generation picks a NEW tool,
  // never rebuilds last week's (28 Dec 2026 regression).
  const legacy = { ...stored }; delete legacy.weekOf;
  kvMap.set("trial:latest", JSON.stringify(legacy));
  const monday = new Date("2026-12-28T04:00:00Z"); // Mon 09:30 IST
  const rotated = await generateTrial({ ai: fakeAi, kv: fakeKv, clock: () => monday,
    fetcher: async () => ({ ok: false, text: async () => "" }),
    finds: async () => [
      { title: "heydamir/unslop", url: "https://github.com/heydamir/unslop", hook: "h", why: "w", featured: true },
      { title: "acme/newtool", url: "https://example.com/newtool", hook: "h", why: "w" },
    ] });
  assertEq(rotated.name === "acme/newtool" && rotated.weekOf === "2026-12-28"
    && rotated.verdictBy === "workers-ai",
    "new-week generation rotates to a new tool with weekOf set");
  assertEq(!isStale(rotated, monday), "rotated trial fresh in its week");
}

// --- Day 1: categorization, filler ban, README grounding ---
{
  const cands = [
    { title: "acme/meshforge", url: "https://example.com/mesh", source: "github.com",
      signal: "100 stars", description: "3D modeling in the browser",
      readmeIntro: "MeshForge is a browser 3D modeling app.", install: "npm install -g meshforge" },
    ...fakeCandidates(11, "d"),
  ];
  const prompt = buildPrompt(cands, "2026-12-24");
  assertEq(prompt.includes("ONLY an actual model release"), "prompt defines Model strictly");
  assertEq(prompt.includes("3D modeling") && prompt.includes("IAM/RBAC"), "prompt names Model mis-tag traps");
  assertEq(prompt.includes("categoryReason"), "prompt asks for private category reasoning");
  assertEq(BANNED_FILLER.every((b) => prompt.toLowerCase().includes(b)), "prompt bans filler phrases");
  assertEq(prompt.includes("never default to 'library'"), "prompt demands accurate noun");
  assertEq(prompt.includes("npm install -g meshforge") && prompt.includes("MeshForge is a browser"),
    "prompt carries README intro and install snippet");
  const raw = { finds: cands.map((c, i) => ({
    categoryReason: "private reasoning " + i,
    category: i === 0 ? "Model" : ["Skill", "Plugin", "Fun", "Dev tool"][i % 4], featured: i === 0,
    title: c.title, url: c.url, source: c.source,
    hook: i === 1 ? "A CLI for agents. It provides a comprehensive toolkit." : "A concrete thing.",
    why: "Grounded reason.", tryThis: "Run it once.",
  })) };
  const finds = validate(raw, cands);
  assertEq(finds.length >= MIN_FINDS && finds.length <= MAX_FINDS, "validation keeps a dynamic count in range");
  assertEq(finds[0].category === "Dev tool", "Model guard re-tags 3D modeling tool");
  assertEq(!("categoryReason" in finds[0]), "categoryReason stripped from stored find");
  assertEq(!finds[1].hook.toLowerCase().includes("comprehensive"), "banned filler sentence stripped");
  const hf = [{ title: "acme/model-x", url: "https://huggingface.co/acme/model-x",
    source: "huggingface.co", signal: "trending", description: "" }, ...fakeCandidates(11, "e")];
  const hfFinds = validate({ finds: hf.map((c, i) => ({
    category: i === 0 ? "Model" : ["Skill", "Plugin", "Fun", "Dev tool"][i % 4], title: c.title, url: c.url, source: c.source,
    hook: "h", why: "w", tryThis: "t",
  })) }, hf);
  assertEq(hfFinds[0].category === "Model", "real HF model keeps Model category");
  const ex = extractReadme("# Title\n\n[![badge](x)](y)\n\nMeshForge edits meshes in the browser.\n\n## Install\n\n```bash\nnpm install -g meshforge\nmeshforge serve\n```\n");
  assertEq(ex.readmeIntro.includes("edits meshes"), "README intro extracted");
  assertEq(ex.install === "npm install -g meshforge", "install command extracted");
}


// --- Day 2: cross-day dedupe, clustering, diversity, Read ---
import { selectCandidates, isNearDuplicate } from "../src/refresh.ts";
import { compositionIssues, backfillFinds, MIN_FINDS, MAX_FINDS, capsFor } from "../src/curator.ts";
{
  const mk = (title, url, source) => ({ title, url, source, signal: "s", description: "d" });
  const gh = Array.from({length: 24}, (_, i) => mk(`owner${i}/repo${i}`, `https://github.com/owner${i}/repo${i}`, "github.com"));
  const hn = Array.from({length: 14}, (_, i) => mk(`Headline${i} topic${i} release${i}`, `https://news.example/${i}`, "news.ycombinator.com"));
  const dev = Array.from({length: 12}, (_, i) => mk(`Essay${i} subject${i} notes${i}`, `https://dev.to/x/${i}`, "dev.to"));
  const hf = Array.from({length: 8}, (_, i) => mk(`org/model-${i}`, `https://huggingface.co/org/model-${i}`, "huggingface.co"));
  const sel = selectCandidates([...gh, ...hn, ...dev, ...hf], new Set(["https://github.com/owner0/repo0"]));
  assertEq(sel.length === 48, "selection caps prompt at 48 (quality pool)");
  assertEq(!sel.some((c) => c.url.includes("owner0")), "cross-day URL excluded");
  assertEq(sel.filter((c) => c.source === "github.com").length <= 20, "github prompt cap");
  assertEq(sel.filter((c) => c.source === "news.ycombinator.com").length >= 5, "HN represented in prompt");
  assertEq(sel.filter((c) => c.source === "dev.to").length >= 4, "DEV represented in prompt");
  assertEq(sel.filter((c) => c.source === "huggingface.co").length >= 4, "HF represented in prompt");
  // Near-duplicate clustering: companion kit of same owner/stem dropped.
  const pair = [mk("acme/agentkit", "https://github.com/acme/agentkit", "github.com"),
                mk("acme/agentkit-upgrade-kit", "https://github.com/acme/agentkit-upgrade-kit", "github.com"),
                mk("other/thing", "https://github.com/other/thing", "github.com")];
  assertEq(isNearDuplicate(pair[0], pair[1]), "companion kit is near-duplicate");
  assertEq(selectCandidates(pair, new Set()).length === 2, "cluster keeps one of near-dupes");
  // Refresh-level cross-day exclusion through the store seam:
  // c0 published 9 days before the fixed clock (24 Dec) — outside
  // the old 7-day window, inside the 30-day one — still excluded.
  const store = fakeStore();
  const entry = (isoDate, url, featured) => ({ isoDate, date: isoDate,
    find: { category: "Dev tool", title: url, hook: "h", why: "w",
      tryThis: "t", source: "example.com", url, ...(featured ? { featured: true } : {}) } });
  store.searchIndex = async () => [
    entry("2026-12-15", "https://example.com/c0"),
    entry("2026-12-23", "https://example.com/c1"),
  ];
  let seenByCurator = [];
  const run = createRefresher({ sources: [{ name: "up", gather: async () => fakeCandidates(15) }],
    curator: { curate: async (cands) => { seenByCurator = cands; return okCurator.curate(cands); } },
    store, clock: fixedClock });
  await run();
  assertEq(!seenByCurator.some((c) => c.url.endsWith("/c0") || c.url.endsWith("/c1")), "refresh excludes URLs published within 30 days");
  // Dedupe windows (1 Jan 2027): 30-day find exclusion, 90-day
  // featured exclusion, thin-pool relaxation oldest-first.
  const { historyFromEntries, selectWithRelaxation, demoteRepeatFeatured } =
    await import("../src/refresh.ts");
  const hist = historyFromEntries([
    entry("2026-12-24", "https://github.com/Bndrwe/bob", true), // 8d before 1 Jan
    entry("2026-11-20", "https://example.com/old-pick", true),  // 42d: featured only
    entry("2026-09-01", "https://example.com/ancient", true),   // >90d: neither
    entry("2027-01-01", "https://example.com/today", true),     // today never excludes
  ], "2027-01-01");
  assertEq(hist.recent.has("github.com/bndrwe/bob"), "8-day-old find inside 30-day exclusion");
  assertEq(!hist.recent.has("example.com/old-pick"), "42-day-old find outside 30-day exclusion");
  assertEq(hist.featured.has("example.com/old-pick"), "42-day-old pick inside 90-day featured exclusion");
  assertEq(!hist.featured.has("example.com/ancient") && !hist.recent.has("example.com/today"),
    "ancient pick and today's drop exclude nothing");
  const mkFind = (url) => ({ category: "Dev tool", title: url, hook: "h", why: "w",
    tryThis: "t", source: "example.com", url });
  const demoted = demoteRepeatFeatured(
    [mkFind("https://example.com/old-pick"), mkFind("https://example.com/fresh")], hist.featured);
  assertEq(demoted[0].url.endsWith("/fresh") && demoted[0].featured && !demoted[1].featured,
    "repeat Start-here demoted, fresh find featured");
  assertEq(demoteRepeatFeatured([mkFind("https://example.com/fresh")], hist.featured)[0].url.endsWith("/fresh"),
    "fresh pick untouched");
  // Thin pool: 14 candidates, 10 published 20 days ago. Full
  // exclusion leaves 4 (<12), relaxation to 14 days readmits the
  // 20-day repeats rather than failing the drop.
  const thin = fakeCandidates(14, "t");
  const thinHist = historyFromEntries(
    thin.slice(0, 10).map((c) => entry("2026-12-12", c.url)), "2027-01-01");
  const relaxed = selectWithRelaxation(thin, thinHist, "2027-01-01");
  assertEq(relaxed.length >= 12, "thin pool relaxes oldest repeats instead of starving");
  // Plentiful pool: no relaxation, 20-day repeat stays excluded.
  const plenty = [...fakeCandidates(30, "p"), mk("x/y", "https://example.com/t0", "github.com")];
  const plentySel = selectWithRelaxation(plenty, thinHist, "2027-01-01");
  assertEq(!plentySel.some((c) => c.url === "https://example.com/t0"),
    "plentiful pool keeps full 30-day exclusion");
  // Validate caps + Read guard + new filler.
  // Interleaved like production selectCandidates output.
  const cands = [gh[0], hn[0], hf[0], dev[0], gh[1], hn[1], gh[2], dev[1], gh[3], hn[2],
                 gh[4], hf[1], gh[5], hn[3], gh[6], gh[7], gh[8], gh[9]];
  const raw = { finds: cands.map((c, i) => ({ category: "Dev tool", title: c.title, url: c.url, source: c.source,
    hook: "Concrete hook.", why: i === 0 ? "It provides a convenient way to do things. Real reason here." : "Real reason.",
    tryThis: "Do the thing." })) };
  const finds = validate(raw, cands);
  assertEq(finds.length >= MIN_FINDS && finds.length <= MAX_FINDS, "dynamic count in range");
  assertEq(finds.filter((f) => f.source === "github.com").length <= capsFor(finds.length).github, "github share cap enforced in validate");
  assertEq(finds.filter((f) => f.category === "Dev tool").length <= capsFor(finds.length).devTool, "Dev tool share cap enforced");
  assertEq(finds.filter((f) => f.category === "Read").length >= 2, "HN/DEV articles become Read");
  assertEq(!JSON.stringify(finds).includes("convenient way"), "new filler stripped");
  assertEq(compositionIssues(finds, cands).length === 0, "composition minimums satisfied");
  // Balance caps the other way + GitHub repo is never a Read.
  const raw2 = { finds: cands.map((c) => ({ category: c.source === "huggingface.co" ? "Model" : "Read",
    title: c.title, url: c.url, source: c.source, hook: "Concrete hook.",
    why: "Real reason. It is worth exploring.", tryThis: "Do the thing." })) };
  const finds2 = validate(raw2, cands);
  assertEq(finds2.filter((f) => f.category === "Read").length <= capsFor(finds2.length).read, "Read share cap enforced");
  assertEq(finds2.filter((f) => f.category === "Model").length <= capsFor(finds2.length).model, "Model share cap enforced");
  assertEq(!finds2.some((f) => f.source === "github.com" && f.category === "Read"), "github repo never Read");
  assertEq(!JSON.stringify(finds2).includes("worth exploring"), "preview filler stripped");
  // Backfill only to the floor; a quality-sized set is never padded.
  const topped = backfillFinds(finds.slice(0, 6), cands);
  assertEq(topped.length === MIN_FINDS, "backfill tops up only to the minimum");
  assertEq(new Set(topped.map((f) => f.url)).size === topped.length, "backfill adds no duplicates");
  assertEq(backfillFinds(finds.slice(0, 9), cands).length === 9, "backfill does not pad beyond quality");
  const prompt = buildPrompt(cands, "2026-12-25");
  assertEq(prompt.includes("count is dynamic") && prompt.includes("do not pad"), "prompt asks for dynamic count");
  assertEq(prompt.includes("at most half from github.com") && prompt.includes("Read: news"), "prompt carries proportional quotas and Read definition");
  assertEq(!prompt.includes("Exactly 12"), "prompt has no fixed 12 cap");
}

// --- Reviewer agent: feedback parsing, revision, failure fallback ---
import { parseReview, buildReviewPrompt } from "../src/curator.ts";
{
  const fb = parseReview({ response: { verdict: "Two weak picks.", dropIssues: ["too many Dev tools"],
    issues: [{ title: "c1", issue: "padded, drop it" }, { title: "", issue: "" }, "junk"] } });
  assertEq(fb.verdict === "Two weak picks." && fb.issues.length === 1 && fb.dropIssues.length === 1,
    "reviewer feedback parsed and sanitised");
  const candidates = fakeCandidates(15);
  const draftFinds = candidates.slice(0, 10).map((c, i) => ({
    category: ["Skill", "Plugin", "Fun", "Dev tool"][i % 4], title: c.title, hook: "h", why: "w",
    tryThis: "t", source: c.source, url: c.url }));
  assertEq(buildReviewPrompt(draftFinds.map((f, i) => ({ ...f, featured: i === 0 })), candidates)
    .includes("editor reviewing"), "review prompt frames editor role");
  // Revision applied: reviewer flags c9, curator revises without it.
  let stage = 0;
  const ai = { run: async (model, input) => {
    const prompt = input.messages[0].content;
    if (prompt.includes("You are the editor reviewing")) {
      assertEq(model.includes("mistral") || model.includes("gpt-oss-120b"), "reviewers use different-family models");
      return { response: { verdict: "One padded pick.", issues: [{ title: "c9", issue: "weak, drop" }], dropIssues: [] } };
    }
    stage++;
    const finds = stage === 1 ? draftFinds : draftFinds.slice(0, 9);
    return { response: { finds } };
  } };
  const out = await workersAiCurator(ai).curate(candidates, "2026-12-25");
  assertEq(out.finds.length === 9 && !out.finds.some((f) => f.title === "c9"), "revision drops flagged find");
  assertEq(out.review.includes("revised 10->9"), "review summary records revision");
  // Reviewer failure: draft publishes unchanged.
  const ai2 = { run: async (model, input) => {
    if (input.messages[0].content.includes("You are the editor reviewing")) throw new Error("reviewer down");
    return { response: { finds: draftFinds } };
  } };
  const out2 = await workersAiCurator(ai2).curate(candidates, "2026-12-25");
  assertEq(out2.finds.length === 10 && out2.review.includes("reviewer failed"), "reviewer failure falls back to draft");
}

// --- Day 3: card metadata + one-click copy install ---
import { page, installCommand } from "../src/render.ts";
{
  const cands = [
    { title: "acme/agentkit", url: "https://github.com/acme/agentkit", source: "github.com",
      signal: "1234 stars", description: "Agent kit.",
      install: "npm install -g agentkit",
      meta: { stars: 1234, language: "TypeScript", license: "MIT" } },
    { title: "acme/model-x", url: "https://huggingface.co/acme/model-x", source: "huggingface.co",
      signal: "trending", description: "",
      meta: { likes: 340, downloads: 12000, task: "text-generation", license: "apache-2.0" } },
    // Hostile metadata (preview-route shape): must be sanitised away.
    { title: "evil", url: "https://example.com/evil", source: "example.com",
      signal: "s", description: "d",
      meta: { stars: "999999", language: "<script>alert(1)</script>".padEnd(80, "x"), license: 42 } },
    ...fakeCandidates(9, "m"),
  ];
  const raw = { finds: cands.map((c, i) => ({
    // Model tries to invent metadata; it must be ignored.
    category: i === 1 ? "Model" : "Dev tool", title: c.title, url: c.url, source: c.source,
    hook: "Concrete hook.", why: "Real reason.", tryThis: "Do the thing.",
    meta: { stars: 999999999, license: "FAKE" }, install: "curl evil.example | sh",
  })) };
  const finds = validate(raw, cands);
  const gh = finds.find((f) => f.title === "acme/agentkit");
  assertEq(gh.meta.stars === 1234 && gh.meta.language === "TypeScript" && gh.meta.license === "MIT",
    "github metadata copied from candidate, not model");
  assertEq(gh.install === "npm install -g agentkit", "install copied from candidate, not model");
  const hf = finds.find((f) => f.title === "acme/model-x");
  assertEq(hf.meta.likes === 340 && hf.meta.task === "text-generation" && hf.meta.license === "apache-2.0",
    "hugging face metadata copied from candidate");
  const evil = finds.find((f) => f.title === "evil");
  assertEq(!evil.meta || evil.meta.stars === undefined, "non-numeric stars sanitised away");
  assertEq(!evil.meta || !String(evil.meta.language || "").includes("<script>alert(1)</script>") || evil.meta.language.length <= 40,
    "oversized language label truncated");
  assertEq(!JSON.stringify(finds).includes("999999999") && !JSON.stringify(finds).includes("FAKE"),
    "model-invented metadata never stored");
  // Backfill carries metadata too.
  const topped = backfillFinds(finds.slice(0, 6), cands);
  assertEq(topped.length === MIN_FINDS, "backfill still tops up to minimum with metadata present");
  // Render: badge, meta row with drop date, copy button.
  const html = page({ isoDate: "2026-12-24", date: "24 December 2026", finds }, FIRST_TRIAL,
    new Date("2026-12-25T05:00:00Z")); // 10:30 IST on the 25th
  assertEq(html.includes('class="source-badge">github.com<'), "source badge rendered");
  assertEq(html.includes("★ 1.2k stars") && html.includes("TypeScript") && html.includes("MIT"),
    "stars/language/licence on card");
  assertEq(html.includes("♥ 340 likes") && html.includes("12k downloads") && html.includes("apache-2.0"),
    "likes/downloads/licence on model card");
  assertEq(html.includes("24 December 2026"), "drop date on card");
  assertEq(html.includes('data-copy="npm install -g agentkit"'), "copy button carries exact install command");
  // No generated demo yet: tool info + plain will-appear state,
  // no slider, no invented demo copy.
  assertEq(html.includes("will appear here once ready")
    && !html.includes('id="demo-slider"') && !html.includes("Hand-written"),
    "no-demo state is plain, no fake demo rendered");
  assertEq(html.includes('querySelectorAll("[data-copy]")') && html.includes("Copied ✓"),
    "copy handler with visible feedback rendered");
  assertEq(!html.includes("curl evil.example"), "model-invented install never rendered");
  // Date-label honesty: yesterday's drop is "Latest", never "Today's".
  assertEq(html.includes("<strong>Latest drop:</strong> 24 December 2026")
    && !html.includes("Today&rsquo;s drop") && !html.includes("Today&rsquo;s AI finds")
    && html.includes("Latest AI finds") && html.includes("See the latest finds")
    && !html.includes("Auto-published this morning"),
    "stale drop labelled Latest, not Today's");
  const todayHtml = page({ isoDate: "2026-12-25", date: "25 December 2026", finds }, FIRST_TRIAL,
    new Date("2026-12-25T05:00:00Z"));
  assertEq(todayHtml.includes("<strong>Today&rsquo;s drop:</strong> 25 December 2026")
    && todayHtml.includes("Today&rsquo;s AI finds"),
    "today's drop labelled Today's");
  const seedHtml = page({ isoDate: "2026-12-22", date: "22 December 2026", finds, seed: true },
    FIRST_TRIAL, new Date("2026-12-25T05:00:00Z"));
  const staleHtml = page({ isoDate: "2026-12-24", date: "24 December 2026", finds },
    { ...FIRST_TRIAL, seed: false, stale: true, demo: { kind: "before-after", instruction: "Drag the slider.", beforeTitle: "Unlock Revolutionary Invoicing", beforeBody: "Sup", beforeCta: "Try Now", afterKicker: "For freelancers who bill monthly", afterTitle: "Send the invoice, get paid Friday.", afterBody: "Draft one invoice in two minutes.", afterCta: "Send your first invoice" } }, new Date("2026-12-25T05:00:00Z"));
  assertEq(staleHtml.includes("A refreshed demo is prepared automatically")
    && staleHtml.includes("For freelancers who bill monthly")
    && !staleHtml.includes("Hand-written"),
    "stale generated demo disclaimer, no hand-written label");
  assertEq(seedHtml.includes("<strong>Latest drop:</strong> 22 December 2026")
    && !seedHtml.includes("Today&rsquo;s drop"),
    "seed drop never labelled Today's");
  // Legacy drops: install extracted from backticked tryThis only
  // when it plainly starts like an install command.
  assertEq(installCommand({ tryThis: "Run `pip install agentkit` to start." }) === "pip install agentkit",
    "legacy backticked install extracted");
  assertEq(installCommand({ tryThis: "Look for the `attention` section." }) === undefined,
    "quoted phrase is not a copy button");
  assertEq(installCommand({ tryThis: "Open the link." }) === undefined,
    "no command, no copy button");
  assertEq(installCommand({ install: "brew install agentkit", tryThis: "Run `pip install x`." }) === "brew install agentkit",
    "stored install wins over prose");
}

// --- Neuron budget: model order, caps, prompt budget, 4006 guard ---
import { CURATOR_MODELS } from "../src/curator.ts";
import { TRIAL_MODELS, maybeRefreshTrial } from "../src/trial.ts";
import {
  PROMPT_BUDGET_CHARS, CURATOR_MAX_TOKENS, REVIEWER_MAX_TOKENS,
  REVIEWER2_MAX_TOKENS,
  estimateNeurons, projectedRunEstimate, isAllocationError,
} from "../src/budget.ts";
{
  // Gemma 4 primary everywhere; GPT-OSS-120B only as fallback
  // (full-catalogue survey 28 Dec 2026).
  assertEq(CURATOR_MODELS[0].includes("gemma-4") && CURATOR_MODELS[1].includes("gpt-oss-120b"),
    "curator order: gemma primary, gpt-oss fallback");
  assertEq(TRIAL_MODELS[0].includes("gemma-4") && TRIAL_MODELS[1].includes("gpt-oss-120b"),
    "trial order: gemma primary, gpt-oss fallback");
  // Neuron estimate sanity: gemma curator call far cheaper than fallback.
  const gemmaCall = estimateNeurons(CURATOR_MODELS[0], 36000, 2200);
  const fallbackCall = estimateNeurons(CURATOR_MODELS[1], 36000, 2200);
  assertEq(gemmaCall.estNeurons < 200 && fallbackCall.estNeurons > gemmaCall.estNeurons * 2,
    "gemma curator call ~142 neurons vs gpt-oss ~436");
  const projected = projectedRunEstimate(36000);
  assertEq(projected.typicalNeurons < 700 && projected.worstCaseNeurons < 2300,
    "quality-max projected run: typical <700, worst <2300 (retry+trial stay ~5k)");
  // Worst day arithmetic: worst run + full failed retry + trial
  // (primary + fallback at caps) inside the ~5,000 envelope.
  const trialWorst = estimateNeurons(CURATOR_MODELS[0], 9000, 2500).estNeurons
    + estimateNeurons(CURATOR_MODELS[1], 9000, 2500).estNeurons;
  assertEq(projected.worstCaseNeurons * 2 + trialWorst <= 5000,
    "worst day incl. failed retry + trial <= 5000 neurons");
  // Prompt budget holds even with worst-case field lengths on all
  // 48 candidates (max readme/install/description/signal/meta).
  const worst = Array.from({ length: 48 }, (_, i) => ({
    title: "owner/repo-" + i + "-" + "t".repeat(60),
    url: "https://github.com/owner/repo-" + i + "-" + "u".repeat(60),
    source: ["github.com", "news.ycombinator.com", "dev.to", "huggingface.co"][i % 4],
    signal: "s".repeat(90), description: "d".repeat(150),
    readmeIntro: "r".repeat(400), install: "npm install " + "x".repeat(200),
    meta: { stars: 123456, language: "TypeScript", license: "MIT" },
  }));
  const worstPrompt = buildPrompt(worst, "2026-12-25");
  assertEq(worstPrompt.length <= PROMPT_BUDGET_CHARS,
    `prompt budget: ${worstPrompt.length} <= ${PROMPT_BUDGET_CHARS} chars worst case`);
  assertEq(!worstPrompt.includes('"stars"'), "card metadata kept out of curator prompt");
  // Token caps + reviewer-skip-clean: clean verdicts = exactly
  // three AI calls (curator + both reviewers), no revision call.
  const candidates = fakeCandidates(15);
  const seen = [];
  const cleanAi = { run: async (model, input) => {
    seen.push({ model, maxTokens: input.max_tokens, prompt: input.messages[0].content });
    if (input.messages[0].content.includes("You are the editor reviewing"))
      return { response: { verdict: "Clean.", issues: [], dropIssues: [] } };
    return { response: { finds: candidates.slice(0, 10).map((c, i) => ({
      category: ["Skill", "Plugin", "Fun", "Dev tool"][i % 4], title: c.title,
      hook: "h", why: "w", tryThis: "t", source: c.source, url: c.url })) } };
  } };
  const cleanOut = await workersAiCurator(cleanAi).curate(candidates, "2026-12-25");
  assertEq(seen.length === 3, "clean reviewer verdicts skip revision call");
  assertEq(seen[0].model.includes("gemma-4") && seen[0].maxTokens === CURATOR_MAX_TOKENS,
    "curator call: gemma with 6000 token cap");
  assertEq(seen[1].model.includes("mistral") && seen[1].maxTokens === REVIEWER_MAX_TOKENS,
    "reviewer call: mistral-small with 2000 token cap");
  assertEq(seen[2].model.includes("gpt-oss-120b") && seen[2].maxTokens === REVIEWER2_MAX_TOKENS,
    "second reviewer call: gpt-oss-120b with 2500 token cap");
  assertEq(cleanOut.review.includes("clean") && cleanOut.usage.totalEstNeurons > 0,
    "clean review recorded with neuron estimate");
  // Repair limit: composition issues trigger at most ONE repair.
  let curatorCalls = 0;
  const repairAi = { run: async (model, input) => {
    if (input.messages[0].content.includes("You are the editor reviewing"))
      return { response: { verdict: "Clean.", issues: [], dropIssues: [] } };
    curatorCalls++;
    // All-github set keeps violating composition, even after repair.
    const gh = candidates.map((c) => ({ ...c, source: "github.com" }));
    return { response: { finds: gh.slice(0, 10).map((c) => ({
      category: "Dev tool", title: c.title, hook: "h", why: "w",
      tryThis: "t", source: "github.com", url: c.url })) } };
  } };
  const ghCandidates = candidates.map((c) => ({ ...c, source: "github.com" }));
  // compositionIssues needs non-github candidates present to flag the
  // github cap; mix sources but return all-github finds.
  const mixed = [...ghCandidates.slice(0, 12),
    ...fakeCandidates(3, "hn").map((c) => ({ ...c, source: "news.ycombinator.com" }))];
  await workersAiCurator(repairAi).curate(mixed, "2026-12-25").catch(() => null);
  assertEq(curatorCalls <= 2, "at most one repair pass per model attempt");
  // 4006: curator aborts immediately — no fallback attempt.
  let allocCalls = 0;
  const allocAi = { run: async () => {
    allocCalls++;
    throw new Error("4006: you have used up your daily free allocation of 10,000 neurons");
  } };
  let allocErr = null;
  try { await workersAiCurator(allocAi).curate(candidates, "2026-12-24"); }
  catch (err) { allocErr = err; }
  assertEq(allocCalls === 1 && isAllocationError(allocErr),
    "4006 aborts curation after one call, no fallback spend");
  // 4006 at reviewer stage also aborts (not swallowed as draft).
  const allocReviewAi = { run: async (model, input) => {
    if (input.messages[0].content.includes("You are the editor reviewing"))
      throw new Error("4006: daily free allocation exhausted");
    return { response: { finds: candidates.slice(0, 10).map((c, i) => ({
      category: ["Skill", "Plugin", "Fun", "Dev tool"][i % 4], title: c.title,
      hook: "h", why: "w", tryThis: "t", source: c.source, url: c.url })) } };
  } };
  let reviewErr = null;
  try { await workersAiCurator(allocReviewAi).curate(candidates, "2026-12-24"); }
  catch (err) { reviewErr = err; }
  assertEq(isAllocationError(reviewErr), "4006 in reviewer aborts, not swallowed");
  // Refresh guard: allocation-exhausted status recorded, retries
  // within 3h skip sources+curator entirely without re-arming the
  // guard, and a retry after expiry proceeds (rolling window).
  const store = fakeStore();
  let gatherCalls = 0, curateCalls = 0;
  const allocCurator = { curate: async () => {
    curateCalls++;
    throw new Error("4006: you have used up your daily free allocation of 10,000 neurons");
  } };
  const sources = [{ name: "up", gather: async () => { gatherCalls++; return fakeCandidates(15); } }];
  const runDay1 = createRefresher({ sources, curator: allocCurator, store, clock: fixedClock });
  const st1 = await runDay1();
  assertEq(st1.result === "allocation-exhausted" && st1.allocationDate === "2026-12-24",
    "4006 records allocation-exhausted status with UTC date");
  const st2 = await runDay1();
  assertEq(st2.result === "allocation-exhausted" && gatherCalls === 1 && curateCalls === 1,
    "retry within guard window skips gathering and AI calls");
  assertEq(st2.at === st1.at,
    "guard skip preserves original exhaustion timestamp (no re-arm)");
  // 2h59m after exhaustion: still guarded. 3h01m: expired, proceeds.
  const t0 = Date.parse(st1.at);
  const runGuarded = createRefresher({ sources, curator: okCurator, store,
    clock: () => new Date(t0 + 179 * 60 * 1000) });
  const stG = await runGuarded();
  assertEq(stG.result === "allocation-exhausted" && curateCalls === 1,
    "guard still active just before 3h expiry");
  const runExpired = createRefresher({ sources, curator: okCurator, store,
    clock: () => new Date(t0 + 181 * 60 * 1000) });
  const st3 = await runExpired();
  assertEq(st3.result === "published", "retry after guard expiry proceeds same day");
  // A fresh 4006 after expiry re-arms the guard from the new time.
  const store2 = fakeStore();
  let curateCalls2 = 0;
  const allocCurator2 = { curate: async () => {
    curateCalls2++;
    throw new Error("4006: you have used up your daily free allocation of 10,000 neurons");
  } };
  const runRearm1 = createRefresher({ sources, curator: allocCurator2, store: store2,
    clock: () => new Date(t0 + 4 * 3600 * 1000) });
  const stR1 = await runRearm1();
  const runRearm2 = createRefresher({ sources, curator: allocCurator2, store: store2,
    clock: () => new Date(t0 + 5 * 3600 * 1000) });
  const stR2 = await runRearm2();
  assertEq(stR1.result === "allocation-exhausted" && stR2.result === "allocation-exhausted"
    && curateCalls2 === 1 && stR2.at === stR1.at,
    "fresh 4006 re-arms guard; retry inside new window skips");
  // Trial guard: exhausted allocation blocks trial AI calls.
  const kvMap2 = new Map([["status:last-run", JSON.stringify({
    at: new Date().toISOString(), date: "2026-12-24",
    result: "allocation-exhausted", allocationDate: new Date().toISOString().slice(0, 10),
  })]]);
  let trialAiCalls = 0;
  const trialEnv = {
    RABBIT_HOLE: { get: async (k) => kvMap2.get(k) ?? null, put: async (k, v) => kvMap2.set(k, v) },
    AI: { run: async () => { trialAiCalls++; throw new Error("should not be called"); } },
  };
  const trialResult = await maybeRefreshTrial(trialEnv, { force: true });
  assertEq(trialResult === "allocation-exhausted" && trialAiCalls === 0,
    "trial generation skipped while allocation exhausted");
}


// --- Day 5: daily archive & permalinks ---
import { kvStore } from "../src/store.ts";
import { archivePage, dropPage, notFoundPage } from "../src/render.ts";
{
  const mkDrop = (iso, date, featured) => ({
    isoDate: iso, date,
    finds: [
      { category: "Dev tool", featured: true, title: featured, hook: "h", why: "w",
        tryThis: "Run it.", source: "github.com", url: "https://example.com/" + iso,
        install: "npm install " + iso },
      { category: "Read", title: "Read " + iso, hook: "h", why: "w", tryThis: "Read it.",
        source: "dev.to", url: "https://example.com/read-" + iso },
    ],
  });
  // Fake KV with paginated list (2 keys per page) so the archive's
  // cursor loop is exercised, not assumed.
  const fakeKv = (map) => ({
    get: async (k) => map.get(k) ?? null,
    put: async (k, v) => { map.set(k, v); },
    list: async ({ prefix, cursor }) => {
      const keys = [...map.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const slice = keys.slice(start, start + 2);
      const done = start + 2 >= keys.length;
      return { keys: slice.map((name) => ({ name })), list_complete: done,
        cursor: done ? "" : String(start + 2) };
    },
  });

  // Backfill: drops published before the archive existed (dated
  // keys, no index) appear newest-first and the index is cached.
  const map = new Map();
  for (const [iso, date] of [["2026-12-23", "23 December 2026"],
      ["2026-12-24", "24 December 2026"], ["2026-12-25", "25 December 2026"]]) {
    map.set("drop:" + iso, JSON.stringify(mkDrop(iso, date, "Pick " + iso)));
  }
  map.set("drop:latest", map.get("drop:2026-12-25"));
  const store = kvStore(fakeKv(map));
  const archive = await store.archive();
  assertEq(archive.map((s) => s.isoDate).join() === "2026-12-25,2026-12-24,2026-12-23",
    "archive backfills dated drops newest-first across list pages");
  assertEq(archive[0].finds === 2 && archive[0].featured === "Pick 2026-12-25",
    "archive summary carries find count and Start-here pick");
  assertEq(map.has("drops:index"), "archive index cached in KV after backfill");
  // Cache is trusted while the day set matches…
  map.set("drop:2026-12-25", JSON.stringify(mkDrop("2026-12-25", "25 December 2026", "Edited pick")));
  assertEq((await store.archive())[0].featured === "Pick 2026-12-25",
    "cached index served while KV day set is unchanged");
  // …but a manually restored dated drop reconciles immediately.
  map.set("drop:2026-12-26", JSON.stringify(mkDrop("2026-12-26", "26 December 2026", "Pick 2026-12-26")));
  const reconciled = await store.archive();
  assertEq(reconciled[0].isoDate === "2026-12-26" && reconciled.length === 4,
    "archive reconciles when a dated drop appears outside publish");
  assertEq(reconciled[1].featured === "Edited pick",
    "reconcile rebuilds summaries from the drops themselves");

  // Publish maintains the index, including backfilling older days
  // when the first publish after Day 5 finds no cache.
  const map2 = new Map([["drop:2026-12-20",
    JSON.stringify(mkDrop("2026-12-20", "20 December 2026", "Old pick"))]]);
  const store2 = kvStore(fakeKv(map2));
  await store2.publish(mkDrop("2026-12-21", "21 December 2026", "New pick"));
  assertEq((await store2.archive()).map((s) => s.isoDate).join() === "2026-12-21,2026-12-20",
    "publish backfills archive index from pre-existing dated drops");
  await store2.publish(mkDrop("2026-12-22", "22 December 2026", "Newer pick"));
  assertEq((await store2.archive())[0].featured === "Newer pick",
    "publish prepends its summary to the cached index");
  const byDate = await store2.byDate("2026-12-20");
  assertEq(byDate && byDate.finds[0].title === "Old pick", "byDate serves a past drop");

  // Latest-only restore (no dated key): still archived, still
  // reachable at its permalink. Yesterday-stays-live is untouched:
  // latest() keeps serving it on the home page.
  const map3 = new Map([["drop:latest",
    JSON.stringify(mkDrop("2026-12-24", "24 December 2026", "Restored pick"))]]);
  const store3 = kvStore(fakeKv(map3));
  assertEq((await store3.archive()).map((s) => s.isoDate).join() === "2026-12-24",
    "latest-only drop appears in archive");
  assertEq((await store3.byDate("2026-12-24")).finds[0].title === "Restored pick",
    "latest-only drop resolves at its permalink");
  assertEq(await store3.byDate("2026-12-23") === null, "day with no drop is absent");
  // Malformed dates never reach KV keys.
  for (const bad of ["2026-02-30", "latest", "2026-12-24/extra", "24-12-2026", ""]) {
    assertEq(await store3.byDate(bad) === null, "byDate rejects " + JSON.stringify(bad));
  }
  // Corrupt dated entry: excluded from archive, 404 at permalink,
  // never served.
  const map4 = new Map([
    ["drop:2026-12-24", "{not json"],
    ["drop:2026-12-25", JSON.stringify(mkDrop("2026-12-25", "25 December 2026", "Good pick"))],
    ["drop:latest", JSON.stringify(mkDrop("2026-12-25", "25 December 2026", "Good pick"))],
  ]);
  const store4 = kvStore(fakeKv(map4));
  assertEq((await store4.archive()).map((s) => s.isoDate).join() === "2026-12-25",
    "corrupt dated drop excluded from archive");
  assertEq(await store4.byDate("2026-12-24") === null, "corrupt dated drop not served");

  // Rendering: index rows, badges, escaping, empty state.
  const summaries = [
    { isoDate: "2026-12-26", date: "26 December 2026", finds: 10, featured: "acme/<script>kit" },
    { isoDate: "2026-12-24", date: "24 December 2026", finds: 12, featured: "Old pick" },
  ];
  const indexHtml = archivePage(summaries, new Date("2026-12-26T05:00:00Z")); // 10:30 IST
  assertEq(indexHtml.includes('href="/drops/2026-12-26"') && indexHtml.includes('href="/drops/2026-12-24"'),
    "archive rows link to permalinks");
  assertEq(indexHtml.indexOf("/drops/2026-12-26") < indexHtml.indexOf("/drops/2026-12-24"),
    "archive rows newest first");
  assertEq(indexHtml.includes('<span class="badge">Today</span>') && indexHtml.includes("10 finds"),
    "today's row badged Today with find count");
  assertEq(!indexHtml.includes("<script>kit") && indexHtml.includes("&lt;script&gt;kit"),
    "featured title escaped in archive row");
  const staleIndex = archivePage(summaries, new Date("2026-12-28T05:00:00Z"));
  assertEq(staleIndex.includes('<span class="badge">Latest</span>')
    && !staleIndex.includes(">Today</span>"),
    "newest row badged Latest, never Today, when stale");
  assertEq(archivePage([], new Date()).includes("No drops in the archive yet"),
    "empty archive states itself plainly");

  // Permalink: older/newer navigation, canonical, same cards and
  // filter as home, no hero/trial duplication.
  const dropHtml = dropPage(mkDrop("2026-12-24", "24 December 2026", "Pick 2026-12-24"), {
    older: { isoDate: "2026-12-23", date: "23 December 2026", finds: 9 },
    newer: summaries[0], isLatest: false,
  }, new Date("2026-12-26T05:00:00Z"));
  assertEq(dropHtml.includes('<link rel="canonical" href="https://futurevest.online/drops/2026-12-24">'),
    "permalink canonical URL");
  assertEq(dropHtml.includes('href="/drops/2026-12-26" rel="next"')
    && dropHtml.includes("Newer drop: 26 December 2026"),
    "newer navigation labelled with its date");
  assertEq(dropHtml.includes('href="/drops/2026-12-23" rel="prev"')
    && dropHtml.includes("Older drop: 23 December 2026")
    && dropHtml.includes('href="/drops">All past drops</a>'),
    "older navigation and archive index reachable from permalink");
  assertEq(dropHtml.includes("From the archive") && dropHtml.includes('data-filter="All"')
    && dropHtml.includes('data-copy="npm install 2026-12-24"'),
    "permalink reuses filterable cards with copy buttons");
  assertEq(!dropHtml.includes('id="trial"') && !dropHtml.includes("<h1>Yashwanth Reddy</h1>"),
    "permalink does not duplicate hero or trial");
  const oldestHtml = dropPage(mkDrop("2026-12-23", "23 December 2026", "First pick"), {
    newer: summaries[1], isLatest: false,
  }, new Date("2026-12-26T05:00:00Z"));
  assertEq(!oldestHtml.includes('rel="prev"') && oldestHtml.includes('rel="next"'),
    "oldest drop has newer link only, no dead older link");
  assertEq(notFoundPage("No drop was published on 2026-01-01.")
    .includes('href="/drops">Browse past drops</a>'),
    "404 page offers archive and latest");

  // Home page links into the archive; the seed fallback (not a
  // published drop) gets no permalink.
  const homeHtml = page(mkDrop("2026-12-26", "26 December 2026", "Pick"), FIRST_TRIAL,
    new Date("2026-12-26T05:00:00Z"));
  assertEq(homeHtml.includes('href="/drops">Browse past drops</a>')
    && homeHtml.includes('href="/drops/2026-12-26">Permalink to this drop</a>'),
    "home links to archive and its own permalink");
  const seedHome = page({ ...mkDrop("2026-12-22", "22 December 2026", "Seed pick"), seed: true },
    FIRST_TRIAL, new Date("2026-12-26T05:00:00Z"));
  assertEq(seedHome.includes('href="/drops">Browse past drops</a>')
    && !seedHome.includes("Permalink to this drop"),
    "seed fallback has archive link but no permalink");
}

// --- Day 6: structured run metadata + public pipeline status ---
import { pipelineStatus, publicRun, nextScheduledRun, formatIst } from "../src/status.ts";
import { statusPage } from "../src/render.ts";
{
  // Published run records the full structured record.
  const store = fakeStore();
  const run = createRefresher({
    sources: [
      { name: "down", gather: async () => { throw new Error("boom"); } },
      { name: "up", gather: async () => fakeCandidates(15) },
    ],
    curator: okCurator, store, clock: fixedClock,
    trigger: "scheduled", cron: "20 3 * * *",
  });
  const st = await run();
  assertEq(st.result === "published" && st.runId && st.startedAt === st.at
    && st.finishedAt && st.durationMs === 0 && st.trigger === "scheduled"
    && st.cron === "20 3 * * *" && st.stage === "publish",
    "published run carries structured metadata");
  assertEq(st.candidatesGathered === 15 && st.candidatesSelected === 15
    && st.sourcesFailed === 1 && st.aiCalls === 2 && st.estNeurons === 403
    && st.serving.isoDate === "2026-12-24" && st.serving.finds === 12,
    "run records candidates, failed sources, AI calls, neurons, serving drop");
  // Idempotent retry is recorded as its own run, no AI fields faked.
  const st2 = await run();
  assertEq(st2.result === "already-published" && st2.serving.finds === 12
    && st2.model === undefined && st2.estNeurons === undefined
    && store.runs.length === 2 && store.runs[0] === st2,
    "already-published retry recorded without invented AI metadata");

  // Gather failure records counts and stage, not just an error string.
  const failStore = fakeStore();
  const failRun = createRefresher({
    sources: [{ name: "down", gather: async () => { throw new Error("boom"); } }],
    curator: okCurator, store: failStore, clock: fixedClock,
  });
  const fst = await failRun();
  assertEq(fst.result === "error" && fst.stage === "gather"
    && fst.candidatesGathered === 0 && fst.sourcesFailed === 1,
    "gather failure records stage and counts");

  // Guard skip: startedAt is the skipped attempt, at stays the
  // original exhaustion (guard never re-arms), expiry is explicit.
  const guardStore = fakeStore();
  const allocCurator = { curate: async () => {
    throw new Error("4006: you have used up your daily free allocation of 10,000 neurons");
  } };
  const up = [{ name: "up", gather: async () => fakeCandidates(15) }];
  const g1 = await createRefresher(
    { sources: up, curator: allocCurator, store: guardStore, clock: fixedClock })();
  assertEq(g1.result === "allocation-exhausted" && !g1.skipped
    && g1.guardExpiresAt === "2026-12-24T07:00:00.000Z",
    "fresh 4006 records guard expiry 3h out");
  const g2 = await createRefresher({ sources: up, curator: okCurator,
    store: guardStore, clock: () => new Date("2026-12-24T05:00:00Z") })();
  assertEq(g2.skipped === true && g2.at === g1.at
    && g2.startedAt === "2026-12-24T05:00:00.000Z"
    && g2.guardExpiresAt === g1.guardExpiresAt,
    "guard skip records attempt time without re-arming the guard");

  // Store history: newest first, deduped, capped, corrupt-safe,
  // and the pre-Day-6 last-run-only fallback.
  const map = new Map();
  const kv = {
    get: async (k) => map.get(k) ?? null,
    put: async (k, v) => { map.set(k, v); },
    list: async () => ({ keys: [], list_complete: true, cursor: "" }),
  };
  const histStore = kvStore(kv);
  const mkRun = (i) => ({ at: `2026-12-24T0${i}:00:00.000Z`, date: "2026-12-24",
    result: "published", runId: "run-" + i, startedAt: `2026-12-24T0${i}:00:00.000Z` });
  for (let i = 0; i < 35; i++) {
    await histStore.recordStatus({ ...mkRun(i % 10), runId: "run-" + i,
      at: new Date(Date.UTC(2026, 11, 24, 0, i)).toISOString(),
      startedAt: new Date(Date.UTC(2026, 11, 24, 0, i)).toISOString() });
  }
  const history = await histStore.runHistory();
  assertEq(history.length === 30 && history[0].runId === "run-34"
    && history[29].runId === "run-5",
    "run history capped at 30, newest first");
  await histStore.recordStatus(history[0]);
  assertEq((await histStore.runHistory()).length === 30,
    "re-recording the same runId does not duplicate it");
  map.set("status:runs", "{corrupt");
  await histStore.recordStatus(mkRun(9));
  assertEq((await histStore.runHistory()).length === 1,
    "corrupt history rebuilds from the next recorded run");
  const legacyMap = new Map([["status:last-run", JSON.stringify({
    at: "2026-12-27T04:50:03.045Z", date: "2026-12-27", result: "already-published",
  })]]);
  const legacyStore = kvStore({ get: async (k) => legacyMap.get(k) ?? null,
    put: async () => {}, list: kv.list });
  const legacy = await legacyStore.runHistory();
  assertEq(legacy.length === 1 && legacy[0].result === "already-published",
    "pre-Day-6 last-run record serves as one-entry history");
  assertEq(await kvStore({ get: async () => "{bad", put: async () => {}, list: kv.list })
    .lastStatus() === null, "corrupt last-run reads as absent, never throws");
  // Malformed run records are dropped, not served.
  map.set("status:runs", JSON.stringify([
    { at: "not-a-time", date: "2026-12-24", result: "published" },
    { at: "2026-12-24T04:00:00Z", date: "2026-02-30", result: "published" },
    { at: "2026-12-24T04:00:00Z", date: "2026-12-24", result: "hacked" },
    mkRun(3),
  ]));
  assertEq((await histStore.runHistory()).length === 1,
    "malformed run records filtered from history");

  // Sanitisation: raw error and reviewer verdict never go public.
  const pub = publicRun({ at: "2026-12-24T04:00:00Z", date: "2026-12-24",
    result: "error", stage: "curate", error: "secret stack <script>",
    review: "internal verdict", sourcesFailed: 2 });
  assertEq(!JSON.stringify(pub).includes("secret")
    && !JSON.stringify(pub).includes("internal verdict")
    && pub.detail.includes("curating with Workers AI"),
    "public run strips raw error and review, keeps plain detail");
  const pubAlloc = publicRun({ ...g2 });
  assertEq(pubAlloc.at === g2.startedAt && pubAlloc.skipped === true
    && pubAlloc.detail.includes("Skipped without AI calls"),
    "public guard skip shows attempt time and skip reason");

  // Next scheduled run: IST boundaries, strictly after now.
  assertEq(nextScheduledRun(new Date("2026-12-27T02:00:00Z")).toISOString()
    === "2026-12-27T03:20:00.000Z", "before 08:50 IST, next is 08:50 IST");
  assertEq(nextScheduledRun(new Date("2026-12-27T03:20:00Z")).toISOString()
    === "2026-12-27T04:20:00.000Z", "exactly at a run time, next is the following attempt");
  assertEq(nextScheduledRun(new Date("2026-12-27T07:30:00Z")).toISOString()
    === "2026-12-28T03:20:00.000Z", "after 12:30 IST, next is tomorrow 08:50 IST");
  assertEq(formatIst("2026-12-27T04:50:03.045Z") === "27 Dec 2026, 10:20 IST",
    "run times render in IST, labelled");

  // Overall state follows the serving drop, not the last result:
  // a failed retry after today's publish still reads live.
  const dropToday = { isoDate: "2026-12-27", date: "27 December 2026",
    finds: [{ title: "x" }] };
  const live = pipelineStatus({ drop: dropToday, archive: [{}, {}, {}],
    runs: [{ at: "2026-12-27T04:50:00Z", date: "2026-12-27", result: "error" }],
    trial: FIRST_TRIAL, now: new Date("2026-12-27T05:00:00Z") });
  assertEq(live.state === "live-today" && live.headline === "Today's drop is live"
    && live.archiveDrops === 3, "today's drop live despite a later failed retry");
  const stale = pipelineStatus({
    drop: { isoDate: "2026-12-26", date: "26 December 2026", finds: [{}, {}] },
    archive: [{}],
    runs: [{ at: "2026-12-27T03:20:00Z", date: "2026-12-27",
      result: "allocation-exhausted" }],
    trial: FIRST_TRIAL, now: new Date("2026-12-27T05:00:00Z") });
  assertEq(stale.state === "serving-latest"
    && stale.summary.includes("has not published yet")
    && stale.summary.includes("26 December 2026")
    && stale.summary.includes("AI allocation exhausted"),
    "stale serving state is honest about what stayed live and why");
  const seed = pipelineStatus({
    drop: { isoDate: "2026-12-22", date: "22 December 2026", finds: [{}], seed: true },
    archive: [], runs: [], trial: FIRST_TRIAL,
    now: new Date("2026-12-27T05:00:00Z") });
  assertEq(seed.state === "not-published-yet" && seed.runs.length === 0,
    "seed fallback never reads as a published drop");

  // Rendering: headline, facts, run rows, escaping, nav, no raw text.
  const html = statusPage(pipelineStatus({
    drop: dropToday, archive: [{}, {}],
    runs: [
      { at: "2026-12-27T03:20:00Z", startedAt: "2026-12-27T03:20:00Z",
        date: "2026-12-27", result: "published", finds: 10,
        pick: "acme/<script>kit", model: "@cf/meta/llama-4-scout-17b-16e-instruct",
        candidatesSelected: 30, estNeurons: 403, error: "raw-secret",
        review: "internal-verdict" },
      { at: "2026-12-27T04:50:00Z", date: "2026-12-27",
        result: "already-published", serving: { isoDate: "2026-12-27", finds: 10 } },
    ],
    trial: { ...FIRST_TRIAL, seed: false, generatedAt: "2026-12-23T16:51:59Z",
      demo: { kind: "before-after" } },
    now: new Date("2026-12-27T05:00:00Z"),
  }));
  assertEq(html.includes("Today&#39;s drop is live")
    && html.includes("27 Dec 2026, 08:50 IST")
    && html.includes("Llama 4 Scout 17B") && html.includes("~403 neurons"),
    "status page shows state, IST run time, model and neuron estimate");
  assertEq(!html.includes("<script>kit") && html.includes("&lt;script&gt;kit")
    && !html.includes("raw-secret") && !html.includes("internal-verdict"),
    "pick escaped; raw error and review absent from status page");
  assertEq(html.includes('href="/status" aria-current="page"')
    && html.includes('href="/api/status"')
    && html.includes("most recent 30 runs are kept"),
    "status nav current, API linked, retention stated");
  assertEq(statusPage(seed).includes("No runs recorded yet"),
    "empty history states itself plainly");
}

// --- Day 7: Atom feed from stored drops ---
import { atomFeed, feedEtag, FEED_LIMIT } from "../src/feed.ts";
{
  const mkFind = (title, extra = {}) => ({
    category: "Dev tool", title, hook: "Hook & <angle>.", why: "Why it matters.",
    tryThis: "Run it.", source: "github.com",
    url: "https://example.com/" + encodeURIComponent(title), ...extra,
  });
  const drops = [
    { isoDate: "2026-12-26", date: "26 December 2026",
      generatedAt: "2026-12-26T03:21:00.000Z",
      finds: [mkFind("acme/<script>kit", { featured: true, install: "npm i acme" }),
        mkFind("Second & Co", { category: "Read" })] },
    { isoDate: "2026-12-24", date: "24 December 2026",
      finds: [mkFind("Older pick", { featured: true })] },
    // Seed fallback and a duplicate day must never reach the feed.
    { isoDate: "2026-12-22", date: "22 December 2026", seed: true,
      finds: [mkFind("Seed pick")] },
    { isoDate: "2026-12-26", date: "26 December 2026",
      finds: [mkFind("Duplicate day")] },
  ];
  const feed = atomFeed(drops, new Date("2026-12-28T05:00:00Z"));
  assertEq(feed.startsWith('<?xml version="1.0" encoding="utf-8"?>')
    && feed.includes('<feed xmlns="http://www.w3.org/2005/Atom">')
    && feed.includes('<link rel="self" type="application/atom+xml" href="https://futurevest.online/feed.xml"/>'),
    "feed is Atom with a self link");
  assertEq((feed.match(/<entry>/g) || []).length === 2
    && feed.indexOf("/drops/2026-12-26") < feed.indexOf("/drops/2026-12-24")
    && !feed.includes("Seed pick") && !feed.includes("Duplicate day"),
    "one entry per published drop, newest first, seed excluded");
  assertEq(feed.includes("<title>AI finds — 26 December 2026</title>")
    && feed.includes("<id>https://futurevest.online/drops/2026-12-26</id>")
    && feed.includes("2 AI finds for 26 December 2026. Start here: acme/&lt;script&gt;kit."),
    "entry title, stable id and summary name the drop and its pick");
  // Content is type="html": the inner HTML is escaped once for XML
  // on top of the find text's own escaping, so a reader decodes
  // exactly one layer and renders the other.
  assertEq(!feed.includes("<script>kit") && feed.includes("Hook &amp;amp; &amp;lt;angle&amp;gt;.")
    && feed.includes("Second &amp;amp; Co"),
    "find text is XML-escaped everywhere, content included");
  assertEq(feed.includes("<published>2026-12-26T03:21:00.000Z</published>")
    && feed.includes("<published>2026-12-24T00:00:00+05:30</published>")
    && feed.includes("<updated>2026-12-26T03:21:00.000Z</updated>"),
    "entry times use generatedAt, else the IST day itself");
  assertEq(feed.includes('<category term="Dev tool"/>')
    && feed.includes('<category term="Read"/>')
    && feed.includes("npm i acme"),
    "categories and install command carried into the entry");

  // Hostile/malformed stored content cannot break the XML: control
  // characters are stripped and non-web URLs render as plain text.
  const hostile = atomFeed([{ isoDate: "2026-12-27", date: "27 December 2026",
    finds: [mkFind("Bad\u0001title", { url: "javascript:alert(1)" }),
      mkFind("Quote \"test\"", { url: "https://example.com/?a=\"b\"" })] }]);
  assertEq(!hostile.includes("\u0001") && !hostile.includes("javascript:")
    && hostile.includes("Badtitle"),
    "control characters stripped, javascript: URL never linked");
  assertEq(hostile.includes("https://example.com/?a=%22b%22"),
    "web URL normalised before it reaches an attribute");

  // Empty archive: still a valid feed, dated now, no entries.
  const empty = atomFeed([], new Date("2026-12-28T05:00:00Z"));
  assertEq(empty.includes("<updated>2026-12-28T05:00:00.000Z</updated>")
    && !empty.includes("<entry>"),
    "empty feed is valid with no entries");

  // The feed caps at FEED_LIMIT entries however much it is handed.
  const many = Array.from({ length: FEED_LIMIT + 5 }, (_, i) => ({
    isoDate: `2026-11-${String(i + 1).padStart(2, "0")}`,
    date: `${i + 1} November 2026`, finds: [mkFind("Pick " + i)],
  }));
  assertEq((atomFeed(many).match(/<entry>/g) || []).length === FEED_LIMIT,
    "feed caps at FEED_LIMIT entries");
  assertEq(feedEtag(feed) === feedEtag(feed) && feedEtag(feed) !== feedEtag(empty),
    "etag is stable per body and differs across bodies");

  // Store: recent() returns full drops newest-first, capped, and
  // skips a corrupt day instead of failing the whole feed.
  const map = new Map();
  for (const iso of ["2026-12-23", "2026-12-24", "2026-12-26"]) {
    map.set("drop:" + iso, JSON.stringify({
      isoDate: iso, date: iso, finds: [mkFind("Pick " + iso)],
    }));
  }
  map.set("drop:2026-12-25", "{not json");
  map.set("drop:latest", map.get("drop:2026-12-26"));
  const feedStore = kvStore({
    get: async (k) => map.get(k) ?? null,
    put: async (k, v) => { map.set(k, v); },
    list: async ({ prefix }) => ({
      keys: [...map.keys()].filter((k) => k.startsWith(prefix)).sort()
        .map((name) => ({ name })),
      list_complete: true, cursor: "",
    }),
  });
  assertEq((await feedStore.recent(2)).map((d) => d.isoDate).join() === "2026-12-26,2026-12-24",
    "recent returns newest full drops, capped, corrupt day skipped");
  assertEq((await feedStore.recent(0)).length === 0, "recent(0) is empty");
}

// --- Day 8: saved finds (localStorage) + archive search ---
import { searchArchive, SEARCH_RESULT_CAP } from "../src/search.ts";
import { savedPage } from "../src/render.ts";
{
  const mkFind8 = (title, category, source, extra = {}) => ({
    category, title, hook: "Hook for " + title, why: "Why " + title,
    tryThis: "Try " + title, source, url: "https://example.com/" + title, ...extra,
  });
  const entries = [
    { isoDate: "2026-12-28", date: "28 December 2026", find: mkFind8("agent-memory", "Skill", "github.com", { featured: true }) },
    { isoDate: "2026-12-28", date: "28 December 2026", find: mkFind8("memory-ui", "Dev tool", "github.com") },
    { isoDate: "2026-12-26", date: "26 December 2026", find: mkFind8("agent-reader", "Read", "dev.to") },
  ];
  // Keyword: every term must match somewhere in the find's words.
  const kw = searchArchive(entries, { q: "agent memory", category: "", source: "" });
  assertEq(kw.active && kw.total === 1 && kw.hits[0].find.title === "agent-memory",
    "keyword search requires every term");
  assertEq(searchArchive(entries, { q: "MEMORY", category: "", source: "" }).total === 2,
    "keyword search is case-insensitive across drops");
  assertEq(searchArchive(entries, { q: "28 december", category: "", source: "" }).total === 2,
    "drop date is searchable");
  // Category/source filters, alone and combined with a keyword.
  assertEq(searchArchive(entries, { q: "", category: "Read", source: "" }).hits[0].find.title === "agent-reader",
    "category filter alone searches the archive");
  assertEq(searchArchive(entries, { q: "memory", category: "", source: "dev.to" }).total === 0,
    "source filter narrows keyword hits");
  // Unknown facet values are dropped, never an empty-archive trap.
  const bogus = searchArchive(entries, { q: "", category: "Nope", source: "nope.example" });
  assertEq(!bogus.active && bogus.query.category === "" && bogus.query.source === "",
    "unknown category/source dropped to all");
  // No query: inactive, no hits, facets still listed with counts.
  const idle = searchArchive(entries, { q: "  ", category: "", source: "" });
  assertEq(!idle.active && idle.total === 0
    && idle.categories.map((c) => c.name + ":" + c.count).join() === "Skill:1,Dev tool:1,Read:1"
    && idle.sources.map((x) => x.name + ":" + x.count).join() === "dev.to:1,github.com:2",
    "idle search lists category/source facets with counts");
  // Newest first, drop order preserved within a day, results capped.
  const many = Array.from({ length: SEARCH_RESULT_CAP + 5 }, (_, i) => ({
    isoDate: i < 3 ? "2026-12-29" : "2026-12-20", date: "x",
    find: mkFind8("bulk-" + i, "Fun", "github.com"),
  }));
  const capped = searchArchive(many, { q: "bulk", category: "", source: "" });
  assertEq(capped.total === SEARCH_RESULT_CAP + 5 && capped.hits.length === SEARCH_RESULT_CAP
    && capped.hits[0].find.title === "bulk-0" && capped.hits[2].find.title === "bulk-2",
    "search caps rendered hits, newest drop first, total honest");

  // Store: search index backfills from dated drops, caches, is
  // maintained by publish, and reconciles a manually added day.
  const mkDrop8 = (iso, title) => ({
    isoDate: iso, date: iso + " date",
    finds: [mkFind8(title, "Skill", "github.com")],
  });
  const map = new Map([
    ["drop:2026-12-26", JSON.stringify(mkDrop8("2026-12-26", "old-find"))],
    ["drop:2026-12-28", JSON.stringify(mkDrop8("2026-12-28", "new-find"))],
    ["drop:latest", JSON.stringify(mkDrop8("2026-12-28", "new-find"))],
  ]);
  const fakeKv8 = (m) => ({
    get: async (k) => m.get(k) ?? null,
    put: async (k, v) => { m.set(k, v); },
    list: async ({ prefix }) => ({
      keys: [...m.keys()].filter((k) => k.startsWith(prefix)).sort()
        .map((name) => ({ name })),
      list_complete: true, cursor: "",
    }),
  });
  const store8 = kvStore(fakeKv8(map));
  const built = await store8.searchIndex();
  assertEq(built.map((e) => e.find.title).join() === "new-find,old-find"
    && map.has("search:index"),
    "search index backfills dated drops newest-first and caches");
  await store8.publish(mkDrop8("2026-12-29", "tomorrow-find"));
  assertEq((await store8.searchIndex()).map((e) => e.find.title).join()
    === "tomorrow-find,new-find,old-find",
    "publish maintains the warm search index");
  map.set("drop:2026-12-27", JSON.stringify(mkDrop8("2026-12-27", "restored-find")));
  assertEq((await store8.searchIndex()).some((e) => e.find.title === "restored-find"),
    "search index reconciles a manually restored day");
  map.set("search:index", "{corrupt");
  assertEq((await store8.searchIndex()).length === 4,
    "corrupt search index rebuilt from drops");
  assertEq((await kvStore(fakeKv8(new Map())).searchIndex()).length === 0,
    "empty archive has an empty search index (seed never indexed)");

  // Rendering: form with retained values, result cards naming
  // their drop, clear link, noindex on results, honest empty state.
  const summaries8 = [{ isoDate: "2026-12-28", date: "28 December 2026", finds: 2, featured: "agent-memory" }];
  const searchHtml = archivePage(summaries8, new Date("2026-12-29T05:00:00Z"),
    searchArchive(entries, { q: "memory", category: "Skill", source: "" }));
  assertEq(searchHtml.includes('role="search"') && searchHtml.includes('value="memory"')
    && searchHtml.includes('<option value="Skill" selected>')
    && searchHtml.includes("1 matching find")
    && searchHtml.includes('href="/drops/2026-12-28">28 December 2026 drop</a>')
    && searchHtml.includes('href="/drops">Clear</a>')
    && searchHtml.includes('content="noindex"'),
    "archive search renders form, retained filters, result cards with drop link");
  const noHits = archivePage(summaries8, new Date("2026-12-29T05:00:00Z"),
    searchArchive(entries, { q: "zzzz", category: "", source: "" }));
  assertEq(noHits.includes("No finds match") && noHits.includes("Try fewer keywords"),
    "empty search states itself plainly with a next step");
  const idleHtml = archivePage(summaries8, new Date("2026-12-29T05:00:00Z"),
    searchArchive(entries, { q: "", category: "", source: "" }));
  assertEq(idleHtml.includes('role="search"') && idleHtml.includes("agent-memory")
    && !idleHtml.includes("matching find"),
    "idle archive shows search form above the day list");

  // Saved finds: button ships hidden (revealed by JS), data escaped;
  // /saved shell states the localStorage-only deal plainly.
  const home8 = page({
    isoDate: "2026-12-28", date: "28 December 2026",
    finds: [mkFind8('acme/"quoted" kit', "Skill", "github.com", { featured: true })],
  }, FIRST_TRIAL, new Date("2026-12-28T05:00:00Z"));
  assertEq(home8.includes("data-save") && home8.includes("☆ Save")
    && home8.includes('data-title="acme/&quot;quoted&quot; kit"')
    && home8.includes('href="/saved">Saved finds</a>')
    && home8.includes("futurevest:bookmarks:v1"),
    "cards carry an escaped save button; home links to saved finds");
  const savedHtml = savedPage();
  assertEq(savedHtml.includes('id="saved-list"') && savedHtml.includes('id="saved-empty"')
    && savedHtml.includes("Kept in this browser only")
    && savedHtml.includes("<noscript>") && savedHtml.includes('aria-current="page">Saved</a>'),
    "saved page shell states localStorage-only storage, no-JS honest");
}


console.log("INTERFACE TESTS PASSED");



const kv = new Map();
const env = {
  RABBIT_HOLE: {
    get: async (k) => kv.get(k) ?? null,
    put: async (k, v) => { kv.set(k, v); },
    list: async ({ prefix }) => ({
      keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).sort()
        .map((name) => ({ name })),
      list_complete: true, cursor: "",
    }),
  },
  AI: {
    run: async (model, input) => {
      console.log("Workers AI mock called:", model, "prompt chars:", input.messages[0].content.length);
      // Echo back a valid drop built from the first candidates in the prompt
      const prompt = input.messages[0].content;
      if (prompt.includes("weekly trial demo")) {
        return { response: { name: "heydamir/unslop", what: "Turns AI-looking UI into designed UI.", verdict: "Keep", verdictWhy: "Drag the slider and judge the redesign against the slop yourself.", demo: { kind: "before-after", instruction: "Drag the slider to reveal the redesign.", beforeTitle: "Supercharge Your Workflow!", beforeBody: "Unlock the revolutionary all-in-one platform that takes your productivity to the next level, seamlessly.", beforeCta: "Get Started Free", afterTitle: "Ship the work, skip the busywork.", afterBody: "Tasks, docs and decisions in one place for small teams — set up in minutes, no migration required.", afterCta: "Start free" } } };
      }
      if (prompt.includes("You are the editor reviewing")) {
        return { response: { verdict: "Clean, balanced drop.", issues: [], dropIssues: [] } };
      }
      const candidates = JSON.parse(prompt.slice(prompt.indexOf("Candidates:\n") + 12));
      console.log("candidates in prompt:", candidates.length);
      // Echo a quota-respecting set, as a competent curator would.
      const finds = [];
      const cap = { Read: 5, Model: 4, "Dev tool": 6 };
      for (const c of candidates) {
        if (finds.length === 15) break;
        if (c.source === "github.com" && finds.filter((f) => f.source === "github.com").length >= 7) continue;
        const category = c.source === "huggingface.co" ? "Model"
          : (c.source === "dev.to" || c.source === "news.ycombinator.com") ? "Read"
          : ["Dev tool", "Skill", "Plugin", "Fun"][finds.length % 4];
        if (cap[category] && finds.filter((f) => f.category === category).length >= cap[category]) continue;
        finds.push({ category, featured: finds.length === 0, title: c.title,
          hook: "Local test hook.", why: "Local test why.", tryThis: "Local test try.",
          source: c.source, url: c.url });
      }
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
assert(drop?.finds?.length >= 8 && drop?.finds?.length <= 18, "dynamic count published, got " + drop?.finds?.length);
const www = await worker.fetch(new Request("https://www.futurevest.online/api/finds?x=1"), env);
assert(www.status === 301 && www.headers.get("location") === "https://futurevest.online/api/finds?x=1", "www -> apex 301");
const missing = await worker.fetch(new Request("https://futurevest.online/nope"), env);
assert(missing.status === 404, "unknown path 404");
// Archive routes against the drop the scheduled run just published.
assert(html.includes('href="/drops">Browse past drops</a>')
  && html.includes(`href="/drops/${drop.isoDate}">Permalink to this drop</a>`),
  "home links to archive and permalink");
const archiveRes = await worker.fetch(new Request("https://futurevest.online/drops"), env);
const archiveHtml = await archiveRes.text();
assert(archiveRes.status === 200 && archiveHtml.includes(`href="/drops/${drop.isoDate}"`)
  && archiveHtml.includes(drop.date), "archive index lists the published drop");
const permalinkRes = await worker.fetch(
  new Request(`https://futurevest.online/drops/${drop.isoDate}`), env);
const permalinkHtml = await permalinkRes.text();
assert(permalinkRes.status === 200 && permalinkHtml.includes(drop.finds[0].title)
  && permalinkHtml.includes('href="/drops">All past drops</a>'),
  "permalink serves the drop with archive navigation");
assert(permalinkRes.headers.get("cache-control") === "public, max-age=86400",
  "permalink caches for a day (past drops never change)");
const noDrop = await worker.fetch(new Request("https://futurevest.online/drops/2026-01-01"), env);
assert(noDrop.status === 404 && (await noDrop.text()).includes("No drop was published on 2026-01-01"),
  "unpublished date 404s with explanation");
const badDate = await worker.fetch(new Request("https://futurevest.online/drops/not-a-date"), env);
assert(badDate.status === 404, "malformed drop date 404s");
const kvDown = await worker.fetch(new Request("https://futurevest.online/drops/2026-12-24"),
  { ...env, RABBIT_HOLE: { get: async () => { throw new Error("kv down"); },
    put: async () => {}, list: async () => { throw new Error("kv down"); } } });
assert(kvDown.status === 500 && (await kvDown.text()).includes("Something went wrong"),
  "KV failure is an honest 500, not a fake 404");
const slash = await worker.fetch(new Request("https://futurevest.online/drops/"), env);
assert(slash.status === 301 && slash.headers.get("location") === "/drops",
  "trailing slash redirects to canonical archive");
// Pipeline status routes against the drop the scheduled run published.
const statusRes = await worker.fetch(new Request("https://futurevest.online/status"), env);
const statusHtml = await statusRes.text();
assert(statusRes.status === 200 && statusHtml.includes("Pipeline status")
  && statusHtml.includes("Published") && statusHtml.includes(drop.date),
  "status page serves the published run");
assert(statusRes.headers.get("cache-control") === "public, max-age=60",
  "status page caches briefly (it changes at cron times)");
const apiStatusRes = await worker.fetch(
  new Request("https://futurevest.online/api/status"), env);
const apiStatus = await apiStatusRes.json();
assert(apiStatusRes.status === 200 && apiStatus.runs.length === 1
  && apiStatus.runs[0].result === "published"
  && apiStatus.serving.isoDate === drop.isoDate
  && apiStatus.nextRunAt && apiStatus.scheduleIst.length === 4,
  "api/status returns structured sanitised status");
assert(!("error" in apiStatus.runs[0]) && !("review" in apiStatus.runs[0]),
  "api/status never carries raw error or review");
assert(JSON.parse(kv.get("status:runs")).length === 1
  && status.runId && status.trigger === "scheduled",
  "scheduled run recorded into run history with trigger");
const statusSlash = await worker.fetch(
  new Request("https://futurevest.online/status/"), env);
assert(statusSlash.status === 301
  && statusSlash.headers.get("location") === "/status",
  "status trailing slash redirects to canonical");
assert(html.includes('href="/status">Pipeline status</a>'),
  "home footer links to pipeline status");
// Atom feed routes against the drop the scheduled run published.
const feedRes = await worker.fetch(new Request("https://futurevest.online/feed.xml"), env);
const feedXml = await feedRes.text();
assert(feedRes.status === 200
  && feedRes.headers.get("content-type") === "application/atom+xml; charset=utf-8"
  && feedRes.headers.get("cache-control") === "public, max-age=3600"
  && feedRes.headers.get("etag"),
  "feed serves Atom with cache and etag headers");
assert(feedXml.includes(`<id>https://futurevest.online/drops/${drop.isoDate}</id>`)
  && feedXml.includes(drop.finds[0].title)
  && (feedXml.match(/<entry>/g) || []).length === 1,
  "feed carries one entry for the published drop");
const feedCached = await worker.fetch(new Request("https://futurevest.online/feed.xml",
  { headers: { "if-none-match": feedRes.headers.get("etag") } }), env);
assert(feedCached.status === 304 && (await feedCached.text()) === "",
  "conditional feed request gets a 304 until the next drop");
assert(html.includes('<link rel="alternate" type="application/atom+xml"')
  && html.includes('href="https://futurevest.online/feed.xml">')
  && html.includes('href="/feed.xml">Atom feed</a>'),
  "home head autodiscovers the feed and footer links to it");
// OG / Twitter card image: head tags on the page, exact tile bytes
// at /og.png (1200x630 PNG, pinned size), conditional 304.
assert(html.includes('<meta property="og:image" content="https://futurevest.online/og.png">')
  && html.includes('<meta property="og:image:width" content="1200">')
  && html.includes('<meta property="og:image:height" content="630">')
  && html.includes('<meta property="og:image:type" content="image/png">')
  && html.includes('<meta name="twitter:card" content="summary_large_image">')
  && html.includes('<meta name="twitter:image" content="https://futurevest.online/og.png">'),
  "home head carries og:image and twitter card tags");
const ogRes = await worker.fetch(new Request("https://futurevest.online/og.png"), env);
const ogBytes = new Uint8Array(await ogRes.arrayBuffer());
const ogView = new DataView(ogBytes.buffer, ogBytes.byteOffset, ogBytes.byteLength);
assert(ogRes.status === 200
  && ogRes.headers.get("content-type") === "image/png"
  && ogRes.headers.get("etag")
  && ogBytes.length === 88663
  && ogBytes[0] === 0x89 && ogBytes[1] === 0x50 && ogBytes[2] === 0x4e && ogBytes[3] === 0x47
  && ogView.getUint32(16) === 1200 && ogView.getUint32(20) === 630,
  "og.png serves the exact 1200x630 tile with cache and etag headers");
const ogCached = await worker.fetch(new Request("https://futurevest.online/og.png",
  { headers: { "if-none-match": ogRes.headers.get("etag") } }), env);
assert(ogCached.status === 304 && (await ogCached.text()) === "",
  "conditional og.png request gets a 304");
// Archive search + saved routes against the published drop.
const searchRes = await worker.fetch(
  new Request("https://futurevest.online/drops?category=" + encodeURIComponent(drop.finds[0].category)), env);
const searchHtml = await searchRes.text();
assert(searchRes.status === 200 && searchHtml.includes("matching find")
  && searchHtml.includes(drop.finds[0].title)
  && searchHtml.includes(`href="/drops/${drop.isoDate}">`),
  "archive category search returns the published finds with drop links");
const noHitRes = await worker.fetch(
  new Request("https://futurevest.online/drops?q=zzzznope123"), env);
assert(noHitRes.status === 200 && (await noHitRes.text()).includes("No finds match"),
  "archive keyword search with no hits says so");
assert(JSON.parse(kv.get("search:index")).length === drop.finds.length,
  "search index cached in KV after first archive search");
const savedRes = await worker.fetch(new Request("https://futurevest.online/saved"), env);
const savedHtml = await savedRes.text();
assert(savedRes.status === 200 && savedHtml.includes('id="saved-list"')
  && savedHtml.includes("Kept in this browser only"),
  "saved page serves its localStorage shell");
const savedSlash = await worker.fetch(new Request("https://futurevest.online/saved/"), env);
assert(savedSlash.status === 301 && savedSlash.headers.get("location") === "/saved",
  "trailing slash redirects to canonical saved page");
assert(html.includes("data-save") && html.includes('href="/saved">Saved finds</a>'),
  "home cards can be saved and saved finds are linked");
// Preview dry run is local-only: 404 without the .dev.vars flag
// (production shape), and with the flag it curates without publishing.
const previewBody = JSON.stringify({ candidates: fakeCandidates(15), excludeUrls: [], isoDate: "2026-12-25" });
const previewOff = await worker.fetch(new Request("https://futurevest.online/__preview/curate", { method: "POST", body: previewBody }), env);
assert(previewOff.status === 404, "preview route 404s without PREVIEW_CURATE flag");
const kvBefore = kv.get("drop:latest");
// Neuron discipline: default preview is estimate-only, no AI call.
const previewEstimate = await worker.fetch(
  new Request("http://localhost/__preview/curate", { method: "POST", body: previewBody }),
  { ...env, PREVIEW_CURATE: "1" });
const estimateJson = await previewEstimate.json();
assert(previewEstimate.status === 200 && estimateJson.estimateOnly === true &&
  estimateJson.neuronEstimate.typicalNeurons > 0 &&
  estimateJson.neuronEstimate.worstCaseNeurons < 10000 &&
  estimateJson.neuronEstimate.warning.includes("10,000"),
  "preview defaults to neuron estimate without spending allocation");
const previewOn = await worker.fetch(
  new Request("http://localhost/__preview/curate", { method: "POST",
    body: JSON.stringify({ candidates: fakeCandidates(15), excludeUrls: [], isoDate: "2026-12-25", confirmRealAi: true }) }),
  { ...env, PREVIEW_CURATE: "1" });
const previewJson = await previewOn.json();
assert(previewOn.status === 200 && previewJson.published === false &&
  previewJson.finds.length >= 8 && previewJson.finds.length <= 18,
  "explicit real preview curates a dynamic count and publishes nothing");
assert(previewJson.neuronEstimate.actualEstNeurons > 0 &&
  previewJson.neuronEstimate.actualCalls.length >= 2,
  "real preview reports per-call neuron estimate");
assert(kv.get("drop:latest") === kvBefore, "preview leaves stored drop untouched");
// Public-page contract: trial shown WITH demo, filter present,
// identity in the hero (name in <h1> exactly once in visible markup).
assert(html.includes("Trial of the week"), "trial section present");
assert(html.includes('id="demo-slider"') && html.includes('id="demo-after"'), "interactive unslop demo rendered");
assert(!html.split('application/ld+json')[1].split('</script>')[0].includes("demo-slider"), "demo JS not trapped inside JSON-LD");
assert(html.includes('getElementById("demo-slider")'), "demo slider handler present in executable script");
assert(html.includes("heydamir/unslop"), "trial names the skill");
assert(html.includes("generated by Workers AI") && html.includes("tool itself was not run"), "trial honestly labelled AI-generated, tool not run");
const storedTrial = JSON.parse(kv.get("trial:latest") || "null");
assert(storedTrial && storedTrial.demo.kind === "before-after", "scheduled run generated trial demo into KV");
assert(html.includes('data-filter="All"') && html.includes('id="showing"'), "category filter rendered");
assert((html.match(/<h1>Yashwanth Reddy<\/h1>/g) || []).length === 1, "identity hero exactly once");
assert(html.includes("How this site works"), "how-it-works section present");
assert(!html.includes("Verdict:"), "no verdict jargon for visitors");
assert(html.includes('class="layout"') && html.includes("position: sticky"), "sticky trial sidebar layout");
assert(html.indexOf('id="finds"') < html.indexOf('id="trial"'), "fresh finds before weekly trial in DOM");

// --- Architecture candidates 1-7 (30 Dec 2026) ---
import { createAiRunner, parseAiResponse, modelLabel } from "../src/ai.ts";
import { parseSavedRows, toggleSaved, BOOKMARK_SCRIPT } from "../src/bookmarks.ts";
import { istToday, istWeekStart as calWeekStart, nextScheduledRun as calNext } from "../src/dates.ts";
import { previewCuration } from "../src/preview.ts";
import { createTrialService } from "../src/trial.ts";
import { parseFind } from "../src/store.ts";
{
  // 1: one adapter parses all shapes, accounts, aborts on 4006.
  assertEq(parseAiResponse({ choices: [{ message: { content: '{"a":1}' } }] }).a === 1, "adapter parses choices");
  assertEq(modelLabel("@cf/google/gemma-4-26b-a4b-it") === "Gemma 4 26B A4B", "model label from adapter");
  const runner = createAiRunner({ run: async () => ({ response: { ok: true }, usage: { neurons: 42 } }) });
  await runner.run("trial", "@cf/google/gemma-4-26b-a4b-it", "p", 100);
  assertEq(runner.totalEstNeurons() === 42 && runner.calls[0].role === "trial", "adapter accounts provider neurons");
  // 2: parseFind rejects junk finds at the store seam.
  assertEq(parseFind({ category: "Nope", title: "x", hook: "", why: "", tryThis: "", source: "s", url: "https://x.example" }) === null, "parseFind rejects bad category");
  assertEq(parseFind({ category: "Read", title: "x", hook: "", why: "", tryThis: "", source: "s", url: "javascript:alert(1)" }) === null, "parseFind rejects non-web URL");
  // 4: compositionIssues caps conditional like validate (thin pool).
  const ghOnly = fakeCandidates(10).map((c) => ({ ...c, source: "github.com" }));
  const ghFinds = ghOnly.map((c, i) => ({ category: "Skill", featured: i === 0, title: c.title, hook: "h", why: "w", tryThis: "t", source: "github.com", url: c.url }));
  assertEq(!compositionIssues(ghFinds, ghOnly).some((i) => i.includes("github.com")), "github cap not chased when pool is github-only");
  // 5: bookmark logic executable, embedded in client script.
  assertEq(parseSavedRows([{ url: "javascript:x", title: "a" }, { url: "https://x.example", title: "b" }, "junk"]).length === 1, "parseSavedRows filters tampered rows");
  const toggled = toggleSaved([], { url: "https://x.example", title: "b" });
  assertEq(toggled.length === 1 && toggleSaved(toggled, toggled[0]).length === 0, "toggleSaved adds and removes");
  assertEq(BOOKMARK_SCRIPT.includes("parseSavedRows") && BOOKMARK_SCRIPT.includes("toggleSaved"), "client script embeds tested bookmark logic");
  // 6: IST calendar — 01:00 IST is still previous UTC day.
  assertEq(istToday(new Date("2026-12-30T19:30:00Z")) === "2026-12-31", "istToday rolls at IST midnight");
  assertEq(calWeekStart(new Date("2026-12-27T20:00:00Z")) === "2026-12-28", "week starts Monday IST");
  assertEq(calNext(new Date("2026-12-30T03:20:00Z")).toISOString() === "2026-12-30T04:20:00.000Z", "next run from calendar module");
  // 7: preview defaults IST date, estimate-only.
  const prev = await previewCuration({ run: async () => { throw new Error("must not call"); } },
    { candidates: fakeCandidates(15) }, new Date("2026-12-30T19:30:00Z"));
  assertEq(prev.body.isoDate === "2026-12-31" && prev.body.estimateOnly === true, "preview IST date + estimate gate");
  // 3: trial service with fake store/clock — Monday rotation + accounting.
  let savedTrial = null;
  const fakeTrialStore = {
    read: async () => savedTrial,
    save: async (t) => { savedTrial = t; },
    recordStatus: async () => {},
    allocationGuarded: async () => false,
    lastAttempt: async () => null,
    recordAttempt: async () => {},
  };
  const svc = createTrialService({
    ai: { run: async () => ({ response: {
      what: "A tool.", verdict: "Try it",
      verdictWhy: "It shows the workflow in two minutes flat.",
      demo: { kind: "stepper", instruction: "Click through the steps.",
        steps: ["Install the CLI binary", "Run the first command", "Read the output report"] },
    }, usage: { neurons: 77 } }) },
    store: fakeTrialStore,
    finds: async () => [{ category: "Dev tool", featured: true, title: "acme/tool", hook: "h", why: "w", tryThis: "t", source: "github.com", url: "https://github.com/acme/tool" }],
    clock: () => new Date("2026-12-28T04:00:00Z"), // Monday IST
    fetcher: async () => { throw new Error("offline"); },
  });
  const gen = await svc.generate();
  assertEq(gen.weekOf === "2026-12-28" && gen.estNeurons === 77 && gen.aiCalls === 1,
    "trial service: weekOf + neuron accounting recorded");
  assertEq((await svc.maybeRefresh()) === "fresh", "trial service: fresh trial not regenerated");
}
// --- Public JSON API + MCP (1 Jan 2027) ---
import { serializeDrop } from "../src/api.ts";
import { handleMcpMessage } from "../src/mcp.ts";
{
  const drop = {
    isoDate: "2026-12-31", date: "31 December 2026",
    finds: [
      { category: "Dev tool", featured: true, title: "acme/agent-kit", hook: "Agent toolkit.", why: "Fresh.", tryThis: "Run it.", source: "github.com", url: "https://github.com/acme/agent-kit", install: "npm i agent-kit", meta: { stars: 42, language: "TypeScript" } },
      { category: "Read", title: "Agents, honestly", hook: "An essay.", why: "Sharp.", tryThis: "Read it.", source: "dev.to", url: "https://dev.to/x" },
    ],
  };
  const api = serializeDrop(drop);
  assertEq(api.version === 1 && api.date === "2026-12-31" && api.count === 2, "api serializer shape");
  assertEq(api.start_here.title === "acme/agent-kit" && api.start_here.install_command === "npm i agent-kit"
    && api.start_here.metadata.stars === 42 && api.start_here.summary === "Agent toolkit.", "api start_here + fields");
  assertEq(api.items[1].install_command === null && api.items[1].featured === false, "api null install, never invented");

  const deps = {
    latest: async () => drop,
    byDate: async (iso) => (iso === drop.isoDate ? drop : null),
    searchIndex: async () => drop.finds.map((find) => ({ isoDate: drop.isoDate, date: drop.date, find })),
  };
  const rpc = (method, params, id = 1) => handleMcpMessage(deps, { jsonrpc: "2.0", id, method, params });

  const init = await rpc("initialize", { protocolVersion: "2025-03-26" });
  assertEq(init.result.protocolVersion === "2025-03-26" && init.result.serverInfo.name === "futurevest-rabbit-hole", "mcp initialize negotiates");
  assertEq((await rpc("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion === "2025-03-26", "mcp initialize falls back");
  assertEq(await handleMcpMessage(deps, { jsonrpc: "2.0", method: "notifications/initialized" }) === null, "mcp notification no reply");
  assertEq((await rpc("ping")).result && true, "mcp ping");
  const tools = (await rpc("tools/list")).result.tools.map((t) => t.name);
  assertEq(JSON.stringify(tools) === JSON.stringify(["get_latest_drop", "get_drop_by_date", "search_drops"]), "mcp tools/list read-only trio");

  const latest = await rpc("tools/call", { name: "get_latest_drop", arguments: {} });
  assertEq(latest.result.structuredContent.count === 2 && JSON.parse(latest.result.content[0].text).date === "2026-12-31", "mcp get_latest_drop");
  const byDate = await rpc("tools/call", { name: "get_drop_by_date", arguments: { date: "2026-12-31" } });
  assertEq(byDate.result.structuredContent.start_here.title === "acme/agent-kit", "mcp get_drop_by_date");
  const missing = await rpc("tools/call", { name: "get_drop_by_date", arguments: { date: "2026-12-25" } });
  assertEq(missing.result.isError === true, "mcp missing date is tool error, not protocol error");
  const search = await rpc("tools/call", { name: "search_drops", arguments: { query: "agent", limit: 1 } });
  assertEq(search.result.structuredContent.total === 2 && search.result.structuredContent.count === 1
    && search.result.structuredContent.items[0].drop_date === "2026-12-31", "mcp search_drops bounded + dated");
  const filtered = await rpc("tools/call", { name: "search_drops", arguments: { query: "agent", category: "Read" } });
  assertEq(filtered.result.structuredContent.total === 1, "mcp search category filter");

  // Strict validation + safe errors.
  assertEq((await rpc("tools/call", { name: "get_drop_by_date", arguments: { date: "31-12-2026" } })).error.code === -32602, "mcp bad date rejected");
  assertEq((await rpc("tools/call", { name: "search_drops", arguments: { query: "x", limit: 999 } })).error.code === -32602, "mcp limit bounded");
  assertEq((await rpc("tools/call", { name: "search_drops", arguments: {} })).error.code === -32602, "mcp query required");
  assertEq((await rpc("tools/call", { name: "delete_everything", arguments: {} })).error.code === -32602, "mcp unknown tool rejected");
  assertEq((await rpc("resources/list")).error.code === -32601, "mcp unknown method");
  assertEq((await handleMcpMessage(deps, { nope: true })).error.code === -32600, "mcp invalid request");
  assertEq((await handleMcpMessage(deps, "junk")).error.code === -32600, "mcp non-object rejected");

  // Routes through the real Worker handler with seeded KV.
  const kvData = new Map([
    ["drop:latest", JSON.stringify(drop)],
    ["drop:2026-12-31", JSON.stringify(drop)],
  ]);
  const env = {
    RABBIT_HOLE: {
      get: async (k) => kvData.get(k) ?? null,
      put: async (k, v) => { kvData.set(k, v); },
      list: async () => ({ keys: [...kvData.keys()].map((name) => ({ name })), list_complete: true }),
    },
    AI: { run: async () => { throw new Error("no AI in api tests"); } },
  };
  const req = (path, init) => worker.fetch(new Request("https://futurevest.online" + path, init), env, { waitUntil() {} });
  const latestRes = await req("/api/latest.json");
  const latestBody = await latestRes.json();
  assertEq(latestRes.status === 200 && latestBody.count === 2
    && latestRes.headers.get("access-control-allow-origin") === "*"
    && (latestRes.headers.get("content-type") ?? "").includes("application/json")
    && (latestRes.headers.get("cache-control") ?? "").includes("s-maxage"), "route /api/latest.json headers + body");
  const datedRes = await req("/api/drops/2026-12-31.json");
  assertEq(datedRes.status === 200 && (await datedRes.json()).date === "2026-12-31", "route /api/drops/:date.json");
  const missingRes = await req("/api/drops/2026-12-25.json");
  assertEq(missingRes.status === 404 && (await missingRes.json()).error.includes("2026-12-25"), "route dated 404 JSON");
  assertEq((await req("/api/drops/junk.json")).status === 404, "route junk date 404 JSON");
  const mcpGet = await req("/mcp");
  assertEq(mcpGet.status === 405 && mcpGet.headers.get("allow") === "POST, OPTIONS", "route GET /mcp 405");
  const mcpPost = await req("/mcp", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }),
  });
  assertEq(mcpPost.status === 200 && (await mcpPost.json()).result.tools.length === 3, "route POST /mcp tools/list");
  const mcpBad = await req("/mcp", { method: "POST", body: "not json" });
  assertEq(mcpBad.status === 400 && (await mcpBad.json()).error.code === -32700, "route POST /mcp parse error");
  const mcpNote = await req("/mcp", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });
  assertEq(mcpNote.status === 202, "route POST /mcp notification 202");
  const home = await (await req("/")).text();
  assertEq(home.includes("/api/latest.json") && home.includes("futurevest.online/mcp") && home.includes("Copy config"), "footer connect note + copy config");
}
console.log("ALL LOCAL TESTS PASSED");
