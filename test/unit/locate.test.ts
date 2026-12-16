// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildIndex, keyAt, keyOf, locateSentences, MAX_GAP, sentenceAt, spanToRange } from "../../src/shared/locate";

function page(html: string): Document {
  const doc = document.implementation.createHTMLDocument("t");
  doc.body.innerHTML = html;
  return doc;
}

describe("keyOf", () => {
  it("keeps only letters and digits, lowercased", () => {
    expect(keyOf("It's 3 o’clock — “Go!”")).toBe("its3oclockgo");
  });
});

describe("locateSentences", () => {
  it("finds sentences spread across elements and odd whitespace", () => {
    const doc = page("<h1>The   Keeper</h1><p>He <b>lit</b> the\n   lamp. Then he <a href=#>slept</a>.</p>");
    const idx = buildIndex(doc.body);
    const spans = locateSentences(idx, ["The Keeper", "He lit the lamp.", "Then he slept."]);
    expect(spans.every(Boolean)).toBe(true);
    expect(spanToRange(idx, spans[1]!).toString()).toBe("He lit the\n   lamp.");
    expect(spanToRange(idx, spans[2]!).toString()).toBe("Then he slept.");
  });

  it("matches a repeated sentence to the right copy, in order", () => {
    const doc = page("<p>Yes.</p><p>One.</p><p>Yes.</p><p>Two.</p>");
    const idx = buildIndex(doc.body);
    const spans = locateSentences(idx, ["One.", "Yes.", "Two."]);
    expect(spans[1]!.start).toBeGreaterThan(spans[0]!.start); // the second "Yes", not the first
  });

  it("gives null for a sentence not on the page, and still finds later ones", () => {
    const doc = page("<p>First here. Third here.</p>");
    const spans = locateSentences(buildIndex(doc.body), ["First here.", "Missing one.", "Third here."]);
    expect(spans[0]).not.toBeNull();
    expect(spans[1]).toBeNull();
    expect(spans[2]).not.toBeNull();
  });

  it("doesn't jump far ahead to a chance match (and so lose the sentences in between)", () => {
    // "Yes." isn't on the page as a sentence, but "yes" is inside "eyes" much further on.
    const filler = "<p>" + "Lorem ipsum dolor sit amet. ".repeat(Math.ceil((MAX_GAP * 2) / 22)) + "</p>";
    const doc = page(`<p>One here.</p>${filler}<p>Two here.</p><p>Her eyes were blue.</p>`);
    const spans = locateSentences(buildIndex(doc.body), ["One here.", "Yes.", "Lorem ipsum dolor sit amet."]);
    expect(spans[0]).not.toBeNull();
    expect(spans[1]).toBeNull(); // not matched inside "eyes", far away
    expect(spans[2]).not.toBeNull(); // so the next sentence is still found, right after
    expect(spans[2]!.start).toBeLessThan(spans[0]!.end + 50);
  });

  it("skips scripts, styles and hidden elements", () => {
    const doc = page('<p>Shown.</p><script>var Hidden = 1;</script><p class="h">Hidden.</p><p>After.</p>');
    const idx = buildIndex(doc.body, (el) => el.classList.contains("h"));
    expect(idx.key).toBe("shownafter");
  });
});

describe("keyAt and sentenceAt (where a right-click landed)", () => {
  const doc = page('<article><p>Alpha one. Beta two.</p></article><aside><p>Sidebar text.</p></aside>');
  const idx = buildIndex(doc.body);
  const spans = locateSentences(idx, ["Alpha one.", "Beta two."]);
  const text = doc.querySelector("article p")!.firstChild!;

  it("maps a position to the sentence it's in", () => {
    expect(sentenceAt(spans, keyAt(idx, text, 2))).toBe(0); // inside "Alpha"
    expect(sentenceAt(spans, keyAt(idx, text, 13))).toBe(1); // inside "Beta"
  });

  it("counts the space between two sentences as the next one", () => {
    expect(sentenceAt(spans, keyAt(idx, text, 10))).toBe(1); // the space after "one."
  });

  it("gives null outside the sentences (e.g. a sidebar)", () => {
    const aside = doc.querySelector("aside p")!.firstChild!;
    expect(sentenceAt(spans, keyAt(idx, aside, 3))).toBeNull();
  });

  it("handles a point between an element's children", () => {
    const p = doc.querySelector("article p")!;
    expect(sentenceAt(spans, keyAt(idx, p, 0))).toBe(0);
  });
});
