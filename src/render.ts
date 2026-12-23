// Server-rendered public page for futurevest.online.
//
// Audience, in order:
//   1. Recruiters arriving from LinkedIn — who he is, his title, proof
//      he builds real things, and how to contact him, in 10 seconds.
//   2. Developers browsing today's AI finds — scannable, clickable,
//      filterable cards.
// This is a public product page, not a copy of any private workspace:
// identity appears once (hero), no favourites/notes/internal language,
// and every control on the page works (category filter, demo slider,
// links, CTAs). The weekly trial is shown WITH its demo, never as a
// bare verdict a visitor cannot inspect.
import type { Find } from "./types";

const ESCAPES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

// Current weekly trial. Shape mirrors what a KV-stored trial would
// carry; the demo itself is hand-built markup (see trialSection) —
// arbitrary AI-generated code is never executed on this public page.
const CURRENT_TRIAL = {
  name: "heydamir/unslop",
  url: "https://github.com/heydamir/unslop",
  what: "A skill for coding agents that turns generic AI-looking UI into a designed interface.",
  verdict: "Keep",
  verdictWhy: "The before-and-after is immediate — drag the slider and judge for yourself.",
};

const LINKEDIN = "https://in.linkedin.com/in/yashwanth-reddy-yenugu";
const GITHUB = "https://github.com/yashwanth-yenugu";
const EMAIL = "hello@futurevest.online";

// One colour per category, used for the dot on each card and filter chip.
const CATEGORY_COLORS: Record<string, string> = {
  "Skill": "#7c3aed",
  "Plugin": "#db2777",
  "Dev tool": "#2563eb",
  "Model": "#059669",
  "Fun": "#d97706",
};
const dot = (category: string): string =>
  `<span class="dot" style="background:${CATEGORY_COLORS[category] ?? "#64748b"}" aria-hidden="true"></span>`;

function card(f: Find): string {
  return `<article class="card${f.featured ? " featured" : ""}" data-category="${esc(f.category)}">
    <div class="card-top">
      <span class="category">${dot(f.category)}${esc(f.category)}</span>
      ${f.featured ? '<span class="badge">Start here</span>' : `<span class="source">${esc(f.source)}</span>`}
    </div>
    <h3><a href="${esc(f.url)}" rel="noopener" target="_blank">${esc(f.title)}<span class="arrow" aria-hidden="true">↗</span></a></h3>
    <p class="hook">${esc(f.hook)}</p>
    <p class="why">${esc(f.why)}</p>
    ${f.tryThis ? `<p class="try"><strong>Try it:</strong> ${esc(f.tryThis)}</p>` : ""}
    ${f.featured ? `<p class="source">via ${esc(f.source)}</p>` : ""}
  </article>`;
}

