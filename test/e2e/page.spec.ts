// End-to-end tests of Phase 3b (SPEC.md): the highlight on the page, following
// the reading as it scrolls, and the right-click "Read from here".
// See fixtures.ts for the setup.

import type { Page, Worker } from "@playwright/test";
import { readingSentences } from "../../src/shared/sentences";
import { events, expect, highlighted, menuClick, openPage, openPanel, reading, recorderReady, shortcut, tabIdOf, test } from "./fixtures";

/** The sentence the reading is on now, as the player split it. */
async function currentSentence(sw: Worker): Promise<string | undefined> {
  const r = await reading(sw);
  if (!r) return undefined;
  return readingSentences(r.title, r.text)[r.index]?.replace(/\s+/g, " ");
}

/** Is the highlighted text on screen? */
const highlightInView = (page: Page) =>
  page.evaluate(() => {
    const h = CSS.highlights.get("read-aloud");
    if (!h) return false;
    const r = ([...h][0] as Range).getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight;
  });

const following = async (sw: Worker) => (await reading(sw))?.following !== false;

test("highlights the sentence being read, moves with it, keeps it while paused, removes it when the reading moves on", async ({ context, sw }) => {
  const a = await openPage(context);
  await shortcut(sw, a.url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");

  // Highlight and sentence agree, more than once as the reading moves on.
  const seen = new Set<string>();
  await expect
    .poll(
      async () => {
        const [h, s] = [await highlighted(a.page), await currentSentence(sw)];
        if (h && h === s) seen.add(h);
        return seen.size;
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(3);

  await shortcut(sw, a.url); // pause
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  await a.page.waitForTimeout(500);
  expect(await highlighted(a.page)).toBe(await currentSentence(sw));

  const b = await openPage(context, "no-article.html");
  await shortcut(sw, b.url); // reading moves to another tab
  await expect.poll(() => highlighted(a.page)).toBeNull();
});

test("the highlight goes when the reading ends", async ({ context, sw }) => {
  const { page, url } = await openPage(context, "no-article.html"); // a few short sentences
  await shortcut(sw, url);
  await expect.poll(() => highlighted(page), { timeout: 20_000 }).not.toBeNull();
  await expect.poll(() => reading(sw), { timeout: 15_000 }).toBeUndefined(); // ended
  await expect.poll(() => highlighted(page)).toBeNull();
});

test("follows the reading down a long page; your scrolling stops it; scrolling back or 'Back to reading' resume it", async ({ context, sw }) => {
  const { page, url } = await openPage(context, "long-article.html");
  await page.setViewportSize({ width: 900, height: 600 });
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(6);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(1000); // it scrolled to follow
  expect(await highlightInView(page)).toBe(true);
  await shortcut(sw, url); // pause, so the sentence stays put
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");

  // You scroll away with the wheel: following stops, the panel offers "Back to reading".
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, -20_000);
  await expect.poll(() => following(sw)).toBe(false);
  await expect.poll(() => highlightInView(page)).toBe(false);
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await expect(panel.locator("#back-to-reading")).toBeVisible();
  await panel.locator("#back-to-reading").click();
  await expect.poll(() => following(sw)).toBe(true);
  await expect(panel.locator("#back-to-reading")).toBeHidden();
  await expect.poll(() => highlightInView(page)).toBe(true);

  // Scroll away again, then back to the sentence yourself: following resumes.
  await page.bringToFront();
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, -20_000);
  await expect.poll(() => following(sw)).toBe(false);
  await page.evaluate(() => {
    const r = ([...CSS.highlights.get("read-aloud")!][0] as Range).getBoundingClientRect();
    scrollBy(0, r.top - 200);
  });
  await expect.poll(() => following(sw)).toBe(true);
});

test("'Read from here' on a new page starts at the sentence right-clicked", async ({ context, sw }) => {
  await recorderReady(sw);
  const { page, url } = await openPage(context, "long-article.html");
  await page.click("#target", { button: "right" });
  await menuClick(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  const target = (await page.locator("#target").textContent())!.replace(/\s+/g, " ").trim();
  const r = (await reading(sw))!;
  const at = readingSentences(r.title, r.text).indexOf(target);
  expect(at).toBeGreaterThan(5); // well into the page, not the top
  const first = (await events(sw)).find((e) => e.status === "playing")!;
  expect(first.index).toBe(at); // the first sentence played is the one right-clicked
});

test("'Read from here' on the page being read jumps within it, paused or playing", async ({ context, sw }) => {
  await recorderReady(sw);
  const { page, url } = await openPage(context, "long-article.html");
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  const readingId = (await reading(sw))!.readingId;
  await shortcut(sw, url); // pause
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");

  const sentences = async () => {
    const r = (await reading(sw))!;
    return readingSentences(r.title, r.text);
  };
  const target = (await page.locator("#target").textContent())!.replace(/\s+/g, " ").trim();
  await page.click("#target", { button: "right" });
  await menuClick(sw, url);
  await expect.poll(async () => (await reading(sw))?.index).toBe((await sentences()).indexOf(target));
  await page.waitForTimeout(500);
  expect((await reading(sw))!.status).toBe("paused"); // stays paused
  expect((await reading(sw))!.readingId).toBe(readingId); // same reading, not a fresh one
  await expect.poll(() => highlighted(page)).toBe(target);

  await shortcut(sw, url); // resume
  await expect.poll(async () => (await reading(sw))?.status).toBe("playing");
  const target2 = (await page.locator("#target2").textContent())!.replace(/\s+/g, " ").trim();
  await page.click("#target2", { button: "right" });
  await menuClick(sw, url);
  const at2 = (await sentences()).indexOf(target2);
  await expect.poll(async () => (await reading(sw))!.index).toBeGreaterThanOrEqual(at2);
  expect((await reading(sw))!.index).toBeLessThanOrEqual(at2 + 2); // jumped there and plays on
  expect((await reading(sw))!.status).toBe("playing");
});

test("'Read from here' outside the article starts nothing, says why, and leaves the current reading alone", async ({ context, sw }) => {
  await recorderReady(sw);
  const a = await openPage(context);
  await shortcut(sw, a.url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  const before = (await reading(sw))!;

  const { page, url } = await openPage(context, "long-article.html");
  await page.click("#outside", { button: "right" });
  await menuClick(sw, url);
  await expect
    .poll(() => page.evaluate(() => document.getElementById("read-aloud-note")?.shadowRoot?.textContent ?? ""))
    .toContain("isn't in the article");
  const after = (await reading(sw))!;
  expect(after.readingId).toBe(before.readingId);
  expect(after.tabId).toBe(before.tabId);
  await expect.poll(() => page.evaluate(() => !!document.getElementById("read-aloud-note")), { timeout: 5_000 }).toBe(false); // gone after ~3 s
});
