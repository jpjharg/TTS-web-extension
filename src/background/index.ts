// Service worker. Chrome starts it for the keyboard shortcut, side panel
// messages, tab events and status messages, and stops it when idle, so all
// state is read from and written to chrome.storage on each event. It:
//   - makes the toolbar button open the side panel
//   - injects the content script into a tab and asks it to "extract"
//   - creates the offscreen document and sends it tts-* commands
//   - receives tts-status from the offscreen document, updates the badge, and
//     sends state-changed to the side panel(s)
//   - answers the panel's panel-get-state / panel-command / preload
//   - forwards voice/speed changes (saved by the panel) as tts-settings
//   - closes the offscreen document when it reports offscreen-idle
// Every handler runs through one queue (serial), so a status message can't
// interleave with a click and overwrite what the click just saved.

import type {
  BackgroundMessage,
  DistributiveOmit,
  ExtractMessage,
  ExtractResult,
  OffscreenMessage,
  PanelCommandMessage,
  PanelCommandResult,
  PanelState,
  PlayerReceipt,
  StateChangedMessage,
  TtsStatus,
  TtsStatusMessage,
} from "../shared/messages";
import { badgeText, decideClick, decidePanelPlay, seekTarget, type Reading } from "../shared/reading";
import { normalizeSettings, SETTINGS_KEY, type Settings } from "../shared/settings";

const KEY = "reading";
const ALL_SITES = { origins: ["<all_urls>"] };

// --- One queue for all handlers ------------------------------------------------

let queue: Promise<unknown> = Promise.resolve();

/** Run handlers one after another, in arrival order. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn);
  queue = next.catch((err) => console.error("[background] handler failed:", err));
  return next;
}

// --- Saved reading, settings, and what the panel sees --------------------------

async function getReading(): Promise<Reading | undefined> {
  return (await chrome.storage.session.get(KEY))[KEY] as Reading | undefined;
}

/** Save (or clear) the reading, and tell any open side panel. */
async function setReading(reading: Reading | undefined): Promise<void> {
  if (reading) await chrome.storage.session.set({ [KEY]: reading });
  else await chrome.storage.session.remove(KEY);
  const msg: StateChangedMessage = { target: "panel", type: "state-changed", state: panelState(reading) };
  chrome.runtime.sendMessage(msg).catch(() => {}); // no panel open: nobody to tell
}

function panelState(r: Reading | undefined): PanelState {
  if (!r) return { reading: null };
  const { tabId, title, index, total, status, progress, message } = r;
  return { reading: { tabId, title, index, total, status, progress, message } };
}

async function getSettings(): Promise<Settings> {
  return normalizeSettings((await chrome.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY]);
}

function setBadge(status: TtsStatus | undefined, progress?: number): void {
  void chrome.action.setBadgeText({ text: badgeText(status, progress) });
}

// --- Offscreen document --------------------------------------------------------

let creating: Promise<void> | null = null; // only guards two requests in the same instant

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

