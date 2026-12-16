// The real TTS worker: Kokoro-82M on WebGPU, fp32 (the Phase 1 result).
// Started by the offscreen document; talks only to it (see worker-host.ts).
// This is the only file in the extension that touches the TTS model.

import { KokoroTTS, env } from "kokoro-js";
import { serve } from "./worker-host";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

// Load ONNX Runtime from inside the extension (dist/ort/), not from a CDN.
env.wasmPaths = new URL("./ort/", self.location.href).href;

let tts: KokoroTTS | null = null;

async function webgpuProblem(): Promise<string | null> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return "navigator.gpu is missing in the offscreen document's worker";
  try {
    return (await gpu.requestAdapter()) ? null : "no WebGPU adapter (GPU blocklisted or disabled?)";
  } catch (err) {
    return `requestAdapter failed: ${err}`;
  }
}

/** Transformers.js keeps downloads in Cache Storage. Its progress events look
 *  the same for cached and downloaded files, so check the cache directly. */
async function modelIsCached(): Promise<boolean> {
  try {
    const cache = await caches.open("transformers-cache");
    const keys = await cache.keys();
    return keys.some((req) => req.url.includes(MODEL_ID) && req.url.endsWith("/onnx/model.onnx"));
  } catch {
    return false;
  }
}

serve({
  async load(onProgress): Promise<Record<string, number>> {
    if (tts) return {};
    // Timing for each step, logged by the offscreen document (SPEC.md, "Faster start").
    let t = performance.now();
    const lap = () => {
      const now = performance.now();
      const d = now - t;
      t = now;
      return d;
    };
    const problem = await webgpuProblem();
    if (problem) throw new Error(`WebGPU is required: ${problem}`);
    const gpuCheck = lap();

    // Report download % only for a real download; a cached load shows "…".
    const downloading = !(await modelIsCached());
    const cacheCheck = lap();
    // Overall progress = bytes loaded / bytes expected, across all files.
    const files = new Map<string, { loaded: number; total: number }>();
    let lastSent = -1;
    tts = await KokoroTTS.from_pretrained(MODEL_ID, {
      device: "webgpu",
      dtype: "fp32",
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (!downloading || p.status !== "progress" || !p.file || !p.total) return;
        files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
        let loaded = 0;
        let total = 0;
        for (const f of files.values()) {
          loaded += f.loaded;
          total += f.total;
        }
        // New files join the total as they start, so never let the % go backwards.
        const percent = Math.max(lastSent, Math.floor((100 * loaded) / total));
        if (percent !== lastSent) onProgress((lastSent = percent));
      },
    });
    const fromPretrained = lap();
    return { "WebGPU check": gpuCheck, "cache check": cacheCheck, [downloading ? "download + load" : "load from cache"]: fromPretrained };
  },

  async generate(text, voice, speed) {
    if (!tts) throw new Error("model not loaded");
    const audio = await tts.generate(text, { voice: voice as "af_heart", speed });
    return { samples: audio.audio as Float32Array, samplingRate: audio.sampling_rate };
  },
});
