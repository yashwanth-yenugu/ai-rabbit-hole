// Bookmarks feature slice (architecture candidate 5, 30 Dec
// 2026): save-button markup, saved-list styles and client
// behaviour co-located in one module instead of three distant
// regions of render.ts. The pure row logic (parse/toggle) is
// real TypeScript, unit-tested directly, and embedded into the
// client script from its own source — so the code tests execute
// is the code the browser runs, not a substring of it.
import type { Find } from "./types";

const ESCAPES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

export interface SavedRow {
  url: string; title: string; category?: string; source?: string;
  hook?: string; drop?: string; dropDate?: string;
}

// Tampered/legacy localStorage is filtered to plainly-valid rows.
export function parseSavedRows(rows: unknown): SavedRow[] {
  return Array.isArray(rows)
    ? rows.filter((r): r is SavedRow => Boolean(r) &&
        typeof (r as SavedRow).url === "string" &&
        ((r as SavedRow).url.startsWith("https://") ||
         (r as SavedRow).url.startsWith("http://")) &&
        typeof (r as SavedRow).title === "string")
    : [];
}

// Toggle one find: newest first, deduped by URL, capped at 200.
export function toggleSaved(rows: SavedRow[], item: SavedRow): SavedRow[] {
  const at = rows.findIndex((r) => r.url === item.url);
  const next = at >= 0
    ? rows.filter((r) => r.url !== item.url)
    : [item, ...rows];
  return next.slice(0, 200);
}

// Day 8: every card can be saved to this browser (localStorage,
// see CLIENT_SCRIPT) and found again on /saved. The button ships
// hidden and the script reveals it, so a no-JS visitor never sees
// a control that cannot work. Everything the saved list needs
// rides in data attributes, escaped like all other card content.
export function saveButton(f: Find, isoDate: string, dropDate: string): string {
  return `<button type="button" class="save-btn" hidden data-save
      data-url="${esc(f.url)}" data-title="${esc(f.title)}"
      data-category="${esc(f.category)}" data-source="${esc(f.source)}"
      data-hook="${esc(f.hook)}" data-drop="${esc(isoDate)}"
      data-drop-date="${esc(dropDate)}"
      aria-pressed="false" aria-label="Save ${esc(f.title)} to this browser">☆ Save</button>`;
}

export const BOOKMARK_STYLES = `
.save-btn {
  font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
  padding: 3px 10px; min-height: 28px; border-radius: 999px;
  border: 1px solid var(--line); background: var(--surface); color: var(--body);
  white-space: nowrap;
}
.save-btn:hover { border-color: var(--accent); color: var(--accent-dark); }
.save-btn[aria-pressed="true"] { background: #fffbeb; border-color: #d97706; color: #92400e; }
.remove-btn {
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
  padding: 4px 12px; min-height: 32px; border-radius: 999px;
  border: 1px solid var(--line); background: var(--surface); color: var(--body);
  margin-left: auto;
}
.remove-btn:hover { border-color: #dc2626; color: #991b1b; }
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
@media (max-width: 600px) {
  .saved-row { padding: 16px 18px; }
  .remove-btn { margin-left: 0; }
}
`;

export const BOOKMARK_SCRIPT = `
  const parseSavedRows = ${parseSavedRows.toString()};
  const toggleSaved = ${toggleSaved.toString()};
  // Saved finds (Day 8): localStorage only — no account, nothing
  // leaves this browser. Stored newest-first, deduped by URL,
  // capped so a heavy saver cannot grow it without bound.
  const SAVE_KEY = "futurevest:bookmarks:v1";
  const readSaved = () => {
    try { return parseSavedRows(JSON.parse(localStorage.getItem(SAVE_KEY) || "[]")); }
    catch { return []; }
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
    const rows = toggleSaved(readSaved(), {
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
`;
