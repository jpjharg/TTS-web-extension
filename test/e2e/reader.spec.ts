// End-to-end tests of Phase 2's behaviour (docs/specs/phase-2.md), now driven
// by the keyboard shortcut, which does what the toolbar click did in Phase 2.
// See fixtures.ts for the setup.

import { badge, events, expect, origin, playerOpen, reading, shortcut, statuses, test } from "./fixtures";

test("reads an article, pauses, resumes and stops on navigation", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);

  // Press 1: start. The fake model "downloads" (badge shows %), loads, then
  // plays with the sentence index advancing.
  await shortcut(sw, url);
  await expect.poll(() => badge(sw)).toMatch(/^\d+%$/);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  const order = await statuses(sw);
  expect(order.indexOf("downloading")).toBeLessThan(order.indexOf("loading", order.lastIndexOf("downloading")));
  expect(order.lastIndexOf("loading")).toBeLessThan(order.indexOf("playing"));
  expect((await reading(sw))?.title).toContain("Lighthouse Keeper");
  expect(await badge(sw)).toBe("");

  // Press 2: pause. The index stops moving and the badge says II.
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  expect(await badge(sw)).toBe("II");
  const pausedAt = (await reading(sw))!.index;
  await page.waitForTimeout(1_200); // longer than several 0.3 s sentences
  expect((await reading(sw))!.index).toBe(pausedAt);

  // Press 3: resume from the same sentence.
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.status).toBe("playing");
  await expect.poll(async () => (await reading(sw))!.index, { timeout: 10_000 }).toBeGreaterThan(pausedAt);
  const after = await events(sw);
  const sinceResume = after.slice(after.map((e) => e.status).lastIndexOf("paused") + 1);
  expect(sinceResume.map((e) => e.status)).not.toContain("loading"); // no restart
  expect(sinceResume[0]).toMatchObject({ status: "playing", index: pausedAt }); // same sentence

  // The tab navigates away: the reading stops and is forgotten.
  await page.goto(`${origin}/no-article.html`);
  await expect.poll(() => reading(sw)).toBeUndefined();
  expect(await badge(sw)).toBe("");
});

test("reads to the end, after which a click starts again from the top", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);

  await shortcut(sw, url);
  await expect.poll(() => statuses(sw), { timeout: 30_000 }).toContain("ended");
  expect(await reading(sw)).toBeUndefined();

  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  expect((await reading(sw))!.index).toBeLessThan(3);
});

test("a click on another tab stops the first reading and starts the new one", async ({ context, sw }) => {
  const first = await context.newPage();
  const firstUrl = `${origin}/article.html`;
  await first.goto(firstUrl);
  await shortcut(sw, firstUrl);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  const firstTab = (await reading(sw))!.tabId;

  const second = await context.newPage();
  const secondUrl = `${origin}/no-article.html`;
  await second.goto(secondUrl);
  await shortcut(sw, secondUrl);
  await expect.poll(async () => (await reading(sw))?.tabId).not.toBe(firstTab);
  // The fallback text ("Home Settings New item Inbox (3)") is read to the end.
  await expect.poll(() => statuses(sw), { timeout: 20_000 }).toContain("ended");
});

test("closing the tab being read stops the reading", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");

  await page.close();
  await expect.poll(() => reading(sw)).toBeUndefined();
});

test("after a long pause the player closes itself; resuming restarts the interrupted sentence", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);

  await shortcut(sw, url); // pause
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  const pausedAt = (await reading(sw))!.index;

  // The test build's idle limit is 3 s (5 minutes in the real build).
  await expect.poll(() => playerOpen(sw), { timeout: 10_000 }).toBe(false);

  await shortcut(sw, url); // resume: reopens the player at the saved sentence
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  const index = (await reading(sw))!.index;
  expect(index).toBeGreaterThanOrEqual(pausedAt);
  expect(index).toBeLessThanOrEqual(pausedAt + 1); // not back at the top
});

test("a pause during the model download holds, and resume then plays from the top", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);
  await shortcut(sw, url);
  await expect.poll(() => badge(sw)).toMatch(/^\d+%$/); // still downloading

  await shortcut(sw, url); // pause mid-download
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  expect(await badge(sw)).toBe("II");

  // The fake download finishes after 1.5 s, and the idle limit is 3 s: stay
  // paused for longer than both. Nothing may play, and the player must stay open.
  await page.waitForTimeout(4_000);
  expect((await reading(sw))!.status).toBe("paused");
  expect(await statuses(sw)).not.toContain("playing");
  expect(await badge(sw)).toBe("II");

  await shortcut(sw, url); // resume
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 10_000 }).toBe("playing");
  expect((await reading(sw))!.index).toBeLessThanOrEqual(1);
});

test("reloading the tab being read stops the reading", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");

  await page.reload();
  await expect.poll(() => reading(sw)).toBeUndefined();
  expect(await badge(sw)).toBe("");
});

test("a page the extension can't read shows the error badge", async ({ context, sw }) => {
  const page = await context.newPage();
  await page.goto("chrome://version/");
  await shortcut(sw, "chrome://version/");
  await expect.poll(() => badge(sw)).toBe("!");
  expect(await reading(sw)).toBeUndefined();
});
