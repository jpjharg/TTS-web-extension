import { describe, expect, it } from "vitest";
import { cleanText, MAX_SENTENCE_CHARS, readingSentences, splitLong, splitSentences } from "../../src/shared/sentences";

describe("cleanText", () => {
  it("collapses spaces and tabs but keeps line breaks", () => {
    expect(cleanText("  a  \t b \r\n\n  c  ")).toBe("a b\n\nc");
  });
});

describe("splitSentences", () => {
  it("splits prose into sentences", () => {
    expect(splitSentences("It rained. Then it stopped! Did it? Yes.")).toEqual(["It rained.", "Then it stopped!", "Did it?", "Yes."]);
  });

  it("treats each line as separate, so headings don't merge into paragraphs", () => {
    expect(splitSentences("Winter\nThe lamp was lit.")).toEqual(["Winter", "The lamp was lit."]);
  });

  it("drops pieces with no letters or digits", () => {
    expect(splitSentences("Hello.\n · \n---\nBye.")).toEqual(["Hello.", "Bye."]);
  });

  it("is deterministic, so a resumed reading finds the same sentence at the same index", () => {
    const text = "One. Two.\nThree, four. Five?";
    expect(splitSentences(text)).toEqual(splitSentences(text));
  });

  it("splits over-long sentences into pieces no longer than the limit", () => {
    const long = Array.from({ length: 60 }, (_, i) => `clause number ${i}`).join(", ") + ".";
    const parts = splitSentences(long);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MAX_SENTENCE_CHARS);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(long);
  });
});

describe("splitLong", () => {
  it("prefers to cut after a comma", () => {
    expect(splitLong("aaaa bbbb, cccc dddd", 12)).toEqual(["aaaa bbbb,", "cccc dddd"]);
  });
  it("hard-cuts text with no spaces", () => {
    expect(splitLong("x".repeat(25), 10)).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
  });
});

describe("readingSentences", () => {
  it("reads the title first", () => {
    expect(readingSentences("My Title", "Body text.")).toEqual(["My Title", "Body text."]);
  });
  it("doesn't read the title twice when the text starts with it", () => {
    expect(readingSentences("My Title", "My Title\nBody text.")).toEqual(["My Title", "Body text."]);
  });
  it("copes with an empty title", () => {
    expect(readingSentences("", "Body text.")).toEqual(["Body text."]);
  });
});
