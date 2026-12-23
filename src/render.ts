// Server-rendered editorial page. No framework templating: plain
// template strings, exactly as the original single-file Worker.
import type { Find } from "./types";

const ESCAPES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

function card(f: Find, i: number): string {
  return `<article class="find${f.featured ? " featured" : ""}" data-category="${esc(f.category)}">
    <div class="meta"><span class="no">${String(i + 1).padStart(2, "0")}</span><span class="cat">${esc(f.category)}</span>${f.featured ? '<span class="pick">Pick of the drop</span>' : ""}</div>
    <h2><a href="${esc(f.url)}" rel="noopener" target="_blank">${esc(f.title)}</a></h2>
    <p class="hook">${esc(f.hook)}</p>
    <p class="why">${esc(f.why)}</p>
    <p class="try"><span>Try this</span> ${esc(f.tryThis)}</p>
    <p class="source">via ${esc(f.source)}</p>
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
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Person","name":"Yashwanth Reddy","jobTitle":"Principal Consultant, Full-Stack Developer","worksFor":{"@type":"Organization","name":"Abjayon"},"address":{"@type":"PostalAddress","addressLocality":"Hyderabad","addressCountry":"IN"},"url":"https://futurevest.online/","sameAs":["https://in.linkedin.com/in/yashwanth-reddy-yenugu","https://github.com/yashwanth-yenugu"],"knowsAbout":["JavaScript","TypeScript","Vue.js","Stencil.js","Angular","Cloudflare Workers","AI agents"]}
</script>
<style>
  :root { --paper:#faf7f1; --ink:#1c1917; --muted:#6f6a61; --hair:#ddd5c7; --rust:#b3401e; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--paper); color:var(--ink); font-family:Georgia,'Times New Roman',serif; }
  .wrap { max-width:880px; margin:0 auto; padding:40px 22px 72px; }
  .masthead { border-bottom:3px double var(--ink); padding-bottom:22px; }
  .kicker { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; letter-spacing:.18em; text-transform:uppercase; color:var(--rust); display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; }
  h1 { font-size:clamp(42px,8vw,72px); line-height:.98; margin:14px 0 10px; font-weight:500; letter-spacing:-.02em; }
  .standfirst { font-size:19px; line-height:1.5; color:#3d3831; max-width:640px; margin:0; }
  .dateline { font-family:ui-monospace,Menlo,monospace; font-size:12.5px; color:var(--muted); margin-top:16px; letter-spacing:.04em; }
  .filters { display:flex; gap:8px; flex-wrap:wrap; margin:26px 0 6px; }
  .filters button { font-family:ui-monospace,Menlo,monospace; font-size:12.5px; letter-spacing:.06em; text-transform:uppercase; background:none; border:1px solid var(--hair); color:var(--muted); padding:7px 13px; border-radius:999px; cursor:pointer; }
  .filters button:hover { border-color:var(--ink); color:var(--ink); }
  .filters button[aria-pressed="true"] { background:var(--ink); border-color:var(--ink); color:var(--paper); }
  .find { border-top:1px solid var(--hair); padding:26px 0 22px; }
  .find[hidden] { display:none; }
  .meta { font-family:ui-monospace,Menlo,monospace; font-size:12px; letter-spacing:.14em; text-transform:uppercase; color:var(--muted); display:flex; gap:14px; }
  .meta .no { color:var(--rust); }
  .meta .pick { color:var(--rust); }
  .find h2 { font-size:clamp(24px,4.5vw,34px); line-height:1.12; margin:10px 0 8px; font-weight:500; }
  .featured h2 { font-size:clamp(32px,6vw,48px); }
  .find h2 a { color:inherit; text-decoration:none; }
  .find h2 a:hover { color:var(--rust); text-decoration:underline; text-underline-offset:4px; text-decoration-thickness:1px; }
  .hook { font-size:18px; line-height:1.45; margin:0 0 8px; }
  .why { font-size:16px; line-height:1.55; color:#45403a; margin:0 0 10px; max-width:680px; }
  .try { font-size:15.5px; line-height:1.5; margin:0 0 8px; }
  .try span { font-family:ui-monospace,Menlo,monospace; font-size:11.5px; letter-spacing:.14em; text-transform:uppercase; color:var(--rust); margin-right:6px; }
  .source { font-family:ui-monospace,Menlo,monospace; font-size:12px; color:var(--muted); margin:0; }
  .trial { border:1px solid var(--ink); padding:24px; margin:34px 0 8px; }
  .trial .kicker { margin-bottom:8px; }
  .trial h2 { margin:0 0 8px; font-size:28px; font-weight:500; }
  .trial p { margin:0; line-height:1.55; font-size:16.5px; }
  .trial .verdict { font-family:ui-monospace,Menlo,monospace; font-size:12.5px; letter-spacing:.14em; text-transform:uppercase; color:var(--rust); margin-top:14px; }
  .byline { font-size:16.5px; line-height:1.55; margin:14px 0 0; }
  .byline a { color:var(--rust); text-underline-offset:3px; }
  .builder { border-top:3px double var(--ink); margin-top:44px; padding-top:26px; }
  .builder h2 { font-size:clamp(28px,5vw,40px); margin:10px 0 10px; font-weight:500; line-height:1.1; }
  .builder p { font-size:17px; line-height:1.6; max-width:680px; margin:0 0 14px; }
  .skills { list-style:none; padding:0; margin:0 0 20px; display:flex; flex-wrap:wrap; gap:8px; }
  .skills li { font-family:ui-monospace,Menlo,monospace; font-size:12.5px; letter-spacing:.05em; border:1px solid var(--hair); border-radius:999px; padding:6px 12px; }
  .proof { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:0; border-top:1px solid var(--hair); margin:6px 0 24px; }
  .proof div { padding:16px 18px 16px 0; border-bottom:1px solid var(--hair); }
  .proof strong { display:block; font-size:17px; font-weight:500; margin-bottom:5px; }
  .proof span { font-size:15px; line-height:1.5; color:#45403a; }
  .cta { display:flex; gap:10px; flex-wrap:wrap; }
  .cta a { font-family:ui-monospace,Menlo,monospace; font-size:13px; letter-spacing:.08em; text-transform:uppercase; text-decoration:none; padding:12px 18px; border:1px solid var(--ink); color:var(--ink); }
  .cta a.primary { background:var(--ink); color:var(--paper); }
  .cta a:hover { background:var(--rust); border-color:var(--rust); color:#fff; }
  footer { border-top:3px double var(--ink); margin-top:44px; padding-top:18px; font-family:ui-monospace,Menlo,monospace; font-size:12.5px; color:var(--muted); line-height:1.7; }
  footer a { color:var(--ink); }
</style>
</head>
<body>
<main class="wrap">
  <header class="masthead">
    <div class="kicker"><span>Future Vest</span><span>Hyderabad, India</span></div>
    <h1>The AI<br>Rabbit Hole</h1>
    <p class="standfirst">A daily drop of new, innovative and occasionally ridiculous things in AI — agent skills, plugins, dev tools and models worth your curiosity. Not a catalogue. A rabbit hole.</p>
    <p class="byline">By <strong>Yashwanth Reddy</strong>, Principal Consultant and full-stack developer. This page is my daily proof of work: curated with my AI agent, published automatically every morning. <a href="https://in.linkedin.com/in/yashwanth-reddy-yenugu" rel="noopener" target="_blank">Connect on LinkedIn</a></p>
    <p class="dateline">Drop of ${dropDate} &middot; ${finds.length} finds &middot; auto-published daily</p>
  </header>

  <nav class="filters" aria-label="Filter finds by kind">
    ${categories.map((c, i) => `<button type="button" data-filter="${esc(c)}" aria-pressed="${i === 0}">${esc(c)}</button>`).join("")}
  </nav>

  <section id="finds">
    ${finds.map(card).join("\n")}
  </section>

  <aside class="trial">
    <div class="kicker"><span>Trial of the week</span><span>Mondays</span></div>
    <h2>heydamir/unslop</h2>
    <p>One find a week gets actually tried, not just bookmarked. First trial: the skill that turns AI-looking UI into a designed interface. The before-and-after was immediate, and this page now wears the result — editorial type, hairline rules, one rust accent, nothing decorative.</p>
    <p class="verdict">Verdict: Keep</p>
  </aside>

  <section class="builder" id="builder">
    <div class="kicker"><span>The builder</span><span>Open to interesting conversations</span></div>
    <h2>Yashwanth Reddy builds<br>for the web, and with AI.</h2>
    <p>Principal Consultant at Abjayon in Hyderabad, where the day job is full-stack development: client-side JavaScript and TypeScript, Vue and Stencil components, and the unglamorous plumbing that makes products hold together. Future Vest is my side-project lab, and this site is one of its exhibits.</p>
    <ul class="skills">
      <li>JavaScript</li><li>TypeScript</li><li>Vue.js</li><li>Stencil.js</li><li>Angular</li>
      <li>Full-stack development</li><li>Cloudflare Workers</li><li>AI agents &amp; tooling</li><li>Oracle Cloud</li>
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
    futurevest.online &middot; Yashwanth Reddy's side-project front door, served from the edge by a Cloudflare Worker and republished every morning<br>
    Finds link to their sources; star counts as reported on the drop date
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
