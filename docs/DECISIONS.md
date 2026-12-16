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

## 2026-12-16 · Phase 2 · Interview choices (see docs/specs/phase-2.md)
- **Toolbar button: start / pause / resume** (alternative: start / stop). You asked for pause; the 30-second offscreen close is handled by saving the sentence index in `chrome.storage.session` and restarting that sentence.
- **Content script injected only on click** (`activeTab` + `scripting`), replacing Phase 0's `<all_urls>` content script. Narrower permission, and no "refresh the tab" step after reloading the extension.
- **No WebGPU → clear error, no wasm fallback.** wasm was 2–3× slower than real time on this machine.
- **No article → read the visible text** (alternative: error badge).
- **The tab closes, reloads or navigates → stop and forget** (alternatives: pause and keep the position; keep reading in the background).
- **End-to-end test uses a fake TTS engine** (alternative: real model on wasm). Headless Chromium has no WebGPU, and a fake keeps the check to about a minute. The real voice is checked by ear.

## 2026-12-16 · Phase 2 · TypeScript, with a type check in `npm run check`
- **Choice:** Write `src/` in TypeScript; esbuild strips the types, `tsc --noEmit` checks them.
- **Alternative:** Plain JavaScript (as in Phases 0–1).
- **Why:** Message shapes are defined once in `src/shared/messages.ts`, and the checker catches a sender and receiver that disagree. It already caught one bug during the build.

## 2026-12-16 · Phase 2 · Use `isProbablyReaderable` before Readability
- **Choice:** Run Readability only if its `isProbablyReaderable(document)` test passes; otherwise read the visible text.
- **Alternative:** Run Readability and fall back only if it returns nothing.
- **Why:** The unit test showed Readability returns *something* even on a page with no article, so the fallback never fired. `isProbablyReaderable` is the check Firefox uses to decide whether to show the Reader View icon.

## 2026-12-16 · Phase 2 · How the test build differs from the real one
- **Choice:** `npm run build:test` builds `dist-test/` with (a) the fake TTS worker, (b) a `__TEST__` flag that exposes the click handler and a status log to the test, and (c) host access to `http://127.0.0.1/*`. `dist/` contains none of these; esbuild deletes the `if (__TEST__)` code.
- **Alternative:** Test the real build by simulating a real toolbar click.
- **Why:** Playwright can't click an extension's toolbar button, and only a real click grants `activeTab`. Keeping the differences to a build flag means the test runs the same service worker, content script and offscreen code as the real extension.

## 2026-12-16 · Phase 2 · The player closes itself after 30 s idle, instead of Chrome closing it
- **Choice:** Create the offscreen document with reasons `AUDIO_PLAYBACK` **and** `WORKERS`, so Chrome doesn't close it after 30 s of silence. The document closes itself instead: after 30 s with nothing playing (paused, ended or failed) it sends `offscreen-idle`, and the service worker calls `chrome.offscreen.closeDocument()`. It never asks while the model is still loading.
- **Alternative:** `AUDIO_PLAYBACK` only, letting Chrome close it after 30 s of silence (the first version).
- **Why:** Found in the review. A first 300 MB model download has no audio and easily takes over 30 s, so Chrome would have closed the page mid-download and the badge would have stuck at "45%". Same user-visible pause behaviour as docs/specs/phase-2.md, but the 30 s is now our choice and could be lengthened.

## 2026-12-16 · Phase 2 · Review fixes: one queue in the service worker, reading ids, worker restart
- **One queue:** every service worker handler (clicks, status messages, tab events) runs in arrival order through `serial()`. Otherwise a "playing" status arriving during a pause click could overwrite "paused".
- **Reading ids:** each reading gets a `readingId`, sent in `tts-start` and echoed in every `tts-status`; statuses from an old reading are ignored.
- **Worker restart:** if the TTS worker crashes, the next request starts a fresh worker (and reloads the model) instead of hanging.
- **Stale requests:** generate requests carry the player's run number; the worker skips queued requests from a stopped reading, so a new reading doesn't wait behind them.
- **Download badge:** Transformers.js reports the same progress events for cached and downloaded files, so the worker checks Cache Storage first and shows "%" only for a real download.

## 2026-12-16 · Phase 2 result · Listening test passed
- **WebGPU works inside the offscreen document's worker** (docs/specs/phase-2.md Done means #2), so TTS stays in the offscreen document; the side-panel fallback isn't needed.
- On this machine, with the model cached: about **10 s from click to speech**; **no gaps** between sentences; short pause/resume is instant; resuming after a pause over 30 s reloads the model, again about 10 s.
- **Open issue for Phase 3:** docs/specs/phase-2.md hoped for "a few seconds" once cached; 10 s misses that. Likely causes: creating the WebGPU session and compiling shaders, not the download. Options: keep the player open longer than 30 s when paused (memory vs. instant resume), and/or load the model as soon as the side panel opens rather than on the first click. Measure first: time `from_pretrained` against the first `generate`.
