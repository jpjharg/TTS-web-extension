// Keeps made audio so the same text, voice and speed is never made twice
// while the player is open (SPEC.md, "Audio cache"). The offscreen player
// owns one; it's plain code, so unit tests cover it. In memory only: it goes
// when the player closes.

/** About 25 minutes of speech at 24 kHz, 4 bytes a sample. */
export const CACHE_LIMIT_BYTES = 150 * 1024 * 1024;

export function cacheKey(text: string, voice: string, speed: number): string {
  return `${voice}|${speed}|${text}`;
}

/** A size-limited map that drops the least recently used entries first. */
export class AudioCache<T> {
  // A Map remembers insertion order; moving an entry to the end on each use
  // makes the first entry the least recently used.
  private entries = new Map<string, { value: T; bytes: number }>();
  private total = 0;

  constructor(private readonly limit = CACHE_LIMIT_BYTES) {}

  get bytes(): number {
    return this.total;
  }

  get size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  /** The value, marked as just used; undefined if not cached. */
  get(key: string): T | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    this.entries.delete(key);
    this.entries.set(key, e);
    return e.value;
  }

  set(key: string, value: T, bytes: number): void {
    if (bytes > this.limit) return; // would push out everything else
    const old = this.entries.get(key);
    if (old) {
      this.total -= old.bytes;
      this.entries.delete(key);
    }
    this.entries.set(key, { value, bytes });
    this.total += bytes;
    for (const [k, e] of this.entries) {
      if (this.total <= this.limit) break;
      this.entries.delete(k);
      this.total -= e.bytes;
    }
  }

  clear(): void {
    this.entries.clear();
    this.total = 0;
  }
}
