# Phase 5 spec: audio cache, icon, a zip to share, README

Dec 17, 2026 · from the Phase 5 interview. Part of "Phase 5: Polish" in `docs/PLAN.md`: the audio cache, plus an icon, a package for friends and a better README. **Not doing:** word-by-word highlighting, Firefox, a Chrome Web Store listing. Earlier behaviour (`docs/specs/`) still holds.

## Goal
Going back, re-reading and switching voices back are instant while the player is open; the extension has its speaker icon; and you can send a friend one zip that they install in a minute.

## Behaviour

### Audio cache (while the player is open)
- **Every sentence's audio is kept in memory** once made, labelled with its exact spoken text, voice and speed.
- **Reused whenever the same text, voice and speed come up again:** previous/next back over sentences already heard, "Read from here" earlier on the page, reading the same page again, switching voice or speed back to one already used, resuming after a pause. No new generation, so no wait.
- **Each voice and speed is kept separately.** Changing voice makes new audio; changing back reuses the old.
- **Limit: about 150 MB** (roughly 25 minutes of speech). Past that, the audio used longest ago is dropped first.
- **It lasts as long as the player**: the cache goes when the player closes itself after 5 minutes with nothing playing (Phase 3a), as the model does. Nothing is written to disk.
- The audio prepared ahead (look-ahead) is still thrown away and remade when the voice or speed changes, but anything already in the cache for the new settings is used straight away.

### Icon
- Your picture (`speaker_icon.png`, the blue speaker) is the extension's icon: on the toolbar, at `chrome://extensions`, and in the side panel's header.
- Made in the sizes Chrome needs (16, 32, 48, 128 px) by a script, and kept in `src/icons/`.

### A zip to share
- **`npm run package`** builds the extension and writes **`release/read-aloud-<version>.zip`** (no source maps, no test build).
- The zip holds the extension and an **`INSTALL.txt`** that tells your friend, in plain steps:
  1. Unzip it somewhere they'll keep it (Chrome loads it from there each time).
  2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, choose the unzipped folder.
  3. Pin it, click the speaker to open the panel, press Play. **The first play downloads the voice model once (about 330 MB)**, with progress on the badge.
  4. Allow access when asked; **Alt+Shift+R** reads the current tab; right-click → **Read from here**.
  5. Needs a recent Chrome; fastest on a computer with a decent graphics card (WebGPU), otherwise slower.
- The model is **not** in the zip; it downloads on first use.
- Version becomes **1.0.0**.
- `release/` is kept out of git (built files).

### README
Short, but with a little more detail: what it does; that it runs entirely on your computer (no server, no account, nothing sent anywhere except the one-off model download from Hugging Face); features (panel, shortcut, highlight, Read from here, voices and speed, skips clutter); install (from the zip, or build it yourself with `npm install` + `npm run build`); requirements; a short "how it works" (Readability → sentences → Kokoro in a worker on WebGPU → Web Audio); and that it was built with Claude Code. Fixes "Build" → "Built".

## Architecture changes

| Piece | File | Change |
| --- | --- | --- |
| Offscreen document | `src/offscreen/index.ts` | Looks up / stores each clip in the cache before asking the worker |
| Shared (new) | `src/shared/audio-cache.ts` | The cache: keyed by text + voice + speed, a size limit, oldest-used dropped first. Plain code, unit-tested |
| Icons (new) | `src/icons/icon-{16,32,48,128}.png`, `scripts/make-icons.mjs` | The script resizes `speaker_icon.png` (run once; the PNGs are committed) |
| Manifest | `src/manifest.json` | `icons`, `action.default_icon`; version 1.0.0 |
| Side panel | `src/sidepanel/sidepanel.html` | Icon in the header |
| Build (new script) | `scripts/package.mjs`, `INSTALL.txt` | `npm run package` → the zip |
| Docs | `README.md` | Rewritten as above |

**No new messages.**

## Checks
`npm run check` must pass, with new tests:
- **Unit** (`audio-cache.ts`): same text/voice/speed is a hit; a different voice or speed is a miss; past the size limit the least recently used goes first; using an entry makes it recent.
- **End-to-end** (fake TTS, which records each sentence it's asked to make):
  - previous/next back over sentences already played makes no new audio;
  - switching voice and back makes no new audio for sentences already made in the first voice;
  - the toolbar icon is set (the manifest's icons load).
- **Package:** `npm run package` produces the zip; it contains `manifest.json`, `INSTALL.txt` and the icons, and no `.map` files.

## Done means
1. `npm run check` passes and `npm run package` makes the zip; show both.
2. **You** load the zip's folder as a fresh extension (as your friend would), check the icon, and check that going back a sentence or switching voice back is instant.
3. A subagent reviews the diff against this spec and reports gaps.
4. Choices logged in `docs/DECISIONS.md`; `CLAUDE.md` updated (the package command).

## Not in this phase
Word-by-word highlighting, Firefox, the Chrome Web Store, a cache on disk (you chose memory only), the gap after the short first part (still parked).
