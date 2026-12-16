// Service worker. Chrome starts it for toolbar clicks, tab events and status
// messages, and stops it when idle, so all state is read from and written to
// chrome.storage.session on each event. It:
//   - injects the content script into the clicked tab and asks it to "extract"
//   - creates the offscreen document and sends it tts-start/pause/resume/stop
//   - receives tts-status from the offscreen document and updates the badge
//   - closes the offscreen document when it reports offscreen-idle
// Every handler runs through one queue (serial), so a status message can't
// interleave with a click and overwrite what the click just saved.

import type {
  DistributiveOmit,
  ExtractMessage,
  ExtractResult,
  OffscreenIdleMessage,
  OffscreenMessage,
  TtsStatus,
  TtsStatusMessage,
} from "../shared/messages";
import { badgeText, decideClick, type Reading } from "../shared/reading";

const KEY = "reading";

// --- One queue for all handlers ------------------------------------------------

let queue: Promise<unknown> = Promise.resolve();

/** Run handlers one after another, in arrival order. */
function serial(fn: () => Promise<void>): Promise<void> {
  const next = queue.then(fn);
  queue = next.catch((err) => console.error("[background] handler failed:", err));
  return next;
}

// --- Saved reading ------------------------------------------------------------

async function getReading(): Promise<Reading | undefined> {
  return (await chrome.storage.session.get(KEY))[KEY] as Reading | undefined;
}

async function setReading(reading: Reading | undefined): Promise<void> {
  if (reading) await chrome.storage.session.set({ [KEY]: reading });
  else await chrome.storage.session.remove(KEY);
}

function setBadge(status: TtsStatus | undefined, progress?: number): void {
  void chrome.action.setBadgeText({ text: badgeText(status, progress) });
}

// --- Offscreen document --------------------------------------------------------

let creating: Promise<void> | null = null; // only guards two clicks in the same instant

async function hasOffscreen(): Promise<boolean> {
  const contexts = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] });
  return contexts.length > 0;
}

async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: "offscreen.html",
      // AUDIO_PLAYBACK alone would let Chrome close the page after 30 s of
      // silence, which a first 300 MB model download easily exceeds. With
      // WORKERS too, it stays open until it asks to be closed (offscreen-idle).
      reasons: [chrome.offscreen.Reason.AUDIO_PLAYBACK, chrome.offscreen.Reason.WORKERS],
      justification: "Runs the text-to-speech model in a worker and plays its audio.",
    })
    .finally(() => (creating = null));
  await creating;
}

