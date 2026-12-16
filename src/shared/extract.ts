// Pulls the readable text out of a page. The content script calls this on the
// live page; unit tests call it on saved HTML (via jsdom).

import { isProbablyReaderable, Readability } from "@mozilla/readability";
import type { ExtractResult } from "./messages";

const BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figcaption, dt, dd, tr, br, div, section, article";

/** Text of an element with a line break after each block, so headings and
 *  paragraphs without a full stop don't run into the next sentence. */
export function blockText(root: Element): string {
  const copy = root.cloneNode(true) as Element;
  copy.querySelectorAll("script, style, noscript, template").forEach((el) => el.remove());
  copy.querySelectorAll(BLOCKS).forEach((el) => el.append("\n"));
  return copy.textContent ?? "";
}

export function extractText(doc: Document): ExtractResult {
  try {
    // Readability always returns *something*, even on a dashboard, so first
    // ask its own quick test (the one Firefox uses for the Reader View icon).
    // Readability then modifies the document it's given, so it gets a copy.
    const article = isProbablyReaderable(doc) ? new Readability(doc.cloneNode(true) as Document).parse() : null;
    if (article?.content && article.textContent?.trim()) {
      const holder = doc.createElement("div");
      holder.innerHTML = article.content;
      return { title: article.title || doc.title, text: blockText(holder), source: "readability" };
    }
  } catch (err) {
    console.warn("[content] Readability failed, using visible text:", err);
  }
  // innerText skips hidden elements; jsdom (tests) doesn't implement it.
  const body = doc.body;
  const visible = body ? (body.innerText ?? blockText(body)) : "";
  return { title: doc.title, text: visible, source: "visible-text" };
}
