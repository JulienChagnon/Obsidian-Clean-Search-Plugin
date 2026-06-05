# Clean Search Results

An Obsidian plugin that makes the built-in search pane easier to read. It rewrites
each result preview so it reads like rendered text instead of raw markdown, sorts
matches so the most important ones surface first, and trims long notes down to
their top few hits.

## Before / After

<table>
  <tr>
    <th>Before</th>
    <th>After</th>
  </tr>
  <tr>
    <td><img src="before.png" alt="Search results cluttered with raw markdown: mark tags, wikilinks, heading hashes and table pipes" width="100%"></td>
    <td><img src="after.png" alt="Clean search results: readable previews, capped to the top matches per note" width="100%"></td>
  </tr>
</table>

On the left, raw markup leaks into the previews (`<mark style="background:…>`,
`[[Linux#^systemd|systemd]]`, `###`, `**bold**`, table pipes). On the right, the
previews read like plain text and each note is capped to its most relevant hits.

## What it does

- **Strips markdown and HTML from previews.** `<mark>` tags, heading prefixes
  (`###`), emphasis (`**bold**`, `*italic*`, `~~strike~~`, `==highlight==`),
  links and wikilinks, list bullets, blockquotes, callout labels, inline code,
  block-reference anchors, and table pipes are removed so the preview shows clean
  prose. Your original search-term highlighting is preserved.
- **Sorts matches by importance.** Within each note, matches are ordered so
  markdown headings rank above colour-highlighted text, which ranks above plain
  text, which ranks above inline code. Headings are ranked by level (`#` before
  `##`), and highlight colours break ties (red → orange → yellow → green). The
  note order from your search-sort dropdown (e.g. *File name (A to Z)*) is left
  untouched.
- **Caps results per note.** Only the top **5** matches per note are shown, which
  keeps long notes from flooding the results list. The note header still shows
  the true total match count.

## How it works

Obsidian's search pane is *virtualised*: each note's matches live in the
scroller's data model (`fileItem.vChildren`), and the scroller positions rows
from that model — not from the DOM. So the plugin works on the **model**, not the
rendered rows: for each note it classifies every match from its raw note markdown
(`content`), sorts them by priority, and keeps the top `MAX_PER_NOTE` via
`vChildren.setChildren(...)`. Obsidian then lays out exactly those rows itself, so
there is no empty space under truncated notes and scrolling stays smooth.

A `MutationObserver` (debounced to one animation frame) triggers a re-scan when
Obsidian rebuilds results on a keystroke. The scan is **idempotent** — a note
that is already sorted and capped reports no change — so the scans that fire while
scrolling are cheap no-ops. The scroller is only asked to re-measure
(`infinityScroll.invalidateAll()`) when a note actually changed, i.e. when results
first appear, which avoids both per-frame flicker and re-render loops. The visible
rows' preview text is cleaned in place, preserving the search-term highlight
spans.

## Configuration

There is no settings UI. The behaviour is controlled by constants at the top of
`main.ts`:

- `MAX_PER_NOTE` — how many matches to show per note (default `5`).
- `HEADING_COLORS` — the highlight background colours, best first, used for
  ranking.

Change a constant and rebuild (see below).

## Install (manual)

1. Build the plugin (or download a release) so you have `main.js`,
   `manifest.json`, and `README.md`.
2. Copy them into your vault at
   `<vault>/.obsidian/plugins/clean-search-results/`.
3. Reload Obsidian and enable **Clean Search Results** under
   *Settings → Community plugins*.

## Build from source

Requires Node.js.

```bash
npm install
npm run build      # one-off build -> main.js
npm run dev        # rebuild on change
```

The build bundles `main.ts` into `main.js` with esbuild.

## Compatibility

- Minimum Obsidian version: **1.0.0**.
- Works on desktop and mobile (`isDesktopOnly: false`).

> **Note:** This plugin relies on Obsidian's internal search DOM structure and
> the (undocumented) `infinityScroll` API. Major Obsidian updates could change
> these and require adjustments.

## License

MIT — see `LICENSE` if present, otherwise add one before distributing.
