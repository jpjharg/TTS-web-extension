// End-to-end tests of the side panel (SPEC.md, Phase 3a). The panel page is
// opened in a normal tab and told which tab it's "beside" (test build only).
// See fixtures.ts for the setup.

import type { Page } from "@playwright/test";
import { badge, events, expect, menuClick, openPage, openPanel, playerOpen, reading, recorderReady, shortcut, statuses, tabIdOf, test } from "./fixtures";

const status = (panel: Page) => panel.locator("#status");

/** Sets the speed slider the way a user releasing it would. */
async function setSpeed(panel: Page, value: number): Promise<void> {
  await panel.locator("#speed").evaluate((el, v) => {
    (el as HTMLInputElement).value = String(v);
    el.dispatchEvent(new Event("input"));
    el.dispatchEvent(new Event("change"));
  }, value);
}

test("shows 'Nothing playing', then the title, progress and status of a reading", async ({ context, sw }) => {
  const { url } = await openPage(context);
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await expect(panel.locator("#title")).toHaveText("Nothing playing");
  await expect(panel.locator("#play")).toHaveText("Play");

  await panel.locator("#play").click();
  await expect(panel.locator("#title")).toContainText("Lighthouse Keeper");
  await expect(status(panel)).toHaveText(/^Reading · Sentence \d+ of \d+$/, { timeout: 20_000 });
  await expect(panel.locator("#play")).toHaveText("Pause");
});

test("play/pause in the panel pauses and resumes the reading", async ({ context, sw }) => {
  const { url } = await openPage(context);
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");

  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  await expect(status(panel)).toHaveText(/^Paused · Sentence \d+ of \d+$/);
  await expect(panel.locator("#play")).toHaveText("Resume");

  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.status).toBe("playing");
});

test("previous/next move one sentence, while paused and while playing", async ({ context, sw }) => {
  const { url } = await openPage(context);
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);

  // Paused: moves, stays paused, and resuming plays the sentence moved to.
  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  const at = (await reading(sw))!.index;
  await panel.locator("#next").click();
  await expect.poll(async () => (await reading(sw))?.index).toBe(at + 1);
  await panel.locator("#prev").click();
  await panel.locator("#prev").click();
  await expect.poll(async () => (await reading(sw))?.index).toBe(at - 1);
  await panel.waitForTimeout(800);
  expect((await reading(sw))!.status).toBe("paused");
  expect((await reading(sw))!.index).toBe(at - 1);

  const before = (await events(sw)).length;
  await panel.locator("#play").click();
  await expect.poll(async () => (await events(sw)).slice(before).find((e) => e.status === "playing")?.index).toBe(at - 1);

  // Playing: next jumps ahead straight away.
  const now = (await reading(sw))!.index;
  await panel.locator("#next").click();
  await expect.poll(async () => (await reading(sw))!.index).toBeGreaterThanOrEqual(now + 1);
  expect((await reading(sw))!.status).toBe("playing");
});

test("next on the last sentence ends the reading; previous on the first restarts it", async ({ context, sw }) => {
  const { url } = await openPage(context, "no-article.html"); // a few short "sentences"
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  await panel.locator("#play").click(); // pause on the first sentence
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");

  await panel.locator("#prev").click();
  await expect.poll(async () => (await reading(sw))?.index).toBe(0);

  const total = (await reading(sw))!.total;
  for (let i = 0; i < total; i++) await panel.locator("#next").click();
  await expect.poll(() => reading(sw), { timeout: 10_000 }).toBeUndefined();
  expect(await statuses(sw)).toContain("ended");
  await expect(panel.locator("#title")).toHaveText("Nothing playing");
});

test("'Read this tab' appears only beside a different tab, and switches the reading", async ({ context, sw }) => {
  const a = await openPage(context, "article.html");
  const b = await openPage(context, "no-article.html");
  await shortcut(sw, a.url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");

  const besideA = await openPanel(context, sw, await tabIdOf(sw, a.url));
  await expect(besideA.locator("#title")).toContainText("Lighthouse Keeper");
  await expect(besideA.locator("#read-this-tab")).toBeHidden();

  const besideB = await openPanel(context, sw, await tabIdOf(sw, b.url));
  await expect(besideB.locator("#read-this-tab")).toBeVisible();
  // Play/pause still controls the reading on tab A.
  await besideB.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  expect((await reading(sw))!.tabId).toBe(await tabIdOf(sw, a.url));

  await besideB.locator("#read-this-tab").click();
  await expect.poll(async () => (await reading(sw))?.tabId).toBe(await tabIdOf(sw, b.url));
  await expect(besideB.locator("#read-this-tab")).toBeHidden();
});

test("voice and speed changes reach the player from the next sentence", async ({ context, sw }) => {
  const { url } = await openPage(context);
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await panel.locator("#play").click();
  await expect.poll(async () => (await events(sw)).find((e) => e.status === "playing"), { timeout: 20_000 }).toMatchObject({
    voice: "af_heart",
    speed: 1,
  });

  const before = (await events(sw)).length;
  await panel.locator("#voice").selectOption("bf_emma");
  await setSpeed(panel, 1.5);
  await expect
    .poll(async () => (await events(sw)).slice(before).some((e) => e.status === "playing" && e.voice === "bf_emma" && e.speed === 1.5), { timeout: 10_000 })
    .toBe(true);
});

test("voice and speed are remembered when the panel is reopened", async ({ context, sw }) => {
  const { url } = await openPage(context);
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await panel.locator("#voice").selectOption("am_michael");
  await setSpeed(panel, 0.7);
  await expect(panel.locator("#speed-value")).toHaveText("0.7×");

  await panel.reload();
  await expect(panel.locator("#voice")).toHaveValue("am_michael");
  await expect(panel.locator("#speed")).toHaveValue("0.7");
  await expect(panel.locator("#speed-value")).toHaveText("0.7×");
});

test("opening the panel preloads the model, so play skips the download", async ({ context, sw }) => {
  const { url } = await openPage(context);
  expect(await playerOpen(sw)).toBe(false);
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await expect.poll(() => playerOpen(sw)).toBe(true);
  await panel.waitForTimeout(2_000); // the fake model takes 1.5 s to "download"

  const before = (await statuses(sw)).length; // the preload's own progress came before this
  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 10_000 }).toBe("playing");
  expect((await statuses(sw)).slice(before)).not.toContain("downloading");
});

