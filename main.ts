import { Plugin } from "obsidian";

export default class CleanSearchResults extends Plugin {
  private observer: MutationObserver | null = null;

  async onload() {
    // Wait for layout to be ready before attaching observer
    this.app.workspace.onLayoutReady(() => {
      this.attachObserver();
    });
  }

  onunload() {
    this.detachObserver();
  }

  private attachObserver() {
    const container = document.querySelector(".workspace");
    if (!container) return;

    this.observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node instanceof HTMLElement) {
            this.cleanSearchMatches(node);
          }
        }
      }
    });

    this.observer.observe(container, {
      childList: true,
      subtree: true,
    });

    // Clean any already-rendered search results
    this.cleanSearchMatches(document.body);
  }

  private detachObserver() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  private cleanSearchMatches(root: HTMLElement) {
    // Target the search result match text spans
    const matches = root.querySelectorAll(
      ".search-result-file-matched-text"
    );

    for (const el of matches) {
      this.cleanTextContent(el as HTMLElement);
    }
  }

  private cleanTextContent(el: HTMLElement) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node: Text | null;

    while ((node = walker.nextNode() as Text | null)) {
      let text = node.textContent || "";
      const original = text;

      // Strip <mark style="background: ..."> and </mark> tags
      text = text.replace(/<mark[^>]*>/gi, "");
      text = text.replace(/<\/mark>/gi, "");

      // Strip leading markdown heading prefixes (e.g. "### ", "##### ")
      text = text.replace(/^#{1,6}\s+/, "");

      if (text !== original) {
        node.textContent = text;
      }
    }
  }
}
