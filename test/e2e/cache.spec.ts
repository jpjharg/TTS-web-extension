// End-to-end tests of Phase 5 (SPEC.md): the audio cache and the icon.
// Each status from the test build carries `made`: how many clips the (fake)
// worker has actually made, so a cache hit shows as no change.
// See fixtures.ts for the setup.

import { events, expect, openPage, openPanel, reading, tabIdOf, test } from "./fixtures";
import type { Worker } from "@playwright/test";

const lastMade = async (sw: Worker) => (await events(sw)).at(-1)?.made ?? 0;

test("going back over sentences already played makes no new audio", async ({ context, sw }) => {
  const { url } = await openPage(context, "long-article.html");
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(5);
  await panel.locator("#play").click(); // pause
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  const at = (await reading(sw))!.index;

  for (let i = 0; i < 3; i++) await panel.locator("#prev").click();
  await expect.poll(async () => (await reading(sw))?.index).toBe(at - 3);
  await panel.waitForTimeout(300);
  const before = await lastMade(sw);
  const from = (await events(sw)).length;

  await panel.locator("#play").click(); // resume: replays at-3, at-2 from the cache
  await expect.poll(async () => (await events(sw)).slice(from).some((e) => e.status === "playing" && e.index === at - 2), { timeout: 10_000 }).toBe(true);
  const replayed = (await events(sw)).slice(from).filter((e) => e.status === "playing" && e.index <= at - 2);
  expect(replayed.length).toBeGreaterThan(0);
  for (const e of replayed) expect(e.made).toBe(before);
});

test("switching voice and back reuses the first voice's audio", async ({ context, sw }) => {
  const { url } = await openPage(context, "long-article.html");
  const panel = await openPanel(context, sw, await tabIdOf(sw, url));
  await panel.locator("#play").click();
  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  await panel.locator("#play").click(); // pause mid-sentence
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  await panel.waitForTimeout(300);
  const m1 = await lastMade(sw);

  await panel.locator("#voice").selectOption("bf_emma"); // remakes the 2 sentences ahead in the new voice
  await panel.waitForTimeout(500);
  await panel.locator("#voice").selectOption("af_heart"); // back: those 2 are in the cache already
  await panel.waitForTimeout(500);
  const from = (await events(sw)).length;
  await panel.locator("#play").click(); // resume reports how many clips were made
  await expect.poll(async () => (await events(sw)).slice(from).find((e) => e.status === "playing")?.made, { timeout: 10_000 }).toBe(m1 + 2);
});

test("the extension has its icon", async ({ sw }) => {
  const icons = await sw.evaluate(async () => {
    const m = chrome.runtime.getManifest() as chrome.runtime.ManifestV3;
    const sizes = Object.entries(m.icons ?? {});
    const ok = await Promise.all(sizes.map(async ([, path]) => (await fetch(chrome.runtime.getURL(path))).ok));
    return { sizes: sizes.map(([s]) => s), ok, action: !!m.action?.default_icon };
  });
  expect(icons.sizes).toEqual(["16", "32", "48", "128"]);
  expect(icons.ok.every(Boolean)).toBe(true);
  expect(icons.action).toBe(true);
});
