# Read Aloud: a TTS web extension

<img src="src/icons/icon-128.png" width="64" align="right" alt="">

A Chrome extension that reads web pages aloud in natural-sounding speech, using the [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) voice model **running entirely on your own computer**: no server, no account, and nothing you read is sent anywhere. The only download is the voice model itself (about 330 MB, once, from Hugging Face).

Built with Claude Code in an afternoon.

## Features
- **Side panel** with play/pause, previous/next sentence, speed (0.5–2×) and 15 voices (American and British).
- **Follows along:** the sentence being read is highlighted and kept in view; scroll away and it waits, "Back to reading" returns.
- **Right-click → Read from here** on any sentence.
- **Alt+Shift+R** to read, pause or resume the current tab.
- **Reads the article, not the page:** menus, ads, captions, code blocks, tables and clutter like "Share this" are skipped; footnote markers `[3]` dropped; links read as site names.
- **Fast start:** about 2–3 seconds to the first word once the model is cached, with no gaps between sentences; going back or switching voice back is instant.

## Install
**From a release zip** (the easy way): unzip it, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the unzipped folder. Full steps are in [INSTALL.txt](INSTALL.txt).

**From source:** `npm install`, then `npm run build`, then load the `dist/` folder the same way. `npm run package` makes the shareable zip in `release/`.

**Needs** Chrome 120 or newer (or Edge/Brave). It's fastest on a computer with a reasonably recent graphics card (WebGPU); without one it still works, just more slowly.

## How it works
1. The page's article text is extracted with Mozilla Readability (the engine behind Firefox's Reader View) and split into sentences.
2. Each sentence is tidied for speech, then turned into audio by Kokoro in a background worker on the GPU (WebGPU, via `kokoro-js` and ONNX Runtime), a couple of sentences ahead of playback.
3. Audio plays through the Web Audio API; the first sentence is started in a short first piece so speech begins quickly.

Developer notes: the build plan is in [docs/PLAN.md](docs/PLAN.md), each phase's spec in [docs/specs/](docs/specs/), and every design choice with its reasons in [docs/DECISIONS.md](docs/DECISIONS.md). `npm run check` builds and runs all the tests.
