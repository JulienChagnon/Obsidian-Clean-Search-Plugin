import { Plugin } from "obsidian";

const MATCH_SELECTOR = ".search-result-file-match";
const MATCHES_SELECTOR = ".search-result-file-matches";
const HIGHLIGHT_CLASS = "search-result-file-matched-text";

// Mark background colours that denote a heading level, best (top) first.
const HEADING_COLORS = [
  "#ff5582a6", // Heading 1 (red)
  "#ffb86ca6", // Heading 2 (orange)
  "#fff3a3a6", // Heading 3 (yellow)
  "#bbfabba6", // Heading 4 (green)
];

// Priority bands (lower sorts first): markdown headings (10–69) < colour
// highlights (100–104) < plain text (200) < inline code (300).
const GENERIC_COLOR_RANK = HEADING_COLORS.length; // any highlight colour we don't name
const PRI_COLOR_BASE = 100;
const PRI_PLAIN = 200;
const PRI_CODE = 300;

// Show at most this many (highest-priority) matches per note.
const MAX_PER_NOTE = 5;

export default class CleanSearchResults extends Plugin {
  private observer: MutationObserver | null = null;
  private scheduled = false;

  async onload() {
    this.app.workspace.onLayoutReady(() => {
      this.attachObserver();
    });
  }

  onunload() {
    this.detachObserver();
  }

  private getContainer(): HTMLElement {
    return (
      (document.querySelector(".workspace") as HTMLElement | null) ??
      document.body
    );
  }

  private attachObserver() {
    this.observer = new MutationObserver(() => this.scheduleScan());
    this.observer.observe(this.getContainer(), {
      childList: true,
      subtree: true,
    });
    this.scan();
  }

  private detachObserver() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  /**
   * Obsidian re-renders search rows in place (each keystroke) and recycles them
   * while scrolling, so we debounce and re-scan every visible match instead of
   * reacting to specific nodes. The per-element guard (data-cs-clean) keeps this
   * cheap and stops our own DOM writes from looping the observer.
   */
  private scheduleScan() {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      this.scan();
    });
  }

  private scan() {
    // Detach while we mutate so our own writes don't re-trigger the observer.
    this.observer?.disconnect();
    try {
      const matches = document.querySelectorAll<HTMLElement>(MATCH_SELECTOR);
      for (const el of Array.from(matches)) {
        this.cleanMatch(el);
      }
      this.reorder();
    } finally {
      this.observer?.observe(this.getContainer(), {
        childList: true,
        subtree: true,
      });
    }
  }

  private cleanMatch(el: HTMLElement) {
    const current = el.textContent ?? "";
    if (el.dataset.csClean === current) return; // already processed, unchanged

    // Classify from the RAW text (mark colours/backticks are still present here).
    el.dataset.csPriority = String(classifyPriority(current));

    const clean = cleanMarkdown(current);
    if (clean === current) {
      // Nothing to strip — leave Obsidian's original highlighting untouched.
      el.dataset.csClean = current;
      return;
    }

    const terms = Array.from(
      el.querySelectorAll<HTMLElement>("." + HIGHLIGHT_CLASS)
    )
      .map((s) => s.textContent ?? "")
      .filter((t) => t.length > 0);

    rebuildWithHighlights(el, clean, terms);
    el.dataset.csClean = clean;
  }

  /** Reorder matches within each file, then files by their best match. */
  private reorder() {
    const groups = Array.from(
      document.querySelectorAll<HTMLElement>(MATCHES_SELECTOR)
    );
    if (groups.length === 0) return;

    // 1) Sort matches within each file, then show only the top N per note.
    for (const group of groups) {
      const items = Array.from(group.children).filter(
        (c): c is HTMLElement =>
          c instanceof HTMLElement &&
          c.classList.contains("search-result-file-match")
      );
      const sorted = sortByPriority(items, (el) => priorityOf(el));
      applyOrder(group, items, sorted);
      sorted.forEach((el, idx) => {
        const display = idx < MAX_PER_NOTE ? "" : "none";
        if (el.style.display !== display) el.style.display = display;
      });
    }

    // 2) Sort files by their best (lowest) match priority.
    const byParent = new Map<HTMLElement, HTMLElement[]>();
    for (const group of groups) {
      const wrapper = group.parentElement;
      const parent = wrapper?.parentElement;
      if (!wrapper || !(parent instanceof HTMLElement)) continue;
      if (!byParent.has(parent)) byParent.set(parent, []);
      byParent.get(parent)!.push(wrapper);
    }
    for (const [parent, wrappers] of byParent) {
      const sorted = sortByPriority(wrappers, (w) => bestPriority(w));
      applyOrder(parent, wrappers, sorted);
    }
  }
}

function priorityOf(el: HTMLElement): number {
  const v = el.dataset.csPriority;
  return v === undefined ? PRI_PLAIN : Number(v);
}

function bestPriority(wrapper: HTMLElement): number {
  let best = Number.POSITIVE_INFINITY;
  wrapper
    .querySelectorAll<HTMLElement>(MATCH_SELECTOR)
    .forEach((it) => (best = Math.min(best, priorityOf(it))));
  return Number.isFinite(best) ? best : PRI_PLAIN;
}

