// The one saved reading, and what a toolbar click should do about it.
// The service worker stores a Reading in chrome.storage.session (it keeps
// nothing in variables, because Chrome stops it when idle) and calls
// decideClick on every click. Pure, so the unit tests cover the whole table.

import type { TtsStatus } from "./messages";

export interface Reading {
  /** Unique per reading; matched against tts-status messages. */
  readingId: number;
  tabId: number;
  url: string;
  title: string;
  text: string;
  /** Sentence to resume from. */
  index: number;
  status: TtsStatus;
}

export type ClickAction =
  | { kind: "start"; stopOld: boolean }
  | { kind: "pause" }
  | { kind: "resume" };

/** SPEC.md, "The toolbar button". */
export function decideClick(reading: Reading | undefined, clickedTabId: number): ClickAction {
  if (!reading || reading.status === "ended" || reading.status === "error") {
    return { kind: "start", stopOld: false };
  }
  if (reading.tabId !== clickedTabId) return { kind: "start", stopOld: true };
  if (reading.status === "paused") return { kind: "resume" };
  return { kind: "pause" }; // playing, or still downloading/loading
}

/** Badge text on the toolbar icon for a status (SPEC.md, "Badge on the toolbar icon"). */
export function badgeText(status: TtsStatus | undefined, progress?: number): string {
  switch (status) {
    case "downloading":
      return progress === undefined ? "…" : `${Math.floor(progress)}%`;
    case "loading":
      return "…";
    case "paused":
      return "II";
    case "error":
      return "!";
    default:
      return ""; // playing, ended, or nothing
  }
}
