// Pulls the readable text out of a page. The content script calls this on the
// live page; unit tests call it on saved HTML (via jsdom).

import { isProbablyReaderable, Readability } from "@mozilla/readability";
import { keyOf } from "./locate";
import type { ExtractResult } from "./messages";

const BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figcaption, dt, dd, tr, br, div, section, article";

/** Candidates for skipping (SPEC.md, "Skipped entirely"): image captions, code blocks, tables. */
export const SKIPPED = "figcaption, pre, table";

/**
 * Should this caption, code block or table be skipped? Not if it holds most of
 * the page's text: old-style sites lay the whole page out in a table, and
 * Chrome shows plain .txt files inside a <pre>. And a table only if it looks
 * like data (header cells, a caption, or a grid of short cells).
 */
export function isSkipped(el: Element, rootTextLength: number): boolean {
  if (!el.matches(SKIPPED)) return false;
  const length = (el.textContent ?? "").length;
  if (el.tagName === "TABLE" && el.querySelector("th, caption")) return true; // header cells: data, however big
  if (rootTextLength > 0 && length > rootTextLength / 2) return false; // it's the page itself
  if (el.tagName !== "TABLE") return true;
  const rows = [...el.querySelectorAll("tr")];
  const cells = el.querySelectorAll("td");
  const avgCell = cells.length ? length / cells.length : Infinity;
  return rows.length >= 2 && rows.some((r) => r.cells.length >= 2) && avgCell < 80 && !el.querySelector("p, h1, h2, h3, h4");
}

/** Text of an element with a line break after each block, so headings and
 *  paragraphs without a full stop don't run into the next sentence. */
export function blockText(root: Element): string {
  const copy = root.cloneNode(true) as Element;
  copy.querySelectorAll("script, style, noscript, template").forEach((el) => el.remove());
  const total = (copy.textContent ?? "").length;
  copy.querySelectorAll(SKIPPED).forEach((el) => copy.contains(el) && isSkipped(el, total) && el.remove()); // not if an outer one already went
  copy.querySelectorAll(BLOCKS).forEach((el) => el.append("\n"));
  return copy.textContent ?? "";
}

/** Whole lines that are only page clutter, matched case-insensitively. A line
 *  that merely *contains* one of these (a real sentence) is kept. */
const CLUTTER = new RegExp(
  "^(?:" +
    [
      "advertisement",
      "advert",
      "sponsored( content)?",
      "share( this( article| story| page)?)?",
      "share on (facebook|twitter|x|linkedin|whatsapp|email)",
      "(copy|copied) link",
      "subscribe( now| today)?",
      "sign up( now| for (our|the) newsletter)?",
      "read more",
      "continue reading",
      "read (the )?full (article|story)",
      "\\d+ ?min(ute)?s? read",
      "listen to this article",
      "skip to (main )?content",
      "related (articles|stories|posts)",
      "most (read|popular)",
      "follow us( on .{1,30})?",
      "print( this (article|page))?",
      "save( article)?",
      "comments?( \\(\\d+\\))?",
      "back to top",
    ].join("|") +
    ")[.!:]?$",
  "i",
);

/** Credit lines under pictures, when they aren't in a <figcaption>: short, and not a sentence. */
const CREDIT = /^(?:image|images|photo|photograph|illustration|image source|photo credit|image credit)\s*:|^(?:photo|photograph|illustration|image) by\s/i;

/** Drop clutter lines (short lines only) and credit lines (shorter, not ending like a sentence). */
export function dropClutter(text: string): string {
  return text
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      if (!t || t.length > 120) return true;
      if (CLUTTER.test(t)) return false;
      return !(CREDIT.test(t) && t.length <= 60 && !/[.?!]$/.test(t));
    })
    .join("\n");
}

/** The letters and digits just before `el` in the page (its "context"). */
function textBefore(body: HTMLElement, el: Element): string {
  const range = body.ownerDocument.createRange();
  range.setStart(body, 0);
  range.setEndBefore(el);
  return keyOf(range.toString()).slice(-30);
}

/** Where `part` occurs in `text` (from `from` on) with `context` right before it; -1 if nowhere. */
function findAfter(text: string, part: string, from: number, context: string): number {
  for (let at = text.indexOf(part, from); at >= 0; at = text.indexOf(part, at + 1)) {
    if (keyOf(text.slice(Math.max(0, at - 300), at)).endsWith(context)) return at;
  }
  return -1;
}

/** innerText of the live page minus captions, code blocks and tables. The live
 *  page can't be changed, and a copy has no layout (so no innerText), so the
 *  skipped parts' own text is cut out of the whole. */
function visibleText(body: HTMLElement): string {
  let text = body.innerText;
  const total = text.length;
  const cut: Element[] = [];
  let cursor = 0; // cut in page order, so an earlier mention of the same words is left alone
  for (const el of body.querySelectorAll<HTMLElement>(SKIPPED)) {
    if (cut.some((c) => c.contains(el))) continue; // inside a part already cut
    if (typeof el.checkVisibility === "function" && !el.checkVisibility()) continue; // hidden: not in innerText
    if (!isSkipped(el, total)) continue;
    const part = el.innerText.trim();
    const at = part ? findAfter(text, part, cursor, textBefore(body, el)) : -1;
    if (at < 0) continue; // not sure where it is: leave it in rather than cut the wrong words
    text = text.slice(0, at) + "\n" + text.slice(at + part.length);
    cursor = at + 1;
    cut.push(el);
  }
  return text;
}

export function extractText(doc: Document): ExtractResult {
  try {
    // Readability always returns *something*, even on a dashboard, so first
    // ask its own quick test (the one Firefox uses for the Reader View icon).
    // Readability then modifies the document it's given, so it gets a copy.
    // Skipped parts go before Readability sees the page: it sometimes turns a
    // big table into a plain box, whose cells would then be read out.
    const copy = doc.cloneNode(true) as Document;
    if (copy.body) {
      const total = (copy.body.textContent ?? "").length;
      copy.body.querySelectorAll(SKIPPED).forEach((el) => copy.body.contains(el) && isSkipped(el, total) && el.remove());
    }
    const article = isProbablyReaderable(doc) ? new Readability(copy).parse() : null;
    if (article?.content && article.textContent?.trim()) {
      const holder = doc.createElement("div");
      holder.innerHTML = article.content;
      return { title: article.title || doc.title, text: dropClutter(blockText(holder)), source: "readability" };
    }
  } catch (err) {
    console.warn("[content] Readability failed, using visible text:", err);
  }
  // innerText skips hidden elements; jsdom (tests) doesn't implement it.
  const body = doc.body;
  const visible = body ? (body.innerText === undefined ? blockText(body) : visibleText(body)) : "";
  return { title: doc.title, text: dropClutter(visible), source: "visible-text" };
}
