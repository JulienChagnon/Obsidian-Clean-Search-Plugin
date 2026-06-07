import { Plugin } from "obsidian";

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

/**
 * Obsidian's search pane is virtualised: a note's matches live in the scroller's
 * data model (`fileItem.vChildren`), and the scroller positions rows from that
 * model, not from the DOM. So we work on the model — sorting and capping each
 * note's `vChildren` — instead of moving or hiding rendered rows. Touching the
 * DOM directly desynced the scroller and broke scrolling.
 */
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
   * Obsidian rebuilds search results on every keystroke, so we debounce to one
   * animation frame and re-scan the model. Processing is idempotent — a note
   * that is already sorted/capped/cleaned reports no change — so the scans that
   * fire while scrolling are cheap no-ops and never re-trigger a re-layout.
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
      for (const leaf of this.app.workspace.getLeavesOfType("search")) {
        const dom = (leaf.view as any)?.dom;
        const files: any[] = dom?.vChildren?.children;
        if (!Array.isArray(files)) continue;

        let changed = false;
        for (const fileItem of files) {
          try {
            if (this.processFileItem(fileItem)) changed = true;
          } catch (e) {
            console.error("Clean Search Results: failed on a note", e);
          }
        }

        // Order whole notes by their best match, so a note with a top-level
        // heading hit floats above one whose best hit is plain text. (This
        // overrides Obsidian's search-sort dropdown by design.)
        const noteSorted = files
          .map((f, i) => ({ f, i, k: noteBestPriority(f) }))
          .sort((a, b) => a.k - b.k || a.i - b.i)
          .map((x) => x.f);
        if (!sameOrder(files, noteSorted)) {
          dom.vChildren.setChildren(noteSorted);
          changed = true;
        }

        // Re-measure once, and only when we actually changed something — which
        // happens when results first appear, not while scrolling. This corrects
        // the heights for the capped/cleaned notes without per-frame flicker.
        if (changed) dom?.infinityScroll?.invalidateAll?.();
      }
    } finally {
      this.observer?.observe(this.getContainer(), {
        childList: true,
        subtree: true,
      });
    }
  }

  /**
   * Sort one note's matches by priority, keep the top MAX_PER_NOTE, and prettify
   * their text. Returns true if anything was changed (so the caller knows to
   * re-measure). Idempotent: a note already in its final shape returns false.
   */
  private processFileItem(fileItem: any): boolean {
    const vc = fileItem?.vChildren;
    const items: any[] | undefined = vc?.children;
    if (!vc || !Array.isArray(items) || items.length === 0) return false;

    // Order by heading priority (stable on ties), then cap.
    const sorted = items
      .map((m, i) => ({ m, i, k: matchPriority(m) }))
      .sort((a, b) => a.k - b.k || a.i - b.i)
      .map((x) => x.m);
    const kept = sorted.slice(0, MAX_PER_NOTE);
    const dropped = sorted.slice(MAX_PER_NOTE);

    let changed = false;

    // Replace the model's children only when the order/length actually differs,
    // then detach the rows we dropped so the scroller stops accounting for them.
    if (!sameOrder(items, kept)) {
      vc.setChildren(kept);
      for (const m of dropped) m?.el?.remove?.();
      changed = true;
    }

    // Prettify the surviving rows' preview text.
    for (const m of kept) {
      const el = m?.el as HTMLElement | undefined;
      if (el && cleanMatchEl(el)) changed = true;
    }

    return changed;
  }
}

/**
 * A note's sort key: the priority of its best match. `processFileItem` has
 * already sorted each note's matches ascending, so the first one is the best.
 * Notes with no matches sink to the bottom.
 */
function noteBestPriority(fileItem: any): number {
  const first = fileItem?.vChildren?.children?.[0];
  return first ? matchPriority(first) : Number.POSITIVE_INFINITY;
}

/** Priority of a single match item, read from its raw note markdown. */
function matchPriority(m: any): number {
  const content: string = typeof m?.content === "string" ? m.content : "";
  if (!content) return PRI_PLAIN;
  const start = typeof m?.start === "number" ? m.start : 0;
  const end = typeof m?.end === "number" ? m.end : content.length;
  // Extend back to the start of the line so a heading marker (`#`) is included.
  const lineStart = content.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  return classifyPriority(content.slice(lineStart, end));
}

/** True if `a` and `b` hold the same elements in the same order. */
function sameOrder(a: any[], b: any[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Strip markdown from a rendered match row, preserving its search highlights.
 * Returns true if the row's text was rewritten.
 */
function cleanMatchEl(el: HTMLElement): boolean {
  const current = el.textContent ?? "";
  if (el.dataset.csClean === current) return false; // already processed, unchanged

  const clean = cleanMarkdown(current);
  if (clean === current) {
    el.dataset.csClean = current; // nothing to strip — leave it untouched
    return false;
  }

  const terms = Array.from(
    el.querySelectorAll<HTMLElement>("." + HIGHLIGHT_CLASS)
  )
    .map((s) => s.textContent ?? "")
    .filter((t) => t.length > 0);

  rebuildWithHighlights(el, clean, terms);
  el.dataset.csClean = clean;
  return true;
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

  // Top band: markdown headings, by level (## above ###); colour breaks ties.
  // H1 (single #) is intentionally excluded — a lone "# " is too often a code
  // or shell comment, so we let those fall through to plain text below.
  const md = raw.match(/^\s*(?:>\s?)*(#{2,6})\s+\S/);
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
