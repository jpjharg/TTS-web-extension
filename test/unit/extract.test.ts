// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extractText } from "../../src/shared/extract";
import { splitSentences } from "../../src/shared/sentences";

function load(name: string): Document {
  const html = readFileSync(resolve("test/fixtures", name), "utf8");
  return new DOMParser().parseFromString(html, "text/html");
}

describe("extractText", () => {
  it("uses Readability on an article and keeps only the article", () => {
    const result = extractText(load("article.html"));
    expect(result.source).toBe("readability");
    expect(result.text).toContain("The lamp was lit every evening at sunset");
    expect(result.text).toContain("the cycle began again");
    for (const junk of ["Subscribe", "Ten rocky islands", "Cookie settings"]) {
      expect(result.text).not.toContain(junk);
    }
  });

  it("puts headings on their own line so they become separate sentences", () => {
    const sentences = splitSentences(extractText(load("article.html")).text);
    expect(sentences).toContain("Spring");
  });

  it("falls back to the visible text when there's no article", () => {
    const result = extractText(load("no-article.html"));
    expect(result.source).toBe("visible-text");
    expect(result.title).toBe("Dashboard");
    expect(result.text).toContain("Inbox (3)");
    expect(result.text).not.toContain("not text"); // script contents aren't text
  });

  it("doesn't modify the live page", () => {
    const doc = load("article.html");
    const before = doc.documentElement.outerHTML;
    extractText(doc);
    expect(doc.documentElement.outerHTML).toBe(before);
  });
});
