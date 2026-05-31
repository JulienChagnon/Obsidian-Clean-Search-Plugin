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
var MATCH_SELECTOR = ".search-result-file-match";
var MATCHES_SELECTOR = ".search-result-file-matches";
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
   * Obsidian re-renders search rows in place (each keystroke) and recycles them
   * while scrolling, so we debounce and re-scan every visible match instead of
   * reacting to specific nodes. The per-element guard (data-cs-clean) keeps this
   * cheap and stops our own DOM writes from looping the observer.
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
      const matches = document.querySelectorAll(MATCH_SELECTOR);
      for (const el of Array.from(matches)) {
        this.cleanMatch(el);
      }
      this.reorder();
    } finally {
      this.observer?.observe(this.getContainer(), {
        childList: true,
        subtree: true
      });
    }
  }
  cleanMatch(el) {
    const current = el.textContent ?? "";
    if (el.dataset.csClean === current) return;
    el.dataset.csPriority = String(classifyPriority(current));
    const clean = cleanMarkdown(current);
    if (clean === current) {
      el.dataset.csClean = current;
      return;
    }
    const terms = Array.from(
      el.querySelectorAll("." + HIGHLIGHT_CLASS)
    ).map((s) => s.textContent ?? "").filter((t) => t.length > 0);
    rebuildWithHighlights(el, clean, terms);
    el.dataset.csClean = clean;
  }
  /** Reorder matches within each file, then files by their best match. */
  reorder() {
    const groups = Array.from(
      document.querySelectorAll(MATCHES_SELECTOR)
    );
    if (groups.length === 0) return;
    for (const group of groups) {
      const items = Array.from(group.children).filter(
        (c) => c instanceof HTMLElement && c.classList.contains("search-result-file-match")
      );
      const sorted = sortByPriority(items, (el) => priorityOf(el));
      applyOrder(group, items, sorted);
      sorted.forEach((el, idx) => {
        const display = idx < MAX_PER_NOTE ? "" : "none";
        if (el.style.display !== display) el.style.display = display;
      });
    }
    const byParent = /* @__PURE__ */ new Map();
    for (const group of groups) {
      const wrapper = group.parentElement;
      const parent = wrapper?.parentElement;
      if (!wrapper || !(parent instanceof HTMLElement)) continue;
      if (!byParent.has(parent)) byParent.set(parent, []);
      byParent.get(parent).push(wrapper);
    }
    for (const [parent, wrappers] of byParent) {
      const sorted = sortByPriority(wrappers, (w) => bestPriority(w));
      applyOrder(parent, wrappers, sorted);
    }
  }
};
function priorityOf(el) {
  const v = el.dataset.csPriority;
  return v === void 0 ? PRI_PLAIN : Number(v);
}
function bestPriority(wrapper) {
  let best = Number.POSITIVE_INFINITY;
  wrapper.querySelectorAll(MATCH_SELECTOR).forEach((it) => best = Math.min(best, priorityOf(it)));
  return Number.isFinite(best) ? best : PRI_PLAIN;
}
function sortByPriority(items, key) {
  return items.map((el, i) => ({ el, i, k: key(el) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.el);
}
function applyOrder(parent, current, sorted) {
  for (let i = 0; i < current.length; i++) {
    if (current[i] !== sorted[i]) {
      for (const el of sorted) parent.appendChild(el);
      return;
    }
  }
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
  const md = raw.match(/^\s*(?:>\s?)*(#{1,6})\s+\S/);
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
