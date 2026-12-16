// End-to-end test of the wiring in SPEC.md, using the test build (dist-test/),
// whose TTS worker returns a 0.3 s tone per sentence instead of running Kokoro.
// The test drives the real service worker, content script and offscreen
// document; only the model and the physical button click are stand-ins.

import { test as base, expect, chromium, type BrowserContext, type Worker } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { AddressInfo } from "node:net";
import type { Reading } from "../../src/shared/reading";

// --- Fixtures: a local server for the test pages, and Chromium with the extension

let server: Server;
let origin: string;

base.beforeAll(async () => {
  server = createServer(async (req, res) => {
    try {
      const body = await readFile(resolve("test/fixtures", (req.url ?? "/").slice(1) || "article.html"));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
base.afterAll(() => server.close());

const test = base.extend<{ context: BrowserContext; sw: Worker }>({
  context: async ({}, use) => {
    const ext = resolve("dist-test");
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium", // the full browser, which supports extensions in headless mode
      args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--autoplay-policy=no-user-gesture-required"],
    });
    await use(context);
    await context.close();
  },
  sw: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await use(sw);
  },
});

// --- Helpers that run inside the service worker -------------------------------

/** "Clicks" the toolbar button on the tab showing `url`. */
async function click(sw: Worker, url: string): Promise<void> {
  await sw.evaluate(async (u) => {
    // chrome:// URLs aren't visible to the extension, so fall back to the active tab.
    const [tab] = u.startsWith("chrome:") ? await chrome.tabs.query({ active: true, lastFocusedWindow: true }) : await chrome.tabs.query({ url: u });
    // @ts-expect-error test hook, only present in the test build
    await globalThis.readAloud.onClick(tab);
  }, url);
}

const reading = (sw: Worker) =>
  sw.evaluate(async () => (await chrome.storage.session.get("reading")).reading as Reading | undefined);

type Event = { status: string; index: number; progress?: number };
/** Every tts-status the service worker accepted, in order. */
const events = (sw: Worker) =>
  // @ts-expect-error test hook, only present in the test build
  sw.evaluate(() => globalThis.readAloud.events as Event[]);
const statuses = async (sw: Worker) => (await events(sw)).map((e) => e.status);

const playerOpen = (sw: Worker) =>
  sw.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType] })).length > 0);

const badge = (sw: Worker) => sw.evaluate(() => chrome.action.getBadgeText({}));

// --- Tests -----------------------------------------------------------------------

test("reads an article, pauses, resumes and stops on navigation", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);

  // Click 1: start. The fake model "downloads" (badge shows %), loads, then
  // plays with the sentence index advancing.
  await click(sw, url);
  await expect.poll(() => badge(sw)).toMatch(/^\d+%$/);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  const order = await statuses(sw);
  expect(order.indexOf("downloading")).toBeLessThan(order.indexOf("loading", order.lastIndexOf("downloading")));
  expect(order.lastIndexOf("loading")).toBeLessThan(order.indexOf("playing"));
  expect((await reading(sw))?.title).toContain("Lighthouse Keeper");
  expect(await badge(sw)).toBe("");

  // Click 2: pause. The index stops moving and the badge says II.
  await click(sw, url);
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  expect(await badge(sw)).toBe("II");
  const pausedAt = (await reading(sw))!.index;
  await page.waitForTimeout(1_200); // longer than several 0.3 s sentences
  expect((await reading(sw))!.index).toBe(pausedAt);

  // Click 3: resume from the same sentence.
  await click(sw, url);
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

  await click(sw, url);
  await expect.poll(() => statuses(sw), { timeout: 30_000 }).toContain("ended");
  expect(await reading(sw)).toBeUndefined();

  await click(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  expect((await reading(sw))!.index).toBeLessThan(3);
});

test("a click on another tab stops the first reading and starts the new one", async ({ context, sw }) => {
  const first = await context.newPage();
  const firstUrl = `${origin}/article.html`;
  await first.goto(firstUrl);
  await click(sw, firstUrl);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  const firstTab = (await reading(sw))!.tabId;

  const second = await context.newPage();
  const secondUrl = `${origin}/no-article.html`;
  await second.goto(secondUrl);
  await click(sw, secondUrl);
  await expect.poll(async () => (await reading(sw))?.tabId).not.toBe(firstTab);
  // The fallback text ("Home Settings New item Inbox (3)") is read to the end.
  await expect.poll(() => statuses(sw), { timeout: 20_000 }).toContain("ended");
});

test("closing the tab being read stops the reading", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);
  await click(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");

  await page.close();
  await expect.poll(() => reading(sw)).toBeUndefined();
});

test("after a long pause the player closes itself; resuming restarts the interrupted sentence", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);
  await click(sw, url);
  await expect.poll(async () => (await reading(sw))?.index ?? 0, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);

  await click(sw, url); // pause
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  const pausedAt = (await reading(sw))!.index;

  // The test build's idle limit is 3 s (30 s in the real build).
  await expect.poll(() => playerOpen(sw), { timeout: 10_000 }).toBe(false);

  await click(sw, url); // resume: reopens the player at the saved sentence
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");
  const index = (await reading(sw))!.index;
  expect(index).toBeGreaterThanOrEqual(pausedAt);
  expect(index).toBeLessThanOrEqual(pausedAt + 1); // not back at the top
});

test("a pause during the model download holds, and resume then plays from the top", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);
  await click(sw, url);
  await expect.poll(() => badge(sw)).toMatch(/^\d+%$/); // still downloading

  await click(sw, url); // pause mid-download
  await expect.poll(async () => (await reading(sw))?.status).toBe("paused");
  expect(await badge(sw)).toBe("II");

  // The fake download finishes after 1.5 s, and the idle limit is 3 s: stay
  // paused for longer than both. Nothing may play, and the player must stay open.
  await page.waitForTimeout(4_000);
  expect((await reading(sw))!.status).toBe("paused");
  expect(await statuses(sw)).not.toContain("playing");
  expect(await badge(sw)).toBe("II");

  await click(sw, url); // resume
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 10_000 }).toBe("playing");
  expect((await reading(sw))!.index).toBeLessThanOrEqual(1);
});

test("reloading the tab being read stops the reading", async ({ context, sw }) => {
  const page = await context.newPage();
  const url = `${origin}/article.html`;
  await page.goto(url);
  await click(sw, url);
  await expect.poll(async () => (await reading(sw))?.status, { timeout: 20_000 }).toBe("playing");

  await page.reload();
  await expect.poll(() => reading(sw)).toBeUndefined();
  expect(await badge(sw)).toBe("");
});

test("a page the extension can't read shows the error badge", async ({ context, sw }) => {
  const page = await context.newPage();
  await page.goto("chrome://version/");
  await click(sw, "chrome://version/");
  await expect.poll(() => badge(sw)).toBe("!");
  expect(await reading(sw)).toBeUndefined();
});
