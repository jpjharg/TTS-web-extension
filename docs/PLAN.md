# Read-aloud browser extension: build plan

Dec 14, 2026 · @Jacob

The plan is a Chrome extension that pulls the article text out of the page with Mozilla Readability, turns it into speech on your own machine with the Kokoro-82M model, and plays it sentence by sentence while highlighting where it is. No server and no per-use cost. An ML text extractor gets added only if a small evaluation shows the rule-based one failing on pages you care about.

How to build it with Claude Code doing most of the work: see docs/WORKFLOW.md.

## How a browser extension is put together

A Chrome extension is a folder of ordinary web files (HTML, JavaScript, CSS) plus one config file. Chrome loads different files into different, isolated places, and each place can do some things and not others. The whole architecture follows from that one fact: **no single file can do everything, so the files pass messages to each other.**

| Piece | File(s) | Where it runs | What it can do | What it cannot do |
| --- | --- | --- | --- | --- |
| Manifest | `manifest.json` | Read by Chrome at install | Declares the other pieces, the permissions, and which pages the extension touches | Run any code |
| Content script | `content.js` | Inside each web page you visit | Read and change the page (find the article, highlight the sentence being read) | Use most extension APIs; it is sandboxed per page |
| Service worker (background) | `background.js` | Hidden, one per browser | Listen for the toolbar button and keyboard shortcuts, route messages, open the offscreen document | Touch any page, play audio, or stay alive for long (Chrome shuts it down when idle) |
| Offscreen document | `offscreen.html` + `offscreen.js` | A hidden, invisible tab | Run the TTS model, play audio, survive while audio plays | Show anything to you; talk to anything except via messages |
| Side panel or popup | `panel.html` + `panel.js` | The UI you click | Play/pause/skip buttons, voice and speed settings | Read the page directly |

**How files "link".** Two mechanisms, and that's all:

1. **The manifest names files.** For example `"background": {"service_worker": "background.js"}` tells Chrome which file is the service worker. Nothing is imported automatically; if the manifest doesn't name it, Chrome doesn't load it.
2. **Pieces talk with messages.** One piece calls `chrome.runtime.sendMessage({type: "speak", text: "..."})` and another has `chrome.runtime.onMessage.addListener(...)` waiting for it. Think of it as each piece being a small service with an inbox. Messages carry plain data (strings, numbers, arrays), not live objects.

The extra wrinkle: npm packages such as the TTS library can't simply be dropped into these files. A **bundler** (we'll use esbuild) reads your `offscreen.js`, follows its `import` lines, and writes one self-contained file into a `dist/` folder. Chrome loads `dist/`. You edit `src/`, run one build command, then reload the extension.

## Architecture

Four pieces pass messages; only the offscreen document runs the model.

```text
Content script --(1 page text)--> Service worker --(2 text to speak)--> Offscreen document
Content script <--(4 highlight sentence i)-- Service worker <--(3 playing sentence i)-- Offscreen document
Side panel <--(controls: play/pause/skip/voice/speed)--> Service worker
Hugging Face --(model weights, first run only, then cached)--> Offscreen document
manifest.json declares every piece above and the permissions each one gets.
```

The content script sends the page text to the service worker, which hands it to the offscreen document. That document does all the ML and audio, and reports each sentence it starts so the content script can highlight it. The service worker relays message 4 because the offscreen page can only use `chrome.runtime` messaging, not talk to tabs directly.

## Key decisions

Each choice below favours the simplest thing that could work, with a named trigger for switching. That keeps the first working version small enough to finish, and tells you in advance what evidence would change the plan.

| Decision | Choice | Why | Main alternative | Switch if… |
| --- | --- | --- | --- | --- |
| Browser | Chrome (Manifest V3) | Largest docs and examples; Edge and Brave run the same extension unchanged | Firefox (similar API, a few differences) | You mainly use Firefox |
| Where TTS runs | In the browser, inside the offscreen document | Free, private, works offline after first download, nothing to install or keep running | A small local Python server (FastAPI) running Kokoro | Generation is slower than playback on your machine, or you want a bigger model |
| TTS model | Kokoro-82M (ONNX build) via `kokoro-js` | Best quality-for-size open model; Apache-2.0; has a ready browser library | KittenTTS (smaller, lower quality); Chatterbox / Qwen3-TTS (better, need a GPU server) | Voice quality isn't good enough for you |
| Text extraction | Mozilla Readability (rules) | Powers Firefox Reader View; instant; zero download; well tested on news and blogs | A small LLM such as ReaderLM-v2 | Your eval set shows it failing on pages you care about |
| Streaming | Sentence by sentence, pipelined | Audio starts in about a second instead of after the whole article is synthesised | Synthesise everything first | Never: this is what makes it feel responsive |
| Build tooling | esbuild, one command, no framework | Transparent: you can see exactly what goes into `dist/` and why | WXT or Plasmo (extension frameworks) | Config gets painful once there are many entry points |

