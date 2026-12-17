// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { dropClutter, extractText } from "../../src/shared/extract";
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

describe("skipping (Phase 4)", () => {
  const text = extractText(load("clutter.html")).text;

  it("keeps the article", () => {
    expect(text).toContain("The breakwater took eleven years to build");
    expect(text).toContain("the breakwater sheltered the whole fishing fleet");
    expect(text).toContain("Read more about the fleet in the next chapter"); // a real sentence that contains "read more"
  });

  it.each([
    ["an image caption", "The steam crane at work"],
    ["a code block", "ledger.csv"],
    ["a table", "1872"],
    ["'Advertisement'", "Advertisement"],
    ["a credit line", "Harbour Trust"],
    ["'4 min read'", "4 min read"],
    ["'Listen to this article'", "Listen to this article"],
    ["'Share this article'", "Share this article"],
  ])("drops %s", (_what, junk) => {
    expect(text).not.toContain(junk);
  });
});

describe("dropClutter", () => {
  it("drops lines that are only clutter, and keeps sentences that mention it", () => {
    const kept = "Subscribe to the idea that the sea always wins.";
    expect(dropClutter(["Subscribe", "SHARE ON TWITTER", "12 min read", "Photo by Jo Bloggs", kept].join("\n"))).toBe(kept);
  });

  it("keeps real lines that start like a credit", () => {
    const lines = ["Credit: what lenders look at", "Photo: the crowd cheered as the team won."];
    expect(dropClutter(lines.join("\n"))).toBe(lines.join("\n"));
  });
});

describe("skipping doesn't remove the page itself", () => {
  const page = (body: string) => new DOMParser().parseFromString(`<html><head><title>T</title></head><body>${body}</body></html>`, "text/html");
  const essay = "How to start a boatyard. ".repeat(40);

  it("reads a page laid out in a table (old-style sites)", () => {
    const doc = page(`<table><tr><td><img src=x></td><td><font>${essay}<br><br>${essay}</font></td></tr></table>`);
    expect(extractText(doc).text).toContain("How to start a boatyard.");
  });

  it("reads a plain text file (Chrome shows it inside a <pre>)", () => {
    expect(extractText(page(`<pre>${essay}</pre>`)).text).toContain("How to start a boatyard.");
  });

  it("still skips a small data table on such a page", () => {
    const doc = page(`<div>${essay}</div><table><tr><td>Year</td><td>Boats</td></tr><tr><td>1871</td><td>42</td></tr></table>`);
    expect(extractText(doc).text).not.toContain("1871");
  });
});
