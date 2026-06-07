"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// main.ts
var main_exports = {};
__export(main_exports, {
  classifyPriority: () => classifyPriority,
  cleanMarkdown: () => cleanMarkdown,
  default: () => CleanSearchResults
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var HIGHLIGHT_CLASS = "search-result-file-matched-text";
var HEADING_COLORS = [
  "#ff5582a6",
  // Heading 1 (red)
  "#ffb86ca6",
  // Heading 2 (orange)
  "#fff3a3a6",
  // Heading 3 (yellow)
  "#bbfabba6"
  // Heading 4 (green)
];
var GENERIC_COLOR_RANK = HEADING_COLORS.length;
var PRI_COLOR_BASE = 100;
var PRI_PLAIN = 200;
var PRI_CODE = 300;
var MAX_PER_NOTE = 5;
var CleanSearchResults = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.observer = null;
    this.scheduled = false;
  }
  async onload() {
    this.app.workspace.onLayoutReady(() => {
      this.attachObserver();
    });
  }
  onunload() {
    this.detachObserver();
  }
  getContainer() {
    return document.querySelector(".workspace") ?? document.body;
  }
  attachObserver() {
    this.observer = new MutationObserver(() => this.scheduleScan());
    this.observer.observe(this.getContainer(), {
      childList: true,
      subtree: true
    });
    this.scan();
  }
  detachObserver() {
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
  scheduleScan() {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      this.scan();
    });
  }
  scan() {
    this.observer?.disconnect();
    try {
      for (const leaf of this.app.workspace.getLeavesOfType("search")) {
        const dom = leaf.view?.dom;
        const files = dom?.vChildren?.children;
        if (!Array.isArray(files)) continue;
        let changed = false;
        for (const fileItem of files) {
          try {
            if (this.processFileItem(fileItem)) changed = true;
          } catch (e) {
            console.error("Clean Search Results: failed on a note", e);
          }
        }
        const noteSorted = files.map((f, i) => ({ f, i, k: noteBestPriority(f) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.f);
        if (!sameOrder(files, noteSorted)) {
          dom.vChildren.setChildren(noteSorted);
          changed = true;
        }
        if (changed) dom?.infinityScroll?.invalidateAll?.();
      }
    } finally {
      this.observer?.observe(this.getContainer(), {
        childList: true,
        subtree: true
      });
    }
  }
  /**
   * Sort one note's matches by priority, keep the top MAX_PER_NOTE, and prettify
   * their text. Returns true if anything was changed (so the caller knows to
   * re-measure). Idempotent: a note already in its final shape returns false.
   */
  processFileItem(fileItem) {
    const vc = fileItem?.vChildren;
    const items = vc?.children;
    if (!vc || !Array.isArray(items) || items.length === 0) return false;
    const sorted = items.map((m, i) => ({ m, i, k: matchPriority(m) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.m);
    const kept = sorted.slice(0, MAX_PER_NOTE);
    const dropped = sorted.slice(MAX_PER_NOTE);
    let changed = false;
    if (!sameOrder(items, kept)) {
      vc.setChildren(kept);
      for (const m of dropped) m?.el?.remove?.();
      changed = true;
    }
    for (const m of kept) {
      const el = m?.el;
      if (el && cleanMatchEl(el)) changed = true;
    }
    return changed;
  }
};
function noteBestPriority(fileItem) {
  const first = fileItem?.vChildren?.children?.[0];
  return first ? matchPriority(first) : Number.POSITIVE_INFINITY;
}
function matchPriority(m) {
  const content = typeof m?.content === "string" ? m.content : "";
  if (!content) return PRI_PLAIN;
  const start = typeof m?.start === "number" ? m.start : 0;
  const end = typeof m?.end === "number" ? m.end : content.length;
  const lineStart = content.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  return classifyPriority(content.slice(lineStart, end));
}
function sameOrder(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function cleanMatchEl(el) {
  const current = el.textContent ?? "";
  if (el.dataset.csClean === current) return false;
  const clean = cleanMarkdown(current);
  if (clean === current) {
    el.dataset.csClean = current;
    return false;
  }
  const terms = Array.from(
    el.querySelectorAll("." + HIGHLIGHT_CLASS)
  ).map((s) => s.textContent ?? "").filter((t) => t.length > 0);
  rebuildWithHighlights(el, clean, terms);
  el.dataset.csClean = clean;
  return true;
}
function classifyPriority(raw) {
  const colors = Array.from(
    raw.matchAll(/<mark\b[^>]*background\s*:\s*(#[0-9a-fA-F]{3,8})/gi)
  ).map((m) => m[1].toLowerCase());
  let colorRank = null;
  for (let i = 0; i < HEADING_COLORS.length; i++) {
    if (colors.includes(HEADING_COLORS[i])) {
      colorRank = i;
      break;
    }
  }
  if (colorRank === null && colors.length > 0) colorRank = GENERIC_COLOR_RANK;
  const md = raw.match(/^\s*(?:>\s?)*(#{2,6})\s+\S/);
  if (md) return md[1].length * 10 + (colorRank ?? 9);
  if (colorRank !== null) return PRI_COLOR_BASE + colorRank;
  if (raw.includes("`")) return PRI_CODE;
  return PRI_PLAIN;
}
function cleanMarkdown(input) {
  let s = input;
  s = s.replace(/<\/?mark[^>]*>/gi, "");
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, "$1");
  s = s.replace(
    /\[\[([^\]]+)\]\]/g,
    (_m, p1) => p1.replace(/#\^?[\w-]+/g, "")
  );
  s = s.replace(/^\s*#{1,6}\s+/, "");
  s = s.replace(/^(?:\s*>\s?)+/, "");
  s = s.replace(/\[!\w+\][-+]?\s?/g, "");
  s = s.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "");
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1");
  s = s.replace(/__([^_]+)__/g, "$1");
  s = s.replace(/\*([^*\s][^*]*?)\*/g, "$1");
  s = s.replace(/~~([^~]+)~~/g, "$1");
  s = s.replace(/==([^=]+)==/g, "$1");
  s = s.replace(/`+/g, "");
  s = s.replace(/\s+\^[\w-]+\s*$/, "");
  s = s.replace(/#\^[\w-]+/g, "");
  s = s.replace(/\s*\|\s*/g, " ");
  s = s.replace(/[ \t]{2,}/g, " ").trim();
  return s;
}
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function rebuildWithHighlights(el, text, terms) {
  const frag = document.createDocumentFragment();
  if (terms.length === 0) {
    frag.appendChild(document.createTextNode(text));
    el.replaceChildren(frag);
    return;
  }
  const pattern = Array.from(new Set(terms)).sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
  const re = new RegExp(`(${pattern})`, "gi");
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      frag.appendChild(document.createTextNode(text.slice(last, m.index)));
    }
    const span = document.createElement("span");
    span.className = HIGHLIGHT_CLASS;
    span.textContent = m[0];
    frag.appendChild(span);
    last = re.lastIndex;
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  if (last < text.length) {
    frag.appendChild(document.createTextNode(text.slice(last)));
  }
  el.replaceChildren(frag);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  classifyPriority,
  cleanMarkdown
});
