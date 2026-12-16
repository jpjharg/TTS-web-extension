// Benchmark: for each config, starts a fresh worker, loads the model, speaks
// the same 5 paragraphs, then terminates the worker (which frees the model).
// RTF = generation time / audio length. Below 1.0 = faster than playback.

import { TtsWorker } from "./tts-client.js";
import { PARAGRAPHS } from "./paragraphs.js";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const CONFIGS = [
  { device: "webgpu", dtype: "fp32" },
  { device: "wasm", dtype: "q8" },
  { device: "wasm", dtype: "q4" },
];

// The ONNX file each dtype downloads, used to tell a cold load from a warm one.
const MODEL_FILE = { fp32: "model.onnx", q8: "model_quantized.onnx", q4: "model_q4.onnx" };
const VOICE = "af_heart";

// Transformers.js caches downloads in Cache Storage under "transformers-cache".
async function isCached(dtype) {
  if (!("caches" in self) || !(await caches.has("transformers-cache"))) return false;
  const cache = await caches.open("transformers-cache");
  const keys = await cache.keys();
  return keys.some((req) => req.url.includes(MODEL_ID) && req.url.endsWith("/onnx/" + MODEL_FILE[dtype]));
}

const r2 = (x) => Number(x.toFixed(2));
const sum = (arr, k) => arr.reduce((a, p) => a + p[k], 0);

// onRows is called with the rows so far after each config, so results show
// up as they arrive and survive a later failure.
export async function runBenchmark(onStatus = () => {}, onRows = () => {}) {
  const rows = [];

  for (const { device, dtype } of CONFIGS) {
    const name = `${device}+${dtype}`;
    const cache = (await isCached(dtype)) ? "warm" : "cold";
    const client = new TtsWorker((p) => onStatus(`loading ${name}: ${p.file} ${Math.round(p.progress)}%`));
    const perParagraph = [];

    try {
      onStatus(`loading ${name} (${cache})…`);
      const loaded = await client.load(device, dtype);

      for (let i = 0; i < PARAGRAPHS.length; i++) {
        onStatus(`${name}: paragraph ${i + 1}/${PARAGRAPHS.length}`);
        const { genSeconds, audioSeconds } = await client.generate(PARAGRAPHS[i], VOICE);
        perParagraph.push({ gen: genSeconds, audio: audioSeconds });
        console.log(`[bench] ${name} paragraph ${i + 1}: ${genSeconds.toFixed(2)} s for ${audioSeconds.toFixed(2)} s of audio`);
      }

      const [first, ...rest] = perParagraph;
      rows.push({
        config: name,
        cache,
        "download MB": r2(loaded.bytes / 1e6),
        "load s": r2(loaded.loadSeconds),
        "warm-up RTF": r2(first.gen / first.audio),
        "steady RTF": r2(sum(rest, "gen") / sum(rest, "audio")),
        "audio s": r2(sum(perParagraph, "audio")),
        "generation s": r2(sum(perParagraph, "gen")),
      });
    } catch (err) {
      console.error(`[bench] ${name} failed:`, err);
      const done = perParagraph.length ? ` after ${perParagraph.length} paragraph(s)` : "";
      rows.push({ config: name, cache: `error${done}: ${err.message}` });
    } finally {
      client.terminate();
    }

    onRows([...rows]);
  }

  return rows;
}
