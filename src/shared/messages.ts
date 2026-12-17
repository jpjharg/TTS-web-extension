// Every message the extension's pieces send each other, defined in one place.
// Imported by the service worker, content script, offscreen document and side
// panel so TypeScript checks that senders and receivers agree on the shape.
// chrome.runtime.sendMessage reaches every extension page, so each message
// carries a `target` and pages ignore messages not meant for them.

import type { Settings } from "./settings";

/** Service worker -> content script (chrome.tabs.sendMessage). Reply: ExtractResult.
 *  The content script also keeps the sentences, to find them on the page. */
export interface ExtractMessage {
  type: "extract";
}

// --- Service worker -> content script, about the page (chrome.tabs.sendMessage) ---

export type PageMessage =
  /** Highlight sentence `index` (and keep it in view if following); null removes it. */
  | { type: "page-highlight"; index: number | null }
  /** Follow the reading again and scroll to the sentence ("Back to reading", or a new reading). */
  | { type: "page-follow" }
  /** Which sentence did the last right-click land on? Reply: LocateResult. */
  | { type: "page-locate-click" }
  /** Show a short note on the page for about 3 seconds. */
  | { type: "page-note"; text: string };

export type LocateResult =
  | { index: number }
  /** "outside": the spot isn't in the article; "no-click": no right-click was noted on this page. */
  | { index: null; reason: "outside" | "no-click" };

/** Content script -> service worker: you scrolled away (following off) or back (on). */
export interface PageFollowingMessage {
  target: "background";
  type: "page-following";
  following: boolean;
}

export interface ExtractResult {
  title: string;
  text: string;
  source: "readability" | "visible-text";
}

/** Service worker -> offscreen document. */
export type OffscreenMessage =
  | ({ target: "offscreen"; type: "tts-start"; readingId: number; title: string; text: string; index: number } & Settings)
  | { target: "offscreen"; type: "tts-pause" }
  | { target: "offscreen"; type: "tts-resume" }
  | { target: "offscreen"; type: "tts-stop" }
  /** Jump to a sentence (prev/next). Keeps playing, or stays paused. */
  | { target: "offscreen"; type: "tts-seek"; index: number }
  /** Use these from the next sentence on. */
  | ({ target: "offscreen"; type: "tts-settings" } & Settings)
  /** Open the player early and load the model, so the first play is fast. */
  | { target: "offscreen"; type: "tts-preload" };

export type TtsStatus = "downloading" | "loading" | "playing" | "paused" | "ended" | "error";

/** Offscreen document -> service worker. */
export interface TtsStatusMessage {
  target: "background";
  type: "tts-status";
  /** The readingId from tts-start, so a late status from an old reading is ignored. */
  readingId: number;
  status: TtsStatus;
  /** Sentence currently playing (or about to). */
  index: number;
  /** Number of sentences in the reading. */
  total: number;
  /** Download progress, 0-100, while status is "downloading". */
  progress?: number;
  /** Error details when status is "error". */
  message?: string;
  /** Voice and speed the playing sentence was made with (while "playing"). */
  voice?: string;
  speed?: number;
  /** The player's run counter (bumped by start/stop/seek): a status from an
   *  older run than the service worker last saw is stale and ignored. */
  run: number;
  /** Test build only: how many clips the worker has made so far (not served from the cache). */
  made?: number;
}

/** The offscreen document's reply to every OffscreenMessage, sent after it has
 *  handled the message: proof of delivery, plus what it now holds. */
export interface PlayerReceipt {
  received: true;
  /** The reading the player holds now (0: none, e.g. a fresh preloaded player). */
  readingId: number;
  run: number;
}

/** Offscreen document -> service worker: nothing has played for a while; close me
 *  (frees the model's memory). The service worker calls chrome.offscreen.closeDocument. */
export interface OffscreenIdleMessage {
  target: "background";
  type: "offscreen-idle";
}

// --- Side panel <-> service worker --------------------------------------------

export type PanelCommand = "play-pause" | "read-this-tab" | "prev" | "next" | "back-to-reading";

/** Side panel -> service worker. Reply: PanelCommandResult. */
export interface PanelCommandMessage {
  target: "background";
  type: "panel-command";
  command: PanelCommand;
  /** The tab beside the panel. */
  tabId: number;
}

export interface PanelCommandResult {
  ok: boolean;
  /** The extension may not read that tab yet: the panel should ask for access. */
  needsAccess?: boolean;
  /** Why it failed, for the panel to show (the current reading is unaffected). */
  error?: string;
}

/** Side panel -> service worker. Reply: PanelState. */
export interface PanelGetStateMessage {
  target: "background";
  type: "panel-get-state";
}

/** Side panel -> service worker: open the player and load the model now. */
export interface PreloadMessage {
  target: "background";
  type: "preload";
}

/** What the panel shows. `reading` is null when nothing is being read. */
export interface PanelState {
  reading: null | {
    tabId: number;
    title: string;
    index: number;
    total: number;
    status: TtsStatus;
    progress?: number;
    message?: string;
    /** False while you've scrolled away from the highlighted sentence. */
    following: boolean;
  };
}

/** Service worker -> side panel(s), whenever the reading changes. */
export interface StateChangedMessage {
  target: "panel";
  type: "state-changed";
  state: PanelState;
}

/** Everything the service worker can receive via chrome.runtime.onMessage. */
export type BackgroundMessage =
  | TtsStatusMessage
  | OffscreenIdleMessage
  | PanelCommandMessage
  | PanelGetStateMessage
  | PreloadMessage
  | PageFollowingMessage;

// --- Inside the offscreen document: page <-> its TTS worker (postMessage) ---

export type WorkerRequest =
  | { id: number; type: "load" }
  /** run: the player's generation counter; the worker skips queued requests from an older one. */
  | { id: number; type: "generate"; run: number; text: string; voice: string; speed: number };

export type WorkerReply =
  | { id: number; type: "progress"; progress: number }
  | { id: number; type: "loaded"; timings: Record<string, number> }
  | { id: number; type: "generated"; samples: Float32Array; samplingRate: number }
  | { id: number; type: "error"; message: string };

/** Omit that works member-by-member on a union (plain Omit merges the members). */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
