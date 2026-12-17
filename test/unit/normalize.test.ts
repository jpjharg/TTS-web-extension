import { describe, expect, it } from "vitest";
import { speakable } from "../../src/shared/normalize";

// before -> spoken. Add a row whenever a rule is added or a real sentence sounds wrong.
const EXAMPLES: [string, string][] = [
  // Footnotes
  ["The lamp was lit at sunset.[3]", "The lamp was lit at sunset."],
  ["It was built in 1840[12][13] by hand.", "It was built in 1840 by hand."],
  ["Seabirds returned[a] each spring.", "Seabirds returned each spring."],
  ["This is disputed.[citation needed]", "This is disputed."],
  ["See the history.[note 1] Then read on.", "See the history. Then read on."],
  ["[12]", ""],
  // URLs and emails
  ["Read it at https://www.bbc.co.uk/news/articles/x123.", "Read it at bbc.co.uk."],
  ["Docs: http://example.com/a/b?c=d#e, then install.", "Docs: example.com, then install."],
  ["Go to www.example.org for more.", "Go to example.org for more."],
  ["See example.com/page/two for details.", "See example.com for details."],
  ["Email jo.bloggs@example.com today.", "Email jo.bloggs at example.com today."],
  // Symbols
  ["Salt & pepper.", "Salt and pepper."],
  ["Prices rose 5% this year.", "Prices rose 5 percent this year."],
  ["It was 21°C outside.", "It was 21 degrees Celsius outside."],
  ["Water boils at 212 °F.", "Water boils at 212 degrees Fahrenheit."],
  ["It takes ~5 minutes.", "It takes about 5 minutes."],
  ["Remember 2 + 2 = 4.", "Remember 2 plus 2 equals 4."],
  ["Ask his/her opinion.", "Ask his or her opinion."],
  ["Bring a pen and/or pencil.", "Bring a pen and or pencil."],
  ["London → Paris.", "London to Paris."],
  // Abbreviations
  ["Birds, e.g. gulls, nest here.", "Birds, for example gulls, nest here."],
  ["The keeper, i.e. the man in charge, slept.", "The keeper, that is the man in charge, slept."],
  ["Flour, oil, coal, etc.", "Flour, oil, coal, etcetera."],
  ["Flour, oil, etc., were stored.", "Flour, oil, etcetera, were stored."],
  ["England vs. France.", "England versus France."],
  ["It weighs approx. 3 tonnes.", "It weighs approximately 3 tonnes."],
  ["Seabirds nest here.[edit]", "Seabirds nest here."],
  ["It costs ~$5.", "It costs about $5."],
  ["Birds, e.g.: gulls.", "Birds, for example: gulls."],
  ["England vs France.", "England versus France."],
  ["Lights, cf. buoys, help.", "Lights, compare buoys, help."],
  ["It turned 90° left.", "It turned 90 degrees left."],
  // Dashes
  ["He waited — then he left.", "He waited, then he left."],
  ["He waited - then he left.", "He waited, then he left."],
];

// Must NOT change.
const UNCHANGED = [
  "Read more about it in the next chapter.",
  "The U.S. and the U.K. agreed.",
  "It costs 3.5 million.",
  "The 2024–25 season was long.",
  "The speed limit is 50 km/h on the TCP/IP road.",
  "A well-known self-taught keeper.",
  "Item [A] and [B] are labels.",
  "VS Code is an editor.",
  "If a && b then stop.",
  "The score was 3 - 2 at half time.",
];

describe("speakable", () => {
  it.each(EXAMPLES)("%s", (before, after) => {
    expect(speakable(before)).toBe(after);
  });

  it.each(UNCHANGED)("leaves alone: %s", (s) => {
    expect(speakable(s)).toBe(s);
  });

  it("gives an empty string when nothing worth saying is left", () => {
    expect(speakable("[3][4]")).toBe("");
    expect(speakable("  —  ")).toBe("");
  });
});
