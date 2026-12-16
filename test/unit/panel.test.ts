import { describe, expect, it } from "vitest";
import type { TtsStatus } from "../../src/shared/messages";
import { decidePanelPlay, seekTarget, type Reading } from "../../src/shared/reading";
import { DEFAULT_SETTINGS, normalizeSettings } from "../../src/shared/settings";
import { DEFAULT_VOICE, VOICES } from "../../src/shared/voices";

const reading = (status: TtsStatus): Reading => ({ readingId: 1, tabId: 1, url: "", title: "", text: "", index: 3, total: 10, status });

describe("VOICES", () => {
  it("has the 15 voices graded C or better, af_heart first", () => {
    expect(VOICES).toHaveLength(15);
    expect(VOICES[0].id).toBe(DEFAULT_VOICE);
    expect(DEFAULT_VOICE).toBe("af_heart");
    for (const v of VOICES) expect(v.grade).toMatch(/^(A|B|C)[+-]?$/);
    expect(VOICES.some((v) => v.grade === "C-" || v.grade.startsWith("D") || v.grade.startsWith("F"))).toBe(false);
  });
  it("lists American before British, and has unique ids", () => {
    const groups = VOICES.map((v) => v.group);
    expect(groups.lastIndexOf("American English")).toBeLessThan(groups.indexOf("British English"));
    expect(new Set(VOICES.map((v) => v.id)).size).toBe(VOICES.length);
  });
});

describe("normalizeSettings", () => {
  it("defaults when nothing is stored", () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
  });
  it("clamps speed to 0.5-2.0 and rounds to 0.1", () => {
    expect(normalizeSettings({ speed: 0.1 }).speed).toBe(0.5);
    expect(normalizeSettings({ speed: 3 }).speed).toBe(2);
    expect(normalizeSettings({ speed: 1.26 }).speed).toBe(1.3);
    expect(normalizeSettings({ speed: "fast" }).speed).toBe(1);
  });
  it("keeps known voices and replaces unknown ones with af_heart", () => {
    expect(normalizeSettings({ voice: "bf_emma" }).voice).toBe("bf_emma");
    expect(normalizeSettings({ voice: "am_adam" }).voice).toBe("af_heart"); // grade F+, not offered
    expect(normalizeSettings({ voice: 42 }).voice).toBe("af_heart");
  });
});

describe("decidePanelPlay", () => {
  it("starts when there's no reading, or it ended or failed", () => {
    expect(decidePanelPlay(undefined)).toBe("start");
    expect(decidePanelPlay(reading("ended"))).toBe("start");
    expect(decidePanelPlay(reading("error"))).toBe("start");
  });
  it("pauses a reading that's playing or loading, on whatever tab", () => {
    for (const s of ["playing", "loading", "downloading"] as const) expect(decidePanelPlay(reading(s))).toBe("pause");
  });
  it("resumes a paused reading", () => {
    expect(decidePanelPlay(reading("paused"))).toBe("resume");
  });
});

describe("seekTarget", () => {
  it("moves one sentence in the middle", () => {
    expect(seekTarget(5, 10, "prev")).toBe(4);
    expect(seekTarget(5, 10, "next")).toBe(6);
  });
  it("restarts the first sentence on prev", () => {
    expect(seekTarget(0, 10, "prev")).toBe(0);
  });
  it("goes past the end on next from the last sentence, which ends the reading", () => {
    expect(seekTarget(9, 10, "next")).toBe(10);
    expect(seekTarget(10, 10, "next")).toBe(10);
  });
});
