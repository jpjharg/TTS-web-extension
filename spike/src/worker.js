// Web Worker: runs Kokoro on a background thread so the page never freezes.
// The page creates it (see tts-client.js) and talks to it only by messages:
//   page -> worker: {type: "load", device, dtype}   {type: "generate", text, voice}
//   worker -> page: "progress" while downloading, "loaded", "generated", or "error"
// Every reply carries the request's id so the page can match it up.

import { KokoroTTS } from "kokoro-js";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
let tts = null;

self.onmessage = async ({ data: msg }) => {
  const reply = (type, extra = {}) => self.postMessage({ type, id: msg.id, ...extra });

  try {
    if (msg.type === "load") {
      if (msg.device === "webgpu" && !(navigator.gpu && (await navigator.gpu.requestAdapter()))) {
        throw new Error("WebGPU not available");
      }
      const fileSizes = new Map();
      const t0 = performance.now();
      tts = await KokoroTTS.from_pretrained(MODEL_ID, {
        device: msg.device,
        dtype: msg.dtype,
        progress_callback: (p) => {
          if (p.status === "progress" && p.total) {
            fileSizes.set(p.file, p.total);
            reply("progress", { file: p.file, progress: p.progress ?? 0 });
          }
        },
      });
      reply("loaded", {
        loadSeconds: (performance.now() - t0) / 1000,
        bytes: [...fileSizes.values()].reduce((a, b) => a + b, 0),
        voices: tts.voices,
      });
    } else if (msg.type === "generate") {
      if (!tts) throw new Error("model not loaded");
      const t0 = performance.now();
      const audio = await tts.generate(msg.text, { voice: msg.voice });
      reply("generated", {
        genSeconds: (performance.now() - t0) / 1000,
        audioSeconds: audio.audio.length / audio.sampling_rate,
        wav: audio.toBlob(), // a WAV file the page can play
      });
    }
  } catch (err) {
    reply("error", { message: String(err?.message ?? err) });
  }
};
