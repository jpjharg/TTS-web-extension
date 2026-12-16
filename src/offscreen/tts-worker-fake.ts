// Fake TTS worker, used only in the test build (dist-test/, `build --fake`).
// Same messages as the real one, but no model: each sentence becomes a short
// tone, instantly. Lets the end-to-end test check the wiring in headless
// Chromium, which has no WebGPU.

import { serve } from "./worker-host";

const RATE = 24000;
const SECONDS = 0.3;
let loaded = false;

serve({
  // A 1.5 s fake "download" (once per worker), long enough for tests to see
  // the % badge and to click pause while the model is still loading.
  async load(onProgress): Promise<Record<string, number>> {
    if (loaded) return {};
    for (const p of [0, 25, 50, 75]) {
      onProgress(p);
      await new Promise((r) => setTimeout(r, 375));
    }
    onProgress(100);
    loaded = true;
    return { "fake load": 1500 };
  },
  // Faster speed -> shorter tone, like the real model.
  async generate(_text, _voice, speed) {
    const samples = new Float32Array(Math.round((RATE * SECONDS) / speed));
    for (let i = 0; i < samples.length; i++) samples[i] = 0.1 * Math.sin((2 * Math.PI * 440 * i) / RATE);
    return { samples, samplingRate: RATE };
  },
});