async function toOffscreen(msg: DistributiveOmit<OffscreenMessage, "target">): Promise<void> {
  const full = { ...msg, target: "offscreen" } as OffscreenMessage;
  // A just-created document may not be listening yet: retry for up to 2 s.
  for (let attempt = 0; ; attempt++) {
    try {
      await chrome.runtime.sendMessage(full);
      return;
    } catch (err) {
      if (attempt >= 20) throw err;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

// --- Actions -------------------------------------------------------------------

async function fail(message: string, err?: unknown): Promise<void> {
  console.error("[background]", message, err ?? "");
  const reading = await getReading();
  if (reading) await setReading({ ...reading, status: "error" });
  setBadge("error");
}

async function startReading(tab: chrome.tabs.Tab & { id: number }): Promise<void> {
  setBadge("loading");
  let page: ExtractResult;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    page = await chrome.tabs.sendMessage<ExtractMessage, ExtractResult>(tab.id, { type: "extract" });
  } catch (err) {
    return fail(`Can't read this page (${tab.url}).`, err);
  }
  console.log(`[background] got ${page.text.length} chars via ${page.source}: "${page.title}"`);
  if (!page.text.trim()) return fail("This page has no text to read.");

  const readingId = Date.now();
  await setReading({ readingId, tabId: tab.id, url: tab.url ?? "", title: page.title, text: page.text, index: 0, status: "loading" });
  try {
    await ensureOffscreen();
    await toOffscreen({ type: "tts-start", readingId, title: page.title, text: page.text, index: 0 });
  } catch (err) {
    return fail("Couldn't start the audio player.", err);
  }
}

async function stopReading(): Promise<void> {
  await setReading(undefined);
  setBadge(undefined);
  if (await hasOffscreen()) await toOffscreen({ type: "tts-stop" }).catch(() => {});
}

async function onClick(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined) return;
  const reading = await getReading();
  const action = decideClick(reading, tab.id);
  console.log("[background] click on tab", tab.id, "->", action);

  switch (action.kind) {
    case "start":
      if (action.stopOld) await stopReading();
      return startReading({ ...tab, id: tab.id });

    case "pause":
      await setReading({ ...reading!, status: "paused" });
      setBadge("paused");
      if (await hasOffscreen()) await toOffscreen({ type: "tts-pause" });
      return;

    case "resume": {
      const r = reading!;
      if (await hasOffscreen()) {
        await setReading({ ...r, status: "playing" });
        setBadge("playing");
        await toOffscreen({ type: "tts-resume" });
      } else {
        // The player closed itself after a long pause (offscreen-idle): reopen
        // it and restart from the start of the interrupted sentence.
        console.log("[background] player was closed; resuming from sentence", r.index + 1);
        await setReading({ ...r, status: "loading" });
        setBadge("loading");
        try {
          await ensureOffscreen();
          await toOffscreen({ type: "tts-start", readingId: r.readingId, title: r.title, text: r.text, index: r.index });
        } catch (err) {
          return fail("Couldn't restart the audio player.", err);
        }
      }
      return;
    }
  }
}

async function onStatus(msg: TtsStatusMessage): Promise<void> {
  if (__TEST__) testHooks.events.push({ status: msg.status, index: msg.index, progress: msg.progress });
  const reading = await getReading();
  if (!reading || reading.readingId !== msg.readingId) return; // stopped or replaced meanwhile
  if (msg.status === "error") return fail(`TTS error: ${msg.message}`);
  if (msg.status === "ended") {
    await setReading(undefined);
    setBadge(undefined);
    return;
  }
  // A click to pause beats a status that was already on its way.
  if (reading.status === "paused" && msg.status !== "paused") return;
  await setReading({ ...reading, status: msg.status, index: msg.index });
  setBadge(msg.status, msg.progress);
}

// --- Event listeners (registered at the top level so Chrome can wake us) ----------

async function onIdle(): Promise<void> {
  if (!(await hasOffscreen())) return;
  const reading = await getReading();
  // Only close if nothing is under way; a click may have restarted it meanwhile.
  if (reading && !["paused", "error", "ended"].includes(reading.status)) return;
  console.log("[background] player idle; closing it to free the model's memory");
  await chrome.offscreen.closeDocument();
}

chrome.action.onClicked.addListener((tab) => void serial(() => onClick(tab)));

chrome.runtime.onMessage.addListener((msg: TtsStatusMessage | OffscreenIdleMessage) => {
  if (msg?.target !== "background") return;
  if (msg.type === "tts-status") void serial(() => onStatus(msg));
  else if (msg.type === "offscreen-idle") void serial(onIdle);
});

// The tab being read closes, reloads or navigates: stop and forget (SPEC.md).
chrome.tabs.onRemoved.addListener((tabId) =>
  void serial(async () => {
    if ((await getReading())?.tabId === tabId) await stopReading();
  }),
);
chrome.tabs.onUpdated.addListener((tabId, change) =>
  void serial(async () => {
    const reading = await getReading();
    if (reading?.tabId !== tabId) return;
    if ((change.url && change.url !== reading.url) || change.status === "loading") {
      console.log("[background] tab navigated or reloaded; stopping");
      await stopReading();
    }
  }),
);

// Test build only: lets the end-to-end test "click" and see every status.
const testHooks = { onClick: (tab: chrome.tabs.Tab) => serial(() => onClick(tab)), events: [] as { status: string; index: number; progress?: number }[] };
if (__TEST__) (globalThis as unknown as { readAloud: typeof testHooks }).readAloud = testHooks;

void chrome.action.setBadgeBackgroundColor({ color: "#555" });
console.log("[background] service worker started");
