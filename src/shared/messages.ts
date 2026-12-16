// Every message the extension's pieces send each other, defined in one place.
// Imported by the service worker, content script and offscreen document so
// TypeScript checks that senders and receivers agree on the shape.

/** Service worker -> content script (chrome.tabs.sendMessage). Reply: ExtractResult. */
export interface ExtractMessage {
  type: "extract";
}

export interface ExtractResult {
  title: string;
  text: string;
  source: "readability" | "visible-text";
}

/** Service worker -> offscreen document (chrome.runtime.sendMessage). */
export type OffscreenMessage =
  | { target: "offscreen"; type: "tts-start"; readingId: number; title: string; text: string; index: number }
  | { target: "offscreen"; type: "tts-pause" }
  | { target: "offscreen"; type: "tts-resume" }
  | { target: "offscreen"; type: "tts-stop" };

export type TtsStatus = "downloading" | "loading" | "playing" | "paused" | "ended" | "error";

/** Offscreen document -> service worker (chrome.runtime.sendMessage). */
export interface TtsStatusMessage {
  target: "background";
  type: "tts-status";
  /** The readingId from tts-start, so a late status from an old reading is ignored. */
  readingId: number;
  status: TtsStatus;
  /** Sentence currently playing (or about to). */
  index: number;
  /** Download progress, 0-100, while status is "downloading". */
  progress?: number;
  /** Error details when status is "error". */
  message?: string;
}

/** Offscreen document -> service worker: nothing has played for a while; close me
 *  (frees the model's memory). The service worker calls chrome.offscreen.closeDocument. */
export interface OffscreenIdleMessage {
  target: "background";
  type: "offscreen-idle";
}

// --- Inside the offscreen document: page <-> its TTS worker (postMessage) ---

export type WorkerRequest =
  | { id: number; type: "load" }
  /** run: the player's run counter; the worker skips queued requests from an older run. */
  | { id: number; type: "generate"; run: number; text: string; voice: string };

export type WorkerReply =
  | { id: number; type: "progress"; progress: number }
  | { id: number; type: "loaded" }
  | { id: number; type: "generated"; samples: Float32Array; samplingRate: number }
  | { id: number; type: "error"; message: string };

/** Omit that works member-by-member on a union (plain Omit merges the members). */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