/** Stable-sort a copy of `items` by `key` (ascending; original order on ties). */
function sortByPriority(
  items: HTMLElement[],
  key: (el: HTMLElement) => number
): HTMLElement[] {
  return items
    .map((el, i) => ({ el, i, k: key(el) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.el);
}

/** Re-append `sorted` under `parent`, but only if it differs from `current`. */
function applyOrder(
  parent: HTMLElement,
  current: HTMLElement[],
  sorted: HTMLElement[]
): void {
  for (let i = 0; i < current.length; i++) {
    if (current[i] !== sorted[i]) {
      for (const el of sorted) parent.appendChild(el);
      return;
    }
  }
}

/** Decide a sort priority for a raw search-result line. Lower sorts first. */
export function classifyPriority(raw: string): number {
  const colors = Array.from(
    raw.matchAll(/<mark\b[^>]*background\s*:\s*(#[0-9a-fA-F]{3,8})/gi)
  ).map((m) => m[1].toLowerCase());

  // Rank of the highest-priority highlight colour present on the line, if any.
  let colorRank: number | null = null;
  for (let i = 0; i < HEADING_COLORS.length; i++) {
    if (colors.includes(HEADING_COLORS[i])) {
      colorRank = i;
      break;
    }
  }
  if (colorRank === null && colors.length > 0) colorRank = GENERIC_COLOR_RANK;

  // Top band: markdown headings, by level (#### above #####); colour breaks ties.
  const md = raw.match(/^\s*(?:>\s?)*(#{1,6})\s+\S/);
  if (md) return md[1].length * 10 + (colorRank ?? 9);

  // Next band: any colour-highlighted line sorts above plain text.
  if (colorRank !== null) return PRI_COLOR_BASE + colorRank;

  // Inline code sorts last; everything else is plain prose.
  if (raw.includes("`")) return PRI_CODE;
  return PRI_PLAIN;
}

/** Strip markdown/HTML syntax so a search preview reads like rendered text. */
export function cleanMarkdown(input: string): string {
  let s = input;

  // <mark> highlight tags (and any other simple inline HTML the user typed).
  s = s.replace(/<\/?mark[^>]*>/gi, "");

  // Images first, then links: ![alt](url) -> alt, [text](url) -> text
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

  // Wikilinks: [[target|alias]] -> alias, [[target#^block]] -> target
  s = s.replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, "$1");
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_m, p1: string) =>
    p1.replace(/#\^?[\w-]+/g, "")
  );

  // Leading block markers.
  s = s.replace(/^\s*#{1,6}\s+/, ""); // headings
  s = s.replace(/^(?:\s*>\s?)+/, ""); // blockquotes (possibly nested)
  s = s.replace(/\[!\w+\][-+]?\s?/g, ""); // callout labels [!note]
  s = s.replace(/^\s*(?:[-*+]|\d+\.)\s+/, ""); // list bullets

  // Inline emphasis — only strip matched pairs so globs like *.service survive.
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1"); // bold
  s = s.replace(/__([^_]+)__/g, "$1"); // bold (underscore)
  s = s.replace(/\*([^*\s][^*]*?)\*/g, "$1"); // italic
  s = s.replace(/~~([^~]+)~~/g, "$1"); // strikethrough
  s = s.replace(/==([^=]+)==/g, "$1"); // ==highlight==

  // Inline code / fences.
  s = s.replace(/`+/g, "");

  // Block reference anchors: trailing " ^id" and any leftover "#^id".
  s = s.replace(/\s+\^[\w-]+\s*$/, "");
  s = s.replace(/#\^[\w-]+/g, "");

  // Table pipes -> space.
  s = s.replace(/\s*\|\s*/g, " ");

  // Tidy whitespace.
  s = s.replace(/[ \t]{2,}/g, " ").trim();

  return s;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Replace an element's contents with `text`, wrapping any `terms` in a highlight span. */
function rebuildWithHighlights(
  el: HTMLElement,
  text: string,
  terms: string[]
): void {
  const frag = document.createDocumentFragment();

  if (terms.length === 0) {
    frag.appendChild(document.createTextNode(text));
    el.replaceChildren(frag);
    return;
  }

  const pattern = Array.from(new Set(terms))
    .sort((a, b) => b.length - a.length) // longest first
    .map(escapeRegExp)
    .join("|");
  const re = new RegExp(`(${pattern})`, "gi");

  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      frag.appendChild(document.createTextNode(text.slice(last, m.index)));
    }
    const span = document.createElement("span");
    span.className = HIGHLIGHT_CLASS;
    span.textContent = m[0];
    frag.appendChild(span);
    last = re.lastIndex;
    if (m.index === re.lastIndex) re.lastIndex++; // guard against zero-length
  }
  if (last < text.length) {
    frag.appendChild(document.createTextNode(text.slice(last)));
  }

  el.replaceChildren(frag);
}