The last row is deliberate given that you want to understand the plumbing. Frameworks like WXT hide the manifest and the bundling, which is great once you know what they're hiding.

## Text to speech: Kokoro-82M in the browser

Kokoro-82M is the default pick for cheap, natural narration in late-2026 roundups. It is a StyleTTS 2-based model with 82M parameters, Apache-2.0 weights, and it runs faster than real time on a plain CPU. The `kokoro-js` package wraps the ONNX export with Transformers.js so it runs entirely in a web page, on the GPU via WebGPU or on the CPU via WebAssembly (WASM). The Transformers.js team reports roughly 10 seconds of speech generated in about 1 second with WebGPU.

**Why in the browser rather than a server.** For a personal tool the server buys you nothing but upkeep: a process to start, a port to manage, and a second language in the project. In-browser keeps it one install, offline, and private. The cost is a one-off model download (tens to a few hundred MB depending on quantisation), cached after the first run.

**Settings to try first** (you'll recognise these):

- `device: "webgpu"` with `dtype: "fp32"` (the library recommends fp32 on WebGPU).
- Fallback `device: "wasm"` with `dtype: "q8"` or `"q4"` if WebGPU isn't available. Slower, but should still beat real time on a modern laptop.
- The `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped` variant returns word timings, which enables word-level highlighting later.
- `TextSplitterStream` in `kokoro-js` handles streaming input; we may do our own sentence splitting instead so the highlighter knows exact boundaries.

**Text normalisation before TTS** is where much of the perceived quality comes from: expand or drop URLs, read numbers and dates sensibly, strip footnote markers like `[3]`, and drop captions and code blocks. Start with a handful of regex rules and grow them from real annoyances.

**Escape hatch.** If in-browser speed disappoints, run Kokoro behind a local FastAPI server (an OpenAI-compatible wrapper already exists) and change only the offscreen document to `fetch` audio from `localhost`. Every other piece stays the same, which is why TTS is isolated in one file.

## Extracting the readable text: rules first, ML when measured

Start with Mozilla Readability and treat "do we need a model?" as an ML question you answer with an eval set, not a guess. Readability is the library behind Firefox Reader View. It scores DOM blocks by text density, link density and class names, and returns the article title and body. It runs in the content script in milliseconds with no download.

**Why not a model from day one.** The obvious candidate, Jina's ReaderLM-v2, is a 1.5B-parameter model (Qwen2.5-1.5B base) trained to turn raw HTML into Markdown. It is good at this, but too heavy to run comfortably in a browser alongside TTS. Raw HTML is also tens of thousands of tokens per page, so it is slow even on a GPU. Its weights are CC-BY-NC-4.0, which is fine for personal use but not for anything you sell.

**The eval (your home turf).**

1. Collect 30–50 pages you actually read: news, blogs, docs, Substack, Wikipedia, forums, a few awkward ones.
2. For each, save the HTML and hand-write the text you'd want read aloud (or correct Readability's output, which is faster).
3. Score Readability against it: token-level precision and recall, or ROUGE-L. Precision failures are junk read aloud; recall failures are missing paragraphs. They are different problems.
4. Look at the failures and decide.

**Upgrade ladder, cheapest first:**

1. Readability plus per-site rules and a cleanup pass (drop "Related articles", cookie text, captions).
2. A tiny block classifier: split the page into DOM blocks, compute features (text length, link density, tag path, position), train gradient-boosted trees or a small MLP to label "read / skip". Kilobytes, runs instantly in JS, and your eval set is the training data.
3. A small LLM (ReaderLM-v2 or similar) on a local server, used only when Readability's output looks wrong (too short, low confidence).

**Also needed regardless:** a "read from here" mode (click a paragraph to start there) and "read selection". These cover the pages any extractor gets wrong, at almost no cost.

## Build phases

Six phases, each ending in something you can run. The risky unknown (is Kokoro fast enough on your machine?) is tested in Phase 1, before any extension plumbing depends on it.

**Phase 0: Set up and a hello-world extension** (one evening, no build tools)

- [ ] Install Node.js (LTS) and VS Code
- [ ] Hand-write a 3-file extension: `manifest.json`, `background.js`, `content.js`
- [ ] Load it via `chrome://extensions` → Developer mode → Load unpacked
- [ ] Click the toolbar button → background sends a message → content script turns the page border red
- [ ] Learn where each piece logs: page DevTools for the content script, the "service worker" link on the extensions page for background

Goal: you've seen the manifest wire files together and a message cross between two pieces.

**Phase 1: Kokoro in a plain web page** (the de-risking spike)

- [ ] `npm init`, `npm i kokoro-js`, a single `index.html` page bundled with esbuild
- [ ] Text box + Speak button; time generation vs audio length (real-time factor) for WebGPU fp32 and WASM q8/q4
- [ ] Pick a voice you like; note first-load download size and time

