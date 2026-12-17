// End-to-end test of Phase 4 (SPEC.md): a sentence with nothing left to say
// after fixing (a stray footnote "[12]") is passed over without stalling.
// See fixtures.ts for the setup.

import { readingSentences } from "../../src/shared/sentences";
import { events, expect, highlighted, openPage, openPanel, reading, shortcut, statuses, tabIdOf, test } from "./fixtures";

test("a footnote-only line is skipped and the reading carries on to the end", async ({ context, sw }) => {
  const { url } = await openPage(context, "footnotes.html");
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  const r = (await reading(sw))!;
  const sentences = readingSentences(r.title, r.text);
  const footnote = sentences.indexOf("[12]");
  expect(footnote).toBeGreaterThan(0); // it is in the reading's sentence list...

  await expect.poll(() => reading(sw), { timeout: 20_000 }).toBeUndefined();
  expect(await statuses(sw)).toContain("ended");
  const played = (await events(sw)).filter((e) => e.status === "playing").map((e) => e.index);
  expect(played).not.toContain(footnote); // ...but never played
  expect(played).toContain(footnote + 1); // and the next sentence was
});

test("previous goes back over a footnote-only line instead of getting stuck", async ({ context, sw }) => {
  const { url } = await openPage(context, "footnotes.html");
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  await panel.locator("#play").click(); // pause
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  const r = (await reading(sw))!;
  const footnote = readingSentences(r.title, r.text).indexOf("[12]");

  // Move to the sentence just after the footnote (next passes over it).
  for (let i = 0; i < 10 && (await reading(sw))!.index < footnote + 1; i++) {
    await panel.locator("#next").click();
    await panel.waitForTimeout(200);
  }
  await expect.poll(async () => (await reading(sw))?.index).toBe(footnote + 1);
  await panel.locator("#prev").click();
  await expect.poll(async () => (await reading(sw))?.index).toBe(footnote - 1);
  expect((await reading(sw))!.status).toBe("paused");
});

test("on a page without an article, skipping a code block doesn't cut the same words from a sentence", async ({ context, sw }) => {
  const { url } = await openPage(context, "fallback-skip.html");
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.text ?? "", { timeout: 20_000 }).toContain("Run npm install first.");
  const lines = (await reading(sw))!.text.split("\n").map((l) => l.trim());
  expect(lines).toContain("Then open the app."); // not cut by the hidden caption
  expect(lines).not.toContain("npm install"); // the code block itself is gone
});

test("sentences after a big skipped table are still highlighted", async ({ context, sw }) => {
  const { page, url } = await openPage(context, "big-table.html");
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  await panel.locator("#play").click(); // pause, then step to the sentence after the table
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  const r = (await reading(sw))!;
  const after = "After the table, the ledger ends with a short note from the chief engineer."; // the first one after it
  const target = readingSentences(r.title, r.text).indexOf(after);
  expect(target).toBeGreaterThan(0);
  for (let i = 0; i < 15 && (await reading(sw))!.index < target; i++) {
    await panel.locator("#next").click();
    await panel.waitForTimeout(150);
  }
  await expect.poll(async () => (await reading(sw))?.index).toBe(target);
  await expect.poll(() => highlighted(page)).toBe(after);
});
