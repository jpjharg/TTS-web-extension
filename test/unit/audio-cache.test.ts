import { describe, expect, it } from "vitest";
import { AudioCache, cacheKey } from "../../src/shared/audio-cache";

describe("AudioCache", () => {
  it("hits on the same text, voice and speed; misses on a different voice or speed", () => {
    const cache = new AudioCache<string>(100);
    cache.set(cacheKey("Hello.", "af_heart", 1), "a", 10);
    expect(cache.get(cacheKey("Hello.", "af_heart", 1))).toBe("a");
    expect(cache.get(cacheKey("Hello.", "bf_emma", 1))).toBeUndefined();
    expect(cache.get(cacheKey("Hello.", "af_heart", 1.5))).toBeUndefined();
  });

  it("drops the least recently used first when over the limit", () => {
    const cache = new AudioCache<string>(30);
    cache.set("a", "A", 10);
    cache.set("b", "B", 10);
    cache.set("c", "C", 10);
    cache.set("d", "D", 10); // over 30: "a" goes
    expect(cache.has("a")).toBe(false);
    expect(cache.bytes).toBe(30);
  });

  it("counts a use as recent", () => {
    const cache = new AudioCache<string>(30);
    cache.set("a", "A", 10);
    cache.set("b", "B", 10);
    cache.set("c", "C", 10);
    cache.get("a"); // now "b" is the oldest
    cache.set("d", "D", 10);
    expect(cache.has("a")).toBe(true);
    expect(cache.has("b")).toBe(false);
  });

  it("replaces an entry without double-counting, and skips one bigger than the limit", () => {
    const cache = new AudioCache<string>(30);
    cache.set("a", "A", 10);
    cache.set("a", "A2", 20);
    expect(cache.bytes).toBe(20);
    cache.set("huge", "H", 31);
    expect(cache.has("huge")).toBe(false);
    expect(cache.get("a")).toBe("A2");
  });
});
