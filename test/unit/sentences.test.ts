import { describe, expect, it } from "vitest";
import { cleanText, MAX_SENTENCE_CHARS, readingSentences, splitLeadIn, splitLong, splitSentences } from "../../src/shared/sentences";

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

describe("splitLeadIn (short first piece)", () => {
  const long =
    "The lamp was lit every evening at sunset, whatever the weather, and in the darkest weeks that meant climbing the steps before four in the afternoon.";

  it("keeps sentences of up to 100 characters whole", () => {
    expect(splitLeadIn("A short sentence, with a comma.")).toEqual(["A short sentence, with a comma."]);
    expect(splitLeadIn("x".repeat(100))).toEqual(["x".repeat(100)]);
  });

  it("cuts at the earliest comma between 30 and 80 characters", () => {
    expect(splitLeadIn(long)).toEqual([
      "The lamp was lit every evening at sunset,",
      "whatever the weather, and in the darkest weeks that meant climbing the steps before four in the afternoon.",
    ]);
  });

  it("ignores a comma before 30 characters and uses the next one", () => {
    const s = "In winter, the keeper climbed the one hundred steps twice a day; the boat came once a fortnight when the sea allowed it to.";
    expect(splitLeadIn(s)[0]).toBe("In winter, the keeper climbed the one hundred steps twice a day;");
  });

  it("also cuts at a spaced dash or a colon", () => {
    const s = "There was only one rule on the island — nothing was wasted, and everything was written down in the log every day.";
    expect(splitLeadIn(s)[0]).toBe("There was only one rule on the island —");
  });

  it("doesn't cut a medium sentence with no break in range", () => {
    const s = "The keeper wound the clockwork by hand and polished the lens and logged the wind and the sea state every four hours.";
    expect(s.length).toBeLessThan(160);
    expect(splitLeadIn(s)).toEqual([s]);
  });

  it("cuts a very long sentence with no break at a space", () => {
    const s = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ") + ".";
    const [head, tail] = splitLeadIn(s);
    expect(head.length).toBeGreaterThanOrEqual(40);
    expect(head.length).toBeLessThanOrEqual(60);
    expect(`${head} ${tail}`).toBe(s);
  });

  it("doesn't leave a tiny tail", () => {
    const s = "x".repeat(60) + ", and then a little more text here, just enough for it." ;
    for (const piece of splitLeadIn(s)) expect(piece.length).toBeGreaterThanOrEqual(20);
  });

  it("always joins back to the sentence", () => {
    for (const s of [long, "y".repeat(200), "a, b. " + "z ".repeat(90)]) {
      expect(splitLeadIn(s).join(" ").replace(/\s+/g, " ")).toBe(s.trim().replace(/\s+/g, " "));
    }
  });
});
