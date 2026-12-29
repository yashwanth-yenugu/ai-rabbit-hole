// Server-rendered public page for futurevest.online.
//
// Audience: developers browsing today's AI finds — scannable,
// clickable, filterable cards — plus anyone curious who runs this
// personal engineering lab and how to reach him. Identity is context,
// not a pitch: no freelance, client or job-seeking framing anywhere.
// This is a public product page, not a copy of any private workspace:
// identity appears once (hero), no favourites/notes/internal language,
// and every control on the page works (category filter, demo slider,
// links, CTAs). Layout: daily finds take the stage; the weekly trial
// (same all week) rides in a sticky sidebar — visible without
// dominating, never buried at the bottom, no verdict jargon.
import type { DemoSpec, Drop, DropSummary, Find, Trial } from "./types";
import type { ArchiveSearch } from "./search";
import { istToday } from "./dates";
import { formatIst, type PipelineStatus } from "./status";

const ESCAPES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

const LINKEDIN = "https://in.linkedin.com/in/yashwanth-reddy-yenugu";
const GITHUB = "https://github.com/yashwanth-yenugu";
const EMAIL = "hello@futurevest.online";

// One colour per category, used for the dot on each card and filter chip.
const CATEGORY_COLORS: Record<string, string> = {
  "Skill": "#7c3aed",
  "Plugin": "#db2777",
  "Dev tool": "#2563eb",
  "Model": "#059669",
  "Read": "#0e7490",
  "Fun": "#d97706",
};
const dot = (category: string): string =>
  `<span class="dot" style="background:${CATEGORY_COLORS[category] ?? "#64748b"}" aria-hidden="true"></span>`;

const compact = (n: number): string =>
  new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(n);

