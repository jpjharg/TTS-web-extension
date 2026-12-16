// Page-side wrapper around worker.js: turns its messages into promises, so the
// page can write `await client.generate(...)`. Runs in the page (bundled into
// main.js); talks only to its own worker.

export class TtsWorker {
  constructor(onProgress = () => {}) {
    // esbuild writes worker.js next to main.js in dist/, so this URL finds it.
    this.worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    this.pending = new Map(); // id -> {resolve, reject, timer}
    this.nextId = 1;

    this.worker.onmessage = ({ data }) => {
      if (data.type === "progress") return onProgress(data);
      const p = this.pending.get(data.id);
      if (!p) return;
      this.pending.delete(data.id);
      clearTimeout(p.timer);
      data.type === "error" ? p.reject(new Error(data.message)) : p.resolve(data);
    };

    // A crash inside the worker (not a normal thrown error) lands here.
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.failAll(new Error("worker crashed: " + (e.message || "unknown error")));
    };
  }

  request(msg, timeoutMs) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${msg.type} timed out after ${timeoutMs / 1000} s`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.worker.postMessage({ ...msg, id });
    });
  }

  load(device, dtype) {
    return this.request({ type: "load", device, dtype }, 20 * 60_000); // first download can be slow
  }

  generate(text, voice, timeoutMs = 3 * 60_000) {
    return this.request({ type: "generate", text, voice }, timeoutMs);
  }

  failAll(err) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  // Stops the thread and frees all of its memory, model included.
  terminate() {
    this.worker.terminate();
    this.failAll(new Error("worker terminated"));
  }
}
