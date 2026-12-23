// Server-rendered page, Hallmark redesign (2026-12-23), Editorial theme:
// warm white uncoated stock, condensed Bricolage Grotesque heads over
// Source Serif 4 reading text, heavy ink rule over 1px hairlines, one
// printer's green, square corners. Content and wiring preserved from
// the previous design; the system and composition are new.
import type { Find } from "./types";

const ESCAPES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

function row(f: Find, i: number): string {
  return `<article class="find${f.featured ? " lead" : ""}" data-category="${esc(f.category)}">
    <p class="find-meta"><span class="no">${String(i + 1).padStart(2, "0")}</span> ${esc(f.category)}${f.featured ? ' <span class="pick">Pick of the drop</span>' : ""}</p>
    <h2><a href="${esc(f.url)}" rel="noopener" target="_blank">${esc(f.title)}</a></h2>
    <p class="hook">${esc(f.hook)}</p>
    <p class="why">${esc(f.why)}</p>
    <p class="try"><strong>Try this.</strong> ${esc(f.tryThis)}</p>
    <p class="source">Source: ${esc(f.source)}</p>
  </article>`;
}

export function page(dropDate: string, finds: Find[]): string {
  const categories = ["All", ...new Set(finds.map((f) => f.category))];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The AI Rabbit Hole — Future Vest</title>
<meta name="description" content="The AI Rabbit Hole by Yashwanth Reddy: a daily drop of new AI skills, plugins, dev tools and models, auto-published every morning from a Cloudflare Worker. Principal Consultant and full-stack developer, Hyderabad.">
<meta name="author" content="Yashwanth Reddy">
<meta property="og:title" content="The AI Rabbit Hole — Future Vest">
<meta property="og:description" content="A daily drop of new, innovative and fun things in AI, by full-stack developer Yashwanth Reddy.">
<meta property="og:type" content="website">
<meta property="og:url" content="https://futurevest.online/">
<link rel="canonical" href="https://futurevest.online/">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wdth,wght@12..96,75..100,500..800&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&display=swap" rel="stylesheet">
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Person","name":"Yashwanth Reddy","jobTitle":"Principal Consultant, Full-Stack Developer","worksFor":{"@type":"Organization","name":"Abjayon"},"address":{"@type":"PostalAddress","addressLocality":"Hyderabad","addressCountry":"IN"},"url":"https://futurevest.online/","sameAs":["https://in.linkedin.com/in/yashwanth-reddy-yenugu","https://github.com/yashwanth-yenugu"],"knowsAbout":["JavaScript","TypeScript","Vue.js","Stencil.js","Angular","Cloudflare Workers","AI agents"]}
</script>
<style>
/* Hallmark · theme: Editorial · genre: editorial · material: warm white stock, condensed heads, serif reading text, heavy rule over hairlines, one printer's green · redesign of futurevest.online, content and wiring preserved */
/* Hallmark critique: no eyebrows, no tracked capitals, no middle-dot meta, no pills, no mono labels; labels are the display face a step smaller, sentence case */
:root {
  --color-paper: oklch(97% 0.007 86); --color-paper-2: oklch(94% 0.010 86);
  --color-ink: oklch(16% 0.012 280); --color-ink-2: oklch(29% 0.011 280);
  --color-muted: oklch(44% 0.010 75);
  --color-rule: oklch(85% 0.009 85); --color-rule-2: oklch(64% 0.010 80);
  --color-accent: oklch(45% 0.130 152); --color-accent-ink: oklch(98% 0.005 88);
  --color-focus: oklch(45% 0.135 152);
  --font-display: "Bricolage Grotesque", ui-sans-serif, sans-serif;
  --font-body: "Source Serif 4", ui-serif, Georgia, serif;
  --rule-hair: 1px; --rule-heavy: 4px;
  --space-xs: 8px; --space-sm: 14px; --space-md: 22px; --space-lg: 36px; --space-xl: 56px;
  --dur-short: 160ms; --ease-out: cubic-bezier(0.2, 0.7, 0.2, 1);
}
* { box-sizing: border-box; }
html, body { overflow-x: clip; }
body {
  margin: 0; background: var(--color-paper); color: var(--color-ink-2);
  font-family: var(--font-body); font-size: 18px; line-height: 1.55;
  font-optical-sizing: auto; font-variant-numeric: oldstyle-nums;
}
.wrap { max-width: 920px; margin: 0 auto; padding: var(--space-lg) var(--space-md) var(--space-xl); }
h1, h2, h3 {
  font-family: var(--font-display); font-weight: 800; color: var(--color-ink);
  font-variation-settings: "wdth" 75, "opsz" 96; letter-spacing: -0.012em;
  overflow-wrap: break-word; min-width: 0;
  font-variant-numeric: lining-nums tabular-nums;
}
a { color: var(--color-ink); text-decoration-color: var(--color-rule-2); text-underline-offset: 0.2em; transition: text-decoration-color var(--dur-short) var(--ease-out); }
a:hover { text-decoration-color: var(--color-accent); }
:focus-visible { outline: 3px solid var(--color-focus); outline-offset: 2px; }
::selection { background: color-mix(in oklab, var(--color-accent) 22%, transparent); }

.masthead { border-top: var(--rule-heavy) solid var(--color-ink); padding-top: var(--space-md); }
.masthead-top {
  display: flex; justify-content: space-between; gap: var(--space-sm); flex-wrap: wrap;
  font-family: var(--font-display); font-weight: 500; font-size: 15px; color: var(--color-ink);
}
h1 { font-size: clamp(56px, 11vw, 104px); line-height: 0.92; margin: var(--space-sm) 0; }
.standfirst { font-size: clamp(21px, 3.4vw, 27px); line-height: 1.3; color: var(--color-ink); max-width: 42rem; margin: 0 0 var(--space-sm); }
.byline { font-size: 17px; max-width: 42rem; margin: 0 0 var(--space-sm); }
.byline strong { color: var(--color-ink); }
.dateline {
  font-family: var(--font-display); font-weight: 500; font-size: 15px; color: var(--color-muted);
  border-top: var(--rule-hair) solid var(--color-rule); padding-top: var(--space-xs); margin: 0;
}

.filters { display: flex; gap: var(--space-xs); flex-wrap: wrap; margin: var(--space-lg) 0 var(--space-xs); }
.filters button {
  font-family: var(--font-display); font-weight: 500; font-size: 15px;
  background: none; border: var(--rule-hair) solid var(--color-rule-2); border-radius: 0;
  color: var(--color-ink); min-height: 44px; padding: 0 var(--space-sm); cursor: pointer;
  transition: background-color var(--dur-short) var(--ease-out), color var(--dur-short) var(--ease-out);
}
.filters button:hover { border-color: var(--color-ink); }
.filters button[aria-pressed="true"] { background: var(--color-ink); border-color: var(--color-ink); color: var(--color-paper); }

.find { border-top: var(--rule-hair) solid var(--color-rule); padding: var(--space-md) 0; }
.find[hidden] { display: none; }
.find-meta {
  font-family: var(--font-display); font-weight: 500; font-size: 15px;
  color: var(--color-muted); margin: 0 0 6px;
}
.find-meta .no { color: var(--color-ink); font-variant-numeric: lining-nums tabular-nums; }
.find-meta .pick { background: var(--color-accent); color: var(--color-accent-ink); padding: 1px 8px; margin-left: 6px; }
.find h2 { font-size: clamp(27px, 4.6vw, 38px); line-height: 1.0; margin: 0 0 var(--space-xs); }
.find.lead h2 { font-size: clamp(38px, 7vw, 60px); line-height: 0.95; }
.find h2 a { text-decoration: none; }
.find h2 a:hover { text-decoration: underline; text-decoration-color: var(--color-accent); text-decoration-thickness: 3px; }
.hook { font-size: 20px; line-height: 1.4; color: var(--color-ink); margin: 0 0 6px; max-width: 44rem; }
.why { margin: 0 0 var(--space-xs); max-width: 44rem; }
.try { margin: 0 0 6px; max-width: 44rem; }
.try strong { color: var(--color-ink); font-weight: 600; }
.source { font-family: var(--font-display); font-weight: 500; font-size: 14px; color: var(--color-muted); margin: 0; }

.trial {
  background: var(--color-paper-2); border-top: var(--rule-heavy) solid var(--color-ink);
  padding: var(--space-md); margin: var(--space-xl) 0 0;
}
.trial h2 { font-size: clamp(30px, 5vw, 42px); line-height: 1.0; margin: 0 0 var(--space-xs); }
.trial p { margin: 0 0 var(--space-xs); max-width: 44rem; }
.trial .verdict { font-family: var(--font-display); font-weight: 500; font-size: 15px; color: var(--color-ink); margin: 0; }

.builder { background: var(--color-ink); color: var(--color-paper); margin: var(--space-xl) calc(-1 * var(--space-md)) 0; padding: var(--space-lg) var(--space-md); }
.builder h2 { color: var(--color-paper); font-size: clamp(36px, 6.5vw, 58px); line-height: 0.95; margin: 0 0 var(--space-sm); }
.builder p { max-width: 44rem; margin: 0 0 var(--space-md); color: color-mix(in oklab, var(--color-paper) 88%, transparent); }
.skills { list-style: none; padding: 0; margin: 0 0 var(--space-md); display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); }
.skills li {
  font-family: var(--font-display); font-weight: 500; font-size: 15px;
  border-top: var(--rule-hair) solid color-mix(in oklab, var(--color-paper) 30%, transparent);
  padding: var(--space-xs) var(--space-sm) var(--space-xs) 0;
}
.proof { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: var(--space-md); margin: 0 0 var(--space-lg); }
.proof div { border-top: var(--rule-hair) solid color-mix(in oklab, var(--color-paper) 30%, transparent); padding-top: var(--space-sm); }
.proof strong { display: block; font-family: var(--font-display); font-weight: 800; font-variation-settings: "wdth" 75, "opsz" 96; font-size: 22px; color: var(--color-paper); margin-bottom: 4px; }
.proof span { font-size: 16px; line-height: 1.5; color: color-mix(in oklab, var(--color-paper) 82%, transparent); }
.cta { display: flex; gap: var(--space-xs); flex-wrap: wrap; }
.cta a {
  font-family: var(--font-display); font-weight: 500; font-size: 16px; text-decoration: none;
  min-height: 48px; display: inline-flex; align-items: center; padding: 0 var(--space-md);
  border: var(--rule-hair) solid var(--color-paper); color: var(--color-paper); border-radius: 0;
  transition: background-color var(--dur-short) var(--ease-out), color var(--dur-short) var(--ease-out);
}
.cta a.primary { background: var(--color-paper); color: var(--color-ink); }
.cta a:hover { background: var(--color-accent); border-color: var(--color-accent); color: var(--color-accent-ink); }
.builder :focus-visible { outline-color: var(--color-paper); }

