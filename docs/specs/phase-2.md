# Phase 2 spec: minimum viable reader

Dec 16, 2026 · from the Phase 2 interview. Builds Phase 2 of `docs/PLAN.md`, using the Phase 1 result in `docs/DECISIONS.md` (WebGPU + fp32, RTF 0.42).

## Goal
Click the toolbar button on an article and it reads the article aloud, sentence by sentence, starting within a few seconds. Click again to pause, again to resume.

## Behaviour

### The toolbar button
| Situation when you click | What happens |
| --- | --- |
| Nothing is being read, or the last reading ended | Read this tab from the top |
| This tab is reading | Pause |
| This tab is paused | Resume |
| A **different** tab is reading or paused | Stop that reading and forget it, then read this tab from the top |

There is only ever one reading at a time.

### When a reading ends (the next click starts from the top)
- It reached the end of the text.
- The tab being read is **closed**, **reloads** or **navigates** to another URL. Audio stops and the saved position is forgotten.

There is no separate Stop control in Phase 2. To start over, reload the page.

### Pausing
- **A pause of up to 30 seconds** resumes mid-sentence, exactly where it stopped.
- **A longer pause** resumes from the **start of the interrupted sentence.** After 30 seconds with nothing playing, the hidden audio page closes itself to free the model's memory (see DECISIONS.md: originally Chrome's own 30-second rule). Resuming then reopens it and reloads the model from cache, so expect a short wait.

### What gets read
1. The content script runs **Mozilla Readability** on a copy of the page and reads the **title, then the article body**.
2. If Readability finds no article, it falls back to the page's **visible text**: `document.body.innerText`, which will include menus and footers.
3. Pages Chrome won't inject into (`chrome://` pages, the Web Store and so on) show the error badge.

### Badge on the toolbar icon
| Badge | Meaning |
| --- | --- |
| `45%` | Downloading the model (first run, or after the cache is cleared) |
| `…` | Loading the model from cache or preparing the first sentence |
| (none) | Reading |
| `II` | Paused |
| `!` | Error: no WebGPU, can't read this page, or the model failed. Details go to the service worker console. |

### No WebGPU
If WebGPU isn't available where the model runs, show `!` and log `"WebGPU is required"` with the reason. **There is no wasm fallback.**

### Defaults chosen without asking (change any)
- **Voice:** `af_heart`, at normal speed. Phase 3 adds settings.
- **Look-ahead:** up to 2 sentences are generated ahead of the one playing.
- **Text clean-up:** only whitespace clean-up and skipping empty sentences. Sentences over about 300 characters are split at a comma or space, because Kokoro has a maximum input length. Real normalisation (URLs, numbers, footnotes) is Phase 4.
- **Language:** TypeScript, compiled by esbuild, with `tsc --noEmit` as a type check. WORKFLOW.md already assumes `.ts`, and type-checked message shapes catch wiring mistakes.

## Architecture

| Piece | File | What runs it | Talks to |
| --- | --- | --- | --- |
| Manifest | `src/manifest.json` (copied to `dist/`) | Chrome, at install | Declares everything below; permissions `activeTab`, `scripting`, `offscreen`, `storage`; CSP with `'wasm-unsafe-eval'` |
| Service worker | `src/background/index.ts` | Chrome, on toolbar clicks and tab events | Content script (inject + message), offscreen document (messages), `chrome.storage.session`, badge |
| Content script | `src/content/index.ts` | Injected by the service worker into the clicked tab only (`chrome.scripting.executeScript`) | Service worker only: returns `{title, text, source}` |
| Offscreen document | `src/offscreen/offscreen.html` + `index.ts` | Created by the service worker (reason `AUDIO_PLAYBACK`) | Service worker (messages); its own TTS worker; plays audio with Web Audio |
| TTS worker | `src/offscreen/tts-worker.ts` | Started by the offscreen document | Offscreen document only (worker messages); runs `kokoro-js` on WebGPU |
| Shared logic | `src/shared/` | Imported by the pieces above | Nothing; plain functions and message type definitions |

**Where the state lives.** The service worker keeps nothing in variables. One record in `chrome.storage.session` holds `{tabId, url, title, text, index, status}`. The offscreen document holds the live audio. On resume after the 30-second close, the service worker sends the stored text and index again. The offscreen document re-splits the text, which gives the same sentences because splitting is a pure function, and starts at that index.

**Messages** are defined once in `src/shared/messages.ts`:

| Type | From → to | Carries |
| --- | --- | --- |
| `extract` | service worker → content script | nothing; reply is `{title, text, source: "readability" \| "visible-text"}` |
| `tts-start` | service worker → offscreen | `{readingId, title, text, index}` |
| `tts-pause`, `tts-resume`, `tts-stop` | service worker → offscreen | nothing |
| `tts-status` | offscreen → service worker | `{readingId, status: "downloading" \| "loading" \| "playing" \| "paused" \| "ended" \| "error", index, progress?, message?}` |
| `offscreen-idle` | offscreen → service worker | nothing; the service worker closes the offscreen document (added after review) |

The offscreen page and its worker use the same load, generate and error messages as the Phase 1 spike's worker.

**Bundling:**
- **onnxruntime `.wasm` files:** copied into `dist/` and found through `env.wasmPaths`. Manifest V3 forbids loading code from the internet, and the WebGPU backend still needs these files.
- **Model weights:** still download from Hugging Face, which is allowed because they're data, not code.

## Build and checks
- `npm run build`: esbuild compiles `src/` to `dist/`, copies the manifest, HTML and `.wasm` files. You load `dist/` as the unpacked extension.
- `npm run check` runs, in order: build, `tsc --noEmit`, Vitest unit tests, then the Playwright end-to-end test.
- **Unit tests** cover:
  - Sentence splitting, including the long-sentence split.
  - Text clean-up.
  - Readability extraction and the visible-text fallback, on saved HTML.
  - The click → action table in "The toolbar button", written as a pure function of (stored state, clicked tab).
- **End-to-end test:** launches Chromium with a **test build** of `dist/` and opens `test/fixtures/article.html` from a local server. It clicks the action, then checks the following:
  - `tts-status` goes `loading → playing`, and the sentence index advances.
  - A second click → `paused`, a third → `playing` from the same index.
  - Navigating the tab → stopped and state cleared.
  - It reaches `ended`.
- **Fake TTS engine:** the test build swaps Kokoro for a fake engine that returns a short tone per sentence. A build flag swaps it in, so the fake engine never appears in the real build. Headless Chromium has no WebGPU, and this keeps the check to about a minute.

## Done means
1. `npm run check` passes, with its output shown.
2. **First build step:** a quick check that WebGPU works inside the offscreen document's worker. If it doesn't, stop and report before building further. PLAN.md's fallback is to run TTS in the side panel page instead, which changes this spec.
3. **You load `dist/`** and listen to it read 3 real articles you choose. Audio starts within a few seconds once the model is cached, with no gaps between sentences. Pause and resume work, both short and after 30+ seconds.
4. **A subagent reviews the diff** against this spec and reports any gaps.
5. Design choices are logged in `docs/DECISIONS.md`, and `CLAUDE.md` is updated: the current phase and the `build`/`check` commands.

## Not in Phase 2
Side panel, skip, speed and voice controls, highlighting, keyboard shortcuts, right-click menu, "read selection", text normalisation beyond whitespace, wasm fallback. These belong to Phase 3 or later, in PLAN.md.

The `spike/` folder stays as it is, for reference. The Phase 0 files at the repo root are replaced by `src/`.
