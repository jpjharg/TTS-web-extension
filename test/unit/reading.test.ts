import { describe, expect, it } from "vitest";
import type { TtsStatus } from "../../src/shared/messages";
import { badgeText, decideClick, type Reading } from "../../src/shared/reading";

const reading = (tabId: number, status: TtsStatus): Reading => ({ readingId: 1, tabId, url: "https://x", title: "", text: "", index: 3, total: 10, status });

// SPEC.md, "The toolbar button"
describe("decideClick", () => {
  it("starts when nothing is being read", () => {
    expect(decideClick(undefined, 1)).toEqual({ kind: "start", stopOld: false });
  });
  it("starts from the top after the last reading ended or failed", () => {
    expect(decideClick(reading(1, "ended"), 1)).toEqual({ kind: "start", stopOld: false });
    expect(decideClick(reading(1, "error"), 1)).toEqual({ kind: "start", stopOld: false });
  });
  it("pauses this tab's reading while it plays or loads", () => {
    for (const s of ["playing", "loading", "downloading"] as const) {
      expect(decideClick(reading(1, s), 1)).toEqual({ kind: "pause" });
    }
  });
  it("resumes this tab's paused reading", () => {
    expect(decideClick(reading(1, "paused"), 1)).toEqual({ kind: "resume" });
  });
  it("stops another tab's reading (playing or paused) and starts this one", () => {
    expect(decideClick(reading(2, "playing"), 1)).toEqual({ kind: "start", stopOld: true });
    expect(decideClick(reading(2, "paused"), 1)).toEqual({ kind: "start", stopOld: true });
  });
});

describe("badgeText", () => {
  it("matches the spec's badge table", () => {
    expect(badgeText("downloading", 45.7)).toBe("45%");
    expect(badgeText("loading")).toBe("…");
    expect(badgeText("playing")).toBe("");
    expect(badgeText("paused")).toBe("II");
    expect(badgeText("error")).toBe("!");
    expect(badgeText("ended")).toBe("");
    expect(badgeText(undefined)).toBe("");
  });
});
