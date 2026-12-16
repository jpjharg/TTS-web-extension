// Voice and speed: defaults, limits, and cleaning up whatever is stored.
// The side panel writes them to chrome.storage.sync; the service worker reads
// them when a reading starts. Pure, so the unit tests cover the rules.

import { DEFAULT_VOICE, isVoice } from "./voices";

export interface Settings {
  voice: string;
  speed: number;
}

export const SETTINGS_KEY = "settings";
export const DEFAULT_SETTINGS: Settings = { voice: DEFAULT_VOICE, speed: 1 };
export const MIN_SPEED = 0.5;
export const MAX_SPEED = 2;

/** Anything (e.g. from storage) -> valid settings: speed clamped to 0.5-2.0 and
 *  rounded to 0.1; an unknown voice falls back to the default. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const n = Number(r.speed);
  const speed = Number.isFinite(n) ? Math.round(Math.min(MAX_SPEED, Math.max(MIN_SPEED, n)) * 10) / 10 : DEFAULT_SETTINGS.speed;
  return { voice: isVoice(r.voice) ? r.voice : DEFAULT_VOICE, speed };
}