// One-click copy needs an exact command. Stored finds carry it in
// `install` (from the README). Drops published before that field
// existed only have it inside the tryThis prose, in backticks —
// extract that, but only when it plainly starts like an install
// command, so a quoted phrase never becomes a copy button.
const INSTALL_START = /^(npm|pnpm|yarn|bun|npx|pip|pipx|uv|cargo|brew|go install|docker|git clone|curl)\b/;
export function installCommand(f: Find): string | undefined {
  if (f.install) return f.install;
  const quoted = f.tryThis.match(/`([^`\n]{3,220})`/);
  return quoted && INSTALL_START.test(quoted[1].trim()) ? quoted[1].trim() : undefined;
}

// Source badge + the facts the source reported (stars, language,
// licence, likes…) + the drop date, so a card still makes sense
// screenshotted or reached from an archive. Only reported facts
// render; nothing is estimated.
function metaRow(f: Find, dropDate: string): string {
  const m = f.meta ?? {};
  const items: string[] = [];
  if (m.stars !== undefined) items.push(`★ ${compact(m.stars)} stars`);
  if (m.language) items.push(esc(m.language));
  if (m.task) items.push(esc(m.task));
  if (m.likes !== undefined) items.push(`♥ ${compact(m.likes)} likes`);
  if (m.downloads !== undefined) items.push(`${compact(m.downloads)} downloads`);
  if (m.points !== undefined) items.push(`▲ ${compact(m.points)} points`);
  if (m.comments !== undefined) items.push(`${compact(m.comments)} comments`);
  if (m.reactions !== undefined) items.push(`♥ ${compact(m.reactions)} reactions`);
  if (m.license) items.push(esc(m.license));
  items.push(esc(dropDate));
  return `<p class="meta">${items.join('<span class="meta-sep" aria-hidden="true">·</span>')}</p>`;
}

// Day 8: every card can be saved to this browser (localStorage,
// see CLIENT_SCRIPT) and found again on /saved. The button ships
// hidden and the script reveals it, so a no-JS visitor never sees
// a control that cannot work. Everything the saved list needs
// rides in data attributes, escaped like all other card content.
function saveButton(f: Find, isoDate: string, dropDate: string): string {
  return `<button type="button" class="save-btn" hidden data-save
      data-url="${esc(f.url)}" data-title="${esc(f.title)}"
      data-category="${esc(f.category)}" data-source="${esc(f.source)}"
      data-hook="${esc(f.hook)}" data-drop="${esc(isoDate)}"
      data-drop-date="${esc(dropDate)}"
      aria-pressed="false" aria-label="Save ${esc(f.title)} to this browser">☆ Save</button>`;
}

function card(f: Find, drop: { isoDate: string; date: string }, opts: { permalink?: boolean } = {}): string {
  const install = installCommand(f);
  return `<article class="card${f.featured ? " featured" : ""}" data-category="${esc(f.category)}">
    <div class="card-top">
      <span class="category">${dot(f.category)}${esc(f.category)}</span>
      <span class="card-badges">${f.featured ? '<span class="badge">Start here</span>' : ""}<span class="source-badge">${esc(f.source)}</span>${saveButton(f, drop.isoDate, drop.date)}</span>
    </div>
    <h3><a href="${esc(f.url)}" rel="noopener" target="_blank">${esc(f.title)}<span class="arrow" aria-hidden="true">↗</span></a></h3>
    <p class="hook">${esc(f.hook)}</p>
    <p class="why">${esc(f.why)}</p>
    ${metaRow(f, drop.date)}
    ${f.tryThis ? `<p class="try"><strong>Try it:</strong> ${esc(f.tryThis)}</p>` : ""}
    ${install ? `<div class="install"><code>${esc(install)}</code><button type="button" class="copy-btn" data-copy="${esc(install)}" aria-label="Copy install command for ${esc(f.title)}">Copy</button></div>` : ""}
    ${opts.permalink ? `<p class="from-drop">From the <a href="/drops/${drop.isoDate}">${esc(drop.date)} drop</a></p>` : ""}
  </article>`;
}


// Trusted templates for AI-generated demo specs. Every field is
// escaped; the AI supplies words, never markup or code.
function demoHtml(demo: DemoSpec): string {
  switch (demo.kind) {
    case "before-after":
      return `<div class="demo" id="trial-demo">
          <span class="demo-label before">Before</span>
          <span class="demo-label after">After</span>
          <div class="demo-panel slop" aria-hidden="true">
            <p class="demo-kicker">${esc(demo.beforeKicker ?? "✨ New & Improved ✨")}</p>
            <h3>${esc(demo.beforeTitle)}</h3>
            <p class="demo-body">${esc(demo.beforeBody)}</p>
            <p class="demo-cta-row"><span class="slop-btn">${esc(demo.beforeCta)}</span><span class="slop-btn2">Learn More</span></p>
          </div>
          <div class="demo-panel clean demo-after" id="demo-after" aria-hidden="true">
            <p class="demo-kicker">${esc(demo.afterKicker ?? "For teams who ship")}</p>
            <h3>${esc(demo.afterTitle)}</h3>
            <p class="demo-body">${esc(demo.afterBody)}</p>
            <p class="demo-cta-row"><span class="clean-btn">${esc(demo.afterCta)}</span><span class="clean-link">See how it works</span></p>
          </div>
          <div class="demo-divider" id="demo-divider" aria-hidden="true"></div>
        </div>
        <div class="demo-controls">
          <label for="demo-slider">Compare</label>
          <input type="range" id="demo-slider" min="0" max="100" value="50" aria-label="Before and after comparison position">
          <span class="hint">${esc(demo.instruction)}</span>
        </div>`;
    case "playground":
      return `<div class="demo-box">
          <label class="demo-field-label" for="demo-input">${esc(demo.inputLabel)}</label>
          <textarea id="demo-input" rows="3" data-transform="${esc(demo.transform)}">${esc(demo.sample)}</textarea>
          <p class="demo-field-label">${esc(demo.outputLabel)}</p>
          <output id="demo-output" class="demo-output" aria-live="polite"></output>
          <p class="hint">${esc(demo.instruction)}</p>
        </div>`;
    case "quiz":
      return `<div class="demo-box">
          <p class="quiz-q">${esc(demo.question)}</p>
          <div class="quiz-options">
            ${demo.options.map((o, i) => `<button type="button" class="quiz-option" data-quiz="${i}">${esc(o)}</button>`).join("")}
          </div>
          <p class="quiz-result" id="quiz-result" aria-live="polite" hidden></p>
          <p class="hint">${esc(demo.instruction)}</p>
        </div>
        <script>window.__quizAnswer=${demo.answerIndex};window.__quizWhy=${JSON.stringify(demo.explanation)};</script>`;
    case "stepper":
      return `<div class="demo-box">
          <ol class="steps-list">
            ${demo.steps.map((st, i) => `<li class="step-item" data-step="${i}"${i > 0 ? " hidden" : ""}><span class="num" aria-hidden="true">${i + 1}</span><span>${esc(st)}</span></li>`).join("")}
          </ol>
          <div class="demo-controls">
            <button type="button" class="btn" id="step-next">Next step</button>
            <button type="button" class="btn" id="step-reset" hidden>Start over</button>
            <span class="hint">${esc(demo.instruction)}</span>
          </div>
        </div>`;
    case "tiers":
      return `<div class="demo-box">
          <label class="demo-field-label" for="demo-tiers">${esc(demo.sliderLabel)}</label>
          <input type="range" id="demo-tiers" min="0" max="${demo.tiers.length - 1}" step="1" value="0" aria-label="${esc(demo.sliderLabel)}">
          <output id="tiers-output" class="demo-output" aria-live="polite">${esc(demo.tiers[0])}</output>
          <p class="hint">${esc(demo.instruction)}</p>
        </div>
        <script>window.__tiers=${JSON.stringify(demo.tiers)};</script>`;
  }
}

function trialSection(trial: Trial): string {
  const builtBy = !trial.demo
    ? "The demo is generated automatically by Workers AI following the tool's published instructions (the tool itself is not run) and will appear here once ready."
    : trial.stale
      ? "Generated by Workers AI following the tool's published instructions (the tool itself is not run). A refreshed demo is prepared automatically."
    : trial.instructionsSource === "tool-instructions"
      ? "Demo generated by Workers AI following the tool's own published instructions (the tool itself was not run). New one every week, automatically."
      : "Demo generated by Workers AI from the tool's listing (the tool itself was not run). New one every week, automatically.";
  return `<aside class="trial" id="trial" aria-label="Trial of the week">
      <div class="trial-card">
        <p class="trial-label">Trial of the week · try it in 2 minutes</p>
        <h2><a href="${esc(trial.url)}" rel="noopener" target="_blank">${esc(trial.name)}<span class="arrow" aria-hidden="true">↗</span></a></h2>
        <p class="what">${esc(trial.what)}</p>
        ${trial.verdictWhy ? `<p class="worth">${esc(trial.verdictWhy)}</p>` : ""}
        ${trial.demo ? demoHtml(trial.demo) : ""}
        <p class="built-by">${builtBy}</p>
      </div>
    </aside>`;
}

// Shared stylesheet and client script: home, archive index and
// drop permalinks render from the same shell, so a card behaves
// identically wherever it is reached from. The script guards
// every demo element, so it is inert on pages without a trial.
const STYLES = `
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
.wrap { max-width: 1180px; margin: 0 auto; padding: 0 24px; }
a { color: var(--accent); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
::selection { background: #bfdbfe; }

/* Header: wordmark + contact links, nothing else. */
header { background: var(--surface); border-bottom: 1px solid var(--line); }
.header-inner {
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px; flex-wrap: wrap; padding-top: 16px; padding-bottom: 16px;
}
.wordmark { white-space: nowrap; display: inline-flex; align-items: center; gap: 10px; font-weight: 800; font-size: 18px; color: var(--ink); text-decoration: none; letter-spacing: -0.01em; }
.wordmark .mark {
  width: 30px; height: 30px; border-radius: 8px; background: var(--accent);
  color: #fff; display: inline-flex; align-items: center; justify-content: center;
  font-size: 17px; font-weight: 800;
}
nav.links { display: flex; gap: 4px; flex-wrap: wrap; white-space: nowrap; }
nav.links a {
  color: var(--body); text-decoration: none; font-weight: 500; font-size: 15px;
  padding: 8px 12px; border-radius: 999px;
}
nav.links a:hover { background: var(--surface-soft); color: var(--ink); }
.email-short { display: none; }

/* Hero: the one place identity lives. */
.hero { padding: 34px 0 26px; max-width: 860px; }
.hero h1 { font-size: clamp(32px, 4.5vw, 44px); line-height: 1.08; letter-spacing: -0.025em; color: var(--ink); margin: 0 0 12px; font-weight: 800; }
.hero .role { font-size: clamp(18px, 3vw, 22px); font-weight: 600; color: var(--accent-dark); margin: 0 0 16px; }
.hero .lede { font-size: 17px; margin: 0 0 20px; }
.cta { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
.btn {
  display: inline-flex; align-items: center; min-height: 44px; padding: 0 20px;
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

/* Main layout: fresh daily finds take the stage (left); the weekly
   trial — same all week, so it must not dominate, but it is the
   interactive showcase, so it must not hide — rides in a sticky
   sidebar, always in view while the finds scroll. */
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 370px; gap: 32px; align-items: start; padding-bottom: 56px; }
aside.trial { position: sticky; top: 20px; }

/* Today's finds. */
section.finds { padding: 8px 0 0; min-width: 0; }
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

.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
.card {
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius);
  padding: 22px; display: flex; flex-direction: column; box-shadow: var(--shadow);
}
.card[hidden] { display: none; }
.card.featured { grid-column: span 2; border-color: #bfdbfe; background: var(--accent-soft); }
.card-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.category { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 700; color: var(--ink); }
.card-badges { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.source-badge { background: var(--surface-soft); border: 1px solid var(--line); color: var(--body); font-size: 12px; font-weight: 600; padding: 2px 9px; border-radius: 999px; white-space: nowrap; }
.badge { background: var(--accent); color: #fff; font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 999px; white-space: nowrap; }
.meta { margin: 0 0 14px; font-size: 13px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; }
.meta-sep { opacity: 0.6; }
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
.install { display: flex; align-items: stretch; gap: 8px; margin-top: 12px; }
.install code {
  flex: 1 1 auto; min-width: 0; overflow-x: auto; white-space: nowrap;
  background: var(--surface-soft); border: 1px solid var(--line); border-radius: 10px;
  padding: 9px 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px; color: var(--ink);
}
.copy-btn {
  flex: none; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
  padding: 0 14px; min-height: 40px; border-radius: 10px;
  border: 1px solid var(--line); background: var(--surface); color: var(--accent-dark);
}
.copy-btn:hover { border-color: var(--accent); }
.copy-btn.copied { background: #ecfdf5; border-color: #059669; color: #065f46; }
.showing { color: var(--muted); font-size: 14px; margin: 20px 0 0; }

/* Trial of the week: sticky showcase card. No verdict — a visitor
   needs what it does and why it is worth two minutes. */
.trial-card { background: var(--surface); border: 1px solid #bfdbfe; border-radius: var(--radius); box-shadow: var(--shadow); padding: 20px; }
.trial-label { margin: 0 0 6px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-dark); }
.trial-card h2 { font-size: 22px; letter-spacing: -0.02em; margin: 0 0 6px; font-weight: 800; overflow-wrap: break-word; }
.trial-card h2 a { color: var(--ink); text-decoration: none; }
.trial-card h2 a:hover { color: var(--accent-dark); text-decoration: underline; text-underline-offset: 3px; }
.trial-card h2 .arrow { color: var(--muted); font-size: 0.75em; margin-left: 5px; }
.trial-card .what { margin: 0 0 6px; font-size: 15px; color: var(--ink); font-weight: 500; }
.trial-card .worth { margin: 0 0 16px; font-size: 14px; }
.trial-card .built-by { margin: 14px 0 0; font-size: 12px; line-height: 1.5; }
.demo { position: relative; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; cursor: ew-resize; touch-action: pan-y; user-select: none; }
.demo-panel { padding: 44px 22px 26px; min-height: 230px; text-align: left; }
.demo-kicker { font-size: 13px; font-weight: 700; letter-spacing: 0.04em; margin: 0 0 14px; min-height: 20px; }
.demo-panel h3 { max-width: 560px; }
.demo-body { max-width: 520px; }
.demo-cta-row { margin: 0; display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.demo-after { position: absolute; inset: 0; clip-path: inset(0 0 0 50%); }
.demo-label { position: absolute; top: 12px; transition: opacity 0.15s; font-size: 12px; font-weight: 700; padding: 3px 10px; border-radius: 999px; z-index: 2; }
.demo-label.before { left: 12px; background: rgb(15 23 42 / 0.75); color: #fff; }
.demo-label.after { right: 12px; background: var(--ink); color: #fff; }
.demo-divider { position: absolute; top: 0; bottom: 0; left: 50%; width: 2px; background: var(--ink); z-index: 2; pointer-events: none; }
/* Before: deliberately generic AI-slop UI. */
.slop { background: linear-gradient(135deg, #7c3aed, #db2777 55%, #f59e0b); color: #fff; }

.slop h3 { font-size: 26px; margin: 0 0 10px; font-weight: 800; line-height: 1.15; }
.slop .demo-body { margin: 0 0 22px; opacity: 0.92; }
.slop .slop-btn { display: inline-block; background: #fff; color: #7c3aed; font-weight: 700; padding: 12px 30px; border-radius: 999px; box-shadow: 0 10px 30px rgb(0 0 0 / 0.35); }
.slop .slop-btn2 { display: inline-block; border: 2px solid rgb(255 255 255 / 0.7); color: #fff; font-weight: 600; padding: 10px 26px; border-radius: 999px; }
/* After: the same content, designed. */
.clean { background: #fff; color: var(--body); }
.clean .demo-kicker { color: var(--accent-dark); text-transform: uppercase; }
.clean h3 { font-size: 24px; margin: 0 0 10px; font-weight: 800; color: var(--ink); letter-spacing: -0.02em; line-height: 1.15; }
.clean .demo-body { margin: 0 0 22px; }
.clean .clean-btn { display: inline-block; background: var(--ink); color: #fff; font-weight: 600; padding: 11px 22px; border-radius: 10px; }
.clean .clean-link { color: var(--accent-dark); font-weight: 600; }
.demo-controls { display: flex; align-items: center; gap: 14px; margin-top: 16px; flex-wrap: wrap; }
.demo-controls label { font-weight: 600; font-size: 14px; color: var(--ink); }
.demo-controls input[type="range"] { flex: 1 1 220px; min-height: 40px; accent-color: var(--accent); cursor: pointer; }
.demo-controls .hint { font-size: 14px; color: var(--muted); }
@media (max-width: 600px) {
  .trial-card { padding: 18px; }
  .demo-panel { padding: 42px 18px 22px; min-height: 215px; }
  .slop h3, .clean h3 { font-size: 26px; }
}

.built-by { color: var(--muted); }
.demo-box { border: 1px solid var(--line); border-radius: 12px; padding: 18px; background: var(--bg); }
.demo-field-label { display: block; font-weight: 700; font-size: 14px; color: var(--ink); margin: 0 0 8px; }
.demo-box textarea { width: 100%; font: inherit; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: #fff; color: var(--ink); margin-bottom: 16px; }
.demo-box input[type="range"] { width: 100%; min-height: 40px; accent-color: var(--accent); cursor: pointer; }
.demo-output { display: block; background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 14px; font-weight: 600; color: var(--ink); min-height: 52px; overflow-wrap: break-word; margin-bottom: 12px; }
.demo-box .hint { font-size: 14px; color: var(--muted); margin: 0; }
.quiz-q { font-size: 18px; font-weight: 700; color: var(--ink); margin: 0 0 16px; }
.quiz-options { display: grid; gap: 10px; margin-bottom: 14px; }
.quiz-option { font: inherit; text-align: left; background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 13px 16px; cursor: pointer; color: var(--body); font-weight: 500; }
.quiz-option:hover { border-color: var(--muted); }
.quiz-option.right { border-color: #059669; background: #ecfdf5; color: #065f46; }
.quiz-option.wrong { border-color: #dc2626; background: #fef2f2; color: #991b1b; }
.quiz-result { font-weight: 600; color: var(--ink); margin: 0 0 12px; }
.steps-list { list-style: none; margin: 0 0 18px; padding: 0; display: grid; gap: 12px; }
.step-item { display: flex; gap: 12px; align-items: flex-start; background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
.step-item[hidden] { display: none; }
.step-item .num { width: 26px; height: 26px; flex: none; border-radius: 50%; background: var(--accent); color: #fff; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; }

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

@media (max-width: 980px) {
  .layout { grid-template-columns: minmax(0, 1fr); gap: 28px; }
  aside.trial { position: static; order: -1; }
}
@media (max-width: 900px) {
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .card.featured { grid-column: span 2; }
  .steps { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 600px) {
  .wrap { padding: 0 18px; }
  .hero { padding: 22px 0 18px; }
  .header-inner { padding-top: 12px; padding-bottom: 12px; flex-wrap: nowrap; }
  .email-full { display: none; } .email-short { display: inline; }
  .hero h1 { font-size: 30px; margin-bottom: 6px; }
  .hero .role { font-size: 17px; margin-bottom: 10px; }
  .hero .lede { font-size: 15px; line-height: 1.5; margin-bottom: 16px; }
  .cta { margin-bottom: 14px; } .cta .btn { font-size: 15px; padding: 0 14px; }
  .proof li { font-size: 12.5px; padding: 5px 10px; }
  .proof li:nth-child(3) { display: none; }
  .layout { gap: 22px; }
  .grid { grid-template-columns: minmax(0, 1fr); }
  .card.featured { grid-column: span 1; }
  .cta .btn { flex: 1 1 auto; justify-content: center; }
  .header-inner { gap: 8px; }
  nav.links { gap: 2px; flex-wrap: nowrap; }
  /* Archive/status nav has four links; GitHub (also on the home
     page) drops out on small screens so the header stays one row. */
  nav.links a.nav-github { display: none; }
  nav.links a { padding: 8px 6px; font-size: 13.5px; }
  .wordmark { font-size: 15px; gap: 8px; }
  .wordmark .mark { width: 27px; height: 27px; font-size: 15px; }
}
/* Archive index and drop permalinks (Day 5). Same cards, same
   shell; the archive adds one scannable row per published day and
   older/newer navigation between permalinks. */
.archive-link { margin: 10px 0 0; font-size: 15px; font-weight: 500; }
.archive-link a { text-decoration: none; }
.archive-link a:hover { text-decoration: underline; text-underline-offset: 3px; }
nav.links a[aria-current="page"] { background: var(--surface-soft); color: var(--ink); font-weight: 600; }
.page-head { padding: 34px 0 8px; max-width: 860px; }
.page-head h1 { font-size: clamp(30px, 4.5vw, 40px); line-height: 1.1; letter-spacing: -0.025em; color: var(--ink); margin: 0 0 10px; font-weight: 800; }
.page-head .lede { font-size: 17px; margin: 0 0 18px; }
.page-main { padding-bottom: 56px; }
.archive-list { list-style: none; margin: 18px 0 0; padding: 0; display: grid; gap: 12px; max-width: 860px; }
.archive-row {
  display: flex; align-items: baseline; justify-content: space-between;
  gap: 8px 20px; flex-wrap: wrap; background: var(--surface);
  border: 1px solid var(--line); border-radius: var(--radius);
  box-shadow: var(--shadow); padding: 18px 22px; text-decoration: none;
}
.archive-row:hover { border-color: var(--muted); }
.archive-row .when { font-size: 18px; font-weight: 700; color: var(--ink); letter-spacing: -0.01em; }
.archive-row .when .badge { margin-left: 8px; vertical-align: 2px; }
.archive-row .what { color: var(--muted); font-size: 15px; min-width: 0; overflow-wrap: break-word; }
.archive-row .what strong { color: var(--body); font-weight: 600; }
.empty-state {
  background: var(--surface); border: 1px solid var(--line);
  border-radius: var(--radius); box-shadow: var(--shadow);
  padding: 22px; max-width: 860px; margin-top: 18px;
}
.empty-state p { margin: 0; }
.drop-nav {
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; flex-wrap: wrap; margin: 6px 0 22px;
}
.drop-nav a {
  display: inline-flex; align-items: center; min-height: 44px;
  padding: 0 16px; border-radius: 999px; border: 1px solid var(--line);
  background: var(--surface); color: var(--ink); font-weight: 600;
  font-size: 15px; text-decoration: none;
}
.drop-nav a:hover { border-color: var(--muted); }
.drop-nav .spacer { flex: 1; }
@media (max-width: 600px) {
  .page-head { padding: 22px 0 4px; }
  .page-head .lede { font-size: 15px; line-height: 1.5; }
  .archive-row { padding: 16px 18px; }
  .drop-nav a { padding: 0 13px; font-size: 14px; }
}
/* Pipeline status (Day 6): one honest headline, the facts behind
   it, and the recent runs. No controls — nothing here needs one. */
.status-state {
  display: inline-flex; align-items: center; gap: 8px; font-weight: 700;
  font-size: 14px; padding: 6px 14px; border-radius: 999px;
  border: 1px solid var(--line); background: var(--surface); color: var(--ink);
  margin: 0 0 14px;
}
.status-state .state-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.status-state.live-today .state-dot { background: #059669; }
.status-state.serving-latest .state-dot { background: #d97706; }
.status-state.not-published-yet .state-dot { background: #64748b; }
.status-facts {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px; max-width: 860px; margin: 18px 0 34px; padding: 0; list-style: none;
}
.status-facts li {
  background: var(--surface); border: 1px solid var(--line);
  border-radius: var(--radius); box-shadow: var(--shadow); padding: 16px 20px;
}
.status-facts .fact-label {
  display: block; font-size: 12px; font-weight: 700; letter-spacing: 0.06em;
  text-transform: uppercase; color: var(--muted); margin-bottom: 4px;
}
.status-facts .fact-value { font-weight: 600; color: var(--ink); overflow-wrap: break-word; }
.status-facts .fact-note { display: block; font-size: 14px; color: var(--muted); }
.runs-head { font-size: 22px; letter-spacing: -0.02em; color: var(--ink); margin: 0 0 6px; font-weight: 800; }
.runs-note { color: var(--muted); font-size: 14px; margin: 0 0 16px; max-width: 860px; }
.runs-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; max-width: 860px; }
.run-row {
  background: var(--surface); border: 1px solid var(--line);
  border-radius: var(--radius); box-shadow: var(--shadow); padding: 14px 20px;
}
.run-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px 16px; flex-wrap: wrap; }
.run-when { font-weight: 700; color: var(--ink); white-space: nowrap; }
.run-result { font-size: 13px; font-weight: 700; padding: 2px 10px; border-radius: 999px; white-space: nowrap; }
.run-result.published { background: #ecfdf5; color: #065f46; }
.run-result.already-published { background: var(--accent-soft); color: var(--accent-dark); }
.run-result.allocation-exhausted, .run-result.awaiting-ai-binding { background: #fffbeb; color: #92400e; }
.run-result.error { background: #fef2f2; color: #991b1b; }
.run-detail { margin: 6px 0 0; font-size: 15px; }
.run-pick { margin: 4px 0 0; font-size: 14px; color: var(--muted); overflow-wrap: break-word; }
@media (max-width: 600px) {
  .status-facts { grid-template-columns: minmax(0, 1fr); }
  .run-row { padding: 14px 16px; }
  .run-when { white-space: normal; }
}

/* Saved finds + archive search (Day 8). Save is a quiet toggle on
   each card; search is a plain GET form above the archive, so it
   works (and is shareable) without JavaScript. */
.save-btn {
  font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
  padding: 3px 10px; min-height: 28px; border-radius: 999px;
  border: 1px solid var(--line); background: var(--surface); color: var(--body);
  white-space: nowrap;
}
.save-btn:hover { border-color: var(--accent); color: var(--accent-dark); }
.save-btn[aria-pressed="true"] { background: #fffbeb; border-color: #d97706; color: #92400e; }
.from-drop { margin: 12px 0 0; font-size: 14px; color: var(--muted); }
.from-drop a { text-decoration: none; font-weight: 600; }
.from-drop a:hover { text-decoration: underline; text-underline-offset: 3px; }
.search-form {
  display: flex; gap: 10px; flex-wrap: wrap; align-items: end;
  max-width: 860px; margin: 18px 0 6px;
}
.search-form .field { display: grid; gap: 6px; }
.search-form .field.grow { flex: 1 1 240px; }
.search-form label { font-size: 13px; font-weight: 700; color: var(--ink); }
.search-form input[type="search"], .search-form select {
  font: inherit; font-size: 15px; color: var(--ink); background: var(--surface);
  border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px;
  min-height: 44px; width: 100%;
}
.search-form .btn { cursor: pointer; font: inherit; }
.search-note { color: var(--muted); font-size: 14px; margin: 10px 0 0; max-width: 860px; }
.search-results-head { font-size: 22px; letter-spacing: -0.02em; color: var(--ink); margin: 26px 0 16px; font-weight: 800; }
.saved-list { list-style: none; margin: 18px 0 0; padding: 0; display: grid; gap: 12px; max-width: 860px; }
.saved-row {
  background: var(--surface); border: 1px solid var(--line);
  border-radius: var(--radius); box-shadow: var(--shadow); padding: 18px 22px;
}
.saved-row h2 { font-size: 19px; margin: 0 0 6px; letter-spacing: -0.01em; }
.saved-row h2 a { color: var(--ink); text-decoration: none; overflow-wrap: break-word; }
.saved-row h2 a:hover { color: var(--accent-dark); text-decoration: underline; text-underline-offset: 3px; }
.saved-row .hook { margin: 0 0 10px; font-size: 15px; }
.saved-meta { display: flex; align-items: center; gap: 8px 14px; flex-wrap: wrap; font-size: 14px; color: var(--muted); }
.saved-meta a { text-decoration: none; font-weight: 600; }
.saved-meta a:hover { text-decoration: underline; text-underline-offset: 3px; }
.remove-btn {
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
  padding: 4px 12px; min-height: 32px; border-radius: 999px;
  border: 1px solid var(--line); background: var(--surface); color: var(--body);
  margin-left: auto;
}
.remove-btn:hover { border-color: #dc2626; color: #991b1b; }
@media (max-width: 600px) {
  .search-form .field { flex: 1 1 140px; }
  .saved-row { padding: 16px 18px; }
  .remove-btn { margin-left: 0; }
}
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
}
`;

const CLIENT_SCRIPT = `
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
  // One-click copy for install commands, with visible feedback.
  document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
    const text = b.dataset.copy;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove();
    }
    b.textContent = ok ? "Copied ✓" : "Copy failed";
    b.classList.toggle("copied", ok);
    setTimeout(() => { b.textContent = "Copy"; b.classList.remove("copied"); }, 2000);
  }));

  // Saved finds (Day 8): localStorage only — no account, nothing
  // leaves this browser. Stored newest-first, deduped by URL,
  // capped so a heavy saver cannot grow it without bound.
  const SAVE_KEY = "futurevest:bookmarks:v1";
  const readSaved = () => {
    try {
      const rows = JSON.parse(localStorage.getItem(SAVE_KEY) || "[]");
      return Array.isArray(rows)
        ? rows.filter((r) => r && typeof r.url === "string"
            && (r.url.startsWith("https://") || r.url.startsWith("http://"))
            && typeof r.title === "string")
        : [];
    } catch { return []; }
  };
  const writeSaved = (rows) => {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(rows.slice(0, 200))); return true; }
    catch { return false; }
  };
  const paintSaveButtons = () => {
    const saved = new Set(readSaved().map((r) => r.url));
    document.querySelectorAll("[data-save]").forEach((b) => {
      const on = saved.has(b.dataset.url);
      b.hidden = false;
      b.setAttribute("aria-pressed", String(on));
      b.textContent = on ? "★ Saved" : "☆ Save";
    });
  };
  document.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", () => {
    const rows = readSaved();
    const at = rows.findIndex((r) => r.url === b.dataset.url);
    if (at >= 0) rows.splice(at, 1);
    else rows.unshift({
      url: b.dataset.url, title: b.dataset.title, category: b.dataset.category,
      source: b.dataset.source, hook: b.dataset.hook,
      drop: b.dataset.drop, dropDate: b.dataset.dropDate,
    });
    if (!writeSaved(rows)) {
      b.textContent = "Save failed";
      setTimeout(paintSaveButtons, 2000);
      return;
    }
    paintSaveButtons();
  }));
  paintSaveButtons();
  // /saved renders from localStorage with DOM APIs only (textContent,
  // never innerHTML), so stored text can never become markup.
  const savedList = document.getElementById("saved-list");
  if (savedList) {
    const renderSaved = () => {
      const rows = readSaved();
      const count = document.getElementById("saved-count");
      const empty = document.getElementById("saved-empty");
      count.textContent = rows.length === 0
        ? "Nothing saved in this browser yet."
        : rows.length + (rows.length === 1 ? " find" : " finds") + " saved in this browser.";
      empty.hidden = rows.length > 0;
      savedList.replaceChildren(...rows.map((r) => {
        const li = document.createElement("li");
        li.className = "saved-row";
        const h = document.createElement("h2");
        const a = document.createElement("a");
        a.href = r.url; a.rel = "noopener"; a.target = "_blank"; a.textContent = r.title;
        h.appendChild(a); li.appendChild(h);
        if (r.hook) {
          const hook = document.createElement("p");
          hook.className = "hook"; hook.textContent = r.hook; li.appendChild(hook);
        }
        const meta = document.createElement("p");
        meta.className = "saved-meta";
        const facts = document.createElement("span");
        facts.textContent = [r.category, r.source].filter(Boolean).join(" · ");
        meta.appendChild(facts);
        if (typeof r.drop === "string" && r.drop.length === 10 && r.drop[4] === "-" && r.drop[7] === "-") {
          const back = document.createElement("a");
          back.href = "/drops/" + r.drop;
          back.textContent = "From the " + (r.dropDate || r.drop) + " drop";
          meta.appendChild(back);
        }
        const remove = document.createElement("button");
        remove.type = "button"; remove.className = "remove-btn"; remove.textContent = "Remove";
        remove.setAttribute("aria-label", "Remove " + r.title + " from saved finds");
        remove.addEventListener("click", () => {
          writeSaved(readSaved().filter((x) => x.url !== r.url));
          renderSaved();
        });
        meta.appendChild(remove);
        li.appendChild(meta);
        return li;
      }));
    };
    renderSaved();
  }
  // Trial demo interactions. Specs come from Workers AI via KV;
  // behaviour here is fixed, trusted code for each demo kind.
  const slider = document.getElementById("demo-slider");
  if (slider) {
    const after = document.getElementById("demo-after");
    const divider = document.getElementById("demo-divider");
    const labelBefore = demoBoxLabel("before"), labelAfter = demoBoxLabel("after");
    function demoBoxLabel(which) { return document.querySelector(".demo-label." + which); }
    const apply = () => {
      const v = Number(slider.value);
      after.style.clipPath = "inset(0 0 0 " + v + "%)";
      divider.style.left = v + "%";
      if (labelBefore) labelBefore.style.opacity = v < 12 ? "0" : "1";
      if (labelAfter) labelAfter.style.opacity = v > 88 ? "0" : "1";
    };
    slider.addEventListener("input", apply); apply();
  }
  const input = document.getElementById("demo-input");
  if (input) {
    const out = document.getElementById("demo-output");
    const transforms = {
      "slugify": (t) => t.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      "word-count": (t) => { const w = t.trim() ? t.trim().split(/\s+/).length : 0; return w + (w === 1 ? " word" : " words") + ", " + t.length + " characters"; },
      "reverse-words": (t) => t.trim().split(/\s+/).reverse().join(" "),
      "title-case": (t) => t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
      "shout": (t) => t.toUpperCase() + (t.trim() ? "!" : ""),
      "reading-time": (t) => { const w = t.trim() ? t.trim().split(/\s+/).length : 0; return Math.max(1, Math.round(w / 200 * 60)) + " seconds to read (" + w + " words)"; },
    };
    const run = () => { out.textContent = (transforms[input.dataset.transform] || ((t) => t))(input.value); };
    input.addEventListener("input", run); run();
  }
  document.querySelectorAll("[data-quiz]").forEach((b) => b.addEventListener("click", () => {
    const picked = Number(b.dataset.quiz);
    const result = document.getElementById("quiz-result");
    document.querySelectorAll("[data-quiz]").forEach((x) => {
      x.classList.toggle("right", Number(x.dataset.quiz) === window.__quizAnswer);
      x.classList.toggle("wrong", x === b && picked !== window.__quizAnswer);
    });
    result.hidden = false;
    result.textContent = (picked === window.__quizAnswer ? "Correct. " : "Not quite. ") + window.__quizWhy;
  }));
  const stepNext = document.getElementById("step-next");
  if (stepNext) {
    const items = document.querySelectorAll(".step-item");
    const reset = document.getElementById("step-reset");
    let shown = 1;
    stepNext.addEventListener("click", () => {
      if (shown < items.length) items[shown++].hidden = false;
      if (shown >= items.length) { stepNext.hidden = true; reset.hidden = false; }
    });
    reset.addEventListener("click", () => {
      items.forEach((el, i) => { el.hidden = i > 0; });
      shown = 1; stepNext.hidden = false; reset.hidden = true;
    });
  }
  const tiers = document.getElementById("demo-tiers");
  if (tiers) {
    const out = document.getElementById("tiers-output");
    tiers.addEventListener("input", () => { out.textContent = window.__tiers[Number(tiers.value)]; });
  }

  const demoBox = document.getElementById("trial-demo");
  if (slider && demoBox) {
    let dragging = false;
    const setFromEvent = (e) => {
      const r = demoBox.getBoundingClientRect();
      slider.value = String(Math.max(0, Math.min(100, Math.round((e.clientX - r.left) / r.width * 100))));
      slider.dispatchEvent(new Event("input"));
    };
    demoBox.addEventListener("pointerdown", (e) => { dragging = true; demoBox.setPointerCapture(e.pointerId); setFromEvent(e); });
    demoBox.addEventListener("pointermove", (e) => { if (dragging) setFromEvent(e); });
    demoBox.addEventListener("pointerup", () => { dragging = false; });
    demoBox.addEventListener("pointercancel", () => { dragging = false; });
  }
`;

// One shell for every public page: same head furniture, header,
// footer and script. `nav` picks the header links — contact links
// on the home page (identity lives there), site links on archive
// pages (a visitor who landed on a past drop needs the way back to
// the latest one, not a second copy of the hero).
function shell(opts: {
  title: string;
  description: string;
  canonical: string;
  nav: "home" | "archive";
  current?: "archive" | "status" | "saved";
  ogTitle?: string;
  ogDescription?: string;
  extraHead?: string;
  body: string;
}): string {
  const links = opts.nav === "home"
    ? `<a href="${LINKEDIN}" rel="noopener" target="_blank">LinkedIn</a>
      <a href="${GITHUB}" rel="noopener" target="_blank">GitHub</a>
      <a href="mailto:${EMAIL}"><span class="email-full">${EMAIL}</span><span class="email-short">Email</span></a>`
    : `<a href="/">Latest</a>
      <a href="/drops"${opts.current === "archive" ? ' aria-current="page"' : ""}>Archive</a>
      <a href="/saved"${opts.current === "saved" ? ' aria-current="page"' : ""}>Saved</a>
      <a href="/status"${opts.current === "status" ? ' aria-current="page"' : ""}>Status</a>
      <a class="nav-github" href="${GITHUB}" rel="noopener" target="_blank">GitHub</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)}</title>
<meta name="description" content="${esc(opts.description)}">
<meta name="author" content="Yashwanth Reddy">
<meta property="og:title" content="${esc(opts.ogTitle ?? opts.title)}">
<meta property="og:description" content="${esc(opts.ogDescription ?? opts.description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(opts.canonical)}">
<link rel="canonical" href="${esc(opts.canonical)}">
<link rel="alternate" type="application/atom+xml" title="Future Vest — The AI Rabbit Hole (daily drop)" href="https://futurevest.online/feed.xml">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%232563eb'/%3E%3Ctext x='32' y='44' font-family='sans-serif' font-size='36' font-weight='700' fill='white' text-anchor='middle'%3EF%3C/text%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
${opts.extraHead ?? ""}
<style>${STYLES}</style>
</head>
<body>
<header>
  <div class="wrap header-inner">
    <a class="wordmark" href="/"><span class="mark" aria-hidden="true">F</span>Future Vest</a>
    <nav class="links" aria-label="${opts.nav === "home" ? "Contact" : "Site"}">
      ${links}
    </nav>
  </div>
</header>

${opts.body}

<footer>
  <div class="wrap">
    <p>Future Vest — a side-project lab. Finds link to their sources; counts are as reported on the drop date. <a href="/saved">Saved finds</a> · <a href="/status">Pipeline status</a> · <a href="/feed.xml">Atom feed</a></p>
  </div>
</footer>

<script>${CLIENT_SCRIPT}</script>
</body>
</html>`;
}

// The filterable card grid, identical on the home page and on a
// drop permalink. `after` is page-specific footer content for the
// section (archive/permalink links on home, nothing on a permalink
// — its navigation sits above the grid instead).
function findsSection(drop: Drop, heading: string, sub: string, after = ""): string {
  const finds = drop.finds;
  const categories = [...new Set(finds.map((f) => f.category))];
  const countFor = (c: string) => finds.filter((f) => f.category === c).length;
  return `<section class="finds" id="finds">
      <div class="section-head">
        <h2>${heading}</h2>
        <p>${sub}</p>
      </div>
      <div class="filters" role="group" aria-label="Filter finds by category">
        <button type="button" data-filter="All" aria-pressed="true">All <span class="count">${finds.length}</span></button>
        ${categories.map((c) => `<button type="button" data-filter="${esc(c)}" aria-pressed="false">${dot(c)}${esc(c)} <span class="count">${countFor(c)}</span></button>`).join("\n        ")}
      </div>
      <div class="grid">
        ${finds.map((f) => card(f, drop)).join("\n        ")}
      </div>
      <p class="showing" id="showing" aria-live="polite">Showing all ${finds.length} finds.</p>
      ${after}
    </section>`;
}

export function page(drop: Drop, trial: Trial, now: Date = new Date()): string {
  const dropDate = drop.date;
  const finds = drop.finds;
  // Date-label honesty: "today" only when the drop really is today's
  // (Asia/Kolkata). A stale or seed drop is the latest, never today's.
  const isToday = drop.isoDate === istToday(now);
  const dropLabel = isToday ? "Today&rsquo;s drop" : "Latest drop";
  const findsLabel = isToday ? "today&rsquo;s finds" : "the latest finds";
  const findsHeading = isToday ? "Today&rsquo;s AI finds" : "Latest AI finds";
  const publishedNote = isToday
    ? "Auto-published this morning — no manual posting"
    : "Auto-published every morning — no manual posting";
  return shell({
    title: "Yashwanth Reddy — Principal Consultant & Full-Stack Developer | Future Vest",
    description: "Yashwanth Reddy, Principal Consultant and full-stack developer in Hyderabad. Future Vest is his public lab: The AI Rabbit Hole, a daily drop of new AI skills, plugins, dev tools and models, gathered, curated and published automatically every morning by a Cloudflare Worker he built.",
    canonical: "https://futurevest.online/",
    nav: "home",
    ogTitle: "Yashwanth Reddy — Future Vest",
    ogDescription: "Principal Consultant and full-stack developer, Hyderabad. Daily AI finds, auto-published every morning by a Cloudflare Worker.",
    extraHead: `<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Person","name":"Yashwanth Reddy","jobTitle":"Principal Consultant, Full-Stack Developer","worksFor":{"@type":"Organization","name":"Abjayon"},"address":{"@type":"PostalAddress","addressLocality":"Hyderabad","addressCountry":"IN"},"url":"https://futurevest.online/","email":"${EMAIL}","sameAs":["${LINKEDIN}","${GITHUB}"],"knowsAbout":["JavaScript","TypeScript","Vue.js","Stencil.js","Angular","Cloudflare Workers","AI agents"]}
</script>`,
    body: `

<main>
  <div class="wrap">
    <section class="hero">
      <h1>Yashwanth Reddy</h1>
      <p class="role">Principal Consultant &amp; Full-Stack Developer, Hyderabad</p>
      <p class="lede">I build web products with JavaScript and TypeScript — Vue, Stencil and Angular on the front, Cloudflare Workers and AI agents behind them. This site is the proof: it gathers, curates and publishes a fresh drop of AI finds every morning, entirely on its own.</p>
      <div class="cta">
        <a class="btn primary" href="${LINKEDIN}" rel="noopener" target="_blank">Connect on LinkedIn</a>
        <a class="btn" href="#finds">See ${findsLabel}</a>
      </div>
      <ul class="proof">
        <li><span class="live">●</span> <strong>${dropLabel}:</strong> ${esc(dropDate)}</li>
        <li><strong>${finds.length} finds</strong>, each linked to its source</li>
        <li>${publishedNote}</li>
      </ul>
    </section>

    <div class="layout">
    ${findsSection(drop, findsHeading,
      "New skills, plugins, dev tools and models worth a developer&rsquo;s time.",
      `<p class="archive-link"><a href="/drops">Browse past drops</a> · <a href="/saved">Saved finds</a>${drop.seed ? "" : ` · <a href="/drops/${drop.isoDate}">Permalink to this drop</a>`}</p>`)}
    ${trialSection(trial)}
    </div>
  </div>

  <section class="how">
    <div class="wrap">
      <h2>How this site works</h2>
      <p class="intro">No CMS, no manual posting, no one pressing publish. A scheduled Cloudflare Worker does the whole run every morning — a personal engineering experiment running in public, where you can inspect the output and the code behind it.</p>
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
</main>`,
  });
}

// Archive index (/drops): every published drop, newest first, one
// row per day. The row carries what choosing a day needs — date,
// find count, and the drop's "Start here" pick — and the whole row
// is the permalink, so there is exactly one target per day.
export function archivePage(summaries: DropSummary[], now: Date = new Date(), search?: ArchiveSearch): string {
  const today = istToday(now);
  const rows = summaries.map((s, i) => {
    const badge = s.isoDate === today
      ? '<span class="badge">Today</span>'
      : i === 0 ? '<span class="badge">Latest</span>' : "";
    return `<li><a class="archive-row" href="/drops/${s.isoDate}">
        <span class="when">${esc(s.date)}${badge}</span>
        <span class="what">${s.finds} finds${s.featured ? ` · Start here: <strong>${esc(s.featured)}</strong>` : ""}</span>
      </a></li>`;
  }).join("\n      ");
  // Search (Day 8): a plain GET form, so results are shareable
  // links and work without JavaScript. With no query the page is
  // the archive index as before; with one, matching finds render
  // as the same cards, each naming the drop it came from.
  const option = (name: string, count: number, selected: string) =>
    `<option value="${esc(name)}"${name === selected ? " selected" : ""}>${esc(name)} (${count})</option>`;
  const searchForm = search ? `
    <form class="search-form" method="get" action="/drops" role="search">
      <div class="field grow">
        <label for="archive-q">Search past finds</label>
        <input type="search" id="archive-q" name="q" value="${esc(search.query.q)}"
          placeholder="Keyword, e.g. agent memory" maxlength="80">
      </div>
      <div class="field">
        <label for="archive-category">Category</label>
        <select id="archive-category" name="category">
          <option value="">All categories</option>
          ${search.categories.map((c) => option(c.name, c.count, search.query.category)).join("\n          ")}
        </select>
      </div>
      <div class="field">
        <label for="archive-source">Source</label>
        <select id="archive-source" name="source">
          <option value="">All sources</option>
          ${search.sources.map((x) => option(x.name, x.count, search.query.source)).join("\n          ")}
        </select>
      </div>
      <button type="submit" class="btn primary">Search</button>
      ${search.active ? `<a class="btn" href="/drops">Clear</a>` : ""}
    </form>
    <p class="search-note">Searches every find in every published drop. Saved finds live in this browser, on the <a href="/saved">Saved page</a>.</p>` : "";
  const results = search?.active ? `
    <h2 class="search-results-head">${search.total === 0
      ? "No finds match"
      : `${search.total} matching find${search.total === 1 ? "" : "s"}${search.total > search.hits.length ? ` — showing the newest ${search.hits.length}` : ""}`}</h2>
    ${search.hits.length
      ? `<div class="grid">\n        ${search.hits.map((e) => card(e.find, e, { permalink: true })).join("\n        ")}\n      </div>`
      : `<div class="empty-state"><p>Nothing in the archive matches that yet. Try fewer keywords, or <a href="/drops">browse past drops</a> by day.</p></div>`}` : "";
  return shell({
    title: "Past drops — The AI Rabbit Hole | Future Vest",
    description: "Every daily drop of AI skills, plugins, dev tools and models this personal engineering lab has published, newest first. Each date is a permanent link, and the whole archive is searchable.",
    canonical: "https://futurevest.online/drops",
    nav: "archive",
    current: "archive",
    ...(search?.active ? { extraHead: '<meta name="robots" content="noindex">' } : {}),
    body: `<main>
  <div class="wrap page-main">
    <section class="page-head">
      <h1>Past drops</h1>
      <p class="lede">Every drop this lab has published, newest first. Each date is a permanent link to that day&rsquo;s finds, exactly as they went out that morning.</p>
    </section>
    ${searchForm}
    ${results}
    ${search?.active ? "" : summaries.length
      ? `<ul class="archive-list">\n      ${rows}\n    </ul>`
      : `<div class="empty-state"><p>No drops in the archive yet. The <a href="/">latest drop</a> is on the home page, and each new morning&rsquo;s drop will be filed here.</p></div>`}
  </div>
</main>`,
  });
}

// Saved finds (/saved, Day 8): the list itself lives in the
// visitor's localStorage, so the server renders the shell and the
// client script fills it in. Nothing is stored server-side and
// there is no account — the copy says exactly that.
export function savedPage(): string {
  return shell({
    title: "Saved finds | Future Vest",
    description: "Finds you saved from The AI Rabbit Hole, kept in this browser only — no account, nothing stored on the server.",
    canonical: "https://futurevest.online/saved",
    nav: "archive",
    current: "saved",
    extraHead: '<meta name="robots" content="noindex">',
    body: `<main>
  <div class="wrap page-main">
    <section class="page-head">
      <h1>Saved finds</h1>
      <p class="lede">Kept in this browser only — no account, and nothing about your saves reaches the server. Clearing site data clears this list.</p>
    </section>
    <p class="search-note" id="saved-count" aria-live="polite"></p>
    <div class="empty-state" id="saved-empty" hidden>
      <p>Tap <strong>☆ Save</strong> on any find — on the <a href="/">latest drop</a>, a past drop, or in <a href="/drops">archive search</a> — and it will wait for you here.</p>
    </div>
    <ul class="saved-list" id="saved-list"></ul>
    <noscript><div class="empty-state"><p>Saved finds need JavaScript, because the list lives in your browser. The <a href="/">latest drop</a> and <a href="/drops">archive</a> work without it.</p></div></noscript>
  </div>
</main>`,
  });
}

// One day's drop at its permalink (/drops/YYYY-MM-DD): the same
// cards and filter as the home page, framed by older/newer
// navigation so a shared link can walk the archive day by day.
// No hero, no trial — those belong to the home page, and repeating
// them here would bury the finds the link was shared for.
export function dropPage(
  drop: Drop,
  neighbours: { older?: DropSummary; newer?: DropSummary; isLatest: boolean },
  now: Date = new Date(),
): string {
  const isToday = drop.isoDate === istToday(now);
  const label = isToday ? "Today&rsquo;s drop" : neighbours.isLatest ? "Latest drop" : "From the archive";
  const nav = `<nav class="drop-nav" aria-label="Browse drops by day">
      ${neighbours.older ? `<a href="/drops/${neighbours.older.isoDate}" rel="prev" aria-label="Older drop: ${esc(neighbours.older.date)}">&larr; ${esc(neighbours.older.date)}</a>` : ""}
      <span class="spacer"></span>
      <a href="/drops">All past drops</a>
      ${neighbours.newer ? `<a href="/drops/${neighbours.newer.isoDate}" rel="next" aria-label="Newer drop: ${esc(neighbours.newer.date)}">${esc(neighbours.newer.date)} &rarr;</a>` : ""}
    </nav>`;
  return shell({
    title: `AI finds — ${drop.date} | Future Vest`,
    description: `${drop.finds.length} AI skills, plugins, dev tools and models from ${drop.date}, gathered and curated automatically by the Future Vest lab's Cloudflare Worker.`,
    canonical: `https://futurevest.online/drops/${drop.isoDate}`,
    nav: "archive",
    body: `<main>
  <div class="wrap page-main">
    <section class="page-head">
      <h1>AI finds — ${esc(drop.date)}</h1>
      <p class="lede">${label} · ${drop.finds.length} finds, each linked to its source. Counts are as reported on the drop date.</p>
    </section>
    ${nav}
    ${findsSection(drop, "The finds", "Filter by category, or start with the featured pick.")}
  </div>
</main>`,
  });
}

// Pipeline status (/status, Day 6): is today's drop live, what is
// serving if not, when the next attempt runs, and what the recent
// scheduled runs actually did. Everything shown comes from the
// sanitised PipelineStatus view (status.ts) — raw errors and the
// reviewer verdict never reach this page. The payoff is trust: a
// visitor (or Yashwanth at 09:00) can see the automation working,
// including its failures, without reading /health JSON.
export function statusPage(status: PipelineStatus): string {
  const serving = status.serving;
  const trialNote = status.trial.demo
    ? `Demo generated ${formatIst(status.trial.generatedAt)}${status.trial.stale ? "; a refreshed demo is prepared automatically" : ""}.`
    : "Demo will appear once Workers AI generates it.";
  const facts = [
    `<li><span class="fact-label">Serving now</span>
      <span class="fact-value">${serving.seed ? "No published drop yet" : `${esc(serving.date)} · ${serving.finds} finds`}</span>
      ${serving.seed ? "" : `<span class="fact-note"><a href="/drops/${serving.isoDate}">Permalink to this drop</a></span>`}</li>`,
    `<li><span class="fact-label">Next scheduled run</span>
      <span class="fact-value">${esc(formatIst(status.nextRunAt))}</span>
      <span class="fact-note">Attempts run daily at ${status.scheduleIst.join(", ")} IST; later ones are retries and do nothing once the day's drop is live.</span></li>`,
    `<li><span class="fact-label">Archive</span>
      <span class="fact-value">${status.archiveDrops} published drop${status.archiveDrops === 1 ? "" : "s"}</span>
      <span class="fact-note"><a href="/drops">Browse past drops</a></span></li>`,
    `<li><span class="fact-label">Trial of the week</span>
      <span class="fact-value">${esc(status.trial.name)}</span>
      <span class="fact-note">${esc(trialNote)}</span></li>`,
  ].join("\n      ");
  const runs = status.runs.map((run) => `<li class="run-row">
        <div class="run-top">
          <span class="run-when">${esc(formatIst(run.at))}</span>
          <span class="run-result ${esc(run.result)}">${esc(run.label)}</span>
        </div>
        <p class="run-detail">${esc(run.detail)}</p>
        ${run.pick ? `<p class="run-pick">Start here: <strong>${esc(run.pick)}</strong></p>` : ""}
      </li>`).join("\n      ");
  return shell({
    title: "Pipeline status — The AI Rabbit Hole | Future Vest",
    description: "Whether today's AI finds drop is live, what is serving if it is not, when the next scheduled run happens, and what the recent automated runs did.",
    canonical: "https://futurevest.online/status",
    nav: "archive",
    current: "status",
    body: `<main>
  <div class="wrap page-main">
    <section class="page-head">
      <p class="status-state ${status.state}"><span class="state-dot" aria-hidden="true"></span>${esc(status.headline)}</p>
      <h1>Pipeline status</h1>
      <p class="lede">${esc(status.summary)}</p>
    </section>
    <ul class="status-facts">
      ${facts}
    </ul>
    <h2 class="runs-head">Recent runs</h2>
    <p class="runs-note">Every scheduled attempt is recorded here, including retries that found the drop already live and mornings that failed. Only the most recent 30 runs are kept; runs from before this history existed were not retained. Machine-readable version: <a href="/api/status">/api/status</a>.</p>
    ${status.runs.length
      ? `<ul class="runs-list">\n      ${runs}\n    </ul>`
      : `<div class="empty-state"><p>No runs recorded yet. The next scheduled attempt is ${esc(formatIst(status.nextRunAt))}.</p></div>`}
  </div>
</main>`,
  });
}

// Unknown path or a day with no drop: say so plainly and offer the
// two places that do exist, instead of a bare text 404.
export function notFoundPage(what: string): string {
  return shell({
    title: "Not found | Future Vest",
    description: "That page is not in the Future Vest lab. The latest drop and the archive of past drops are.",
    canonical: "https://futurevest.online/",
    nav: "archive",
    body: `<main>
  <div class="wrap page-main">
    <section class="page-head">
      <h1>Down the wrong hole</h1>
      <p class="lede">${esc(what)}</p>
      <div class="cta">
        <a class="btn primary" href="/">See the latest drop</a>
        <a class="btn" href="/drops">Browse past drops</a>
      </div>
    </section>
  </div>
</main>`,
  });
}

// A real failure (KV unreadable) is a 500 that says so — never an
// empty archive or a 404 pretending the drop does not exist.
export function errorPage(): string {
  return shell({
    title: "Something went wrong | Future Vest",
    description: "The Future Vest lab hit an error serving that page. The latest drop and the archive are one click away.",
    canonical: "https://futurevest.online/",
    nav: "archive",
    body: `<main>
  <div class="wrap page-main">
    <section class="page-head">
      <h1>Something went wrong</h1>
      <p class="lede">That page could not be served just now. Nothing is lost — try the latest drop or the archive in a moment.</p>
      <div class="cta">
        <a class="btn primary" href="/">See the latest drop</a>
        <a class="btn" href="/drops">Browse past drops</a>
      </div>
    </section>
  </div>
</main>`,
  });
}
