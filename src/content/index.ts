// Content script. The service worker injects it into a tab when it reads that
// tab (chrome.scripting.executeScript); it runs inside the page, and lives as
// long as the page does. It answers the service worker's messages:
//   extract            -> the page's readable text (and keeps its sentences)
//   page-highlight     -> highlight a sentence and keep it in view (following)
//   page-follow        -> follow again and scroll to the sentence
//   page-locate-click  -> which sentence the last right-click landed on
//   page-note          -> show a short note on the page
// and sends page-following when you scroll away from the reading, or back.

import type { ExtractMessage, ExtractResult, LocateResult, PageFollowingMessage, PageMessage } from "../shared/messages";
import { extractText, isSkipped } from "../shared/extract";
import { buildIndex, keyAt, keyOf, locateSentences, sentenceAt, spanToRange, type PageIndex, type Span } from "../shared/locate";
import { readingSentences } from "../shared/sentences";
import { installRecorder, lastClick } from "./recorder";

const HIGHLIGHT = "read-aloud";
const w = window as Window & { __readAloudLoaded?: boolean };

// --- The page's sentences and where they are --------------------------------------

let sentences: string[] = [];
let located: { index: PageIndex; spans: (Span | null)[] } | null = null;

let lastBuild = 0;

/** Find the sentences on the page (once, or again when `rebuild` and not in the last 2 s). */
function locate(rebuild = false): NonNullable<typeof located> {
  if (!located || (rebuild && performance.now() - lastBuild > 2000)) {
    lastBuild = performance.now();
    const t0 = performance.now();
    // Leave out what the reading leaves out (captions, code, data tables), so
    // sentences after a big table are still found in order.
    const bodyLength = (document.body.textContent ?? "").length;
    const hidden = (el: Element) => (typeof el.checkVisibility === "function" && !el.checkVisibility()) || isSkipped(el, bodyLength);
    const index = buildIndex(document.body, hidden);
    const spans = locateSentences(index, sentences);
    const found = spans.filter(Boolean).length;
    console.log(`[content] found ${found} of ${sentences.length} sentences on the page in ${Math.round(performance.now() - t0)} ms`);
    located = { index, spans };
  }
  return located;
}

/** Where sentence i is now, checked against the sentence itself: if the page
 *  changed under it (text replaced, nodes removed), find everything again. */
function rangeOf(i: number): Range | null {
  if (i < 0 || i >= sentences.length) return null;
  const want = keyOf(sentences[i]);
  const tryRange = (): Range | null => {
    const { index, spans } = located!;
    const span = spans[i];
    if (!span) return null;
    try {
      const range = spanToRange(index, span);
      return keyOf(range.toString()) === want ? range : null;
    } catch {
      return null; // offsets no longer fit the text
    }
  };
  locate();
  const range = tryRange();
  if (range || !located!.spans[i]) return range; // fine, or never found: nothing to redo
  locate(true);
  return tryRange();
}

// --- Highlight ----------------------------------------------------------------------

let current: number | null = null;

function addStyle(): void {
  if (document.getElementById("read-aloud-style")) return;
  const style = document.createElement("style");
  style.id = "read-aloud-style";
  style.textContent = `::highlight(${HIGHLIGHT}) { background-color: rgba(255, 213, 79, 0.55); color: inherit; }`;
  (document.head ?? document.documentElement).append(style);
}

function highlight(i: number | null): void {
  current = i;
  if (!("highlights" in CSS)) return; // very old Chrome: no highlight, reading carries on
  const range = i === null ? null : rangeOf(i);
  if (!range) {
    CSS.highlights.delete(HIGHLIGHT);
    return;
  }
  addStyle();
  CSS.highlights.set(HIGHLIGHT, new Highlight(range));
  if (following) scrollToSentence(range);
  else if (inView(range) && leftView) setFollowing(true); // the reading caught up with where you are
  else if (!inView(range)) leftView = true;
}

// --- Following (scrolling) ----------------------------------------------------------

let following = true;
/** While following is off: has the sentence been out of view since? Coming
 *  back into view only turns following on after it had left. */
let leftView = false;

function inView(range: Range): boolean {
  const r = range.getBoundingClientRect();
  return r.bottom > 0 && r.top < innerHeight;
}

function fullyInView(range: Range): boolean {
  const r = range.getBoundingClientRect();
  return r.top >= 0 && r.bottom <= innerHeight;
}

function scrollsVertically(el: Element): boolean {
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  return /(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY);
}

/** Centre the sentence: in each scrolling box that holds it (innermost first), then in the window. */
function scrollToSentence(range: Range, force = false): void {
  if (!force && fullyInView(range)) return;
  intentUntil = 0; // your earlier wheel/key was before this; the scrolling that follows is ours
  const behavior: ScrollBehavior = __TEST__ ? "instant" : "smooth"; // tests check positions straight away
  const r = range.getBoundingClientRect();
  let centre = r.top + r.height / 2; // where the sentence's middle will end up, in window coordinates
  for (let el = range.startContainer.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (!scrollsVertically(el)) continue;
    const box = el.getBoundingClientRect();
    const boxCentre = box.top + el.clientHeight / 2;
    el.scrollBy({ top: centre - boxCentre, behavior });
    centre = boxCentre;
  }
  window.scrollBy({ top: centre - innerHeight / 2, behavior });
}

