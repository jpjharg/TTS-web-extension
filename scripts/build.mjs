// Builds the extension: compiles src/ with esbuild and copies the static files.
//   node scripts/build.mjs          -> dist/       (the real extension; load this in Chrome)
//   node scripts/build.mjs --fake   -> dist-test/  (same, but a fake TTS engine; used by tests)
// Run by `npm run build` and `npm run check`.

import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";

const fake = process.argv.includes("--fake");
const out = fake ? "dist-test" : "dist";

await rm(out, { recursive: true, force: true });
await mkdir(`${out}/ort`, { recursive: true });

const common = {
  bundle: true,
  platform: "browser",
  target: "chrome120",
  logLevel: "info",
  sourcemap: true,
  define: { __TEST__: String(fake) },
  minifySyntax: true, // deletes `if (false)` blocks, so test-only hooks vanish from the real build
};

await Promise.all([
  // Service worker and offscreen page: ES modules.
  build({
    ...common,
    format: "esm",
    entryPoints: {
      background: "src/background/index.ts",
      offscreen: "src/offscreen/index.ts",
      sidepanel: "src/sidepanel/index.ts",
      // The only difference between the two builds: which engine the worker runs.
      "tts-worker": fake ? "src/offscreen/tts-worker-fake.ts" : "src/offscreen/tts-worker.ts",
    },
    outdir: out,
  }),
  // Content scripts: injected with chrome.scripting.executeScript (content.js)
  // or registered on pages (recorder.js); both run as classic scripts, so
  // they're bundled as self-contained IIFEs.
  build({
    ...common,
    format: "iife",
    entryPoints: { content: "src/content/index.ts", recorder: "src/content/recorder-entry.ts" },
    outdir: out,
  }),
]);

const manifest = JSON.parse(await readFile("src/manifest.json", "utf8"));
if (fake) {
  // Tests can't click the toolbar button, so they can't get activeTab's
  // one-off access; the test build may inject into the local test server.
  manifest.host_permissions = ["http://127.0.0.1/*"];
  manifest.name += " (test build)";
}
await writeFile(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
await cp("src/offscreen/offscreen.html", `${out}/offscreen.html`);
await cp("src/sidepanel/sidepanel.html", `${out}/sidepanel.html`);
await cp("src/sidepanel/sidepanel.css", `${out}/sidepanel.css`);
await cp("src/icons", `${out}/icons`, { recursive: true });

// ONNX Runtime's WebGPU/WASM runtime. Transformers.js would fetch these from a
// CDN, which Manifest V3 forbids, so they ship inside the extension.
if (!fake) {
  for (const ext of ["mjs", "wasm"]) {
    await cp(
      `node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.${ext}`,
      `${out}/ort/ort-wasm-simd-threaded.jsep.${ext}`,
    );
  }
}

console.log(`Built ${out}/${fake ? " (fake TTS engine)" : ""}`);
