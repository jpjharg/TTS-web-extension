// The one saved reading, and what each control should do about it.
// The service worker stores a Reading in chrome.storage.session (it keeps
// nothing in variables, because Chrome stops it when idle) and calls these
// on every shortcut press or panel click. Pure, so unit tests cover the rules.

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
  /** Number of sentences; 0 until the player has split the text. */
  total: number;
  status: TtsStatus;
  progress?: number;
  message?: string;
  /** Newest player run seen; older statuses are ignored (see TtsStatusMessage.run). */
  playerRun?: number;
  /** False while you've scrolled away from the highlighted sentence (default: true). */
  following?: boolean;
}

/** The sentence the page should highlight for a reading: while playing or
 *  paused; "keep" while (re)loading, so the highlight doesn't flicker; null
 *  when there's nothing to highlight. */
export function highlightFor(r: Reading | undefined): number | null | "keep" {
  if (!r) return null;
  if (r.status === "playing" || r.status === "paused") return r.index < r.total ? r.index : null;
  if (r.status === "loading" || r.status === "downloading") return "keep";
  return null; // ended or error
}

export type ClickAction =
  | { kind: "start"; stopOld: boolean }
  | { kind: "pause" }
  | { kind: "resume" };

/** The keyboard shortcut (Phase 2's toolbar click table, docs/specs/phase-2.md). */
export function decideClick(reading: Reading | undefined, clickedTabId: number): ClickAction {
  if (!reading || reading.status === "ended" || reading.status === "error") {
    return { kind: "start", stopOld: false };
  }
  if (reading.tabId !== clickedTabId) return { kind: "start", stopOld: true };
  if (reading.status === "paused") return { kind: "resume" };
  return { kind: "pause" }; // playing, or still downloading/loading
}

export type PanelPlayAction = "start" | "pause" | "resume";

/** The panel's play/pause button (SPEC.md, "The side panel"): controls the
 *  current reading whichever tab it's on; with none, starts the panel's tab. */
export function decidePanelPlay(reading: Reading | undefined): PanelPlayAction {
  if (!reading || reading.status === "ended" || reading.status === "error") return "start";
  return reading.status === "paused" ? "resume" : "pause";
}

/** Sentence to jump to for prev/next. Previous at the first sentence restarts
 *  it; next past the last returns `total`, which ends the reading. */
export function seekTarget(index: number, total: number, direction: "prev" | "next"): number {
  if (direction === "prev") return Math.max(0, index - 1);
  return Math.min(total, index + 1);
}

/** Badge text on the toolbar icon for a status (docs/specs/phase-2.md, "Badge on the toolbar icon"). */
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