export function page(dropDate: string, finds: Find[]): string {
  const categories = [...new Set(finds.map((f) => f.category))];
  const countFor = (c: string) => finds.filter((f) => f.category === c).length;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Yashwanth Reddy — Principal Consultant &amp; Full-Stack Developer | Future Vest</title>
<meta name="description" content="Yashwanth Reddy, Principal Consultant and full-stack developer in Hyderabad. Future Vest is his public lab: The AI Rabbit Hole, a daily drop of new AI skills, plugins, dev tools and models, gathered, curated and published automatically every morning by a Cloudflare Worker he built.">
<meta name="author" content="Yashwanth Reddy">
<meta property="og:title" content="Yashwanth Reddy — Future Vest">
<meta property="og:description" content="Principal Consultant and full-stack developer, Hyderabad. Daily AI finds, auto-published every morning by a Cloudflare Worker.">
<meta property="og:type" content="website">
<meta property="og:url" content="https://futurevest.online/">
<link rel="canonical" href="https://futurevest.online/">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%232563eb'/%3E%3Ctext x='32' y='44' font-family='sans-serif' font-size='36' font-weight='700' fill='white' text-anchor='middle'%3EF%3C/text%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Person","name":"Yashwanth Reddy","jobTitle":"Principal Consultant, Full-Stack Developer","worksFor":{"@type":"Organization","name":"Abjayon"},"address":{"@type":"PostalAddress","addressLocality":"Hyderabad","addressCountry":"IN"},"url":"https://futurevest.online/","email":"${EMAIL}","sameAs":["${LINKEDIN}","${GITHUB}"],"knowsAbout":["JavaScript","TypeScript","Vue.js","Stencil.js","Angular","Cloudflare Workers","AI agents"]}
  // Unslop demo slider: clip the "after" panel and move the divider.
  const slider = document.getElementById("demo-slider");
  const after = document.getElementById("demo-after");
  const divider = document.getElementById("demo-divider");
  if (slider && after && divider) {
    const apply = () => {
      after.style.clipPath = "inset(0 0 0 " + slider.value + "%)";
      divider.style.left = slider.value + "%";
    };
    slider.addEventListener("input", apply);
    apply();
  }
</script>
<style>
:root {
  --bg: #f8fafc; --surface: #ffffff; --surface-soft: #f1f5f9;
  --ink: #0f172a; --body: #334155; --muted: #64748b;
  --line: #e2e8f0; --accent: #2563eb; --accent-dark: #1d4ed8;
  --accent-soft: #eff6ff; --radius: 16px;
  --shadow: 0 1px 2px rgb(15 23 42 / 0.05), 0 8px 24px -12px rgb(15 23 42 / 0.12);
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
html, body { overflow-x: clip; }
body {
  margin: 0; background: var(--bg); color: var(--body);
  font-family: "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 16px; line-height: 1.6; -webkit-font-smoothing: antialiased;
}
.wrap { max-width: 1080px; margin: 0 auto; padding: 0 24px; }
a { color: var(--accent); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
::selection { background: #bfdbfe; }

/* Header: wordmark + contact links, nothing else. */
header { background: var(--surface); border-bottom: 1px solid var(--line); }
.header-inner {
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px; flex-wrap: wrap; padding-top: 16px; padding-bottom: 16px;
}
.wordmark { display: inline-flex; align-items: center; gap: 10px; font-weight: 800; font-size: 18px; color: var(--ink); text-decoration: none; letter-spacing: -0.01em; }
.wordmark .mark {
  width: 30px; height: 30px; border-radius: 8px; background: var(--accent);
  color: #fff; display: inline-flex; align-items: center; justify-content: center;
  font-size: 17px; font-weight: 800;
}
nav.links { display: flex; gap: 4px; flex-wrap: wrap; }
nav.links a {
  color: var(--body); text-decoration: none; font-weight: 500; font-size: 15px;
  padding: 8px 12px; border-radius: 999px;
}
nav.links a:hover { background: var(--surface-soft); color: var(--ink); }

/* Hero: the one place identity lives. */
.hero { padding: 64px 0 48px; max-width: 760px; }
.hero h1 { font-size: clamp(36px, 6vw, 54px); line-height: 1.08; letter-spacing: -0.025em; color: var(--ink); margin: 0 0 12px; font-weight: 800; }
.hero .role { font-size: clamp(18px, 3vw, 22px); font-weight: 600; color: var(--accent-dark); margin: 0 0 16px; }
.hero .lede { font-size: 18px; margin: 0 0 28px; }
.cta { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 32px; }
.btn {
  display: inline-flex; align-items: center; min-height: 48px; padding: 0 22px;
  border-radius: 999px; font-weight: 600; font-size: 16px; text-decoration: none;
  border: 1px solid var(--line); background: var(--surface); color: var(--ink);
}
.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn.primary:hover { background: var(--accent-dark); }
.btn:not(.primary):hover { border-color: var(--muted); }
.proof { display: flex; gap: 8px; flex-wrap: wrap; list-style: none; margin: 0; padding: 0; }
.proof li {
  background: var(--surface); border: 1px solid var(--line); border-radius: 999px;
  padding: 6px 14px; font-size: 14px; font-weight: 500; color: var(--body);
}
.proof li strong { color: var(--ink); font-weight: 700; }
.proof .live { color: #059669; font-weight: 700; }

/* Today's finds. */
section.finds { padding: 8px 0 64px; }
.section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }
.section-head h2 { font-size: 28px; letter-spacing: -0.02em; color: var(--ink); margin: 0; font-weight: 800; }
.section-head p { margin: 0; color: var(--muted); font-size: 15px; }
.filters { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 24px; }
.filters button {
  font: inherit; font-size: 14px; font-weight: 600; cursor: pointer;
  display: inline-flex; align-items: center; gap: 7px; min-height: 40px;
  padding: 0 16px; border-radius: 999px; border: 1px solid var(--line);
  background: var(--surface); color: var(--body);
}
.filters button:hover { border-color: var(--muted); color: var(--ink); }
.filters button[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: #fff; }
.filters .count { font-weight: 500; opacity: 0.65; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; display: inline-block; }

.grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
.card {
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius);
  padding: 22px; display: flex; flex-direction: column; box-shadow: var(--shadow);
}
.card[hidden] { display: none; }
.card.featured { grid-column: span 2; border-color: #bfdbfe; background: var(--accent-soft); }
.card-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.category { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 700; color: var(--ink); }
.source { font-size: 13px; color: var(--muted); }
.badge { background: var(--accent); color: #fff; font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 999px; }
.card h3 { font-size: 20px; line-height: 1.3; letter-spacing: -0.01em; margin: 0 0 10px; font-weight: 700; overflow-wrap: break-word; }
.card.featured h3 { font-size: 26px; }
.card h3 a { color: var(--ink); text-decoration: none; }
.card h3 a:hover { color: var(--accent-dark); text-decoration: underline; text-underline-offset: 3px; }
.card h3 .arrow { color: var(--muted); font-size: 0.75em; margin-left: 5px; }
.hook { margin: 0 0 8px; font-weight: 500; color: var(--ink); }
.why { margin: 0 0 16px; font-size: 15px; }
.try {
  margin: auto 0 0; padding-top: 14px; border-top: 1px solid var(--line);
  font-size: 14px; color: var(--body);
}
.try strong { color: var(--accent-dark); }
.card.featured .source { margin: 12px 0 0; }
.showing { color: var(--muted); font-size: 14px; margin: 20px 0 0; }

/* Trial of the week: verdict plus a demo visitors can actually play with. */
section.trial { padding: 0 0 64px; }
.trial-card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow); padding: 28px; }
.trial-head { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 8px; }
.trial-head h2 { font-size: 28px; letter-spacing: -0.02em; color: var(--ink); margin: 0; font-weight: 800; }
.verdict { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; font-weight: 700; font-size: 14px; padding: 5px 14px; border-radius: 999px; white-space: nowrap; }
.trial-card .what { margin: 0 0 6px; font-size: 17px; color: var(--ink); font-weight: 500; }
.trial-card .what a { color: var(--ink); }
.trial-card .why-verdict { margin: 0 0 24px; }
.demo { position: relative; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
.demo-panel { padding: 36px 32px; min-height: 240px; }
.demo-after { position: absolute; inset: 0; clip-path: inset(0 0 0 50%); }
.demo-label { position: absolute; top: 12px; font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 999px; z-index: 2; }
.demo-label.before { left: 12px; background: rgb(15 23 42 / 0.75); color: #fff; }
.demo-label.after { right: 12px; background: var(--ink); color: #fff; }
.demo-divider { position: absolute; top: 0; bottom: 0; left: 50%; width: 2px; background: var(--ink); z-index: 2; pointer-events: none; }
/* Before: deliberately generic AI-slop UI. */
.slop { background: linear-gradient(135deg, #7c3aed, #db2777 55%, #f59e0b); color: #fff; text-align: center; }
.slop .pill { display: inline-block; background: rgb(255 255 255 / 0.25); border-radius: 999px; padding: 4px 16px; font-size: 13px; font-weight: 600; margin-bottom: 16px; }
.slop h3 { font-size: 34px; margin: 0 0 10px; font-weight: 800; line-height: 1.15; }
.slop p { margin: 0 auto 20px; max-width: 420px; opacity: 0.92; }
.slop .slop-btn { display: inline-block; background: #fff; color: #7c3aed; font-weight: 700; padding: 12px 30px; border-radius: 999px; box-shadow: 0 10px 30px rgb(0 0 0 / 0.35); }
.slop .slop-btn2 { display: inline-block; border: 2px solid rgb(255 255 255 / 0.7); color: #fff; font-weight: 600; padding: 10px 26px; border-radius: 999px; margin-left: 8px; }
/* After: the same content, designed. */
.clean { background: #fff; color: var(--body); }
.clean .kicker { font-size: 13px; font-weight: 700; color: var(--accent-dark); margin: 0 0 10px; }
.clean h3 { font-size: 30px; margin: 0 0 10px; font-weight: 800; color: var(--ink); letter-spacing: -0.02em; line-height: 1.15; }
.clean p { margin: 0 0 20px; max-width: 440px; }
.clean .clean-btn { display: inline-block; background: var(--ink); color: #fff; font-weight: 600; padding: 11px 22px; border-radius: 10px; }
.clean .clean-link { color: var(--accent-dark); font-weight: 600; margin-left: 14px; }
.demo-controls { display: flex; align-items: center; gap: 14px; margin-top: 16px; flex-wrap: wrap; }
.demo-controls label { font-weight: 600; font-size: 14px; color: var(--ink); }
.demo-controls input[type="range"] { flex: 1 1 220px; min-height: 40px; accent-color: var(--accent); cursor: pointer; }
.demo-controls .hint { font-size: 14px; color: var(--muted); }
@media (max-width: 600px) {
  .trial-card { padding: 20px; }
  .demo-panel { padding: 44px 20px 28px; min-height: 300px; }
  .slop h3, .clean h3 { font-size: 26px; }
}

/* How this site works: the skills proof, stated once. */
section.how { background: var(--surface); border-top: 1px solid var(--line); padding: 56px 0; }
section.how h2 { font-size: 28px; letter-spacing: -0.02em; color: var(--ink); margin: 0 0 12px; font-weight: 800; }
section.how .intro { max-width: 720px; margin: 0 0 32px; font-size: 17px; }
.steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; margin-bottom: 32px; }
.step { background: var(--bg); border: 1px solid var(--line); border-radius: var(--radius); padding: 22px; }
.step .num {
  width: 30px; height: 30px; border-radius: 50%; background: var(--accent); color: #fff;
  display: inline-flex; align-items: center; justify-content: center;
  font-weight: 700; font-size: 15px; margin-bottom: 14px;
}
.step h3 { margin: 0 0 8px; font-size: 17px; color: var(--ink); font-weight: 700; }
.step p { margin: 0; font-size: 15px; }
.tech { display: flex; gap: 8px; flex-wrap: wrap; list-style: none; margin: 0; padding: 0; }
.tech li { background: var(--surface-soft); border-radius: 999px; padding: 6px 14px; font-size: 14px; font-weight: 600; color: var(--ink); }

footer { padding: 28px 0 36px; color: var(--muted); font-size: 14px; }
footer p { margin: 0; }

@media (max-width: 900px) {
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .card.featured { grid-column: span 2; }
  .steps { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 600px) {
  .wrap { padding: 0 18px; }
  .hero { padding: 44px 0 36px; }
  .grid { grid-template-columns: minmax(0, 1fr); }
  .card.featured { grid-column: span 1; }
  .cta .btn { flex: 1 1 auto; justify-content: center; }
  nav.links a { padding: 8px 9px; }
}
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
}
</style>
</head>
<body>
<header>
  <div class="wrap header-inner">
    <a class="wordmark" href="/"><span class="mark" aria-hidden="true">F</span>Future Vest</a>
    <nav class="links" aria-label="Contact">
      <a href="${LINKEDIN}" rel="noopener" target="_blank">LinkedIn</a>
      <a href="${GITHUB}" rel="noopener" target="_blank">GitHub</a>
      <a href="mailto:${EMAIL}">${EMAIL}</a>
    </nav>
  </div>
</header>

<main>
  <div class="wrap">
    <section class="hero">
      <h1>Yashwanth Reddy</h1>
      <p class="role">Principal Consultant &amp; Full-Stack Developer, Hyderabad</p>
      <p class="lede">I build web products with JavaScript and TypeScript — Vue, Stencil and Angular on the front, Cloudflare Workers and AI agents behind them. This site is the proof: it gathers, curates and publishes a fresh drop of AI finds every morning, entirely on its own.</p>
      <div class="cta">
        <a class="btn primary" href="${LINKEDIN}" rel="noopener" target="_blank">Connect on LinkedIn</a>
        <a class="btn" href="#finds">See today&rsquo;s finds</a>
      </div>
      <ul class="proof">
        <li><span class="live">●</span> <strong>Today&rsquo;s drop:</strong> ${esc(dropDate)}</li>
        <li><strong>${finds.length} finds</strong>, each linked to its source</li>
        <li>Auto-published this morning — no manual posting</li>
      </ul>
    </section>

    <section class="finds" id="finds">
      <div class="section-head">
        <h2>Today&rsquo;s AI finds</h2>
        <p>New skills, plugins, dev tools and models worth a developer&rsquo;s time.</p>
      </div>
      <div class="filters" role="group" aria-label="Filter finds by category">
        <button type="button" data-filter="All" aria-pressed="true">All <span class="count">${finds.length}</span></button>
        ${categories.map((c) => `<button type="button" data-filter="${esc(c)}" aria-pressed="false">${dot(c)}${esc(c)} <span class="count">${countFor(c)}</span></button>`).join("\n        ")}
      </div>
      <div class="grid">
        ${finds.map(card).join("\n        ")}
      </div>
      <p class="showing" id="showing" aria-live="polite">Showing all ${finds.length} finds.</p>
    </section>
  </div>

  <div class="wrap">
    <section class="trial" id="trial">
      <div class="trial-card">
        <div class="trial-head">
          <h2>Trial of the week</h2>
          <span class="verdict">Verdict: ${CURRENT_TRIAL.verdict}</span>
        </div>
        <p class="what"><a href="${CURRENT_TRIAL.url}" rel="noopener" target="_blank">${CURRENT_TRIAL.name}</a> — ${CURRENT_TRIAL.what}</p>
        <p class="why-verdict">One AI find a week gets actually tried here, not just listed. ${CURRENT_TRIAL.verdictWhy}</p>
        <div class="demo" id="unslop-demo">
          <span class="demo-label before">Before</span>
          <span class="demo-label after">After unslop</span>
          <div class="demo-panel slop" aria-hidden="true">
            <span class="pill">✨ New &amp; Improved</span>
            <h3>Supercharge Your Workflow Today!</h3>
            <p>Unlock the power of our revolutionary all-in-one platform and take your productivity to the next level with cutting-edge solutions.</p>
            <span class="slop-btn">Get Started Free →</span><span class="slop-btn2">Learn More</span>
          </div>
          <div class="demo-panel clean demo-after" id="demo-after" aria-hidden="true">
            <p class="kicker">Workflow software</p>
            <h3>Ship the work, skip the busywork.</h3>
            <p>One place for tasks, docs and decisions — set up in minutes, no migration project required.</p>
            <span class="clean-btn">Start free</span><span class="clean-link">See how it works</span>
          </div>
          <div class="demo-divider" id="demo-divider" aria-hidden="true"></div>
        </div>
        <div class="demo-controls">
          <label for="demo-slider">Compare</label>
          <input type="range" id="demo-slider" min="0" max="100" value="50" aria-label="Reveal the unslop redesign">
          <span class="hint">Drag to reveal the redesign. Same content, designed instead of decorated.</span>
        </div>
      </div>
    </section>
  </div>

  <section class="how">
    <div class="wrap">
      <h2>How this site works</h2>
      <p class="intro">No CMS, no manual posting, no one pressing publish. A scheduled Cloudflare Worker does the whole run every morning — the same kind of system I build for clients, running in public where you can inspect the output.</p>
      <div class="steps">
        <div class="step">
          <span class="num" aria-hidden="true">1</span>
          <h3>Gather</h3>
          <p>A cron trigger collects fresh candidates from GitHub, Hacker News, Hugging Face and DEV — new agent skills, plugins, dev tools and models.</p>
        </div>
        <div class="step">
          <span class="num" aria-hidden="true">2</span>
          <h3>Curate</h3>
          <p>Workers AI picks the finds worth your time and writes the summaries. Every published link is validated against the gathered candidates, so nothing is invented.</p>
        </div>
        <div class="step">
          <span class="num" aria-hidden="true">3</span>
          <h3>Publish</h3>
          <p>The drop is stored in KV and served from the edge. If a run ever fails, yesterday&rsquo;s drop stays up — the page never goes blank.</p>
        </div>
      </div>
      <ul class="tech">
        <li>TypeScript</li><li>Hono</li><li>Cloudflare Workers</li><li>Workers AI</li>
        <li>KV</li><li>Cron Triggers</li><li>Vue</li><li>Stencil</li><li>Angular</li>
      </ul>
    </div>
  </section>
</main>

<footer>
  <div class="wrap">
    <p>Future Vest — a side-project lab. Finds link to their sources; counts are as reported on the drop date.</p>
  </div>
</footer>

<script>
  // Category filter: plain client-side show/hide, no framework.
  const buttons = document.querySelectorAll("[data-filter]");
  const cards = document.querySelectorAll(".card[data-category]");
  const showing = document.getElementById("showing");
  buttons.forEach((b) => b.addEventListener("click", () => {
    buttons.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    const f = b.dataset.filter;
    let visible = 0;
    cards.forEach((el) => {
      el.hidden = f !== "All" && el.dataset.category !== f;
      if (!el.hidden) visible++;
    });
    showing.textContent = f === "All"
      ? "Showing all " + visible + " finds."
      : "Showing " + visible + " " + f + (visible === 1 ? " find." : " finds.");
  }));
</script>
</body>
</html>`;
}