async function toOffscreen(msg: DistributiveOmit<OffscreenMessage, "target">): Promise<PlayerReceipt> {
  const full = { ...msg, target: "offscreen" } as OffscreenMessage;
  // A just-created document may not be listening yet: retry for up to 2 s
  // until it confirms. (With the side panel open, sendMessage succeeds even
  // when only the panel heard it, so success alone proves nothing.)
  for (let attempt = 0; ; attempt++) {
    const reply = (await chrome.runtime.sendMessage(full).catch(() => undefined)) as PlayerReceipt | undefined;
    if (reply?.received) return reply;
    if (attempt >= 20) throw new Error(`the player didn't confirm ${msg.type}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

// --- Actions -------------------------------------------------------------------

/** The current reading failed: mark it, and show "!" on the badge. */
async function fail(message: string, err?: unknown): Promise<void> {
  console.error("[background]", message, err ?? "");
  const reading = await getReading();
  if (reading) await setReading({ ...reading, status: "error", message });
  setBadge("error");
}

/** A tab we were asked to *start* can't be read. Any current reading is a
 *  different one and carries on untouched; "!" only if nothing else is going. */
async function cannotStart(message: string, err?: unknown): Promise<PanelCommandResult> {
  console.error("[background]", message, err ?? "");
  const reading = await getReading();
  if (!reading || reading.status === "ended" || reading.status === "error") setBadge("error");
  return { ok: false, error: message };
}

/** Send tts-start and note the player's run, so its earlier statuses are ignored. */
async function startPlayer(r: Reading): Promise<void> {
  await ensureOffscreen();
  const receipt = await toOffscreen({ type: "tts-start", readingId: r.readingId, title: r.title, text: r.text, index: r.index, ...(await getSettings()) });
  const now = await getReading();
  if (now?.readingId === r.readingId) await setReading({ ...now, playerRun: receipt.run });
}

/** Read a tab from the top. The page is extracted *before* any old reading is
 *  stopped, so if this tab can't be read, the old reading carries on. */
async function startReading(tabId: number, opts: { stopOld: boolean; fromPanel: boolean }): Promise<PanelCommandResult> {
  let page: ExtractResult;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    page = await chrome.tabs.sendMessage<ExtractMessage, ExtractResult>(tabId, { type: "extract" });
  } catch (err) {
    // From the panel, a refusal usually means "no access to this site yet":
    // the panel then asks for it. (chrome:// pages fail even with access.)
    if (opts.fromPanel && !(await chrome.permissions.contains(ALL_SITES))) {
      console.log("[background] no access to tab", tabId, "- the panel will ask");
      return { ok: false, needsAccess: true };
    }
    return cannotStart("Can't read this page.", err);
  }
  console.log(`[background] got ${page.text.length} chars via ${page.source}: "${page.title}"`);
  if (!page.text.trim()) return cannotStart("This page has no text to read.");

  if (opts.stopOld) await stopReading();
  const tab = await chrome.tabs.get(tabId);
  const readingId = Date.now();
  const r: Reading = { readingId, tabId, url: tab.url ?? "", title: page.title, text: page.text, index: 0, total: 0, status: "loading" };
  await setReading(r);
  setBadge("loading");
  try {
    await startPlayer(r);
  } catch (err) {
    await fail("Couldn't start the audio player.", err);
    return { ok: false };
  }
  return { ok: true };
}

async function stopReading(): Promise<void> {
  await setReading(undefined);
  setBadge(undefined);
  if (await hasOffscreen()) await toOffscreen({ type: "tts-stop" }).catch(() => {});
}

async function pauseReading(r: Reading): Promise<void> {
  await setReading({ ...r, status: "paused" });
  setBadge("paused");
  if (await hasOffscreen()) await toOffscreen({ type: "tts-pause" });
}

async function resumeReading(r: Reading): Promise<void> {
  if (await hasOffscreen()) {
    await setReading({ ...r, status: "playing" });
    setBadge("playing");
    const receipt = await toOffscreen({ type: "tts-resume" });
    if (receipt.readingId === r.readingId) return;
    // The open player isn't holding this reading: it closed itself during a
    // long pause and was reopened empty (e.g. by the panel's preload).
  }
  // Restart this reading from the start of the interrupted sentence.
  console.log("[background] player doesn't hold this reading; resuming from sentence", r.index + 1);
  await setReading({ ...r, status: "loading" });
  setBadge("loading");
  try {
    await startPlayer(r);
  } catch (err) {
    await fail("Couldn't restart the audio player.", err);
  }
}

/** Prev/next. */
async function seekReading(r: Reading, direction: "prev" | "next"): Promise<void> {
  if (!r.total) return; // not split into sentences yet
  const index = seekTarget(r.index, r.total, direction);
  await setReading({ ...r, index });
  // If the player doesn't hold this reading (it closed during a long pause),
  // only the saved position moves; resume starts there.
  if (!(await hasOffscreen())) return;
  const receipt = await toOffscreen({ type: "tts-seek", index });
  // Statuses sent before the seek (older run) must not move the index back.
  if (receipt.readingId === r.readingId) await setReading({ ...(await getReading())!, playerRun: receipt.run });
}

// --- Event handlers ------------------------------------------------------------

/** Alt+Shift+R: the Phase 2 toolbar click table (docs/specs/phase-2.md). */
async function onShortcut(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined) return;
  const reading = await getReading();
  const action = decideClick(reading, tab.id);
  console.log("[background] shortcut on tab", tab.id, "->", action);
  if (action.kind === "start") await startReading(tab.id, { stopOld: action.stopOld, fromPanel: false });
  else if (action.kind === "pause") await pauseReading(reading!);
  else await resumeReading(reading!);
}

async function onPanelCommand(msg: PanelCommandMessage): Promise<PanelCommandResult> {
  const reading = await getReading();
  console.log("[background] panel:", msg.command, "for tab", msg.tabId);
  switch (msg.command) {
    case "play-pause": {
      const action = decidePanelPlay(reading);
      if (action === "start") return startReading(msg.tabId, { stopOld: true, fromPanel: true });
      if (action === "pause") await pauseReading(reading!);
      else await resumeReading(reading!);
      return { ok: true };
    }
    case "read-this-tab":
      return startReading(msg.tabId, { stopOld: true, fromPanel: true });
    case "prev":
    case "next":
      if (reading) await seekReading(reading, msg.command);
      return { ok: true };
  }
}

async function onStatus(msg: TtsStatusMessage): Promise<void> {
  if (__TEST__) testHooks.events.push({ status: msg.status, index: msg.index, voice: msg.voice, speed: msg.speed, at: Date.now() });
  const reading = await getReading();
  if (!reading || reading.readingId !== msg.readingId) return; // stopped or replaced meanwhile
  if (msg.run < (reading.playerRun ?? 0)) return; // sent before a seek/restart: stale
  if (msg.status === "error") return fail(`TTS error: ${msg.message}`);
  if (msg.status === "ended") {
    await setReading(undefined);
    setBadge(undefined);
    return;
  }
  // A click to pause beats a status that was already on its way.
  if (reading.status === "paused" && msg.status !== "paused") return;
  await setReading({ ...reading, status: msg.status, index: msg.index, total: msg.total, progress: msg.progress, message: undefined, playerRun: msg.run });
  setBadge(msg.status, msg.progress);
}

async function onIdle(): Promise<void> {
  if (!(await hasOffscreen())) return;
  const reading = await getReading();
  // Only close if nothing is under way; a click may have restarted it meanwhile.
  if (reading && !["paused", "error", "ended"].includes(reading.status)) return;
  console.log("[background] player idle; closing it to free the model's memory");
  await chrome.offscreen.closeDocument();
}

async function onPreload(): Promise<void> {
  await ensureOffscreen();
  await toOffscreen({ type: "tts-preload" });
}

/** The panel saved new settings: the current reading uses them from the next sentence. */
async function onSettingsChanged(): Promise<void> {
  if (!(await getReading()) || !(await hasOffscreen())) return;
  await toOffscreen({ type: "tts-settings", ...(await getSettings()) });
}

// --- Event listeners (registered at the top level so Chrome can wake us) --------

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggle-reading" && tab) void serial(() => onShortcut(tab));
});

chrome.runtime.onMessage.addListener((msg: BackgroundMessage, _sender, sendResponse) => {
  if (msg?.target !== "background") return;
  switch (msg.type) {
    case "tts-status":
      void serial(() => onStatus(msg));
      return;
    case "offscreen-idle":
      void serial(onIdle);
      return;
    case "preload":
      void serial(onPreload);
      return;
    case "panel-get-state":
      void serial(async () => sendResponse(panelState(await getReading())));
      return true; // the reply comes later
    case "panel-command":
      void serial(() => onPanelCommand(msg)).then(sendResponse, () => sendResponse({ ok: false }));
      return true;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && SETTINGS_KEY in changes) void serial(onSettingsChanged);
});

// The tab being read closes, reloads or navigates: stop and forget.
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

// Test build only: lets the end-to-end test press the shortcut and see every status.
const testHooks = {
  onShortcut: (tab: chrome.tabs.Tab) => serial(() => onShortcut(tab)),
  events: [] as { status: string; index: number; voice?: string; speed?: number; at: number }[],
};
if (__TEST__) (globalThis as unknown as { readAloud: typeof testHooks }).readAloud = testHooks;

void chrome.action.setBadgeBackgroundColor({ color: "#555" });
console.log("[background] service worker started");