function setFollowing(on: boolean): void {
  if (following === on) return;
  following = on;
  leftView = false;
  console.log(`[content] following the reading: ${on ? "on" : "off (you scrolled)"}`);
  const msg: PageFollowingMessage = { target: "background", type: "page-following", following: on };
  chrome.runtime.sendMessage(msg).catch(() => {});
}

/*
 * "You scrolled" = a scroll that follows one of your actions (the wheel,
 * touch, a scroll key, or holding the mouse down, e.g. on a scrollbar) and
 * moves something that holds the sentence. The page following the reading
 * never comes with such an action, and a sideways scroll of a code box or a
 * zoom doesn't move the sentence's box, so neither counts.
 */
let intentUntil = 0;
let pointerHeld = false;
const noteIntent = () => (intentUntil = performance.now() + 600);
const yourScroll = () => pointerHeld || performance.now() < intentUntil;

function onWheel(e: WheelEvent): void {
  if (!e.ctrlKey && e.deltaY !== 0) noteIntent(); // Ctrl+wheel zooms; sideways-only scrolls don't move the sentence
}

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

function onKey(e: KeyboardEvent): void {
  const t = e.target as HTMLElement | null;
  if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? "")) return; // typing, not scrolling
  if (SCROLL_KEYS.has(e.key)) noteIntent();
}

/** Any scroll. Yours, of a box holding the sentence: following off. While it's
 *  off, notice the sentence leaving and coming back into view. */
function onScroll(e: Event): void {
  if (current === null) return;
  const range = rangeOf(current);
  if (!range) return;
  if (following) {
    const box = e.target;
    const holdsSentence = box === document || (box instanceof Node && box.contains(range.startContainer));
    if (yourScroll() && holdsSentence) {
      setFollowing(false);
      leftView = !inView(range);
    }
    return;
  }
  if (!inView(range)) leftView = true;
  else if (leftView) setFollowing(true); // you scrolled back to it
}

// --- Note on the page ---------------------------------------------------------------

function showNote(text: string): void {
  document.getElementById("read-aloud-note")?.remove();
  const host = document.createElement("div");
  host.id = "read-aloud-note";
  // A shadow root keeps the page's CSS off the note, and the note's CSS off the page.
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    div { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); z-index: 2147483647;
          max-width: 90vw; padding: 10px 16px; border-radius: 8px; background: #222; color: #fff;
          font: 14px/1.4 system-ui, sans-serif; box-shadow: 0 4px 16px rgba(0,0,0,.3); }
  </style><div role="status"></div>`;
  root.querySelector("div")!.textContent = text;
  document.documentElement.append(host);
  setTimeout(() => host.remove(), 3000);
}

// --- Messages -----------------------------------------------------------------------

/** A right-click older than this is from some earlier time, not this menu. */
const CLICK_MAX_AGE_MS = 60_000;

function locateClick(): LocateResult {
  const click = lastClick();
  if (!click || Date.now() - click.at > CLICK_MAX_AGE_MS) return { index: null, reason: "no-click" };
  if (!click.node?.isConnected) return { index: null, reason: "outside" }; // no text under the click
  const { index, spans } = locate();
  const i = sentenceAt(spans, keyAt(index, click.node, click.offset));
  return i === null ? { index: null, reason: "outside" } : { index: i };
}

installRecorder();

// Injected again on every new reading of the same page: listen only once.
if (!w.__readAloudLoaded) {
  w.__readAloudLoaded = true;
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("wheel", onWheel, { capture: true, passive: true });
  window.addEventListener("touchmove", noteIntent, { capture: true, passive: true });
  window.addEventListener("keydown", onKey, { capture: true, passive: true });
  window.addEventListener("pointerdown", () => (pointerHeld = true), { capture: true, passive: true });
  window.addEventListener("pointerup", () => ((pointerHeld = false), noteIntent()), { capture: true, passive: true });
  // Leaving the page (it may be kept for the Back button): take the highlight
  // with us, as the "remove" message can't reach a page in that cache.
  window.addEventListener("pagehide", () => highlight(null));
  chrome.runtime.onMessage.addListener((msg: ExtractMessage | PageMessage, _sender, sendResponse) => {
    switch (msg?.type) {
      case "extract": {
        const result: ExtractResult = extractText(document);
        console.log(`[content] extracted ${result.text.length} chars via ${result.source}: "${result.title}"`);
        // The same split as the player's, so sentence numbers agree.
        sentences = readingSentences(result.title, result.text);
        located = null;
        sendResponse(result);
        return;
      }
      case "page-highlight":
        highlight(msg.index);
        sendResponse({});
        return;
      case "page-follow": {
        setFollowing(true);
        const range = current === null ? null : rangeOf(current);
        if (range) scrollToSentence(range, true);
        sendResponse({});
        return;
      }
      case "page-locate-click":
        sendResponse(locateClick());
        return;
      case "page-note":
        showNote(msg.text);
        sendResponse({});
        return;
    }
  });
}