footer { border-top: var(--rule-heavy) solid var(--color-ink); margin-top: var(--space-xl); padding-top: var(--space-sm); font-size: 16px; }
footer p { margin: 0 0 4px; }

@media (max-width: 560px) {
  body { font-size: 17px; }
  .wrap { padding: var(--space-md) var(--space-sm) var(--space-lg); }
  .builder { margin-left: calc(-1 * var(--space-sm)); margin-right: calc(-1 * var(--space-sm)); padding: var(--space-md) var(--space-sm); }
  .skills { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .cta a { flex: 1 1 auto; justify-content: center; }
}
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; }
}
</style>
</head>
<body>
<main class="wrap">
  <header class="masthead">
    <div class="masthead-top"><span>Future Vest</span><span>Hyderabad, India</span></div>
    <h1>The AI Rabbit Hole</h1>
    <p class="standfirst">A daily drop of new, innovative and occasionally ridiculous things in AI. Agent skills, plugins, dev tools and models worth your curiosity. Not a catalogue. A rabbit hole.</p>
    <p class="byline">By <strong>Yashwanth Reddy</strong>, Principal Consultant and full-stack developer. This page is my daily proof of work: curated with my AI agent, published automatically every morning. <a href="https://in.linkedin.com/in/yashwanth-reddy-yenugu" rel="noopener" target="_blank">Connect on LinkedIn</a></p>
    <p class="dateline">Drop of ${esc(dropDate)}, ${finds.length} finds, auto-published daily</p>
  </header>

  <nav class="filters" aria-label="Filter finds by kind">
    ${categories.map((c, i) => `<button type="button" data-filter="${esc(c)}" aria-pressed="${i === 0}">${esc(c)}</button>`).join("")}
  </nav>

  <section id="finds">
    ${finds.map(row).join("\n")}
  </section>

  <aside class="trial">
    <h2>Trial of the week: heydamir/unslop</h2>
    <p>One find a week gets actually tried, not just bookmarked. First trial: the skill that turns AI-looking UI into a designed interface. The before-and-after was immediate, and this page now wears the result. Editorial type, hairline rules, one printer's green, nothing decorative.</p>
    <p class="verdict">Verdict: keep. New trial every Monday.</p>
  </aside>

  <section class="builder" id="builder">
    <h2>Yashwanth Reddy builds for the web, and with AI.</h2>
    <p>Principal Consultant at Abjayon in Hyderabad, where the day job is full-stack development: client-side JavaScript and TypeScript, Vue and Stencil components, and the unglamorous plumbing that makes products hold together. Future Vest is my side-project lab, and this site is one of its exhibits.</p>
    <ul class="skills">
      <li>JavaScript</li><li>TypeScript</li><li>Vue.js</li><li>Stencil.js</li><li>Angular</li>
      <li>Full-stack development</li><li>Cloudflare Workers</li><li>AI agents and tooling</li><li>Oracle Cloud</li>
    </ul>
    <div class="proof">
      <div><strong>This site, daily</strong><span>A Cloudflare Worker that republishes itself every morning with a fresh, sourced drop of AI finds. No CMS, no manual deploy.</span></div>
      <div><strong>Edge experiments</strong><span>Fifteen Workers and three Pages projects on Cloudflare, from realtime chat with Durable Objects to LLM routing and image models.</span></div>
      <div><strong>Agent workflows</strong><span>Daily curation, weekly tool trials with keep-or-skip verdicts, and automation that has to earn its place or get deleted.</span></div>
    </div>
    <div class="cta">
      <a class="primary" href="https://in.linkedin.com/in/yashwanth-reddy-yenugu" rel="noopener" target="_blank">Connect on LinkedIn</a>
      <a href="https://github.com/yashwanth-yenugu" rel="noopener" target="_blank">GitHub</a>
      <a href="mailto:hello@futurevest.online">hello@futurevest.online</a>
    </div>
  </section>

  <footer>
    <p>futurevest.online is Yashwanth Reddy's side-project front door, served from the edge by a Cloudflare Worker and republished every morning.</p>
    <p>Finds link to their sources. Star counts as reported on the drop date.</p>
  </footer>
</main>
<script>
  const buttons = document.querySelectorAll("[data-filter]");
  const finds = document.querySelectorAll(".find");
  buttons.forEach((b) => b.addEventListener("click", () => {
    buttons.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    const f = b.dataset.filter;
    finds.forEach((el) => { el.hidden = f !== "All" && el.dataset.category !== f; });
  }));
</script>
</body>
</html>`;
}