test("a preloaded player closes itself after the idle time, and not before", async ({ context, sw }) => {
  const { url } = await openPage(context);
  await openPanel(context, sw, await tabIdOf(sw, url));
  await expect.poll(() => playerOpen(sw)).toBe(true);
  // Test build: 1.5 s fake load, then 3 s idle. Still open at ~3 s; closed well before 10 s.
  await new Promise((r) => setTimeout(r, 3_000));
  expect(await playerOpen(sw)).toBe(true);
  await expect.poll(() => playerOpen(sw), { timeout: 10_000 }).toBe(false);
});

// --- Found in the Phase 3a review ---------------------------------------------------

test("resume after the player closed itself works even when the panel reopened an empty player", async ({ context, sw }) => {
  const { url } = await openPage(context);
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  await shortcut(sw, url); // pause
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  const pausedAt = (await reading(sw))!.index;
  await expect.poll(() => playerOpen(sw), { timeout: 10_000 }).toBe(false); // idle close (3 s in the test build)

  const panel = await openPanel(context, sw, await tabIdOf(sw, url)); // its preload opens a fresh, empty player
  await expect.poll(() => playerOpen(sw)).toBe(true);
  await expect(panel.locator("#play")).toHaveText("Resume");
  const before = (await events(sw)).length;
  await panel.locator("#play").click();
  // The saved state says "playing" as soon as you click, so wait for the
  // *player* to report it is actually playing.
  await expect
    .poll(async () => (await events(sw)).slice(before).find((e) => e.status === "playing")?.index, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(pausedAt);
  const index = (await events(sw)).slice(before).find((e) => e.status === "playing")!.index;
  expect(index).toBeLessThanOrEqual(pausedAt + 1);
});

test("prev/next clicked while the model is still loading play each sentence once", async ({ context, sw }) => {
  const { url } = await openPage(context);
  await shortcut(sw, url); // starts the 1.5 s fake model load
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await expect.poll(async () => (await reading(sw))?.total ?? 0).toBeGreaterThan(0);
  expect(await statuses(sw)).not.toContain("playing"); // still loading
  await panel.locator("#next").click();
  await panel.locator("#next").click();

  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(4);
  const playing = (await events(sw)).filter((e) => e.status === "playing").map((e) => e.index);
  expect(playing[0]).toBe(2); // starts where the two clicks moved it
  expect(new Set(playing).size).toBe(playing.length); // no sentence started twice
});

test("a tab that can't be read leaves the current reading alone", async ({ context, sw }) => {
  const { url } = await openPage(context);
  await shortcut(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  await shortcut(sw, url); // pause
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  const before = (await reading(sw))!;

  const page = await context.newPage();
  await page.goto("chrome://version/");
  await shortcut(sw, "chrome://version/");
  await page.waitForTimeout(500);
  const after = (await reading(sw))!;
  expect(after.readingId).toBe(before.readingId);
  expect(after.status).toBe("paused");
  expect(await badge(sw)).toBe("II");
});

// --- Short first part (splitLeadIn) ---------------------------------------------------

test("starting at a long sentence plays its two parts as one sentence, then carries on in order", async ({ context, sw }) => {
  // Start fresh at sentence 4 with "Read from here", so nothing is cached yet
  // (a sentence already made whole plays at once and isn't cut; Phase 5).
  await recorderReady(sw);
  const { page, url } = await openPage(context);
  // Sentence index 4 of article.html is 132 characters and gets cut at its comma.
  const spot = await page.evaluate(() => {
    const p = [...document.querySelectorAll("p")].find((el) => el.textContent!.includes("The keeper wound the clockwork"))!;
    const text = p.firstChild as Text;
    const at = text.data.indexOf("The keeper wound the clockwork");
    const range = document.createRange();
    range.setStart(text, at + 4);
    range.setEnd(text, at + 10);
    const r = range.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(spot.x, spot.y, { button: "right" });
  await menuClick(sw, url);

  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(7);
  const playing = (await events(sw)).filter((e) => e.status === "playing");
  expect(playing.slice(0, 3).map((e) => e.index)).toEqual([4, 5, 6]); // reported once each, nothing skipped
  // Each fake clip is 0.3 s: the cut sentence is two clips, the next one is one.
  const [s4, s5, s6] = playing;
  expect(s5.at - s4.at).toBeGreaterThan(500);
  expect(s6.at - s5.at).toBeLessThan(500);
});