Goal: a number for your real-time factor. Below 1.0 means in-browser works; otherwise plan the local server.

**Phase 2: Minimum viable reader** (the first useful version)

- [ ] Content script runs Readability and sends `{title, text}` to background
- [ ] Background creates the offscreen document (reason `AUDIO_PLAYBACK`) and forwards the text
- [ ] Offscreen splits sentences with `Intl.Segmenter`, synthesises sentence N+1 while N plays, plays via Web Audio
- [ ] Toolbar click = start/stop

Goal: click the button on an article and it reads it to you.

**Phase 3: Controls and highlighting**

- [ ] Side panel with play/pause, previous/next sentence, speed, voice
- [ ] Offscreen reports "now playing sentence i" → content script highlights it and scrolls it into view
- [ ] Keyboard shortcut via the manifest's `commands`
- [ ] Save settings with `chrome.storage`
- [ ] "Read selection" and "read from this paragraph" via the right-click menu

**Phase 4: Extraction eval and upgrade** (changed 2026-12-17: normalisation done first as Phase 4; the eval and upgrade ladder are postponed until bad extractions pile up. See DECISIONS.md)

- [ ] Build the 30–50 page eval set and a scoring script (Python is fine here, it's offline)
- [ ] Score Readability, inspect failures, climb the upgrade ladder only as far as needed
- [ ] Text normalisation rules from real annoyances

**Phase 5: Polish**

- [ ] Cache synthesised audio per page so pause/resume and re-reads are instant
- [ ] Word-level highlighting with the timestamped model
- [ ] Optional: Firefox port; optional: Chrome Web Store listing

## Known gotchas

- **The service worker dies when idle.** Never keep state (the current sentence, the text) in `background.js`. Keep it in the offscreen document or `chrome.storage`.
- **Offscreen documents with reason `AUDIO_PLAYBACK` close after 30 seconds of silence.** On a long pause, expect to recreate it and resume from the saved sentence index.
- **Only one offscreen document at a time,** and only `chrome.runtime` messaging works inside it. Check whether it exists before creating it (Chrome's docs show the pattern).
- **Extensions can't load code from the internet (Manifest V3 rule).** Transformers.js by default fetches its ONNX Runtime `.wasm` files from a CDN. Copy them into the extension and point `env.backends.onnx.wasm.wasmPaths` at them. Model weights are data, so downloading those from Hugging Face is fine.
- **WASM needs a CSP tweak:** add `"content_security_policy": {"extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"}` to the manifest.
- **WebGPU inside an offscreen document** should work in current Chrome, but verify early in Phase 2. If it doesn't, the fallback is to run TTS in the side panel page instead (it is a normal extension page).
- **Messages are copied, not shared,** and large ones are slow. Send text and indices between pieces; keep audio inside the offscreen document.
- **Single-page apps** (Gmail, Twitter-like sites) change content without reloading, so extraction must run when you press play, not on page load.

## Later (parked, come back to)

- [ ] **Gap after the short first part** (Phase 3a, DECISIONS.md). The rest of a cut sentence can take longer to generate than the first part takes to play, leaving about 1–2 s of silence. Ideas: cut the rest again so each piece is ready before the previous one ends (pieces growing in length); make the first part longer when the rest is long; trim the silence Kokoro adds at the ends of each piece at the join; or (bigger) stream audio out of the model as it generates.

## Open questions

- [ ] Which browser do you use day to day: Chrome, Edge, Brave, Firefox or Safari?
- [ ] What machine: OS, and is there a decent GPU? This sets WebGPU vs WASM expectations.
- [ ] Personal use only, or might you publish it? Publishing affects licences (ReaderLM-v2 is non-commercial) and store review.
- [ ] English only, or other languages too? Kokoro's strongest voices are English.

## Sources

- [kokoro-js on npm](https://npmjs.com/package/kokoro-js)
- [hexgrad/kokoro repository index](https://docsearch.algolia.com/mcp/docs/repo/hexgrad/kokoro)
- [Kokoro WebGPU announcement (Hugging Face)](https://huggingface.co/eross0824/activity/all)
- [Best open-source TTS engines, Nov 2026 (bitdoze)](https://www.bitdoze.com/md/best-open-source-tts.md)
- [Best open-source TTS models 2026 (andrew.ooo)](https://andrew.ooo/answers/best-open-source-text-to-speech-models-2026/)
- [ReaderLM-v2 model card](https://huggingface.co/jinaai/ReaderLM-v2)
- [ReaderLM-v2 overview and licence (Jina)](https://jina.ai/zh-CN/models/ReaderLM-v2/)
- [chrome.offscreen API reference](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- [Offscreen Documents in Manifest V3](https://developer.chrome.com/blog/Offscreen-Documents-in-Manifest-v3)
- [Mozilla Readability](https://github.com/mozilla/readability)
