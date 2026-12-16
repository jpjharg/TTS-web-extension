// Finds the sentences being read in the live page, so the content script can
// highlight them and tell which sentence a right-click landed on. Plain DOM
// functions: the content script calls them on the page, unit tests on jsdom.
//
// Matching works on a "key": only the letters and digits, lowercased. The
// extracted text and the page differ in spaces, line breaks, quote marks and
// the like, but not in their letters, so keys line up where text doesn't.

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "SELECT", "OPTION"]);

const isKeyChar = (ch: string) => /[\p{L}\p{N}]/u.test(ch);

/** Letters and digits of `text`, lowercased: one key char per kept UTF-16 unit. */
export function keyOf(text: string): string {
  let key = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (isKeyChar(ch)) key += lower(ch);
  }
  return key;
}

/** Lowercase that never changes length (a few letters lowercase to two units). */
function lower(ch: string): string {
  const l = ch.toLowerCase();
  return l.length === 1 ? l : ch;
}

/** The page's text as a key, with where each key char sits in the page. */
export interface PageIndex {
  root: Node;
  key: string;
  /** For each key char: its text node and offset there. */
  nodes: Text[];
  offsets: number[];
  /** Key index of the first key char in each text node (also for nodes with none). */
  nodeStart: Map<Text, number>;
}

/** Index every visible text node under `root`, in page order. */
export function buildIndex(root: Node, isHidden: (el: Element) => boolean = () => false): PageIndex {
  const doc = root.ownerDocument ?? (root as Document);
  const hiddenCache = new Map<Element, boolean>();
  const hidden = (el: Element | null): boolean => {
    if (!el) return false;
    let h = hiddenCache.get(el);
    if (h === undefined) {
      h = SKIP.has(el.tagName) || isHidden(el) || hidden(el.parentElement);
      hiddenCache.set(el, h);
    }
    return h;
  };
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const keyParts: string[] = [];
  const nodes: Text[] = [];
  const offsets: number[] = [];
  const nodeStart = new Map<Text, number>();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n as Text;
    if (hidden(text.parentElement)) continue;
    nodeStart.set(text, nodes.length);
    const data = text.data;
    for (let i = 0; i < data.length; i++) {
      if (!isKeyChar(data[i])) continue;
      keyParts.push(lower(data[i]));
      nodes.push(text);
      offsets.push(i);
    }
  }
  return { root, key: keyParts.join(""), nodes, offsets, nodeStart };
}

/** Where a sentence sits in the index: key chars [start, end). */
export interface Span {
  start: number;
  end: number;
}

/** How far past the previous sentence (in key chars) the next may be found,
 *  per sentence not found in between. Further than that, a match is more likely
 *  a coincidence ("yes" inside "eyes") than the sentence. */
export const MAX_GAP = 3000;

/**
 * Find each sentence in the page, in reading order: each search starts where
 * the previous found sentence ended, so a repeated sentence matches the right
 * copy. A sentence that isn't there, or only much further on, gets null and
 * doesn't move the search on. The first sentence may be anywhere (menus and
 * headers come before the article).
 */
export function locateSentences(index: PageIndex, sentences: string[]): (Span | null)[] {
  let cursor = 0;
  let foundAny = false;
  let missed = 0;
  return sentences.map((s) => {
    const k = keyOf(s);
    if (!k) return null;
    const at = index.key.indexOf(k, cursor);
    if (at < 0 || (foundAny && at - cursor > MAX_GAP * (1 + missed))) {
      missed++;
      return null;
    }
    cursor = at + k.length;
    foundAny = true;
    missed = 0;
    return { start: at, end: at + k.length };
  });
}

/** A DOM Range covering a span, plus the punctuation right after it (the full stop). */
export function spanToRange(index: PageIndex, span: Span): Range {
  const doc = index.root.ownerDocument ?? (index.root as Document);
  const range = doc.createRange();
  range.setStart(index.nodes[span.start], index.offsets[span.start]);
  let last = index.nodes[span.end - 1];
  let end = index.offsets[span.end - 1] + 1;
  const isPunct = (ch: string) => /[^\s\p{L}\p{N}]/u.test(ch);
  while (end < last.data.length && isPunct(last.data[end])) end++;
  if (end === last.data.length) {
    // The full stop may sit in the next text node, e.g. after a link: "<a>slept</a>."
    const walker = doc.createTreeWalker(index.root, 4 /* NodeFilter.SHOW_TEXT */);
    walker.currentNode = last;
    const next = walker.nextNode() as Text | null;
    if (next && isPunct(next.data[0] ?? " ")) {
      last = next;
      end = 0;
      while (end < next.data.length && isPunct(next.data[end])) end++;
    }
  }
  range.setEnd(last, end);
  return range;
}

/**
 * The key position of a point in the page (e.g. where a right-click landed):
 * the first key char at or after it. Null if the point isn't in indexed text.
 */
export function keyAt(index: PageIndex, node: Node, offset: number): number | null {
  if (node.nodeType === 3 /* TEXT_NODE */) {
    const text = node as Text;
    const start = index.nodeStart.get(text);
    if (start === undefined) return null;
    let k = start;
    for (let i = 0; i < Math.min(offset, text.data.length); i++) if (isKeyChar(text.data[i])) k++;
    return k;
  }
  // A point between an element's children: use the first indexed text from there on.
  const doc = index.root.ownerDocument ?? (index.root as Document);
  const from = node.childNodes[offset] ?? null;
  if (!from) return null;
  const walker = doc.createTreeWalker(from, 4 /* NodeFilter.SHOW_TEXT */);
  const first = from.nodeType === 3 ? (from as Text) : (walker.nextNode() as Text | null);
  if (!first) return null;
  return index.nodeStart.get(first) ?? null;
}

/** Which sentence a key position falls in; null if it's in none (outside the article). */
export function sentenceAt(spans: (Span | null)[], k: number | null): number | null {
  if (k === null) return null;
  const i = spans.findIndex((s) => s !== null && s.start <= k && k < s.end);
  return i < 0 ? null : i;
}
