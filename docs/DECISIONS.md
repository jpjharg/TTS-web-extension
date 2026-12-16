# Decisions

## 2026-12-14 · Phase 0 · How content.js gets into pages
- **Choice:** Declare it in the manifest's `content_scripts` with `"matches": ["<all_urls>"]`, so Chrome injects it into every page automatically.
- **Alternative:** `activeTab` + `scripting` permissions, with background.js injecting content.js via `chrome.scripting.executeScript` only when the toolbar button is clicked.
- **Why:** It's the simplest way to see the manifest wiring files together, and it matches PLAN.md's description of the content script. Costs: a broad "read and change all your data on all websites" permission warning, and tabs open before a (re)load have no content script until refreshed. Revisit if we publish (narrower permissions review better) or the refresh step gets annoying.

## 2026-12-14 · Phase 0 · How the red border is drawn
- **Choice:** A fixed-position overlay `<div>` (inset 0, red border, `pointer-events: none`, top z-index) added to the page and removed on the next click.
- **Alternative:** An inset `outline` on the page's `<html>` element (the first version).
- **Why:** The outline didn't show on Wikipedia even though the code set it. The overlay doesn't depend on the site's CSS, stays in view while scrolling, and clicks pass through it. The same approach will suit the Phase 3 reading highlight.

## 2026-12-14 · Phase 1 · Where the onnxruntime `.wasm` files come from in the spike
- **Choice:** The spike page lets Transformers.js fetch its ONNX Runtime `.wasm` files from the CDN (its default).
- **Alternative:** Copy them from `node_modules` into `spike/` and point `env.wasmPaths` at them, as the extension will have to.
- **Why:** A plain web page may load remote code, and the spike is throwaway, so the default keeps it small. **Phase 2 must bundle them:** Manifest V3 extensions can't load code from the internet (see PLAN.md, Known gotchas).

## 2026-12-14 · Phase 1 · Run Kokoro in a Web Worker, not on the page's main thread
- **Choice:** The spike runs Kokoro in a Web Worker (`spike/src/worker.js`), with a fresh worker per benchmark config that is terminated afterwards.
- **Alternative:** Call `kokoro-js` directly from the page script (the first version).
- **Why:** On the main thread, each WASM `generate()` blocks the page for the whole paragraph, and the benchmark froze until the page had to be refreshed. A worker keeps the page responsive, and terminating it frees the model for certain. For Phase 2: the offscreen document has the same issue, so it should run the model in a worker too.

## 2026-12-16 · Phase 1 result · Run TTS on WebGPU + fp32, in the browser
- **Choice:** Kokoro-82M on `device: "webgpu"`, `dtype: "fp32"`, voice `af_heart`. TTS stays in the browser; no local server.
- **Alternatives:** `wasm` + `q8` or `q4` (CPU); the local FastAPI server from PLAN.md's escape hatch.
- **Why:** Steady real-time factor (generation time / audio length) on this machine: **webgpu+fp32 0.42**, wasm+q4 2.2, wasm+q8 2.65. Only WebGPU is faster than playback, by about 2.4×, which leaves room for sentence-by-sentence playback without gaps. The wasm runs were single-threaded (the page wasn't cross-origin isolated), so they are a lower bound; multi-threaded wasm is the fallback to try for machines without WebGPU, not needed now. The model loads fast enough once cached.
- **For Phase 2:** verify first that WebGPU works inside the offscreen document (PLAN.md, Known gotchas); if not, run TTS in the side panel page instead. Run the model in a worker there, as in the spike.
