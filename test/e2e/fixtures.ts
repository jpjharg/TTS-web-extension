// Shared setup for the end-to-end tests: a local server for the test pages,
// Chromium with the test build (dist-test/) loaded, and helpers that look
// inside the service worker. The test build's TTS worker returns a short tone
// per sentence instead of running Kokoro (1.5 s fake model load), and its
// player closes itself after 3 s idle instead of 5 minutes.

import { test as base, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { AddressInfo } from "node:net";
import type { Reading } from "../../src/shared/reading";

export { expect };

/** Base URL of the local test server (set once per test run, see `server` below). */
export let origin: string;

export const test = base.extend<{ context: BrowserContext; sw: Worker }, { server: Server }>({
  // Started once for the whole run (not per file), and closed at the end.
  server: [
    async ({}, use) => {
      const server = createServer(async (req, res) => {
        try {
          const body = await readFile(resolve("test/fixtures", (req.url ?? "/").slice(1) || "article.html"));
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
        } catch {
          res.writeHead(404).end("not found");
        }
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await use(server);
      server.close();
    },
    { scope: "worker", auto: true },
  ],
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

/** Id of the tab showing `url` (chrome:// URLs aren't visible: falls back to the active tab). */
export const tabIdOf = (sw: Worker, url: string) =>
  sw.evaluate(async (u) => {
    const [tab] = u.startsWith("chrome:") ? await chrome.tabs.query({ active: true, lastFocusedWindow: true }) : await chrome.tabs.query({ url: u });
    return tab.id!;
  }, url);

/** Presses the keyboard shortcut (Alt+Shift+R) on the tab showing `url`. */
export async function shortcut(sw: Worker, url: string): Promise<void> {
  await sw.evaluate(async (u) => {
    const [tab] = u.startsWith("chrome:") ? await chrome.tabs.query({ active: true, lastFocusedWindow: true }) : await chrome.tabs.query({ url: u });
    // @ts-expect-error test hook, only present in the test build
    await globalThis.readAloud.onShortcut(tab);
  }, url);
}

export const reading = (sw: Worker) =>
  sw.evaluate(async () => (await chrome.storage.session.get("reading")).reading as Reading | undefined);

export type Event = {
  status: string;
  index: number;
  voice?: string;
  speed?: number;
  /** ms, when the service worker got it */
  at: number;
  /** clips the worker had made so far (not from the cache) */
  made?: number;
};
/** Every tts-status the service worker accepted, in order. */
export const events = (sw: Worker) =>
  // @ts-expect-error test hook, only present in the test build
  sw.evaluate(() => globalThis.readAloud.events as Event[]);
export const statuses = async (sw: Worker) => (await events(sw)).map((e) => e.status);

export const playerOpen = (sw: Worker) =>
  sw.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType] })).length > 0);

export const badge = (sw: Worker) => sw.evaluate(() => chrome.action.getBadgeText({}));

/** Opens a page from the local test server in a new tab. */
export async function openPage(context: BrowserContext, name = "article.html"): Promise<{ page: Page; url: string }> {
  const page = await context.newPage();
  const url = `${origin}/${name}`;
  await page.goto(url);
  return { page, url };
}

/** Opens the side panel page in a normal tab, "beside" tab `tabId` (test build only). */
export async function openPanel(context: BrowserContext, sw: Worker, tabId: number): Promise<Page> {
  const extId = new URL(sw.url()).host;
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?tab=${tabId}`);
  return panel;
}

/** Chooses "Read from here" in the right-click menu of the tab showing `url`
 *  (right-click the spot first, e.g. page.click(sel, {button: "right"})). */
export async function menuClick(sw: Worker, url: string): Promise<void> {
  await sw.evaluate(async (u) => {
    const [tab] = await chrome.tabs.query({ url: u });
    // @ts-expect-error test hook, only present in the test build
    await globalThis.readAloud.onMenuClick(tab);
  }, url);
}

/** Waits until the right-click recorder is registered, so pages opened after this have it. */
export async function recorderReady(sw: Worker): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (await sw.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length > 0)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("the right-click recorder was never registered");
}

/** The text the page has highlighted (CSS Custom Highlight API), or null. */
export const highlighted = (page: Page) =>
  page.evaluate(() => {
    const h = CSS.highlights.get("read-aloud");
    if (!h) return null;
    return [...h].map((r) => (r as Range).toString()).join("").replace(/\s+/g, " ").trim();
  });
